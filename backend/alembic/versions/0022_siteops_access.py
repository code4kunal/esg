"""ESG access maintained in SiteOps: SiteOps permission / role / site snapshot
on esg_users. Applies .claude/work/SCHEMA_0022_siteops_access.sql verbatim.

Revision ID: 0022_siteops_access
Revises: 0021_access_roles
Create Date: 2026-12-03
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0022_siteops_access"
down_revision: str | Sequence[str] | None = "0021_access_roles"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0022_siteops_access.sql"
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
    for col in (
        "siteops_synced_at",
        "siteops_project_ids",
        "siteops_site_ids",
        "siteops_roles",
        "siteops_permissions",
    ):
        op.execute(f"ALTER TABLE esg_users DROP COLUMN {col}")
