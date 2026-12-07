"""Monitoring per site / depot — flow points 6A and 6B, between implementation
and the "risk category reduced?" gate (migration 0010).

    6A  monthly EHS inspection   /sites/{id}/inspections
        A checklist item answered "no" raises a MONITORING finding in the risk
        register (score from its risk level), so what the inspection finds
        feeds the suggested category and the risk review.
    6B  monthly data book        /sites/{id}/data-book/{YYYY-MM}
        registers                /sites/{id}/events
        factors (Setup)          /monitoring-factors

Diesel saved, CO2 avoided, NOx/SO2/PM, trees and Scope-2 CO2 are derived on
read from the factors (the user's TMPL-ESG data book formulas) — never stored.
Project / company totals are rolled up by the client from the site rows.

Phase 1: the ESG Admin enters everything (permission lifecycle.edit).
Paths avoid the legacy /monitoring prefix. JSON is camelCase.
"""

from __future__ import annotations

import datetime as dt
import json
import re
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.schemas.site_monitoring import (
    EventIn,
    EventPatch,
    FactorIn,
    ImportIn,
    InspectionIn,
    MonthIn,
    ProfileIn,
    SePlanIn,
    SettingsIn,
)
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["site-monitoring"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_edit = Annotated[Principal, Depends(require_permission("lifecycle.edit"))]
# Recording site monitoring (inspections, events, training, data book): site staff.
Can_record = Annotated[Principal, Depends(require_permission("monitoring.record"))]

# Registers tracked to closure; the others are plain logs.
TRACKED = {"grievance", "incident"}
# Inspection risk level → likelihood × severity of the finding it raises.
RISK_SCORE = {"low": (2, 2), "medium": (3, 3), "high": (4, 4)}
PERIOD_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
MONTH_FIELDS = (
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
)


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


def _num(v: Any) -> float | None:
    return float(v) if v is not None else None


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


async def _site_or_404(session: AsyncSession, site_id: uuid.UUID) -> None:
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id AND active", {"id": site_id}
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")


async def _audit(session, principal, record_type, rid, action, new=None, reason=None):
    await write_audit_trail(
        session,
        principal=principal,
        record_type=record_type,
        record_id=rid,
        action=action,
        new_status=new,
        reason=reason,
    )


def _period(p: str) -> dt.date:
    if not PERIOD_RE.match(p):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "period is YYYY-MM")
    d = dt.date(int(p[:4]), int(p[5:]), 1)
    if d > dt.date.today().replace(day=1):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "a future month cannot be entered"
        )
    return d


# ------------------------------- factors ----------------------------------


async def factors(session: AsyncSession) -> dict[str, float]:
    rows = await _rows(session, "SELECT key, value FROM esg_monitoring_factors")
    return {r["key"]: float(r["value"]) for r in rows}


async def site_context(
    session: AsyncSession, site_ids: list[uuid.UUID] | None = None
) -> dict[uuid.UUID, dict]:
    """Per site: the grid factor to apply and the assumed kWh per vehicle."""
    f = await factors(session)
    method = await _row(
        session, "SELECT value FROM esg_monitoring_settings WHERE key = 'grid_method'"
    )
    regional = method is not None and method["value"] == "regional"
    rows = await _rows(
        session,
        "SELECT site_id, grid_region, assumed_kwh_per_vehicle FROM esg_site_monitoring_profile"
        + (" WHERE site_id = ANY(:ids)" if site_ids is not None else ""),
        {"ids": site_ids} if site_ids is not None else {},
    )
    out = {}
    for r in rows:
        ef = f["grid_ef"]
        if regional and r["grid_region"] in ("western", "north_eastern"):
            ef = f.get(f"grid_ef_{r['grid_region']}", ef)
        out[r["site_id"]] = {"ef": ef, "assumed": _num(r["assumed_kwh_per_vehicle"])}
    return out


