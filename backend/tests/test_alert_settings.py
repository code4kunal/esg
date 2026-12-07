"""Plan Phase 3.4 — alerts & escalation settings (app/routers/alert_settings.py,
SCHEMA_0004_alert_settings.sql)."""

from __future__ import annotations

import pytest
from conftest import seed_role, seed_user
from test_site_setup import API, PW, _admin, _login

URL = f"{API}/masters/alert-settings"


@pytest.mark.asyncio
async def test_defaults_until_saved(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    resp = await async_client.get(URL, headers=h)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["missingGraceDays"] == 30
    assert body["monthlyDueDay"] == 10
    assert [lv["daysOverdue"] for lv in body["levels"]] == [1, 3, 7, 10]
    assert body["levels"][-1]["escalateTo"] == "admin"
    assert body["updatedAt"] is None


@pytest.mark.asyncio
async def test_save_and_read_back(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    new = {
        "missingGraceDays": 15,
        "rejectedGraceDays": 5,
        "reviewSlaDays": 2,
        "monthlyDueDay": 7,
        "monthlyReminderDays": 3,
        "levels": [
            {"daysOverdue": 2, "escalateTo": "owner"},
            {"daysOverdue": 5, "escalateTo": "esg"},
        ],
    }
    resp = await async_client.put(URL, headers=h, json=new)
    assert resp.status_code == 200, resp.text
    got = (await async_client.get(URL, headers=h)).json()
    assert {k: got[k] for k in new} == new
    assert got["updatedAt"] is not None

    # Saving again overwrites (single settings row).
    new["monthlyDueDay"] = 12
    assert (await async_client.put(URL, headers=h, json=new)).status_code == 200
    assert (await async_client.get(URL, headers=h)).json()["monthlyDueDay"] == 12


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "patch",
    [
        {"levels": [{"daysOverdue": 5, "escalateTo": "owner"}, {"daysOverdue": 3, "escalateTo": "esg"}]},
        {"levels": []},
        {"levels": [{"daysOverdue": 1, "escalateTo": "ceo"}]},
        {"monthlyDueDay": 31},
        {"missingGraceDays": -1},
    ],
)
async def test_rejects_invalid(async_client, db_conn, patch):
    h = await _admin(async_client, db_conn)
    resp = await async_client.put(URL, headers=h, json=patch)
    assert resp.status_code == 422, resp.text


@pytest.mark.asyncio
async def test_edit_needs_permission(async_client, db_conn):
    user_id = seed_user(db_conn, "plain.hse", password=PW)
    seed_role(db_conn, user_id, "hse")
    h = await _login(async_client, "plain.hse")
    assert (await async_client.put(URL, headers=h, json={})).status_code == 403


@pytest.mark.asyncio
async def test_uploader_cannot_verify_own_document(async_client, db_conn):
    from test_site_setup import _library, _onboard, _state

    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site_id = (await _onboard(async_client, h, state)).json()["id"]
    sc = next(
        r["id"]
        for r in (await _state(async_client, h))["siteCompliances"]
        if r["siteId"] == site_id and r["itemId"] == lib["cto"]
    )
    doc = {"docType": "certificate", "fileName": "cto.pdf", "issueDate": "2026-01-01"}
    d1 = (await async_client.post(f"{API}/site-compliances/{sc}/documents", headers=h, json=doc)).json()["id"]
    d2 = (await async_client.post(f"{API}/site-compliances/{sc}/documents", headers=h, json=doc)).json()["id"]

    # Always enforced: the uploader cannot verify their own document, even with
    # the old switch sent as off; a second person can.
    assert (await async_client.put(URL, headers=h, json={"blockSelfApproval": False})).status_code == 200
    assert (await async_client.post(f"{API}/compliance-documents/{d1}/verify", headers=h)).status_code == 403
    checker = await _admin(async_client, db_conn, "esg.checker")
    assert (await async_client.post(f"{API}/compliance-documents/{d1}/verify", headers=checker)).status_code == 200
    # Rejecting your own upload is still allowed (it is a withdrawal, not an approval).
    resp = await async_client.post(
        f"{API}/compliance-documents/{d2}/reject", headers=h, json={"reason": "wrong file"}
    )
    assert resp.status_code == 200, resp.text
