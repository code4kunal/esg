"""SPEC.md §5.4 — audits + findings + ESAP actions (D8-a). AC-4 (nc finding
without remarks -> 400, no row persisted) lives here."""

from __future__ import annotations

import datetime
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import AuditKind
from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.schemas.audits import AuditCreate, AuditUpdate, EsapActionCreate, FindingCreate
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["audits"])

AUDIT_ROLES = ("esg_team", "admin")

_AUDIT_COLUMNS = (
    "id, kind, title, entity_id, depot_id, standard, auditor_name, auditor_org, "
    "scheduled_on, conducted_on, status, record_id, created_at, updated_at"
)

_NC_REF_MAX_ATTEMPTS = 5


@router.post("/audits", status_code=status.HTTP_201_CREATED)
async def create_audit(
    body: AuditCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*AUDIT_ROLES))],
):
    check_entity_scope(principal, body.entity_id)

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO audits (kind, title, entity_id, depot_id, standard, "
                    " auditor_name, auditor_org, scheduled_on, record_id) "
                    "VALUES (:kind, :title, :entity_id, :depot_id, :standard, "
                    " :auditor_name, :auditor_org, :scheduled_on, :record_id) "
                    f"RETURNING {_AUDIT_COLUMNS}"
                ),
                body.model_dump(),
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="audits",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
        depot_id=row["depot_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/audits")
async def list_audits(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    # Round-2 review MED finding: an invalid `kind` string here previously
    # reached Postgres's `kind = :kind` comparison against the audit_kind
    # enum column and raised an unhandled DataError.
    kind: Annotated[AuditKind | None, Query()] = None,
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = f"SELECT {_AUDIT_COLUMNS} FROM audits WHERE deleted_at IS NULL"
    params: dict = {}
    if kind is not None:
        query += " AND kind = :kind"
        params["kind"] = kind
    if entity_id is not None:
        query += " AND entity_id = :entity_id"
        params["entity_id"] = entity_id
    query += " ORDER BY scheduled_on DESC"
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]


@router.patch("/audits/{audit_id}")
async def update_audit(
    audit_id: uuid.UUID,
    body: AuditUpdate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*AUDIT_ROLES))],
):
    existing = (
        (
            await session.execute(
                text(
                    "SELECT id, entity_id FROM audits WHERE id = :id AND deleted_at IS NULL"
                ),
                {"id": audit_id},
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "audit not found")
    check_entity_scope(principal, existing["entity_id"])

    fields = body.model_dump(exclude_unset=True)
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(f"UPDATE audits SET {set_clause}, updated_at = now() WHERE id = :id"),
            {**fields, "id": audit_id},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="audits",
        record_id=audit_id,
        action="update",
    )
    await session.commit()
    return {"id": str(audit_id), "updated": True}


@router.post("/audits/{audit_id}/findings", status_code=status.HTTP_201_CREATED)
async def create_finding(
    audit_id: uuid.UUID,
    body: FindingCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*AUDIT_ROLES))],
):
    audit_row = (
        (
            await session.execute(
                text("SELECT id, entity_id FROM audits WHERE id = :id"),
                {"id": audit_id},
            )
        )
        .mappings()
        .first()
    )
    if audit_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "audit not found")
    check_entity_scope(principal, audit_row["entity_id"])

    if body.result == "nc" and not (body.remarks and body.remarks.strip()):
        # AC-4: the DB's `remarks_required_when_nc` CHECK constraint, enforced
        # here so the failure is a clean 400, not a raw constraint-violation 500.
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "remarks is required when result='nc'"
        )

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO audit_findings (audit_id, clause, area, result, severity, remarks) "
                    "VALUES (:audit_id, :clause, :area, :result, :severity, :remarks) "
                    "RETURNING id, audit_id, clause, area, result, severity, remarks, "
                    "created_at, updated_at"
                ),
                {
                    "audit_id": audit_id,
                    "clause": body.clause,
                    "area": body.area,
                    "result": body.result,
                    "severity": body.severity,
                    "remarks": body.remarks,
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="audit_findings",
        record_id=row["id"],
        action="create",
    )
    await session.commit()
    return dict(row)


@router.post(
    "/audit-findings/{finding_id}/esap-action", status_code=status.HTTP_201_CREATED
)
async def create_esap_action(
    finding_id: uuid.UUID,
    body: EsapActionCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*AUDIT_ROLES))],
):
    # Phase 4 MED finding: source_kind was hardcoded 'internal_audit' for
    # EVERY ESAP action, including findings from external audits — lender
    # queries for "external audit NC actions" (esap_source_kind has a
    # distinct external_audit value, idx_esap_actions_source indexes on it)
    # silently returned nothing. Derived here from the finding's parent
    # audit's own `kind` instead of assumed.
    finding_row = (
        (
            await session.execute(
                text(
                    "SELECT af.id, af.severity, a.kind AS audit_kind, a.entity_id "
                    "FROM audit_findings af "
                    "JOIN audits a ON a.id = af.audit_id "
                    "WHERE af.id = :id"
                ),
                {"id": finding_id},
            )
        )
        .mappings()
        .first()
    )
    if finding_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "audit finding not found")
    check_entity_scope(principal, finding_row["entity_id"])

    source_kind = (
        "internal_audit"
        if finding_row["audit_kind"] == "internal"
        else "external_audit"
    )

    # Phase 4 MED finding: nc_ref was allocated via a plain
    # SELECT count(*)+1 WHERE nc_ref LIKE ... with no uniqueness guard —
    # two concurrent requests could compute and insert the same reference.
    # SCHEMA.sql now has esap_actions.nc_ref UNIQUE; retry on the resulting
    # 23505 with a freshly recomputed sequence number instead of assuming
    # the first guess is safe.
    year = datetime.date.today().year
    last_error: Exception | None = None
    for _attempt in range(_NC_REF_MAX_ATTEMPTS):
        seq_row = (
            (
                await session.execute(
                    text(
                        "SELECT count(*) + 1 AS seq FROM esap_actions WHERE nc_ref LIKE :pattern"
                    ),
                    {"pattern": f"NC-{year}-%"},
                )
            )
            .mappings()
            .first()
        )
        nc_ref = f"NC-{year}-{seq_row['seq']:03d}"

        try:
            row = (
                (
                    await session.execute(
                        text(
                            "INSERT INTO esap_actions (source_kind, source_id, finding, action, "
                            " owner_user_id, due_date, severity, nc_ref) "
                            "VALUES (:source_kind, :source_id, :finding, :action, :owner_user_id, "
                            " :due_date, :severity, :nc_ref) "
                            "RETURNING id, source_kind, source_id, finding, action, owner_user_id, "
                            "due_date, status, closed_on, nc_ref, severity, created_at, updated_at"
                        ),
                        {
                            "source_kind": source_kind,
                            "source_id": finding_id,
                            "finding": body.finding,
                            "action": body.action,
                            "owner_user_id": body.owner_user_id,
                            "due_date": body.due_date,
                            "severity": body.severity or finding_row["severity"],
                            "nc_ref": nc_ref,
                        },
                    )
                )
                .mappings()
                .first()
            )
            break
        except IntegrityError as exc:
            await session.rollback()
            last_error = exc
            continue
    else:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "could not allocate a unique nc_ref after retries",
        ) from last_error

    await write_audit_trail(
        session,
        principal=principal,
        record_type="esap_actions",
        record_id=row["id"],
        action="create",
    )
    await session.commit()
    return dict(row)
