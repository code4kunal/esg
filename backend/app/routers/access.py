"""Who has ESG access, and with which role (Setup → Users & access).

People sign in through SiteOps; ESG decides what they may do. An ESG account
is matched to a SiteOps sign-in by the email's local part (see
routers/auth.py `microsoft_exchange`), so access is granted ahead of the
person's first sign-in by picking them from SiteOps here.

A grant is one role, optionally limited to a project (esg_sites.project_ref)
or one site (esg_sites.siteops_site_id). The legacy `user_roles` row that
`get_current_principal` requires is kept in step with the grants: no grants
means no row, i.e. 403 everywhere.

    GET    /access/roles                       roles, permissions, projects / sites
    GET    /access/users                       ESG accounts and their grants
    POST   /access/users                       give a SiteOps person a role
    POST   /access/users/{id}/grants           add another role / scope
    DELETE /access/users/{id}/grants/{grant}   remove one
    PATCH  /access/users/{id}                  switch the account on / off
    DELETE /access/users/{id}                  delete: every role goes, no sign-in,
                                               off the list; adding them again restores it
"""

from __future__ import annotations

import secrets
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, hash_password, require_permission
from app.db.session import get_db
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/access", tags=["access"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_manage = Annotated[Principal, Depends(require_permission("access.manage"))]

# access role key -> legacy user_roles.role (esg_role enum) for audit snapshots
LEGACY_ROLE = {
    "admin": "admin",
    "esg_lead": "esg_team",
    "esg_champion": "esg_team",
    "project_manager": "project_manager",
    "legal_head": "legal",
    "safety_head": "hse",
    "finance_manager": "finance",
    "hr_compliance": "hr",
    "mis_head": "reviewer",
    "ohs_officer": "hse",
    "ohs_trainer": "hse",
    "site_hr_officer": "hr",
    "finance_officer": "finance",
    "engg_maintenance": "operations",
    "it_support": "operations",
    "esg_team": "esg_team",
    "approver": "approver",
    "reviewer": "reviewer",
    "site_manager": "site_manager",
    "hse": "hse",
    "data_contributor": "operations",
    "legal": "legal",
}
# When a person holds several roles, the snapshot shows the broadest one.
LEGACY_ORDER = list(LEGACY_ROLE)


class GrantIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    role_key: str = Field(alias="roleKey", min_length=1, max_length=60)
    project_ref: str | None = Field(default=None, alias="projectRef", max_length=200)
    site_ref: str | None = Field(default=None, alias="siteRef", max_length=200)


class UserIn(GrantIn):
    email: str = Field(min_length=3, max_length=320)
    name: str = Field(min_length=1, max_length=200)
    siteops_user_id: str | None = Field(
        default=None, alias="siteopsUserId", max_length=200
    )


class UserPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    active: bool


# ----------------------------------------------------------------- helpers


async def _roles(session: AsyncSession) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                text(
                    "SELECT r.id, r.key, r.name, r.description, "
                    "COALESCE(array_agg(rp.permission_key ORDER BY rp.permission_key) "
                    "FILTER (WHERE rp.permission_key IS NOT NULL), '{}') AS permissions "
                    "FROM access_roles r "
                    "LEFT JOIN access_role_permissions rp ON rp.role_id = r.id "
                    "WHERE r.active GROUP BY r.id"
                )
            )
        )
        .mappings()
        .all()
    )
    order = {k: i for i, k in enumerate(LEGACY_ORDER)}
    return sorted(
        (
            {
                "key": r["key"],
                "name": r["name"],
                "description": r["description"],
                "permissions": list(r["permissions"]),
            }
            for r in rows
        ),
        key=lambda r: order.get(r["key"], len(order)),
    )


