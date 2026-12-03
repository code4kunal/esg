"""Startup permission sync — ESG → SiteOps (same as cleaning-service).

    POST {SiteOps}/api/v1/access-control/permissions/sync
    X-Service-Key: {SERVICE_API_KEY}
    {"service": "esg-command", "permissions": [{name, description, resource, action}, …]}

SiteOps upserts them (idempotent — safe on every start), gives new ones to its
``admin`` role and makes them assignable to other roles in its admin UI.
Never raises: ESG must start even when SiteOps is down; the sync is retried on
the next start.
"""

from __future__ import annotations

import logging

import httpx

from app.core.config import get_settings
from app.core.siteops_permissions import sync_payload

logger = logging.getLogger(__name__)

SERVICE_NAME = "esg-command"
_SYNC_PATH = "/api/v1/access-control/permissions/sync"


def _sync_url() -> str:
    base = get_settings().EA_PLATFORM_BASE_URL.rstrip("/")
    base = base.removesuffix("/api/v1")
    return f"{base}{_SYNC_PATH}"


async def sync_permissions_to_siteops() -> None:
    settings = get_settings()
    if not settings.SERVICE_API_KEY:
        logger.warning("permission sync skipped: SERVICE_API_KEY not set")
        return
    url = _sync_url()
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.post(
                url,
                json={"service": SERVICE_NAME, "permissions": sync_payload()},
                headers={settings.SERVICE_API_KEY_HEADER: settings.SERVICE_API_KEY},
            )
    except Exception as exc:  # noqa: BLE001 — startup must never fail on sync
        logger.warning("permission sync failed [%s]: %s", url, exc)
        return
    if resp.status_code != 200:
        logger.warning(
            "permission sync: SiteOps returned %s: %s",
            resp.status_code,
            resp.text[:300],
        )
        return
    try:
        data = (resp.json() or {}).get("data", {})
        logger.info(
            "permission sync ok: created=%s existing=%d",
            data.get("created", []),
            len(data.get("existing", [])),
        )
    except Exception:  # noqa: BLE001 — body shape is informational only
        logger.info("permission sync ok")
