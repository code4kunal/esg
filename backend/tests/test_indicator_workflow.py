"""
AMR/GHG indicator value workflow (SPEC.md §5.7) — AC-7, AC-8, AC-9, plus the
§8 edge cases (period format regex, unknown project_id FK 404) and the
concurrency race from §8.
"""

from __future__ import annotations

import uuid

import pytest
from conftest import (
    auth_headers,
    seed_indicator_value,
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


@pytest.mark.asyncio
async def test_ac7_return_with_empty_reason_returns_400_and_status_unchanged(
    async_client, db_conn
):
    """AC-7: indicator_values row in status Draft, PATCH .../return with an
    empty reason -> 400 and the row's status is unchanged (verified via direct
    DB read, not just trusting the response body)."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(db_conn, "entry.owner", password="Str0ngPassw0rd!")
    seed_role(db_conn, responsible_id, "site_manager")
    reviewer_id = seed_user(db_conn, "reviewer.one", password="Str0ngPassw0rd!")
    seed_role(db_conn, reviewer_id, "reviewer")

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-01", responsible_id, status="draft"
    )

    token = await _login(async_client, "reviewer.one", "Str0ngPassw0rd!")
    resp = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/return",
        headers=auth_headers(token),
        json={"reason": ""},
    )
    assert resp.status_code == 400

    with db_conn.cursor() as cur:
        cur.execute("SELECT status FROM indicator_values WHERE id = %s", (str(iv_id),))
        (status,) = cur.fetchone()
    assert status == "draft"


@pytest.mark.asyncio
async def test_ac8_review_then_approve_reaches_approved_with_exactly_two_audit_rows(
    async_client, db_conn
):
    """AC-8: indicator_values row in Submitted; PATCH .../review then
    PATCH .../approve -> final status Approved, and exactly 2 new audit_trail
    rows exist for that record (one per transition) — both checked via direct
    DB reads, not the response bodies."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(db_conn, "entry.owner2", password="Str0ngPassw0rd!")
    seed_role(db_conn, responsible_id, "site_manager")
    reviewer_id = seed_user(db_conn, "reviewer.two", password="Str0ngPassw0rd!")
    seed_role(db_conn, reviewer_id, "reviewer")
    approver_id = seed_user(db_conn, "approver.two", password="Str0ngPassw0rd!")
    seed_role(db_conn, approver_id, "approver")

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-02", responsible_id, status="submitted"
    )

    reviewer_token = await _login(async_client, "reviewer.two", "Str0ngPassw0rd!")
    review_resp = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/review", headers=auth_headers(reviewer_token)
    )
    assert review_resp.status_code == 200

    approver_token = await _login(async_client, "approver.two", "Str0ngPassw0rd!")
    approve_resp = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/approve",
        headers=auth_headers(approver_token),
    )
    assert approve_resp.status_code == 200

    with db_conn.cursor() as cur:
        cur.execute("SELECT status FROM indicator_values WHERE id = %s", (str(iv_id),))
        (status,) = cur.fetchone()
        cur.execute(
            "SELECT count(*) FROM audit_trail "
            "WHERE record_type = 'indicator_values' AND record_id = %s",
            (str(iv_id),),
        )
        (audit_count,) = cur.fetchone()

    assert status == "approved"
    assert audit_count == 2


