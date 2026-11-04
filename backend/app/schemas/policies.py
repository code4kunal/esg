from __future__ import annotations

import uuid
from datetime import date

from pydantic import BaseModel


class PolicyCreate(BaseModel):
    display_ref: str | None = None
    name: str
    entity_id: uuid.UUID
    current_version: str
    review_due: date


class PolicyVersionCreate(BaseModel):
    version: str
    doc_name: str | None = None
    doc_size: str | None = None
    file_url: str | None = None


class TrainingCreate(BaseModel):
    entity_id: uuid.UUID
    depot_id: uuid.UUID | None = None
    subject: str
    trainer: str
    session_date: date
    hours: float
    attendees: list[str] = []
