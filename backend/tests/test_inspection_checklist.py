"""Inspection checklist master + site-wise changes
(app/routers/inspection_checklist.py) and the N/A rule on saving."""

from __future__ import annotations

import datetime as dt

import pytest
from test_site_lifecycle import _site
from test_site_setup import API, _admin, _state


@pytest.mark.asyncio
async def test_master_and_site_checklist(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    state = await _state(async_client, h)
    site_type = next(s["siteTypeId"] for s in state["sites"] if s["id"] == site)
    other_type = next(t["id"] for t in state["siteTypes"] if t["id"] != site_type)

    master = (await async_client.get(f"{API}/inspection-items", headers=h)).json()[
        "items"
    ]
    assert len(master) == 16 and master[0]["key"] == "housekeeping"
    hv = next(i for i in master if i["key"] == "hv_safety")

    url = f"{API}/sites/{site}/inspection-checklist"
    c = (await async_client.get(url, headers=h)).json()
    assert len(c["items"]) == 16

    # a master item only for the other site type is not asked here
    resp = await async_client.post(
        f"{API}/inspection-items",
        headers=h,
        json={
            "label": "Crane / lifting gear certified",
            "category": "OHS",
            "siteTypeIds": [other_type],
        },
    )
    assert resp.status_code == 201, resp.text
    crane = resp.json()
    assert crane["key"] == "crane_lifting_gear_certified"
    try:
        c = (await async_client.get(url, headers=h)).json()
        assert len(c["items"]) == 16

        # switch HV off for this site (reason needed), add a site-only item
        resp = await async_client.put(
            f"{url}/off/{hv['id']}", headers=h, json={"reason": ""}
        )
        assert resp.status_code == 422
        resp = await async_client.put(
            f"{url}/off/{hv['id']}",
            headers=h,
            json={"reason": "No HV charging at depot"},
        )
        assert resp.status_code == 200, resp.text
        resp = await async_client.post(
            f"{url}/extras",
            headers=h,
            json={"label": "ETP outlet check", "category": "Environment"},
        )
        assert resp.status_code == 201, resp.text
        c = resp.json()
        keys = [i["key"] for i in c["items"]]
        assert "hv_safety" not in keys and len(keys) == 16
        assert (
            c["items"][-1]["label"] == "ETP outlet check"
            and c["items"][-1]["source"] == "site"
        )
        assert next(m for m in c["master"] if m["key"] == "hv_safety")["offReason"]

        extra = c["extras"][0]["id"]
        c = (
            await async_client.patch(
                f"{url}/extras/{extra}", headers=h, json={"active": False}
            )
        ).json()
        assert len(c["items"]) == 15
        c = (await async_client.delete(f"{url}/off/{hv['id']}", headers=h)).json()
        assert "hv_safety" in [i["key"] for i in c["items"]]

        # a master item switched off is gone everywhere
        resp = await async_client.patch(
            f"{API}/inspection-items/{hv['id']}", headers=h, json={"active": False}
        )
        assert resp.status_code == 200 and not resp.json()["active"]
        c = (await async_client.get(url, headers=h)).json()
        assert "hv_safety" not in [i["key"] for i in c["items"]]
    finally:
        # the master is seeded reference data shared by every test
        await async_client.patch(
            f"{API}/inspection-items/{hv['id']}", headers=h, json={"active": True}
        )
        with db_conn.cursor() as cur:
            cur.execute(
                "DELETE FROM esg_inspection_items WHERE id = %s", (crane["id"],)
            )


@pytest.mark.asyncio
async def test_na_needs_a_reason(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    insp = {
        "inspectedOn": dt.date.today().isoformat(),
        "inspectorName": "Ravi",
        "checklist": [
            {
                "key": "fire_drill",
                "label": "Fire drill",
                "category": "Fire",
                "result": "na",
            },
        ],
    }
    url = f"{API}/sites/{site}/inspections"
    assert (await async_client.post(url, headers=h, json=insp)).status_code == 422
    insp["checklist"][0]["remark"] = "Site handed over last week"
    resp = await async_client.post(url, headers=h, json=insp)
    assert resp.status_code == 201, resp.text
