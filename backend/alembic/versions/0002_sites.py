"""Permission-based access, ESG masters (site types + compliance library) and
site onboarding — applies .claude/work/SCHEMA_0002_sites.sql verbatim.

Revision ID: 0002_sites
Revises: 0001_init
Create Date: 2026-11-19

Same approach as 0001_init: the SQL file is the single source of truth and is
also what tests/conftest.py applies, so the two cannot drift. The statement
splitter is reused from 0001_init (loaded by path, since Alembic version files
are not an importable package).
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0002_sites"
down_revision: str | Sequence[str] | None = "0001_init"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3] / ".claude" / "work" / "SCHEMA_0002_sites.sql"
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


# Reverse dependency order.
_TABLES = [
    "compliance_documents",
    "site_compliances",
    "esg_site_team",
    "esg_sites",
    "compliance_item_site_types",
    "compliance_items",
    "compliance_subcategories",
    "compliance_categories",
    "site_types",
    "user_access_roles",
    "access_role_permissions",
    "access_roles",
    "access_permissions",
]


def downgrade() -> None:
    for table in _TABLES:
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
    op.execute("ALTER TABLE esg_users DROP COLUMN IF EXISTS email")
    op.execute("ALTER TABLE esg_users DROP COLUMN IF EXISTS siteops_user_id")