def derive(m: dict, f: dict[str, float], ctx: dict | None = None) -> dict:
    """The data book formulas (TMPL-ESG sheet TMBPL) + Scope-2 CO2.
    Net CO2 emitted = CO2 emitted (Scope 2, grid electricity) − CO2 avoided
    (diesel the EVs replaced); negative = the fleet avoids more than it emits.
    No metered energy but an assumed kWh per vehicle → vehicles × assumed
    (estimated, as the workbook does for the pre-metering months)."""
    ctx = ctx or {}
    km = _num(m["run_km"])
    kwh = _num(m["energy_kwh"])
    estimated = bool(m.get("energy_estimated"))
    if kwh is None and ctx.get("assumed") and m["vehicle_count"] is not None:
        kwh = m["vehicle_count"] * ctx["assumed"]
        estimated = True
    ef = ctx.get("ef", f["grid_ef"])
    diesel = km / f["km_per_litre"] if km is not None else None
    co2 = diesel * f["co2_per_litre"] / 1000 if diesel is not None else None
    pm25 = km * f["pm25_per_km"] if km is not None else None
    mwh = kwh / 1000 if kwh is not None else None
    emitted = mwh * ef if mwh is not None else None
    return {
        "energyKwhUsed": kwh,
        "energyEstimated": estimated,
        "gridFactor": ef,
        "energyMwh": mwh,
        "dieselSavedLitres": diesel,
        "co2AvoidedT": co2,
        "noxKg": diesel * f["nox_per_litre"] if diesel is not None else None,
        "so2Kg": diesel * f["so2_per_litre"] if diesel is not None else None,
        "pm25Kg": pm25,
        "pm10Kg": pm25 / f["pm25_share"] if pm25 is not None else None,
        "treesEquivalent": co2 * f["trees_per_tco2"] if co2 is not None else None,
        "co2EmittedT": emitted,
        "netCo2EmittedT": (
            emitted - co2 if co2 is not None and emitted is not None else None
        ),
    }


def _month_json(r, f: dict[str, float], ctx: dict | None = None) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "period": r["period"].isoformat()[:7],
        "vehicleCount": r["vehicle_count"],
        "runKm": _num(r["run_km"]),
        "energyKwh": _num(r["energy_kwh"]),
        "passengerCount": r["passenger_count"],
        "waterLitres": _num(r["water_litres"]),
        "drinkingWaterLitres": _num(r["drinking_water_litres"]),
        "washWaterLitres": _num(r["wash_water_litres"]),
        "recycledWaterLitres": _num(r["recycled_water_litres"]),
        "tonnageMt": _num(r["tonnage_mt"]),
        "teuCount": _num(r["teu_count"]),
        "drinkingPeople": r["drinking_people"],
        "sludgeKg": _num(r["sludge_kg"]),
        "dieselLitres": _num(r["diesel_litres"]),
        "groundwaterLitres": _num(r["groundwater_litres"]),
        "renewableKwh": _num(r["renewable_kwh"]),
        "energyEstimated": r["energy_estimated"],
        "source": r["source"],
        "notes": r["notes"],
        "status": r["status"],
        "submittedAt": _iso(r["submitted_at"]),
        "submittedByName": r["submitted_by_name"],
        "updatedAt": _iso(r["updated_at"]),
        "updatedByName": r["updated_by_name"],
        "derived": derive(r, f, (ctx or {}).get(r["site_id"])),
    }


@router.get("/monitoring-factors")
async def list_factors(session: Db, principal: Can_site_view):
    rows = await _rows(
        session, "SELECT * FROM esg_monitoring_factors ORDER BY sort_order, key"
    )
    return {
        "factors": [
            {
                "key": r["key"],
                "label": r["label"],
                "unit": r["unit"],
                "value": float(r["value"]),
                "note": r["note"],
                "updatedAt": _iso(r["updated_at"]),
                "updatedByName": r["updated_by_name"],
            }
            for r in rows
        ]
    }


@router.put("/monitoring-factors/{key}")
async def set_factor(key: str, body: FactorIn, session: Db, principal: Can_edit):
    r = await _row(
        session,
        "UPDATE esg_monitoring_factors SET value = :v, "
        "  note = coalesce(:note, note), updated_by_name = :name, updated_at = now() "
        "WHERE key = :k RETURNING key",
        {"v": body.value, "note": body.note, "name": principal.display_name, "k": key},
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "factor not found")
    await session.commit()
    return await list_factors(session, principal)


# ------------------------------- data book --------------------------------


@router.get("/data-book")
async def all_months(session: Db, principal: Can_site_view):
    f = await factors(session)
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_monitoring "
        "WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) ORDER BY period, site_id",
        {"allowed": principal.site_filter()},
    )
    ctx = await site_context(session)
    return {"months": [_month_json(r, f, ctx) for r in rows]}


