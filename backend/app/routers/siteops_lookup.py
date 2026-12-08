"""SiteOps users and sites for ESG's pickers, fetched with ESG's SiteOps
service key (like cleaning-service) instead of the signed-in person's own
SiteOps login — so an ESG Admin can pick people and sites even when their
SiteOps role cannot list them.

    GET /siteops/users?siteId=&search=   people (Users & access, site team)
    GET /siteops/sites                   every SiteOps site (Add site)
    GET /siteops/sites/tree              Organisation → Company → Project → Site

Each returns SiteOps' own rows unchanged (the frontend maps them). Allowed
for people who manage access or add / edit sites.
"""

from __future__ import annotations

import logging
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.config import get_settings
from app.core.security import Principal, get_current_principal
from app.services.siteops_directory import SiteOpsUnavailable, load_directory

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/siteops", tags=["siteops"])

PAGE = 100
MAX_PAGES = 50


async def _picker(
    principal: Annotated[Principal, Depends(get_current_principal)],
) -> Principal:
    if not any(principal.can(p) for p in ("access.manage", "site.add", "site.edit")):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "missing permission 'site.edit'")
    return principal


Can_pick = Annotated[Principal, Depends(_picker)]


async def _get(client: httpx.AsyncClient, path: str, params: dict | None = None) -> Any:
    settings = get_settings()
    if not settings.SERVICE_API_KEY:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "SiteOps service key is not configured"
        )
    base = settings.EA_PLATFORM_BASE_URL.rstrip("/")
    try:
        resp = await client.get(
            f"{base}{path}",
            params=params,
            headers={settings.SERVICE_API_KEY_HEADER: settings.SERVICE_API_KEY},
        )
    except httpx.RequestError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "SiteOps unreachable"
        ) from exc
    if resp.status_code != 200:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            f"SiteOps returned {resp.status_code} for {path}",
        )
    return resp.json()


def _rows(body: Any) -> list:
    data = body.get("data", body) if isinstance(body, dict) else body
    if isinstance(data, dict):
        data = data.get("items") or data.get("results") or []
    return data if isinstance(data, list) else []


@router.get("/users")
async def users(
    principal: Can_pick,
    site_id: Annotated[str | None, Query(alias="siteId", max_length=100)] = None,
    search: Annotated[str | None, Query(max_length=100)] = None,
    esg_only: Annotated[bool, Query(alias="esgOnly")] = False,
):
    """esgOnly=true (owner / team pickers): only people whose SiteOps role
    carries an ESG permission — they are the only ones ESG ever emails. If
    SiteOps roles cannot be read, the full list comes back with
    esgOnly=false so picking still works."""
    params: dict[str, str] = {"is_active": "true", "pagination": "false"}
    if site_id:
        params["site_id"] = site_id
    if search:
        params["search"] = search
    async with httpx.AsyncClient(timeout=30) as client:
        rows = _rows(await _get(client, "/users/", params))
        if not esg_only:
            return {"data": rows, "esgOnly": False}
        try:
            directory = await load_directory(client)
        except SiteOpsUnavailable as exc:
            logger.warning("esgOnly picker fell back to every user: %s", exc)
            return {"data": rows, "esgOnly": False}
    keep = [u for u in rows if directory.has_esg_roles(_role_names(u))]
    return {"data": keep, "esgOnly": True}


def _role_names(u: Any) -> list[str]:
    if not isinstance(u, dict):
        return []
    out = []
    for r in u.get("roles") or []:
        name = r.get("name") if isinstance(r, dict) else r
        if name:
            out.append(str(name))
    if u.get("role") and not out:
        out.append(str(u["role"]))
    return out


@router.get("/sites")
async def sites(principal: Can_pick):
    """Every page of /onboarding/sites plus the dropdown (which carries the
    site type and may hold sites the list does not)."""
    async with httpx.AsyncClient(timeout=30) as client:
        rows: list = []
        for page in range(1, MAX_PAGES + 1):
            body = await _get(
                client, "/onboarding/sites", {"page": str(page), "page_size": str(PAGE)}
            )
            data = _rows(body)
            rows.extend(data)
            pag = body.get("pagination") if isinstance(body, dict) else None
            total_pages = (pag or {}).get("total_pages")
            if len(data) < PAGE or (total_pages is not None and page >= total_pages):
                break
        dropdown = _rows(await _get(client, "/onboarding/sites/dropdown"))
    return {"list": rows, "dropdown": dropdown}


@router.get("/sites/tree")
async def tree(principal: Can_pick):
    async with httpx.AsyncClient(timeout=30) as client:
        body = await _get(client, "/onboarding/sites/tree", {"is_active": "true"})
    data = body.get("data") if isinstance(body, dict) else None
    return {"tree": (data or {}).get("tree", []) if isinstance(data, dict) else []}
