"""Monitoring → Import: the site meta data Excel templates, with a log.

    POST /sites/{id}/imports      save one site's rows from one file (one transaction)
    GET  /imports                 the log — who imported which file, when, for which site
    GET  /imports/{id}/download   the original file
    POST /imports/{id}/undo       remove what an import added, put back what it replaced

Kinds: 'environment' (META DATA Environment: vehicle data, water, waste, hazardous
waste / material), 'social' (META DATA Social: grievance, incident, PPE, first
aid, fire extinguisher, stakeholder, MOM, OHS inspection, annual SE tracker) and
'databook' (TMPL-ESG history, one sheet per project).

Rules
  * A month locked in the Data portal (submitted / reviewed / approved) is never
    changed. A month already submitted in the data book is skipped unless
    overwrite is set. Only the figures in the file are written.
  * Past months come in as submitted (history); the current month stays a draft
    so it still goes through the Data portal.
  * A register row identical to one already on the site is skipped, so the same
    file can be imported twice without doubling.
  * A failed OHS checkpoint raises a monitoring finding, like a typed inspection.
"""

from __future__ import annotations

import datetime as dt
import json
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.routers.site_monitoring import (
    MONTH_FIELDS,
    PS_BY_CATEGORY,
    RISK_SCORE,
    TRACKED,
)
from app.schemas.site_imports import SiteImportIn
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["site-imports"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_edit = Annotated[Principal, Depends(require_permission("lifecycle.edit"))]

PORTAL_LOCKED = ("submitted", "reviewed", "approved")
# Data book columns snapshotted before an import replaces a month.
SNAP_COLS = (
    *MONTH_FIELDS,
    "energy_estimated",
    "source",
    "notes",
    "status",
    "submitted_by_name",
    "submitted_at",
    "import_id",
)
MAX_SKIP_NOTES = 60


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


def _jsonable(v: Any) -> Any:
    if isinstance(v, (dt.date, dt.datetime)):
        return v.isoformat()
    if isinstance(v, uuid.UUID):
        return str(v)
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    return float(v)  # Decimal


def _import_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "siteName": r.get("site_name"),
        "companyName": r.get("company_name"),
        "kind": r["kind"],
        "fileName": r["file_name"],
        "hasFile": r["file_key"] is not None,
        "counts": r["counts"],
        "importedByName": r["imported_by_name"],
        "createdAt": r["created_at"].isoformat(),
        "undoneAt": r["undone_at"].isoformat() if r["undone_at"] else None,
        "undoneByName": r["undone_by_name"],
        "undoNote": r["undo_note"],
    }


async def _one(session: AsyncSession, import_id: uuid.UUID):
    r = await _row(
        session,
        "SELECT i.*, s.name AS site_name, s.company_name FROM esg_monitoring_imports i "
        "JOIN esg_sites s ON s.id = i.site_id WHERE i.id = :id",
        {"id": import_id},
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "import not found")
    return r


# --------------------------------- import -----------------------------------


