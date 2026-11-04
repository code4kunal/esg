"""SPEC.md §5.6 — ESMS continuous capture. Round-2 adversarial review MED/LOW
findings:
  1. depot_id was validated only by its own FK, not cross-checked against
     entity_id (compliance.py already had this guard; esms.py/monitoring.py
     did not).
  2. A partial `corrective_action` PATCH (e.g. just closing an open CA)
     silently NULLed out every `ca_*` column the request didn't mention.
"""

from __future__ import annotations

from datetime import date

import pytest
from conftest import auth_headers, seed_org_depot, seed_org_entity, seed_role, seed_user


async def _login(async_client, username: str, password: str) -> str:
    resp = await async_client.post(
        "/api/v1/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200
    return resp.json()["token"]


@pytest.mark.asyncio
async def test_observation_depot_from_a_different_entity_is_rejected(
    async_client, db_conn
):
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    silvassa_depot_id = seed_org_depot(db_conn, silvassa_id, "silvassa-depot")

    user_id = seed_user(db_conn, "esms.cross.entity", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "esms.cross.entity", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/esms/observations",
        headers=auth_headers(token),
        json={
            "entity_id": str(mbmt_id),
            "depot_id": str(silvassa_depot_id),
            "monitoring_date": "2026-01-01",
            "period": "2026-01",
            "monitoring_area": "yard",
            "observation": "Should be rejected",
            "compliance": "compliant",
            "severity": "low",
        },
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_monitoring_reading_depot_from_a_different_entity_is_rejected(
    async_client, db_conn
):
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    silvassa_depot_id = seed_org_depot(db_conn, silvassa_id, "silvassa-depot")

    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO monitoring_params (key, label, unit, category) "
            "VALUES ('pm10', 'PM10', 'ug/m3', 'air')"
        )

    user_id = seed_user(db_conn, "mon.cross.entity", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "mon.cross.entity", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/monitoring/readings",
        headers=auth_headers(token),
        json={
            "param_key": "pm10",
            "entity_id": str(mbmt_id),
            "depot_id": str(silvassa_depot_id),
            "period": "2026-01",
            "value": "12.5",
        },
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_closing_a_corrective_action_does_not_null_out_its_other_fields(
    async_client, db_conn
):
    """Round-2 finding: PATCH .../observations/{id} with a partial
    corrective_action (just status+closure_date, the exact "close it" flow)
    must not wipe the previously-set description/owner/target_date."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar")
    ca_owner_id = seed_user(db_conn, "ca.owner", password="Str0ngPassw0rd!")
    seed_role(db_conn, ca_owner_id, "esg_team")
    token = await _login(async_client, "ca.owner", "Str0ngPassw0rd!")

    create_resp = await async_client.post(
        "/api/v1/esms/observations",
        headers=auth_headers(token),
        json={
            "entity_id": str(entity_id),
            "depot_id": str(depot_id),
            "monitoring_date": "2026-01-01",
            "period": "2026-01",
            "monitoring_area": "yard",
            "observation": "Spill observed",
            "compliance": "non_compliant",
            "severity": "high",
            "corrective_action": {
                "description": "Clean up spill and retrain staff",
                "owner_user_id": str(ca_owner_id),
                "target_date": "2026-02-01",
                "status": "open",
            },
        },
    )
    assert create_resp.status_code == 201
    observation_id = create_resp.json()["id"]

    # Partial PATCH: only close it out, nothing else.
    patch_resp = await async_client.patch(
        f"/api/v1/esms/observations/{observation_id}",
        headers=auth_headers(token),
        json={
            "corrective_action": {
                "status": "closed",
                "closure_date": "2026-01-20",
            }
        },
    )
    assert patch_resp.status_code == 200

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT ca_description, ca_owner_user_id, ca_target_date, ca_status, "
            "ca_closure_date FROM site_observations WHERE id = %s",
            (observation_id,),
        )
        row = cur.fetchone()
    description, owner_user_id, target_date, ca_status, closure_date = row
    assert description == "Clean up spill and retrain staff"
    assert str(owner_user_id) == str(ca_owner_id)
    assert target_date == date(2026, 2, 1)
    assert ca_status == "closed"
    assert closure_date == date(2026, 1, 20)
