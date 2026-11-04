"""SPEC.md §5.10 — NC register: unions (a) overdue compliance_records,
(b) audit_findings where result='nc', (c) monitoring_readings breaching their
param's limit_value. AC-6 (breach-sourced item) and AC-12 (server-side
`withheld_external` redaction for audience=external) live here, plus the §8
null-expiry edge case."""

from __future__ import annotations

import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def build_nc_register(
    session: AsyncSession,
    *,
    entity_id: uuid.UUID | None,
    depot_id: uuid.UUID | None,
    audience: str,
) -> list[dict]:
    items: list[dict] = []

    # (a) overdue compliance_records. NULL expiry_date = perpetual, never
    # overdue (SPEC.md §8). audience=external drops withheld_external rows
    # entirely, server-side (AC-12) — never merely flagged.
    compliance_query = (
        "SELECT cr.id, cr.display_ref, cr.entity_id, cr.depot_id, cr.expiry_date, "
        "cr.withheld_external, ct.label AS type_label, "
        "(CURRENT_DATE - cr.expiry_date) AS age_days "
        "FROM compliance_records cr "
        "JOIN compliance_types ct ON ct.id = cr.type_id "
        "WHERE cr.deleted_at IS NULL AND cr.expiry_date IS NOT NULL "
        "AND cr.expiry_date < CURRENT_DATE"
    )
    params: dict = {}
    if entity_id is not None:
        compliance_query += " AND cr.entity_id = :entity_id"
        params["entity_id"] = entity_id
    if depot_id is not None:
        compliance_query += " AND cr.depot_id = :depot_id"
        params["depot_id"] = depot_id

    rows = (await session.execute(text(compliance_query), params)).mappings().all()
    for r in rows:
        if audience == "external" and r["withheld_external"]:
            continue
        items.append(
            {
                "source_type": "compliance_records",
                "id": r["id"],
                "display_ref": r["display_ref"],
                "entity_id": r["entity_id"],
                "depot_id": r["depot_id"],
                "withheld_external": r["withheld_external"],
                "age_days": r["age_days"],
                "remarks": r["type_label"],
            }
        )

    # (b) audit_findings where result = 'nc'.
    findings_query = (
        "SELECT af.id, af.clause, af.area, af.remarks, af.created_at, "
        "a.entity_id, a.depot_id, "
        "(CURRENT_DATE - af.created_at::date) AS age_days "
        "FROM audit_findings af "
        "JOIN audits a ON a.id = af.audit_id "
        "WHERE af.result = 'nc'"
    )
    if entity_id is not None:
        findings_query += " AND a.entity_id = :entity_id"
    if depot_id is not None:
        findings_query += " AND a.depot_id = :depot_id"

    rows = (await session.execute(text(findings_query), params)).mappings().all()
    for r in rows:
        items.append(
            {
                "source_type": "audit_findings",
                "id": r["id"],
                "entity_id": r["entity_id"],
                "depot_id": r["depot_id"],
                "age_days": r["age_days"],
                "result": "nc",
                "remarks": r["remarks"],
                "area": r["area"],
            }
        )

    # (c) monitoring_readings breaching monitoring_params.limit_value.
    breach_query = (
        "SELECT mr.id, mr.entity_id, mr.depot_id, mr.period, mr.value, "
        "mp.key AS param_key, mp.limit_value AS limit_value "
        "FROM monitoring_readings mr "
        "JOIN monitoring_params mp ON mp.id = mr.param_id "
        "WHERE mp.limit_value IS NOT NULL AND mr.value > mp.limit_value"
    )
    if entity_id is not None:
        breach_query += " AND mr.entity_id = :entity_id"
    if depot_id is not None:
        breach_query += " AND mr.depot_id = :depot_id"

    rows = (await session.execute(text(breach_query), params)).mappings().all()
    for r in rows:
        items.append(
            {
                "source_type": "monitoring_readings",
                "id": r["id"],
                "entity_id": r["entity_id"],
                "depot_id": r["depot_id"],
                "period": r["period"],
                "param_key": r["param_key"],
                "value": float(r["value"]),
                "limit": float(r["limit_value"]),
                "age_days": None,
            }
        )

    # Open before closed, worst (oldest) first — SPEC.md §6. None of these
    # sources carry a "closed" state in Phase 1, so age_days DESC is the
    # whole ordering.
    items.sort(key=lambda it: (it["age_days"] is None, -(it["age_days"] or 0)))
    return items