@router.post("/sites/{site_id}/imports", status_code=status.HTTP_201_CREATED)
async def import_site(
    site_id: uuid.UUID, body: SiteImportIn, session: Db, principal: Can_edit
):
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id AND active", {"id": site_id}
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")
    if not (body.months or body.events or body.inspection or body.se_plan):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "the file has no rows to import"
        )
    periods = [m.period for m in body.months]
    if len(set(periods)) != len(periods):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "a month appears twice in the import"
        )
    file_key = require_uploaded(body.file_key)
    today = dt.date.today()
    this_month = today.replace(day=1)
    who = {"ref": principal.username, "name": principal.display_name}

    imp = await _row(
        session,
        "INSERT INTO esg_monitoring_imports (site_id, kind, file_name, file_key, "
        "  imported_by_ref, imported_by_name) VALUES (:s, :k, :f, :key, :ref, :name) "
        "RETURNING id",
        {
            "s": site_id,
            "k": body.kind,
            "f": body.file_name.strip(),
            "key": file_key,
            **who,
        },
    )
    imp_id = imp["id"]
    counts: dict[str, Any] = {
        "monthsAdded": 0,
        "monthsUpdated": 0,
        "monthsSkipped": 0,
        "eventsAdded": 0,
        "eventsSkipped": 0,
        "inspections": 0,
        "findings": 0,
        "sePlanRows": 0,
        "byRegister": {},
        "notes": [],
    }
    notes: list[str] = counts["notes"]

    def skip_note(msg: str) -> None:
        if len(notes) < MAX_SKIP_NOTES:
            notes.append(msg)

    previous: dict[str, Any] = {"months": {}, "sePlan": {}}

    # ---- months (data book)
    if body.months:
        current = {
            r["period"].isoformat()[:7]: r
            for r in await _rows(
                session,
                f"SELECT period, {', '.join(SNAP_COLS)} FROM esg_site_monitoring WHERE site_id = :s",
                {"s": site_id},
            )
        }
        portal = {
            str(r["period"]).strip()[:7]: r["status"]
            for r in await _rows(
                session,
                "SELECT period, status FROM esg_site_monthly WHERE site_id = :s",
                {"s": site_id},
            )
        }
        for m in body.months:
            p = dt.date(int(m.period[:4]), int(m.period[5:]), 1)
            vals = {k: getattr(m, k) for k in MONTH_FIELDS if getattr(m, k) is not None}
            if not vals:
                counts["monthsSkipped"] += 1
                continue
            if p > this_month:
                counts["monthsSkipped"] += 1
                skip_note(f"{m.period}: a future month")
                continue
            if portal.get(m.period) in PORTAL_LOCKED:
                counts["monthsSkipped"] += 1
                skip_note(f"{m.period}: {portal[m.period]} in the Data portal")
                continue
            cur = current.get(m.period)
            if cur is not None and cur["status"] == "submitted" and not body.overwrite:
                counts["monthsSkipped"] += 1
                skip_note(f"{m.period}: already submitted (tick overwrite to replace)")
                continue
            previous["months"][m.period] = (
                {k: _jsonable(cur[k]) for k in SNAP_COLS} if cur is not None else None
            )
            st = "submitted" if p < this_month else (cur["status"] if cur else "draft")
            cols = list(vals)
            params = {
                **vals,
                "s": site_id,
                "p": p,
                "est": m.energy_estimated if "energy_kwh" in vals else False,
                "st": st,
                "imp": imp_id,
                "note": f"Imported from {body.file_name.strip()}"[:4000],
                **who,
            }
            await session.execute(
                text(
                    f"INSERT INTO esg_site_monitoring (site_id, period, {', '.join(cols)}, "
                    "  energy_estimated, source, notes, status, submitted_by_name, submitted_at, "
                    "  created_by_ref, created_by_name, updated_by_name, import_id) "
                    f"VALUES (:s, :p, {', '.join(':' + c for c in cols)}, :est, 'import', :note, "
                    "  :st, CASE WHEN :st = 'submitted' THEN :name END, "
                    "  CASE WHEN :st = 'submitted' THEN now() END, :ref, :name, :name, :imp) "
                    "ON CONFLICT (site_id, period) DO UPDATE SET "
                    + ", ".join(f"{c} = EXCLUDED.{c}" for c in cols)
                    + (
                        ", energy_estimated = EXCLUDED.energy_estimated"
                        if "energy_kwh" in vals
                        else ""
                    )
                    + ", source = 'import', "
                    "  notes = coalesce(esg_site_monitoring.notes, EXCLUDED.notes), "
                    "  status = EXCLUDED.status, "
                    "  submitted_by_name = coalesce(EXCLUDED.submitted_by_name, "
                    "    esg_site_monitoring.submitted_by_name), "
                    "  submitted_at = coalesce(EXCLUDED.submitted_at, esg_site_monitoring.submitted_at), "
                    "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now(), "
                    "  import_id = EXCLUDED.import_id"
                ),
                params,
            )
            counts["monthsAdded" if cur is None else "monthsUpdated"] += 1

    # ---- register rows
    for e in body.events:
        if e.event_date > today:
            counts["eventsSkipped"] += 1
            skip_note(f"{e.register} {e.event_date.isoformat()}: a future date")
            continue
        dup = await _row(
            session,
            "SELECT 1 FROM esg_site_events WHERE site_id = :s AND register = :r "
            "AND event_date = :d AND lower(category) = lower(:c) "
            "AND quantity IS NOT DISTINCT FROM CAST(:q AS numeric) "
            "AND coalesce(person, '') = coalesce(:who, '') "
            "AND coalesce(description, '') = coalesce(:desc, '') LIMIT 1",
            {
                "s": site_id,
                "r": e.register,
                "d": e.event_date,
                "c": e.category.strip(),
                "q": e.quantity,
                "who": (e.person or "").strip() or None,
                "desc": (e.description or "").strip() or None,
            },
        )
        if dup:
            counts["eventsSkipped"] += 1
            continue
        if e.register in TRACKED:
            st = e.status or "open"
            closed = (e.closed_on or e.event_date) if st == "closed" else None
            if closed is not None and closed < e.event_date:
                closed = e.event_date
        else:
            st, closed = "logged", None
        await session.execute(
            text(
                "INSERT INTO esg_site_events (site_id, register, event_date, category, "
                "  description, quantity, unit, person, action_taken, status, closed_on, "
                "  details, next_due, created_by_ref, created_by_name, import_id) "
                "VALUES (:s, :r, :d, :c, :desc, :q, :u, :who, :a, :st, :closed, "
                "  CAST(:details AS jsonb), :due, :ref, :name, :imp)"
            ),
            {
                "s": site_id,
                "r": e.register,
                "d": e.event_date,
                "c": e.category.strip(),
                "desc": (e.description or "").strip() or None,
                "q": e.quantity,
                "u": (e.unit or "").strip() or None,
                "who": (e.person or "").strip() or None,
                "a": (e.action_taken or "").strip() or None,
                "st": st,
                "closed": closed,
                "details": json.dumps(
                    {k: v for k, v in e.details.items() if v.strip()}
                ),
                "due": e.next_due,
                "imp": imp_id,
                **who,
            },
        )
        counts["eventsAdded"] += 1
        by = counts["byRegister"]
        by[e.register] = by.get(e.register, 0) + 1

    # ---- OHS inspection
    finding_ids: list[uuid.UUID] = []
    if body.inspection is not None:
        ins = body.inspection
        if ins.inspected_on > today:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "the inspection date cannot be in the future",
            )
        items: list[dict] = []
        for it in ins.checklist:
            d = it.model_dump(by_alias=True)
            if it.result == "no":
                risk = it.risk or "medium"
                lik, sev = RISK_SCORE[risk]
                d["risk"] = risk
                f = await _row(
                    session,
                    "INSERT INTO esg_site_findings (site_id, source, ps_area, title, description, "
                    "  result, kind, likelihood, severity, mitigation, created_by_ref, "
                    "  created_by_name) "
                    "VALUES (:s, 'monitoring', :ps, :title, :desc, 'gap', 'gap', :l, :sv, :mit, "
                    "  :ref, :name) RETURNING id",
                    {
                        "s": site_id,
                        "ps": it.ps_area
                        or PS_BY_CATEGORY.get(it.category.lower(), "PS2"),
                        "title": f"Inspection {ins.inspected_on.isoformat()}: {it.label}"[
                            :300
                        ],
                        "desc": (it.remark or "").strip()
                        or "Imported from the OHS sheet",
                        "l": lik,
                        "sv": sev,
                        "mit": (it.corrective_action or "").strip() or None,
                        **who,
                    },
                )
                d["findingId"] = str(f["id"])
                finding_ids.append(f["id"])
            items.append(d)
        await session.execute(
            text(
                "INSERT INTO esg_site_inspections (site_id, inspected_on, inspector_name, "
                "  checklist, observations, created_by_ref, created_by_name, import_id) "
                "VALUES (:s, :d, :who, CAST(:items AS jsonb), :obs, :ref, :name, :imp)"
            ),
            {
                "s": site_id,
                "d": ins.inspected_on,
                "who": ins.inspector_name.strip(),
                "items": json.dumps(items),
                "obs": (ins.observations or "").strip() or None,
                "imp": imp_id,
                "ref": principal.username,
                "name": principal.display_name,
            },
        )
        counts["inspections"] = 1
        counts["findings"] = len(finding_ids)

    # ---- annual SE tracker
    for sp in body.se_plan:
        bad = [m for m in (*sp.planned_months, *sp.done_months) if not 1 <= m <= 12]
        if bad:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "months are 1–12")
        act = sp.activity.strip()
        cur = await _row(
            session,
            "SELECT planned_months, done_months, notes, import_id FROM esg_se_plan "
            "WHERE site_id = :s AND fy = :fy AND activity = :a",
            {"s": site_id, "fy": sp.fy, "a": act},
        )
        previous["sePlan"][f"{sp.fy}|{act}"] = (
            {
                "plannedMonths": list(cur["planned_months"]),
                "doneMonths": list(cur["done_months"]),
                "notes": cur["notes"],
                "importId": _jsonable(cur["import_id"]),
            }
            if cur
            else None
        )
        await session.execute(
            text(
                "INSERT INTO esg_se_plan (site_id, fy, activity, planned_months, done_months, "
                "  updated_by_name, import_id) "
                "VALUES (:s, :fy, :a, CAST(:pm AS smallint[]), CAST(:dm AS smallint[]), :name, :imp) "
                "ON CONFLICT (site_id, fy, activity) DO UPDATE SET "
                "  planned_months = EXCLUDED.planned_months, done_months = EXCLUDED.done_months, "
                "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now(), "
                "  import_id = EXCLUDED.import_id"
            ),
            {
                "s": site_id,
                "fy": sp.fy,
                "a": act,
                "pm": sorted(set(sp.planned_months)),
                "dm": sorted(set(sp.done_months)),
                "name": principal.display_name,
                "imp": imp_id,
            },
        )
        counts["sePlanRows"] += 1

    await session.execute(
        text(
            "UPDATE esg_monitoring_imports SET counts = CAST(:c AS jsonb), "
            "  previous = CAST(:p AS jsonb), finding_ids = CAST(:f AS uuid[]) WHERE id = :id"
        ),
        {
            "c": json.dumps(counts),
            "p": json.dumps(previous),
            "f": finding_ids,
            "id": imp_id,
        },
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_monitoring_imports",
        record_id=imp_id,
        action="import",
        new_status=body.kind,
        reason=(
            f"{body.file_name.strip()}: {counts['monthsAdded'] + counts['monthsUpdated']} months, "
            f"{counts['eventsAdded']} register rows, {counts['inspections']} inspection, "
            f"{counts['sePlanRows']} SE tracker rows"
        )[:1000],
    )
    await session.commit()
    return _import_json(await _one(session, imp_id))


