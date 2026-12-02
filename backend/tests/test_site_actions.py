"""ESAP / ESMP action items (app/routers/site_actions.py, SCHEMA_0007_site_actions.sql)."""

from __future__ import annotations

import pytest
from test_site_lifecycle import _act, _site, add_action, add_finding
from test_site_setup import API, _admin


async def _to_plan(client, h, site):
    """Screening, assessment and risk category done — the plan can be written."""
    for step, extra in (
        ("screening", {"decision": "go"}),
        ("assessment", {"documentName": "ESIA.pdf"}),
        ("risk_category", {"riskCategory": "A", "notes": "lender view"}),
    ):
        if step == "assessment":
            await add_finding(client, h, site)
        resp = await _act(client, h, site, step, action="complete", **extra)
        assert resp.status_code == 200, resp.text


@pytest.mark.asyncio
async def test_actions_need_risk_category(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    resp = await async_client.post(
        f"{API}/sites/{site}/actions",
        headers=h,
        json={"title": "x", "ownerRef": "u", "dueDate": "2026-12-31"},
    )
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_plan_and_implementation_gates(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _to_plan(async_client, h, site)

    # Every open gap needs an action before the plan is done.
    gap = await add_finding(async_client, h, site, result="gap", title="Night noise")
    resp = await _act(
        async_client, h, site, "action_plan", action="complete", documentName="ESMP"
    )
    assert resp.status_code == 422 and "1 open gap" in resp.text
    resp = await async_client.post(
        f"{API}/sites/{site}/actions",
        headers=h,
        json={
            "title": "Noise barriers",
            "ownerRef": "u-1",
            "dueDate": "2026-01-15",
            "findingId": gap,
        },
    )
    assert resp.status_code == 201, resp.text
    a1 = resp.json()["id"]
    assert resp.json()["findingId"] == gap
    a2 = await add_action(async_client, h, site, "Community meeting", "2027-03-01")
    resp = await _act(
        async_client, h, site, "action_plan", action="complete", documentName="ESMP"
    )
    assert resp.status_code == 200
    assert resp.json()["actions"] == {"total": 2, "open": 2, "overdue": 1}

    # Implementation needs every action closed or dropped.
    resp = await _act(async_client, h, site, "implementation", action="complete")
    assert resp.status_code == 422
    assert "2 action" in resp.text

    resp = await async_client.post(f"{API}/actions/{a1}/close", headers=h, json={})
    assert resp.status_code == 422  # evidence or note needed
    resp = await async_client.post(
        f"{API}/actions/{a1}/close", headers=h, json={"note": "barriers built"}
    )
    assert resp.status_code == 200 and resp.json()["status"] == "done"
    resp = await async_client.post(
        f"{API}/actions/{a2}/drop", headers=h, json={"reason": ""}
    )
    assert resp.status_code == 422
    resp = await async_client.post(
        f"{API}/actions/{a2}/drop",
        headers=h,
        json={"reason": "covered by client's programme"},
    )
    assert resp.json()["status"] == "dropped"

    resp = await _act(async_client, h, site, "implementation", action="complete")
    assert resp.status_code == 200, resp.text
    assert resp.json()["actions"] == {"total": 1, "open": 0, "overdue": 0}

    # Can't reopen an action while implementation is done.
    resp = await async_client.post(f"{API}/actions/{a1}/reopen", headers=h)
    assert resp.status_code == 409
    resp = await _act(async_client, h, site, "implementation", action="reopen")
    assert resp.status_code == 200
    resp = await async_client.post(f"{API}/actions/{a1}/reopen", headers=h)
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "open" and body["closureNote"] is None


@pytest.mark.asyncio
async def test_edit_and_list(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _to_plan(async_client, h, site)
    a = await add_action(async_client, h, site)

    resp = await async_client.patch(
        f"{API}/actions/{a}",
        headers=h,
        json={"dueDate": "2027-01-31", "category": "social"},
    )
    assert resp.status_code == 200, resp.text
    assert (
        resp.json()["dueDate"] == "2027-01-31" and resp.json()["category"] == "social"
    )
    assert resp.json()["title"] == "Install spill kits"

    await async_client.post(
        f"{API}/actions/{a}/close", headers=h, json={"evidenceName": "p.jpg"}
    )
    resp = await async_client.patch(
        f"{API}/actions/{a}", headers=h, json={"title": "new"}
    )
    assert resp.status_code == 409  # closed actions are locked

    resp = await async_client.get(f"{API}/actions", headers=h)
    assert [x["id"] for x in resp.json()["actions"]] == [a]
    resp = await async_client.get(f"{API}/sites/{site}/actions", headers=h)
    assert resp.json()["actions"][0]["evidenceName"] == "p.jpg"
    assert resp.json()["actions"][0]["planRevision"] == 1
