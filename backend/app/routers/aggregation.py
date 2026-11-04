"""SPEC.md §5.10 — Layer 3 read-only aggregation endpoints. No new tables."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import Audience, EsgRole
from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.services.ghg_calc import compute_ghg
from app.services.nc_register import build_nc_register

router = APIRouter(prefix="/aggregation", tags=["aggregation"])


@router.get("/nc-register")
async def nc_register(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    depot_id: Annotated[uuid.UUID | None, Query()] = None,
    # Phase 4 HIGH finding: `audience` was an unvalidated free string compared
    # `== "external"` — any other spelling (typo, wrong case) fell through to
    # the unredacted branch and leaked withheld_external rows. A Literal type
    # makes FastAPI 422 anything else before the handler runs, closing the
    # fail-OPEN redaction gap structurally rather than with an in-handler default.
    audience: Annotated[Audience, Query()] = "internal",
):
    # Round-2 review HIGH finding: entity_scope enforcement (round-1 HIGH)
    # was wired into compliance/audits/monitoring/indicators/esms but missed
    # this read-only aggregation layer — a scoped site_manager calling this
    # with no entity_id filter got the whole group's NC register, including
    # audience=internal's unredacted rows for entities outside their scope.
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    return await build_nc_register(
        session, entity_id=entity_id, depot_id=depot_id, audience=audience
    )


@router.get("/ghg")
async def ghg(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    period: Annotated[str, Query()],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    return await compute_ghg(session, entity_id=entity_id, period=period)


@router.get("/escalations")
async def escalations(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    # Phase 4 MED finding: an invalid role string here previously reached
    # Postgres's `escalated_to_role = :role` comparison against the
    # esg_role enum column and raised an unhandled DBAPIError -> 500.
    role: Annotated[EsgRole | None, Query()] = None,
):
    """Thin Phase-1 implementation (SPEC.md §5.10) — reads the materialized
    `escalations` table, filtered by `escalated_to_role` when `role` is
    given. The daily recompute job (`POST /internal/escalations/recompute`)
    is out of scope for this read path.

    Round-2 review HIGH finding: a scoped caller got every entity's
    escalations, not just their own. `escalations` has no `entity_id`
    column of its own (it's polymorphic — `source_type` is one of
    `compliance_records`/`indicator_values`/`policies`, `source_id` points
    into whichever one), so the scope check is an `EXISTS` against each
    possible source table's own `entity_id`/`project_id` rather than a
    direct column comparison."""
    query = (
        "SELECT id, source_type, source_id, level, severity, owner_user_id, "
        "escalated_to_role, days_overdue, computed_at FROM escalations e WHERE true"
    )
    params: dict = {}
    if role is not None:
        query += " AND e.escalated_to_role = :role"
        params["role"] = role
    if principal.entity_scope is not None:
        query += (
            " AND ("
            "  (e.source_type = 'compliance_records' AND EXISTS ("
            "    SELECT 1 FROM compliance_records cr "
            "    WHERE cr.id = e.source_id AND cr.entity_id = :entity_scope"
            "  ))"
            "  OR (e.source_type = 'indicator_values' AND EXISTS ("
            "    SELECT 1 FROM indicator_values iv "
            "    WHERE iv.id = e.source_id AND iv.project_id = :entity_scope"
            "  ))"
            "  OR (e.source_type = 'policies' AND EXISTS ("
            "    SELECT 1 FROM policies p "
            "    WHERE p.id = e.source_id AND p.entity_id = :entity_scope"
            "  ))"
            " )"
        )
        params["entity_scope"] = principal.entity_scope
    query += " ORDER BY level DESC, computed_at DESC"
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]
