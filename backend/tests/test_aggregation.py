"""
Aggregation / Layer 3 read endpoints (SPEC.md §5.10) — AC-6, AC-10, AC-11,
AC-12, plus the §8 null-expiry-in-nc-register edge case.
"""

from __future__ import annotations

import json
from datetime import date, timedelta

import pytest
from conftest import (
    auth_headers,
    seed_compliance_record,
    seed_compliance_type,
    seed_ghg_factor,
    seed_indicator_value,
    seed_indicator_value_entry,
    seed_monitoring_param,
    seed_monitoring_reading,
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


def _seed_indicator_with_factor_key(
    db_conn, code: str, scope: str, ghg_factor_key: str | None
):
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO indicator_definitions (code, name, unit, scope, maps_to, ghg_factor_key) "
            "VALUES (%s, %s, 'unit', %s, ARRAY['amr','ghg'], %s) RETURNING id",
            (code, code, scope, ghg_factor_key),
        )
        return cur.fetchone()[0]


@pytest.mark.asyncio
async def test_ac6_monitoring_breach_appears_in_nc_register(async_client, db_conn):
    """AC-6: monitoring_readings row value=118 with monitoring_params.limit=100
    -> appears in GET /aggregation/nc-register as a breach-sourced NC item."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "monitor.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")
    param_id = seed_monitoring_param(db_conn, "pm10", limit_value=100)
    reading_id = seed_monitoring_reading(
        db_conn, param_id, entity_id, depot_id, user_id, "2026-01", value=118
    )

    token = await _login(async_client, "monitor.officer", "Str0ngPassw0rd!")
    resp = await async_client.get(
        "/api/v1/aggregation/nc-register",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "depot_id": str(depot_id)},
    )
    assert resp.status_code == 200
    items = resp.json()

    body_text = json.dumps(items)
    assert str(reading_id) in body_text or "pm10" in body_text

    breach_items = [
        item
        for item in items
        if item.get("source_type") == "monitoring_readings"
        or item.get("param_key") == "pm10"
    ]
    assert breach_items, f"expected a breach-sourced NC item in {items!r}"
    matched = breach_items[0]
    assert float(matched.get("value", matched.get("reading_value", -1))) == 118
    assert float(matched.get("limit", matched.get("limit_value", -1))) == 100


@pytest.mark.asyncio
async def test_ac10_scope2_uses_live_grid_factor_not_hardcoded_082(
    async_client, db_conn
):
    """AC-10 (the bug this spec fixes): ghg_emission_factors.grid.factor = 0.716
    and an indicator_values row with a grid-electricity quantity of 1000 ->
    GET /aggregation/ghg's scope2 reflects 1000 x 0.716 = 716.0, never the
    historical hardcoded 0.82 (which would wrongly yield 820.0).

    Join key: `indicator_definitions.ghg_factor_key -> ghg_emission_factors.key`
    is the ONLY mechanism (SPEC.md §5.10) — no by-name/by-scope inference,
    see `test_ac10b_...` and `test_ac10c_...` below for why that fallback was
    removed (Phase 4 adversarial review): it returned wrong numbers (silently
    0, or an invented factor) in configurations the spec's own formula
    requires.
    """
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "ghg.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    seed_ghg_factor(
        db_conn, "grid", scope=2, factor=0.716, factor_source="CEA Baseline v19"
    )
    indicator_id = _seed_indicator_with_factor_key(
        db_conn, "IND-2026-001", "Scope 2", "grid"
    )

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-06", user_id, status="approved"
    )
    seed_indicator_value_entry(db_conn, iv_id, indicator_id, actual=1000)

    token = await _login(async_client, "ghg.officer", "Str0ngPassw0rd!")
    resp = await async_client.get(
        "/api/v1/aggregation/ghg",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "period": "2026-06"},
    )
    assert resp.status_code == 200
    body = resp.json()

    assert float(body["scope2"]) == pytest.approx(716.0, abs=0.01)
    assert float(body["scope2"]) != pytest.approx(820.0, abs=0.01)


@pytest.mark.asyncio
async def test_ac10b_scope2_correct_when_both_grid_and_solar_factors_active(
    async_client, db_conn
):
    """Phase 4 regression test: SPEC.md §5.10's own formula is
    scope2 = Σ(grid qty * factor) - Σ(solar qty * factor) — which REQUIRES
    both a grid and a solar scope-2 factor to be active simultaneously, the
    realistic production configuration. The by-scope fallback previously in
    ghg_calc.py broke exactly here: with two scope-2 factors active, "exactly
    one active factor shares that scope" is false, so a grid indicator with
    no explicit ghg_factor_key matched NOTHING and scope2 silently came back
    as 0 instead of the correct grid-minus-solar figure. This seeds both
    factors and asserts the correct non-zero result."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "ghg.dual.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    seed_ghg_factor(db_conn, "grid", scope=2, factor=0.716, factor_source="CEA v19")
    seed_ghg_factor(db_conn, "solar", scope=2, factor=0.716, factor_source="CEA v19")

    grid_indicator_id = _seed_indicator_with_factor_key(
        db_conn, "IND-DUAL-GRID", "Scope 2", "grid"
    )
    solar_indicator_id = _seed_indicator_with_factor_key(
        db_conn, "IND-DUAL-SOLAR", "Scope 2", "solar"
    )

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-08", user_id, status="approved"
    )
    seed_indicator_value_entry(db_conn, iv_id, grid_indicator_id, actual=1000)
    seed_indicator_value_entry(db_conn, iv_id, solar_indicator_id, actual=200)

    token = await _login(async_client, "ghg.dual.officer", "Str0ngPassw0rd!")
    resp = await async_client.get(
        "/api/v1/aggregation/ghg",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "period": "2026-08"},
    )
    assert resp.status_code == 200
    body = resp.json()

    # grid: 1000 * 0.716 = 716.0; solar: 200 * 0.716 = 143.2; scope2 = 716 - 143.2 = 572.8
    assert float(body["scope2"]) == pytest.approx(572.8, abs=0.01)
    assert float(body["scope2"]) != 0.0

    # Round-2 review R5 test-bite gap: no test asserted `net` in a scenario
    # with nonzero solar, so the double-subtraction bug ("the previous
    # version subtracted it a second time here" — ghg_calc.py's own
    # docstring) could regress silently. scope1=scope3=0 here (no scope-1/3
    # indicators seeded), so net must equal scope2 exactly — the old buggy
    # formula would compute 572.8 - 143.2 = 429.6 instead.
    assert float(body["net"]) == pytest.approx(572.8, abs=0.01)