async def _users(session: AsyncSession, user_id: uuid.UUID | None = None) -> list[dict]:
    users = (
        (
            await session.execute(
                text(
                    "SELECT id, username, display_name, email, siteops_user_id, active "
                    "FROM esg_users u WHERE id = :id OR (CAST(:id AS uuid) IS NULL "
                    # switched off and no role left = deleted, so not listed
                    "AND (active OR EXISTS (SELECT 1 FROM user_access_roles g "
                    "  WHERE g.user_id = u.id))) "
                    "ORDER BY lower(display_name)"
                ),
                {"id": user_id},
            )
        )
        .mappings()
        .all()
    )
    grants = (
        (
            await session.execute(
                text(
                    "SELECT g.id, g.user_id, r.key AS role_key, r.name AS role_name, "
                    "g.scope_project_ref, g.scope_site_ref, g.created_at, "
                    "(SELECT max(s.project_name) FROM esg_sites s "
                    "  WHERE s.project_ref = g.scope_project_ref) AS project_name, "
                    "(SELECT max(s.name) FROM esg_sites s "
                    "  WHERE s.siteops_site_id = g.scope_site_ref) AS site_name "
                    "FROM user_access_roles g JOIN access_roles r ON r.id = g.role_id "
                    "WHERE (CAST(:id AS uuid) IS NULL OR g.user_id = :id) "
                    "ORDER BY g.created_at"
                ),
                {"id": user_id},
            )
        )
        .mappings()
        .all()
    )
    by_user: dict[uuid.UUID, list[dict]] = {}
    for g in grants:
        by_user.setdefault(g["user_id"], []).append(
            {
                "id": str(g["id"]),
                "roleKey": g["role_key"],
                "roleName": g["role_name"],
                "projectRef": g["scope_project_ref"],
                "projectName": g["project_name"],
                "siteRef": g["scope_site_ref"],
                "siteName": g["site_name"],
            }
        )
    return [
        {
            "id": str(u["id"]),
            "username": u["username"],
            "name": u["display_name"],
            "email": u["email"],
            "siteopsUserId": u["siteops_user_id"],
            "active": u["active"],
            "grants": by_user.get(u["id"], []),
        }
        for u in users
    ]


async def _one(session: AsyncSession, user_id: uuid.UUID) -> dict:
    rows = await _users(session, user_id)
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user not found")
    return rows[0]


async def _role_id(session: AsyncSession, key: str) -> uuid.UUID:
    rid = (
        await session.execute(
            text("SELECT id FROM access_roles WHERE key = :k AND active"), {"k": key}
        )
    ).scalar_one_or_none()
    if rid is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"unknown role '{key}'"
        )
    return rid


async def _check_scope(
    session: AsyncSession, body: GrantIn
) -> tuple[str | None, str | None]:
    project = (body.project_ref or "").strip() or None
    site = (body.site_ref or "").strip() or None
    if project and site:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "limit the role to a project or to one site, not both",
        )
    if body.role_key == "admin" and (project or site):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Admin cannot be limited to a project or site",
        )
    if project:
        found = (
            await session.execute(
                text("SELECT 1 FROM esg_sites WHERE project_ref = :p LIMIT 1"),
                {"p": project},
            )
        ).first()
        if not found:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "no ESG site belongs to that project",
            )
    if site:
        found = (
            await session.execute(
                text("SELECT 1 FROM esg_sites WHERE siteops_site_id = :s"), {"s": site}
            )
        ).first()
        if not found:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "that site is not in ESG"
            )
    return project, site


async def _active_admins(session: AsyncSession) -> set[uuid.UUID]:
    """Active accounts with full access (admin grant, or a legacy admin row)."""
    rows = (
        await session.execute(
            text(
                "SELECT u.id FROM esg_users u WHERE u.active AND ("
                " EXISTS (SELECT 1 FROM user_access_roles g JOIN access_roles r "
                "   ON r.id = g.role_id WHERE g.user_id = u.id AND r.key = 'admin')"
                " OR EXISTS (SELECT 1 FROM user_roles ur "
                "   WHERE ur.user_id = u.id AND ur.role = 'admin'))"
            )
        )
    ).scalars()
    return set(rows)


async def _sync_legacy(
    session: AsyncSession, user_id: uuid.UUID, actor: uuid.UUID
) -> None:
    keys = set(
        (
            await session.execute(
                text(
                    "SELECT r.key FROM user_access_roles g JOIN access_roles r "
                    "ON r.id = g.role_id WHERE g.user_id = :id"
                ),
                {"id": user_id},
            )
        ).scalars()
    )
    if not keys:
        await session.execute(
            text("DELETE FROM user_roles WHERE user_id = :id"), {"id": user_id}
        )
        return
    legacy = next(LEGACY_ROLE[k] for k in LEGACY_ORDER if k in keys)
    await session.execute(
        text(
            "INSERT INTO user_roles (user_id, role, granted_by_user_id) "
            "VALUES (:id, CAST(:role AS esg_role), :by) "
            "ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, "
            "entity_scope = NULL, updated_at = now()"
        ),
        {"id": user_id, "role": legacy, "by": actor},
    )


