"""Data book history import & project details (TMPL-ESG workbook) — applies
.claude/work/SCHEMA_0011_monitoring_import.sql verbatim.

Revision ID: 0011_monitoring_import
Revises: 0010_site_monitoring
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0011_monitoring_import"
down_revision: str | Sequence[str] | None = "0010_site_monitoring"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0011_monitoring_import.sql"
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
    op.execute(
        "DELETE FROM esg_monitoring_factors WHERE key IN "
        "('grid_ef_western', 'grid_ef_north_eastern')"
    )
    op.execute("DROP TABLE IF EXISTS esg_monitoring_settings")
    op.execute("DROP TABLE IF EXISTS esg_site_monitoring_profile")
    for col in ("source", "energy_estimated", "teu_count", "tonnage_mt"):
        op.execute(f"ALTER TABLE esg_site_monitoring DROP COLUMN IF EXISTS {col}")
