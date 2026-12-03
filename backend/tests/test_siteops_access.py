"""ESG access maintained in SiteOps (core/siteops_permissions.py): the
permission list ESG registers, and sign-in turning a person's SiteOps
permissions, roles and site assignments into ESG access."""

from __future__ import annotations

import httpx
import pytest
from conftest import auth_headers
from test_site_setup import API, _admin, _onboard, _state

from app.core.siteops_permissions import esg_keys, flatten, sync_payload


def _me(**extra):
    return httpx.Response(
        200,
        json={
            "data": {
                "email": "priya.nair@transvolt.in",
                "full_name": "Priya Nair",
                **extra,
            }
        },
    )


async def _exchange(client):
    resp = await client.post(
        f"{API}/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    return resp, (
        auth_headers(resp.json()["token"]) if resp.status_code == 200 else None
    )


def test_sync_payload_follows_siteops_conventions():
    names = [p["name"] for p in sync_payload()]
    assert len(names) == len(set(names))
    for p in sync_payload():
        assert p["name"] == f"{p['resource']}:{p['action']}"
        assert p["action"] in {"read", "write", "update", "delete"}
        assert p["resource"].startswith("esg_")
    assert "esg_sites:read" in names and "esg_data_approval:write" in names


def test_mapping():
    assert flatten({"esg_sites": ["read"], "x": "bad"}) == ["esg_sites:read"]
    assert esg_keys(["esg_sites:read"], []) == {"site.view", "master.view"}
    assert esg_keys(["insurance:read"], []) == set()
    assert esg_keys([], ["admin"]) == {"*"}


@pytest.mark.asyncio
async def test_siteops_permissions_and_sites(async_client, db_conn, ea_platform_spy):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    a = await _onboard(async_client, h, state, siteopsId="so-a")
    b = await _onboard(
        async_client, h, state, siteopsId="so-b", siteopsCode="SO-B", name="South Depot"
    )
    a, b = a.json()["id"], b.json()["id"]

    # no ESG permission in SiteOps and no ESG account → refused
    ea_platform_spy.return_value = _me(permissions_by_resource={"insurance": ["read"]})
    resp, _ = await _exchange(async_client)
    assert resp.status_code == 404

    # ESG permissions in SiteOps, one site assigned → signs in without an ESG grant
    ea_platform_spy.return_value = _me(
        permissions_by_resource={"esg_sites": ["read"], "esg_monitoring": ["write"]},
        roles=["supervisor"],
        site_ids=["so-a"],
    )
    resp, ph = await _exchange(async_client)
    assert resp.status_code == 200, resp.text
    me = (await async_client.get(f"{API}/auth/whoami", headers=ph)).json()
    assert {"site.view", "monitoring.record"} <= set(me["permissions"])
    assert "lifecycle.edit" not in me["permissions"]
    assert me["role"] == "site_manager"

    st = (await async_client.get(f"{API}/site-setup/state", headers=ph)).json()
    assert [s["id"] for s in st["sites"]] == [a]
    resp = await async_client.get(f"{API}/sites/{b}/inspection-checklist", headers=ph)
    assert resp.status_code == 403

    # a SiteOps admin gets everything, on every site
    ea_platform_spy.return_value = _me(roles=["admin"])
    resp, ph = await _exchange(async_client)
    me = (await async_client.get(f"{API}/auth/whoami", headers=ph)).json()
    assert "access.manage" in me["permissions"] and me["role"] == "admin"
    st = (await async_client.get(f"{API}/site-setup/state", headers=ph)).json()
    assert {s["id"] for s in st["sites"]} == {a, b}

    # switched off in ESG wins over SiteOps
    users = (await async_client.get(f"{API}/access/users", headers=h)).json()["users"]
    priya = next(u for u in users if u["username"] == "priya.nair")
    resp = await async_client.patch(
        f"{API}/access/users/{priya['id']}", headers=h, json={"active": False}
    )
    assert resp.status_code == 200, resp.text
    resp, _ = await _exchange(async_client)
    assert resp.status_code == 404
