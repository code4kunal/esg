"""Request bodies for ESAP / ESMP action items (app/routers/site_actions.py)."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Category = Literal["environment", "social", "health_safety", "governance"]


class ActionIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    title: str = Field(min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    category: Category = "environment"
    owner_ref: str = Field(alias="ownerRef", min_length=1, max_length=100)
    owner_name: str = Field(default="", alias="ownerName", max_length=200)
    due_date: date = Field(alias="dueDate")
    # The finding / risk this action answers (same site).
    finding_id: uuid.UUID | None = Field(default=None, alias="findingId")


class ActionPatch(BaseModel):
    """Edit an open action. Omitted fields stay as they are."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    title: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, max_length=4000)
    category: Category | None = None
    owner_ref: str | None = Field(
        default=None, alias="ownerRef", min_length=1, max_length=100
    )
    owner_name: str | None = Field(default=None, alias="ownerName", max_length=200)
    due_date: date | None = Field(default=None, alias="dueDate")
    finding_id: uuid.UUID | None = Field(default=None, alias="findingId")


class ActionCloseIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    evidence_name: str | None = Field(
        default=None, alias="evidenceName", max_length=300
    )
    evidence_key: str | None = Field(default=None, alias="evidenceKey", max_length=600)
    note: str | None = Field(default=None, max_length=4000)


class ActionDropIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=4000)
