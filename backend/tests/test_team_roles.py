"""Site team roles as a master (migration 0025, Setup -> Team roles): the
admin adds / renames / requires / switches off roles; onboarding and item
owners follow it; the ESG owner stays required."""

from __future__ import annotations

import pytest
from test_site_setup import API, TEAM, _admin, _onboard, _state


@pytest.mark.asyncio
async def test_team_roles_master(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    try:
        state = await _state(async_client, h)
        keys = [r["key"] for r in state["teamRoles"]]
        assert keys == ["site_manager", "project_manager", "hse", "esg", "legal"]
        esg = next(r for r in state["teamRoles"] if r["key"] == "esg")
        assert esg["required"] and esg["system"]

        # add a role; same name again is refused
        resp = await async_client.post(
            f"{API}/masters/team-roles", headers=h, json={"label": "  OHS   trainer "}
        )
        assert resp.status_code == 201, resp.text
        assert (
            resp.json()["key"] == "ohs_trainer"
            and resp.json()["label"] == "OHS trainer"
        )
        resp = await async_client.post(
            f"{API}/masters/team-roles", headers=h, json={"label": "ohs trainer"}
        )
        assert resp.status_code == 409

        # the ESG owner cannot be made optional or switched off
        for patch in ({"required": False}, {"active": False}):
            resp = await async_client.patch(
                f"{API}/masters/team-roles/esg", headers=h, json=patch
            )
            assert resp.status_code == 409

        # a required role must be filled at onboarding
        resp = await async_client.patch(
            f"{API}/masters/team-roles/ohs_trainer", headers=h, json={"required": True}
        )
        assert resp.status_code == 200 and resp.json()["required"]
        state = await _state(async_client, h)
        resp = await _onboard(async_client, h, state)
        assert resp.status_code == 422 and "OHS trainer" in resp.text
        team = {**TEAM, "ohs_trainer": {"id": "u-9", "name": "Asha"}}
        resp = await _onboard(async_client, h, state, team=team)
        assert resp.status_code == 201, resp.text

        # a switched-off role can no longer be used
        resp = await async_client.patch(
            f"{API}/masters/team-roles/ohs_trainer",
            headers=h,
            json={"active": False, "required": False},
        )
        assert resp.status_code == 200
        resp = await _onboard(
            async_client, h, state, siteopsId="so-2", siteopsCode="X-2", team=team
        )
        assert resp.status_code == 422 and "ohs_trainer" in resp.text
    finally:
        with db_conn.cursor() as cur:
            cur.execute("DELETE FROM esg_site_team WHERE team_role = 'ohs_trainer'")
            cur.execute(
                "DELETE FROM esg_team_roles WHERE system = false AND key NOT IN "
                "('site_manager','project_manager','hse','legal')"
            )
            cur.execute(
                "UPDATE esg_team_roles SET active = true, required = "
                "(key IN ('site_manager','esg'))"
            )