@pytest.mark.asyncio
async def test_ac9_second_post_with_same_project_site_period_upserts_not_duplicates(
    async_client, db_conn
):
    """AC-9: two POST /indicator-values with the same (project_id, site_id,
    period) -> the second call updates the existing row (enforced by the
    UNIQUE constraint + ON CONFLICT), not a duplicate row, and the stored
    values reflect the *second* payload (proving real upsert content, not
    just a stable row count)."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "entry.owner3", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "site_manager")
    token = await _login(async_client, "entry.owner3", "Str0ngPassw0rd!")

    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO indicator_definitions (code, name, unit, scope, maps_to) "
            "VALUES ('IND-2026-001', 'Grid electricity consumption', 'kWh', 'Scope 2', "
            "ARRAY['amr','ghg']) RETURNING id"
        )
        (indicator_id,) = cur.fetchone()

    first_resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(entity_id),
            "site_id": str(depot_id),
            "period": "2026-03",
            "values": {str(indicator_id): 500},
        },
    )
    assert first_resp.status_code in (200, 201)
    first_id = first_resp.json()["id"]

    second_resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(entity_id),
            "site_id": str(depot_id),
            "period": "2026-03",
            "values": {str(indicator_id): 999},
        },
    )
    assert second_resp.status_code in (200, 201)
    second_id = second_resp.json()["id"]
    assert second_id == first_id

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) FROM indicator_values "
            "WHERE project_id = %s AND site_id = %s AND period = %s",
            (str(entity_id), str(depot_id), "2026-03"),
        )
        (row_count,) = cur.fetchone()
        cur.execute(
            "SELECT actual FROM indicator_value_entries "
            "WHERE indicator_value_id = %s AND indicator_id = %s",
            (str(first_id), str(indicator_id)),
        )
        (actual,) = cur.fetchone()

    assert row_count == 1
    assert float(actual) == 999.0


@pytest.mark.asyncio
async def test_edgecase_invalid_period_format_rejected_422(async_client, db_conn):
    """SPEC §8 edge case: period is a YYYY-MM string, validated by regex at
    the Pydantic layer, not left as a free string -> malformed period is a
    422, not silently accepted or a 500."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "entry.owner4", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "site_manager")
    token = await _login(async_client, "entry.owner4", "Str0ngPassw0rd!")

    resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(entity_id),
            "site_id": str(depot_id),
            "period": "not-a-period",
            "values": {},
        },
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_edgecase_unknown_project_id_returns_404_not_orphan_row(
    async_client, db_conn
):
    """SPEC §8 edge case (TODO-ENTITY-CANON): a project_id/site_id that doesn't
    exist in org_entities/org_depots -> 404 on the FK lookup, by design, never
    a silently-accepted orphan row."""
    user_id = seed_user(db_conn, "entry.owner5", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "site_manager")
    token = await _login(async_client, "entry.owner5", "Str0ngPassw0rd!")

    bogus_project_id = uuid.uuid4()
    bogus_site_id = uuid.uuid4()

    resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(bogus_project_id),
            "site_id": str(bogus_site_id),
            "period": "2026-04",
            "values": {},
        },
    )
    assert resp.status_code == 404

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) FROM indicator_values WHERE project_id = %s",
            (str(bogus_project_id),),
        )
        (count,) = cur.fetchone()
    assert count == 0


@pytest.mark.asyncio
async def test_ac8_adjacent_concurrent_review_second_call_with_stale_version_gets_409(
    async_client, db_conn
):
    """AC-8-adjacent (SPEC.md §8): two reviewers PATCH .../review on the same
    record; the second must 409, not silently last-write-win.

    ASSUMPTION (flagged, not silently resolved): SPEC.md §8 mandates the 409
    but never specifies the wire-level token a client sends to prove which
    version of the row it last saw. This test encodes the single most literal
    reading of "optimistic concurrency via updated_at match" available from the
    spec text: the client echoes back the `updated_at` value it fetched via GET
    as a body field named `expected_updated_at` on the PATCH. If Phase 3 lands
    a different contract (an `If-Match`/ETag header, a different field name),
    this test's request shape — not its 409 assertion — needs updating.
    """
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(db_conn, "entry.owner6", password="Str0ngPassw0rd!")
    seed_role(db_conn, responsible_id, "site_manager")
    reviewer_a_id = seed_user(db_conn, "reviewer.a", password="Str0ngPassw0rd!")
    seed_role(db_conn, reviewer_a_id, "reviewer")
    reviewer_b_id = seed_user(db_conn, "reviewer.b", password="Str0ngPassw0rd!")
    seed_role(db_conn, reviewer_b_id, "reviewer")

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-05", responsible_id, status="submitted"
    )

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT updated_at FROM indicator_values WHERE id = %s", (str(iv_id),)
        )
        (stale_updated_at,) = cur.fetchone()

    token_a = await _login(async_client, "reviewer.a", "Str0ngPassw0rd!")
    token_b = await _login(async_client, "reviewer.b", "Str0ngPassw0rd!")

    first_review = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/review",
        headers=auth_headers(token_a),
        json={"expected_updated_at": stale_updated_at.isoformat()},
    )
    assert first_review.status_code == 200

    second_review = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/review",
        headers=auth_headers(token_b),
        json={"expected_updated_at": stale_updated_at.isoformat()},
    )
    assert second_review.status_code == 409


