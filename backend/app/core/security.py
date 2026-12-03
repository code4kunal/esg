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
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Annotated

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.siteops_permissions import esg_keys
from app.core.siteops_permissions import legacy_role as siteops_legacy_role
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
    # Site limits (Setup -> Users & access): permission -> the ESG site ids it
    # covers. A permission missing here covers every site.
    site_scope: Mapping[str, frozenset[uuid.UUID]] = field(default_factory=dict)

    def can(self, permission: str) -> bool:
        return permission in self.permissions

    def sites_for(self, permission: str) -> frozenset[uuid.UUID] | None:
        """None = every site; otherwise the sites `permission` covers (may be
        empty)."""
        if permission not in self.permissions:
            return frozenset()
        return self.site_scope.get(permission)

    def can_site(self, permission: str, site_id: uuid.UUID) -> bool:
        allowed = self.sites_for(permission)
        return allowed is None or site_id in allowed

    def site_filter(self, permission: str = "site.view") -> list[uuid.UUID] | None:
        """For SQL: `(CAST(:allowed AS uuid[]) IS NULL OR site_id = ANY(:allowed))`."""
        allowed = self.sites_for(permission)
        return None if allowed is None else list(allowed)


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
                    "SELECT id, username, display_name, active, siteops_permissions, siteops_roles, "
                    "siteops_site_ids, siteops_project_ids FROM esg_users WHERE id = :id"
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

    # ESG access maintained in SiteOps (snapshot taken at sign-in).
    siteops = SiteOpsAccess(
        keys=esg_keys(
            list(user_row["siteops_permissions"] or []),
            list(user_row["siteops_roles"] or []),
        ),
        site_ids=list(user_row["siteops_site_ids"] or []),
        project_ids=list(user_row["siteops_project_ids"] or []),
    )

    if role_row is None and not siteops.keys:
        # AC-1: a valid JWT with no ESG role — neither a local grant nor an
        # ESG permission in SiteOps — is a 403 everywhere, never a default.
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "no role assigned to this account"
        )

    legacy = role_row["role"] if role_row else siteops_legacy_role(siteops.keys)
    permissions, site_scope = await load_access(session, user_id, legacy, siteops)
    return Principal(
        user_id=user_row["id"],
        username=user_row["username"],
        display_name=user_row["display_name"],
        role=legacy,
        entity_scope=role_row["entity_scope"] if role_row else None,
        permissions=permissions,
        site_scope=site_scope,
    )


async def load_permissions(
    session: AsyncSession, user_id: uuid.UUID, legacy_role: str
) -> frozenset[str]:
    return (await load_access(session, user_id, legacy_role))[0]


@dataclass(frozen=True)
class SiteOpsAccess:
    """ESG keys from the person's SiteOps permissions ({"*"} = SiteOps admin)
    and the sites / projects SiteOps assigns them (both empty = every site)."""

    keys: set[str] = field(default_factory=set)
    site_ids: list[str] = field(default_factory=list)
    project_ids: list[str] = field(default_factory=list)


