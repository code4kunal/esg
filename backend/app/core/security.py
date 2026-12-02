"""Password hashing + JWT issue/verify + the auth/RBAC FastAPI dependencies.

SPEC.md §4/D9: ESG owns identity natively. Every `/api/v1/*` call (other than
the two public auth endpoints) authenticates against ESG's own JWT, verified
locally — no per-request dependency on ea-platform.

Verified APIs (SPEC.md §12):
- `jwt.encode(payload, key, algorithm=...)` — `algorithm` has no safe default,
  always pass it explicitly.
- `jwt.decode(jwt, key, algorithms=[...])` — `algorithms` must be an explicit
  list even for single-algorithm verification.
- `argon2.PasswordHasher.verify` raises `VerifyMismatchError` on mismatch, it
  never returns False.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import get_db

settings = get_settings()
password_hasher = PasswordHasher()

_bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        password_hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False
    return True


def create_access_token(user_id: uuid.UUID) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": now + timedelta(hours=24),
    }
    return jwt.encode(
        payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM
    )


def decode_access_token(token: str) -> dict:
    return jwt.decode(
        token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM]
    )


@dataclass(frozen=True)
class Principal:
    user_id: uuid.UUID
    username: str
    display_name: str
    role: str
    entity_scope: uuid.UUID | None
    # Permission keys from access roles (SCHEMA_0002_sites.sql). New code checks
    # these via require_permission(), never role names.
    permissions: frozenset[str] = frozenset()

    def can(self, permission: str) -> bool:
        return permission in self.permissions


async def get_current_principal(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)
    ],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> Principal:
    if credentials is None or not credentials.credentials:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "missing bearer token")

    try:
        payload = decode_access_token(credentials.credentials)
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "invalid or expired token"
        ) from exc

    raw_user_id = payload.get("sub")
    try:
        user_id = uuid.UUID(str(raw_user_id))
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "invalid token subject"
        ) from exc

    user_row = (
        (
            await session.execute(
                text(
                    "SELECT id, username, display_name, active FROM esg_users WHERE id = :id"
                ),
                {"id": user_id},
            )
        )
        .mappings()
        .first()
    )

    if user_row is None or not user_row["active"]:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "unknown or inactive user")

    role_row = (
        (
            await session.execute(
                text("SELECT role, entity_scope FROM user_roles WHERE user_id = :id"),
                {"id": user_id},
            )
        )
        .mappings()
        .first()
    )

    if role_row is None:
        # AC-1: a valid JWT with zero rows in user_roles is a 403 everywhere,
        # never a silent default role.
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "no role assigned to this account"
        )

    return Principal(
        user_id=user_row["id"],
        username=user_row["username"],
        display_name=user_row["display_name"],
        role=role_row["role"],
        entity_scope=role_row["entity_scope"],
        permissions=await load_permissions(session, user_id, role_row["role"]),
    )


async def load_permissions(
    session: AsyncSession, user_id: uuid.UUID, legacy_role: str
) -> frozenset[str]:
    """Union of the permission keys of every active access role the user holds.
    A legacy `user_roles.role = 'admin'` keeps full access during the move to
    permission keys, so existing admin accounts are not locked out."""
    if legacy_role == "admin":
        sql = "SELECT key FROM access_permissions"
    else:
        sql = (
            "SELECT DISTINCT rp.permission_key AS key "
            "FROM user_access_roles uar "
            "JOIN access_roles r ON r.id = uar.role_id AND r.active "
            "JOIN access_role_permissions rp ON rp.role_id = r.id "
            "WHERE uar.user_id = :id"
        )
    rows = (await session.execute(text(sql), {"id": user_id})).scalars().all()
    return frozenset(rows)


def require_permission(permission: str):
    """Dependency factory: 403 unless the caller holds `permission`."""

    async def _dependency(
        principal: Annotated[Principal, Depends(get_current_principal)],
    ) -> Principal:
        if not principal.can(permission):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"missing permission '{permission}'",
            )
        return principal

    return _dependency


def require_roles(*roles: str):
    """Dependency factory. No roles given = any authenticated caller with a
    user_roles row (still 403s on a role-less account, per AC-1)."""

    async def _dependency(
        principal: Annotated[Principal, Depends(get_current_principal)],
    ) -> Principal:
        if roles and principal.role not in roles:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"role '{principal.role}' is not permitted to call this endpoint",
            )
        return principal

    return _dependency


def check_entity_scope(principal: Principal, entity_id: uuid.UUID | None) -> None:
    """Phase 4 HIGH finding: `user_roles.entity_scope` was persisted,
    admin-settable (POST/PATCH /rbac/users), and loaded onto every Principal
    — but never consulted by a single query. An admin scoping a site_manager
    to one depot got zero enforcement anywhere. Call this at every
    entity-keyed write (and read, where results must be constrained) —
    `principal.entity_scope is None` means "all entities" (unscoped, e.g.
    esg_team/admin), matching SPEC.md §3/D2's role table. `entity_id=None`
    (an endpoint that doesn't target a specific entity, e.g. a cross-entity
    aggregation with no entity_id filter supplied) is allowed through
    unconditionally — scope narrows what a scoped user CAN touch, it doesn't
    retroactively force every call to specify an entity."""
    if principal.entity_scope is None:
        return
    if entity_id is None:
        return
    if entity_id != principal.entity_scope:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "this account is scoped to a single entity and may not access a different one",
        )
