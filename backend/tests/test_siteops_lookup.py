"""SiteOps users / sites for ESG's pickers, fetched with ESG's service key
(app/routers/siteops_lookup.py)."""

from __future__ import annotations

import httpx
import pytest
from test_site_setup import API, _admin

from app.core.config import get_settings


@pytest.mark.asyncio
async def test_lookup(async_client, db_conn, ea_platform_spy, monkeypatch):
    h = await _admin(async_client, db_conn)

    # no service key configured → a clear 503, nothing sent to SiteOps
    monkeypatch.setattr(get_settings(), "SERVICE_API_KEY", None)
    resp = await async_client.get(f"{API}/siteops/users", headers=h)
    assert resp.status_code == 503

    monkeypatch.setattr(get_settings(), "SERVICE_API_KEY", "test-key")
    ea_platform_spy.return_value = httpx.Response(
        200,
        json={"data": [{"id": "u-1", "full_name": "Asha Rao", "email": "asha@x.in"}]},
    )
    resp = await async_client.get(
        f"{API}/siteops/users", headers=h, params={"search": "asha", "siteId": "s-1"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"][0]["full_name"] == "Asha Rao"
    _, kwargs = ea_platform_spy.call_args
    assert kwargs["headers"] == {"X-Service-Key": "test-key"}
    assert kwargs["params"]["search"] == "asha" and kwargs["params"]["site_id"] == "s-1"

    resp = await async_client.get(f"{API}/siteops/sites", headers=h)
    assert resp.status_code == 200, resp.text
    assert resp.json()["list"] and resp.json()["dropdown"]

    # SiteOps refusing → 502, not a silent empty list
    ea_platform_spy.return_value = httpx.Response(403, json={"message": "forbidden"})
    resp = await async_client.get(f"{API}/siteops/users", headers=h)
    assert resp.status_code == 502

    # someone who can neither manage access nor add / edit sites is refused
    resp = await async_client.post(
        f"{API}/access/users",
        headers=h,
        json={"email": "it.person@transvolt.in", "name": "IT", "roleKey": "it_support"},
    )
    assert resp.status_code == 201, resp.text
    ea_platform_spy.return_value = httpx.Response(
        200, json={"email": "it.person@transvolt.in", "full_name": "IT"}
    )
    ex = await async_client.post(
        f"{API}/auth/microsoft/exchange", json={"ea_platform_token": "t"}
    )
    ih = {"Authorization": f"Bearer {ex.json()['token']}"}
    resp = await async_client.get(f"{API}/siteops/users", headers=ih)
    assert resp.status_code == 403
