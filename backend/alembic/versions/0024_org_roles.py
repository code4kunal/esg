"""ESG roles named after the ESG team's organisation (ESG Lead, ESG
Champion, Safety Head, OHS Officer / Trainer, HR, Legal, Finance, MIS, Engg &
Maintenance, IT Support). Applies .claude/work/SCHEMA_0024_org_roles.sql.

Revision ID: 0024_org_roles
Revises: 0023_site_both_types
Create Date: 2026-12-03
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0024_org_roles"
down_revision: str | Sequence[str] | None = "0023_site_both_types"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0024_org_roles.sql"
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


NEW_ROLES = (
    "'esg_lead','esg_champion','safety_head','ohs_officer','ohs_trainer',"
    "'hr_compliance','site_hr_officer','legal_head','finance_manager',"
    "'finance_officer','mis_head','engg_maintenance','it_support'"
)


def downgrade() -> None:
    op.execute(
        "DELETE FROM user_access_roles WHERE role_id IN "
        f"(SELECT id FROM access_roles WHERE key IN ({NEW_ROLES}))"
    )
    op.execute(
        "DELETE FROM access_role_permissions WHERE role_id IN "
        f"(SELECT id FROM access_roles WHERE key IN ({NEW_ROLES}))"
    )
    op.execute(f"DELETE FROM access_roles WHERE key IN ({NEW_ROLES})")
    op.execute(
        "UPDATE access_roles SET active = true WHERE key IN ('esg_team', 'approver', "
        "'reviewer', 'site_manager', 'hse', 'data_contributor', 'legal')"
    )
