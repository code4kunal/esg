"""Deleting an onboarded site (DELETE /sites/{id}, migration 0028): admin only,
removes everything under the site, and the SiteOps site can be onboarded again."""

from __future__ import annotations

import pytest
from conftest import seed_role, seed_user
from test_site_lifecycle import add_finding
from test_site_setup import API, PW, _admin, _library, _login, _onboard, _state


def test_every_table_under_a_site_is_cleared(db_conn):
    """Each foreign key into esg_sites (and on down) is either ON DELETE CASCADE
    or has a DELETE in _SITE_DELETES — so a new site table cannot be missed."""
    # imported here: importing app code at collection time reads its settings
    # before conftest has pointed them at the test database
    from app.routers.site_setup import _SITE_DELETES

    with db_conn.cursor() as cur:
        cur.execute(
            """
            SELECT tc.table_name, ccu.table_name, rc.delete_rule
            FROM information_schema.table_constraints tc
            JOIN information_schema.constraint_column_usage ccu
              ON tc.constraint_name = ccu.constraint_name
             AND tc.table_schema = ccu.table_schema
            JOIN information_schema.referential_constraints rc
              ON rc.constraint_name = tc.constraint_name
            WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
            """
        )
        fks = cur.fetchall()
    sql = " ".join(s for _, s in _SITE_DELETES)
    # compliance_items is only cleared for the site's own custom items.
    walk, seen, missing = ["esg_sites"], set(), []
    while walk:
        parent = walk.pop()
        for child, par, rule in fks:
            if par != parent or child == parent or (child, par) in seen:
                continue
            seen.add((child, par))
            if rule != "CASCADE" and f"DELETE FROM {child} " not in sql:
                missing.append(f"{child} -> {par}")
            if child != "compliance_items":
                walk.append(child)
    assert not missing, f"site delete misses: {missing}"


async def _filled_site(client, h, state, lib) -> str:
    """A site with a checklist, a custom item and a red-flag finding."""
    resp = await _onboard(client, h, state)
    assert resp.status_code == 201, resp.text
    site = resp.json()["id"]
    resp = await client.post(
        f"{API}/custom-items",
        headers=h,
        json={
            "siteId": site,
            "subcategoryId": lib["subcategory"],
            "name": "Test-only lease deed",
            "reference": True,
            "ownerRole": "site_manager",
        },
    )
    assert resp.status_code == 201, resp.text
    await add_finding(client, h, site, result="gap", source="screening", kind="red_flag")
    return site


@pytest.mark.asyncio
async def test_admin_deletes_site_and_onboards_it_again(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site = await _filled_site(async_client, h, state, lib)
    other = (await _onboard(async_client, h, state, siteopsId="so-102")).json()["id"]
    before = await _state(async_client, h)
    other_rows = [r for r in before["siteCompliances"] if r["siteId"] == other]
    company_rows = [r for r in before["siteCompliances"] if not r["siteId"]]

    # the name must be repeated
    resp = await async_client.delete(
        f"{API}/sites/{site}", headers=h, params={"confirm": "wrong name"}
    )
    assert resp.status_code == 422
    resp = await async_client.delete(
        f"{API}/sites/{site}", headers=h, params={"confirm": " bhayandar depot "}
    )
    assert resp.status_code == 200, resp.text
    removed = resp.json()["removed"]
    assert removed["checklist"] >= 1 and removed["custom items"] >= 1
    assert removed["findings"] == 1 and removed["team"] >= 1

    after = await _state(async_client, h)
    assert all(s["id"] != site for s in after["sites"])
    assert all(r["siteId"] != site for r in after["siteCompliances"])
    assert all(i["name"] != "Test-only lease deed" for i in after["items"])
    # the other site and the company-level rows are untouched
    assert [r for r in after["siteCompliances"] if r["siteId"] == other] == other_rows
    assert [r for r in after["siteCompliances"] if not r["siteId"]] == company_rows

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT action, previous_status, reason FROM audit_trail "
            "WHERE record_type = 'esg_sites' AND record_id = %s AND action = 'delete'",
            (site,),
        )
        (audit,) = cur.fetchall()
    assert audit[1] == "so-101" and "Bhayandar Depot" in audit[2]

    # gone, so a second delete is a 404 ...
    resp = await async_client.delete(
        f"{API}/sites/{site}", headers=h, params={"confirm": "Bhayandar Depot"}
    )
    assert resp.status_code == 404
    # ... and the same SiteOps site can be onboarded again, from scratch
    resp = await _onboard(async_client, h, await _state(async_client, h))
    assert resp.status_code == 201, resp.text
    again = resp.json()["id"]
    assert again != site
    fresh = await _state(async_client, h)
    assert any(r["siteId"] == again for r in fresh["siteCompliances"])
    lc = (await async_client.get(f"{API}/sites/{again}/lifecycle", headers=h)).json()
    assert lc["findings"]["redFlags"] == 0


@pytest.mark.asyncio
async def test_only_site_delete_permission_may_delete(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    who = (await async_client.get(f"{API}/auth/whoami", headers=h)).json()
    assert "site.delete" in who["permissions"]
    state = await _state(async_client, h)
    site = (await _onboard(async_client, h, state)).json()["id"]

    # a Project Manager can edit sites but not delete them
    user_id = seed_user(db_conn, "pm.user", password=PW)
    seed_role(db_conn, user_id, "hse")
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_access_roles (user_id, role_id) "
            "SELECT %s, id FROM access_roles WHERE key = 'project_manager'",
            (str(user_id),),
        )
    pm = await _login(async_client, "pm.user")
    who = (await async_client.get(f"{API}/auth/whoami", headers=pm)).json()
    assert "site.edit" in who["permissions"]
    assert "site.delete" not in who["permissions"]
    resp = await async_client.delete(
        f"{API}/sites/{site}", headers=pm, params={"confirm": "Bhayandar Depot"}
    )
    assert resp.status_code == 403
    assert any(s["id"] == site for s in (await _state(async_client, h))["sites"])
