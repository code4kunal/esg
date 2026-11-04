"""Phase 4 HIGH finding: `user_roles.entity_scope` was persisted,
admin-settable, loaded onto every `Principal` — and never consulted by a
single query. An admin scoping a site_manager to one entity got zero
enforcement anywhere; that user could create/read/update records for any
entity. `app.core.security.check_entity_scope()` closes this; these tests
prove it actually blocks cross-entity access on representative write and
read paths (compliance records, audits) rather than just existing.

Round-2 adversarial review HIGH finding: the fix above only covered
compliance/audits/monitoring/indicators/esms — the read-only Layer 3
aggregation endpoints (`/aggregation/nc-register`, `/aggregation/ghg`,
`/aggregation/escalations`) and `policies.py` had zero scope enforcement.
The tests below close that gap."""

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
async def test_scoped_user_cannot_create_compliance_record_for_a_different_entity(
    async_client, db_conn
):
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    type_id = seed_compliance_type(db_conn, "fire-noc", category="site")

    scoped_user_id = seed_user(db_conn, "scoped.mbmt", password="Str0ngPassw0rd!")
    seed_role(db_conn, scoped_user_id, "site_manager", entity_scope=mbmt_id)

    token = await _login(async_client, "scoped.mbmt", "Str0ngPassw0rd!")

    # In-scope entity: allowed.
    in_scope_resp = await async_client.post(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        json={
            "type_id": str(type_id),
            "entity_id": str(mbmt_id),
            "authority": "Test Authority",
            "ref_no": "FN-SCOPE-001",
            "issue_date": "2026-01-01",
            "owner_user_id": str(scoped_user_id),
        },
    )
    assert in_scope_resp.status_code == 201

    # Out-of-scope entity: blocked.
    out_of_scope_resp = await async_client.post(
        "/api/v1/compliance/records",
        headers=auth_headers(token),
        json={
            "type_id": str(type_id),
            "entity_id": str(silvassa_id),
            "authority": "Test Authority",
            "ref_no": "FN-SCOPE-002",
            "issue_date": "2026-01-01",
            "owner_user_id": str(scoped_user_id),
        },
    )
    assert out_of_scope_resp.status_code == 403