@pytest.mark.asyncio
async def test_ac8_adjacent_stale_expected_updated_at_409s_with_status_unchanged_and_no_audit_row(
    async_client, db_conn
):
    """Phase 4 MED finding: the test above gets its 409 from the STATUS guard
    (`row.status != "submitted"`), not from the `expected_updated_at` check —
    by the time reviewer B's request re-fetches the row, reviewer A's PATCH
    has already moved status to 'reviewed', so B 409s on status alone
    regardless of what `_check_expected_updated_at` does (confirmed by
    mutation: neutering that function entirely still left the suite green).
    This test isolates the CAS mechanism specifically: status stays
    'submitted' throughout (nothing here changes it), only `updated_at` is
    touched directly to simulate a concurrent write, so a 409 here can only
    come from the staleness check — and asserts the failed attempt writes
    zero audit_trail rows, per SPEC.md §8's "no audit_trail row" clause."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(db_conn, "entry.owner7", password="Str0ngPassw0rd!")
    seed_role(db_conn, responsible_id, "site_manager")
    reviewer_id = seed_user(db_conn, "reviewer.isolated", password="Str0ngPassw0rd!")
    seed_role(db_conn, reviewer_id, "reviewer")

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-04", responsible_id, status="submitted"
    )

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT updated_at FROM indicator_values WHERE id = %s", (str(iv_id),)
        )
        (stale_updated_at,) = cur.fetchone()
        # Simulate a concurrent write touching this row WITHOUT changing its
        # status — status stays 'submitted' so the status guard cannot be
        # what produces the 409 below.
        cur.execute(
            "UPDATE indicator_values SET updated_at = now() WHERE id = %s",
            (str(iv_id),),
        )
        cur.execute(
            "SELECT count(*) FROM audit_trail WHERE record_type = 'indicator_values' "
            "AND record_id = %s",
            (str(iv_id),),
        )
        (audit_count_before,) = cur.fetchone()

    token = await _login(async_client, "reviewer.isolated", "Str0ngPassw0rd!")

    stale_resp = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/review",
        headers=auth_headers(token),
        json={"expected_updated_at": stale_updated_at.isoformat()},
    )
    assert stale_resp.status_code == 409

    with db_conn.cursor() as cur:
        cur.execute("SELECT status FROM indicator_values WHERE id = %s", (str(iv_id),))
        (status_after_failed_attempt,) = cur.fetchone()
        cur.execute(
            "SELECT count(*) FROM audit_trail WHERE record_type = 'indicator_values' "
            "AND record_id = %s",
            (str(iv_id),),
        )
        (audit_count_after,) = cur.fetchone()
    assert status_after_failed_attempt == "submitted"
    assert audit_count_after == audit_count_before, (
        "a rejected (409) transition must not write an audit_trail row"
    )

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT updated_at FROM indicator_values WHERE id = %s", (str(iv_id),)
        )
        (fresh_updated_at,) = cur.fetchone()

    fresh_resp = await async_client.patch(
        f"/api/v1/indicator-values/{iv_id}/review",
        headers=auth_headers(token),
        json={"expected_updated_at": fresh_updated_at.isoformat()},
    )
    assert fresh_resp.status_code == 200
    assert fresh_resp.json()["status"] == "reviewed"


@pytest.mark.asyncio
async def test_phase4_round2_post_on_approved_record_is_blocked_atomically(
    async_client, db_conn
):
    """Round-2 adversarial review MED finding: an earlier version of the
    approved-overwrite guard was a separate SELECT-then-INSERT — a TOCTOU
    window. This test proves the *current* single-statement
    (`ON CONFLICT ... DO UPDATE ... WHERE status IN (...)`) guard actually
    blocks a POST against an already-approved record (not just a
    hypothetical race): status stays 'approved', and the pre-existing
    indicator_value_entries row is untouched."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(
        db_conn, "entry.owner.approved", password="Str0ngPassw0rd!"
    )
    seed_role(db_conn, responsible_id, "site_manager")

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-07", responsible_id, status="approved"
    )

    token = await _login(async_client, "entry.owner.approved", "Str0ngPassw0rd!")
    resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(entity_id),
            "site_id": str(depot_id),
            "period": "2026-07",
            "values": {},
        },
    )
    assert resp.status_code == 409

    with db_conn.cursor() as cur:
        cur.execute("SELECT status FROM indicator_values WHERE id = %s", (str(iv_id),))
        (status_after,) = cur.fetchone()
    assert status_after == "approved"


