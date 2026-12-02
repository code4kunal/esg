"""Inspection checklist master and site-wise changes â€” applies
.claude/work/SCHEMA_0020_inspection_checklist.sql verbatim.

Revision ID: 0020_inspection_checklist
Revises: 0019_investors
Create Date: 2026-12-01

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0020_inspection_checklist"
down_revision: str | Sequence[str] | None = "0019_investors"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0020_inspection_checklist.sql"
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
    op.execute("DROP TABLE esg_site_inspection_extra")
    op.execute("DROP TABLE esg_site_inspection_off")
    op.execute("DROP TABLE esg_inspection_items")