# ----------------------------------- log ------------------------------------


@router.get("/imports")
async def list_imports(
    session: Db,
    principal: Can_site_view,
    site_id: Annotated[uuid.UUID | None, Query(alias="siteId")] = None,
    kind: Annotated[str | None, Query()] = None,
):
    where, params = (
        [
            "(CAST(:allowed AS uuid[]) IS NULL OR i.site_id = ANY(CAST(:allowed AS uuid[])))"
        ],
        {"allowed": principal.site_filter()},
    )
    if site_id:
        where.append("i.site_id = :s")
        params["s"] = site_id
    if kind:
        where.append("i.kind = :k")
        params["k"] = kind
    rows = await _rows(
        session,
        "SELECT i.*, s.name AS site_name, s.company_name FROM esg_monitoring_imports i "
        f"JOIN esg_sites s ON s.id = i.site_id WHERE {' AND '.join(where)} "
        "ORDER BY i.created_at DESC LIMIT 300",
        params,
    )
    return {"imports": [_import_json(r) for r in rows]}


@router.get("/imports/{import_id}/download")
async def download_import(import_id: uuid.UUID, session: Db, principal: Can_site_view):
    r = await _one(session, import_id)
    if r["file_key"] is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "the file was not kept for this import"
        )
    return {
        "downloadUrl": presign_download(r["file_key"])["download_url"],
        "fileName": r["file_name"],
    }


