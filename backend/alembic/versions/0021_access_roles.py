"""ESG access roles (Team, Approver, Reviewer, Project / Site Manager, HSE,
Data contributor, Legal) and the monitoring.record permission. Applies
.claude/work/SCHEMA_0021_access_roles.sql verbatim.

Revision ID: 0021_access_roles
Revises: 0020_inspection_checklist
Create Date: 2026-12-02

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0021_access_roles"
down_revision: str | Sequence[str] | None = "0020_inspection_checklist"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0021_access_roles.sql"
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
    roles = (
        "'esg_team','approver','reviewer','project_manager',"
        "'site_manager','hse','data_contributor','legal'"
    )
    op.execute(
        "DELETE FROM user_access_roles WHERE role_id IN "
        f"(SELECT id FROM access_roles WHERE key IN ({roles}))"
    )
    op.execute(
        "DELETE FROM access_role_permissions WHERE role_id IN "
        f"(SELECT id FROM access_roles WHERE key IN ({roles}))"
        " OR permission_key = 'monitoring.record'"
    )
    op.execute(f"DELETE FROM access_roles WHERE key IN ({roles})")
    op.execute("DELETE FROM access_permissions WHERE key = 'monitoring.record'")
