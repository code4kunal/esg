"""Request bodies for the findings & risk register (app/routers/site_findings.py)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PsArea = Literal["PS1", "PS2", "PS3", "PS4", "PS5", "PS6", "PS7", "PS8"]
Kind = Literal["risk", "impact", "gap", "red_flag"]
Score = Field(default=None, ge=1, le=5)


class FindingIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    source: Literal["screening", "assessment", "monitoring", "review"]
    ps_area: PsArea = Field(alias="psArea")
    title: str = Field(min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    result: Literal["adequate", "gap"]
    kind: Kind | None = None
    likelihood: int | None = Score
    severity: int | None = Score
    mitigation: str | None = Field(default=None, max_length=4000)


class FindingPatch(BaseModel):
    """Edit an open finding; omitted fields stay as they are."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    ps_area: PsArea | None = Field(default=None, alias="psArea")
    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    result: Literal["adequate", "gap"] | None = None
    kind: Kind | None = None
    likelihood: int | None = Score
    severity: int | None = Score
    mitigation: str | None = Field(default=None, max_length=4000)
    residual_likelihood: int | None = Field(
        default=None, ge=1, le=5, alias="residualLikelihood"
    )
    residual_severity: int | None = Field(
        default=None, ge=1, le=5, alias="residualSeverity"
    )


class FindingCloseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: str = Field(min_length=1, max_length=4000)