@pytest.mark.asyncio
async def test_ac10c_indicator_with_no_ghg_factor_key_never_gets_an_invented_factor(
    async_client, db_conn
):
    """Phase 4 regression test, the inverse failure mode of the previous
    fallback: an indicator with `ghg_factor_key IS NULL` is defined by
    SCHEMA.sql as "no GHG formula" — e.g. a percentage metric like board
    diversity ratio. The by-scope fallback would multiply it by whatever
    scope-2 factor happened to be uniquely active, inventing an emissions
    number for a metric that was never supposed to produce one. With the
    fallback removed, it must contribute exactly nothing."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "ghg.nullkey.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    seed_ghg_factor(db_conn, "grid", scope=2, factor=0.716, factor_source="CEA v19")
    no_formula_indicator_id = _seed_indicator_with_factor_key(
        db_conn, "IND-NO-FORMULA", "Scope 2", None
    )

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-09", user_id, status="approved"
    )
    seed_indicator_value_entry(db_conn, iv_id, no_formula_indicator_id, actual=1000)

    token = await _login(async_client, "ghg.nullkey.officer", "Str0ngPassw0rd!")
    resp = await async_client.get(
        "/api/v1/aggregation/ghg",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "period": "2026-09"},
    )
    assert resp.status_code == 200
    body = resp.json()

    assert float(body["scope2"]) == 0.0
    assert float(body["net"]) == 0.0


@pytest.mark.asyncio
async def test_unapproved_indicator_value_never_enters_ghg_calc(async_client, db_conn):
    """Round-2 review R5 test-bite gap: ghg_calc.py's own docstring says
    "Only `approved` indicator_values feed this calculation" (a Phase 4
    MED fix — the join was previously missing this status filter), but
    every existing GHG test seeds its indicator_value as status='approved',
    so the filter's absence would pass the whole suite silently. This seeds
    a 'submitted' (not yet approved) value with a real quantity and proves
    it contributes zero."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    user_id = seed_user(db_conn, "ghg.unapproved.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    seed_ghg_factor(db_conn, "grid", scope=2, factor=0.716, factor_source="CEA v19")
    grid_indicator_id = _seed_indicator_with_factor_key(
        db_conn, "IND-UNAPPROVED-GRID", "Scope 2", "grid"
    )

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-10", user_id, status="submitted"
    )
    seed_indicator_value_entry(db_conn, iv_id, grid_indicator_id, actual=1000)

    token = await _login(async_client, "ghg.unapproved.officer", "Str0ngPassw0rd!")
    resp = await async_client.get(
        "/api/v1/aggregation/ghg",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "period": "2026-10"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert float(body["scope2"]) == 0.0
    assert float(body["net"]) == 0.0


@pytest.mark.asyncio
async def test_ac11_factor_update_reflected_immediately_and_noteless_patch_rejected(
    async_client, db_conn
):
    """AC-11: admin PATCHes ghg_emission_factors.grid.factor (with required
    note) -> next GET /aggregation/ghg for the same period reflects the new
    factor immediately (no cache, no stale read); a note-less PATCH is
    rejected 400 and does not mutate the factor or write a history row."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    depot_id = seed_org_depot(db_conn, entity_id, "bhayandar", "Bhayandar")
    admin_id = seed_user(db_conn, "masters.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, admin_id, "admin")

    factor_id = seed_ghg_factor(
        db_conn, "grid", scope=2, factor=0.716, factor_source="CEA Baseline v19"
    )
    indicator_id = _seed_indicator_with_factor_key(
        db_conn, "IND-2026-001", "Scope 2", "grid"
    )

    iv_id = seed_indicator_value(
        db_conn, entity_id, depot_id, "2026-07", admin_id, status="approved"
    )
    seed_indicator_value_entry(db_conn, iv_id, indicator_id, actual=1000)

    token = await _login(async_client, "masters.admin", "Str0ngPassw0rd!")

    noteless_resp = await async_client.patch(
        f"/api/v1/masters/ghg-factors/{factor_id}",
        headers=auth_headers(token),
        json={"factor": 0.75, "factor_source": "CEA Baseline v20"},
    )
    assert noteless_resp.status_code == 400

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT factor FROM ghg_emission_factors WHERE id = %s", (str(factor_id),)
        )
        (unchanged_factor,) = cur.fetchone()
        cur.execute(
            "SELECT count(*) FROM ghg_emission_factor_history WHERE factor_id = %s",
            (str(factor_id),),
        )
        (history_count_before,) = cur.fetchone()
    assert float(unchanged_factor) == pytest.approx(0.716)
    assert history_count_before == 0

    patch_resp = await async_client.patch(
        f"/api/v1/masters/ghg-factors/{factor_id}",
        headers=auth_headers(token),
        json={
            "factor": 0.75,
            "factor_source": "CEA Baseline v20",
            "note": "annual CEA update",
        },
    )
    assert patch_resp.status_code == 200

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) FROM ghg_emission_factor_history WHERE factor_id = %s",
            (str(factor_id),),
        )
        (history_count_after,) = cur.fetchone()
    assert history_count_after == 1

    ghg_resp = await async_client.get(
        "/api/v1/aggregation/ghg",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "period": "2026-07"},
    )
    assert ghg_resp.status_code == 200
    assert float(ghg_resp.json()["scope2"]) == pytest.approx(750.0, abs=0.01)


@pytest.mark.asyncio
async def test_ac12_withheld_external_record_absent_from_external_nc_register(
    async_client, db_conn
):
    """AC-12: compliance_records row withheld_external=true feeding an
    overdue NC -> present under ?audience=internal, absent *entirely* (not
    merely flagged) from the raw response body under ?audience=external."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "fire-noc", lead_days=90)
    user_id = seed_user(db_conn, "redaction.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    overdue_expiry = date.today() - timedelta(days=10)
    record_id = seed_compliance_record(
        db_conn,
        type_id=type_id,
        entity_id=entity_id,
        owner_user_id=user_id,
        expiry_date=overdue_expiry,
        display_ref="r-withheld-fire-noc",
        withheld_external=True,
    )

    token = await _login(async_client, "redaction.officer", "Str0ngPassw0rd!")

    internal_resp = await async_client.get(
        "/api/v1/aggregation/nc-register",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "audience": "internal"},
    )
    assert internal_resp.status_code == 200
    internal_body = json.dumps(internal_resp.json())
    assert str(record_id) in internal_body or "r-withheld-fire-noc" in internal_body

    external_resp = await async_client.get(
        "/api/v1/aggregation/nc-register",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "audience": "external"},
    )
    assert external_resp.status_code == 200
    external_body = json.dumps(external_resp.json())
    assert str(record_id) not in external_body
    assert "r-withheld-fire-noc" not in external_body


