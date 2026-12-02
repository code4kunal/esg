"""Monitoring & data portal parity with the earlier module — applies
.claude/work/SCHEMA_0014_monitoring_parity.sql verbatim.

Revision ID: 0014_monitoring_parity
Revises: 0013_data_portal
Create Date: 2026-11-26

Same approach as 0001/0002: the SQL file is the single source of truth and is
also what tests/conftest.py applies.
"""

from __future__ import annotations

import importlib.util
from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0014_monitoring_parity"
down_revision: str | Sequence[str] | None = "0013_data_portal"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SQL_PATH = (
    Path(__file__).resolve().parents[3]
    / ".claude"
    / "work"
    / "SCHEMA_0014_monitoring_parity.sql"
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
    op.execute(
        "DELETE FROM indicator_definitions WHERE code IN "
        "('IND-2026-032', 'IND-2026-033', 'IND-2026-034', 'IND-2026-035')"
    )
    op.execute("ALTER TABLE esg_site_monthly DROP COLUMN IF EXISTS reviewer_name")
    op.execute("ALTER TABLE esg_site_monthly DROP COLUMN IF EXISTS reviewer_ref")
    op.execute("ALTER TABLE indicator_definitions DROP COLUMN IF EXISTS department")
    op.execute("ALTER TABLE esg_site_monitoring_profile DROP COLUMN IF EXISTS client")
    op.execute("ALTER TABLE esg_site_monitoring DROP COLUMN IF EXISTS sludge_kg")
    op.execute("ALTER TABLE esg_site_monitoring DROP COLUMN IF EXISTS drinking_people")
    op.execute("DROP TABLE IF EXISTS esg_se_plan")
    op.execute("DELETE FROM esg_site_events WHERE register = 'mom'")
    op.execute("ALTER TABLE esg_site_events DROP COLUMN IF EXISTS next_due")
    op.execute("ALTER TABLE esg_site_events DROP COLUMN IF EXISTS details")
    op.execute("ALTER TABLE esg_site_events DROP CONSTRAINT esg_site_events_register_check")
    op.execute(
        "ALTER TABLE esg_site_events ADD CONSTRAINT esg_site_events_register_check CHECK "
        "(register IN ('hazardous_waste', 'solid_waste', 'hazardous_material', 'grievance', "
        "'incident', 'ppe', 'first_aid', 'fire_extinguisher', 'stakeholder'))"
    )
