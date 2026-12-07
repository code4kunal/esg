"""Reports → AMR (IFC Annual Monitoring Report, Section 3 PS3) and BRSR
(Principle 6). The user's own templates are filled in the highlighted cells
only; every other cell is left for people to fill by hand.

    GET  /reports/{kind}/preview   the figures for an FY and sites, where each
                                   comes from and how complete the data is
    POST /reports/{kind}/download  the filled template (figures may be changed
                                   with a reason); logged
    GET  /reports/runs             who downloaded which report, when

Figures come from submitted data book months (draft months are left out and
counted) and the hazardous / solid waste registers. FY = April to March;
fy=2025 is FY 2025-26.
"""

from __future__ import annotations

import datetime as dt
import json
import re
import uuid
from dataclasses import dataclass
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission, require_site_access
from app.db.session import get_db
from app.routers.site_monitoring import derive, factors, site_context
from app.services.report_templates import (
    AMR_TEMPLATE,
    BRSR_TEMPLATE,
    STYLE_BOLD,
    STYLE_BOLD_DEC,
    STYLE_BOLD_INT,
    STYLE_DEC,
    STYLE_HEAD,
    STYLE_INT,
    STYLE_NOTE,
    STYLE_TEXT,
    TemplateError,
    fill_docx,
    fill_xlsx,
    write_xlsx,
)

