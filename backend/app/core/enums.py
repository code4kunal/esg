"""Python-side mirrors of SCHEMA.sql's Postgres ENUM types. Phase 4 MED
finding: request bodies/query params accepting raw `str` for these fields let
an invalid value (typo, wrong case, client bug) reach Postgres and raise an
unhandled `DBAPIError` -> 500, instead of a clean 422 at the FastAPI layer.
Every field below is validated against the SAME value list as its Postgres
enum — if SCHEMA.sql's enum ever changes, this file must change with it
(no single source of truth spans SQL and Python; this is the accepted
tradeoff for not maintaining a codegen step in Phase 1)."""

from __future__ import annotations

from typing import Literal

ComplianceCategory = Literal["permit", "site"]
AuditKind = Literal["internal", "external"]
AuditStatus = Literal["planned", "in_progress", "closed"]
FindingResult = Literal["compliant", "nc", "observation"]
FindingSeverity = Literal["major", "minor"]
EsapStatus = Literal["open", "in_progress", "closed"]
EsapSourceKind = Literal["assessment", "internal_audit", "external_audit", "policy"]
IndicatorValueStatus = Literal["draft", "submitted", "reviewed", "approved", "returned"]
PolicyVersionStatus = Literal["draft", "submitted", "approved", "rejected"]
VendorDocStatus = Literal["pending", "submitted", "verified", "rejected"]
ActionStatus = Literal["open", "in_progress", "closed", "overdue"]
EsgRole = Literal[
    "esg_team",
    "site_manager",
    "project_manager",
    "hse",
    "hr",
    "operations",
    "finance",
    "legal",
    "reviewer",
    "approver",
    "admin",
]
Audience = Literal["internal", "external"]
ObservationCompliance = Literal[
    "compliant", "partially_compliant", "non_compliant", "not_applicable"
]
ObservationSeverity = Literal["low", "medium", "high", "critical"]
LabTestOverallCompliance = Literal["within_limits", "attention_required"]
VendorCategory = Literal[
    "battery-recycler", "civil-contractor", "o-and-m", "scrap-dealer"
]
# esap_actions.severity's CHECK allows 'observation' in addition to
# FindingSeverity's two values — audit_findings.severity (FindingSeverity)
# and esap_actions.severity are intentionally different value sets.
EsapSeverity = Literal["major", "minor", "observation"]
ComplianceState = Literal["valid", "expiring", "overdue"]
ComplianceRenewal = Literal["none", "initiated"]
