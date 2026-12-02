"""Request bodies for monthly data entry per ESG site (plan Phase 3.3).
JSON is camelCase to match src/lib/esg-monthly.ts."""

from __future__ import annotations

import uuid
from decimal import Decimal

from pydantic import Field

from app.schemas.site_setup import CamelModel

PERIOD_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])$"


class MonthlySaveIn(CamelModel):
    # indicator id -> value; null clears a value. numeric(14,4) in the DB.
    values: dict[uuid.UUID, Decimal | None] = Field(default_factory=dict)
    notes: str | None = Field(default=None, max_length=2000)


class MonthlyReturnIn(CamelModel):
    reason: str = Field(min_length=1, max_length=1000)


class PortalCell(CamelModel):
    """One indicator in the Data portal. Only the fields sent are changed;
    value null clears it."""

    value: float | None = None
    data_source: str | None = Field(default=None, max_length=120)
    evidence_key: str | None = Field(default=None, max_length=600)
    evidence_name: str | None = Field(default=None, max_length=300)
    note: str | None = Field(default=None, max_length=2000)


class PortalSaveIn(CamelModel):
    values: dict[uuid.UUID, PortalCell] = Field(default_factory=dict)
    notes: str | None = Field(default=None, max_length=2000)
    # Assigned reviewer (old portal's workflow sign-off); "" clears it.
    reviewer_name: str | None = Field(default=None, max_length=200)
