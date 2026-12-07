"""Monitoring per site (app/routers/site_monitoring.py, SCHEMA_0010_site_monitoring.sql)."""

from __future__ import annotations

import datetime as dt

import pytest
from test_site_lifecycle import _complete_all, _site, add_finding
from test_site_setup import API, _admin

THIS_MONTH = dt.date.today().isoformat()[:7]
TODAY = dt.date.today().isoformat()


@pytest.mark.asyncio
async def test_data_book_derives_and_locks(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    url = f"{API}/sites/{site}/data-book/{THIS_MONTH}"

    resp = await async_client.put(url, headers=h, json={"submit": True})
    assert resp.status_code == 422  # nothing to submit

    resp = await async_client.put(
        url, headers=h, json={"vehicleCount": 4, "runKm": 691, "energyKwh": 2000}
    )
    assert resp.status_code == 200, resp.text
    d = resp.json()["derived"]
    # TMPL-ESG formulas: diesel = km/3, tCO2 = diesel×2.64/1000, trees = tCO2×42
    assert d["dieselSavedLitres"] == pytest.approx(691 / 3)
    assert d["co2AvoidedT"] == pytest.approx(691 / 3 * 2.64 / 1000)
    assert d["treesEquivalent"] == pytest.approx(691 / 3 * 2.64 / 1000 * 42)
    assert d["pm10Kg"] == pytest.approx(691 * 0.000004 / 0.15)
    assert d["co2EmittedT"] == pytest.approx(2 * 0.71)
    # Net CO2 emitted = Scope 2 emitted − avoided (negative: more avoided than emitted)
    assert d["netCo2EmittedT"] == pytest.approx(2 * 0.71 - 691 / 3 * 2.64 / 1000)
    assert "netCo2T" not in d

    resp = await async_client.put(
        url, headers=h, json={"vehicleCount": 4, "runKm": 691, "submit": True}
    )
    assert resp.json()["status"] == "submitted"
    resp = await async_client.put(url, headers=h, json={"runKm": 1})
    assert resp.status_code == 409  # locked
    resp = await async_client.post(f"{url}/reopen", headers=h)
    assert resp.status_code == 200 and resp.json()["status"] == "draft"

    resp = await async_client.put(
        f"{API}/sites/{site}/data-book/2999-01", headers=h, json={"runKm": 1}
    )
    assert resp.status_code == 422  # future month

    # Factors are editable in Setup and change the derived figures.
    resp = await async_client.put(
        f"{API}/monitoring-factors/km_per_litre", headers=h, json={"value": 2.5}
    )
    assert resp.status_code == 200, resp.text
    resp = await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
    assert resp.json()["months"][0]["derived"]["dieselSavedLitres"] == pytest.approx(
        691 / 2.5
    )
    await async_client.put(
        f"{API}/monitoring-factors/km_per_litre", headers=h, json={"value": 3}
    )


@pytest.mark.asyncio
async def test_registers_track_grievances(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    resp = await async_client.post(
        f"{API}/sites/{site}/events",
        headers=h,
        json={
            "register": "hazardous_waste",
            "eventDate": TODAY,
            "category": "Oil",
            "quantity": 20,
            "unit": "L",
        },
    )
    assert resp.status_code == 201 and resp.json()["status"] == "logged"
    resp = await async_client.post(
        f"{API}/sites/{site}/events",
        headers=h,
        json={"register": "grievance", "eventDate": TODAY, "category": "Wages late"},
    )
    g = resp.json()
    assert g["status"] == "open"
    resp = await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)
    assert resp.json()["monitoring"]["openEvents"] == 1

    resp = await async_client.patch(
        f"{API}/site-events/{g['id']}", headers=h, json={"status": "closed"}
    )
    assert resp.status_code == 422  # resolution first
    resp = await async_client.patch(
        f"{API}/site-events/{g['id']}",
        headers=h,
        json={"status": "closed", "actionTaken": "Paid with arrears"},
    )
    assert resp.status_code == 200 and resp.json()["closedOn"] == TODAY
    resp = await async_client.delete(f"{API}/site-events/{g['id']}", headers=h)
    assert resp.status_code == 409  # closed entries stay


@pytest.mark.asyncio
async def test_inspection_raises_findings_and_gate(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _complete_all(async_client, h, site, category="B")
    # An assessed gap that must be re-scored at the review.
    gap = await add_finding(async_client, h, site, result="gap", likelihood=4, severity=4)

    insp = {
        "inspectedOn": TODAY,
        "inspectorName": "Ravi",
        "checklist": [
            {"key": "ppe", "label": "PPE worn", "category": "OHS", "result": "yes"},
            {
                "key": "spill",
                "label": "Spill kit at charging bay",
                "category": "Environment",
                "result": "no",
            },
        ],
    }
    resp = await async_client.post(f"{API}/sites/{site}/inspections", headers=h, json=insp)
    assert resp.status_code == 422  # failed item needs remark + risk
    insp["checklist"][1].update(remark="Kit missing", risk="medium")
    resp = await async_client.post(f"{API}/sites/{site}/inspections", headers=h, json=insp)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["failed"] == 1 and body["checklist"][1]["findingId"]

    resp = await async_client.get(f"{API}/sites/{site}/findings", headers=h)
    mon = [f for f in resp.json()["findings"] if f["source"] == "monitoring"]
    assert len(mon) == 1 and mon[0]["psArea"] == "PS3" and mon[0]["score"] == 9

    url = f"{API}/sites/{site}/risk-reviews"
    resp = await async_client.post(url, headers=h, json={"riskCategory": "C", "notes": "x"})
    assert resp.status_code == 409 and "monitoring data" in resp.text
    await async_client.put(
        f"{API}/sites/{site}/data-book/{THIS_MONTH}",
        headers=h,
        json={"runKm": 100, "submit": True},
    )
    resp = await async_client.post(url, headers=h, json={"riskCategory": "C", "notes": "x"})
    assert resp.status_code == 409 and "residual" in resp.text

    resp = await async_client.put(
        f"{API}/findings/{gap}/residual",
        headers=h,
        json={"residualLikelihood": 2, "residualSeverity": 2},
    )
    assert resp.status_code == 200 and resp.json()["residualScore"] == 4
    resp = await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)
    lc = resp.json()
    # residual 4 (D) but the open inspection gap scores 9 → C
    assert lc["findings"]["residualCategory"] == "C"
    assert lc["monitoring"]["inspectionsSinceImplementation"] == 1
    assert lc["monitoring"]["openMonitoringGaps"] == 1

    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "C", "notes": "gap scored down"}
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["reviews"][0]["reduced"] is True


