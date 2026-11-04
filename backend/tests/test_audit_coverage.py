"""SPEC.md §6 "Audit logging coverage" — every mutating endpoint across every
domain router writes exactly one audit_trail row in the same transaction as
the write it documents. Added after Phase 3 verification found only RBAC and
the indicator-value workflow had this wired; compliance record *creation*
(only its PATCH was covered), audits/findings/ESAP, ESMS continuous capture,
monitoring readings, masters compliance-types/monitoring-params, vendors, and
policies/training did not.

This file covers one representative create/update per router — the policy
question, not an exhaustive field-by-field audit. Each test asserts the
specific (record_type, action) pair SPEC.md §6 requires, not just "some row
exists" — a wrong record_type/action would make the audit trail useless for
"show me everything this user touched" even with a row present.
"""

from __future__ import annotations

import asyncio
import uuid

import pytest
from conftest import (
    auth_headers,
    seed_audit,
    seed_compliance_type,
    seed_monitoring_param,
    seed_org_depot,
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


def _trail_row_for(db_conn, record_type: str, record_id) -> dict | None:
    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT record_type, record_id, action FROM audit_trail "
            "WHERE record_type = %s AND record_id = %s "
            "ORDER BY occurred_at DESC LIMIT 1",
            (record_type, str(record_id)),
        )
        row = cur.fetchone()
        if row is None:
            return None
        return {"record_type": row[0], "record_id": row[1], "action": row[2]}


async def _admin(async_client, db_conn, username: str) -> tuple[str, uuid.UUID]:
    user_id = seed_user(db_conn, username, password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "admin")
    token = await _login(async_client, username, "Str0ngPassw0rd!")
    return token, user_id


@pytest.mark.asyncio
async def test_audit_create_writes_audit_trail(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    token, _ = await _admin(async_client, db_conn, "audit.creator")

    resp = await async_client.post(
        "/api/v1/audits",
        headers=auth_headers(token),
        json={
            "kind": "internal",
            "title": "Q1 EHS audit",
            "entity_id": str(entity_id),
            "auditor_name": "Test Auditor",
            "scheduled_on": "2026-01-15",
        },
    )
    assert resp.status_code == 201
    audit_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "audits", audit_id)
    assert trail is not None, "expected an audit_trail row for audit creation"
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_audit_finding_create_writes_audit_trail(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    audit_id = seed_audit(db_conn, entity_id, kind="internal")
    token, _ = await _admin(async_client, db_conn, "finding.creator")

    resp = await async_client.post(
        f"/api/v1/audits/{audit_id}/findings",
        headers=auth_headers(token),
        json={"clause": "4.1", "area": "Waste storage", "result": "compliant"},
    )
    assert resp.status_code == 201
    finding_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "audit_findings", finding_id)
    assert trail is not None, "expected an audit_trail row for finding creation"
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_esap_action_create_writes_audit_trail(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    audit_id = seed_audit(db_conn, entity_id, kind="internal")
    token, owner_id = await _admin(async_client, db_conn, "esap.creator")

    finding_resp = await async_client.post(
        f"/api/v1/audits/{audit_id}/findings",
        headers=auth_headers(token),
        json={
            "clause": "4.2",
            "area": "Hazardous waste",
            "result": "nc",
            "remarks": "spill containment cracked",
        },
    )
    finding_id = finding_resp.json()["id"]

    resp = await async_client.post(
        f"/api/v1/audit-findings/{finding_id}/esap-action",
        headers=auth_headers(token),
        json={
            "finding": "spill containment cracked",
            "action": "replace containment pallet",
            "owner_user_id": str(owner_id),
            "due_date": "2026-02-01",
        },
    )
    assert resp.status_code == 201
    action_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "esap_actions", action_id)
    assert trail is not None, "expected an audit_trail row for ESAP action creation"
    assert trail["action"] == "create"

    with db_conn.cursor() as cur:
        cur.execute("SELECT source_kind FROM esap_actions WHERE id = %s", (action_id,))
        (source_kind,) = cur.fetchone()
    assert source_kind == "internal_audit", (
        "the parent audit's kind='internal' must derive source_kind='internal_audit'"
    )