router = APIRouter(tags=["reports"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_view = Annotated[Principal, Depends(require_permission("site.view"))]
Kind = Literal["amr", "brsr"]

# Figures a person may change before downloading (the rest are worked out
# from these, so a change carries through to the totals).
BASE = (
    ("km", "Total km driven by the EV fleet", "km"),
    ("kwh", "Electricity consumed", "kWh"),
    ("renewable_kwh", "Electricity from renewable sources", "kWh"),
    ("diesel_l", "Diesel consumed", "L"),
    ("water_third_kl", "Water from third party (bill / tanker / cans)", "kL"),
    ("groundwater_kl", "Groundwater drawn", "kL"),
    # hidden: the grid factor weighted over the sites' non-renewable kWh, so
    # Scope 2 follows a changed kWh figure
    ("grid_ef", "Grid emission factor (weighted)", "tCO2 / MWh"),
    ("haz_mt", "Hazardous waste generated", "MT"),
    ("nonhaz_mt", "Non-hazardous waste generated", "MT"),
    ("ewaste_mt", "E-waste generated", "MT"),
    ("battery_mt", "Battery waste generated", "MT"),
)
DERIVED = (
    ("km_mn", "Total km driven", "Mn km"),
    ("nonrenewable_kwh", "Electricity from non-renewable sources", "kWh"),
    ("diesel_t", "Diesel consumed", "Tons"),
    ("diesel_kwh", "Fuel consumption (diesel)", "kWh"),
    ("total_energy_kwh", "Total energy consumed", "kWh"),
    ("water_total_kl", "Total water withdrawn / consumed", "kL"),
    ("scope1_t", "Scope 1 emissions (diesel combustion)", "tCO2e"),
    ("scope2_t", "Scope 2 emissions (grid electricity)", "tCO2e"),
    ("waste_total_mt", "Total waste generated", "MT"),
)
SOURCES = {
    "km": "Data book: Run (km), all months",
    "kwh": "Data book: Energy consumed (kWh); assumed kWh per vehicle where not metered",
    "renewable_kwh": "Data book: Electricity from renewable sources",
    "diesel_l": "Data book: Diesel consumed (L)",
    "water_third_kl": "Data book: Water consumed (bill); drinking + wash water where no bill",
    "groundwater_kl": "Data book: Groundwater drawn (L) / 1000",
    "scope2_t": "Non-renewable kWh x grid factor (Setup; each site's region)",
    "grid_ef": "Grid factor per site (Setup), weighted by non-renewable kWh",
    "haz_mt": "Hazardous waste register (5.1 / 5.2 / 33.3)",
    "nonhaz_mt": "Solid waste register (dry / wet)",
    "ewaste_mt": "Hazardous waste register: E-waste",
    "battery_mt": "Hazardous waste register: battery waste / lead-acid scrap",
    "km_mn": "km / 1,000,000",
    "nonrenewable_kwh": "Electricity - renewable",
    "diesel_t": "Diesel litres x density (Setup) / 1000",
    "diesel_kwh": "Diesel litres x energy content (Setup)",
    "total_energy_kwh": "Electricity + diesel",
    "water_total_kl": "Third party + groundwater",
    "scope1_t": "Diesel litres x CO2 per litre (Setup) / 1000",
    "waste_total_mt": "Hazardous + non-hazardous + e-waste + battery",
}
# Where each figure goes in the AMR (sheet "AMR Section 3").
AMR_SHEET = "AMR Section 3"
AMR_CELLS = {
    "E216": ("km_mn", 4),
    "E217": ("kwh", 0),
    "E218": ("diesel_t", 3),
    "E220": ("water_total_kl", 2),
    "E221": ("groundwater_kl", 2),
    "E228": ("scope1_t", 2),
    "F228": ("scope2_t", 2),
    "E236": ("haz_mt", 3),
    "E237": ("nonhaz_mt", 3),
    "E238": ("ewaste_mt", 3),
    "E239": ("battery_mt", 3),
}
AMR_SOURCES_TEXT = (
    "Scope 1: diesel combustion (DG set / support vehicles). "
    "Scope 2: grid electricity for EV charging and depot use."
)
AMR_WHERE = {
    "km_mn": "AMR Section 3 · E216",
    "kwh": "AMR Section 3 · E217",
    "diesel_t": "AMR Section 3 · E218",
    "water_total_kl": "AMR Section 3 · E220",
    "groundwater_kl": "AMR Section 3 · E221",
    "scope1_t": "AMR Section 3 · E228",
    "scope2_t": "AMR Section 3 · F228",
    "haz_mt": "AMR Section 3 · E236",
    "nonhaz_mt": "AMR Section 3 · E237",
    "ewaste_mt": "AMR Section 3 · E238",
    "battery_mt": "AMR Section 3 · E239",
}
BRSR_WHERE = {
    "kwh": "P6 Q1 energy (A) · break-up",
    "renewable_kwh": "P6 Q1 renewable (A) · break-up",
    "nonrenewable_kwh": "P6 Q1 non-renewable (D) · break-up",
    "diesel_kwh": "P6 Q1 fuel (B / E)",
    "total_energy_kwh": "P6 Q1 total energy",
    "water_third_kl": "P6 Q3 third party water",
    "groundwater_kl": "P6 Q3 groundwater",
    "water_total_kl": "P6 Q3 total withdrawal / consumption",
    "scope1_t": "P6 Q6 Scope 1",
    "scope2_t": "P6 Q6 Scope 2",
    "waste_total_mt": "P6 Q8 total waste",
    "ewaste_mt": "P6 Q8 e-waste",
    "battery_mt": "P6 Q8 battery waste",
    "haz_mt": "P6 Q8 hazardous waste",
    "nonhaz_mt": "P6 Q8 non-hazardous waste",
}
BATTERY = ("battery", "lead-acid")


def fy_label(fy: int) -> str:
    return f"FY {fy}-{str(fy + 1)[2:]}"


def _range(fy: int) -> tuple[dt.date, dt.date]:
    return dt.date(fy, 4, 1), dt.date(fy + 1, 4, 1)


MAX_WINDOW_MONTHS = 36


@dataclass(frozen=True)
class Window:
    """The months a figure covers: a financial year (April to March) or a
    custom from-month .. to-month range chosen in the ESG filter."""

    start: dt.date  # first day of the first month
    months: int
    label: str
    fy: int  # the FY of the first month (FY reports, file names)

    @property
    def end(self) -> dt.date:  # first day after the last month
        y, m = divmod(self.start.month - 1 + self.months, 12)
        return dt.date(self.start.year + y, m + 1, 1)

    def index(self, d: dt.date) -> int:
        return (d.year - self.start.year) * 12 + d.month - self.start.month

    def month(self, i: int) -> str:
        y, m = divmod(self.start.month - 1 + i, 12)
        return f"{self.start.year + y}-{m + 1:02d}"

    def due(self, today: dt.date | None = None) -> int:
        """Months of the window that have ended."""
        today = today or dt.date.today()
        return max(0, min(self.months, self.index(today)))


def fy_window(fy: int) -> Window:
    return Window(dt.date(fy, 4, 1), 12, fy_label(fy), fy)


def _ym(value: str, what: str) -> dt.date:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value or ""):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"{what} must be YYYY-MM"
        )
    return dt.date(int(value[:4]), int(value[5:7]), 1)


def window_of(fy: int | None, start: str | None, end: str | None) -> Window:
    """FY, or a custom month range when both from and to are given."""
    if start or end:
        if not (start and end):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "give both from and to"
            )
        a, b = _ym(start, "from"), _ym(end, "to")
        n = (b.year - a.year) * 12 + b.month - a.month + 1
        if n < 1:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "from must not be after to"
            )
        if n > MAX_WINDOW_MONTHS:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"a custom range can cover at most {MAX_WINDOW_MONTHS} months",
            )
        label = f"{_month_label(start)} to {_month_label(end)}"
        return Window(a, n, label, a.year if a.month >= 4 else a.year - 1)
    if fy is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "give fy, or from and to"
        )
    return fy_window(fy)


_NO_SITE = uuid.UUID(int=0)


def _in_scope(
    principal: Principal, site_ids: list[uuid.UUID] | None
) -> list[uuid.UUID] | None:
    """The caller's sites: the ones asked for (each must be theirs), or every
    site they may see (None = all)."""
    allowed = principal.sites_for("site.view")
    if allowed is None:
        return site_ids or None
    if site_ids:
        for s in site_ids:
            require_site_access(principal, "site.view", s)
        return site_ids
    return list(allowed) or [_NO_SITE]


