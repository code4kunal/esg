"""Training and Biannual monitoring per branch — applies
.claude/work/SCHEMA_0015_training_biannual.sql verbatim.

Revision ID: 0015_training_biannual
Revises: 0014_monitoring_parity
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0015_training_biannual"
down_revision: str | Sequence[str] | None = "0014_monitoring_parity"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0015_training_biannual.sql"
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
    op.execute("DELETE FROM indicator_definitions WHERE code IN ('IND-2026-036', 'IND-2026-037')")
    op.execute(
        "UPDATE indicator_definitions SET source = 'manual', source_key = NULL, required = true "
        "WHERE code = 'IND-2026-005'"
    )
    op.execute("ALTER TABLE indicator_definitions DROP CONSTRAINT indicator_definitions_source_check")
    op.execute(
        "ALTER TABLE indicator_definitions ADD CONSTRAINT indicator_definitions_source_check "
        "CHECK (source IN ('manual', 'data_book', 'register', 'inspection'))"
    )
    op.execute("DROP TABLE IF EXISTS esg_biannual_reviews")
    op.execute("DROP TABLE IF EXISTS esg_trainings")
