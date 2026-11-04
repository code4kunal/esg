from __future__ import annotations

import uuid
from datetime import date

from pydantic import BaseModel

from app.core.enums import ComplianceRenewal


class ComplianceRecordCreate(BaseModel):
    display_ref: str | None = None
    type_id: uuid.UUID
    entity_id: uuid.UUID
    depot_id: uuid.UUID | None = None
    authority: str
    ref_no: str
    issue_date: date
    expiry_date: date | None = None
    owner_user_id: uuid.UUID | None = None
    doc_name: str | None = None
    doc_size: str | None = None
    withheld_external: bool = False
    remarks: str | None = None
    renewal: ComplianceRenewal = "none"


class ComplianceRecordUpdate(BaseModel):
    remarks: str | None = None
    renewal: ComplianceRenewal | None = None
    withheld_external: bool | None = None
    doc_name: str | None = None
    doc_size: str | None = None
