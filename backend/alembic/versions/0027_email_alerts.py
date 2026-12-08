"""Escalation emails: the run log and the per-recipient notification log
(mailbox settings live in esg_settings under key 'email'). Applies
.claude/work/SCHEMA_0027_email_alerts.sql verbatim.

Revision ID: 0027_email_alerts
Revises: 0026_company_docs
Create Date: 2026-12-08
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0027_email_alerts"
down_revision: str | Sequence[str] | None = "0026_company_docs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0027_email_alerts.sql"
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
    op.execute("DROP TABLE IF EXISTS esg_notification_log")
    op.execute("DROP TABLE IF EXISTS esg_escalation_runs")
    op.execute("DELETE FROM esg_settings WHERE key = 'email'")
