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


async def _give(client, h, email, sid, **extra):
    return await client.post(
        f"{API}/access/users",
        headers=h,
        json={
            "email": email,
            "name": "Priya Nair",
            "siteopsUserId": sid,
            "roleKey": "mis_head",
            **extra,
        },
    )


async def _listed(client, h) -> dict[str, dict]:
    body = (await client.get(f"{API}/access/users", headers=h)).json()
    return {u["id"]: u for u in body["users"]}


@pytest.mark.asyncio
async def test_same_person_with_a_new_email(async_client, db_conn, ea_platform_spy):
    """The email was changed in SiteOps: giving access used to fail with
    "constraint violation" because the old account holds the SiteOps id."""
    h = await _admin(async_client, db_conn)
    old = (await _give(async_client, h, "priya.n@transvolt.in", "so-42")).json()
    await async_client.patch(
        f"{API}/access/users/{old['id']}", headers=h, json={"active": False}
    )
    await async_client.delete(
        f"{API}/access/users/{old['id']}/grants/{old['grants'][0]['id']}", headers=h
    )
    resp = await _give(async_client, h, "priya.nair@transvolt.in", "so-42")
    assert resp.status_code == 201, resp.text
    new = resp.json()
    assert (new["id"], new["username"], new["active"]) == (
        old["id"],
        "priya.nair",
        True,
    )
    assert await _exchange(async_client) is not None

    # two live accounts for one person → told which one, not a database error
    other = (await _give(async_client, h, "p.nair@transvolt.in", None)).json()
    resp = await _give(async_client, h, "p.nair@transvolt.in", "so-42")
    assert resp.status_code == 409 and "priya.nair@transvolt.in" in resp.text
    # …and once that one is deleted it works
    await async_client.delete(f"{API}/access/users/{new['id']}", headers=h)
    resp = await _give(
        async_client, h, "p.nair@transvolt.in", "so-42", roleKey="ohs_officer"
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["id"] == other["id"]
    assert resp.json()["siteopsUserId"] == "so-42"


@pytest.mark.asyncio
async def test_sign_in_after_email_change(async_client, db_conn, ea_platform_spy):
    import httpx

    h = await _admin(async_client, db_conn)
    old = (await _give(async_client, h, "priya.n@transvolt.in", "so-42")).json()
    ea_platform_spy.return_value = httpx.Response(
        200, json={"data": {"id": "so-42", "email": "priya.nair@transvolt.in"}}
    )
    ph = await _exchange(async_client)
    assert ph is not None
    me = (await async_client.get(f"{API}/auth/whoami", headers=ph)).json()
    assert me["username"] == "priya.nair"
    # a deleted person cannot come back through a new email
    await async_client.delete(f"{API}/access/users/{old['id']}", headers=h)
    ea_platform_spy.return_value = httpx.Response(
        200,
        json={
            "data": {
                "id": "so-42",
                "email": "priya.new@transvolt.in",
                "permissions_by_resource": {"esg_sites": ["read"]},
            }
        },
    )
    assert await _exchange(async_client) is None


@pytest.mark.asyncio
async def test_delete_and_give_access_again(async_client, db_conn, ea_platform_spy):
    h = await _admin(async_client, db_conn)
    me = (await async_client.get(f"{API}/access/users", headers=h)).json()["me"]
    user = (await _give(async_client, h, "priya.nair@transvolt.in", "so-42")).json()
    url = f"{API}/access/users/{user['id']}"
    ph = await _exchange(async_client)

    # not yourself, and only with access.manage
    assert (
        await async_client.delete(f"{API}/access/users/{me}", headers=h)
    ).status_code == 409
    assert (await async_client.delete(url, headers=ph)).status_code == 403

    resp = await async_client.delete(url, headers=h)
    assert resp.status_code == 200, resp.text
    assert user["id"] not in await _listed(async_client, h)
    # an open session ends at once, and signing in again is refused
    assert (await async_client.get(f"{API}/auth/whoami", headers=ph)).status_code == 401
    assert await _exchange(async_client) is None
    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT previous_status, reason FROM audit_trail "
            "WHERE record_id = %s AND action = 'delete'",
            (user["id"],),
        )
        assert cur.fetchone() == ("mis_head", "priya.nair@transvolt.in")

    # give access again: back with only the new role
    resp = await _give(
        async_client, h, "priya.nair@transvolt.in", "so-42", roleKey="ohs_officer"
    )
    assert resp.status_code == 201, resp.text
    assert [g["roleKey"] for g in resp.json()["grants"]] == ["ohs_officer"]
    assert user["id"] in await _listed(async_client, h)
    assert await _exchange(async_client) is not None