@router.get("/sites/{site_id}/data-book")
async def site_months(site_id: uuid.UUID, session: Db, principal: Can_site_view):
    f = await factors(session)
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_monitoring WHERE site_id = :s ORDER BY period DESC",
        {"s": site_id},
    )
    ctx = await site_context(session, [site_id])
    return {"months": [_month_json(r, f, ctx) for r in rows]}


@router.put("/sites/{site_id}/data-book/{period}")
async def save_month(
    site_id: uuid.UUID, period: str, body: MonthIn, session: Db, principal: Can_record
):
    """Save (draft) or submit one month. A submitted month is locked —
    reopen it to correct a figure."""
    await _site_or_404(session, site_id)
    p = _period(period)
    current = await _row(
        session,
        "SELECT status FROM esg_site_monitoring WHERE site_id = :s AND period = :p",
        {"s": site_id, "p": p},
    )
    if current is not None and current["status"] == "submitted":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "this month is submitted — reopen it to edit"
        )
    portal = await _row(
        session,
        "SELECT status FROM esg_site_monthly WHERE site_id = :s AND period = :p",
        {"s": site_id, "p": period},
    )
    if portal is not None and portal["status"] in ("submitted", "reviewed", "approved"):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"this month is {portal['status']} in the Data portal — return it there to edit",
        )
    values = {k: getattr(body, k) for k in MONTH_FIELDS}
    if body.submit and all(v is None for v in values.values()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "enter at least one figure to submit"
        )
    params = {
        **values,
        "s": site_id,
        "p": p,
        "notes": (body.notes or "").strip() or None,
        "status": "submitted" if body.submit else "draft",
        "ref": principal.username,
        "name": principal.display_name,
    }
    cols = ", ".join(MONTH_FIELDS)
    vals = ", ".join(f":{k}" for k in MONTH_FIELDS)
    sets = ", ".join(f"{k} = EXCLUDED.{k}" for k in MONTH_FIELDS)
    r = await _row(
        session,
        f"INSERT INTO esg_site_monitoring (site_id, period, {cols}, notes, status, "
        "  submitted_by_name, submitted_at, created_by_ref, created_by_name, updated_by_name) "
        f"VALUES (:s, :p, {vals}, :notes, :status, "
        "  CASE WHEN :status = 'submitted' THEN :name END, "
        "  CASE WHEN :status = 'submitted' THEN now() END, :ref, :name, :name) "
        f"ON CONFLICT (site_id, period) DO UPDATE SET {sets}, notes = EXCLUDED.notes, "
        "  status = EXCLUDED.status, submitted_by_name = EXCLUDED.submitted_by_name, "
        "  source = 'entry', energy_estimated = false, import_id = NULL, "
        "  submitted_at = EXCLUDED.submitted_at, updated_by_name = EXCLUDED.updated_by_name, "
        "  updated_at = now() "
        "RETURNING *",
        params,
    )
    if body.submit:
        await _audit(
            session, principal, "esg_site_monitoring", r["id"], "submit", new=period
        )
    await session.commit()
    return _month_json(
        r, await factors(session), await site_context(session, [site_id])
    )


@router.post("/sites/{site_id}/data-book/{period}/reopen")
async def reopen_month(
    site_id: uuid.UUID, period: str, session: Db, principal: Can_edit
):
    p = _period(period)
    r = await _row(
        session,
        "UPDATE esg_site_monitoring SET status = 'draft', submitted_at = NULL, "
        "  submitted_by_name = NULL, import_id = NULL, updated_by_name = :name, "
        "  updated_at = now() "
        "WHERE site_id = :s AND period = :p AND status = 'submitted' RETURNING *",
        {"s": site_id, "p": p, "name": principal.display_name},
    )
    if r is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "no submitted month to reopen")
    await _audit(
        session, principal, "esg_site_monitoring", r["id"], "reopen", new=period
    )
    await session.commit()
    return _month_json(
        r, await factors(session), await site_context(session, [site_id])
    )


# --------------------------- project details --------------------------------


