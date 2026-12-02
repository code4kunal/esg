"""E&S lifecycle per ESG site (screening → ESDD/ESIA → risk → ESAP/ESMP →
implement → monitor / risk review) — applies
.claude/work/SCHEMA_0006_site_lifecycle.sql verbatim.

Revision ID: 0006_site_lifecycle
Revises: 0005_monthly_approval
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0006_site_lifecycle"
down_revision: str | Sequence[str] | None = "0005_monthly_approval"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0006_site_lifecycle.sql"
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
        "DELETE FROM access_role_permissions WHERE permission_key = 'lifecycle.edit'"
    )
    op.execute("DELETE FROM access_permissions WHERE key = 'lifecycle.edit'")
    op.execute("DROP TABLE IF EXISTS esg_site_risk_reviews")
    op.execute("DROP TABLE IF EXISTS esg_site_lifecycle_steps")
    op.execute("ALTER TABLE esg_sites DROP COLUMN IF EXISTS risk_category")
