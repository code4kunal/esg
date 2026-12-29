"""ESG Data Portal (app/routers/data_portal.py, SCHEMA_0013_data_portal.sql)."""

from __future__ import annotations

import pytest
from test_site_monthly import _site, _url
from test_site_setup import API, _admin, _person

PERIOD = "2026-10"


def _seed(db_conn) -> dict[str, str]:
    """Manual, data-book, register, inspection and an E-Bus-only indicator."""
    rows = (
        ("P-DG", "manual", None, True, None),
        ("P-KM", "data_book", "run_km", True, None),
        ("P-GRV", "register", "grievance", False, None),
        ("P-INSP", "inspection", "count", False, None),
        ("P-PAX", "data_book", "passenger_count", True, "{e_bus}"),
    )
    ids = {}
    with db_conn.cursor() as cur:
        # Only these indicators count (the migration's real list may still be
        # present when this is the first test of the session).
        cur.execute("UPDATE indicator_definitions SET active = false")
        for code, source, key, required, vt in rows:
            cur.execute(
                "INSERT INTO indicator_definitions (code, name, unit, scope, applies_to, "
                "  source, source_key, required, vehicle_types, maps_to) "
                "VALUES (%s, %s, 'u', 'N/A', 'site', %s, %s, %s, %s, '{amr}') RETURNING id",
                (code, code, source, key, required, vt),
            )
            ids[code] = str(cur.fetchone()[0])
    return ids


async def _grievance(client, h, site, day="2026-10-05"):
    resp = await client.post(
        f"{API}/sites/{site}/events",
        headers=h,
        json={"register": "grievance", "eventDate": day, "category": "Wages"},
    )
    assert resp.status_code == 201, resp.text


async def _portal(client, h, site) -> dict:
    resp = await client.get(f"{API}/data-portal?period={PERIOD}&siteId={site}", headers=h)
    assert resp.status_code == 200, resp.text
    return resp.json()["sites"][0]


