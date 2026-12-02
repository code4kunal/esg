"""ESG Data Portal (indicators per branch, sources, evidence, two-step review) — applies
.claude/work/SCHEMA_0013_data_portal.sql verbatim.

Revision ID: 0013_data_portal
Revises: 0012_compliance_branches
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0013_data_portal"
down_revision: str | Sequence[str] | None = "0012_compliance_branches"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0013_data_portal.sql"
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
    op.execute("DELETE FROM access_role_permissions WHERE permission_key = 'data.approve'")
    op.execute("DELETE FROM access_permissions WHERE key = 'data.approve'")
    for col in ("reviewed_at", "reviewed_by_name", "reviewed_by_ref"):
        op.execute(f"ALTER TABLE esg_site_monthly DROP COLUMN IF EXISTS {col}")
    op.execute("UPDATE esg_site_monthly SET status = 'submitted' WHERE status = 'reviewed'")
    op.execute("ALTER TABLE esg_site_monthly DROP CONSTRAINT esg_site_monthly_status_check")
    op.execute(
        "ALTER TABLE esg_site_monthly ADD CONSTRAINT esg_site_monthly_status_check "
        "CHECK (status IN ('draft', 'submitted', 'returned', 'approved'))"
    )
    for col in ("note", "evidence_name", "evidence_key", "data_source"):
        op.execute(f"ALTER TABLE esg_site_monthly_values DROP COLUMN IF EXISTS {col}")
    for col in ("vehicle_types", "required", "source_key", "source", "owner_role", "branch"):
        op.execute(f"ALTER TABLE indicator_definitions DROP COLUMN IF EXISTS {col}")