@pytest.mark.asyncio
async def test_ac12b_unrecognized_audience_value_defaults_to_redacted_not_leaked(
    async_client, db_conn
):
    """Phase 4 HIGH finding: `audience` was an unvalidated free string
    compared `== "external"` — any other spelling (typo, wrong case, garbage)
    fell through to the *internal* (unredacted) branch and leaked withheld
    rows. `audience` is now a `Literal["internal","external"]` so FastAPI
    422s anything else before the handler even runs — asserted here as the
    actual defense, not a default-redact fallback inside the handler."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "fire-noc", lead_days=90)
    user_id = seed_user(db_conn, "audience.garbage.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    overdue_expiry = date.today() - timedelta(days=10)
    seed_compliance_record(
        db_conn,
        type_id=type_id,
        entity_id=entity_id,
        owner_user_id=user_id,
        expiry_date=overdue_expiry,
        display_ref="r-withheld-garbage-audience-check",
        withheld_external=True,
    )

    token = await _login(async_client, "audience.garbage.officer", "Str0ngPassw0rd!")

    resp = await async_client.get(
        "/api/v1/aggregation/nc-register",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id), "audience": "External"},  # wrong case
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_edgecase_null_expiry_excluded_from_nc_register_without_crashing(
    async_client, db_conn
):
    """SPEC §8 edge case, applied to the aggregation endpoint specifically:
    a compliance_records row with NULL expiry_date must never appear as an
    "overdue" NC item, and the aggregation query must not 500 on the NULL."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    type_id = seed_compliance_type(db_conn, "coi", lead_days=90)
    user_id = seed_user(db_conn, "perpetual.nc.officer", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "esg_team")

    record_id = seed_compliance_record(
        db_conn,
        type_id=type_id,
        entity_id=entity_id,
        owner_user_id=user_id,
        expiry_date=None,
        display_ref="r-perpetual-nc-check",
    )

    token = await _login(async_client, "perpetual.nc.officer", "Str0ngPassw0rd!")
    resp = await async_client.get(
        "/api/v1/aggregation/nc-register",
        headers=auth_headers(token),
        params={"entity_id": str(entity_id)},
    )
    assert resp.status_code == 200
    body = json.dumps(resp.json())
    assert str(record_id) not in body


