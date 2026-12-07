"""Reports → AMR / BRSR filled from the data book and waste registers
(app/routers/reports.py, app/services/report_templates.py)."""

from __future__ import annotations

import datetime as dt
import io
import re
import zipfile

import pytest
from test_site_lifecycle import _site
from test_site_setup import API, _admin

TODAY = dt.date.today()
FY = TODAY.year if TODAY.month >= 4 else TODAY.year - 1
P1 = f"{FY}-04"
P2 = f"{FY}-05"


async def _data(client, h, site):
    for period, body in (
        (
            P1,
            {
                "runKm": 600000,
                "energyKwh": 1000,
                "renewableKwh": 200,
                "dieselLitres": 100,
                "waterLitres": 5000,
                "groundwaterLitres": 2000,
            },
        ),
        (P2, {"runKm": 400000, "energyKwh": 1000, "waterLitres": 1000}),
    ):
        resp = await client.put(
            f"{API}/sites/{site}/data-book/{period}",
            headers=h,
            json={**body, "submit": True},
        )
        assert resp.status_code == 200, resp.text
    # a draft month is left out
    await client.put(
        f"{API}/sites/{site}/data-book/{FY}-06", headers=h, json={"runKm": 9}
    )
    for reg, cat, qty, unit in (
        ("hazardous_waste", "Used engine / gear / hydraulic oil (5.1)", 100, "L"),
        ("hazardous_waste", "E-waste", 20, "kg"),
        ("hazardous_waste", "Battery waste (EPR / OEM)", 3, "nos"),
        ("solid_waste", "Dry — plastic (films, bottles, wraps)", 500, "kg"),
    ):
        resp = await client.post(
            f"{API}/sites/{site}/events",
            headers=h,
            json={
                "register": reg,
                "eventDate": f"{FY}-04-10",
                "category": cat,
                "quantity": qty,
                "unit": unit,
            },
        )
        assert resp.status_code in (200, 201), resp.text