def _profile_json(r) -> dict:
    return {
        "siteId": str(r["site_id"]),
        "dataBookCode": r["data_book_code"],
        "segment": r["segment"],
        "vehicleType": r["vehicle_type"],
        "state": r["state"],
        "cityTier": r["city_tier"],
        "gridRegion": r["grid_region"],
        "assumedKwhPerVehicle": _num(r["assumed_kwh_per_vehicle"]),
        "locationNote": r["location_note"],
        "client": r["client"],
        "updatedAt": _iso(r["updated_at"]),
        "updatedByName": r["updated_by_name"],
    }


@router.get("/monitoring-profiles")
async def list_profiles(session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_monitoring_profile "
        "WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[]))))",
        {"allowed": principal.site_filter()},
    )
    return {"profiles": [_profile_json(r) for r in rows]}


@router.put("/sites/{site_id}/monitoring-profile")
async def set_profile(
    site_id: uuid.UUID, body: ProfileIn, session: Db, principal: Can_edit
):
    await _site_or_404(session, site_id)
    code = (body.data_book_code or "").strip() or None
    if code and await _row(
        session,
        "SELECT 1 FROM esg_site_monitoring_profile "
        "WHERE lower(data_book_code) = lower(:c) AND site_id <> :s",
        {"c": code, "s": site_id},
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"data book code '{code}' is already used by another site",
        )
    r = await _row(
        session,
        "INSERT INTO esg_site_monitoring_profile (site_id, data_book_code, segment, "
        "  vehicle_type, state, city_tier, grid_region, assumed_kwh_per_vehicle, "
        "  location_note, client, updated_by_name) "
        "VALUES (:s, :code, :seg, :vt, :state, :tier, :grid, :kwh, :note, :client, :name) "
        "ON CONFLICT (site_id) DO UPDATE SET data_book_code = EXCLUDED.data_book_code, "
        "  segment = EXCLUDED.segment, vehicle_type = EXCLUDED.vehicle_type, "
        "  state = EXCLUDED.state, city_tier = EXCLUDED.city_tier, "
        "  grid_region = EXCLUDED.grid_region, "
        "  assumed_kwh_per_vehicle = EXCLUDED.assumed_kwh_per_vehicle, "
        "  location_note = EXCLUDED.location_note, client = EXCLUDED.client, "
        "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now() "
        "RETURNING *",
        {
            "s": site_id,
            "code": code,
            "seg": body.segment,
            "vt": body.vehicle_type,
            "state": (body.state or "").strip() or None,
            "tier": body.city_tier,
            "grid": body.grid_region,
            "kwh": body.assumed_kwh_per_vehicle,
            "note": (body.location_note or "").strip() or None,
            "client": (body.client or "").strip() or None,
            "name": principal.display_name,
        },
    )
    await session.commit()
    return _profile_json(r)


@router.get("/monitoring-settings")
async def get_settings(session: Db, principal: Can_site_view):
    rows = await _rows(session, "SELECT key, value FROM esg_monitoring_settings")
    v = {r["key"]: r["value"] for r in rows}
    return {"gridMethod": v.get("grid_method", "all_india")}


@router.put("/monitoring-settings")
async def put_settings(body: SettingsIn, session: Db, principal: Can_edit):
    await session.execute(
        text(
            "UPDATE esg_monitoring_settings SET value = :v, updated_by_name = :n, "
            "  updated_at = now() WHERE key = 'grid_method'"
        ),
        {"v": body.grid_method, "n": principal.display_name},
    )
    await session.commit()
    return {"gridMethod": body.grid_method}


# ------------------------------- import -------------------------------------

IMPORT_FIELDS = (
    "vehicle_count",
    "run_km",
    "energy_kwh",
    "passenger_count",
    "tonnage_mt",
    "teu_count",
)


