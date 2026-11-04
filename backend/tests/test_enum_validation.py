"""Round-2 adversarial review MED finding: several request fields/query
params still accepted raw `str` for columns that are Postgres ENUMs or
CHECK-constrained, risking an unhandled `DataError` -> 500 instead of a
clean 422. These prove each gap is now closed at the FastAPI layer."""

from __future__ import annotations

import pytest
from conftest import (
    auth_headers,
    seed_audit,
    seed_audit_finding,
    seed_compliance_type,
    seed_org_entity,
    seed_role,
    seed_user,
)


async def _login(async_client, username: str, password: str) -> str:
    resp = await async_client.post(
        "/api/v1/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200
    return resp.json()["token"]


@pytest.mark.asyncio
async def test_list_audits_invalid_kind_query_param_is_422(async_client, db_conn):
    user_id = seed_user(db_conn, "enum.audits.kind", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "enum.audits.kind", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/audits", headers=auth_headers(token), params={"kind": "bogus"}
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_list_compliance_records_invalid_state_query_param_is_422(
    async_client, db_conn
):
    user_id = seed_user(db_conn, "enum.compliance.state", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "enum.compliance.state", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        params={"state": "bogus"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_list_vendors_invalid_category_query_param_is_422(async_client, db_conn):
    user_id = seed_user(db_conn, "enum.vendors.category", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "enum.vendors.category", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/vendors", headers=auth_headers(token), params={"category": "bogus"}
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_create_vendor_invalid_category_is_422(async_client, db_conn):
    user_id = seed_user(db_conn, "enum.vendors.create", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "enum.vendors.create", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/vendors",
        headers=auth_headers(token),
        json={"name": "Bogus Vendor", "category": "bogus-category"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_patch_compliance_type_invalid_owner_role_is_422(async_client, db_conn):
    type_id = seed_compliance_type(db_conn, "fire-noc-enum", category="site")
    admin_id = seed_user(db_conn, "enum.masters.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, admin_id, "admin")
    token = await _login(async_client, "enum.masters.admin", "Str0ngPassw0rd!")

    resp = await async_client.patch(
        f"/api/v1/masters/compliance-types/{type_id}",
        headers=auth_headers(token),
        json={"owner_role": "bogus-role"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_create_compliance_record_invalid_renewal_is_422(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "fire-noc-renewal", category="site")
    user_id = seed_user(db_conn, "enum.renewal", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "enum.renewal", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        json={
            "type_id": str(type_id),
            "entity_id": str(entity_id),
            "authority": "Test",
            "ref_no": "FN-ENUM-RENEWAL",
            "issue_date": "2026-01-01",
            "renewal": "bogus",
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_esap_action_severity_observation_is_now_reachable(async_client, db_conn):
    """Round-2 LOW finding: EsapActionCreate.severity was typed
    FindingSeverity ('major'|'minor'), narrower than esap_actions.severity's
    own CHECK ('major'|'minor'|'observation') — 'observation' used to 422
    even though the DB column allows it."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    audit_id = seed_audit(db_conn, entity_id)
    finding_id = seed_audit_finding(db_conn, audit_id)
    owner_id = seed_user(db_conn, "enum.esap.owner", password="Str0ngPassw0rd!")
    seed_role(db_conn, owner_id, "esg_team")
    token = await _login(async_client, "enum.esap.owner", "Str0ngPassw0rd!")

    resp = await async_client.post(
        f"/api/v1/audit-findings/{finding_id}/esap-action",
        headers=auth_headers(token),
        json={
            "finding": "Observed gap",
            "action": "Monitor and reassess",
            "owner_user_id": str(owner_id),
            "due_date": "2026-03-01",
            "severity": "observation",
        },
    )
    assert resp.status_code == 201
    assert resp.json()["severity"] == "observation"