async def _sites(session: AsyncSession, site_ids: list[uuid.UUID] | None) -> list[dict]:
    sql = "SELECT id, name, siteops_code FROM esg_sites WHERE active"
    params: dict[str, Any] = {}
    if site_ids:
        sql += " AND id = ANY(:ids)"
        params["ids"] = site_ids
    rows = (
        (await session.execute(text(sql + " ORDER BY name"), params)).mappings().all()
    )
    return [dict(r) for r in rows]


def _waste_mt(qty: Any, unit: str | None, kg_per_l: float) -> float | None:
    if qty is None:
        return None
    q, u = float(qty), (unit or "kg").strip().lower()
    if u in ("kg", "kgs", "kilogram", "kilograms"):
        return q / 1000
    if u in ("g", "gm", "gms", "gram", "grams"):
        return q / 1_000_000
    if u in ("t", "mt", "ton", "tons", "tonne", "tonnes"):
        return q
    if u in ("l", "lt", "ltr", "ltrs", "litre", "litres", "liter", "liters"):
        return q * kg_per_l / 1000
    return None  # pieces (nos) or an unknown unit cannot be weighed


async def _period(
    session: AsyncSession,
    fy: int,
    sites: list[dict],
    f: dict[str, float],
    approved_only: bool = False,
    window: Window | None = None,
) -> dict:
    """The figures for a window of months — the FY by default."""
    w = window or fy_window(fy)
    n = w.months
    ids = [s["id"] for s in sites]
    start, end = w.start, w.end
    ctx = await site_context(session, ids)
    months = (
        (
            await session.execute(
                text(
                    "SELECT * FROM esg_site_monitoring WHERE site_id = ANY(:ids) "
                    "AND period >= :a AND period < :b"
                ),
                {"ids": ids, "a": start, "b": end},
            )
        )
        .mappings()
        .all()
    )
    # investor view: only months approved in the Data portal
    approved: set[tuple[Any, str]] = set()
    if approved_only:
        approved = {
            (r["site_id"], str(r["period"]).strip()[:7])
            for r in (
                await session.execute(
                    text(
                        "SELECT site_id, period FROM esg_site_monthly "
                        "WHERE site_id = ANY(:ids) AND status = 'approved'"
                    ),
                    {"ids": ids},
                )
            ).mappings()
        }
    not_approved = 0
    v = {k: 0.0 for k, _, _ in BASE}
    # the same figures for each month of the window (first month = 0), summing to v
    mv = [{k: 0.0 for k, _, _ in BASE} for _ in range(n)]
    m_scope2 = [0.0] * n
    m_sites = [0] * n
    m_waste = [0] * n
    per_site = {s["id"]: {"months": 0, "drafts": 0} for s in sites}
    # each site's data book month: "submitted" / "draft" / None (not started)
    status_by_site: dict[Any, list[str | None]] = {s["id"]: [None] * n for s in sites}
    estimated = renewable_no_kwh = 0
    scope2 = 0.0

    def add(i: int, key: str, x: float) -> None:
        v[key] += x
        mv[i][key] += x

    for m in months:
        if m["status"] != "submitted":
            per_site[m["site_id"]]["drafts"] += 1
            status_by_site[m["site_id"]][w.index(m["period"])] = "draft"
            continue
        if (
            approved_only
            and (m["site_id"], m["period"].strftime("%Y-%m")) not in approved
        ):
            not_approved += 1
            status_by_site[m["site_id"]][w.index(m["period"])] = "awaiting"
            continue
        per_site[m["site_id"]]["months"] += 1
        i = w.index(m["period"])
        m_sites[i] += 1
        status_by_site[m["site_id"]][i] = "submitted"
        d = derive(m, f, ctx.get(m["site_id"]))
        kwh = d["energyKwhUsed"] or 0.0
        estimated += bool(d["energyEstimated"] and d["energyKwhUsed"] is not None)
        # renewable is part of the month's electricity, never more than it
        ren = min(float(m["renewable_kwh"] or 0), kwh)
        renewable_no_kwh += bool(m["renewable_kwh"] and not kwh)
        add(i, "km", float(m["run_km"] or 0))
        add(i, "kwh", kwh)
        add(i, "renewable_kwh", ren)
        add(i, "diesel_l", float(m["diesel_litres"] or 0))
        if m["water_litres"] is not None:
            add(i, "water_third_kl", float(m["water_litres"]) / 1000)
        else:
            add(
                i,
                "water_third_kl",
                (
                    float(m["drinking_water_litres"] or 0)
                    + float(m["wash_water_litres"] or 0)
                )
                / 1000,
            )
        add(i, "groundwater_kl", float(m["groundwater_litres"] or 0) / 1000)
        s2 = (kwh - ren) / 1000 * d["gridFactor"]
        scope2 += s2
        m_scope2[i] += s2

    events = (
        (
            await session.execute(
                text(
                    "SELECT site_id, register, category, quantity, unit, event_date "
                    "FROM esg_site_events "
                    "WHERE site_id = ANY(:ids) AND event_date >= :a AND event_date < :b "
                    "AND register IN ('hazardous_waste', 'solid_waste')"
                ),
                {"ids": ids, "a": start, "b": end},
            )
        )
        .mappings()
        .all()
    )
    waste_rows = waste_skipped = 0
    for e in events:
        # investor view: register entries count only in Data-portal-approved months
        if (
            approved_only
            and (e["site_id"], e["event_date"].isoformat()[:7]) not in approved
        ):
            continue
        mt = _waste_mt(e["quantity"], e["unit"], f.get("waste_kg_per_litre", 0.9))
        if mt is None:
            waste_skipped += 1
            continue
        waste_rows += 1
        i = w.index(e["event_date"])
        m_waste[i] += 1
        cat = (e["category"] or "").lower()
        if e["register"] == "solid_waste":
            add(i, "nonhaz_mt", mt)
        elif "e-waste" in cat:
            add(i, "ewaste_mt", mt)
        elif any(b in cat for b in BATTERY):
            add(i, "battery_mt", mt)
        else:
            add(i, "haz_mt", mt)

    def grid(vals: dict[str, float], s2: float) -> float:
        nonren = vals["kwh"] - vals["renewable_kwh"]
        return s2 / nonren * 1000 if nonren > 0 else f["grid_ef"]

    v["grid_ef"] = grid(v, scope2)
    for i in range(n):
        mv[i]["grid_ef"] = grid(mv[i], m_scope2[i])

    submitted = sum(p["months"] for p in per_site.values())
    return {
        "fy": w.fy,
        "label": w.label,
        "values": v,
        "coverage": {
            "siteMonths": submitted,
            "expectedSiteMonths": w.due() * len(sites),
            "monthsDue": w.due(),
            "draftMonths": sum(p["drafts"] for p in per_site.values()),
            "estimatedMonths": estimated,
            "wasteRows": waste_rows,
            "wasteRowsNotWeighed": waste_skipped,
            "renewableWithoutKwh": renewable_no_kwh,
            # submitted but not yet approved (left out when approved_only)
            "awaitingApproval": not_approved,
            "bySite": [
                {
                    "siteId": str(s["id"]),
                    "name": s["name"],
                    "months": per_site[s["id"]]["months"],
                    "drafts": per_site[s["id"]]["drafts"],
                    "monthStatus": status_by_site[s["id"]],
                }
                for s in sites
            ],
        },
        "months": [
            {
                "month": w.month(i),
                "due": i < w.due(),
                "siteMonths": m_sites[i],
                "wasteRows": m_waste[i],
                "values": mv[i],
            }
            for i in range(n)
        ],
    }