@router.post("/sites/{site_id}/data-book/import")
async def import_months(
    site_id: uuid.UUID, body: ImportIn, session: Db, principal: Can_edit
):
    """History from the TMPL-ESG workbook. Each month is saved as submitted
    (source 'import'). A month already submitted is skipped unless overwrite;
    a draft is replaced. Water and notes typed in are kept."""
    await _site_or_404(session, site_id)
    periods = [r.period for r in body.rows]
    if len(set(periods)) != len(periods):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "a month appears twice in the import"
        )
    existing = {
        r["period"].isoformat()[:7]: r["status"]
        for r in await _rows(
            session,
            "SELECT period, status FROM esg_site_monitoring WHERE site_id = :s",
            {"s": site_id},
        )
    }
    added = updated = skipped = 0
    who = {"ref": principal.username, "name": principal.display_name}
    note = f"Imported from {body.source_name}" if body.source_name else "Imported"
    for row in body.rows:
        p = _period(row.period)
        st = existing.get(row.period)
        if st == "submitted" and not body.overwrite:
            skipped += 1
            continue
        vals = {k: getattr(row, k) for k in IMPORT_FIELDS}
        if all(v is None for v in vals.values()):
            skipped += 1
            continue
        cols = ", ".join(IMPORT_FIELDS)
        place = ", ".join(f":{k}" for k in IMPORT_FIELDS)
        sets = ", ".join(f"{k} = EXCLUDED.{k}" for k in IMPORT_FIELDS)
        await session.execute(
            text(
                f"INSERT INTO esg_site_monitoring (site_id, period, {cols}, energy_estimated, "
                "  source, notes, status, submitted_by_name, submitted_at, created_by_ref, "
                "  created_by_name, updated_by_name) "
                f"VALUES (:s, :p, {place}, :est, 'import', :note, 'submitted', :name, now(), "
                "  :ref, :name, :name) "
                f"ON CONFLICT (site_id, period) DO UPDATE SET {sets}, "
                "  energy_estimated = EXCLUDED.energy_estimated, source = 'import', "
                "  notes = coalesce(esg_site_monitoring.notes, EXCLUDED.notes), "
                "  status = 'submitted', submitted_by_name = EXCLUDED.submitted_by_name, "
                "  submitted_at = now(), updated_by_name = EXCLUDED.updated_by_name, "
                "  import_id = NULL, updated_at = now()"
            ),
            {
                **vals,
                "s": site_id,
                "p": p,
                "est": row.energy_estimated,
                "note": note,
                **who,
            },
        )
        if st is None:
            added += 1
        else:
            updated += 1
    await _audit(
        session,
        principal,
        "esg_site_monitoring",
        site_id,
        "import",
        reason=f"{added} added, {updated} replaced, {skipped} skipped"
        + (f" from {body.source_name}" if body.source_name else ""),
    )
    await session.commit()
    return {"added": added, "updated": updated, "skipped": skipped}


# ------------------------------- registers --------------------------------


def _event_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "register": r["register"],
        "eventDate": r["event_date"].isoformat(),
        "category": r["category"],
        "description": r["description"],
        "quantity": _num(r["quantity"]),
        "unit": r["unit"],
        "person": r["person"],
        "actionTaken": r["action_taken"],
        "status": r["status"],
        "closedOn": _iso(r["closed_on"]),
        "findingId": str(r["finding_id"]) if r["finding_id"] else None,
        "details": r["details"]
        if isinstance(r["details"], dict)
        else json.loads(r["details"] or "{}"),
        "nextDue": _iso(r["next_due"]),
        "createdAt": _iso(r["created_at"]),
        "createdByName": r["created_by_name"] or r["created_by_ref"],
    }


@router.get("/site-events")
async def all_events(session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_events "
        "WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) "
        "ORDER BY event_date DESC, created_at DESC",
        {"allowed": principal.site_filter()},
    )
    return {"events": [_event_json(r) for r in rows]}


@router.get("/sites/{site_id}/events")
async def site_events(site_id: uuid.UUID, session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_events WHERE site_id = :s "
        "ORDER BY event_date DESC, created_at DESC",
        {"s": site_id},
    )
    return {"events": [_event_json(r) for r in rows]}