# ----------------------------------- undo -----------------------------------


@router.post("/imports/{import_id}/undo")
async def undo_import(import_id: uuid.UUID, session: Db, principal: Can_edit):
    imp = await _one(session, import_id)
    if imp["undone_at"] is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "this import is already undone")
    site_id = imp["site_id"]
    prev = imp["previous"] or {}
    kept: list[str] = []

    ev = (
        await session.execute(
            text("DELETE FROM esg_site_events WHERE import_id = :i RETURNING id"),
            {"i": import_id},
        )
    ).all()
    ins = (
        await session.execute(
            text("DELETE FROM esg_site_inspections WHERE import_id = :i RETURNING id"),
            {"i": import_id},
        )
    ).all()
    removed_findings = 0
    if imp["finding_ids"]:
        removed_findings = len(
            (
                await session.execute(
                    text(
                        "DELETE FROM esg_site_findings f WHERE f.id = ANY(:ids) "
                        "AND f.status = 'open' AND f.residual_likelihood IS NULL "
                        "AND NOT EXISTS (SELECT 1 FROM esg_site_actions a WHERE a.finding_id = f.id) "
                        "AND NOT EXISTS (SELECT 1 FROM esg_site_events e WHERE e.finding_id = f.id) "
                        "RETURNING f.id"
                    ),
                    {"ids": list(imp["finding_ids"])},
                )
            ).all()
        )
        if removed_findings < len(imp["finding_ids"]):
            kept.append(
                f"{len(imp['finding_ids']) - removed_findings} finding(s) kept — already worked on"
            )

    # A snapshot may point at an import that was undone since: what it put
    # back would then belong to no live import, so it is handed to nobody.
    undone_ids = {
        r["id"]
        for r in await _rows(
            session,
            "SELECT id FROM esg_monitoring_imports WHERE undone_at IS NOT NULL",
        )
    }

    def live_import(ref: str | None) -> uuid.UUID | None:
        if not ref:
            return None
        u = uuid.UUID(ref)
        return None if u in undone_ids else u

    changed_later = {"months": 0, "se": 0}

    # SE tracker rows still carrying this import
    se_restored = 0
    for key, snap in (prev.get("sePlan") or {}).items():
        fy, act = key.split("|", 1)
        params = {"s": site_id, "fy": int(fy), "a": act, "i": import_id}
        if snap is None:
            res = await session.execute(
                text(
                    "DELETE FROM esg_se_plan WHERE site_id = :s AND fy = :fy AND activity = :a "
                    "AND import_id = :i RETURNING id"
                ),
                params,
            )
        else:
            res = await session.execute(
                text(
                    "UPDATE esg_se_plan SET planned_months = CAST(:pm AS smallint[]), "
                    "  done_months = CAST(:dm AS smallint[]), notes = :n, "
                    "  import_id = CAST(:pi AS uuid), updated_by_name = :name, updated_at = now() "
                    "WHERE site_id = :s AND fy = :fy AND activity = :a AND import_id = :i "
                    "RETURNING id"
                ),
                {
                    **params,
                    "pm": snap["plannedMonths"],
                    "dm": snap["doneMonths"],
                    "n": snap["notes"],
                    "pi": live_import(snap.get("importId")),
                    "name": principal.display_name,
                },
            )
        done = len(res.all())
        if snap is not None:
            se_restored += done
        if not done:
            changed_later["se"] += 1

    # Months: only those this import still owns and the Data portal has not locked
    portal = {
        str(r["period"]).strip()[:7]: r["status"]
        for r in await _rows(
            session,
            "SELECT period, status FROM esg_site_monthly WHERE site_id = :s",
            {"s": site_id},
        )
    }
    months_removed = months_restored = 0
    for period, snap in (prev.get("months") or {}).items():
        p = dt.date(int(period[:4]), int(period[5:]), 1)
        if portal.get(period) in PORTAL_LOCKED:
            kept.append(f"{period} kept — {portal[period]} in the Data portal")
            continue
        params = {"s": site_id, "p": p, "i": import_id}
        if snap is None:
            res = await session.execute(
                text(
                    "DELETE FROM esg_site_monitoring WHERE site_id = :s AND period = :p "
                    "AND import_id = :i RETURNING id"
                ),
                params,
            )
            done = len(res.all())
            months_removed += done
            changed_later["months"] += 0 if done else 1
        else:
            sets = ", ".join(f"{c} = :v_{c}" for c in MONTH_FIELDS)
            res = await session.execute(
                text(
                    f"UPDATE esg_site_monitoring SET {sets}, energy_estimated = :v_est, "
                    "  source = :v_src, notes = :v_notes, status = :v_st, "
                    "  submitted_by_name = :v_sby, submitted_at = CAST(:v_sat AS timestamptz), "
                    "  import_id = CAST(:v_imp AS uuid), updated_by_name = :name, updated_at = now() "
                    "WHERE site_id = :s AND period = :p AND import_id = :i RETURNING id"
                ),
                {
                    **params,
                    **{f"v_{c}": snap.get(c) for c in MONTH_FIELDS},
                    "v_est": bool(snap.get("energy_estimated")),
                    "v_src": snap.get("source") or "entry",
                    "v_notes": snap.get("notes"),
                    "v_st": snap.get("status") or "draft",
                    "v_sby": snap.get("submitted_by_name"),
                    "v_sat": (
                        dt.datetime.fromisoformat(snap["submitted_at"])
                        if snap.get("submitted_at")
                        else None
                    ),
                    "v_imp": live_import(snap.get("import_id")),
                    "name": principal.display_name,
                },
            )
            done = len(res.all())
            months_restored += done
            changed_later["months"] += 0 if done else 1

    if changed_later["months"]:
        kept.append(
            f"{changed_later['months']} month(s) kept — changed after this import "
            "(by hand or by a later import)"
        )
    if changed_later["se"]:
        kept.append(
            f"{changed_later['se']} SE tracker row(s) kept — changed after this import"
        )
    note = (
        f"Removed {len(ev)} register rows, {len(ins)} inspection(s), {removed_findings} finding(s), "
        f"{months_removed} month(s); restored {months_restored} month(s) and {se_restored} "
        "SE tracker row(s)." + (" " + "; ".join(kept[:20]) + "." if kept else "")
    )
    await session.execute(
        text(
            "UPDATE esg_monitoring_imports SET undone_at = now(), undone_by_name = :n, "
            "  undo_note = :note WHERE id = :id"
        ),
        {"n": principal.display_name, "note": note[:4000], "id": import_id},
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_monitoring_imports",
        record_id=import_id,
        action="undo",
        reason=note[:1000],
    )
    await session.commit()
    return _import_json(await _one(session, import_id))