def complete(base: dict[str, float], f: dict[str, float]) -> dict[str, float]:
    """Base figures plus everything worked out from them."""
    v = dict(base)
    v["km_mn"] = v["km"] / 1_000_000
    v["renewable_kwh"] = min(v["renewable_kwh"], v["kwh"])
    v["nonrenewable_kwh"] = v["kwh"] - v["renewable_kwh"]
    v["diesel_t"] = v["diesel_l"] * f.get("diesel_density", 0.84) / 1000
    v["diesel_kwh"] = v["diesel_l"] * f.get("diesel_kwh_per_litre", 10.7)
    v["total_energy_kwh"] = v["kwh"] + v["diesel_kwh"]
    v["water_total_kl"] = v["water_third_kl"] + v["groundwater_kl"]
    v["scope1_t"] = v["diesel_l"] * f["co2_per_litre"] / 1000
    v["scope2_t"] = v["nonrenewable_kwh"] / 1000 * v["grid_ef"]
    v["waste_total_mt"] = (
        v["haz_mt"] + v["nonhaz_mt"] + v["ewaste_mt"] + v["battery_mt"]
    )
    return v


# Rows of the check screen, in template order. Inputs a person may change
# sit just above the figure the template shows (km above Mn km, …).
AMR_ORDER = (
    ("km", "used for E216"),
    ("km_mn", None),
    ("kwh", None),
    ("diesel_l", "used for E218 and E228"),
    ("diesel_t", None),
    ("water_third_kl", "used for E220"),
    ("groundwater_kl", None),
    ("water_total_kl", None),
    ("scope1_t", None),
    ("scope2_t", None),
    ("haz_mt", None),
    ("nonhaz_mt", None),
    ("ewaste_mt", None),
    ("battery_mt", None),
)
BRSR_ORDER = (
    ("kwh", None),
    ("renewable_kwh", None),
    ("nonrenewable_kwh", None),
    ("diesel_l", "used for fuel (B / E) and Scope 1"),
    ("diesel_kwh", None),
    ("total_energy_kwh", None),
    ("groundwater_kl", None),
    ("water_third_kl", None),
    ("water_total_kl", None),
    ("scope1_t", None),
    ("scope2_t", None),
    ("waste_total_mt", None),
    ("haz_mt", None),
    ("nonhaz_mt", None),
    ("ewaste_mt", None),
    ("battery_mt", None),
)


