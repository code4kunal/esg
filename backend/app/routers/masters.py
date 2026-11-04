"""SPEC.md §5.9 — admin-only masters. AC-11 (ghg-factor PATCH requires a
non-blank note, writes one ghg_emission_factor_history row in the same
transaction) lives here. Per SPEC.md §6 "Audit logging coverage", every PATCH
here also writes an audit_trail row — for ghg-factors that's IN ADDITION TO
the dedicated ghg_emission_factor_history row, not instead of it."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_roles
from app.db.session import get_db
from app.schemas.masters import (
    ComplianceTypePatch,
    GhgFactorPatch,
    MonitoringParamPatch,
)
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/masters", tags=["masters"])


@router.get("/compliance-types")
async def list_compliance_types(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, key, label, category, lead_days, owner_role, active "
                    "FROM compliance_types ORDER BY label"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


@router.patch("/compliance-types/{type_id}")
async def update_compliance_type(
    type_id: uuid.UUID,
    body: ComplianceTypePatch,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    existing = (
        await session.execute(
            text("SELECT id FROM compliance_types WHERE id = :id"), {"id": type_id}
        )
    ).first()
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "compliance type not found")

    fields = body.model_dump(exclude_unset=True)
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(
                f"UPDATE compliance_types SET {set_clause}, updated_at = now() WHERE id = :id"
            ),
            {**fields, "id": type_id},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="compliance_types",
        record_id=type_id,
        action="update",
    )
    await session.commit()
    return {"id": str(type_id), "updated": True}


@router.get("/monitoring-params")
async def list_monitoring_params(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, key, label, unit, limit_value, category, active "
                    "FROM monitoring_params ORDER BY label"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


@router.patch("/monitoring-params/{param_id}")
async def update_monitoring_param(
    param_id: uuid.UUID,
    body: MonitoringParamPatch,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    existing = (
        await session.execute(
            text("SELECT id FROM monitoring_params WHERE id = :id"), {"id": param_id}
        )
    ).first()
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "monitoring param not found")

    fields = body.model_dump(exclude_unset=True)
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(
                f"UPDATE monitoring_params SET {set_clause}, updated_at = now() WHERE id = :id"
            ),
            {**fields, "id": param_id},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="monitoring_params",
        record_id=param_id,
        action="update",
    )
    await session.commit()
    return {"id": str(param_id), "updated": True}


@router.get("/ghg-factors")
async def list_ghg_factors(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, key, scope, label, unit, factor, factor_source, active, note "
                    "FROM ghg_emission_factors ORDER BY key"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


@router.patch("/ghg-factors/{factor_id}")
async def update_ghg_factor(
    factor_id: uuid.UUID,
    body: GhgFactorPatch,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    # AC-11: a note-less PATCH is rejected 400 and must not mutate the factor
    # or write a history row — mirrors setGhgFactor()'s existing contract.
    if not body.note or not body.note.strip():
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "note is required to change a GHG factor"
        )

    existing = (
        (
            await session.execute(
                text("SELECT factor FROM ghg_emission_factors WHERE id = :id"),
                {"id": factor_id},
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "GHG factor not found")

    new_factor = body.factor if body.factor is not None else existing["factor"]

    await session.execute(
        text(
            "UPDATE ghg_emission_factors SET factor = :factor, "
            "factor_source = COALESCE(:factor_source, factor_source), note = :note, "
            "updated_by_user_id = :updated_by, updated_at = now() WHERE id = :id"
        ),
        {
            "factor": new_factor,
            "factor_source": body.factor_source,
            "note": body.note,
            "updated_by": principal.user_id,
            "id": factor_id,
        },
    )
    await session.execute(
        text(
            "INSERT INTO ghg_emission_factor_history "
            "(factor_id, old_factor, new_factor, note, changed_by_user_id) "
            "VALUES (:factor_id, :old_factor, :new_factor, :note, :changed_by)"
        ),
        {
            "factor_id": factor_id,
            "old_factor": existing["factor"],
            "new_factor": new_factor,
            "note": body.note,
            "changed_by": principal.user_id,
        },
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="ghg_emission_factors",
        record_id=factor_id,
        action="update",
        reason=body.note,
    )
    await session.commit()
    return {"id": str(factor_id), "factor": float(new_factor)}