@pytest.mark.asyncio
async def test_esap_action_from_external_audit_finding_gets_external_source_kind(
    async_client, db_conn
):
    """Phase 4 MED finding: source_kind was hardcoded 'internal_audit' for
    EVERY ESAP action regardless of the parent audit's actual kind — an
    external-audit NC's corrective action was mislabeled, and
    idx_esap_actions_source (source_kind, source_id) made "external audit NC
    actions" queries silently return nothing. This proves the external case
    specifically, not just that internal (the previous test's only case)
    still works."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    audit_id = seed_audit(db_conn, entity_id, kind="external")
    token, owner_id = await _admin(async_client, db_conn, "esap.external.creator")

    finding_resp = await async_client.post(
        f"/api/v1/audits/{audit_id}/findings",
        headers=auth_headers(token),
        json={
            "clause": "ISO 14001 §8.1",
            "area": "Waste storage",
            "result": "nc",
            "remarks": "labelling missing",
        },
    )
    finding_id = finding_resp.json()["id"]

    resp = await async_client.post(
        f"/api/v1/audit-findings/{finding_id}/esap-action",
        headers=auth_headers(token),
        json={
            "finding": "labelling missing",
            "action": "add signage",
            "owner_user_id": str(owner_id),
            "due_date": "2026-02-01",
        },
    )
    assert resp.status_code == 201
    assert resp.json()["source_kind"] == "external_audit"


@pytest.mark.asyncio
async def test_concurrent_esap_action_creates_get_distinct_nc_refs_no_500(
    async_client, db_conn
):
    """Round-2 adversarial review MED finding (R5 test-bite gap): the
    nc_ref UNIQUE constraint + retry-on-23505 (SCHEMA.sql + create_esap_action)
    had no test proving it survives an actual race, only that a single
    sequential call works. Fires several real concurrent requests at once —
    each does its own count(*)+1 SELECT before any has committed, so without
    the retry loop this reliably produces either a raw 500 (unhandled
    IntegrityError) or duplicate nc_ref values."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    audit_id = seed_audit(db_conn, entity_id, kind="internal")
    token, owner_id = await _admin(async_client, db_conn, "esap.concurrent.creator")

    finding_ids = []
    for i in range(5):
        finding_resp = await async_client.post(
            f"/api/v1/audits/{audit_id}/findings",
            headers=auth_headers(token),
            json={
                "clause": f"4.{i}",
                "area": "Hazardous waste",
                "result": "nc",
                "remarks": f"issue {i}",
            },
        )
        finding_ids.append(finding_resp.json()["id"])

    async def _create(finding_id):
        return await async_client.post(
            f"/api/v1/audit-findings/{finding_id}/esap-action",
            headers=auth_headers(token),
            json={
                "finding": "concurrent issue",
                "action": "remediate",
                "owner_user_id": str(owner_id),
                "due_date": "2026-02-01",
            },
        )

    responses = await asyncio.gather(*(_create(fid) for fid in finding_ids))

    assert all(r.status_code == 201 for r in responses), [
        (r.status_code, r.text) for r in responses
    ]
    nc_refs = [r.json()["nc_ref"] for r in responses]
    assert len(set(nc_refs)) == len(nc_refs), (
        f"duplicate nc_ref under concurrency: {nc_refs}"
    )


