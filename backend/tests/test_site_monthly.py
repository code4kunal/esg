"""Plan Phase 3.3 — monthly data entry per ESG site
(app/routers/site_monthly.py, SCHEMA_0003_site_monthly.sql)."""

from __future__ import annotations

import pytest
from conftest import seed_role, seed_user
from test_site_setup import API, PW, _admin, _login, _onboard, _person, _state

PERIOD = "2026-10"


def _seed_indicators(db_conn) -> dict[str, str]:
    """Two site indicators and one company indicator."""
    ids = {}
    with db_conn.cursor() as cur:
        for code, applies in (("T-ELEC", "site"), ("T-WATER", "site"), ("T-BOARD", "company")):
            cur.execute(
                "INSERT INTO indicator_definitions (code, name, unit, scope, applies_to) "
                "VALUES (%s, %s, 'u', 'N/A', %s) RETURNING id",
                (code, code, applies),
            )
            ids[code] = str(cur.fetchone()[0])
    return ids


async def _site(client, h) -> str:
    resp = await _onboard(client, h, await _state(client, h))
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def _url(site_id: str, period: str = PERIOD, tail: str = "") -> str:
    return f"{API}/sites/{site_id}/monthly-data/{period}{tail}"


@pytest.mark.asyncio
async def test_overview_lists_only_site_indicators(async_client, db_conn):
    ind = _seed_indicators(db_conn)
    h = await _admin(async_client, db_conn)
    await _site(async_client, h)

    resp = await async_client.get(f"{API}/monthly-data", params={"period": PERIOD}, headers=h)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert {i["id"] for i in body["indicators"]} == {ind["T-ELEC"], ind["T-WATER"]}
    assert body["entries"] == []  # nothing entered yet → "Not started" on the client


