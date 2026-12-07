"""ESG Data Portal — one central place per site and month to enter, track and
approve ESG indicators (earlier screen: Project Regulatory Compliance → ESG
Data Portal; BRD §3, §5.1, §7.4). Migration 0013.

An indicator's value comes from its `source`:
    manual       typed here (esg_site_monthly_values.actual)
    data_book    the site's monitoring data book (esg_site_monitoring column) —
                 typed here too; the data book is the single store
    register     counted / summed from the site registers in that month
    inspection   from the month's site EHS inspections
Every value can carry a data source (meter reading, bill…), an evidence file
and a note. At submit the auto values are snapshotted, so approved figures
never move. Workflow and permissions live in app/routers/site_monthly.py
(submit / review / approve / return). JSON is camelCase.
"""

from __future__ import annotations

import calendar
import json
import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.routers.alert_settings import two_step_review
from app.schemas.site_monthly import PERIOD_PATTERN, PortalSaveIn
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["data-portal"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_data_enter = Annotated[Principal, Depends(require_permission("data.enter"))]

EDITABLE = ("draft", "returned")
DATA_BOOK_COLUMNS = {
    "vehicle_count",
    "run_km",
    "energy_kwh",
    "passenger_count",
    "water_litres",
    "drinking_water_litres",
    "wash_water_litres",
    "recycled_water_litres",
    "tonnage_mt",
    "teu_count",
    "drinking_people",
    "sludge_kg",
    "diesel_litres",
    "groundwater_litres",
    "renewable_kwh",
}
INT_COLUMNS = {"vehicle_count", "passenger_count", "drinking_people"}


def _num(v: Any) -> float | None:
    return float(v) if v is not None else None


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


def month_bounds(period: str) -> tuple[date, date]:
    y, m = int(period[:4]), int(period[5:7])
    return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])


async def site_indicators(session: AsyncSession):
    return await _rows(
        session,
        "SELECT * FROM indicator_definitions WHERE active AND applies_to = 'site' "
        "ORDER BY sort_order, code",
    )


def indicator_json(i) -> dict:
    return {
        "id": str(i["id"]),
        "code": i["code"],
        "name": i["name"],
        "unit": i["unit"],
        "scope": i["scope"],
        "definition": i["definition"],
        "mapsTo": list(i["maps_to"] or []),
        "branch": i["branch"],
        "ownerRole": i["owner_role"],
        "department": i["department"],
        "source": i["source"],
        "sourceKey": i["source_key"],
        "required": i["required"],
        "vehicleTypes": list(i["vehicle_types"]) if i["vehicle_types"] else None,
    }


def applies(i, vehicle_type: str | None) -> bool:
    return (
        not i["vehicle_types"]
        or vehicle_type is None
        or vehicle_type in i["vehicle_types"]
    )


def is_required(i, vehicle_type: str | None) -> bool:
    """Auto sources never block; vehicle-specific ones only when the type is known."""
    if i["source"] in ("register", "inspection", "training") or not i["required"]:
        return False
    if i["vehicle_types"] and vehicle_type is None:
        return False
    return applies(i, vehicle_type)


async def vehicle_types(session: AsyncSession, site_ids: list[uuid.UUID]) -> dict:
    rows = await _rows(
        session,
        "SELECT site_id, vehicle_type FROM esg_site_monitoring_profile WHERE site_id = ANY(:ids)",
        {"ids": site_ids},
    )
    return {r["site_id"]: r["vehicle_type"] for r in rows}