@pytest.mark.asyncio
async def test_compliance_record_create_writes_audit_trail(async_client, db_conn):
    """The gap this policy specifically closes: only the PATCH on
    compliance_records was audited before; creation was not."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "fire-noc", category="site")
    token, owner_id = await _admin(async_client, db_conn, "record.creator")

    resp = await async_client.post(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        json={
            "type_id": str(type_id),
            "entity_id": str(entity_id),
            "authority": "Test Authority",
            "ref_no": "FN-2026-001",
            "issue_date": "2026-01-01",
            "owner_user_id": str(owner_id),
        },
    )
    assert resp.status_code == 201
    record_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "compliance_records", record_id)
    assert trail is not None, (
        "expected an audit_trail row for compliance record creation"
    )
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_monitoring_reading_upsert_writes_audit_trail(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar")
    seed_monitoring_param(db_conn, "pm10", limit_value=100)
    token, _ = await _admin(async_client, db_conn, "reading.creator")

    resp = await async_client.post(
        "/api/v1/monitoring/readings",
        headers=auth_headers(token),
        json={
            "param_key": "pm10",
            "entity_id": str(entity_id),
            "depot_id": str(depot_id),
            "period": "2026-01",
            "value": 42,
        },
    )
    assert resp.status_code == 201
    reading_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "monitoring_readings", reading_id)
    assert trail is not None, "expected an audit_trail row for a monitoring reading"
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_esms_observation_create_writes_audit_trail(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar")
    token, _ = await _admin(async_client, db_conn, "observation.creator")

    resp = await async_client.post(
        "/api/v1/esms/observations",
        headers=auth_headers(token),
        json={
            "entity_id": str(entity_id),
            "depot_id": str(depot_id),
            "monitoring_date": "2026-01-10",
            "period": "2026-01",
            "monitoring_area": "hazardous_waste",
            "observation": "routine check, no issues",
            "compliance": "compliant",
            "severity": "low",
        },
    )
    assert resp.status_code == 201
    obs_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "site_observations", obs_id)
    assert trail is not None, "expected an audit_trail row for a site observation"
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_masters_compliance_type_update_writes_audit_trail(async_client, db_conn):
    type_id = seed_compliance_type(db_conn, "fire-noc", lead_days=60, category="site")
    token, _ = await _admin(async_client, db_conn, "masters.ct.updater")

    resp = await async_client.patch(
        f"/api/v1/masters/compliance-types/{type_id}",
        headers=auth_headers(token),
        json={"lead_days": 90},
    )
    assert resp.status_code == 200

    trail = _trail_row_for(db_conn, "compliance_types", type_id)
    assert trail is not None, "expected an audit_trail row for a compliance-type edit"
    assert trail["action"] == "update"


@pytest.mark.asyncio
async def test_masters_ghg_factor_update_also_writes_audit_trail(async_client, db_conn):
    """AC-11 already requires a ghg_emission_factor_history row on every
    factor change — SPEC.md §6 says that's in ADDITION to, not instead of,
    an audit_trail row, so "show me everything this admin touched" works
    from one place across every domain, including GHG masters."""
    from conftest import seed_ghg_factor

    factor_id = seed_ghg_factor(db_conn, "grid", scope=2, factor=0.716)
    token, _ = await _admin(async_client, db_conn, "masters.ghg.updater")

    resp = await async_client.patch(
        f"/api/v1/masters/ghg-factors/{factor_id}",
        headers=auth_headers(token),
        json={"factor": 0.72, "note": "updated per CEA Baseline v20"},
    )
    assert resp.status_code == 200

    trail = _trail_row_for(db_conn, "ghg_emission_factors", factor_id)
    assert trail is not None, (
        "expected an audit_trail row for a GHG factor edit, in addition to the history table"
    )
    assert trail["action"] == "update"


@pytest.mark.asyncio
async def test_vendor_create_writes_audit_trail(async_client, db_conn):
    token, _ = await _admin(async_client, db_conn, "vendor.creator")

    resp = await async_client.post(
        "/api/v1/vendors",
        headers=auth_headers(token),
        json={"name": "EcoVolt Recyclers", "category": "battery-recycler"},
    )
    assert resp.status_code == 201
    vendor_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "vendors", vendor_id)
    assert trail is not None, "expected an audit_trail row for vendor creation"
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_vendor_document_status_update_writes_audit_trail(async_client, db_conn):
    token, _ = await _admin(async_client, db_conn, "vendor.doc.updater")

    vendor_resp = await async_client.post(
        "/api/v1/vendors",
        headers=auth_headers(token),
        json={"name": "Shree Infra Works", "category": "civil-contractor"},
    )
    vendor_id = vendor_resp.json()["id"]

    doc_resp = await async_client.post(
        f"/api/v1/vendors/{vendor_id}/documents",
        headers=auth_headers(token),
        json={"name": "GST registration", "section": "Registration"},
    )
    document_id = doc_resp.json()["id"]

    resp = await async_client.patch(
        f"/api/v1/vendor-documents/{document_id}",
        headers=auth_headers(token),
        json={"status": "verified"},
    )
    assert resp.status_code == 200

    trail = _trail_row_for(db_conn, "vendor_documents", document_id)
    assert trail is not None, (
        "expected an audit_trail row for a vendor document status change"
    )
    assert trail["action"] == "update"


@pytest.mark.asyncio
async def test_policy_create_writes_audit_trail(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    token, _ = await _admin(async_client, db_conn, "policy.creator")

    resp = await async_client.post(
        "/api/v1/policies",
        headers=auth_headers(token),
        json={
            "name": "ESG Policy",
            "entity_id": str(entity_id),
            "current_version": "v1.0",
            "review_due": "2027-01-01",
        },
    )
    assert resp.status_code == 201
    policy_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "policies", policy_id)
    assert trail is not None, "expected an audit_trail row for policy creation"
    assert trail["action"] == "create"


@pytest.mark.asyncio
async def test_indicator_value_create_writes_audit_trail(async_client, db_conn):
    """The gap this policy closes on indicators specifically: only the
    status-transition PATCHes (submit/review/approve/return) were audited;
    the initial draft-creating POST was not."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar")
    token, _ = await _admin(async_client, db_conn, "indicator.creator")

    resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(entity_id),
            "site_id": str(depot_id),
            "period": "2026-01",
            "values": {},
        },
    )
    assert resp.status_code == 201
    iv_id = resp.json()["id"]

    trail = _trail_row_for(db_conn, "indicator_values", iv_id)
    assert trail is not None, (
        "expected an audit_trail row for indicator_values creation"
    )
    assert trail["action"] == "create"
