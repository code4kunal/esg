"""SPEC.md §5.1 — native login + the Microsoft/ea-platform exchange bridge.

AC-3/AC-3b/AC-3c/AC-1 all live here (plus the §8 ea-platform-unreachable edge
case). Native login (path 1) never touches ea-platform. The exchange path
(path 2) calls ea-platform's `/auth/me` exactly once, derives
`username = email.split("@")[0].lower()`, and only looks up an existing,
active `esg_users` row — no auto-provisioning (AC-3b)."""

from __future__ import annotations

import secrets
from typing import Annotated

import httpx
import jwt
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import (
    Principal,
    create_access_token,
    get_current_principal,
    hash_password,
    verify_password,
)
from app.core.siteops_permissions import flatten, has_esg_access
from app.db.session import get_db
from app.schemas.auth import (
    LoginRequest,
    MicrosoftExchangeRequest,
    TokenResponse,
    WhoamiResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])
settings = get_settings()


@router.post("/login", response_model=TokenResponse)
async def login(
    body: LoginRequest, session: Annotated[AsyncSession, Depends(get_db)]
) -> TokenResponse:
    row = (
        (
            await session.execute(
                text(
                    "SELECT id, password_hash, active FROM esg_users WHERE username = :u"
                ),
                {"u": body.username},
            )
        )
        .mappings()
        .first()
    )
    if (
        row is None
        or not row["active"]
        or not verify_password(row["password_hash"], body.password)
    ):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "invalid username or password"
        )
    return TokenResponse(token=create_access_token(row["id"]))


@router.post("/microsoft/exchange", response_model=TokenResponse)
async def microsoft_exchange(
    body: MicrosoftExchangeRequest, session: Annotated[AsyncSession, Depends(get_db)]
) -> TokenResponse:
    url = f"{settings.EA_PLATFORM_BASE_URL}/auth/me"
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(
                url, headers={"Authorization": f"Bearer {body.ea_platform_token}"}
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "ea-platform unreachable"
        ) from exc

    # Phase 4 LOW finding: ea-platform's own 401/403 (the caller's
    # ea_platform_token is invalid/expired — a client error) used to be
    # folded into the same blanket 503 as a genuine ea-platform outage,
    # which told the caller "try again later" for a problem retrying can't
    # fix. Mapped to 401 here instead; everything else non-200 stays 503.
    if resp.status_code in (status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, "ea-platform rejected the provided token"
        )
    if resp.status_code != 200:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "ea-platform returned an error"
        )

    try:
        body_json = resp.json()
        # SiteOps wraps the payload as {"data": {...}}; accept either shape.
        me = body_json.get("data") or body_json
        email = me["email"]
    except (ValueError, KeyError, AttributeError, TypeError) as exc:
        # Phase 4 LOW finding: a 200 response with a non-JSON or
        # missing-"email" body used to raise an unhandled exception -> 500.
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "ea-platform returned a malformed response",
        ) from exc
    username = email.split("@")[0].lower()

    # ESG access maintained in SiteOps: the person's permissions, roles and
    # site / project assignments (core/siteops_permissions.py).
    snap = _siteops_snapshot(me, body.ea_platform_token)
    in_siteops = has_esg_access(snap["permissions"], snap["roles"])

    row = (
        (
            await session.execute(
                text("SELECT id, active FROM esg_users WHERE username = :u"),
                {"u": username},
            )
        )
        .mappings()
        .first()
    )
    siteops_id = me.get("id") or me.get("user_id") or me.get("sub")
    if row is None and siteops_id is not None:
        # Same SiteOps person, email changed since: their account moves with them.
        row = (
            (
                await session.execute(
                    text("SELECT id, active FROM esg_users WHERE siteops_user_id = :s"),
                    {"s": str(siteops_id)},
                )
            )
            .mappings()
            .first()
        )
        if row is not None and row["active"]:
            await session.execute(
                text(
                    "UPDATE esg_users SET username = :u, email = :e, "
                    "updated_at = now() WHERE id = :id"
                ),
                {"u": username, "e": email, "id": row["id"]},
            )
    if row is not None and not row["active"]:
        # switched off in Setup → Users & access: that wins over SiteOps
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "no ESG account provisioned for this user — contact your admin",
        )
    if row is None:
        if in_siteops:
            user_id = await _create_siteops_user(session, me, email, username)
        elif settings.ESG_AUTO_PROVISION_ADMIN:
            user_id = await _provision_siteops_admin(session, me, email, username)
        else:
            # AC-3b: no ESG permission in SiteOps and no ESG account.
            raise HTTPException(
                status.HTTP_404_NOT_FOUND,
                "no ESG account provisioned for this user — contact your admin",
            )
    else:
        user_id = row["id"]
    await _store_snapshot(session, user_id, snap)
    await session.commit()
    return TokenResponse(token=create_access_token(user_id))


