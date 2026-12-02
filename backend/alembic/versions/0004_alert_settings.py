"""Alerts & escalation settings (plan Phase 3.4) — applies
.claude/work/SCHEMA_0004_alert_settings.sql verbatim.

Revision ID: 0004_alert_settings
Revises: 0003_site_monthly
Create Date: 2026-11-25

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0004_alert_settings"
down_revision: str | Sequence[str] | None = "0003_site_monthly"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0004_alert_settings.sql"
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
    op.execute("DROP TABLE IF EXISTS esg_settings CASCADE")
    op.execute(
        "DELETE FROM access_role_permissions WHERE permission_key = 'master.alerts.edit'"
    )
    op.execute("DELETE FROM access_permissions WHERE key = 'master.alerts.edit'")