async def live_values(
    session: AsyncSession, indicators, site_ids: list[uuid.UUID], period: str
) -> dict[uuid.UUID, dict[uuid.UUID, float | None]]:
    """Current values of the non-manual indicators, per site."""
    start, end = month_bounds(period)
    out: dict[uuid.UUID, dict[uuid.UUID, float | None]] = {s: {} for s in site_ids}
    books = {
        r["site_id"]: r
        for r in await _rows(
            session,
            "SELECT * FROM esg_site_monitoring WHERE site_id = ANY(:ids) AND period = :p",
            {"ids": site_ids, "p": start},
        )
    }
    events = await _rows(
        session,
        "SELECT site_id, register, category, quantity, unit, status, closed_on, event_date "
        "FROM esg_site_events WHERE site_id = ANY(:ids) AND ("
        "  event_date BETWEEN :s AND :e OR closed_on BETWEEN :s AND :e)",
        {"ids": site_ids, "s": start, "e": end},
    )
    trainings = await _rows(
        session,
        "SELECT site_id, branch, duration_hours, participants FROM esg_trainings "
        "WHERE site_id = ANY(:ids) AND training_date BETWEEN :s AND :e",
        {"ids": site_ids, "s": start, "e": end},
    )
    insp = await _rows(
        session,
        "SELECT site_id, checklist FROM esg_site_inspections "
        "WHERE site_id = ANY(:ids) AND inspected_on BETWEEN :s AND :e",
        {"ids": site_ids, "s": start, "e": end},
    )
    for site in site_ids:
        evs = [e for e in events if e["site_id"] == site]
        in_month = [e for e in evs if start <= e["event_date"] <= end]
        checks = [
            it
            for r in insp
            if r["site_id"] == site
            for it in (
                r["checklist"]
                if isinstance(r["checklist"], list)
                else json.loads(r["checklist"])
            )
        ]
        for i in indicators:
            src, key = i["source"], i["source_key"] or ""
            v: float | None = None
            if src == "data_book" and key in DATA_BOOK_COLUMNS:
                b = books.get(site)
                v = _num(b[key]) if b is not None else None
            elif src == "register":
                reg, _, mod = key.partition(":")
                rows = [e for e in in_month if e["register"] == reg]
                if mod == "closed":
                    v = float(
                        len(
                            [
                                e
                                for e in evs
                                if e["register"] == reg
                                and e["status"] == "closed"
                                and e["closed_on"]
                                and start <= e["closed_on"] <= end
                            ]
                        )
                    )
                elif mod == "near_miss":
                    v = float(
                        len(
                            [e for e in rows if "near" in (e["category"] or "").lower()]
                        )
                    )
                elif mod == "other":
                    v = float(
                        len(
                            [
                                e
                                for e in rows
                                if "near" not in (e["category"] or "").lower()
                            ]
                        )
                    )
                elif mod == "qty":
                    v = float(sum(float(e["quantity"] or 0) for e in rows))
                elif mod:  # a unit, e.g. kg / L
                    v = float(
                        sum(
                            float(e["quantity"] or 0)
                            for e in rows
                            if (e["unit"] or "").lower() == mod.lower()
                        )
                    )
                else:
                    v = float(len(rows))
            elif src == "inspection":
                if key == "count":
                    v = float(len([r for r in insp if r["site_id"] == site]))
                elif key == "pass_rate":
                    answered = [c for c in checks if c.get("result") in ("yes", "no")]
                    v = (
                        round(
                            100
                            * len([c for c in answered if c["result"] == "yes"])
                            / len(answered),
                            1,
                        )
                        if answered
                        else None
                    )
            elif src == "training":
                own = [t for t in trainings if t["site_id"] == site]
                if key == "participants":
                    v = float(sum(t["participants"] for t in own))
                else:
                    v = float(
                        sum(
                            float(t["duration_hours"]) * t["participants"]
                            for t in own
                            if key in ("all", "") or t["branch"] == key
                        )
                    )
            if src != "manual":
                out[site][i["id"]] = v
    return out


