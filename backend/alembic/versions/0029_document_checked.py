"""Mark reviewed: a step on legal documents, before accept / reject.
Applies .claude/work/SCHEMA_0029_document_checked.sql verbatim.

Revision ID: 0029_document_checked
Revises: 0028_site_delete
Create Date: 2026-12-28
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0029_document_checked"
down_revision: str | Sequence[str] | None = "0028_site_delete"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0029_document_checked.sql"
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
        "ALTER TABLE compliance_documents DROP COLUMN checked_at, "
        "DROP COLUMN checked_by_name, DROP COLUMN checked_by_ref"
    )
