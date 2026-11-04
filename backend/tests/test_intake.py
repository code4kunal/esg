"""
Compliance / Audit intake (SPEC.md §5.3, §5.4) — AC-4, AC-5, plus the §8 null
expiry_date edge case and a generic not-found check (rule 5).
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from conftest import (
    auth_headers,
    seed_compliance_record,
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
async def test_ac4_nc_finding_without_remarks_returns_400_and_no_row_persisted(
    async_client, db_conn
):
    """AC-4: AuditFinding POST with result="nc" and remarks omitted -> 400
    (the DB CHECK constraint surfaced as a validation error, not a 500), and
    no audit_findings row gets created for the rejected request."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    user_id = seed_user(db_conn, "esg.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "esg.officer", "Str0ngPassw0rd!")

    audit_resp = await async_client.post(
        "/api/v1/audits",
        headers=auth_headers(token),
        json={
            "kind": "internal",
            "title": "Q1 Internal Audit",
            "entity_id": str(entity_id),
            "auditor_name": "Internal Auditor",
            "scheduled_on": "2026-01-15",
        },
    )
    assert audit_resp.status_code in (200, 201)
    audit_id = audit_resp.json()["id"]

    resp = await async_client.post(
        f"/api/v1/audits/{audit_id}/findings",
        headers=auth_headers(token),
        json={
            "clause": "4.1",
            "area": "Waste handling",
            "result": "nc",
            # remarks deliberately omitted
        },
    )
    assert resp.status_code == 400

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) FROM audit_findings WHERE audit_id = %s", (str(audit_id),)
        )
        (count,) = cur.fetchone()
    assert count == 0


@pytest.mark.asyncio
async def test_ac5_overdue_record_included_in_overdue_filter_excluded_from_valid(
    async_client, db_conn
):
    """AC-5: compliance_records row with expiry_date 10 days in the past and
    compliance_types.lead_days=90 -> appears under ?state=overdue, absent under
    ?state=valid."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "fire-noc", lead_days=90)
    user_id = seed_user(db_conn, "compliance.owner", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "compliance.owner", "Str0ngPassw0rd!")

    overdue_expiry = date.today() - timedelta(days=10)
    record_id = seed_compliance_record(
        db_conn,
        type_id=type_id,
        entity_id=entity_id,
        owner_user_id=user_id,
        expiry_date=overdue_expiry,
        display_ref="r-overdue-fire-noc",
    )

    overdue_resp = await async_client.get(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "state": "overdue"},
    )
    assert overdue_resp.status_code == 200
    overdue_ids = {row["id"] for row in overdue_resp.json()}
    assert str(record_id) in overdue_ids

    valid_resp = await async_client.get(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "state": "valid"},
    )
    assert valid_resp.status_code == 200
    valid_ids = {row["id"] for row in valid_resp.json()}
    assert str(record_id) not in valid_ids


@pytest.mark.asyncio
async def test_edgecase_null_expiry_date_is_never_overdue_and_does_not_crash(
    async_client, db_conn
):
    """SPEC §8 edge case: expiry_date is nullable (perpetual instruments like
    Certificate of Incorporation). NULL expiry must be treated as never-overdue
    and must not 500 the aging query."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "coi", lead_days=90)
    user_id = seed_user(db_conn, "perpetual.owner", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "perpetual.owner", "Str0ngPassw0rd!")

    record_id = seed_compliance_record(
        db_conn,
        type_id=type_id,
        entity_id=entity_id,
        owner_user_id=user_id,
        expiry_date=None,
        display_ref="r-perpetual-coi",
    )

    overdue_resp = await async_client.get(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "state": "overdue"},
    )
    assert overdue_resp.status_code == 200
    overdue_ids = {row["id"] for row in overdue_resp.json()}
    assert str(record_id) not in overdue_ids


@pytest.mark.asyncio
async def test_not_found_unknown_compliance_record_id_returns_404(
    async_client, db_conn
):
    """General not-found coverage (rule 5)."""
    user_id = seed_user(db_conn, "esg.officer2", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    token = await _login(async_client, "esg.officer2", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/compliance/records/00000000-0000-0000-0000-000000000000",
        headers=auth_headers(token),
    )
    assert resp.status_code == 404
