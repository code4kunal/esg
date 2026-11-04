from __future__ import annotations

import uuid
from decimal import Decimal

from pydantic import AwareDatetime, BaseModel, Field

# SPEC.md §8 edge case: period is a YYYY-MM string, validated by regex at the
# Pydantic layer, not left as a free string.
PERIOD_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])$"


class IndicatorValueCreate(BaseModel):
    project_id: uuid.UUID
    site_id: uuid.UUID
    period: str = Field(pattern=PERIOD_PATTERN)
    # Round-2 review MED finding: `float` here is the highest-stakes
    # instance of the class of bug already fixed elsewhere (monitoring.py,
    # masters.py) — these are the exact quantities `ghg_calc.py` multiplies
    # by `ghg_emission_factors.factor` to produce the lender-facing GHG
    # ledger. `indicator_value_entries.actual` is `numeric(14,4)`.
    values: dict[uuid.UUID, Decimal] = Field(default_factory=dict)


class StatusChangeBody(BaseModel):
    # Phase 4 LOW finding: a naive datetime (no UTC offset) never compares
    # equal to the tz-aware value read from Postgres, so a well-behaved
    # client sending a naive timestamp got a misleading 409 ("stale") instead
    # of a clear 422 ("malformed"). AwareDatetime rejects naive input at the
    # request-validation layer instead.
    expected_updated_at: AwareDatetime | None = None


class ReturnBody(BaseModel):
    reason: str = ""
    expected_updated_at: AwareDatetime | None = None
