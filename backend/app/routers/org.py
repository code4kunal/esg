"""SPEC.md §5.2 — reference data, read-only in Phase 1 (seed-only via
migration, per TODO-ENTITY-CANON)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_roles
from app.db.session import get_db

router = APIRouter(prefix="/org", tags=["org"])


@router.get("/entities")
async def list_entities(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    entities = (
        (
            await session.execute(
                text(
                    "SELECT id, display_ref, name, short_name, active "
                    "FROM org_entities WHERE active ORDER BY name"
                )
            )
        )
        .mappings()
        .all()
    )
    depots = (
        (
            await session.execute(
                text(
                    "SELECT id, entity_id, display_ref, name, active "
                    "FROM org_depots WHERE active ORDER BY name"
                )
            )
        )
        .mappings()
        .all()
    )
    depots_by_entity: dict = {}
    for depot in depots:
        depots_by_entity.setdefault(depot["entity_id"], []).append(dict(depot))

    return [
        {**dict(entity), "depots": depots_by_entity.get(entity["id"], [])}
        for entity in entities
    ]