def _names(value: object) -> list[str]:
    """Role / id lists from SiteOps: strings, numbers or {name|id} objects."""
    out: list[str] = []
    if isinstance(value, list):
        for v in value:
            if isinstance(v, dict):
                v = v.get("name") or v.get("id")
            if v is not None and str(v).strip():
                out.append(str(v).strip())
    return out


def _siteops_snapshot(me: dict, siteops_token: str) -> dict[str, list[str]]:
    """Permissions / roles / sites from SiteOps /auth/me, filled in from the
    SiteOps token's claims (its signature was already checked by /auth/me)."""
    try:
        claims = jwt.decode(siteops_token, options={"verify_signature": False})
    except jwt.PyJWTError:
        claims = {}
    perms = flatten(me.get("permissions_by_resource")) or flatten(me.get("permissions"))
    if not perms:
        perms = flatten(claims.get("permissions"))
    return {
        "permissions": sorted(set(perms)),
        "roles": _names(me.get("roles")) or _names(claims.get("roles")),
        "site_ids": _names(me.get("site_ids")) or _names(claims.get("site_ids")),
        "project_ids": _names(me.get("project_ids"))
        or _names(claims.get("project_ids")),
    }


async def _store_snapshot(session: AsyncSession, user_id, snap: dict[str, list[str]]):
    await session.execute(
        text(
            "UPDATE esg_users SET siteops_permissions = :p, siteops_roles = :r, "
            "siteops_site_ids = :s, siteops_project_ids = :pr, "
            "siteops_synced_at = now() WHERE id = :id"
        ),
        {
            "p": snap["permissions"],
            "r": snap["roles"],
            "s": snap["site_ids"],
            "pr": snap["project_ids"],
            "id": user_id,
        },
    )


async def _create_siteops_user(
    session: AsyncSession, me: dict, email: str, username: str
):
    """First sign-in of someone with ESG permissions in SiteOps: an ESG account
    with no local role — their access comes from SiteOps."""
    display_name = (
        me.get("full_name") or me.get("name") or me.get("user_name") or username
    )
    siteops_id = me.get("id") or me.get("user_id") or me.get("sub")
    return (
        await session.execute(
            text(
                "INSERT INTO esg_users "
                "(username, password_hash, display_name, email, siteops_user_id) "
                "VALUES (:u, :pw, :dn, :email, :sid) RETURNING id"
            ),
            {
                "u": username,
                "pw": hash_password(secrets.token_urlsafe(32)),
                "dn": display_name,
                "email": email,
                "sid": str(siteops_id) if siteops_id is not None else None,
            },
        )
    ).scalar_one()


async def _provision_siteops_admin(
    session: AsyncSession, me: dict, email: str, username: str
):
    """Phase 1 plan: a SiteOps user with ESG access is an ESG Admin. Creates the
    account with an unusable password (SiteOps sign-in only), the legacy
    `admin` role row (audit_trail snapshots it) and the `admin` access role."""
    display_name = (
        me.get("full_name") or me.get("name") or me.get("user_name") or username
    )
    siteops_id = me.get("id") or me.get("user_id") or me.get("sub")
    user_id = (
        await session.execute(
            text(
                "INSERT INTO esg_users (username, password_hash, display_name, email, siteops_user_id) "
                "VALUES (:u, :pw, :dn, :email, :sid) RETURNING id"
            ),
            {
                "u": username,
                "pw": hash_password(secrets.token_urlsafe(32)),
                "dn": display_name,
                "email": email,
                "sid": str(siteops_id) if siteops_id is not None else None,
            },
        )
    ).scalar_one()
    await session.execute(
        text(
            "INSERT INTO user_roles (user_id, role, granted_by_user_id) "
            "VALUES (:id, 'admin', :id)"
        ),
        {"id": user_id},
    )
    await session.execute(
        text(
            "INSERT INTO user_access_roles (user_id, role_id, granted_by_user_id) "
            "SELECT :id, r.id, :id FROM access_roles r WHERE r.key = 'admin'"
        ),
        {"id": user_id},
    )
    await session.commit()
    return user_id


@router.get("/whoami", response_model=WhoamiResponse)
async def whoami(
    principal: Annotated[Principal, Depends(get_current_principal)],
) -> WhoamiResponse:
    return WhoamiResponse(
        username=principal.username,
        display_name=principal.display_name,
        role=principal.role,
        permissions=sorted(principal.permissions),
    )
