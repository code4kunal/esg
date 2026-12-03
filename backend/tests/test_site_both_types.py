"""A site that is Greenfield AND Brownfield (migration 0023): its checklist
covers both types' compliances once each; the lifecycle keeps the main type."""

from __future__ import annotations

import pytest
from test_site_setup import API, _admin, _library, _onboard, _state, _type_id


@pytest.mark.asyncio
async def test_site_with_both_types(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    green, brown = _type_id(state, "greenfield"), _type_id(state, "brownfield")

    # main type Brownfield (ESDD -> ESAP), also Greenfield
    resp = await _onboard(
        async_client, h, state, siteTypeId=brown, alsoSiteTypeIds=[green, brown]
    )
    assert resp.status_code == 201, resp.text
    site_id = resp.json()["id"]

    after = await _state(async_client, h)
    site = next(s for s in after["sites"] if s["id"] == site_id)
    assert site["siteTypeId"] == brown
    assert site["alsoSiteTypeIds"] == [green]  # the main type is not repeated

    items = [r["itemId"] for r in after["siteCompliances"] if r["siteId"] == site_id]
    # greenfield-only, both-types (once) and brownfield-only items; no company item
    assert sorted(items) == sorted([lib["cte"], lib["cto"], lib["esdd"]])

    # the lifecycle follows the main type
    life = (
        await async_client.get(f"{API}/sites/{site_id}/lifecycle", headers=h)
    ).json()
    assert life["siteTypeKey"] == "brownfield"

    # an unknown extra type is refused
    resp = await _onboard(
        async_client,
        h,
        state,
        siteopsId="so-x",
        siteTypeId=green,
        alsoSiteTypeIds=["00000000-0000-0000-0000-000000000000"],
    )
    assert resp.status_code == 404