async def load_access(
    session: AsyncSession,
    user_id: uuid.UUID,
    legacy_role: str,
    siteops: SiteOpsAccess | None = None,
) -> tuple[frozenset[str], dict[str, frozenset[uuid.UUID]]]:
    """Permission keys from every active access role the user holds, and for
    each key the sites it covers. A grant with no project / site limit covers
    every site; limits are resolved to ESG sites on each request, so a site
    added to a project later is covered at once. A legacy
    `user_roles.role = 'admin'` keeps full access on every site."""
    if legacy_role == "admin" or (siteops is not None and "*" in siteops.keys):
        rows = (
            await session.execute(text("SELECT key FROM access_permissions"))
        ).scalars()
        return frozenset(rows), {}
    grants = (
        (
            await session.execute(
                text(
                    "SELECT rp.permission_key AS key, uar.scope_project_ref AS project, "
                    "uar.scope_site_ref AS site "
                    "FROM user_access_roles uar "
                    "JOIN access_roles r ON r.id = uar.role_id AND r.active "
                    "JOIN access_role_permissions rp ON rp.role_id = r.id "
                    "WHERE uar.user_id = :id"
                ),
                {"id": user_id},
            )
        )
        .mappings()
        .all()
    )
    projects = {g["project"] for g in grants if g["project"]}
    site_refs = {g["site"] for g in grants if g["site"]}
    by_project: dict[str, set[uuid.UUID]] = {}
    by_ref: dict[str, uuid.UUID] = {}
    if projects or site_refs:
        rows = (
            await session.execute(
                text(
                    "SELECT id, project_ref, siteops_site_id FROM esg_sites "
                    "WHERE project_ref = ANY(:p) OR siteops_site_id = ANY(:s)"
                ),
                {"p": list(projects), "s": list(site_refs)},
            )
        ).mappings()
        for row in rows:
            if row["project_ref"] in projects:
                by_project.setdefault(row["project_ref"], set()).add(row["id"])
            if row["siteops_site_id"] in site_refs:
                by_ref[row["siteops_site_id"]] = row["id"]
    unlimited: set[str] = set()
    limited: dict[str, set[uuid.UUID]] = {}
    for g in grants:
        key = g["key"]
        if not g["project"] and not g["site"]:
            unlimited.add(key)
            continue
        ids = limited.setdefault(key, set())
        if g["project"]:
            ids |= by_project.get(g["project"], set())
        if g["site"] and g["site"] in by_ref:
            ids.add(by_ref[g["site"]])
    if siteops is not None and siteops.keys:
        if not siteops.site_ids and not siteops.project_ids:
            unlimited |= siteops.keys
        else:
            mine = set(
                (
                    await session.execute(
                        text(
                            "SELECT id FROM esg_sites WHERE siteops_site_id = ANY(:s) "
                            "OR project_ref = ANY(:p)"
                        ),
                        {"s": siteops.site_ids, "p": siteops.project_ids},
                    )
                ).scalars()
            )
            for key in siteops.keys:
                limited.setdefault(key, set()).update(mine)
    permissions = frozenset(unlimited | set(limited))
    scope = {k: frozenset(v) for k, v in limited.items() if k not in unlimited}
    return permissions, scope


# Path parameters that name a site-owned record -> how to find its site. Every
# route checked with require_permission() is limited to the caller's sites
# through this, so a new site-level route only needs its id listed here.
_SITE_OF: dict[str, str | None] = {
    "site_id": None,
    "sc_id": "SELECT site_id FROM site_compliances WHERE id = :id",
    "doc_id": (
        "SELECT sc.site_id FROM compliance_documents d "
        "JOIN site_compliances sc ON sc.id = d.site_compliance_id WHERE d.id = :id"
    ),
    "finding_id": "SELECT site_id FROM esg_site_findings WHERE id = :id",
    "action_id": "SELECT site_id FROM esg_site_actions WHERE id = :id",
    "event_id": "SELECT site_id FROM esg_site_events WHERE id = :id",
    "plan_id": "SELECT site_id FROM esg_se_plan WHERE id = :id",
    "inspection_id": "SELECT site_id FROM esg_site_inspections WHERE id = :id",
    "training_id": "SELECT site_id FROM esg_trainings WHERE id = :id",
    "review_id": "SELECT site_id FROM esg_biannual_reviews WHERE id = :id",
    "import_id": "SELECT site_id FROM esg_monitoring_imports WHERE id = :id",
}


async def _site_of_request(request: Request, session: AsyncSession) -> uuid.UUID | None:
    params = request.path_params
    for name, sql in _SITE_OF.items():
        raw = params.get(name)
        if raw is None:
            continue
        try:
            rid = uuid.UUID(str(raw))
        except ValueError:
            return None
        if sql is None:
            return rid
        return (await session.execute(text(sql), {"id": rid})).scalar_one_or_none()
    return None


def require_site_access(
    principal: Principal, permission: str, site_id: uuid.UUID
) -> None:
    """For a site named in the request body or query (not the path)."""
    if not principal.can_site(permission, site_id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "this site is outside your ESG access"
        )


def require_permission(permission: str):
    """Dependency factory: 403 unless the caller holds `permission`."""

    async def _dependency(
        request: Request,
        principal: Annotated[Principal, Depends(get_current_principal)],
        session: Annotated[AsyncSession, Depends(get_db)],
    ) -> Principal:
        if not principal.can(permission):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"missing permission '{permission}'",
            )
        if principal.sites_for(permission) is not None:
            site_id = await _site_of_request(request, session)
            if site_id is not None:
                require_site_access(principal, permission, site_id)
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
