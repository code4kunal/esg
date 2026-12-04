"""Investors and their sites (app/routers/investors.py) and the approved-only
monthly figures Home shows in investor view (app/routers/reports.py)."""

from __future__ import annotations

import pytest
from test_reports import FY, P1, P2, _data
from test_site_lifecycle import _site
from test_site_setup import API, _admin


@pytest.mark.asyncio
async def test_investor_sites_crud(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    a = await _site(async_client, h)

    resp = await async_client.post(
        f"{API}/investors", headers=h, json={"name": "  Green  Fund ", "siteIds": [a]}
    )
    assert resp.status_code == 201, resp.text
    inv = resp.json()
    assert inv["name"] == "Green Fund" and inv["siteIds"] == [a] and inv["active"]

    # names are unique, ignoring case and spaces
    resp = await async_client.post(
        f"{API}/investors", headers=h, json={"name": "green fund"}
    )
    assert resp.status_code == 409
    resp = await async_client.post(
        f"{API}/investors",
        headers=h,
        json={"name": "Other", "siteIds": ["00000000-0000-0000-0000-000000000000"]},
    )
    assert resp.status_code == 422

    resp = await async_client.patch(
        f"{API}/investors/{inv['id']}",
        headers=h,
        json={"siteIds": [], "note": "Series A", "active": False},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["siteIds"] == [] and body["note"] == "Series A" and not body["active"]

    listed = (await async_client.get(f"{API}/investors", headers=h)).json()["investors"]
    assert [i["name"] for i in listed] == ["Green Fund"]


@pytest.mark.asyncio
async def test_monthly_approved_only(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _data(async_client, h, site)  # April and May submitted
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO esg_site_monthly (site_id, period, status, updated_by_ref) "
            "VALUES (%s, %s, 'approved', 'x')",
            (site, P1),
        )
        # waste register: 2 MT in the approved month, 5 MT in the unapproved one
        for period, qty in ((P1, 2), (P2, 5)):
            cur.execute(
                "INSERT INTO esg_site_events (site_id, register, event_date, category, "
                "quantity, unit, created_by_ref) VALUES (%s, 'solid_waste', %s, 'Dry', "
                "%s, 'MT', 'x')",
                (site, f"{period}-15", qty),
            )

    url = f"{API}/reports/monthly?fy={FY}&siteId={site}"
    all_months = (await async_client.get(url, headers=h)).json()
    assert all_months["total"]["km"] == 1_000_000

    approved = (await async_client.get(url + "&approvedOnly=true", headers=h)).json()
    assert approved["total"]["km"] == 600000  # May is submitted, not approved
    assert approved["coverage"]["awaitingApproval"] == 1
    status = approved["coverage"]["bySite"][0]["monthStatus"]
    assert status[0] == "submitted" and status[1] == "awaiting"
    assert approved["months"][1]["values"]["km"] is None
    # register waste follows the same rule: only the approved month counts
    may_all = all_months["months"][1]["values"]["waste_total_mt"]
    assert may_all is not None and may_all >= 5
    assert approved["months"][1]["values"]["waste_total_mt"] in (None, 0)
    assert approved["months"][0]["values"]["waste_total_mt"] >= 2
    assert (
        approved["total"]["waste_total_mt"] <= all_months["total"]["waste_total_mt"] - 5
    )
    assert P2 == approved["months"][1]["month"]
