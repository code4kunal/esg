"""Approve monthly data (plan Phase 4.1) — applies
.claude/work/SCHEMA_0005_monthly_approval.sql verbatim.

Revision ID: 0005_monthly_approval
Revises: 0004_alert_settings
Create Date: 2026-11-25

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0005_monthly_approval"
down_revision: str | Sequence[str] | None = "0004_alert_settings"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0005_monthly_approval.sql"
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
    op.execute("UPDATE esg_site_monthly SET status = 'submitted' WHERE status = 'approved'")
    op.execute("DROP INDEX IF EXISTS idx_esg_site_monthly_status")
    for col in ("approved_at", "approved_by_name", "approved_by_ref"):
        op.execute(f"ALTER TABLE esg_site_monthly DROP COLUMN IF EXISTS {col}")
    op.execute("ALTER TABLE esg_site_monthly DROP CONSTRAINT esg_site_monthly_status_check")
    op.execute(
        "ALTER TABLE esg_site_monthly ADD CONSTRAINT esg_site_monthly_status_check "
        "CHECK (status IN ('draft', 'submitted', 'returned'))"
    )