@pytest.mark.asyncio
async def test_save_submit_return_resubmit(async_client, db_conn):
    ind = _seed_indicators(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)

    # Save a partial draft.
    resp = await async_client.put(
        _url(site), headers=h, json={"values": {ind["T-ELEC"]: 1200.5}, "notes": "meter read 30th"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "draft"
    assert resp.json()["values"] == {ind["T-ELEC"]: 1200.5}

    # Submit refuses while an indicator is empty.
    resp = await async_client.post(_url(site, tail="/submit"), headers=h)
    assert resp.status_code == 422
    assert "T-WATER" in resp.text

    # 0 counts as a value.
    resp = await async_client.put(_url(site), headers=h, json={"values": {ind["T-WATER"]: 0}})
    assert resp.status_code == 200
    resp = await async_client.post(_url(site, tail="/submit"), headers=h)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "submitted"
    assert resp.json()["notes"] == "meter read 30th"  # kept when a save omits notes

    # Submitted is locked.
    resp = await async_client.put(_url(site), headers=h, json={"values": {ind["T-ELEC"]: 1}})
    assert resp.status_code == 409

    # Return needs a reason; then it is editable again and can be resubmitted.
    resp = await async_client.post(_url(site, tail="/return"), headers=h, json={"reason": " "})
    assert resp.status_code == 422
    resp = await async_client.post(
        _url(site, tail="/return"), headers=h, json={"reason": "Electricity looks 10x too high"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "returned"
    assert resp.json()["returnReason"] == "Electricity looks 10x too high"

    resp = await async_client.put(_url(site), headers=h, json={"values": {ind["T-ELEC"]: 120.05}})
    assert resp.status_code == 200
    assert resp.json()["status"] == "returned"  # reason stays visible until resubmitted
    resp = await async_client.post(_url(site, tail="/submit"), headers=h)
    assert resp.json()["status"] == "submitted"
    assert resp.json()["returnReason"] is None

    overview = (
        await async_client.get(f"{API}/monthly-data", params={"period": PERIOD}, headers=h)
    ).json()
    assert [e["status"] for e in overview["entries"]] == ["submitted"]
    assert overview["entries"][0]["values"][ind["T-ELEC"]] == 120.05


@pytest.mark.asyncio
async def test_rejects_bad_input(async_client, db_conn):
    ind = _seed_indicators(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)

    # Company indicator is not entered on a site.
    resp = await async_client.put(_url(site), headers=h, json={"values": {ind["T-BOARD"]: 20}})
    assert resp.status_code == 422
    # Negative value.
    resp = await async_client.put(_url(site), headers=h, json={"values": {ind["T-ELEC"]: -5}})
    assert resp.status_code == 422
    # Future month.
    resp = await async_client.put(_url(site, "2999-01"), headers=h, json={"values": {}})
    assert resp.status_code == 422
    # Bad period format.
    resp = await async_client.put(_url(site, "2026-13"), headers=h, json={"values": {}})
    assert resp.status_code == 422
    # Unknown site.
    resp = await async_client.put(
        _url("00000000-0000-0000-0000-000000000000"), headers=h, json={"values": {}}
    )
    assert resp.status_code == 404
    # Submit with nothing saved.
    resp = await async_client.post(_url(site, tail="/submit"), headers=h)
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_needs_data_enter_permission(async_client, db_conn):
    _seed_indicators(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)

    user_id = seed_user(db_conn, "plain.hse", password=PW)
    seed_role(db_conn, user_id, "hse")  # legacy role only → no permission keys
    plain = await _login(async_client, "plain.hse")
    resp = await async_client.put(_url(site), headers=plain, json={"values": {}})
    assert resp.status_code == 403


# ------------------------------ Phase 4.1: approve -----------------------------


async def _submitted(client, db_conn, h, by=None) -> tuple[str, dict]:
    """A submitted month; `by` enters and submits it (default: h)."""
    ind = _seed_indicators(db_conn)
    site = await _site(client, h)
    vals = {ind["T-ELEC"]: 10, ind["T-WATER"]: 2}
    by = by or h
    assert (await client.put(_url(site), headers=by, json={"values": vals})).status_code == 200
    assert (await client.post(_url(site, tail="/submit"), headers=by)).status_code == 200
    return site, ind


@pytest.mark.asyncio
async def test_review_queue_approve_by_second_person(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    maker = await _person(async_client, db_conn, "fin.maker", "finance_manager")
    site, _ = await _submitted(async_client, db_conn, h, maker)
    checker = await _admin(async_client, db_conn, "esg.checker")

    queue = (await async_client.get(f"{API}/monthly-data/review-queue", headers=h)).json()
    assert [e["siteId"] for e in queue["entries"]] == [site]
    assert len(queue["indicators"]) == 2

    # Maker-checker: the person who submitted cannot approve.
    resp = await async_client.post(_url(site, tail="/approve"), headers=maker)
    assert resp.status_code == 403 and "you submitted" in resp.text

    resp = await async_client.post(_url(site, tail="/approve"), headers=checker)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "approved"
    assert body["selfApproved"] is False
    assert body["submittedBy"] == "fin.maker"
    assert body["approvedAt"] is not None

    # Gone from the queue; approved is locked; can't approve twice.
    queue = (await async_client.get(f"{API}/monthly-data/review-queue", headers=h)).json()
    assert queue["entries"] == []
    assert (await async_client.put(_url(site), headers=h, json={"values": {}})).status_code == 409
    assert (await async_client.post(_url(site, tail="/approve"), headers=checker)).status_code == 409

    # An approved month can still be returned to fix it; approval is cleared.
    resp = await async_client.post(
        _url(site, tail="/return"), headers=h, json={"reason": "Wrong meter"}
    )
    assert resp.status_code == 200
    assert resp.json()["status"] == "returned"
    assert resp.json()["approvedAt"] is None


@pytest.mark.asyncio
async def test_self_approval_cannot_be_switched_on(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    maker = await _person(async_client, db_conn, "fin.maker", "finance_manager")
    site, _ = await _submitted(async_client, db_conn, h, maker)

    # The old Setup switch is ignored: maker-checker stays for non-admins.
    resp = await async_client.put(
        f"{API}/masters/alert-settings", headers=h, json={"blockSelfApproval": False}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["blockSelfApproval"] is True

    resp = await async_client.post(_url(site, tail="/approve"), headers=maker)
    assert resp.status_code == 403 and "you submitted" in resp.text

    # A second person can approve.
    other = await _admin(async_client, db_conn, "esg.admin2")
    resp = await async_client.post(_url(site, tail="/approve"), headers=other)
    assert resp.status_code == 200
    assert resp.json()["selfApproved"] is False

@pytest.mark.asyncio
async def test_admin_can_approve_own_month(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site, _ = await _submitted(async_client, db_conn, h)
    resp = await async_client.post(_url(site, tail="/approve"), headers=h)
    assert resp.status_code == 200, resp.text
    # stays visible as a self-approval
    assert resp.json()["status"] == "approved" and resp.json()["selfApproved"] is True
