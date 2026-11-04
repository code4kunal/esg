"""SPEC.md §5.6 — ESMS continuous capture (D7): no status/workflow field,
just CRUD. The optional `corrective_action` sub-object maps onto the
embedded `ca_*` columns on site_observations/lab_tests."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from pydantic import BaseModel

from app.core.enums import (
    ActionStatus,
    LabTestOverallCompliance,
    ObservationCompliance,
    ObservationSeverity,
)


class CorrectiveAction(BaseModel):
    description: str | None = None
    owner_user_id: uuid.UUID | None = None
    target_date: date | None = None
    status: ActionStatus | None = None
    closure_date: date | None = None
    closure_remarks: str | None = None


class SiteObservationCreate(BaseModel):
    display_ref: str | None = None
    entity_id: uuid.UUID
    depot_id: uuid.UUID
    monitoring_date: date
    period: str
    monitoring_area: str
    observation: str
    compliance: ObservationCompliance
    severity: ObservationSeverity
    metadata_snapshot: dict[str, Any] | None = None
    corrective_action: CorrectiveAction | None = None


class SiteObservationUpdate(BaseModel):
    observation: str | None = None
    compliance: ObservationCompliance | None = None
    severity: ObservationSeverity | None = None
    corrective_action: CorrectiveAction | None = None


class LabTestCreate(BaseModel):
    display_ref: str | None = None
    entity_id: uuid.UUID
    depot_id: uuid.UUID
    test_type: str
    test_date: date
    period: str
    monitor_name: str
    results: dict[str, Any]
    overall_compliance: LabTestOverallCompliance
    tested_count: int = 0
    within_count: int = 0
    exceed_count: int = 0
    remarks: str | None = None
    corrective_action: CorrectiveAction | None = None


class LabTestUpdate(BaseModel):
    overall_compliance: LabTestOverallCompliance | None = None
    remarks: str | None = None
    corrective_action: CorrectiveAction | None = None


class PayloadRecordCreate(BaseModel):
    entity_id: uuid.UUID
    depot_id: uuid.UUID
    period: str
    payload: dict[str, Any]
