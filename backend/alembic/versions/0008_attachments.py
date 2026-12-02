"""Real files (S3 keys) on lifecycle steps and plan actions — applies
.claude/work/SCHEMA_0008_attachments.sql verbatim.

Revision ID: 0008_attachments
Revises: 0007_site_actions
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0008_attachments"
down_revision: str | Sequence[str] | None = "0007_site_actions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0008_attachments.sql"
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
    op.execute("ALTER TABLE esg_site_actions DROP COLUMN IF EXISTS evidence_key")
    op.execute("ALTER TABLE esg_site_lifecycle_steps DROP COLUMN IF EXISTS document_key")
