"""Who in SiteOps has ESG access — read with ESG's service key, no SiteOps change.

    GET /access-control/roles?pagination=false     role ids + names
    GET /access-control/roles/{id}                 its permissions (resource, action)
    GET /users/?is_active=true&pagination=false    users: email, role names
    GET /users/?site_id=…&is_active=true&…         users assigned to one site

A person "has ESG access" when at least one of their SiteOps roles carries an
ESG permission (esg_* resource — the list ESG syncs to SiteOps, see
core/siteops_permissions.py). Only such people may be picked as owners / team
and only they ever receive ESG email (decision 2026-12-08).

SiteOps gives every synced permission to its own `admin` role, so that role
would make every SiteOps super-admin an "ESG admin". For GROUP mail (every ESG
Admin, a site's reviewers) the `admin` role is therefore left out unless
nobody else qualifies; a SiteOps admin explicitly picked as owner / team
member still gets their own tasks.

Results are cached for a few minutes (one job run, or a burst of picker
opens, makes a handful of calls, not one per person).
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.siteops_permissions import esg_keys

logger = logging.getLogger(__name__)

CACHE_SECONDS = 300
SITEOPS_ADMIN_ROLE = "admin"

# ESG keys that make someone an "ESG Admin" (Setup → alerts) or a reviewer.
ADMIN_KEY = "master.alerts.edit"
REVIEW_KEY = "document.review"


class SiteOpsUnavailable(RuntimeError):
    """SiteOps could not be asked (no service key, down, or an error)."""


@dataclass
class Person:
    id: str
    name: str
    email: str | None
    roles: list[str]
    keys: set[str] = field(default_factory=set)

    @property
    def has_esg(self) -> bool:
        return bool(self.keys)

    def can(self, key: str) -> bool:
        return "*" in self.keys or key in self.keys

    def as_dict(self) -> dict:
        return {"ref": self.id, "name": self.name, "email": self.email}


def _rows(body: Any) -> list:
    data = body.get("data", body) if isinstance(body, dict) else body
    if isinstance(data, dict):
        data = data.get("items") or data.get("results") or []
    return data if isinstance(data, list) else []


def _full_name(u: dict) -> str:
    name = u.get("full_name") or " ".join(
        p for p in (u.get("first_name"), u.get("last_name")) if p
    )
    return (name or u.get("username") or str(u.get("id"))).strip()


async def _get(client: httpx.AsyncClient, path: str, params: dict | None = None) -> Any:
    settings = get_settings()
    if not settings.SERVICE_API_KEY:
        raise SiteOpsUnavailable("SiteOps service key is not configured")
    base = settings.EA_PLATFORM_BASE_URL.rstrip("/")
    try:
        resp = await client.get(
            f"{base}{path}",
            params=params,
            headers={settings.SERVICE_API_KEY_HEADER: settings.SERVICE_API_KEY},
        )
    except httpx.RequestError as exc:
        raise SiteOpsUnavailable(f"SiteOps unreachable: {exc.__class__.__name__}") from exc
    if resp.status_code != 200:
        raise SiteOpsUnavailable(f"SiteOps returned {resp.status_code} for {path}")
    return resp.json()


def role_keys_from(role_detail: dict) -> set[str]:
    """ESG keys one SiteOps role grants (its name 'admin' → {'*'})."""
    data = role_detail.get("data", role_detail) if isinstance(role_detail, dict) else {}
    perms = [
        f"{p.get('resource')}:{p.get('action')}"
        for p in (data.get("permissions") or [])
        if isinstance(p, dict) and p.get("resource") and p.get("action")
    ]
    keys = esg_keys(perms, [])
    if str(data.get("name", "")).strip().lower() == SITEOPS_ADMIN_ROLE:
        keys = keys | {"*"}
    return keys


class Directory:
    """A snapshot of SiteOps roles → ESG keys, and users (loaded lazily)."""

    def __init__(self, role_keys: dict[str, set[str]], users: dict[str, Person] | None = None):
        # lower-case role name → ESG keys it grants
        self.role_keys = role_keys
        self._users = users
        self._site_users: dict[str, list[str]] = {}

    # -- roles ------------------------------------------------------------

    def esg_role_names(self) -> set[str]:
        return {name for name, keys in self.role_keys.items() if keys}

    def keys_for_roles(self, roles: list[str]) -> set[str]:
        out: set[str] = set()
        for r in roles:
            out |= self.role_keys.get(str(r).strip().lower(), set())
        return out

    def has_esg_roles(self, roles: list[str]) -> bool:
        return bool(self.keys_for_roles(roles))

    def person_from_row(self, u: dict) -> Person:
        roles = [r.get("name") if isinstance(r, dict) else r for r in (u.get("roles") or [])]
        roles = [str(r) for r in roles if r]
        return Person(
            id=str(u.get("id")),
            name=_full_name(u),
            email=(u.get("email") or None),
            roles=roles,
            keys=self.keys_for_roles(roles),
        )

    # -- users ------------------------------------------------------------

    async def _load_users(self, client: httpx.AsyncClient) -> dict[str, Person]:
        if self._users is None:
            rows = _rows(
                await _get(client, "/users/", {"is_active": "true", "pagination": "false"})
            )
            self._users = {str(u.get("id")): self.person_from_row(u) for u in rows}
        return self._users

    async def person(self, client: httpx.AsyncClient, ref: str | None) -> Person | None:
        if not ref:
            return None
        return (await self._load_users(client)).get(str(ref))

    async def _group(self, people: list[Person], key: str) -> list[Person]:
        """People holding `key`, preferring those who get it from an ESG role
        rather than only from SiteOps' own admin role."""
        holders = [p for p in people if p.can(key) and p.email]
        esg_only = [
            p
            for p in holders
            if self.keys_for_roles([r for r in p.roles if r.lower() != SITEOPS_ADMIN_ROLE])
            & {key}
        ]
        return esg_only or holders

    async def admins(self, client: httpx.AsyncClient) -> list[Person]:
        """Every ESG Admin: may edit the alert settings (Setup)."""
        return await self._group(list((await self._load_users(client)).values()), ADMIN_KEY)

    async def reviewers(self, client: httpx.AsyncClient, siteops_site_id: str | None) -> list[Person]:
        """People who may verify documents and are assigned to the site in
        SiteOps. No site (company items) → reviewers anywhere."""
        users = await self._load_users(client)
        if siteops_site_id:
            if siteops_site_id not in self._site_users:
                rows = _rows(
                    await _get(
                        client,
                        "/users/",
                        {"site_id": siteops_site_id, "is_active": "true", "pagination": "false"},
                    )
                )
                self._site_users[siteops_site_id] = [str(u.get("id")) for u in rows]
            people = [users[i] for i in self._site_users[siteops_site_id] if i in users]
        else:
            people = list(users.values())
        return await self._group(people, REVIEW_KEY)


# ------------------------------- loading ----------------------------------

_cache: tuple[float, dict[str, set[str]]] | None = None
_lock = asyncio.Lock()


async def load_role_keys(client: httpx.AsyncClient, *, fresh: bool = False) -> dict[str, set[str]]:
    """SiteOps role name (lower case) → ESG keys. Cached CACHE_SECONDS."""
    global _cache
    async with _lock:
        if not fresh and _cache and time.monotonic() - _cache[0] < CACHE_SECONDS:
            return _cache[1]
        roles = _rows(
            await _get(client, "/access-control/roles", {"pagination": "false", "is_active": "true"})
        )
        details = await asyncio.gather(
            *(_get(client, f"/access-control/roles/{r.get('id')}") for r in roles if r.get("id"))
        )
        out: dict[str, set[str]] = {}
        for d in details:
            data = d.get("data", d) if isinstance(d, dict) else {}
            name = str(data.get("name", "")).strip().lower()
            if name:
                out[name] = role_keys_from(d)
        _cache = (time.monotonic(), out)
        return out


async def load_directory(client: httpx.AsyncClient, *, fresh: bool = False) -> Directory:
    return Directory(await load_role_keys(client, fresh=fresh))
