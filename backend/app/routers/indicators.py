"""SPEC.md §5.7 — AMR/GHG indicator value workflow (D8-b): draft -> submitted
-> reviewed -> approved, plus returned. AC-7, AC-8, AC-9, and the §8
optimistic-concurrency edge case (AC-8-adjacent) all live here.

Concurrency contract (SPEC.md §8, matches
test_indicator_workflow.py::test_ac8_adjacent_...): every status-changing
PATCH *may* carry `expected_updated_at` in its body; when present it must
match the row's current `updated_at` or the call is rejected 409 with no
`audit_trail` row written. It is optional at the schema level (not every
test supplies it — e.g. AC-7's blank-reason check and AC-8's happy path
don't), so its absence simply skips the staleness check rather than 422ing.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.schemas.indicators import IndicatorValueCreate, ReturnBody, StatusChangeBody
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/indicator-values", tags=["indicators"])

# Sibling path, not nested under /indicator-values (SPEC.md §5.7's first
# bullet: "GET /indicators — indicator_definitions master").
definitions_router = APIRouter(prefix="/indicators", tags=["indicators"])

REVIEW_ROLES = ("reviewer", "esg_team", "admin")
APPROVE_ROLES = ("approver", "esg_team", "admin")
RETURN_ROLES = ("reviewer", "approver", "esg_team", "admin")


@definitions_router.get("")
async def list_indicator_definitions(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, code, name, unit, scope, maps_to, ghg_factor_key, "
                    "definition, active FROM indicator_definitions WHERE active ORDER BY code"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


_IV_COLUMNS = (
    "id, project_id, site_id, period, status, responsible_user_id, reviewer_user_id, "
    "return_reason, notes, created_at, updated_at"
)


@dataclass
class _Row:
    id: uuid.UUID
    project_id: uuid.UUID
    status: str
    responsible_user_id: uuid.UUID
    updated_at: datetime


async def _fetch_row(session: AsyncSession, iv_id: uuid.UUID) -> _Row:
    row = (
        (
            await session.execute(
                text(
                    "SELECT id, project_id, status, responsible_user_id, updated_at "
                    "FROM indicator_values WHERE id = :id AND deleted_at IS NULL"
                ),
                {"id": iv_id},
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "indicator value not found")
    return _Row(**row)


def _check_expected_updated_at(row: _Row, expected: datetime | None) -> None:
    # `expected` is already a tz-aware datetime by the time it gets here —
    # StatusChangeBody/ReturnBody type it as AwareDatetime, so a naive or
    # malformed value is rejected 422 at the request-validation layer, before
    # this function ever runs (Phase 4 LOW finding fix).
    if expected is None:
        return
    if expected != row.updated_at:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "stale version — row changed since you read it"
        )


async def _apply_transition(
    session: AsyncSession,
    row: _Row,
    new_status: str,
    *,
    principal: Principal,
    action: str,
    reason: str | None = None,
    extra_set: str = "",
    extra_params: dict | None = None,
) -> dict:
    """Atomically UPDATE on the *just-read* updated_at (closes the
    read-then-write race even when the caller didn't supply
    expected_updated_at) and write exactly one audit_trail row in the same
    transaction. 0 rows affected => someone else changed it first => 409,
    no audit_trail row."""
    params = {
        "id": row.id,
        "prev_updated_at": row.updated_at,
        "new_status": new_status,
        **(extra_params or {}),
    }
    result = await session.execute(
        text(
            f"UPDATE indicator_values SET status = :new_status, updated_at = now(){extra_set} "
            "WHERE id = :id AND updated_at = :prev_updated_at"
        ),
        params,
    )
    if result.rowcount == 0:
        await session.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "stale version — row changed since you read it"
        )

    await write_audit_trail(
        session,
        principal=principal,
        record_type="indicator_values",
        record_id=row.id,
        action=action,
        previous_status=row.status,
        new_status=new_status,
        reason=reason,
    )
    await session.commit()

    updated = (
        (
            await session.execute(
                text(f"SELECT {_IV_COLUMNS} FROM indicator_values WHERE id = :id"),
                {"id": row.id},
            )
        )
        .mappings()
        .first()
    )
    return dict(updated)


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_or_upsert_indicator_value(
    body: IndicatorValueCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    # Phase 4 HIGH finding: user_roles.entity_scope was persisted and
    # admin-settable but never enforced anywhere — a scoped site_manager
    # could create/read/update records for any entity. project_id IS the
    # entity_id here (indicator_values.project_id -> org_entities.id).
    check_entity_scope(principal, body.project_id)

    project_row = (
        await session.execute(
            text("SELECT id FROM org_entities WHERE id = :id"), {"id": body.project_id}
        )
    ).first()
    site_row = (
        await session.execute(
            text("SELECT id FROM org_depots WHERE id = :id"), {"id": body.site_id}
        )
    ).first()
    if project_row is None or site_row is None:
        # SPEC.md §8: an unknown project_id/site_id 404s on the FK lookup, by
        # design, rather than silently accepting an orphan row.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown project_id or site_id")

    # Phase 4 HIGH finding: the upsert below used to go straight to
    # ON CONFLICT DO UPDATE with no status check — any authenticated caller
    # could silently overwrite an *approved* record's values, bypassing the
    # entire draft->submitted->reviewed->approved gate SPEC.md §5.7 exists to
    # enforce, while the audit_trail row was still labelled "create". A
    # record is only re-enterable while it's in draft or returned.
    #
    # Round-2 review MED finding: an earlier version of this guard was a
    # separate SELECT-then-INSERT — a TOCTOU window where a concurrent
    # /approve between the two statements could still let this INSERT land
    # on top of a since-approved row. The conflict-action's own WHERE
    # predicate makes the status check part of the same atomic statement as
    # the write: when a conflicting row exists but fails the predicate,
    # Postgres performs neither the INSERT nor the UPDATE and RETURNING
    # yields no row — `iv_row is None` is then an unambiguous "blocked",
    # with no window for a concurrent transition to slip through.
    iv_row = (
        (
            await session.execute(
                text(
                    "INSERT INTO indicator_values "
                    "(project_id, site_id, period, responsible_user_id) "
                    "VALUES (:project_id, :site_id, :period, :responsible_user_id) "
                    "ON CONFLICT (project_id, site_id, period) "
                    "DO UPDATE SET updated_at = now() "
                    "WHERE indicator_values.status IN ('draft', 'returned') "
                    "AND indicator_values.deleted_at IS NULL "
                    f"RETURNING {_IV_COLUMNS}"
                ),
                {
                    "project_id": body.project_id,
                    "site_id": body.site_id,
                    "period": body.period,
                    "responsible_user_id": principal.user_id,
                },
            )
        )
        .mappings()
        .first()
    )
    if iv_row is None:
        existing = (
            (
                await session.execute(
                    text(
                        "SELECT status FROM indicator_values "
                        "WHERE project_id = :project_id AND site_id = :site_id "
                        "AND period = :period"
                    ),
                    {
                        "project_id": body.project_id,
                        "site_id": body.site_id,
                        "period": body.period,
                    },
                )
            )
            .mappings()
            .first()
        )
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"indicator value for this project/site/period is already "
            f"'{existing['status']}' — cannot re-enter a value that has left "
            "draft/returned without going through a return first",
        )

    for indicator_id, actual in body.values.items():
        await session.execute(
            text(
                "INSERT INTO indicator_value_entries (indicator_value_id, indicator_id, actual) "
                "VALUES (:iv_id, :indicator_id, :actual) "
                "ON CONFLICT (indicator_value_id, indicator_id) "
                "DO UPDATE SET actual = EXCLUDED.actual, updated_at = now()"
            ),
            {"iv_id": iv_row["id"], "indicator_id": indicator_id, "actual": actual},
        )

    await write_audit_trail(
        session,
        principal=principal,
        record_type="indicator_values",
        record_id=iv_row["id"],
        action="create",
    )
    await session.commit()
    return dict(iv_row)


@router.patch("/{iv_id}/submit")
async def submit_indicator_value(
    iv_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    body: StatusChangeBody | None = None,
):
    body = body or StatusChangeBody()
    row = await _fetch_row(session, iv_id)
    check_entity_scope(principal, row.project_id)
    if row.responsible_user_id != principal.user_id:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "only the entry owner may submit"
        )
    if row.status not in ("draft", "returned"):
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"cannot submit from status '{row.status}'"
        )
    _check_expected_updated_at(row, body.expected_updated_at)
    return await _apply_transition(
        session, row, "submitted", principal=principal, action="submit"
    )


@router.patch("/{iv_id}/review")
async def review_indicator_value(
    iv_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*REVIEW_ROLES))],
    body: StatusChangeBody | None = None,
):
    body = body or StatusChangeBody()
    row = await _fetch_row(session, iv_id)
    check_entity_scope(principal, row.project_id)
    if row.status != "submitted":
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"cannot review from status '{row.status}'"
        )
    _check_expected_updated_at(row, body.expected_updated_at)
    return await _apply_transition(
        session,
        row,
        "reviewed",
        principal=principal,
        action="review",
        extra_set=", reviewer_user_id = :reviewer_id",
        extra_params={"reviewer_id": principal.user_id},
    )


@router.patch("/{iv_id}/approve")
async def approve_indicator_value(
    iv_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*APPROVE_ROLES))],
    body: StatusChangeBody | None = None,
):
    body = body or StatusChangeBody()
    row = await _fetch_row(session, iv_id)
    check_entity_scope(principal, row.project_id)
    if row.status != "reviewed":
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"cannot approve from status '{row.status}'"
        )
    _check_expected_updated_at(row, body.expected_updated_at)
    return await _apply_transition(
        session, row, "approved", principal=principal, action="approve"
    )


@router.patch("/{iv_id}/return")
async def return_indicator_value(
    iv_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*RETURN_ROLES))],
    body: ReturnBody,
):
    row = await _fetch_row(session, iv_id)
    check_entity_scope(principal, row.project_id)
    if not body.reason or not body.reason.strip():
        # AC-7: blank reason -> 400, status unchanged, no write at all.
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "reason is required to return a record"
        )
    _check_expected_updated_at(row, body.expected_updated_at)
    return await _apply_transition(
        session,
        row,
        "returned",
        principal=principal,
        action="return",
        reason=body.reason,
        extra_set=", return_reason = :reason",
        extra_params={"reason": body.reason},
    )


@router.get("")
async def list_indicator_values(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    project_id: Annotated[uuid.UUID | None, Query()] = None,
    site_id: Annotated[uuid.UUID | None, Query()] = None,
    period: Annotated[str | None, Query()] = None,
    status: Annotated[str | None, Query()] = None,
):
    check_entity_scope(principal, project_id)
    if project_id is None and principal.entity_scope is not None:
        project_id = principal.entity_scope

    query = (
        f"SELECT {_IV_COLUMNS} FROM indicator_values "
        "WHERE deleted_at IS NULL"
    )
    params: dict = {}
    if project_id is not None:
        query += " AND project_id = :project_id"
        params["project_id"] = project_id
    if site_id is not None:
        query += " AND site_id = :site_id"
        params["site_id"] = site_id
    if period is not None:
        query += " AND period = :period"
        params["period"] = period
    if status is not None:
        query += " AND status = :status"
        params["status"] = status
    query += " ORDER BY period DESC, created_at DESC"

    rows = (await session.execute(text(query), params)).mappings().all()
    if not rows:
        return []

    iv_ids = [r["id"] for r in rows]
    entries_query = (
        "SELECT indicator_value_id, indicator_id, actual "
        "FROM indicator_value_entries "
        "WHERE indicator_value_id = ANY(:iv_ids)"
    )
    entries_rows = (await session.execute(text(entries_query), {"iv_ids": iv_ids})).mappings().all()
    entries_by_iv: dict[uuid.UUID, dict] = {}
    for er in entries_rows:
        entries_by_iv.setdefault(er["indicator_value_id"], {})[str(er["indicator_id"])] = (
            float(er["actual"]) if er["actual"] is not None else None
        )

    result = []
    for r in rows:
        d = dict(r)
        d["values"] = entries_by_iv.get(r["id"], {})
        result.append(d)
    return result


@router.get("/{iv_id}")
async def get_indicator_value(
    iv_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    row = (
        (
            await session.execute(
                text(f"SELECT {_IV_COLUMNS} FROM indicator_values WHERE id = :id AND deleted_at IS NULL"),
                {"id": iv_id},
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "indicator value not found")
    check_entity_scope(principal, row["project_id"])

    entries_rows = (
        (
            await session.execute(
                text("SELECT indicator_id, actual FROM indicator_value_entries WHERE indicator_value_id = :iv_id"),
                {"iv_id": iv_id},
            )
        )
        .mappings()
        .all()
    )
    d = dict(row)
    d["values"] = {
        str(er["indicator_id"]): float(er["actual"]) if er["actual"] is not None else None
        for er in entries_rows
    }
    return d