@pytest.mark.asyncio
async def test_import_history_and_profile(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    url = f"{API}/sites/{site}/data-book/import"
    rows = [
        # TMBPL Oct-23: pre-metering, energy = 4 buses × 5043 kWh
        {"period": "2023-10", "vehicleCount": 4, "runKm": 691, "energyKwh": 20172,
         "energyEstimated": True},
        {"period": "2023-11", "vehicleCount": 5, "runKm": 19028.3, "energyKwh": 25215,
         "energyEstimated": True},
        {"period": "2025-05", "vehicleCount": 14, "runKm": 10982.7, "teuCount": 8764,
         "energyKwh": 20100},
    ]
    resp = await async_client.post(url, headers=h, json={"rows": rows, "sourceName": "TMPL.xlsx"})
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"added": 3, "updated": 0, "skipped": 0}

    # Submitted months are skipped on a second run unless overwrite.
    resp = await async_client.post(url, headers=h, json={"rows": rows[:1]})
    assert resp.json()["skipped"] == 1
    resp = await async_client.post(url, headers=h, json={"rows": rows[:1], "overwrite": True})
    assert resp.json()["updated"] == 1
    resp = await async_client.post(url, headers=h, json={"rows": rows[:1] * 2})
    assert resp.status_code == 422  # duplicate month

    resp = await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
    months = {m["period"]: m for m in resp.json()["months"]}
    oct23 = months["2023-10"]
    assert oct23["status"] == "submitted" and oct23["source"] == "import"
    assert oct23["energyEstimated"] is True
    assert oct23["derived"]["co2AvoidedT"] == pytest.approx(0.60808)  # = workbook G6
    assert months["2025-05"]["teuCount"] == 8764

    # Project details: regional grid factor applies only in "regional" mode.
    resp = await async_client.put(
        f"{API}/sites/{site}/monitoring-profile",
        headers=h,
        json={"dataBookCode": "TMBPL", "segment": "B2G", "vehicleType": "e_bus",
              "state": "Maharashtra", "cityTier": "tier_1", "gridRegion": "western",
              "assumedKwhPerVehicle": 5043},
    )
    assert resp.status_code == 200, resp.text
    resp = await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
    m = {x["period"]: x for x in resp.json()["months"]}["2025-05"]
    assert m["derived"]["gridFactor"] == pytest.approx(0.71)
    try:
        resp = await async_client.put(
            f"{API}/monitoring-settings", headers=h, json={"gridMethod": "regional"}
        )
        assert resp.status_code == 200
        resp = await async_client.get(f"{API}/sites/{site}/data-book", headers=h)
        m = {x["period"]: x for x in resp.json()["months"]}["2025-05"]
        assert m["derived"]["co2EmittedT"] == pytest.approx(20.1 * 0.89)
    finally:
        await async_client.put(
            f"{API}/monitoring-settings", headers=h, json={"gridMethod": "all_india"}
        )

    # A typed month without metered energy uses vehicles × assumed kWh.
    resp = await async_client.put(
        f"{API}/sites/{site}/data-book/{THIS_MONTH}",
        headers=h,
        json={"vehicleCount": 2, "runKm": 100},
    )
    d = resp.json()["derived"]
    assert d["energyEstimated"] is True and d["energyKwhUsed"] == 2 * 5043

    # The data book code is unique across sites.
    from test_site_setup import _onboard, _state

    resp = await _onboard(
        async_client, h, await _state(async_client, h), siteopsId="so-202", siteopsCode="X-02"
    )
    assert resp.status_code == 201, resp.text
    other = resp.json()["id"]
    resp = await async_client.put(
        f"{API}/sites/{other}/monitoring-profile", headers=h, json={"dataBookCode": "tmbpl"}
    )
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_register_details_mom_and_se_plan(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    resp = await async_client.post(
        f"{API}/sites/{site}/events",
        headers=h,
        json={
            "register": "fire_extinguisher",
            "eventDate": TODAY,
            "category": "ABC",
            "details": {"capacity": "6 kg", "pinSeal": "OK", "blank": " "},
            "nextDue": "2027-05-01",
        },
    )
    assert resp.status_code == 201, resp.text
    e = resp.json()
    assert e["details"] == {"capacity": "6 kg", "pinSeal": "OK"} and e["nextDue"] == "2027-05-01"
    resp = await async_client.patch(
        f"{API}/site-events/{e['id']}", headers=h, json={"nextDue": "2027-06-01"}
    )
    assert resp.json()["nextDue"] == "2027-06-01" and resp.json()["details"]["capacity"] == "6 kg"

    resp = await async_client.post(
        f"{API}/sites/{site}/events",
        headers=h,
        json={"register": "mom", "eventDate": TODAY, "category": "Community consultation",
              "details": {"purpose": "Depot noise", "place": "Ward office"}},
    )
    assert resp.status_code == 201 and resp.json()["status"] == "logged"

    resp = await async_client.put(
        f"{API}/se-plan",
        headers=h,
        json={"siteId": site, "fy": 2026, "activity": "Village meeting",
              "plannedMonths": [4, 10, 4], "doneMonths": [4]},
    )
    assert resp.status_code == 200 and resp.json()["plannedMonths"] == [4, 10]
    resp = await async_client.put(
        f"{API}/se-plan",
        headers=h,
        json={"siteId": site, "fy": 2026, "activity": "Village meeting", "plannedMonths": [13]},
    )
    assert resp.status_code == 422
    rows = (await async_client.get(f"{API}/se-plan?fy=2026", headers=h)).json()["activities"]
    assert len(rows) == 1 and rows[0]["doneMonths"] == [4]
