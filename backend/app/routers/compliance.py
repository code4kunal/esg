"""SPEC.md §5.3 — compliance intake (D8-a). AC-5 (server-side state calc) and
the §8 null-expiry edge case live here."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import ComplianceState
from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.schemas.compliance import ComplianceRecordCreate, ComplianceRecordUpdate
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/compliance", tags=["compliance"])

CONTRIBUTOR_ROLES = ("esg_team", "project_manager", "site_manager", "admin")

# NULL expiry = perpetual instrument, never overdue/expiring (SPEC.md §8).
_STATE_CASE = (
    "CASE "
    "WHEN cr.expiry_date IS NULL THEN 'valid' "
    "WHEN cr.expiry_date < CURRENT_DATE THEN 'overdue' "
    "WHEN cr.expiry_date <= CURRENT_DATE + (ct.lead_days * INTERVAL '1 day') THEN 'expiring' "
    "ELSE 'valid' "
    "END AS state"
)

_RECORD_COLUMNS = (
    "cr.id, cr.display_ref, cr.type_id, cr.entity_id, cr.depot_id, cr.authority, "
    "cr.ref_no, cr.issue_date, cr.expiry_date, cr.owner_user_id, cr.withheld_external, "
    "cr.remarks, cr.renewal, cr.created_at, cr.updated_at"
)


@router.get("/types")
async def list_compliance_types(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, key, label, category, lead_days, owner_role, active "
                    "FROM compliance_types WHERE active ORDER BY label"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


@router.post("/records", status_code=status.HTTP_201_CREATED)
async def create_compliance_record(
    body: ComplianceRecordCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    # Phase 4 HIGH finding: user_roles.entity_scope was persisted and
    # admin-settable but never enforced anywhere — a scoped site_manager
    # could create/read/update records for any entity.
    check_entity_scope(principal, body.entity_id)

    type_row = (
        await session.execute(
            text("SELECT id FROM compliance_types WHERE id = :id"), {"id": body.type_id}
        )
    ).first()
    if type_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown compliance type")
    entity_row = (
        await session.execute(
            text("SELECT id FROM org_entities WHERE id = :id"), {"id": body.entity_id}
        )
    ).first()
    if entity_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown entity")

    # Phase 4 LOW finding: depot_id was validated only by its own FK, not
    # against entity_id — a depot belonging to a DIFFERENT entity was
    # silently accepted, producing a record whose entity_id/depot_id disagree.
    if body.depot_id is not None:
        depot_row = (
            await session.execute(
                text(
                    "SELECT id FROM org_depots WHERE id = :depot_id AND entity_id = :entity_id"
                ),
                {"depot_id": body.depot_id, "entity_id": body.entity_id},
            )
        ).first()
        if depot_row is None:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND,
                "depot_id does not belong to the given entity_id",
            )

    owner_user_id = body.owner_user_id or principal.user_id
    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO compliance_records "
                    "(display_ref, type_id, entity_id, depot_id, authority, ref_no, "
                    " issue_date, expiry_date, owner_user_id, doc_name, doc_size, "
                    " withheld_external, remarks, renewal) "
                    "VALUES (:display_ref, :type_id, :entity_id, :depot_id, :authority, "
                    " :ref_no, :issue_date, :expiry_date, :owner_user_id, :doc_name, "
                    " :doc_size, :withheld_external, :remarks, :renewal) "
                    f"RETURNING {_RECORD_COLUMNS.replace('cr.', '')}"
                ),
                {
                    "display_ref": body.display_ref,
                    "type_id": body.type_id,
                    "entity_id": body.entity_id,
                    "depot_id": body.depot_id,
                    "authority": body.authority,
                    "ref_no": body.ref_no,
                    "issue_date": body.issue_date,
                    "expiry_date": body.expiry_date,
                    "owner_user_id": owner_user_id,
                    "doc_name": body.doc_name,
                    "doc_size": body.doc_size,
                    "withheld_external": body.withheld_external,
                    "remarks": body.remarks,
                    "renewal": body.renewal,
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="compliance_records",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
        depot_id=row["depot_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/records")
async def list_compliance_records(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    depot_id: Annotated[uuid.UUID | None, Query()] = None,
    # Round-2 review MED finding: `state` was unvalidated free text, Python
    # side-filtered (`r["state"] == state`) — a typo returns `[]`, which a
    # compliance dashboard can't distinguish from "nothing is overdue".
    state: Annotated[ComplianceState | None, Query()] = None,
):
    # A scoped caller requesting a different entity is rejected (403); a
    # scoped caller requesting no entity filter is narrowed to their own
    # scope rather than seeing everything.
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = (
        f"SELECT {_RECORD_COLUMNS}, {_STATE_CASE} "
        "FROM compliance_records cr "
        "JOIN compliance_types ct ON ct.id = cr.type_id "
        "WHERE cr.deleted_at IS NULL"
    )
    params: dict = {}
    if entity_id is not None:
        query += " AND cr.entity_id = :entity_id"
        params["entity_id"] = entity_id
    if depot_id is not None:
        query += " AND cr.depot_id = :depot_id"
        params["depot_id"] = depot_id
    query += " ORDER BY cr.expiry_date NULLS LAST"

    rows = (await session.execute(text(query), params)).mappings().all()
    if state is not None:
        rows = [r for r in rows if r["state"] == state]
    return [dict(r) for r in rows]


@router.get("/records/{record_id}")
async def get_compliance_record(
    record_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    row = (
        (
            await session.execute(
                text(
                    f"SELECT {_RECORD_COLUMNS}, {_STATE_CASE} "
                    "FROM compliance_records cr "
                    "JOIN compliance_types ct ON ct.id = cr.type_id "
                    "WHERE cr.id = :id AND cr.deleted_at IS NULL"
                ),
                {"id": record_id},
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "compliance record not found")
    check_entity_scope(principal, row["entity_id"])
    return dict(row)


@router.patch("/records/{record_id}")
async def update_compliance_record(
    record_id: uuid.UUID,
    body: ComplianceRecordUpdate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    existing = (
        (
            await session.execute(
                text(
                    "SELECT id, entity_id FROM compliance_records "
                    "WHERE id = :id AND deleted_at IS NULL"
                ),
                {"id": record_id},
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "compliance record not found")
    check_entity_scope(principal, existing["entity_id"])

    fields = body.model_dump(exclude_unset=True)
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(
                f"UPDATE compliance_records SET {set_clause}, updated_at = now() "
                "WHERE id = :id"
            ),
            {**fields, "id": record_id},
        )

    await write_audit_trail(
        session,
        principal=principal,
        record_type="compliance_records",
        record_id=record_id,
        action="update",
    )
    await session.commit()
    return {"id": str(record_id), "updated": True}
