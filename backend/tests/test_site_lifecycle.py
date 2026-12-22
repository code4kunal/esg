"""E&S lifecycle per site (app/routers/site_lifecycle.py, SCHEMA_0006_site_lifecycle.sql)."""

from __future__ import annotations

import pytest
from test_site_setup import API, _admin, _onboard, _state


async def _site(client, h) -> str:
    resp = await _onboard(client, h, await _state(client, h))
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _act(client, h, site, step, **body):
    return await client.put(
        f"{API}/sites/{site}/lifecycle/{step}", headers=h, json=body
    )


async def add_action(
    client, h, site, title="Install spill kits", due="2026-12-31"
) -> str:
    resp = await client.post(
        f"{API}/sites/{site}/actions",
        headers=h,
        json={"title": title, "ownerRef": "u-1", "ownerName": "Asha", "dueDate": due},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def add_finding(
    client, h, site, result="adequate", source="assessment", **kw
) -> str:
    body = {
        "source": source,
        "psArea": "PS3",
        "title": kw.pop("title", "Waste storage"),
        "result": result,
    }
    if result == "gap":
        body.update(
            kind="risk",
            likelihood=kw.pop("likelihood", 3),
            severity=kw.pop("severity", 3),
        )
    body.update(kw)
    resp = await client.post(f"{API}/sites/{site}/findings", headers=h, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def add_monitoring(client, h, site) -> None:
    """6A inspection + one submitted 6B month — the gate's evidence."""
    import datetime as dt

    today = dt.date.today()
    resp = await client.post(
        f"{API}/sites/{site}/inspections",
        headers=h,
        json={
            "inspectedOn": today.isoformat(),
            "inspectorName": "Ravi",
            "checklist": [
                {"key": "ppe", "label": "PPE worn", "category": "OHS", "result": "yes"}
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.put(
        f"{API}/sites/{site}/data-book/{today.isoformat()[:7]}",
        headers=h,
        json={"vehicleCount": 4, "runKm": 900, "energyKwh": 1200, "submit": True},
    )
    assert resp.status_code == 200, resp.text


async def _complete_all(client, h, site, category="B"):
    for step, extra in (
        ("screening", {"decision": "go", "documentName": "Screening.pdf"}),
        ("assessment", {"documentName": "ESDD report.pdf"}),
        (
            "risk_category",
            {"riskCategory": category, "documentName": "Risk categorisation.pdf"},
        ),
        ("action_plan", {"documentName": "ESAP v1.xlsx"}),
        ("implementation", {"documentName": "Implementation.pdf"}),
    ):
        if step == "assessment":
            await add_finding(client, h, site)
        if step == "action_plan":
            action = await add_action(client, h, site)
        if step == "implementation":
            resp = await client.post(
                f"{API}/actions/{action}/close",
                headers=h,
                json={"evidenceName": "kit.jpg"},
            )
            assert resp.status_code == 200, resp.text
        resp = await _act(client, h, site, step, action="complete", **extra)
        assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_new_site_has_no_steps(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    resp = await async_client.get(f"{API}/lifecycle", headers=h)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["steps"][0] == "screening"
    mine = next(s for s in body["sites"] if s["siteId"] == site)
    assert (
        mine["steps"] == {} and mine["riskCategory"] is None and mine["reviews"] == []
    )
    assert mine["siteTypeKey"] in ("greenfield", "brownfield")


@pytest.mark.asyncio
async def test_steps_run_in_order(async_client, db_conn):
    """Each step is just its report (ESG team, 2026-12-22); risk_category also
    takes A–D. No screening decision, findings or actions are needed."""
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)

    resp = await _act(async_client, h, site, "assessment", action="start")
    assert resp.status_code == 409  # screening not done

    resp = await _act(async_client, h, site, "screening", action="start")
    assert resp.json()["steps"]["screening"]["status"] == "in_progress"
    resp = await _act(async_client, h, site, "screening", action="complete")
    assert resp.status_code == 422 and "report" in resp.text  # report required
    resp = await _act(
        async_client, h, site, "screening", action="complete", documentName="Screen.pdf"
    )
    assert resp.status_code == 200, resp.text  # no Go / No-Go decision needed
    step = resp.json()["steps"]["screening"]
    assert step["status"] == "done" and step["documentName"] == "Screen.pdf"

    # Assessment: the report alone, no findings recorded.
    resp = await _act(async_client, h, site, "assessment", action="complete")
    assert resp.status_code == 422
    resp = await _act(
        async_client, h, site, "assessment", action="complete", documentName="ESIA.pdf"
    )
    assert resp.status_code == 200, resp.text

    # Risk category: report + A–D; any category, no reason needed.
    resp = await _act(
        async_client, h, site, "risk_category", action="complete", riskCategory="A"
    )
    assert resp.status_code == 422  # report missing
    resp = await _act(
        async_client, h, site, "risk_category", action="complete", documentName="RC.pdf"
    )
    assert resp.status_code == 422  # category missing
    resp = await _act(
        async_client,
        h,
        site,
        "risk_category",
        action="complete",
        riskCategory="A",
        documentName="RC.pdf",
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["riskCategory"] == "A"

    # Action plan and implementation: the report alone, no actions.
    for step, doc in (("action_plan", "ESMP.pdf"), ("implementation", "Impl.pdf")):
        resp = await _act(async_client, h, site, step, action="complete")
        assert resp.status_code == 422
        resp = await _act(
            async_client, h, site, step, action="complete", documentName=doc
        )
        assert resp.status_code == 200, resp.text
    assert all(
        s["status"] == "done" for s in resp.json()["steps"].values()
    )

    # Done steps can't be completed again, and a step can't reopen past a later done one.
    resp = await _act(async_client, h, site, "screening", action="complete")
    assert resp.status_code == 409
    resp = await _act(async_client, h, site, "screening", action="reopen")
    assert resp.status_code == 409
    resp = await _act(async_client, h, site, "implementation", action="reopen")
    assert resp.status_code == 200
    assert resp.json()["steps"]["implementation"]["revision"] == 2
    # a reopened step keeps its report, so it can be marked done again at once
    resp = await _act(async_client, h, site, "implementation", action="complete")
    assert resp.status_code == 200, resp.text

    resp = await _act(async_client, h, site, "nope", action="start")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_risk_review_loop(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    url = f"{API}/sites/{site}/risk-reviews"

    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "C", "notes": "x"}
    )
    assert resp.status_code == 409  # not in monitoring yet

    await _complete_all(async_client, h, site, category="B")
    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "C", "notes": "x"}
    )
    assert resp.status_code == 409 and "inspection" in resp.text  # 6A first
    await add_monitoring(async_client, h, site)

    # Not reduced (B → B): plan and implementation reopen as revision 2.
    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "B", "notes": "oil spills continue"}
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["reviews"][0]["reduced"] is False
    assert body["steps"]["action_plan"]["status"] == "in_progress"
    assert body["steps"]["action_plan"]["revision"] == 2
    assert body["steps"]["implementation"]["status"] == "in_progress"
    assert body["steps"]["risk_category"]["status"] == "done"

    # Update the plan, implement, review again: reduced to C.
    for step in ("action_plan", "implementation"):
        resp = await _act(async_client, h, site, step, action="complete")
        assert resp.status_code == 200, resp.text  # keeps the earlier report name
    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "C", "notes": "spill kits in place"}
    )
    body = resp.json()
    assert body["reviews"][0]["reduced"] is True and body["riskCategory"] == "C"
    assert body["steps"]["action_plan"]["status"] == "done"
    assert len(body["reviews"]) == 2

    # Maintain operations: a periodic review that keeps C holds the profile.
    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "C", "notes": "periodic review"}
    )
    body = resp.json()
    assert body["reviews"][0]["reduced"] is True
    assert body["steps"]["action_plan"]["status"] == "done"
    # A rise (C → B) reopens the plan.
    resp = await async_client.post(
        url, headers=h, json={"riskCategory": "B", "notes": "new spill found"}
    )
    body = resp.json()
    assert body["reviews"][0]["reduced"] is False
    assert body["steps"]["action_plan"]["status"] == "in_progress"


@pytest.mark.asyncio
async def test_lifecycle_needs_permission(async_client, db_conn):
    from conftest import seed_role, seed_user
    from test_site_setup import PW, _login

    h = await _admin(async_client, db_conn)
    site = await _site(async_client, h)
    uid = seed_user(db_conn, "plain.hse", password=PW)
    seed_role(db_conn, uid, "hse")
    hv = await _login(async_client, "plain.hse")
    resp = await _act(async_client, hv, site, "screening", action="start")
    assert resp.status_code == 403
