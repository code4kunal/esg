"""Compliance checklists per branch (statutory returns & verification) — applies
.claude/work/SCHEMA_0016_compliance_checklists.sql verbatim.

Revision ID: 0016_compliance_checklists
Revises: 0015_training_biannual
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0016_compliance_checklists"
down_revision: str | Sequence[str] | None = "0015_training_biannual"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0016_compliance_checklists.sql"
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
    # Only items never used on a site are removed (documents are evidence).
    op.execute(
        "DELETE FROM compliance_item_site_types WHERE item_id IN ("
        "  SELECT i.id FROM compliance_items i JOIN compliance_subcategories s "
        "  ON s.id = i.subcategory_id WHERE s.name = 'Statutory returns & verification' "
        "  AND NOT EXISTS (SELECT 1 FROM site_compliances sc WHERE sc.item_id = i.id))"
    )
    op.execute(
        "DELETE FROM compliance_items i USING compliance_subcategories s "
        "WHERE s.id = i.subcategory_id AND s.name = 'Statutory returns & verification' "
        "AND NOT EXISTS (SELECT 1 FROM site_compliances sc WHERE sc.item_id = i.id)"
    )
    op.execute(
        "DELETE FROM compliance_subcategories s WHERE s.name = 'Statutory returns & verification' "
        "AND NOT EXISTS (SELECT 1 FROM compliance_items i WHERE i.subcategory_id = s.id)"
    )
