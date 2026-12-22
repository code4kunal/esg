"""Findings & risk register (app/routers/site_findings.py, SCHEMA_0009_site_findings.sql)."""

from __future__ import annotations

import pytest
from test_site_lifecycle import _act, _site, add_finding
from test_site_setup import API, _admin


async def _screened(client, h, site, decision="go"):
    resp = await _act(
        client,
        h,
        site,
        "screening",
        action="complete",
        decision=decision,
        documentName="Screen.pdf",
    )
    assert resp.status_code == 200, resp.text


@pytest.mark.asyncio
async def test_assessment_needs_screening_and_no_go_stops(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    body = {
        "source": "assessment",
        "psArea": "PS2",
        "title": "Labour camp",
        "result": "adequate",
    }
    resp = await async_client.post(f"{API}/sites/{site}/findings", headers=h, json=body)
    assert resp.status_code == 409  # screening not done

    # Red flags can be recorded during screening.
    await add_finding(
        async_client, h, site, result="gap", source="screening", kind="red_flag"
    )
    await _screened(async_client, h, site, decision="no_go")
    resp = await async_client.post(f"{API}/sites/{site}/findings", headers=h, json=body)
    assert resp.status_code == 409 and "No-Go" in resp.text
    # The lifecycle itself no longer stops on No-Go: each step is just its
    # report (ESG team, 2026-12-22).
    resp = await _act(async_client, h, site, "assessment", action="start")
    assert resp.status_code == 200, resp.text
    lc = (await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)).json()
    assert lc["steps"]["screening"]["decision"] == "no_go"
    assert lc["findings"]["redFlags"] == 1


@pytest.mark.asyncio
async def test_gap_needs_score_and_category_is_suggested(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _screened(async_client, h, site)

    resp = await async_client.post(
        f"{API}/sites/{site}/findings",
        headers=h,
        json={
            "source": "assessment",
            "psArea": "PS3",
            "title": "Oil spill",
            "result": "gap",
        },
    )
    assert resp.status_code == 422  # a gap needs type, likelihood, severity

    await add_finding(async_client, h, site, title="Fire NOC", result="adequate")
    f2 = await add_finding(
        async_client, h, site, result="gap", likelihood=4, severity=4
    )  # 16
    await add_finding(
        async_client, h, site, result="gap", likelihood=2, severity=3
    )  # 6
    lc = (await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)).json()
    fs = lc["findings"]
    assert fs["assessed"] == 3 and fs["gaps"] == 2 and fs["openGaps"] == 2
    assert fs["maxScore"] == 16 and fs["suggestedCategory"] == "A"
    assert fs["unanswered"] == 2

    # Lowering the score changes the suggestion.
    resp = await async_client.patch(
        f"{API}/findings/{f2}", headers=h, json={"severity": 3}
    )
    assert resp.status_code == 200 and resp.json()["score"] == 12
    lc = (await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)).json()
    assert lc["findings"]["suggestedCategory"] == "B"

    # Matching the suggestion needs no reason.
    await _act(
        async_client, h, site, "assessment", action="complete", documentName="ESIA.pdf"
    )
    resp = await _act(
        async_client,
        h,
        site,
        "risk_category",
        action="complete",
        riskCategory="B",
        documentName="RC.pdf",
    )
    assert resp.status_code == 200, resp.text

    listed = (await async_client.get(f"{API}/sites/{site}/findings", headers=h)).json()[
        "findings"
    ]
    assert listed[0]["score"] == 12  # highest open gap first
    assert listed[-1]["result"] == "adequate"


@pytest.mark.asyncio
async def test_close_needs_actions_done_and_delete_rules(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    await _screened(async_client, h, site)
    f = await add_finding(async_client, h, site, result="gap")
    await _act(
        async_client, h, site, "assessment", action="complete", documentName="ESIA.pdf"
    )
    await _act(
        async_client,
        h,
        site,
        "risk_category",
        action="complete",
        riskCategory="C",
        documentName="RC.pdf",
    )

    resp = await async_client.post(
        f"{API}/sites/{site}/actions",
        headers=h,
        json={
            "title": "Bund wall",
            "ownerRef": "u",
            "dueDate": "2026-12-31",
            "findingId": f,
        },
    )
    action = resp.json()["id"]

    resp = await async_client.post(
        f"{API}/findings/{f}/close", headers=h, json={"note": "done"}
    )
    assert resp.status_code == 409  # its action is still open
    resp = await async_client.delete(f"{API}/findings/{f}", headers=h)
    assert resp.status_code == 409  # actions linked

    await async_client.post(
        f"{API}/actions/{action}/close", headers=h, json={"note": "built"}
    )
    resp = await async_client.post(
        f"{API}/findings/{f}/close", headers=h, json={"note": "built"}
    )
    assert resp.status_code == 200 and resp.json()["status"] == "closed"
    assert resp.json()["actions"] == {"total": 1, "open": 0}
    resp = await async_client.post(f"{API}/findings/{f}/reopen", headers=h)
    assert resp.json()["status"] == "open"

    other = await add_finding(async_client, h, site, title="typo")
    resp = await async_client.delete(f"{API}/findings/{other}", headers=h)
    assert resp.status_code == 204

    # An action can't point at another site's finding.
    from test_site_setup import _onboard, _state

    resp = await _onboard(
        async_client,
        h,
        await _state(async_client, h),
        siteopsId="so-202",
        siteopsCode="X-02",
    )
    site2 = resp.json()["id"]
    resp = await async_client.post(
        f"{API}/sites/{site2}/actions",
        headers=h,
        json={"title": "x", "ownerRef": "u", "dueDate": "2026-12-31", "findingId": f},
    )
    assert resp.status_code in (409, 422)


@pytest.mark.asyncio
async def test_greenfield_esia_impact_mitigation(async_client, db_conn):
    """Greenfield ESIA: impacts and their mitigation are still counted, but no
    longer block the step — it is completed by its report (2026-12-22)."""
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)  # greenfield
    await _screened(async_client, h, site)
    fid = await add_finding(
        async_client, h, site, result="gap", kind="impact", title="Dust during build"
    )
    lc = (await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)).json()
    assert lc["findings"]["impacts"] == 1
    assert lc["findings"]["impactsUnmitigated"] == 1
    resp = await async_client.patch(
        f"{API}/findings/{fid}", headers=h, json={"mitigation": "Water sprinkling"}
    )
    assert resp.status_code == 200, resp.text
    lc = (await async_client.get(f"{API}/sites/{site}/lifecycle", headers=h)).json()
    assert lc["findings"]["impactsUnmitigated"] == 0
    resp = await _act(
        async_client, h, site, "assessment", action="complete", documentName="ESIA.pdf"
    )
    assert resp.status_code == 200, resp.text