def _fields(kind: str) -> list[dict]:
    where = AMR_WHERE if kind == "amr" else BRSR_WHERE
    order = AMR_ORDER if kind == "amr" else BRSR_ORDER
    meta = {k: (label, unit) for k, label, unit in BASE + DERIVED}
    editable = {k for k, _, _ in BASE} - {"grid_ef"}
    return [
        {
            "key": key,
            "label": meta[key][0],
            "unit": meta[key][1],
            "editable": key in editable,
            "source": SOURCES[key],
            "where": where.get(key) or f"({note})",
        }
        for key, note in order
    ]


async def _build(
    session: AsyncSession, kind: str, fy: int, site_ids: list[uuid.UUID] | None
) -> tuple[list[dict], dict, dict | None, dict[str, float]]:
    sites = await _sites(session, site_ids)
    if not sites:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "choose at least one site"
        )
    f = await factors(session)
    cur = await _period(session, fy, sites, f)
    prev = await _period(session, fy - 1, sites, f) if kind == "brsr" else None
    return sites, cur, prev, f


def _round(v: dict[str, float]) -> dict[str, float]:
    return {k: round(x, 6) for k, x in v.items()}


@router.get("/reports/{kind}/preview")
async def preview(
    kind: Kind,
    session: Db,
    principal: Can_view,
    fy: Annotated[int, Query(ge=2000, le=2100)],
    site_ids: Annotated[list[uuid.UUID] | None, Query(alias="siteId")] = None,
):
    sites, cur, prev, f = await _build(
        session, kind, fy, _in_scope(principal, site_ids)
    )
    for p in (cur, prev):
        if p is not None:
            p.pop("months", None)
            p["values"] = _round(complete(p["values"], f))
    return {
        "kind": kind,
        "fy": fy,
        "sites": [{"id": str(s["id"]), "name": s["name"]} for s in sites],
        "fields": _fields(kind),
        # so the screen can recompute totals while a figure is being changed
        "factors": {
            k: f.get(k)
            for k in ("co2_per_litre", "diesel_density", "diesel_kwh_per_litre")
        },
        "current": cur,
        "previous": prev,
    }