async def _grant(
    session: AsyncSession, user_id: uuid.UUID, body: GrantIn, principal: Principal
) -> None:
    role_id = await _role_id(session, body.role_key)
    project, site = await _check_scope(session, body)
    inserted = (
        await session.execute(
            text(
                "INSERT INTO user_access_roles "
                "(user_id, role_id, scope_project_ref, scope_site_ref, granted_by_user_id) "
                "VALUES (:u, :r, :p, :s, :by) ON CONFLICT DO NOTHING RETURNING id"
            ),
            {
                "u": user_id,
                "r": role_id,
                "p": project,
                "s": site,
                "by": principal.user_id,
            },
        )
    ).scalar_one_or_none()
    if inserted is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "this person already has that role"
        )
    await _sync_legacy(session, user_id, principal.user_id)
    await write_audit_trail(
        session,
        principal=principal,
        record_type="access",
        record_id=user_id,
        action="grant",
        new_status=body.role_key,
        reason=f"project={project}"
        if project
        else f"site={site}"
        if site
        else "all sites",
    )


# ---------------------------------------------------------------- endpoints


@router.get("/roles")
async def list_roles(session: Db, principal: Can_manage) -> dict:
    perms = (
        (await session.execute(text("SELECT key, description FROM access_permissions")))
        .mappings()
        .all()
    )
    sites = (
        (
            await session.execute(
                text(
                    "SELECT siteops_site_id, name, project_ref, project_name "
                    "FROM esg_sites ORDER BY lower(name)"
                )
            )
        )
        .mappings()
        .all()
    )
    projects: dict[str, str] = {}
    for st in sites:
        if st["project_ref"]:
            projects.setdefault(
                st["project_ref"], st["project_name"] or st["project_ref"]
            )
    return {
        "roles": await _roles(session),
        "permissions": {p["key"]: p["description"] for p in perms},
        # what a role can be limited to (Setup → Users & access)
        "projects": [
            {"ref": k, "name": v}
            for k, v in sorted(projects.items(), key=lambda x: x[1])
        ],
        "sites": [
            {
                "ref": st["siteops_site_id"],
                "name": st["name"],
                "projectName": st["project_name"],
            }
            for st in sites
        ],
    }


@router.get("/users")
async def list_users(session: Db, principal: Can_manage) -> dict:
    return {"users": await _users(session), "me": str(principal.user_id)}


@router.post("/users", status_code=status.HTTP_201_CREATED)
async def add_user(body: UserIn, session: Db, principal: Can_manage) -> dict:
    email = body.email.strip().lower()
    if "@" not in email:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "a valid email is needed"
        )
    username = email.split("@")[0]
    sid = (body.siteops_user_id or "").strip() or None
    row = (
        (
            await session.execute(
                text("SELECT id, email FROM esg_users WHERE username = :u"),
                {"u": username},
            )
        )
        .mappings()
        .first()
    )
    if row is not None and row["email"] and row["email"].lower() != email:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"another ESG account already uses the sign-in name '{username}'",
        )
    # The same SiteOps person under another email (it was changed in SiteOps):
    # one person, one account.
    same = (
        (
            await session.execute(
                text(
                    "SELECT id, email, username, active FROM esg_users "
                    "WHERE siteops_user_id = :sid"
                ),
                {"sid": sid},
            )
        )
        .mappings()
        .first()
        if sid
        else None
    )
    if same is not None and row is None:
        row = same  # carry the account over to the new email
    elif same is not None and row is not None and same["id"] != row["id"]:
        if same["active"]:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "this person already has an ESG account as "
                f"{same['email'] or same['username']} — delete that one first",
            )
        await session.execute(
            text("UPDATE esg_users SET siteops_user_id = NULL WHERE id = :id"),
            {"id": same["id"]},
        )
    if row is not None:
        user_id = row["id"]
        await session.execute(
            text(
                "UPDATE esg_users SET active = true, username = :u, email = :e, "
                "siteops_user_id = COALESCE(siteops_user_id, :sid), updated_at = now() "
                "WHERE id = :id"
            ),
            {"id": user_id, "u": username, "e": email, "sid": sid},
        )
    else:
        user_id = (
            await session.execute(
                text(
                    "INSERT INTO esg_users "
                    "(username, password_hash, display_name, email, siteops_user_id) "
                    "VALUES (:u, :pw, :dn, :e, :sid) RETURNING id"
                ),
                {
                    "u": username,
                    # SiteOps sign-in only: the local password is never usable.
                    "pw": hash_password(secrets.token_urlsafe(32)),
                    "dn": body.name.strip(),
                    "e": email,
                    "sid": sid,
                },
            )
        ).scalar_one()
    await _grant(session, user_id, body, principal)
    await session.commit()
    return await _one(session, user_id)


