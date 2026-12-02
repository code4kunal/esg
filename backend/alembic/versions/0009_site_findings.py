"""Findings & risk register per site (assessment → risk category) — applies
.claude/work/SCHEMA_0009_site_findings.sql verbatim.

Revision ID: 0009_site_findings
Revises: 0008_attachments
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0009_site_findings"
down_revision: str | Sequence[str] | None = "0008_attachments"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0009_site_findings.sql"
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
    op.execute("ALTER TABLE esg_site_lifecycle_steps DROP COLUMN IF EXISTS decision")
    op.execute("DROP INDEX IF EXISTS idx_esg_site_actions_finding")
    op.execute("ALTER TABLE esg_site_actions DROP COLUMN IF EXISTS finding_id")
    op.execute("DROP TABLE IF EXISTS esg_site_findings")
