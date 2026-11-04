from __future__ import annotations

from decimal import Decimal

from pydantic import BaseModel

from app.core.enums import EsgRole


class ComplianceTypePatch(BaseModel):
    lead_days: int | None = None
    # Round-2 review MED finding: owner_role is esg_role (enum) in
    # compliance_types; an invalid string here previously reached Postgres
    # and raised an unhandled DataError.
    owner_role: EsgRole | None = None


class MonitoringParamPatch(BaseModel):
    # Phase 4 LOW finding: `float` on a write path for a numeric(12,4) column
    # risks float-rounding drift (same class of bug already fixed on
    # MonitoringReadingUpsert.value in app/routers/monitoring.py).
    limit_value: Decimal | None = None


class GhgFactorPatch(BaseModel):
    factor: Decimal | None = None
    factor_source: str | None = None
    note: str | None = None