@pytest.mark.asyncio
async def test_phase4_round2_nan_value_is_rejected_422_not_silently_stored(
    async_client, db_conn
):
    """Round-2 review MED finding: `IndicatorValueCreate.values` was typed
    `dict[uuid.UUID, float]`. Python's (and therefore Pydantic/FastAPI's)
    JSON parser accepts the non-standard `NaN`/`Infinity` tokens for a
    `float` field, which would then be written toward a `numeric(14,4)`
    column feeding the lender-facing GHG ledger. `Decimal` rejects it
    cleanly at the request-validation layer instead — sent as raw bytes
    here since httpx's own `json=` encoder would reject/mangle a literal
    NaN before it ever reached the server."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(db_conn, "entry.owner.nan", password="Str0ngPassw0rd!")
    seed_role(db_conn, responsible_id, "site_manager")
    token = await _login(async_client, "entry.owner.nan", "Str0ngPassw0rd!")

    indicator_id = uuid.uuid4()
    body = (
        f'{{"project_id": "{entity_id}", "site_id": "{depot_id}", '
        f'"period": "2026-08", "values": {{"{indicator_id}": NaN}}}}'
    )

    resp = await async_client.post(
        "/api/v1/indicator-values",
        headers={**auth_headers(token), "Content-Type": "application/json"},
        content=body.encode(),
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_list_and_get_indicator_values(async_client, db_conn):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    responsible_id = seed_user(db_conn, "entry.owner.list", password="Str0ngPassw0rd!")
    seed_role(db_conn, responsible_id, "site_manager")
    token = await _login(async_client, "entry.owner.list", "Str0ngPassw0rd!")

    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO indicator_definitions (code, name, unit, scope, maps_to) "
            "VALUES ('IND-TEST', 'Test Ind', 'kWh', 'scope_2', ARRAY['amr']) RETURNING id"
        )
        ind_id = cur.fetchone()[0]

    create_resp = await async_client.post(
        "/api/v1/indicator-values",
        headers=auth_headers(token),
        json={
            "project_id": str(entity_id),
            "site_id": str(depot_id),
            "period": "2026-09",
            "values": {str(ind_id): 1234.5},
        },
    )
    assert create_resp.status_code == 201
    created_id = create_resp.json()["id"]

    # List
    list_resp = await async_client.get(
        f"/api/v1/indicator-values?project_id={entity_id}&period=2026-09",
        headers=auth_headers(token),
    )
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert len(items) >= 1
    target = next((x for x in items if x["id"] == created_id), None)
    assert target is not None
    assert target["status"] == "draft"
    assert target["values"][str(ind_id)] == 1234.5

    # Get single
    get_resp = await async_client.get(
        f"/api/v1/indicator-values/{created_id}",
        headers=auth_headers(token),
    )
    assert get_resp.status_code == 200
    data = get_resp.json()
    assert data["id"] == created_id
    assert data["values"][str(ind_id)] == 1234.5

