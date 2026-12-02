"""Training and Biannual monitoring per branch (app/routers/site_assurance.py,
SCHEMA_0015_training_biannual.sql)."""

from __future__ import annotations

import datetime as dt

import pytest
from test_site_lifecycle import _site
from test_site_setup import API, _admin

TODAY = dt.date.today()
PERIOD = TODAY.isoformat()[:7]


@pytest.mark.asyncio
async def test_training_feeds_portal(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    with db_conn.cursor() as cur:  # only these training indicators count here
        cur.execute("UPDATE indicator_definitions SET active = false")
        for code, key in (("IND-2026-005", "ohs"), ("IND-2026-036", "all"), ("IND-2026-037", "participants")):
            cur.execute(
                "INSERT INTO indicator_definitions (code, name, unit, applies_to, source, source_key, "
                "  required) VALUES (%s, %s, 'u', 'site', 'training', %s, false) "
                "ON CONFLICT (code) DO UPDATE SET source = 'training', source_key = EXCLUDED.source_key, "
                "  active = true",
                (code, code, key),
            )
    body = {
        "branch": "ohs",
        "topic": "HV charging safety",
        "trainingDate": TODAY.isoformat(),
        "durationHours": 2,
        "participants": 15,
        "women": 3,
    }
    resp = await async_client.post(f"{API}/sites/{site}/trainings", headers=h, json=body)
    assert resp.status_code == 201, resp.text
    assert resp.json()["personHours"] == 30
    resp = await async_client.post(
        f"{API}/sites/{site}/trainings", headers=h, json={**body, "branch": "labour", "durationHours": 1, "participants": 10, "women": None}
    )
    assert resp.status_code == 201
    resp = await async_client.post(
        f"{API}/sites/{site}/trainings", headers=h, json={**body, "women": 40}
    )
    assert resp.status_code == 422  # women > participants

    portal = (
        await async_client.get(f"{API}/data-portal?period={PERIOD}&siteId={site}", headers=h)
    ).json()
    codes = {i["id"]: i["code"] for i in portal["indicators"]}
    vals = {codes[k]: v["value"] for k, v in portal["sites"][0]["values"].items()}
    assert vals["IND-2026-005"] == 30  # OH&S person-hours
    assert vals["IND-2026-036"] == 40  # all branches
    assert vals["IND-2026-037"] == 25  # participants


@pytest.mark.asyncio
async def test_biannual_review_raises_findings(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    body = {
        "branch": "labour",
        "fy": 2026,
        "half": 1,
        "reviewDate": TODAY.isoformat(),
        "reviewer": "ESG lead",
        "rating": "needs_improvement",
        "checklist": [
            {"key": "wages", "label": "Wages paid on time", "category": "Labour", "result": "yes"},
            {"key": "pf", "label": "PF / ESIC for contract workers", "category": "Labour", "result": "no"},
        ],
    }
    resp = await async_client.post(f"{API}/sites/{site}/biannual-reviews", headers=h, json=body)
    assert resp.status_code == 422  # failed check needs remark + risk
    body["checklist"][1].update(remark="2 contractors unpaid PF", risk="high")
    resp = await async_client.post(f"{API}/sites/{site}/biannual-reviews", headers=h, json=body)
    assert resp.status_code == 201, resp.text
    r = resp.json()
    assert r["failed"] == 1 and r["passRate"] == 50 and r["checklist"][1]["findingId"]
    resp = await async_client.post(f"{API}/sites/{site}/biannual-reviews", headers=h, json=body)
    assert resp.status_code == 409  # one review per branch per half-year

    findings = (await async_client.get(f"{API}/sites/{site}/findings", headers=h)).json()["findings"]
    f = [x for x in findings if x["source"] == "monitoring"]
    assert len(f) == 1 and f[0]["psArea"] == "PS2" and f[0]["score"] == 16