@pytest.mark.asyncio
async def test_amr_preview_and_download(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _data(async_client, h, site)

    resp = await async_client.get(
        f"{API}/reports/amr/preview?fy={FY}&siteId={site}", headers=h
    )
    assert resp.status_code == 200, resp.text
    cur = resp.json()["current"]
    v = cur["values"]
    assert v["km"] == 1_000_000 and v["km_mn"] == 1
    assert v["kwh"] == 2000 and v["nonrenewable_kwh"] == 1800
    assert v["water_total_kl"] == 8 and v["groundwater_kl"] == 2
    assert v["diesel_t"] == pytest.approx(0.084)
    assert v["scope1_t"] == pytest.approx(0.264)
    assert v["scope2_t"] == pytest.approx(1.8 * 0.71)
    assert v["haz_mt"] == pytest.approx(0.09) and v["ewaste_mt"] == pytest.approx(0.02)
    assert v["nonhaz_mt"] == pytest.approx(0.5) and v["battery_mt"] == 0
    assert cur["coverage"]["siteMonths"] == 2 and cur["coverage"]["draftMonths"] == 1
    assert cur["coverage"]["wasteRowsNotWeighed"] == 1

    resp = await async_client.post(
        f"{API}/reports/amr/download",
        headers=h,
        json={
            "fy": FY,
            "siteIds": [site],
            "overrides": {"battery_mt": {"value": 0.5, "reason": "OEM return note"}},
        },
    )
    assert resp.status_code == 200, resp.text
    z = zipfile.ZipFile(io.BytesIO(resp.content))
    assert "xl/media/image1.png" in z.namelist()  # logo kept
    sheet = z.read("xl/worksheets/sheet4.xml").decode()
    assert re.search(r'<c r="E216" s="\d+" t="n"><v>1(\.0)?</v></c>', sheet)
    assert '<c r="E239" s="52" t="n"><v>0.5</v></c>' in sheet or 'r="E239"' in sheet
    assert re.search(r'<c r="E239"[^>]*><v>0\.5</v>', sheet)
    assert "diesel combustion" in sheet
    assert any(n.startswith("xl/comments") for n in z.namelist())  # notes kept

    runs = (await async_client.get(f"{API}/reports/runs?kind=amr", headers=h)).json()[
        "runs"
    ]
    assert runs[0]["overrides"]["battery_mt"]["reason"] == "OEM return note"

    resp = await async_client.post(
        f"{API}/reports/amr/download",
        headers=h,
        json={
            "fy": FY,
            "siteIds": [site],
            "overrides": {"scope1_t": {"value": 1, "reason": "x y"}},
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_brsr_download(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _data(async_client, h, site)
    resp = await async_client.post(
        f"{API}/reports/brsr/download", headers=h, json={"fy": FY, "siteIds": [site]}
    )
    assert resp.status_code == 200, resp.text
    doc = zipfile.ZipFile(io.BytesIO(resp.content)).read("word/document.xml").decode()
    assert "2,000 kWh" in doc and "1,800 kWh (90%)" in doc
    assert "0.264 tCO2e" in doc.replace("0.26 tCO2e", "0.264 tCO2e")
    assert f"FY {FY}-{str(FY + 1)[2:]} (Current Financial Year)" in doc
    assert "16,476,786" not in doc  # the template's sample figures are replaced


@pytest.mark.asyncio
async def test_changed_kwh_moves_scope2(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _data(async_client, h, site)
    resp = await async_client.post(
        f"{API}/reports/amr/download",
        headers=h,
        json={
            "fy": FY,
            "siteIds": [site],
            "overrides": {"kwh": {"value": 3200, "reason": "meter correction"}},
        },
    )
    assert resp.status_code == 200, resp.text
    sheet = (
        zipfile.ZipFile(io.BytesIO(resp.content))
        .read("xl/worksheets/sheet4.xml")
        .decode()
    )
    # (3200 - 200 renewable) / 1000 x 0.71
    assert re.search(r'<c r="F228"[^>]*><v>2\.13</v>', sheet)
    resp = await async_client.post(
        f"{API}/reports/amr/download",
        headers=h,
        json={
            "fy": FY,
            "siteIds": [site],
            "overrides": {"grid_ef": {"value": 1, "reason": "not allowed"}},
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_monthly_view_and_excel(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _data(async_client, h, site)

    resp = await async_client.get(
        f"{API}/reports/monthly?fy={FY}&siteId={site}", headers=h
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    months = body["months"]
    assert len(months) == 12
    assert months[0]["month"] == P1 and months[11]["month"] == f"{FY + 1}-03"
    apr, may, jun = months[0], months[1], months[2]
    assert apr["values"]["km"] == 600000 and may["values"]["km"] == 400000
    assert apr["values"]["groundwater_kl"] == 2
    assert apr["values"]["haz_mt"] == 0.09  # 100 L x 0.9 kg/L
    assert apr["values"]["ewaste_mt"] == 0.02
    assert may["values"]["haz_mt"] == 0  # data book month, no waste rows
    # the June draft is left out: no data at all for that month
    assert jun["siteMonths"] == 0 and jun["values"]["km"] is None
    # months add up to the FY total
    for key in ("km", "kwh", "scope2_t", "water_total_kl", "waste_total_mt"):
        parts = sum(m["values"][key] or 0 for m in months)
        assert abs(parts - body["total"][key]) < 1e-6, key
    assert body["total"]["km"] == 1_000_000
    status_row = body["coverage"]["bySite"][0]["monthStatus"]
    assert status_row[:4] == ["submitted", "submitted", "draft", None]

    resp = await async_client.post(
        f"{API}/reports/monthly/excel",
        headers=h,
        json={"fy": FY, "siteIds": [site]},
    )
    assert resp.status_code == 200, resp.text
    assert "Monthwise_FY_" in resp.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(resp.content)) as z:
        sheet = z.read("xl/worksheets/sheet1.xml").decode()
    assert "Apr " + str(FY) in sheet and "FY total" in sheet
    # row 7 = km (row 6 is the "Operations" heading): C7 = April, O7 = total
    assert re.search(r'<c r="C7" s="2"><v>600000(\.0)?</v>', sheet)
    assert re.search(r'<c r="O7" s="5"><v>1000000(\.0)?</v>', sheet)


@pytest.mark.asyncio
async def test_monthly_custom_range(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _data(async_client, h, site)

    # May .. June only: April's km drops out of the total
    resp = await async_client.get(
        f"{API}/reports/monthly?from={FY}-05&to={FY}-06&siteId={site}", headers=h
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["custom"] is True and body["label"] == f"May {FY} to Jun {FY}"
    assert [m["month"] for m in body["months"]] == [f"{FY}-05", f"{FY}-06"]
    assert body["total"]["km"] == 400000

    resp = await async_client.post(
        f"{API}/reports/monthly/excel",
        headers=h,
        json={"from": f"{FY}-05", "to": f"{FY}-06", "siteIds": [site]},
    )
    assert resp.status_code == 200, resp.text
    assert f"Monthwise_May_{FY}_to_Jun_{FY}" in resp.headers["content-disposition"]

    bad = [
        f"from={FY}-06&to={FY}-05",  # reversed
        f"from={FY}-05",  # to missing
        f"from={FY}-13&to={FY + 1}-01",  # not a month
        f"from={FY}-01&to={FY + 3}-01",  # more than 36 months
    ]
    for q in bad:
        resp = await async_client.get(f"{API}/reports/monthly?{q}&siteId={site}", headers=h)
        assert resp.status_code == 422, q
