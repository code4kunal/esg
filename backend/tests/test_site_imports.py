"""Monitoring → Import with a log (app/routers/site_imports.py, SCHEMA_0017_import_log.sql)."""

from __future__ import annotations

import datetime as dt

import pytest
from test_site_lifecycle import _site
from test_site_setup import API, _admin

TODAY = dt.date.today()
LAST = (TODAY.replace(day=1) - dt.timedelta(days=1)).replace(day=1)
PREV = (LAST - dt.timedelta(days=1)).replace(day=1)
P_LAST = LAST.isoformat()[:7]
P_PREV = PREV.isoformat()[:7]


@pytest.mark.asyncio
async def test_environment_import_log_and_undo(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    # A month already typed in (draft) — the import fills in only its own figures.
    resp = await async_client.put(
        f"{API}/sites/{site}/data-book/{P_LAST}",
        headers=h,
        json={"vehicleCount": 3, "waterLitres": 500, "notes": "typed"},
    )
    assert resp.status_code == 200, resp.text

    body = {
        "kind": "environment",
        "fileName": "META DATA Environment.xlsx",
        "months": [
            {"period": P_PREV, "vehicleCount": 10, "runKm": 1200, "energyKwh": 900},
            {"period": P_LAST, "vehicleCount": 12, "drinkingWaterLitres": 80},
            {"period": "2999-01", "runKm": 5},
        ],
        "events": [
            {
                "register": "hazardous_waste",
                "eventDate": LAST.isoformat(),
                "category": "Used engine / gear / hydraulic oil (5.1)",
                "quantity": 20,
                "unit": "L",
                "person": "MH-01-1234",
            },
            {
                "register": "solid_waste",
                "eventDate": LAST.isoformat(),
                "category": "Dry — plastic (films, bottles, wraps)",
                "quantity": 4,
                "unit": "kg",
            },
        ],
    }
    resp = await async_client.post(f"{API}/sites/{site}/imports", headers=h, json=body)
    assert resp.status_code == 201, resp.text
    imp = resp.json()
    c = imp["counts"]
    assert (c["monthsAdded"], c["monthsUpdated"], c["monthsSkipped"]) == (1, 1, 1)
    assert c["eventsAdded"] == 2 and c["byRegister"]["hazardous_waste"] == 1
    assert imp["importedByName"] and imp["kind"] == "environment"

    book = {
        m["period"]: m
        for m in (
            await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
        ).json()["months"]
    }
    assert book[P_LAST]["vehicleCount"] == 12
    assert book[P_LAST]["waterLitres"] == 500  # kept
    assert book[P_LAST]["drinkingWaterLitres"] == 80
    assert book[P_PREV]["status"] == "submitted"

    # Same file again: register rows are not doubled, submitted months skipped.
    resp = await async_client.post(f"{API}/sites/{site}/imports", headers=h, json=body)
    c2 = resp.json()["counts"]
    assert c2["eventsAdded"] == 0 and c2["eventsSkipped"] == 2
    assert c2["monthsSkipped"] == 3
    second = resp.json()["id"]

    log = (await async_client.get(f"{API}/imports?siteId={site}", headers=h)).json()[
        "imports"
    ]
    assert [x["id"] for x in log] == [second, imp["id"]]

    # Undo the first: the new month goes, the typed month is put back, rows removed.
    resp = await async_client.post(f"{API}/imports/{imp['id']}/undo", headers=h)
    assert resp.status_code == 200, resp.text
    assert (
        resp.json()["undoneAt"] and "Removed 2 register rows" in resp.json()["undoNote"]
    )
    resp = await async_client.post(f"{API}/imports/{imp['id']}/undo", headers=h)
    assert resp.status_code == 409
    book = {
        m["period"]: m
        for m in (
            await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
        ).json()["months"]
    }
    assert P_PREV not in book
    assert (
        book[P_LAST]["vehicleCount"] == 3
        and book[P_LAST]["drinkingWaterLitres"] is None
    )
    assert book[P_LAST]["status"] == "draft"
    ev = (await async_client.get(f"{API}/sites/{site}/events", headers=h)).json()[
        "events"
    ]
    assert ev == []


@pytest.mark.asyncio
async def test_social_import_inspection_and_se_plan(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    body = {
        "kind": "social",
        "fileName": "META DATA Social.xlsx",
        "events": [
            {
                "register": "grievance",
                "eventDate": LAST.isoformat(),
                "category": "Wages / payment",
                "person": "Ravi (E102)",
                "actionTaken": "Paid",
                "status": "closed",
                "details": {"channel": "Verbal", "department": ""},
            },
            {
                "register": "incident",
                "eventDate": LAST.isoformat(),
                "category": "Near miss",
                "description": "Slip near wash bay",
            },
        ],
        "inspection": {
            "inspectedOn": LAST.isoformat(),
            "inspectorName": "HSE officer",
            "checklist": [
                {
                    "key": "1",
                    "label": "Fire exits clear",
                    "category": "Fire",
                    "result": "yes",
                },
                {
                    "key": "2",
                    "label": "First aid box stocked",
                    "category": "Health",
                    "result": "no",
                },
            ],
        },
        "sePlan": [
            {"fy": 2026, "activity": "Community meeting", "plannedMonths": [4, 10]}
        ],
    }
    resp = await async_client.post(f"{API}/sites/{site}/imports", headers=h, json=body)
    assert resp.status_code == 201, resp.text
    c = resp.json()["counts"]
    assert c["eventsAdded"] == 2 and c["inspections"] == 1 and c["findings"] == 1
    assert c["sePlanRows"] == 1
    ev = {
        e["register"]: e
        for e in (
            await async_client.get(f"{API}/sites/{site}/events", headers=h)
        ).json()["events"]
    }
    assert ev["grievance"]["status"] == "closed" and ev["grievance"]["closedOn"]
    assert ev["grievance"]["details"] == {"channel": "Verbal"}
    assert ev["incident"]["status"] == "open"

    resp = await async_client.post(f"{API}/imports/{resp.json()['id']}/undo", headers=h)
    assert resp.status_code == 200, resp.text
    assert "1 finding(s)" in resp.json()["undoNote"]
    ins = (await async_client.get(f"{API}/sites/{site}/inspections", headers=h)).json()
    assert ins["inspections"] == []

    resp = await async_client.post(
        f"{API}/sites/{site}/imports",
        headers=h,
        json={"kind": "social", "fileName": "empty.xlsx"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_import_respects_portal_lock_and_later_edits(async_client, db_conn):
    """A Data portal month (char(7) period) is skipped, not a crash; a month
    corrected by hand after the import is kept by undo."""
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO esg_site_monthly (site_id, period, status, updated_by_ref, "
            "  submitted_by_ref, submitted_at) VALUES (%s, %s, 'submitted', 'x', 'x', now())",
            (site, P_PREV),
        )
    body = {
        "kind": "environment",
        "fileName": "META DATA Environment.xlsx",
        "months": [
            {"period": P_PREV, "runKm": 1},
            {"period": P_LAST, "runKm": 100},
        ],
    }
    resp = await async_client.post(f"{API}/sites/{site}/imports", headers=h, json=body)
    assert resp.status_code == 201, resp.text
    c = resp.json()["counts"]
    assert c["monthsAdded"] == 1 and c["monthsSkipped"] == 1
    imp = resp.json()["id"]

    # Someone reopens the imported month and corrects it by hand.
    resp = await async_client.post(
        f"{API}/sites/{site}/data-book/{P_LAST}/reopen", headers=h
    )
    assert resp.status_code == 200, resp.text
    resp = await async_client.put(
        f"{API}/sites/{site}/data-book/{P_LAST}", headers=h, json={"runKm": 150}
    )
    assert resp.status_code == 200, resp.text

    resp = await async_client.post(f"{API}/imports/{imp}/undo", headers=h)
    assert resp.status_code == 200, resp.text
    assert "1 month(s) kept" in resp.json()["undoNote"]
    book = {
        m["period"]: m
        for m in (
            await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
        ).json()["months"]
    }
    assert book[P_LAST]["runKm"] == 150
