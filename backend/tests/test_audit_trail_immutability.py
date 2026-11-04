"""
AC-13: audit_trail immutability.

NOTE ON RED/GREEN STATUS — read before assuming this file is "broken" for
passing today: unlike every other test in this suite, this one does not
import anything from `app.*` and is expected to be GREEN right now, not red.

Why: the behavior AC-13 describes ("Postgres raises when UPDATE/DELETE is
attempted directly against audit_trail") is enforced entirely by the
`trg_audit_trail_no_update` / `trg_audit_trail_no_delete` triggers already
defined in `.claude/work/SCHEMA.sql` — schema that is given, pre-verified
input to this ticket (SPEC.md §12 documents it was functionally exercised
against a live postgres:16-alpine container this same session), not
something Phase 3's `app/` code implements. There is no app-layer feature
to be "not built yet" here. This test is a DB-schema regression/invariant
check, not a TDD-red test for application logic — it will stay green before,
during, and after Phase 3, by design. Deliberately not weakened or dropped
to force a false-red status; see the task's own instructions, which named
this exact scenario as expected to already work.
"""

from __future__ import annotations

import psycopg
import pytest
from conftest import seed_audit_trail_row, seed_org_entity, seed_user


def test_ac13_direct_update_against_audit_trail_is_rejected_by_postgres(db_conn):
    user_id = seed_user(db_conn, "immutability.actor", password="Str0ngPassw0rd!")
    seed_org_entity(db_conn, "mbmt", "MBMT")
    row_id = seed_audit_trail_row(
        db_conn,
        actor_user_id=user_id,
        actor_username="immutability.actor",
        actor_role="esg_team",
        record_type="indicator_values",
        record_id=user_id,  # any uuid is fine here; record_id has no FK constraint
        action="submit",
        reason="original reason",
    )

    with (
        pytest.raises(psycopg.errors.RaiseException) as exc_info,
        db_conn.cursor() as cur,
    ):
        cur.execute(
            "UPDATE audit_trail SET reason = %s WHERE id = %s",
            ("tampered", str(row_id)),
        )
    assert "immutable" in str(exc_info.value).lower()
    assert (
        str(row_id) in str(exc_info.value)
        or "audit_trail" in str(exc_info.value).lower()
    )

    # Confirm the row genuinely did not change (not just that an exception
    # surfaced — the row's own content is the observable proof).
    with db_conn.cursor() as cur:
        cur.execute("SELECT reason FROM audit_trail WHERE id = %s", (str(row_id),))
        (reason,) = cur.fetchone()
    assert reason == "original reason"


def test_ac13_direct_delete_against_audit_trail_is_rejected_by_postgres(db_conn):
    user_id = seed_user(db_conn, "immutability.actor2", password="Str0ngPassw0rd!")
    row_id = seed_audit_trail_row(
        db_conn,
        actor_user_id=user_id,
        actor_username="immutability.actor2",
        actor_role="esg_team",
        record_type="compliance_records",
        record_id=user_id,
        action="return",
        reason="original reason 2",
    )

    with (
        pytest.raises(psycopg.errors.RaiseException) as exc_info,
        db_conn.cursor() as cur,
    ):
        cur.execute("DELETE FROM audit_trail WHERE id = %s", (str(row_id),))
    assert "immutable" in str(exc_info.value).lower()

    # Confirm the row still exists (DELETE truly did not apply).
    with db_conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM audit_trail WHERE id = %s", (str(row_id),))
        (count,) = cur.fetchone()
    assert count == 1


def test_ac13_direct_truncate_against_audit_trail_is_rejected_by_postgres(db_conn):
    """Round-2 review R5 test-bite gap: UPDATE/DELETE were proven above, but
    TRUNCATE (trg_audit_trail_no_truncate, added alongside the UNIQUE/retry
    nc_ref fix this session) had no test — a statement-level trigger is a
    different mechanism (FOR EACH STATEMENT, no OLD/NEW row) from the
    row-level UPDATE/DELETE triggers above and was proven to need its own
    TG_OP branch in audit_trail_is_immutable() (see 0001_init.py's
    downgrade() fix this round)."""
    user_id = seed_user(db_conn, "immutability.actor3", password="Str0ngPassw0rd!")
    row_id = seed_audit_trail_row(
        db_conn,
        actor_user_id=user_id,
        actor_username="immutability.actor3",
        actor_role="esg_team",
        record_type="audits",
        record_id=user_id,
        action="create",
        reason="original reason 3",
    )

    with (
        pytest.raises(psycopg.errors.RaiseException) as exc_info,
        db_conn.cursor() as cur,
    ):
        cur.execute("TRUNCATE audit_trail")
    assert "immutable" in str(exc_info.value).lower()
    assert "truncate" in str(exc_info.value).lower()

    with db_conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM audit_trail WHERE id = %s", (str(row_id),))
        (count,) = cur.fetchone()
    assert count == 1
