"""Deleting an onboarded site: the site.delete permission, granted to Admin.
Applies .claude/work/SCHEMA_0028_site_delete.sql verbatim.

Revision ID: 0028_site_delete
Revises: 0027_email_alerts
Create Date: 2026-12-21
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0028_site_delete"
down_revision: str | Sequence[str] | None = "0027_email_alerts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0028_site_delete.sql"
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
    op.execute("DELETE FROM access_role_permissions WHERE permission_key = 'site.delete'")
    op.execute("DELETE FROM access_permissions WHERE key = 'site.delete'")