@router.post("/sites/{site_id}/events", status_code=status.HTTP_201_CREATED)
async def add_event(
    site_id: uuid.UUID, body: EventIn, session: Db, principal: Can_record
):
    await _site_or_404(session, site_id)
    if body.event_date > dt.date.today():
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "the date cannot be in the future"
        )
    r = await _row(
        session,
        "INSERT INTO esg_site_events (site_id, register, event_date, category, description, "
        "  quantity, unit, person, action_taken, status, details, next_due, "
        "  created_by_ref, created_by_name) "
        "VALUES (:s, :reg, :d, :cat, :desc, :q, :unit, :person, :act, :st, "
        "  CAST(:details AS jsonb), :due, :ref, :name) "
        "RETURNING *",
        {
            "s": site_id,
            "reg": body.register,
            "d": body.event_date,
            "cat": body.category.strip(),
            "desc": (body.description or "").strip() or None,
            "q": body.quantity,
            "unit": (body.unit or "").strip() or None,
            "person": (body.person or "").strip() or None,
            "act": (body.action_taken or "").strip() or None,
            "st": "open" if body.register in TRACKED else "logged",
            "details": json.dumps(
                {k: v.strip() for k, v in body.details.items() if v and v.strip()}
            ),
            "due": body.next_due,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await _audit(
        session, principal, "esg_site_events", r["id"], "create", new=body.register
    )
    await session.commit()
    return _event_json(r)


@router.patch("/site-events/{event_id}")
async def edit_event(
    event_id: uuid.UUID, body: EventPatch, session: Db, principal: Can_record
):
    cur = await _row(
        session,
        "SELECT * FROM esg_site_events WHERE id = :id "
        "AND site_id IN (SELECT id FROM esg_sites WHERE active)",
        {"id": event_id},
    )
    if cur is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "entry not found")
    fields = body.model_dump(exclude_unset=True)
    new_status = fields.get("status", cur["status"])
    if "status" in fields and cur["register"] not in TRACKED:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "only grievances and incidents are tracked to closure",
        )
    action = (fields.get("action_taken") or cur["action_taken"] or "").strip()
    closed_on = fields.get("closed_on") or cur["closed_on"]
    if new_status == "closed":
        if not action:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "record the action taken / resolution before closing",
            )
        closed_on = closed_on or dt.date.today()
    else:
        closed_on = None
    finding = fields.get("finding_id", cur["finding_id"])
    if "finding_id" in fields and finding is not None:
        if not await _row(
            session,
            "SELECT 1 FROM esg_site_findings WHERE id = :f AND site_id = :s",
            {"f": finding, "s": cur["site_id"]},
        ):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "finding is not on this site"
            )
    details = (
        cur["details"]
        if isinstance(cur["details"], dict)
        else json.loads(cur["details"] or "{}")
    )
    if fields.get("details") is not None:
        details = {
            k: v.strip() for k, v in fields["details"].items() if v and v.strip()
        }
    r = await _row(
        session,
        "UPDATE esg_site_events SET status = :st, closed_on = :c, action_taken = :a, "
        "  finding_id = :f, details = CAST(:details AS jsonb), next_due = :due, "
        "  import_id = NULL "
        "WHERE id = :id RETURNING *",
        {
            "st": new_status,
            "c": closed_on,
            "a": action or None,
            "f": finding,
            "details": json.dumps(details),
            "due": fields["next_due"] if "next_due" in fields else cur["next_due"],
            "id": event_id,
        },
    )
    if new_status != cur["status"]:
        await _audit(
            session, principal, "esg_site_events", event_id, "status", new=new_status
        )
    await session.commit()
    return _event_json(r)


@router.delete("/site-events/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_event(event_id: uuid.UUID, session: Db, principal: Can_record):
    r = await _row(
        session,
        "DELETE FROM esg_site_events WHERE id = :id AND status <> 'closed' RETURNING id",
        {"id": event_id},
    )
    if r is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "entry not found, or closed (closed entries stay)"
        )
    await _audit(session, principal, "esg_site_events", event_id, "delete")
    await session.commit()


# ------------------------- annual SE tracker --------------------------------


def _se_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "fy": r["fy"],
        "activity": r["activity"],
        "plannedMonths": list(r["planned_months"] or []),
        "doneMonths": list(r["done_months"] or []),
        "notes": r["notes"],
        "updatedAt": _iso(r["updated_at"]),
        "updatedByName": r["updated_by_name"],
    }


@router.get("/se-plan")
async def list_se_plan(session: Db, principal: Can_site_view, fy: int):
    rows = await _rows(
        session,
        "SELECT * FROM esg_se_plan WHERE fy = :fy "
        "AND site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) ORDER BY activity",
        {"fy": fy, "allowed": principal.site_filter()},
    )
    return {"activities": [_se_json(r) for r in rows]}