@pytest.mark.asyncio
async def test_portal_entry_sources_and_snapshot(async_client, db_conn):
    ind = _seed(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    put = f"{API}/sites/{site}/data-portal/{PERIOD}"

    s = await _portal(async_client, h, site)
    # vehicle type unknown → passengers shown but not required
    assert s["required"] == 2 and s["filled"] == 0
    assert s["values"][ind["P-GRV"]]["auto"] is True

    resp = await async_client.put(
        put, headers=h, json={"values": {ind["P-GRV"]: {"value": 3}}}
    )
    assert resp.status_code == 422  # counted from the register

    resp = await async_client.put(
        put,
        headers=h,
        json={
            "values": {
                ind["P-KM"]: {"value": 1000, "dataSource": "Meter reading", "note": "odometer"},
                ind["P-DG"]: {"value": 40},
            }
        },
    )
    assert resp.status_code == 200, resp.text
    s = resp.json()
    assert s["filled"] == 2 and s["values"][ind["P-KM"]]["dataSource"] == "Meter reading"
    # the km went into the data book
    book = (await async_client.get(f"{API}/sites/{site}/data-book", headers=h)).json()
    assert book["months"][0]["runKm"] == 1000

    await _grievance(async_client, h, site)
    assert (await _portal(async_client, h, site))["values"][ind["P-GRV"]]["value"] == 1

    resp = await async_client.post(_url(site, tail="/submit"), headers=h)
    assert resp.status_code == 200, resp.text
    # snapshot: a later register entry does not change the submitted month
    await _grievance(async_client, h, site, "2026-10-20")
    s = await _portal(async_client, h, site)
    assert s["status"] == "submitted" and s["values"][ind["P-GRV"]]["value"] == 1
    # the data book month is locked while the portal month is submitted
    resp = await async_client.put(
        f"{API}/sites/{site}/data-book/{PERIOD}", headers=h, json={"runKm": 5}
    )
    assert resp.status_code == 409

    checker = await _admin(async_client, db_conn, "esg.checker")
    resp = await async_client.post(_url(site, tail="/approve"), headers=checker)
    assert resp.status_code == 200 and resp.json()["status"] == "approved"
    hist = (
        await async_client.get(f"{API}/data-portal/history?from=2026-01&to=2026-12", headers=h)
    ).json()
    vals = hist["months"][0]["values"]
    assert vals["P-KM"] == 1000 and vals["P-DG"] == 40 and hist["months"][0]["status"] == "approved"


@pytest.mark.asyncio
async def test_submit_needs_required_values(async_client, db_conn):
    ind = _seed(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await async_client.put(
        f"{API}/sites/{site}/monitoring-profile", headers=h, json={"vehicleType": "e_bus"}
    )
    await async_client.put(
        f"{API}/sites/{site}/data-portal/{PERIOD}",
        headers=h,
        json={"values": {ind["P-KM"]: {"value": 10}, ind["P-DG"]: {"value": 0}}},
    )
    resp = await async_client.post(_url(site, tail="/submit"), headers=h)
    assert resp.status_code == 422 and "P-PAX" in resp.text  # E-Bus → passengers required


@pytest.mark.asyncio
async def test_two_step_review(async_client, db_conn):
    ind = _seed(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    maker = await _person(async_client, db_conn, "fin.maker", "finance_manager")
    await async_client.put(
        f"{API}/sites/{site}/data-portal/{PERIOD}",
        headers=maker,
        json={"values": {ind["P-KM"]: {"value": 10}, ind["P-DG"]: {"value": 0}}},
    )
    assert (await async_client.post(_url(site, tail="/submit"), headers=maker)).status_code == 200
    resp = await async_client.post(_url(site, tail="/review"), headers=h)
    assert resp.status_code == 409  # off by default → approve directly

    resp = await async_client.put(
        f"{API}/masters/alert-settings", headers=h, json={"twoStepReview": True}
    )
    assert resp.status_code == 200, resp.text
    reviewer = await _person(async_client, db_conn, "fin.reviewer", "finance_manager")
    approver = await _admin(async_client, db_conn, "esg.approver")
    resp = await async_client.post(_url(site, tail="/approve"), headers=approver)
    assert resp.status_code == 409 and "review" in resp.text
    # the submitter cannot review their own month
    assert (await async_client.post(_url(site, tail="/review"), headers=maker)).status_code == 403
    resp = await async_client.post(_url(site, tail="/review"), headers=reviewer)
    assert resp.status_code == 200 and resp.json()["status"] == "reviewed"
    # the reviewer cannot also approve it
    assert (await async_client.post(_url(site, tail="/approve"), headers=reviewer)).status_code == 403
    resp = await async_client.post(_url(site, tail="/approve"), headers=approver)
    assert resp.status_code == 200 and resp.json()["status"] == "approved"
    # returned from approved: back to editable, data book reopened
    resp = await async_client.post(
        _url(site, tail="/return"), headers=h, json={"reason": "km looks low"}
    )
    assert resp.json()["status"] == "returned" and resp.json()["reviewedByName"] is None
    resp = await async_client.put(
        f"{API}/sites/{site}/data-book/{PERIOD}", headers=h, json={"runKm": 12}
    )
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_two_step_admin_does_every_step(async_client, db_conn):
    ind = _seed(db_conn)
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await async_client.put(
        f"{API}/sites/{site}/data-portal/{PERIOD}",
        headers=h,
        json={"values": {ind["P-KM"]: {"value": 10}, ind["P-DG"]: {"value": 0}}},
    )
    await async_client.put(
        f"{API}/masters/alert-settings", headers=h, json={"twoStepReview": True}
    )
    for step, want in (("submit", "submitted"), ("review", "reviewed"), ("approve", "approved")):
        resp = await async_client.post(_url(site, tail=f"/{step}"), headers=h)
        assert resp.status_code == 200 and resp.json()["status"] == want, resp.text