@pytest.mark.asyncio
async def test_escalations_endpoint_actually_filters_by_role_and_orders_by_level(
    async_client, db_conn
):
    """Phase 4 MED finding: the original smoke test asserted `== []` against
    an empty table on both the unfiltered and filtered calls, which cannot
    distinguish a working role filter from a broken one (mutating the filter
    column name still passed). This seeds two escalations rows with
    different `escalated_to_role` values and asserts the filter actually
    selects the right one, and that results come back worst-first."""
    owner_id = seed_user(db_conn, "escalations.owner", password="Str0ngPassw0rd!")
    seed_role(db_conn, owner_id, "esg_team")
    viewer_id = seed_user(db_conn, "escalations.viewer", password="Str0ngPassw0rd!")
    seed_role(db_conn, viewer_id, "esg_team")

    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO escalations (source_type, source_id, level, severity, "
            "owner_user_id, escalated_to_role, days_overdue) "
            "VALUES ('compliance_records', gen_random_uuid(), 2, 'escalated', %s, "
            "'approver', 5) RETURNING id",
            (str(owner_id),),
        )
        (approver_escalation_id,) = cur.fetchone()
        cur.execute(
            "INSERT INTO escalations (source_type, source_id, level, severity, "
            "owner_user_id, escalated_to_role, days_overdue) "
            "VALUES ('compliance_records', gen_random_uuid(), 4, 'critical', %s, "
            "'admin', 12) RETURNING id",
            (str(owner_id),),
        )
        (admin_escalation_id,) = cur.fetchone()

    token = await _login(async_client, "escalations.viewer", "Str0ngPassw0rd!")

    unfiltered = await async_client.get(
        "/api/v1/aggregation/escalations", headers=auth_headers(token)
    )
    assert unfiltered.status_code == 200
    unfiltered_ids = [row["id"] for row in unfiltered.json()]
    assert unfiltered_ids == [str(admin_escalation_id), str(approver_escalation_id)], (
        "expected worst-first (level DESC) ordering"
    )

    filtered = await async_client.get(
        "/api/v1/aggregation/escalations",
        headers=auth_headers(token),
        params={"role": "approver"},
    )
    assert filtered.status_code == 200
    filtered_rows = filtered.json()
    assert len(filtered_rows) == 1
    assert filtered_rows[0]["id"] == str(approver_escalation_id)
