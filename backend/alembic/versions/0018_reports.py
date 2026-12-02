"""AMR and BRSR reports (new data book figures + report log) — applies
.claude/work/SCHEMA_0018_reports.sql verbatim.

Revision ID: 0018_reports
Revises: 0017_import_log
Create Date: 2026-12-01

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0018_reports"
down_revision: str | Sequence[str] | None = "0017_import_log"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0018_reports.sql"
)


def _splitter():
    spec = importlib.util.spec_from_file_location(
        "_esg_0001_init", Path(__file__).with_name("0001_init.py")
    )
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module._split_sql_statements


def upgrade() -> None:
    for statement in _splitter()(SQL_PATH.read_text(encoding="utf-8")):
        op.execute(statement)


def downgrade() -> None:
    op.execute("DROP TABLE esg_report_runs")
    op.execute(
        "DELETE FROM esg_monitoring_factors WHERE key IN "
        "('diesel_density', 'diesel_kwh_per_litre', 'waste_kg_per_litre')"
    )
    op.execute(
        "DELETE FROM indicator_definitions "
        "WHERE code IN ('IND-2026-036', 'IND-2026-037', 'IND-2026-038')"
    )
    for c in ("diesel_litres", "groundwater_litres", "renewable_kwh"):
        op.execute(f"ALTER TABLE esg_site_monitoring DROP COLUMN {c}")
