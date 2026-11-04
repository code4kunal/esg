"""SPEC.md §5.5 — periodic ambient monitoring readings (D8-a, feeds the NC
register via AC-6)."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/monitoring", tags=["monitoring"])

CONTRIBUTOR_ROLES = (
    "esg_team",
    "site_manager",
    "project_manager",
    "operations",
    "hse",
    "admin",
)


class MonitoringReadingUpsert(BaseModel):
    param_key: str
    entity_id: uuid.UUID
    depot_id: uuid.UUID
    period: str
    # Phase 4 LOW finding: `float` on a write path for a numeric(12,4)
    # column risks float-rounding drift on exactly the kind of number
    # (ambient breach readings feeding the NC register) SPEC.md §6 says must
    # never use float/double precision. The read path already uses Decimal
    # (asyncpg maps numeric -> Decimal); this makes the write path match.
    value: Decimal


@router.get("/params")
async def list_monitoring_params(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, key, label, unit, limit_value, category, active "
                    "FROM monitoring_params WHERE active ORDER BY label"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


@router.post("/readings", status_code=status.HTTP_201_CREATED)
async def upsert_reading(
    body: MonitoringReadingUpsert,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    check_entity_scope(principal, body.entity_id)

    # Round-2 review MED finding: depot_id was validated only by its own FK,
    # not cross-checked against entity_id — a depot belonging to a
    # different entity was silently accepted (same bug class already fixed
    # on compliance.py's create path).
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

    param_row = (
        (
            await session.execute(
                text("SELECT id FROM monitoring_params WHERE key = :key"),
                {"key": body.param_key},
            )
        )
        .mappings()
        .first()
    )
    if param_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown monitoring param key")

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO monitoring_readings "
                    "(param_id, entity_id, depot_id, period, value, entered_by_user_id) "
                    "VALUES (:param_id, :entity_id, :depot_id, :period, :value, :entered_by) "
                    "ON CONFLICT (param_id, entity_id, depot_id, period) "
                    "DO UPDATE SET value = EXCLUDED.value, updated_at = now() "
                    "RETURNING id, param_id, entity_id, depot_id, period, value, "
                    "created_at, updated_at"
                ),
                {
                    "param_id": param_row["id"],
                    "entity_id": body.entity_id,
                    "depot_id": body.depot_id,
                    "period": body.period,
                    "value": body.value,
                    "entered_by": principal.user_id,
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="monitoring_readings",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
        depot_id=row["depot_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/readings")
async def list_readings(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    depot_id: Annotated[uuid.UUID | None, Query()] = None,
    period: Annotated[str | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = (
        "SELECT id, param_id, entity_id, depot_id, period, value, created_at, updated_at "
        "FROM monitoring_readings WHERE true"
    )
    params: dict = {}
    if entity_id is not None:
        query += " AND entity_id = :entity_id"
        params["entity_id"] = entity_id
    if depot_id is not None:
        query += " AND depot_id = :depot_id"
        params["depot_id"] = depot_id
    if period is not None:
        query += " AND period = :period"
        params["period"] = period
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]