@router.post("/users/{user_id}/grants", status_code=status.HTTP_201_CREATED)
async def add_grant(
    user_id: uuid.UUID, body: GrantIn, session: Db, principal: Can_manage
) -> dict:
    await _one(session, user_id)
    await _grant(session, user_id, body, principal)
    await session.commit()
    return await _one(session, user_id)


@router.delete("/users/{user_id}/grants/{grant_id}")
async def remove_grant(
    user_id: uuid.UUID, grant_id: uuid.UUID, session: Db, principal: Can_manage
) -> dict:
    grant = (
        (
            await session.execute(
                text(
                    "SELECT g.id, r.key FROM user_access_roles g "
                    "JOIN access_roles r ON r.id = g.role_id "
                    "WHERE g.id = :g AND g.user_id = :u"
                ),
                {"g": grant_id, "u": user_id},
            )
        )
        .mappings()
        .first()
    )
    if grant is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "role not found for this person")
    if grant["key"] == "admin":
        if user_id == principal.user_id:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "you cannot remove your own Admin role"
            )
        if (await _active_admins(session)) - {user_id} == set():
            raise HTTPException(
                status.HTTP_409_CONFLICT, "ESG must keep at least one Admin"
            )
    await session.execute(
        text("DELETE FROM user_access_roles WHERE id = :g"), {"g": grant_id}
    )
    await _sync_legacy(session, user_id, principal.user_id)
    await write_audit_trail(
        session,
        principal=principal,
        record_type="access",
        record_id=user_id,
        action="revoke",
        previous_status=grant["key"],
    )
    await session.commit()
    return await _one(session, user_id)


@router.delete("/users/{user_id}")
async def delete_user(user_id: uuid.UUID, session: Db, principal: Can_manage) -> dict:
    """Delete a person from ESG. The account row stays (uploads, approvals and
    the audit trail point at it) but has no role, cannot sign in and is not
    listed. Giving them access again brings it back."""
    before = await _one(session, user_id)
    if user_id == principal.user_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "you cannot delete yourself")
    if (await _active_admins(session)) - {user_id} == set():
        raise HTTPException(
            status.HTTP_409_CONFLICT, "ESG must keep at least one Admin"
        )
    await session.execute(
        text("DELETE FROM user_access_roles WHERE user_id = :id"), {"id": user_id}
    )
    await _sync_legacy(session, user_id, principal.user_id)
    await session.execute(
        text("UPDATE esg_users SET active = false, updated_at = now() WHERE id = :id"),
        {"id": user_id},
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="access",
        record_id=user_id,
        action="delete",
        previous_status=", ".join(g["roleKey"] for g in before["grants"]) or "no role",
        new_status="deleted",
        reason=before["email"] or before["username"],
    )
    await session.commit()
    return {"deleted": str(user_id)}


@router.patch("/users/{user_id}")
async def set_active(
    user_id: uuid.UUID, body: UserPatch, session: Db, principal: Can_manage
) -> dict:
    before = await _one(session, user_id)
    if not body.active:
        if user_id == principal.user_id:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "you cannot switch off your own access"
            )
        if (await _active_admins(session)) - {user_id} == set():
            raise HTTPException(
                status.HTTP_409_CONFLICT, "ESG must keep at least one Admin"
            )
    await session.execute(
        text("UPDATE esg_users SET active = :a, updated_at = now() WHERE id = :id"),
        {"a": body.active, "id": user_id},
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="access",
        record_id=user_id,
        action="activate" if body.active else "deactivate",
        previous_status="active" if before["active"] else "inactive",
        new_status="active" if body.active else "inactive",
    )
    await session.commit()
    return await _one(session, user_id)
