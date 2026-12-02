"""Request bodies for the E&S lifecycle per site (app/routers/site_lifecycle.py)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

RiskCategory = Literal["A", "B", "C", "D"]


class StepActionIn(BaseModel):
    """start: open (or update the notes of) a step · complete: mark it done ·
    reopen: send a done step back to in progress."""

    model_config = ConfigDict(extra="forbid")

    action: Literal["start", "complete", "reopen"]
    notes: str | None = Field(default=None, max_length=4000)
    document_name: str | None = Field(
        default=None, alias="documentName", max_length=300
    )
    # S3 key from /uploads/presign once the browser has uploaded the report.
    document_key: str | None = Field(default=None, alias="documentKey", max_length=600)
    risk_category: RiskCategory | None = Field(default=None, alias="riskCategory")
    # Screening ends with a decision (flow point 3: Go / No-Go).
    decision: Literal["go", "go_with_conditions", "no_go"] | None = None


class RiskReviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    risk_category: RiskCategory = Field(alias="riskCategory")
    notes: str = Field(min_length=1, max_length=4000)


class StepDocumentIn(BaseModel):
    """Attach or replace a step's report without changing its status."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    document_name: str = Field(alias="documentName", min_length=1, max_length=300)
    document_key: str = Field(alias="documentKey", min_length=1, max_length=600)
