"""Setup → Users & access (app/routers/access.py): giving a SiteOps person an
ESG role ahead of their first sign-in, project / site limits, the legacy
user_roles row kept in step, and the guards that keep ESG administrable."""

from __future__ import annotations

import pytest
from conftest import auth_headers
from test_site_lifecycle import _site
from test_site_setup import API, _admin


async def _exchange(client) -> dict[str, str] | None:
    resp = await client.post(
        f"{API}/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    if resp.status_code != 200:
        return None
    return auth_headers(resp.json()["token"])


@pytest.mark.asyncio
async def test_roles_seeded(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    body = (await async_client.get(f"{API}/access/roles", headers=h)).json()
    roles = {r["key"]: set(r["permissions"]) for r in body["roles"]}
    assert set(roles) == {
        "admin",
        "esg_lead",
        "esg_champion",
        "project_manager",
        "legal_head",
        "safety_head",
        "finance_manager",
        "hr_compliance",
        "mis_head",
        "ohs_officer",
        "ohs_trainer",
        "site_hr_officer",
        "finance_officer",
        "engg_maintenance",
        "it_support",
    }
    assert (
        "access.manage" in roles["admin"] and "access.manage" not in roles["esg_lead"]
    )
    # deleting a site (0028) is Admin only
    assert roles["esg_lead"] == set(body["permissions"]) - {"access.manage", "site.delete"}
    assert "site.delete" in roles["admin"]
    assert "monitoring.record" in roles["ohs_officer"]
    assert "lifecycle.edit" not in roles["ohs_officer"]
    assert (
        "data.approve" in roles["finance_manager"]
        and "data.approve" not in roles["mis_head"]
    )


@pytest.mark.asyncio
async def test_grant_scope_and_sign_in(async_client, db_conn, ea_platform_spy):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    with db_conn.cursor() as cur:
        cur.execute("SELECT siteops_site_id FROM esg_sites WHERE id = %s", (site,))
        siteops_site = cur.fetchone()[0]

    # no ESG account yet → the SiteOps sign-in is refused
    assert await _exchange(async_client) is None

    resp = await async_client.post(
        f"{API}/access/users",
        headers=h,
        json={
            "email": "Priya.Nair@transvolt.in",
            "name": "Priya Nair",
            "siteopsUserId": "so-42",
            "roleKey": "ohs_officer",
            "siteRef": siteops_site,
        },
    )
    assert resp.status_code == 201, resp.text
    user = resp.json()
    assert (
        user["username"] == "priya.nair" and user["email"] == "priya.nair@transvolt.in"
    )
    (grant,) = user["grants"]
    assert grant["roleKey"] == "ohs_officer" and grant["siteRef"] == siteops_site
    assert grant["siteName"]

    # same role + scope twice → 409; project and site together → 422
    again = {"roleKey": "ohs_officer", "siteRef": siteops_site}
    resp = await async_client.post(
        f"{API}/access/users/{user['id']}/grants", headers=h, json=again
    )
    assert resp.status_code == 409
    resp = await async_client.post(
        f"{API}/access/users/{user['id']}/grants",
        headers=h,
        json={"roleKey": "ohs_trainer", "siteRef": siteops_site, "projectRef": "p"},
    )
    assert resp.status_code == 422
    resp = await async_client.post(
        f"{API}/access/users/{user['id']}/grants",
        headers=h,
        json={"roleKey": "ohs_trainer", "siteRef": "not-in-esg"},
    )
    assert resp.status_code == 422

    # the person can now sign in, with the site manager's permissions only
    ph = await _exchange(async_client)
    assert ph is not None
    me = (await async_client.get(f"{API}/auth/whoami", headers=ph)).json()
    assert me["role"] == "hse"
    assert {"site.view", "monitoring.record", "data.enter"} <= set(me["permissions"])
    assert "lifecycle.edit" not in me["permissions"]
    assert (
        await async_client.get(f"{API}/access/users", headers=ph)
    ).status_code == 403

    # taking the last role away removes access entirely
    resp = await async_client.delete(
        f"{API}/access/users/{user['id']}/grants/{grant['id']}", headers=h
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["grants"] == []
    assert (await async_client.get(f"{API}/auth/whoami", headers=ph)).status_code == 403


@pytest.mark.asyncio
async def test_admin_guards(async_client, db_conn, ea_platform_spy):
    h = await _admin(async_client, db_conn)
    users = (await async_client.get(f"{API}/access/users", headers=h)).json()
    me = users["me"]

    # you cannot switch yourself off
    resp = await async_client.patch(
        f"{API}/access/users/{me}", headers=h, json={"active": False}
    )
    assert resp.status_code == 409

    # Admin cannot be limited to a site
    resp = await async_client.post(
        f"{API}/access/users",
        headers=h,
        json={
            "email": "priya.nair@transvolt.in",
            "name": "Priya",
            "roleKey": "admin",
            "projectRef": "x",
        },
    )
    assert resp.status_code == 422

    resp = await async_client.post(
        f"{API}/access/users",
        headers=h,
        json={"email": "priya.nair@transvolt.in", "name": "Priya", "roleKey": "admin"},
    )
    assert resp.status_code == 201, resp.text
    priya = resp.json()
    ph = await _exchange(async_client)
    assert ph is not None

    # Priya cannot remove her own Admin role…
    resp = await async_client.delete(
        f"{API}/access/users/{priya['id']}/grants/{priya['grants'][0]['id']}",
        headers=ph,
    )
    assert resp.status_code == 409
    # …but another Admin can, while one Admin remains
    resp = await async_client.delete(
        f"{API}/access/users/{priya['id']}/grants/{priya['grants'][0]['id']}", headers=h
    )
    assert resp.status_code == 200, resp.text

    # switching an account off blocks the next sign-in
    resp = await async_client.post(
        f"{API}/access/users/{priya['id']}/grants",
        headers=h,
        json={"roleKey": "mis_head"},
    )
    assert resp.status_code == 201
    resp = await async_client.patch(
        f"{API}/access/users/{priya['id']}", headers=h, json={"active": False}
    )
    assert resp.status_code == 200 and not resp.json()["active"]
    assert await _exchange(async_client) is None


@pytest.mark.asyncio
async def test_site_limits(async_client, db_conn, ea_platform_spy):
    """A role limited to a project only sees and changes that project's sites."""
    from test_site_setup import _onboard, _state

    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    a = await _onboard(
        async_client,
        h,
        state,
        projectRef="p-north",
        projectName="North",
        siteopsId="so-a",
    )
    b = await _onboard(
        async_client,
        h,
        state,
        projectRef="p-south",
        projectName="South",
        siteopsId="so-b",
        siteopsCode="SO-B",
        name="South Depot",
    )
    assert a.status_code == 201 and b.status_code == 201, (a.text, b.text)
    a, b = a.json()["id"], b.json()["id"]

    resp = await async_client.post(
        f"{API}/access/users",
        headers=h,
        json={
            "email": "priya.nair@transvolt.in",
            "name": "Priya",
            "roleKey": "project_manager",
            "projectRef": "p-north",
        },
    )
    assert resp.status_code == 201, resp.text
    ph = await _exchange(async_client)
    assert ph is not None

    # lists only hold project North
    st = (await async_client.get(f"{API}/site-setup/state", headers=ph)).json()
    assert [s["id"] for s in st["sites"]] == [a]
    life = (await async_client.get(f"{API}/lifecycle", headers=ph)).json()
    assert [s["siteId"] for s in life["sites"]] == [a]
    monthly = await async_client.get(f"{API}/reports/monthly?fy=2026", headers=ph)
    assert monthly.status_code == 200, monthly.text

    # a site outside the project is refused, by path and by query
    assert (
        await async_client.get(f"{API}/sites/{a}/inspection-checklist", headers=ph)
    ).status_code == 200
    resp = await async_client.get(f"{API}/sites/{b}/inspection-checklist", headers=ph)
    assert resp.status_code == 403 and "outside" in resp.text
    resp = await async_client.get(
        f"{API}/reports/monthly?fy=2026&siteId={b}", headers=ph
    )
    assert resp.status_code == 403
    resp = await async_client.post(
        f"{API}/sites/{b}/findings",
        headers=ph,
        json={"title": "x", "result": "ok", "source": "esdd"},
    )
    assert resp.status_code == 403

    # the admin still sees both
    st = (await async_client.get(f"{API}/site-setup/state", headers=h)).json()
    assert {s["id"] for s in st["sites"]} == {a, b}