@pytest.mark.asyncio
async def test_scoped_user_list_compliance_records_is_narrowed_to_own_entity(
    async_client, db_conn
):
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    type_id = seed_compliance_type(db_conn, "fire-noc", category="site")

    unscoped_admin_id = seed_user(db_conn, "unscoped.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, unscoped_admin_id, "admin")
    scoped_user_id = seed_user(db_conn, "scoped.mbmt2", password="Str0ngPassw0rd!")
    seed_role(db_conn, scoped_user_id, "site_manager", entity_scope=mbmt_id)

    admin_token = await _login(async_client, "unscoped.admin", "Str0ngPassw0rd!")
    # Seed one record in each entity, as the unscoped admin.
    await async_client.post(
        "/api/v1/compliance/records",
        headers=auth_headers(admin_token),
        json={
            "type_id": str(type_id),
            "entity_id": str(mbmt_id),
            "authority": "A",
            "ref_no": "FN-A",
            "issue_date": "2026-01-01",
            "owner_user_id": str(unscoped_admin_id),
        },
    )
    await async_client.post(
        "/api/v1/compliance/records",
        headers=auth_headers(admin_token),
        json={
            "type_id": str(type_id),
            "entity_id": str(silvassa_id),
            "authority": "B",
            "ref_no": "FN-B",
            "issue_date": "2026-01-01",
            "owner_user_id": str(unscoped_admin_id),
        },
    )

    scoped_token = await _login(async_client, "scoped.mbmt2", "Str0ngPassw0rd!")
    list_resp = await async_client.get(
        "/api/v1/compliance/records", headers=auth_headers(scoped_token)
    )
    assert list_resp.status_code == 200
    rows = list_resp.json()
    assert all(r["entity_id"] == str(mbmt_id) for r in rows)
    assert any(r["ref_no"] == "FN-A" for r in rows)
    assert not any(r["ref_no"] == "FN-B" for r in rows)

    # Explicitly asking for the other entity is a 403, not an empty list —
    # an empty list would be indistinguishable from "this entity has no
    # records", a 403 is unambiguous "you may not look here".
    explicit_resp = await async_client.get(
        "/api/v1/compliance/records",
        headers=auth_headers(scoped_token),
        params={"entity_id": str(silvassa_id)},
    )
    assert explicit_resp.status_code == 403


@pytest.mark.asyncio
async def test_scoped_user_cannot_create_audit_for_a_different_entity(
    async_client, db_conn
):
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")

    scoped_user_id = seed_user(db_conn, "scoped.audit.mbmt", password="Str0ngPassw0rd!")
    seed_role(db_conn, scoped_user_id, "esg_team", entity_scope=mbmt_id)

    token = await _login(async_client, "scoped.audit.mbmt", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/audits",
        headers=auth_headers(token),
        json={
            "kind": "internal",
            "title": "Should be blocked",
            "entity_id": str(silvassa_id),
            "auditor_name": "Test Auditor",
            "scheduled_on": "2026-01-15",
        },
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_unscoped_admin_is_unaffected_by_entity_scope_checks(
    async_client, db_conn
):
    """entity_scope IS NULL (the default, e.g. esg_team/admin per SPEC.md's
    role table) means unscoped — must not regress to blocking everyone."""
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    type_id = seed_compliance_type(db_conn, "fire-noc", category="site")

    admin_id = seed_user(db_conn, "truly.unscoped.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, admin_id, "admin")  # entity_scope left NULL
    token = await _login(async_client, "truly.unscoped.admin", "Str0ngPassw0rd!")

    for entity_id, ref in ((mbmt_id, "FN-UNSCOPED-1"), (silvassa_id, "FN-UNSCOPED-2")):
        resp = await async_client.post(
            "/api/v1/compliance/records",
            headers=auth_headers(token),
            json={
                "type_id": str(type_id),
                "entity_id": str(entity_id),
                "authority": "Test",
                "ref_no": ref,
                "issue_date": "2026-01-01",
                "owner_user_id": str(admin_id),
            },
        )
        assert resp.status_code == 201


@pytest.mark.asyncio
async def test_scoped_user_nc_register_is_narrowed_to_own_entity(async_client, db_conn):
    """Round-2 HIGH finding: /aggregation/nc-register had no entity_scope
    enforcement — a scoped caller with no entity_id filter got every
    entity's overdue compliance records."""
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    type_id = seed_compliance_type(db_conn, "fire-noc", category="site")

    unscoped_admin_id = seed_user(
        db_conn, "ncreg.unscoped.admin", password="Str0ngPassw0rd!"
    )
    seed_role(db_conn, unscoped_admin_id, "admin")

    overdue = date.today() - timedelta(days=5)
    mbmt_record_id = seed_compliance_record(
        db_conn, type_id, mbmt_id, unscoped_admin_id, expiry_date=overdue
    )
    silvassa_record_id = seed_compliance_record(
        db_conn, type_id, silvassa_id, unscoped_admin_id, expiry_date=overdue
    )

    scoped_user_id = seed_user(db_conn, "ncreg.scoped.mbmt", password="Str0ngPassw0rd!")
    seed_role(db_conn, scoped_user_id, "site_manager", entity_scope=mbmt_id)
    scoped_token = await _login(async_client, "ncreg.scoped.mbmt", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/aggregation/nc-register", headers=auth_headers(scoped_token)
    )
    assert resp.status_code == 200
    ids = {row["id"] for row in resp.json()}
    assert str(mbmt_record_id) in ids
    assert str(silvassa_record_id) not in ids

    # Explicit cross-entity filter -> 403, not an empty/narrowed list.
    explicit_resp = await async_client.get(
        "/api/v1/aggregation/nc-register",
        headers=auth_headers(scoped_token),
        params={"entity_id": str(silvassa_id)},
    )
    assert explicit_resp.status_code == 403


@pytest.mark.asyncio
async def test_scoped_user_ghg_explicit_cross_entity_query_is_403(
    async_client, db_conn
):
    """Round-2 HIGH finding: /aggregation/ghg had no entity_scope
    enforcement at all."""
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")

    scoped_user_id = seed_user(db_conn, "ghg.scoped.mbmt", password="Str0ngPassw0rd!")
    seed_role(db_conn, scoped_user_id, "site_manager", entity_scope=mbmt_id)
    token = await _login(async_client, "ghg.scoped.mbmt", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/aggregation/ghg",
        headers=auth_headers(token),
        params={"period": "2026-01", "entity_id": str(silvassa_id)},
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_scoped_user_escalations_is_narrowed_to_own_entity(async_client, db_conn):
    """Round-2 HIGH finding: /aggregation/escalations is polymorphic
    (source_type/source_id into compliance_records/indicator_values/
    policies, no entity_id column of its own) and had zero entity_scope
    enforcement — a scoped caller saw every entity's escalations."""
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")
    type_id = seed_compliance_type(db_conn, "fire-noc", category="site")

    unscoped_admin_id = seed_user(
        db_conn, "esc.unscoped.admin", password="Str0ngPassw0rd!"
    )
    seed_role(db_conn, unscoped_admin_id, "admin")

    mbmt_record_id = seed_compliance_record(
        db_conn, type_id, mbmt_id, unscoped_admin_id, expiry_date=date(2026, 1, 1)
    )
    silvassa_record_id = seed_compliance_record(
        db_conn, type_id, silvassa_id, unscoped_admin_id, expiry_date=date(2026, 1, 1)
    )

    with db_conn.cursor() as cur:
        for source_id in (mbmt_record_id, silvassa_record_id):
            cur.execute(
                "INSERT INTO escalations "
                "(source_type, source_id, level, severity, owner_user_id, "
                " escalated_to_role, days_overdue) "
                "VALUES ('compliance_records', %s, 2, 'escalated', %s, 'site_manager', 10)",
                (str(source_id), str(unscoped_admin_id)),
            )

    scoped_user_id = seed_user(db_conn, "esc.scoped.mbmt", password="Str0ngPassw0rd!")
    seed_role(db_conn, scoped_user_id, "site_manager", entity_scope=mbmt_id)
    scoped_token = await _login(async_client, "esc.scoped.mbmt", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/aggregation/escalations", headers=auth_headers(scoped_token)
    )
    assert resp.status_code == 200
    source_ids = {row["source_id"] for row in resp.json()}
    assert str(mbmt_record_id) in source_ids
    assert str(silvassa_record_id) not in source_ids


@pytest.mark.asyncio
async def test_scoped_user_cannot_create_policy_for_a_different_entity(
    async_client, db_conn
):
    """Round-2 HIGH finding: policies.py had zero entity_scope
    enforcement."""
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")

    scoped_user_id = seed_user(
        db_conn, "scoped.policy.mbmt", password="Str0ngPassw0rd!"
    )
    seed_role(db_conn, scoped_user_id, "esg_team", entity_scope=mbmt_id)
    token = await _login(async_client, "scoped.policy.mbmt", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/policies",
        headers=auth_headers(token),
        json={
            "name": "Should be blocked",
            "entity_id": str(silvassa_id),
            "current_version": "v1",
            "review_due": "2026-06-01",
        },
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_scoped_user_list_policies_is_narrowed_to_own_entity(
    async_client, db_conn
):
    mbmt_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    silvassa_id = seed_org_entity(db_conn, "silvassa", "Silvassa")

    unscoped_admin_id = seed_user(
        db_conn, "policy.unscoped.admin", password="Str0ngPassw0rd!"
    )
    seed_role(db_conn, unscoped_admin_id, "esg_team")
    admin_token = await _login(async_client, "policy.unscoped.admin", "Str0ngPassw0rd!")

    for entity_id, name in ((mbmt_id, "MBMT Policy"), (silvassa_id, "Silvassa Policy")):
        resp = await async_client.post(
            "/api/v1/policies",
            headers=auth_headers(admin_token),
            json={
                "name": name,
                "entity_id": str(entity_id),
                "current_version": "v1",
                "review_due": "2026-06-01",
            },
        )
        assert resp.status_code == 201

    scoped_user_id = seed_user(
        db_conn, "scoped.policy.list.mbmt", password="Str0ngPassw0rd!"
    )
    seed_role(db_conn, scoped_user_id, "esg_team", entity_scope=mbmt_id)
    scoped_token = await _login(
        async_client, "scoped.policy.list.mbmt", "Str0ngPassw0rd!"
    )

    resp = await async_client.get(
        "/api/v1/policies", headers=auth_headers(scoped_token)
    )
    assert resp.status_code == 200
    names = {row["name"] for row in resp.json()}
    assert "MBMT Policy" in names
    assert "Silvassa Policy" not in names