async def portal_sites(
    session: AsyncSession, period: str, site_ids: list[uuid.UUID]
) -> list[dict]:
    indicators = await site_indicators(session)
    if not site_ids:
        return []
    vt = await vehicle_types(session, site_ids)
    entries = {
        r["site_id"]: r
        for r in await _rows(
            session,
            "SELECT * FROM esg_site_monthly WHERE site_id = ANY(:ids) AND period = :p",
            {"ids": site_ids, "p": period},
        )
    }
    stored = await _rows(
        session,
        "SELECT v.* , m.site_id FROM esg_site_monthly_values v "
        "JOIN esg_site_monthly m ON m.id = v.monthly_id "
        "WHERE m.site_id = ANY(:ids) AND m.period = :p",
        {"ids": site_ids, "p": period},
    )
    by_site: dict[uuid.UUID, dict[uuid.UUID, Any]] = {}
    for v in stored:
        by_site.setdefault(v["site_id"], {})[v["indicator_id"]] = v
    live = await live_values(session, indicators, site_ids, period)

    out = []
    for site in site_ids:
        e = entries.get(site)
        frozen = e is not None and e["status"] not in EDITABLE
        values = {}
        required = filled = 0
        applicable = []
        for i in indicators:
            if not applies(i, vt.get(site)):
                continue
            applicable.append(str(i["id"]))
            s = by_site.get(site, {}).get(i["id"])
            if i["source"] == "manual" or frozen:
                value = _num(s["actual"]) if s is not None else None
            else:
                value = live[site].get(i["id"])
            values[str(i["id"])] = {
                "value": value,
                "auto": i["source"] in ("register", "inspection", "training"),
                "dataSource": s["data_source"] if s is not None else None,
                "evidenceName": s["evidence_name"] if s is not None else None,
                "hasEvidence": s is not None and s["evidence_key"] is not None,
                "note": s["note"] if s is not None else None,
            }
            if is_required(i, vt.get(site)):
                required += 1
                if value is not None:
                    filled += 1
        out.append(
            {
                "siteId": str(site),
                "vehicleType": vt.get(site),
                "status": e["status"] if e is not None else None,
                "returnReason": e["return_reason"] if e is not None else None,
                "notes": e["notes"] if e is not None else None,
                "updatedAt": e["updated_at"].isoformat() if e is not None else None,
                "updatedByName": (e["updated_by_name"] or e["updated_by_ref"])
                if e
                else None,
                "submittedAt": e["submitted_at"].isoformat()
                if e and e["submitted_at"]
                else None,
                "submittedBy": e["submitted_by_ref"] if e else None,
                "submittedByName": e["submitted_by_name"] if e else None,
                "reviewedAt": e["reviewed_at"].isoformat()
                if e and e["reviewed_at"]
                else None,
                "reviewedBy": e["reviewed_by_ref"] if e else None,
                "reviewedByName": e["reviewed_by_name"] if e else None,
                "approvedAt": e["approved_at"].isoformat()
                if e and e["approved_at"]
                else None,
                "approvedByName": e["approved_by_name"] if e else None,
                "reviewerName": e["reviewer_name"] if e else None,
                "selfApproved": bool(
                    e
                    and e["status"] == "approved"
                    and e["approved_by_ref"]
                    and e["approved_by_ref"] == e["submitted_by_ref"]
                ),
                "values": values,
                "applicable": applicable,
                "required": required,
                "filled": filled,
            }
        )
    return out


@router.get("/data-portal")
async def portal(
    session: Db,
    principal: Can_site_view,
    period: Annotated[str, Query(pattern=PERIOD_PATTERN)],
    site_id: Annotated[uuid.UUID | None, Query(alias="siteId")] = None,
):
    ids = [
        r["id"]
        for r in await _rows(
            session,
            "SELECT id FROM esg_sites WHERE active "
            "AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))"
            + (" AND id = :s" if site_id else "")
            + " ORDER BY name",
            {"s": site_id, "allowed": principal.site_filter()}
            if site_id
            else {"allowed": principal.site_filter()},
        )
    ]
    return {
        "period": period,
        "twoStepReview": await two_step_review(session),
        "indicators": [indicator_json(i) for i in await site_indicators(session)],
        "sites": await portal_sites(session, period, ids),
    }


