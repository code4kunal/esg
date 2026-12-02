"""Import log for the site meta data (who / when / undo) — applies
.claude/work/SCHEMA_0017_import_log.sql verbatim.

Revision ID: 0017_import_log
Revises: 0016_compliance_checklists
Create Date: 2026-11-30

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0017_import_log"
down_revision: str | Sequence[str] | None = "0016_compliance_checklists"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0017_import_log.sql"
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
    for t in (
        "esg_se_plan",
        "esg_site_inspections",
        "esg_site_events",
        "esg_site_monitoring",
    ):
        op.execute(f"ALTER TABLE {t} DROP COLUMN import_id")
    op.execute("DROP TABLE esg_monitoring_imports")
