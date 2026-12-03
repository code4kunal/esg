"""Site team roles as a master (Setup -> Team roles): esg_team_roles, and the
site team / compliance item owner role point at it. Applies
.claude/work/SCHEMA_0025_team_roles.sql verbatim.

Revision ID: 0025_team_roles
Revises: 0024_org_roles
Create Date: 2026-12-03
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0025_team_roles"
down_revision: str | Sequence[str] | None = "0024_org_roles"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0025_team_roles.sql"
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


FIXED = "('site_manager', 'project_manager', 'hse', 'esg', 'legal')"


def downgrade() -> None:
    op.execute("ALTER TABLE esg_site_team DROP CONSTRAINT esg_site_team_team_role_fkey")
    op.execute(
        "ALTER TABLE compliance_items DROP CONSTRAINT compliance_items_owner_role_fkey"
    )
    op.execute(
        "ALTER TABLE esg_site_team ADD CONSTRAINT esg_site_team_team_role_check "
        f"CHECK (team_role IN {FIXED})"
    )
    op.execute(
        "ALTER TABLE compliance_items ADD CONSTRAINT compliance_items_owner_role_check "
        f"CHECK (owner_role IN {FIXED})"
    )
    op.execute("DROP TABLE esg_team_roles")