@router.get("/data-portal/history")
async def history(
    session: Db,
    principal: Can_site_view,
    from_period: Annotated[str, Query(alias="from", pattern=PERIOD_PATTERN)],
    to_period: Annotated[str, Query(alias="to", pattern=PERIOD_PATTERN)],
):
    """Values per site and month keyed by indicator code (snapshot at submit),
    with the month's status — reports use approved months only."""
    rows = await _rows(
        session,
        "SELECT m.site_id, m.period, m.status, d.code, v.actual "
        "FROM esg_site_monthly m JOIN esg_site_monthly_values v ON v.monthly_id = m.id "
        "JOIN indicator_definitions d ON d.id = v.indicator_id "
        "WHERE m.period BETWEEN :f AND :t AND m.site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[]))))",
        {"f": from_period, "t": to_period, "allowed": principal.site_filter()},
    )
    out: dict[str, dict] = {}
    for r in rows:
        k = f"{r['site_id']}|{r['period']}"
        rec = out.setdefault(
            k,
            {
                "siteId": str(r["site_id"]),
                "period": r["period"],
                "status": r["status"],
                "values": {},
            },
        )
        if r["actual"] is not None:
            rec["values"][r["code"]] = float(r["actual"])
    return {"months": list(out.values())}


@router.put("/sites/{site_id}/data-portal/{period}")
async def save(
    site_id: uuid.UUID,
    period: str,
    body: PortalSaveIn,
    session: Db,
    principal: Can_data_enter,
):
    """Save values (draft). A value for a data-book indicator is written to the
    site's data book month; manual values to the portal entry. Data source,
    evidence and note are kept for every indicator."""
    from app.routers.site_monthly import _check_period  # shared rules

    _check_period(period)
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id AND active", {"id": site_id}
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")
    inds = {i["id"]: i for i in await site_indicators(session)}
    unknown = [k for k in body.values if k not in inds]
    if unknown:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "unknown or inactive indicator in values",
        )

    entry = await _row(
        session,
        "INSERT INTO esg_site_monthly (site_id, period, notes, reviewer_name, "
        "  updated_by_ref, updated_by_name) "
        "VALUES (:s, :p, :notes, :reviewer, :ref, :name) "
        "ON CONFLICT (site_id, period) DO UPDATE SET "
        "  notes = COALESCE(EXCLUDED.notes, esg_site_monthly.notes), "
        "  reviewer_name = CASE WHEN :reviewer_set THEN EXCLUDED.reviewer_name "
        "    ELSE esg_site_monthly.reviewer_name END, "
        "  updated_by_ref = EXCLUDED.updated_by_ref, "
        "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now() "
        "WHERE esg_site_monthly.status IN ('draft', 'returned') "
        "RETURNING id, (xmax = 0) AS created",
        {
            "s": site_id,
            "p": period,
            "notes": body.notes,
            "reviewer": (body.reviewer_name or "").strip() or None,
            "reviewer_set": "reviewer_name" in body.model_fields_set,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    if entry is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "this month is already submitted — return it before changing values",
        )

    book: dict[str, Any] = {}
    for iid, cell in body.values.items():
        i = inds[iid]
        fields = cell.model_fields_set
        if "value" in fields:
            v = cell.value
            if v is not None and v < 0:
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_ENTITY,
                    f"{i['name']}: cannot be negative",
                )
            if i["source"] in ("register", "inspection", "training"):
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_ENTITY,
                    f"{i['name']} is counted from the registers — add entries there",
                )
            if i["source"] == "data_book":
                col = i["source_key"]
                if v is not None and col in INT_COLUMNS and v != int(v):
                    raise HTTPException(
                        status.HTTP_422_UNPROCESSABLE_ENTITY,
                        f"{i['name']}: whole number",
                    )
                book[col] = (
                    (int(v) if col in INT_COLUMNS else v) if v is not None else None
                )
        evidence_key = (
            require_uploaded(cell.evidence_key) if "evidence_key" in fields else None
        )
        sets = []
        params: dict[str, Any] = {"mid": entry["id"], "iid": iid}
        if "value" in fields and i["source"] == "manual":
            sets.append("actual")
            params["actual"] = cell.value
        if "data_source" in fields:
            sets.append("data_source")
            params["data_source"] = (cell.data_source or "").strip() or None
        if "evidence_key" in fields:
            sets += ["evidence_key", "evidence_name"]
            params["evidence_key"] = evidence_key
            params["evidence_name"] = (
                ((cell.evidence_name or "").strip() or None) if evidence_key else None
            )
        if "note" in fields:
            sets.append("note")
            params["note"] = (cell.note or "").strip() or None
        if sets:
            cols = ", ".join(sets)
            vals = ", ".join(f":{c}" for c in sets)
            upd = ", ".join(f"{c} = EXCLUDED.{c}" for c in sets)
            await session.execute(
                text(
                    f"INSERT INTO esg_site_monthly_values (monthly_id, indicator_id, {cols}) "
                    f"VALUES (:mid, :iid, {vals}) "
                    f"ON CONFLICT (monthly_id, indicator_id) DO UPDATE SET {upd}"
                ),
                params,
            )

    if book:
        start, _ = month_bounds(period)
        locked = await _row(
            session,
            "SELECT status FROM esg_site_monitoring WHERE site_id = :s AND period = :p",
            {"s": site_id, "p": start},
        )
        if locked is not None and locked["status"] == "submitted":
            # Submitted in Monitoring before the portal — reopen it for editing.
            await session.execute(
                text(
                    "UPDATE esg_site_monitoring SET status = 'draft', submitted_at = NULL, "
                    "  submitted_by_name = NULL WHERE site_id = :s AND period = :p"
                ),
                {"s": site_id, "p": start},
            )
        cols = list(book)
        await session.execute(
            text(
                f"INSERT INTO esg_site_monitoring (site_id, period, {', '.join(cols)}, "
                "  created_by_ref, created_by_name, updated_by_name) "
                f"VALUES (:s, :p, {', '.join(':' + c for c in cols)}, :ref, :name, :name) "
                "ON CONFLICT (site_id, period) DO UPDATE SET "
                + ", ".join(f"{c} = EXCLUDED.{c}" for c in cols)
                + ", source = 'entry', energy_estimated = false, import_id = NULL, "
                "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now()"
            ),
            {
                **book,
                "s": site_id,
                "p": start,
                "ref": principal.username,
                "name": principal.display_name,
            },
        )

    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_site_monthly",
        record_id=entry["id"],
        action="create" if entry["created"] else "update",
    )
    await session.commit()
    return (await portal_sites(session, period, [site_id]))[0]


