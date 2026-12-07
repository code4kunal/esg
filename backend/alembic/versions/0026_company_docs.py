"""Company documents managed like site documents: company types (and which
types a company item applies to), reference documents ("Relevant documents")
and custom one-off documents for one site or company. Applies
.claude/work/SCHEMA_0026_company_docs.sql verbatim.

Revision ID: 0026_company_docs
Revises: 0025_team_roles
Create Date: 2026-12-07
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0026_company_docs"
down_revision: str | Sequence[str] | None = "0025_team_roles"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0026_company_docs.sql"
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
    # Custom items (and their checklist rows / documents) cannot survive the
    # downgrade: the library-wide unique name rule comes back.
    op.execute(
        "DELETE FROM compliance_documents WHERE site_compliance_id IN ("
        " SELECT sc.id FROM site_compliances sc JOIN compliance_items i ON i.id = sc.item_id"
        " WHERE i.custom_site_id IS NOT NULL OR i.custom_entity_ref IS NOT NULL)"
    )
    op.execute(
        "DELETE FROM site_compliances WHERE item_id IN (SELECT id FROM compliance_items"
        " WHERE custom_site_id IS NOT NULL OR custom_entity_ref IS NOT NULL)"
    )
    op.execute(
        "DELETE FROM compliance_items"
        " WHERE custom_site_id IS NOT NULL OR custom_entity_ref IS NOT NULL"
    )
    op.execute("DROP INDEX uq_compliance_items_custom_company_name")
    op.execute("DROP INDEX uq_compliance_items_custom_site_name")
    op.execute("DROP INDEX uq_compliance_items_library_name")
    op.execute(
        "ALTER TABLE compliance_items ADD CONSTRAINT compliance_items_subcategory_id_name_key"
        " UNIQUE (subcategory_id, name)"
    )
    op.execute(
        "ALTER TABLE compliance_items"
        " DROP CONSTRAINT compliance_items_reference_no_expiry,"
        " DROP CONSTRAINT compliance_items_custom_one_holder,"
        " DROP COLUMN custom_entity_ref,"
        " DROP COLUMN custom_site_id,"
        " DROP COLUMN is_reference"
    )
    op.execute("DROP TABLE compliance_item_company_types")
    op.execute("DROP TABLE esg_company_profiles")
    op.execute("DROP TABLE esg_company_types")