class Override(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: float = Field(ge=0)
    reason: str = Field(min_length=3, max_length=500)


class DownloadIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    fy: int = Field(ge=2000, le=2100)
    site_ids: list[uuid.UUID] = Field(default_factory=list, alias="siteIds")
    # "kwh" changes the current FY; "prev.kwh" the previous FY (BRSR).
    overrides: dict[str, Override] = Field(default_factory=dict)


# ----------------------------- AMR filling --------------------------------


def amr_file(v: dict[str, float]) -> bytes:
    cells: dict[str, float | str | None] = {
        ref: round(v[key], dp) if dp else round(v[key])
        for ref, (key, dp) in AMR_CELLS.items()
    }
    cells["D228"] = AMR_SOURCES_TEXT
    return fill_xlsx(AMR_TEMPLATE, AMR_SHEET, cells)


# ----------------------------- BRSR filling -------------------------------


def _n(x: float, dp: int) -> str:
    s = f"{x:,.{dp}f}"
    if dp:
        s = s.rstrip("0").rstrip(".")
    return s


def brsr_file(fy: int, cur: dict[str, float], prev: dict[str, float] | None) -> bytes:
    def col(v: dict[str, float] | None):
        if v is None:
            return {
                k: "-"
                for k in (
                    "kwh",
                    "fuel",
                    "zero",
                    "total",
                    "ren",
                    "nonren",
                    "ren_share",
                    "nonren_share",
                    "ground",
                    "third",
                    "wtotal",
                    "s1",
                    "s2",
                    "waste",
                    "ewaste",
                    "battery",
                    "haz",
                    "nonhaz",
                    "kl_ground",
                    "kl_third",
                    "kl_total",
                )
            }
        share = (
            (lambda part: f" ({part / v['kwh'] * 100:.0f}%)")
            if v["kwh"]
            else (lambda _: "")
        )
        return {
            "kwh": f"{_n(v['kwh'], 0)} kWh",
            "fuel": f"{_n(v['diesel_kwh'], 0)} kWh",
            "zero": "0",
            "total": f"{_n(v['total_energy_kwh'], 0)} kWh",
            "ren": f"{_n(v['renewable_kwh'], 0)} kWh",
            "nonren": f"{_n(v['nonrenewable_kwh'], 0)} kWh",
            "ren_share": f"{_n(v['renewable_kwh'], 0)} kWh{share(v['renewable_kwh'])}",
            "nonren_share": f"{_n(v['nonrenewable_kwh'], 0)} kWh{share(v['nonrenewable_kwh'])}",
            "ground": f"{_n(v['groundwater_kl'], 2)} kL",
            "third": f"{_n(v['water_third_kl'], 2)} kL",
            "wtotal": f"{_n(v['water_total_kl'], 2)} kL",
            "kl_ground": _n(v["groundwater_kl"], 2),
            "kl_third": _n(v["water_third_kl"], 2),
            "kl_total": _n(v["water_total_kl"], 2),
            "s1": f"{_n(v['scope1_t'], 2)} tCO2e",
            "s2": f"{_n(v['scope2_t'], 2)} tCO2e",
            "waste": f"{_n(v['waste_total_mt'], 3)} MT",
            "ewaste": f"{_n(v['ewaste_mt'], 3)} MT",
            "battery": f"{_n(v['battery_mt'], 3)} MT",
            "haz": f"{_n(v['haz_mt'], 3)} MT",
            "nonhaz": f"{_n(v['nonhaz_mt'], 3)} MT",
        }

    c, p = col(cur), col(prev)
    cells: list[tuple[int, int, int, str]] = []

    def row(t: int, r: int, ci: int, key: str) -> None:
        cells.append((t, r, ci, c[key]))
        cells.append((t, r, ci + 1, p[key]))

    # Compact Principle 6 table (energy, water, emissions, waste).
    for r, key in ((2, "kwh"), (3, "fuel"), (4, "zero"), (5, "total")):
        row(62, r, 1, key)
    for r, key in (
        (11, "zero"),
        (12, "ground"),
        (13, "third"),
        (14, "zero"),
        (15, "zero"),
        (16, "wtotal"),
        (17, "wtotal"),
    ):
        row(62, r, 1, key)
    row(62, 32, 2, "s1")
    row(62, 33, 2, "s2")
    for r, key in (
        (40, "waste"),
        (42, "ewaste"),
        (45, "battery"),
        (46, "haz"),
        (47, "nonhaz"),
    ):
        row(62, r, 1, key)
    # Break-up renewable / non-renewable.
    row(64, 2, 2, "ren_share")
    row(64, 3, 2, "nonren_share")
    # SEBI-format energy table.
    for r, key in (
        (3, "ren"),
        (4, "zero"),
        (5, "zero"),
        (6, "ren"),
        (8, "nonren"),
        (9, "fuel"),
        (10, "zero"),
        (11, "nonren_total"),
        (12, "total"),
    ):
        if key == "nonren_total":
            nr = lambda v: (
                "-"
                if v is None
                else f"{_n(v['nonrenewable_kwh'] + v['diesel_kwh'], 0)} kWh"
            )
            cells.append((67, r, 1, nr(cur)))
            cells.append((67, r, 2, nr(prev)))
        else:
            row(67, r, 1, key)
    # SEBI-format water table (kilolitres).
    for r, key in (
        (3, "zero"),
        (4, "kl_ground"),
        (5, "kl_third"),
        (6, "zero"),
        (7, "zero"),
        (8, "kl_total"),
        (9, "kl_total"),
    ):
        row(69, r, 2, key)
    # FY headings.
    now, before = fy_label(fy), fy_label(fy - 1)
    for t, r, ci in ((62, 1, 1), (62, 10, 1), (62, 39, 1), (64, 1, 2)):
        cells += [(t, r, ci, now), (t, r, ci + 1, before)]
    cells += [(62, 31, 2, now), (62, 31, 3, before)]
    for t, r, ci in ((67, 1, 1), (69, 1, 2), (72, 1, 3)):
        cells += [
            (t, r, ci, f"{now} (Current Financial Year)"),
            (t, r, ci + 1, f"{before} (Previous Financial Year)"),
        ]
    checks = [
        (62, 2, 0, "Total electricity"),
        (62, 11, 0, "Surface water"),
        (62, 17, 0, "water consumption"),
        (62, 32, 0, "Scope 1"),
        (62, 33, 0, "Scope 2"),
        (62, 40, 0, "Total waste"),
        (62, 47, 0, "Non-hazardous"),
        (64, 0, 2, "Break-up"),
        (67, 8, 0, "(D)"),
        (67, 12, 0, "Total energy consumed"),
        (69, 4, 1, "Groundwater"),
        (69, 9, 1, "consumption"),
        (72, 2, 1, "Scope 3"),
    ]
    return fill_docx(BRSR_TEMPLATE, cells, checks)


@router.post("/reports/{kind}/download")
async def download(kind: Kind, body: DownloadIn, session: Db, principal: Can_view):
    sites, cur, prev, f = await _build(
        session, kind, body.fy, _in_scope(principal, body.site_ids)
    )
    for p in (cur, prev):
        if p is not None:
            p.pop("months", None)
    editable = {k for k, _, _ in BASE} - {"grid_ef"}
    for key in body.overrides:
        bare = key.removeprefix("prev.")
        if bare not in editable or (key.startswith("prev.") and prev is None):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, f"{key} cannot be changed"
            )
    computed_cur = dict(cur["values"])
    computed_prev = dict(prev["values"]) if prev else None
    for key, o in body.overrides.items():
        if key.startswith("prev."):
            prev["values"][key[5:]] = o.value
        else:
            cur["values"][key] = o.value
    v_cur = complete(cur["values"], f)
    has_prev = prev is not None and (
        prev["coverage"]["siteMonths"] > 0 or prev["coverage"]["wasteRows"] > 0
    )
    v_prev = complete(prev["values"], f) if prev is not None else None
    try:
        if kind == "amr":
            data = amr_file(v_cur)
            ext, mime = (
                "xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        else:
            data = brsr_file(
                body.fy,
                v_cur,
                v_prev
                if (has_prev or any(k.startswith("prev.") for k in body.overrides))
                else None,
            )
            ext, mime = (
                "docx",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
    except TemplateError as exc:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, str(exc)) from exc

    file_name = f"{kind.upper()}_{fy_label(body.fy).replace(' ', '_')}.{ext}"
    figures = {
        "current": {
            "fy": body.fy,
            "values": _round(v_cur),
            "computed": _round(computed_cur),
            "coverage": cur["coverage"],
        }
    }
    if prev is not None and v_prev is not None:
        figures["previous"] = {
            "fy": body.fy - 1,
            "values": _round(v_prev),
            "computed": _round(computed_prev or {}),
            "coverage": prev["coverage"],
        }
    await session.execute(
        text(
            "INSERT INTO esg_report_runs (kind, fy, site_ids, figures, overrides, file_name, "
            "  generated_by_ref, generated_by_name) "
            "VALUES (:k, :fy, :ids, CAST(:fig AS jsonb), CAST(:ov AS jsonb), :fn, :ref, :name)"
        ),
        {
            "k": kind,
            "fy": body.fy,
            "ids": [s["id"] for s in sites],
            "fig": json.dumps(figures, default=str),
            "ov": json.dumps({k: o.model_dump() for k, o in body.overrides.items()}),
            "fn": file_name,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await session.commit()
    return Response(
        content=data,
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="{file_name}"'},
    )


# ----------------------------- month-wise ---------------------------------

# Rows of the month-wise view: (section, key). Waste comes from the
# registers; everything else from the data book.
MONTHLY_ROWS = (
    ("Operations", "km"),
    ("Energy", "kwh"),
    ("Energy", "renewable_kwh"),
    ("Energy", "nonrenewable_kwh"),
    ("Energy", "diesel_l"),
    ("Energy", "diesel_kwh"),
    ("Energy", "total_energy_kwh"),
    ("Water", "water_third_kl"),
    ("Water", "groundwater_kl"),
    ("Water", "water_total_kl"),
    ("Emissions", "scope1_t"),
    ("Emissions", "scope2_t"),
    ("Waste", "haz_mt"),
    ("Waste", "nonhaz_mt"),
    ("Waste", "ewaste_mt"),
    ("Waste", "battery_mt"),
    ("Waste", "waste_total_mt"),
)
WASTE_KEYS = {"haz_mt", "nonhaz_mt", "ewaste_mt", "battery_mt", "waste_total_mt"}
MONTH_NAMES = (
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
)
NOTE_TEXT = (
    "Submitted data book months only (drafts left out); waste from the "
    "hazardous / solid waste registers. Blank = no data for that month."
)


def _month_label(ym: str) -> str:
    y, m = ym.split("-")
    return f"{MONTH_NAMES[int(m) - 1]} {y}"


async def _monthly(
    session: AsyncSession,
    window: Window,
    site_ids: list[uuid.UUID] | None,
    approved_only: bool = False,
) -> dict:
    sites = await _sites(session, site_ids)
    if not sites:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "choose at least one site"
        )
    f = await factors(session)
    p = await _period(session, window.fy, sites, f, approved_only, window)
    meta = {k: (label, unit) for k, label, unit in BASE + DERIVED}
    months = []
    for m in p["months"]:
        v = _round(complete(m["values"], f))
        has_book, has_waste = m["siteMonths"] > 0, m["wasteRows"] > 0
        months.append(
            {
                "month": m["month"],
                "label": _month_label(m["month"]),
                "due": m["due"],
                "siteMonths": m["siteMonths"],
                "wasteRows": m["wasteRows"],
                # null where the month has no data at all for that row
                "values": {
                    key: (
                        v[key]
                        if (has_waste or has_book if key in WASTE_KEYS else has_book)
                        else None
                    )
                    for _, key in MONTHLY_ROWS
                },
            }
        )
    total = _round(complete(p["values"], f))
    return {
        "fy": window.fy,
        "label": window.label,
        # a custom from/to range instead of a whole FY
        "custom": window != fy_window(window.fy),
        "sites": [{"id": str(s["id"]), "name": s["name"]} for s in sites],
        "rows": [
            {
                "section": section,
                "key": key,
                "label": meta[key][0],
                "unit": meta[key][1],
                "source": SOURCES[key],
            }
            for section, key in MONTHLY_ROWS
        ],
        "months": months,
        "total": {key: total[key] for _, key in MONTHLY_ROWS},
        "coverage": p["coverage"],
    }


@router.get("/reports/monthly")
async def monthly(
    session: Db,
    principal: Can_view,
    fy: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    start: Annotated[str | None, Query(alias="from")] = None,
    end: Annotated[str | None, Query(alias="to")] = None,
    site_ids: Annotated[list[uuid.UUID] | None, Query(alias="siteId")] = None,
    approved_only: Annotated[bool, Query(alias="approvedOnly")] = False,
):
    """The AMR / BRSR figures month by month with the total — for an FY (April
    to March) or a custom from..to month range (YYYY-MM, at most 36 months);
    the same submitted months and waste rows the reports use.
    approvedOnly (investor view): only months approved in the Data portal."""
    return await _monthly(
        session, window_of(fy, start, end), _in_scope(principal, site_ids), approved_only
    )


class MonthlyIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    fy: int | None = Field(default=None, ge=2000, le=2100)
    # custom month range (YYYY-MM), instead of the FY
    start: str | None = Field(default=None, alias="from")
    end: str | None = Field(default=None, alias="to")
    site_ids: list[uuid.UUID] = Field(default_factory=list, alias="siteIds")


def monthly_file(data: dict) -> bytes:
    n = len(data["months"])
    head = [("Figure", STYLE_HEAD), ("Unit", STYLE_HEAD)]
    head += [(m["label"], STYLE_HEAD) for m in data["months"]]
    head.append(("Total" if data.get("custom") else "FY total", STYLE_HEAD))
    rows: list[list[tuple[Any, int]]] = [
        [
            (
                f"Month-wise ESG figures - {data['label']}"
                + ("" if data.get("custom") else " (April to March)"),
                STYLE_BOLD,
            )
        ],
        [("Sites: " + ", ".join(s["name"] for s in data["sites"]), STYLE_TEXT)],
        [
            (
                NOTE_TEXT + f" Made {dt.date.today():%d %b %Y}.",
                STYLE_NOTE,
            )
        ],
        [],
        head,
    ]
    section = None
    for r in data["rows"]:
        if r["section"] != section:
            section = r["section"]
            rows.append([(section, STYLE_BOLD)])
        whole = r["unit"] in ("km", "kWh", "L")
        style, bold = (
            (STYLE_INT, STYLE_BOLD_INT) if whole else (STYLE_DEC, STYLE_BOLD_DEC)
        )
        line = [(r["label"], STYLE_TEXT), (r["unit"], STYLE_TEXT)]
        line += [(m["values"][r["key"]], style) for m in data["months"]]
        line.append((data["total"][r["key"]], bold))
        rows.append(line)
    rows.append([])
    rows.append(
        [("Site-months submitted", STYLE_BOLD), ("", STYLE_TEXT)]
        + [(m["siteMonths"], STYLE_INT) for m in data["months"]]
        + [(data["coverage"]["siteMonths"], STYLE_BOLD_INT)]
    )
    rows.append(
        [("Waste rows counted", STYLE_BOLD), ("", STYLE_TEXT)]
        + [(m["wasteRows"], STYLE_INT) for m in data["months"]]
        + [(data["coverage"]["wasteRows"], STYLE_BOLD_INT)]
    )
    rows.append([])
    rows.append([("Where each figure comes from", STYLE_BOLD)])
    for r in data["rows"]:
        rows.append([(r["label"], STYLE_TEXT), (r["source"], STYLE_NOTE)])
    return write_xlsx("Month-wise", rows, [44, 11] + [12] * n + [14], freeze=(2, 5))


@router.post("/reports/monthly/excel")
async def monthly_excel(body: MonthlyIn, session: Db, principal: Can_view):
    window = window_of(body.fy, body.start, body.end)
    data = await _monthly(session, window, _in_scope(principal, body.site_ids))
    file_name = "Monthwise_" + re.sub(r"[^A-Za-z0-9-]+", "_", window.label) + ".xlsx"
    return Response(
        content=monthly_file(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{file_name}"'},
    )


@router.get("/reports/runs")
async def runs(
    session: Db,
    principal: Can_view,
    kind: Kind | None = None,
):
    sql = (
        "SELECT r.*, (SELECT array_agg(s.name ORDER BY s.name) FROM esg_sites s "
        "  WHERE s.id = ANY(r.site_ids)) AS site_names FROM esg_report_runs r"
    )
    # a run is listed only when every one of its sites is the caller's
    sql += (
        " WHERE (CAST(:allowed AS uuid[]) IS NULL "
        "OR r.site_ids <@ CAST(:allowed AS uuid[]))"
    )
    params: dict[str, Any] = {"allowed": principal.site_filter()}
    if kind:
        sql += " AND r.kind = :k"
        params["k"] = kind
    rows = (
        (
            await session.execute(
                text(sql + " ORDER BY r.created_at DESC LIMIT 100"), params
            )
        )
        .mappings()
        .all()
    )
    return {
        "runs": [
            {
                "id": str(r["id"]),
                "kind": r["kind"],
                "fy": r["fy"],
                "fyLabel": fy_label(r["fy"]),
                "siteNames": list(r["site_names"] or []),
                "fileName": r["file_name"],
                "overrides": r["overrides"],
                "generatedByName": r["generated_by_name"],
                "createdAt": r["created_at"].isoformat(),
            }
            for r in rows
        ]
    }
