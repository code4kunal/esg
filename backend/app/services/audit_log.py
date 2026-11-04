"""Writes `audit_trail` rows. Every caller is responsible for executing this
inside the same session/transaction as the status-changing write it documents
(no separate commit here) — see SPEC.md §5.7 / §8 on transactional atomicity."""

from __future__ import annotations

import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal


async def write_audit_trail(
    session: AsyncSession,
    *,
    principal: Principal,
    record_type: str,
    record_id: uuid.UUID,
    action: str,
    previous_status: str | None = None,
    new_status: str | None = None,
    reason: str | None = None,
    entity_id: uuid.UUID | None = None,
    depot_id: uuid.UUID | None = None,
) -> None:
    await session.execute(
        text(
            "INSERT INTO audit_trail "
            "(actor_user_id, actor_username, actor_role, entity_id, depot_id, "
            " record_type, record_id, action, previous_status, new_status, reason) "
            "VALUES (:actor_user_id, :actor_username, :actor_role, :entity_id, :depot_id, "
            " :record_type, :record_id, :action, :previous_status, :new_status, :reason)"
        ),
        {
            "actor_user_id": principal.user_id,
            "actor_username": principal.username,
            "actor_role": principal.role,
            "entity_id": entity_id,
            "depot_id": depot_id,
            "record_type": record_type,
            "record_id": record_id,
            "action": action,
            "previous_status": previous_status,
            "new_status": new_status,
            "reason": reason,
        },
    )
