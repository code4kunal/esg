"""A site can be Greenfield and Brownfield: esg_sites.also_site_type_ids.
Applies .claude/work/SCHEMA_0023_site_both_types.sql verbatim.

Revision ID: 0023_site_both_types
Revises: 0022_siteops_access
Create Date: 2026-12-03
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0023_site_both_types"
down_revision: str | Sequence[str] | None = "0022_siteops_access"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0023_site_both_types.sql"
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
    op.execute("ALTER TABLE esg_sites DROP COLUMN also_site_type_ids")
