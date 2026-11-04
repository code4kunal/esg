"""Apply the canonical schema (.claude/work/SCHEMA.sql) verbatim.

Revision ID: 0001_init
Revises:
Create Date: 2026-11-03

SCHEMA.sql is the single source of truth for every table/column/constraint
(SPEC.md §6/§12 — already verified to apply cleanly against a live
postgres:16-alpine instance). This migration reads that file at migration
time and executes its content verbatim; it deliberately does NOT hand-author
a second, parallel copy of the DDL via SQLAlchemy metadata or inline
CREATE TABLE statements, which would let the two drift apart.

Why `_split_sql_statements` exists: the app (and this migration, via
alembic/env.py) runs on the `asyncpg` driver, whose prepared-statement
protocol rejects "cannot insert multiple commands into a prepared statement"
— unlike the synchronous `psycopg` driver the test suite's conftest.py uses
to apply the same file in one shot. Splitting into individual statements
before executing is purely a driver-compatibility shim: every statement's
text is still read byte-for-byte out of SCHEMA.sql, nothing is retyped or
paraphrased. The splitter is comment/string/dollar-quote aware (the
`audit_trail_is_immutable()` trigger function body is `$$`-quoted and must
survive as one statement).
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from pathlib import Path

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0001_init"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA_SQL_PATH = (
    Path(__file__).resolve().parents[3] / ".claude" / "work" / "SCHEMA.sql"
)

_DOLLAR_QUOTE_RE = re.compile(r"\$[A-Za-z_]*\$")


def _split_sql_statements(sql: str) -> list[str]:
    """Split a multi-statement SQL script on top-level semicolons, respecting
    `--` line comments, single-quoted strings, and `$$`/`$tag$` dollar-quoted
    bodies (so a semicolon inside a plpgsql function doesn't end up as a
    statement boundary)."""
    statements: list[str] = []
    buf: list[str] = []
    i, n = 0, len(sql)
    in_single = False
    dollar_tag: str | None = None

    while i < n:
        ch = sql[i]

        if dollar_tag is not None:
            if sql.startswith(dollar_tag, i):
                buf.append(dollar_tag)
                i += len(dollar_tag)
                dollar_tag = None
            else:
                buf.append(ch)
                i += 1
            continue

        if in_single:
            buf.append(ch)
            if ch == "'":
                in_single = False
            i += 1
            continue

        if ch == "-" and sql[i : i + 2] == "--":
            eol = sql.find("\n", i)
            eol = n if eol == -1 else eol
            buf.append(sql[i:eol])
            i = eol
            continue

        if ch == "'":
            in_single = True
            buf.append(ch)
            i += 1
            continue

        if ch == "$":
            m = _DOLLAR_QUOTE_RE.match(sql, i)
            if m:
                dollar_tag = m.group(0)
                buf.append(dollar_tag)
                i += len(dollar_tag)
                continue

        if ch == ";":
            buf.append(ch)
            stmt = "".join(buf).strip()
            if stmt and stmt != ";":
                statements.append(stmt)
            buf = []
            i += 1
            continue

        buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    return statements


# Reverse-creation-order table list, for a surgical (non-nuke-the-schema)
# downgrade. Kept as a plain list rather than re-parsed from SCHEMA.sql so
# the downgrade path doesn't depend on that file's exact formatting.
_TABLES_IN_CREATION_ORDER = [
    "org_entities",
    "org_depots",
    "esg_users",
    "user_roles",
    "compliance_types",
    "compliance_records",
    "compliance_auto_fields",
    "audits",
    "audit_findings",
    "esap_actions",
    "monitoring_params",
    "monitoring_readings",
    "site_observations",
    "site_observation_evidence",
    "lab_tests",
    "vehicle_data_records",
    "drinking_water_records",
    "waste_water_records",
    "ghg_emission_factors",
    "ghg_emission_factor_history",
    "indicator_definitions",
    "indicator_values",
    "indicator_value_entries",
    "policies",
    "policy_versions",
    "trainings",
    "training_attendees",
    "vendors",
    "vendor_documents",
    "audit_trail",
    "escalations",
]

_ENUM_TYPES = [
    "compliance_category",
    "audit_kind",
    "audit_status",
    "finding_result",
    "finding_severity",
    "esap_status",
    "esap_source_kind",
    "indicator_value_status",
    "policy_version_status",
    "vendor_doc_status",
    "action_status",
    "esg_role",
]


def upgrade() -> None:
    sql = SCHEMA_SQL_PATH.read_text()
    for statement in _split_sql_statements(sql):
        op.execute(statement)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS trg_audit_trail_no_update ON audit_trail")
    op.execute("DROP TRIGGER IF EXISTS trg_audit_trail_no_delete ON audit_trail")
    # Round-2 review MED finding: this migration added
    # trg_audit_trail_no_truncate (SCHEMA.sql) without updating downgrade()
    # to drop it first — DROP FUNCTION failed with "cannot drop function ...
    # because other objects depend on it" since the TRUNCATE trigger still
    # referenced it. Proven live against postgres:16-alpine.
    op.execute("DROP TRIGGER IF EXISTS trg_audit_trail_no_truncate ON audit_trail")
    op.execute("DROP FUNCTION IF EXISTS audit_trail_is_immutable()")
    for table in reversed(_TABLES_IN_CREATION_ORDER):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
    for enum_type in _ENUM_TYPES:
        op.execute(f"DROP TYPE IF EXISTS {enum_type}")
