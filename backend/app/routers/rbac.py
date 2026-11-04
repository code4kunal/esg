"""SPEC.md §5.1 — admin-only user + role provisioning. AC-2 (non-admin -> 403)
lives here."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, hash_password, require_roles
from app.db.session import get_db
from app.schemas.rbac import CreateUserRequest, UpdateUserRequest
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/rbac", tags=["rbac"])


@router.post("/users", status_code=status.HTTP_201_CREATED)
async def create_user(
    body: CreateUserRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    existing = (
        await session.execute(
            text("SELECT id FROM esg_users WHERE username = :u"), {"u": body.username}
        )
    ).first()
    if existing is not None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "username already exists")

    user_row = (
        (
            await session.execute(
                text(
                    "INSERT INTO esg_users (username, password_hash, display_name) "
                    "VALUES (:username, :password_hash, :display_name) "
                    "RETURNING id, username, display_name, active, created_at, updated_at"
                ),
                {
                    "username": body.username,
                    "password_hash": hash_password(body.password),
                    "display_name": body.display_name,
                },
            )
        )
        .mappings()
        .first()
    )

    await session.execute(
        text(
            "INSERT INTO user_roles (user_id, role, entity_scope, granted_by_user_id) "
            "VALUES (:user_id, :role, :entity_scope, :granted_by)"
        ),
        {
            "user_id": user_row["id"],
            "role": body.role,
            "entity_scope": body.entity_scope,
            "granted_by": principal.user_id,
        },
    )

    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_users",
        record_id=user_row["id"],
        action="create",
    )
    await session.commit()
    return {**dict(user_row), "role": body.role, "entity_scope": body.entity_scope}


@router.get("/users")
async def list_users(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT u.id, u.username, u.display_name, u.active, u.created_at, "
                    "r.role, r.entity_scope FROM esg_users u "
                    "LEFT JOIN user_roles r ON r.user_id = u.id ORDER BY u.created_at"
                )
            )
        )
        .mappings()
        .all()
    )
    return [dict(r) for r in rows]


@router.patch("/users/{user_id}")
async def update_user(
    user_id: uuid.UUID,
    body: UpdateUserRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    existing = (
        await session.execute(
            text("SELECT id FROM esg_users WHERE id = :id"), {"id": user_id}
        )
    ).first()
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user not found")

    if body.password is not None:
        await session.execute(
            text(
                "UPDATE esg_users SET password_hash = :ph, updated_at = now() WHERE id = :id"
            ),
            {"ph": hash_password(body.password), "id": user_id},
        )
    if body.active is not None:
        await session.execute(
            text(
                "UPDATE esg_users SET active = :active, updated_at = now() WHERE id = :id"
            ),
            {"active": body.active, "id": user_id},
        )
    # Round-2 review MED finding: COALESCE(:entity_scope, entity_scope) made
    # explicitly un-scoping a user (PATCH {"entity_scope": null}) impossible
    # — indistinguishable from omitting the key entirely, both left the
    # column unchanged. Now that entity_scope is actually enforced
    # (check_entity_scope across every scoped router), an admin who
    # mis-scoped a user had no way back to "unscoped" through this
    # endpoint. `model_fields_set` distinguishes "field present in the
    # request body" (even if its value is null) from "field omitted".
    fields_set = body.model_fields_set
    if "role" in fields_set or "entity_scope" in fields_set:
        set_parts = []
        params: dict = {"id": user_id}
        if "role" in fields_set:
            set_parts.append("role = :role")
            params["role"] = body.role
        if "entity_scope" in fields_set:
            set_parts.append("entity_scope = :entity_scope")
            params["entity_scope"] = body.entity_scope
        set_parts.append("updated_at = now()")
        await session.execute(
            text(f"UPDATE user_roles SET {', '.join(set_parts)} WHERE user_id = :id"),
            params,
        )

    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_users",
        record_id=user_id,
        action="update",
    )
    await session.commit()
    return {"id": str(user_id), "updated": True}


@router.delete("/users/{user_id}")
async def revoke_user(
    user_id: uuid.UUID,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles("admin"))],
):
    result = await session.execute(
        text("UPDATE esg_users SET active = false, updated_at = now() WHERE id = :id"),
        {"id": user_id},
    )
    if result.rowcount == 0:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user not found")

    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_users",
        record_id=user_id,
        action="delete",
    )
    await session.commit()
    return {"id": str(user_id), "active": False}