@router.put("/se-plan")
async def save_se_plan(body: SePlanIn, session: Db, principal: Can_edit):
    """Create or update one activity (planned / completed months 1-12)."""
    await _site_or_404(session, body.site_id)
    for m in body.planned_months + body.done_months:
        if not 1 <= m <= 12:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "months are 1-12")
    r = await _row(
        session,
        "INSERT INTO esg_se_plan (site_id, fy, activity, planned_months, done_months, notes, "
        "  updated_by_name) VALUES (:s, :fy, :a, :p, :d, :n, :name) "
        "ON CONFLICT (site_id, fy, activity) DO UPDATE SET planned_months = EXCLUDED.planned_months, "
        "  done_months = EXCLUDED.done_months, notes = EXCLUDED.notes, import_id = NULL, "
        "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now() RETURNING *",
        {
            "s": body.site_id,
            "fy": body.fy,
            "a": body.activity.strip(),
            "p": sorted(set(body.planned_months)),
            "d": sorted(set(body.done_months)),
            "n": (body.notes or "").strip() or None,
            "name": principal.display_name,
        },
    )
    await session.commit()
    return _se_json(r)


@router.delete("/se-plan/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_se_plan(plan_id: uuid.UUID, session: Db, principal: Can_edit):
    await session.execute(
        text("DELETE FROM esg_se_plan WHERE id = :id"), {"id": plan_id}
    )
    await session.commit()


# ------------------------------- inspections ------------------------------

PS_BY_CATEGORY = {
    "environment": "PS3",
    "waste": "PS3",
    "community": "PS4",
    "fire": "PS4",
}


def _inspection_json(r) -> dict:
    items = (
        r["checklist"]
        if isinstance(r["checklist"], list)
        else json.loads(r["checklist"])
    )
    failed = [i for i in items if i.get("result") == "no"]
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "inspectedOn": r["inspected_on"].isoformat(),
        "inspectorName": r["inspector_name"],
        "checklist": items,
        "observations": r["observations"],
        "documentName": r["document_name"],
        "hasDocument": r["document_key"] is not None,
        "checked": len([i for i in items if i.get("result") != "na"]),
        "failed": len(failed),
        "highRisk": len([i for i in failed if i.get("risk") == "high"]),
        "createdAt": _iso(r["created_at"]),
        "createdByName": r["created_by_name"] or r["created_by_ref"],
    }


@router.get("/inspections")
async def all_inspections(session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_inspections "
        "WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) "
        "ORDER BY inspected_on DESC, created_at DESC",
        {"allowed": principal.site_filter()},
    )
    return {"inspections": [_inspection_json(r) for r in rows]}


@router.get("/sites/{site_id}/inspections")
async def site_inspections(site_id: uuid.UUID, session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_site_inspections WHERE site_id = :s "
        "ORDER BY inspected_on DESC, created_at DESC",
        {"s": site_id},
    )
    return {"inspections": [_inspection_json(r) for r in rows]}


