from __future__ import annotations

import uuid
from datetime import date

from pydantic import BaseModel

from app.core.enums import (
    AuditKind,
    AuditStatus,
    EsapSeverity,
    FindingResult,
    FindingSeverity,
)


class AuditCreate(BaseModel):
    kind: AuditKind
    title: str
    entity_id: uuid.UUID
    depot_id: uuid.UUID | None = None
    standard: str | None = None
    auditor_name: str
    auditor_org: str | None = None
    scheduled_on: date
    record_id: uuid.UUID | None = None


class AuditUpdate(BaseModel):
    status: AuditStatus | None = None
    conducted_on: date | None = None
    report_doc_name: str | None = None
    report_doc_size: str | None = None


class FindingCreate(BaseModel):
    clause: str
    area: str
    result: FindingResult
    severity: FindingSeverity | None = None
    remarks: str | None = None


class EsapActionCreate(BaseModel):
    finding: str
    action: str
    owner_user_id: uuid.UUID
    due_date: date
    # Round-2 review LOW finding: esap_actions.severity's CHECK allows
    # 'major'|'minor'|'observation' — FindingSeverity (audit_findings'
    # narrower 'major'|'minor') made 'observation' unreachable here.
    severity: EsapSeverity | None = None