@router.get("/sites/{site_id}/data-portal/{period}/evidence/{indicator_id}")
async def evidence(
    site_id: uuid.UUID,
    period: str,
    indicator_id: uuid.UUID,
    session: Db,
    principal: Can_site_view,
):
    r = await _row(
        session,
        "SELECT v.evidence_key, v.evidence_name FROM esg_site_monthly_values v "
        "JOIN esg_site_monthly m ON m.id = v.monthly_id "
        "WHERE m.site_id = :s AND m.period = :p AND v.indicator_id = :i",
        {"s": site_id, "p": period, "i": indicator_id},
    )
    if r is None or r["evidence_key"] is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no evidence for this value")
    return {
        "downloadUrl": presign_download(r["evidence_key"])["download_url"],
        "fileName": r["evidence_name"],
    }


async def snapshot(
    session: AsyncSession, monthly_id: uuid.UUID, site_id: uuid.UUID, period: str
):
    """Freeze the data-book / register / inspection values at submit."""
    indicators = [i for i in await site_indicators(session) if i["source"] != "manual"]
    live = (await live_values(session, indicators, [site_id], period))[site_id]
    for i in indicators:
        await session.execute(
            text(
                "INSERT INTO esg_site_monthly_values (monthly_id, indicator_id, actual) "
                "VALUES (:m, :i, :v) "
                "ON CONFLICT (monthly_id, indicator_id) DO UPDATE SET actual = EXCLUDED.actual"
            ),
            {"m": monthly_id, "i": i["id"], "v": live.get(i["id"])},
        )


async def missing_required(
    session: AsyncSession, site_id: uuid.UUID, period: str
) -> list[str]:
    site = (await portal_sites(session, period, [site_id]))[0]
    inds = {str(i["id"]): i for i in await site_indicators(session)}
    vt = site["vehicleType"]
    return [
        inds[k]["name"]
        for k, cell in site["values"].items()
        if is_required(inds[k], vt) and cell["value"] is None
    ]


__all__ = ["router", "snapshot", "missing_required", "month_bounds", "Decimal"]