@router.post("/sites/{site_id}/inspections", status_code=status.HTTP_201_CREATED)
async def add_inspection(
    site_id: uuid.UUID, body: InspectionIn, session: Db, principal: Can_record
):
    """Record a site EHS inspection. Every item answered "no" needs a risk
    level and raises an open monitoring finding (gap) in the risk register."""
    await _site_or_404(session, site_id)
    if body.inspected_on > dt.date.today():
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "the date cannot be in the future"
        )
    for it in body.checklist:
        if it.result == "na" and len((it.remark or "").strip()) < 3:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"'{it.label}': say why it does not apply (N/A needs a reason)",
            )
        if it.result == "no" and (it.risk is None or not (it.remark or "").strip()):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"'{it.label}': a failed item needs an observation and a risk level",
            )
    doc_key = require_uploaded(body.document_key)
    items: list[dict] = []
    raised = 0
    for it in body.checklist:
        d = it.model_dump(by_alias=True)
        if it.result == "no":
            lik, sev = RISK_SCORE[it.risk]  # type: ignore[index]
            f = await _row(
                session,
                "INSERT INTO esg_site_findings (site_id, source, ps_area, title, description, "
                "  result, kind, likelihood, severity, mitigation, created_by_ref, created_by_name) "
                "VALUES (:s, 'monitoring', :ps, :title, :desc, 'gap', 'gap', :l, :sv, :mit, "
                "  :ref, :name) RETURNING id",
                {
                    "s": site_id,
                    "ps": it.ps_area or PS_BY_CATEGORY.get(it.category.lower(), "PS2"),
                    "title": f"Inspection {body.inspected_on.isoformat()}: {it.label}"[
                        :300
                    ],
                    "desc": it.remark.strip() if it.remark else None,
                    "l": lik,
                    "sv": sev,
                    "mit": (it.corrective_action or "").strip() or None,
                    "ref": principal.username,
                    "name": principal.display_name,
                },
            )
            d["findingId"] = str(f["id"])
            raised += 1
        items.append(d)
    r = await _row(
        session,
        "INSERT INTO esg_site_inspections (site_id, inspected_on, inspector_name, checklist, "
        "  observations, document_name, document_key, created_by_ref, created_by_name) "
        "VALUES (:s, :d, :who, CAST(:items AS jsonb), :obs, :dn, :dk, :ref, :name) RETURNING *",
        {
            "s": site_id,
            "d": body.inspected_on,
            "who": body.inspector_name.strip(),
            "items": json.dumps(items),
            "obs": (body.observations or "").strip() or None,
            "dn": ((body.document_name or "").strip() or None) if doc_key else None,
            "dk": doc_key,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await _audit(
        session,
        principal,
        "esg_site_inspections",
        r["id"],
        "create",
        reason=f"{raised} failed item(s) raised as findings",
    )
    await session.commit()
    return _inspection_json(r)


@router.get("/inspections/{inspection_id}/download")
async def download_inspection(
    inspection_id: uuid.UUID, session: Db, principal: Can_site_view
):
    r = await _row(
        session,
        "SELECT document_name, document_key FROM esg_site_inspections WHERE id = :id",
        {"id": inspection_id},
    )
    if r is None or r["document_key"] is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no file for this inspection")
    return {
        "downloadUrl": presign_download(r["document_key"])["download_url"],
        "fileName": r["document_name"],
    }


# ------------------------------- summary ----------------------------------


async def monitoring_summary(
    session: AsyncSession, site_ids: list[uuid.UUID], since: dict[uuid.UUID, Any]
) -> dict[uuid.UUID, dict]:
    """Per site, for the lifecycle and the gate. `since` = when implementation
    was last completed (only evidence after it counts for the risk review)."""
    out: dict[uuid.UUID, dict] = {
        s: {
            "months": 0,
            "submittedMonths": 0,
            "lastPeriod": None,
            "monthsSinceImplementation": 0,
            "inspections": 0,
            "lastInspection": None,
            "inspectionsSinceImplementation": 0,
            "openEvents": 0,
            "openMonitoringGaps": 0,
        }
        for s in site_ids
    }
    if not site_ids:
        return out
    for r in await _rows(
        session,
        "SELECT site_id, period, status FROM esg_site_monitoring WHERE site_id = ANY(:ids)",
        {"ids": site_ids},
    ):
        o = out[r["site_id"]]
        o["months"] += 1
        if r["status"] == "submitted":
            o["submittedMonths"] += 1
            p = r["period"].isoformat()[:7]
            o["lastPeriod"] = max(o["lastPeriod"] or p, p)
            s = since.get(r["site_id"])
            if s is not None and r["period"] >= s.date().replace(day=1):
                o["monthsSinceImplementation"] += 1
    for r in await _rows(
        session,
        "SELECT site_id, inspected_on FROM esg_site_inspections WHERE site_id = ANY(:ids)",
        {"ids": site_ids},
    ):
        o = out[r["site_id"]]
        o["inspections"] += 1
        d = r["inspected_on"].isoformat()
        o["lastInspection"] = max(o["lastInspection"] or d, d)
        s = since.get(r["site_id"])
        if s is not None and r["inspected_on"] >= s.date():
            o["inspectionsSinceImplementation"] += 1
    for r in await _rows(
        session,
        "SELECT site_id, count(*) AS n FROM esg_site_events "
        "WHERE site_id = ANY(:ids) AND status = 'open' GROUP BY site_id",
        {"ids": site_ids},
    ):
        out[r["site_id"]]["openEvents"] = r["n"]
    for r in await _rows(
        session,
        "SELECT site_id, count(*) AS n FROM esg_site_findings WHERE site_id = ANY(:ids) "
        "AND source = 'monitoring' AND result = 'gap' AND status = 'open' GROUP BY site_id",
        {"ids": site_ids},
    ):
        out[r["site_id"]]["openMonitoringGaps"] = r["n"]
    return out
