"""Monthly data entry per ESG site (plan Phase 3.3, "Monthly data entry").

Each active ESG site enters its site indicators (grid electricity, diesel,
water, solar, training hours…) once per month:

    (none) --save--> draft --submit--> submitted --approve--> approved
    submitted / approved --return(reason)--> returned --save/submit--> submitted

Approval is one step (decided 2026-11-25); Setup can turn on two-step review.
Maker-checker is always enforced (2026-12-07): whoever submitted a month cannot
review or approve it, and in two-step mode the reviewer cannot also approve it.
"selfApproved" stays in the JSON for months approved before that. Reports use
approved months only.

Indicators are the indicator_definitions master (applies_to = 'site').
JSON is camelCase.
"""

from __future__ import annotations

import re
import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.routers.alert_settings import block_self_approval, two_step_review
from app.schemas.site_monthly import PERIOD_PATTERN, MonthlyReturnIn, MonthlySaveIn
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["site-monthly"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_data_enter = Annotated[Principal, Depends(require_permission("data.enter"))]
Can_data_review = Annotated[Principal, Depends(require_permission("data.review"))]
Can_data_approve = Annotated[Principal, Depends(require_permission("data.approve"))]

_PERIOD_RE = re.compile(PERIOD_PATTERN)
EDITABLE = ("draft", "returned")


def _check_period(period: str) -> str:
    if not _PERIOD_RE.match(period):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "period must be YYYY-MM"
        )
    if period > date.today().strftime("%Y-%m"):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "cannot enter data for a future month"
        )
    return period


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


def _num(v: Decimal | None) -> float | None:
    return float(v) if v is not None else None


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


async def _site_indicators(session: AsyncSession):
    return await _rows(
        session,
        "SELECT id, code, name, unit, scope, definition FROM indicator_definitions "
        "WHERE active AND applies_to = 'site' ORDER BY sort_order, code",
    )


def _entry_json(r, values: dict[str, float | None]) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "period": r["period"],
        "status": r["status"],
        "notes": r["notes"],
        "returnReason": r["return_reason"],
        "values": values,
        "updatedAt": _iso(r["updated_at"]),
        "updatedByName": r["updated_by_name"] or r["updated_by_ref"],
        "submittedAt": _iso(r["submitted_at"]),
        "submittedBy": r["submitted_by_ref"],
        "submittedByName": r["submitted_by_name"],
        "reviewedAt": _iso(r["reviewed_at"]),
        "reviewedBy": r["reviewed_by_ref"],
        "reviewedByName": r["reviewed_by_name"],
        "approvedAt": _iso(r["approved_at"]),
        "approvedByName": r["approved_by_name"],
        "selfApproved": r["status"] == "approved"
        and r["approved_by_ref"] is not None
        and r["approved_by_ref"] == r["submitted_by_ref"],
    }


async def _entries(session: AsyncSession, where: str, params: dict) -> list[dict]:
    rows = await _rows(session, f"SELECT * FROM esg_site_monthly WHERE {where}", params)
    if not rows:
        return []
    vals = await _rows(
        session,
        "SELECT monthly_id, indicator_id, actual FROM esg_site_monthly_values "
        "WHERE monthly_id = ANY(:ids)",
        {"ids": [r["id"] for r in rows]},
    )
    by_entry: dict[uuid.UUID, dict[str, float | None]] = {}
    for v in vals:
        by_entry.setdefault(v["monthly_id"], {})[str(v["indicator_id"])] = _num(
            v["actual"]
        )
    return [_entry_json(r, by_entry.get(r["id"], {})) for r in rows]


async def _entry(session: AsyncSession, site_id: uuid.UUID, period: str) -> dict | None:
    found = await _entries(
        session,
        "site_id = :site_id AND period = :period",
        {"site_id": site_id, "period": period},
    )
    return found[0] if found else None


async def _active_site_or_404(session: AsyncSession, site_id: uuid.UUID) -> None:
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id AND active", {"id": site_id}
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")


async def _audit(session, principal, record_id, action, **kw):
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_site_monthly",
        record_id=record_id,
        action=action,
        **kw,
    )


# --------------------------------- reads ----------------------------------


@router.get("/monthly-data")
async def month_overview(
    session: Db,
    principal: Can_site_view,
    period: Annotated[str, Query(pattern=PERIOD_PATTERN)],
):
    """The site indicators, and every entry made for `period` (sites with no
    entry yet simply have none — the client shows them as "Not started")."""
    indicators = await _site_indicators(session)
    entries = await _entries(
        session,
        "period = :period AND site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[]))))",
        {"period": period, "allowed": principal.site_filter()},
    )
    return {
        "period": period,
        "indicators": [
            {
                "id": str(i["id"]),
                "code": i["code"],
                "name": i["name"],
                "unit": i["unit"],
                "scope": i["scope"],
                "definition": i["definition"],
            }
            for i in indicators
        ],
        "entries": entries,
    }


@router.get("/monthly-data/review-queue")
async def review_queue(session: Db, principal: Can_site_view):
    """Every submitted month waiting for approval, oldest submission first,
    with the site indicators so the reviewer can see the figures."""
    indicators = await _site_indicators(session)
    entries = await _entries(
        session,
        "status IN ('submitted', 'reviewed') "
        "AND site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) "
        "ORDER BY submitted_at",
        {"allowed": principal.site_filter()},
    )
    return {
        "indicators": [
            {
                "id": str(i["id"]),
                "code": i["code"],
                "name": i["name"],
                "unit": i["unit"],
            }
            for i in indicators
        ],
        "entries": entries,
    }


# --------------------------------- writes ---------------------------------


@router.put("/sites/{site_id}/monthly-data/{period}")
async def save_month(
    site_id: uuid.UUID,
    period: str,
    body: MonthlySaveIn,
    session: Db,
    principal: Can_data_enter,
):
    """Create or update the draft. Allowed while draft or returned."""
    _check_period(period)
    await _active_site_or_404(session, site_id)

    allowed = {i["id"] for i in await _site_indicators(session)}
    unknown = [k for k in body.values if k not in allowed]
    if unknown:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "unknown or inactive indicator in values",
        )
    if any(v is not None and v < 0 for v in body.values.values()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "values cannot be negative"
        )

    # Atomic: insert, or update only while editable (no read-then-write gap).
    row = await _row(
        session,
        "INSERT INTO esg_site_monthly (site_id, period, notes, updated_by_ref, updated_by_name) "
        "VALUES (:site_id, :period, :notes, :ref, :name) "
        "ON CONFLICT (site_id, period) DO UPDATE SET "
        "  notes = COALESCE(EXCLUDED.notes, esg_site_monthly.notes), "
        "  updated_by_ref = EXCLUDED.updated_by_ref, "
        "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now() "
        "WHERE esg_site_monthly.status IN ('draft', 'returned') "
        "RETURNING id, (xmax = 0) AS created",
        {
            "site_id": site_id,
            "period": period,
            "notes": body.notes,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    if row is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "this month is already submitted — return it before changing values",
        )

    for indicator_id, actual in body.values.items():
        if actual is None:
            await session.execute(
                text(
                    "DELETE FROM esg_site_monthly_values "
                    "WHERE monthly_id = :mid AND indicator_id = :iid"
                ),
                {"mid": row["id"], "iid": indicator_id},
            )
        else:
            await session.execute(
                text(
                    "INSERT INTO esg_site_monthly_values (monthly_id, indicator_id, actual) "
                    "VALUES (:mid, :iid, :actual) "
                    "ON CONFLICT (monthly_id, indicator_id) DO UPDATE SET actual = EXCLUDED.actual"
                ),
                {"mid": row["id"], "iid": indicator_id, "actual": actual},
            )

    await _audit(
        session, principal, row["id"], "create" if row["created"] else "update"
    )
    await session.commit()
    return await _entry(session, site_id, period)


@router.post("/sites/{site_id}/monthly-data/{period}/submit")
async def submit_month(
    site_id: uuid.UUID, period: str, session: Db, principal: Can_data_enter
):
    """Submit once every site indicator has a value (0 is a value)."""
    _check_period(period)
    entry = await _entry(session, site_id, period)
    if entry is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "nothing saved for this month yet"
        )
    if entry["status"] not in EDITABLE:
        raise HTTPException(status.HTTP_409_CONFLICT, f"already {entry['status']}")

    from app.routers.data_portal import missing_required, month_bounds, snapshot

    missing = await missing_required(session, site_id, period)
    if missing:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "fill every indicator before submitting (enter 0 if none): "
            + ", ".join(missing),
        )

    await session.execute(
        text(
            "UPDATE esg_site_monthly SET status = 'submitted', return_reason = NULL, "
            "  submitted_by_ref = :ref, submitted_by_name = :name, submitted_at = now(), "
            "  updated_at = now() "
            "WHERE id = :id"
        ),
        {
            "id": uuid.UUID(entry["id"]),
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await snapshot(session, uuid.UUID(entry["id"]), site_id, period)
    await session.execute(
        text(
            "UPDATE esg_site_monitoring SET status = 'submitted', submitted_at = now(), "
            "  submitted_by_name = :name WHERE site_id = :s AND period = :p"
        ),
        {"s": site_id, "p": month_bounds(period)[0], "name": principal.display_name},
    )
    await _audit(
        session,
        principal,
        uuid.UUID(entry["id"]),
        "submit",
        previous_status=entry["status"],
        new_status="submitted",
    )
    await session.commit()
    return await _entry(session, site_id, period)


@router.post("/sites/{site_id}/monthly-data/{period}/return")
async def return_month(
    site_id: uuid.UUID,
    period: str,
    body: MonthlyReturnIn,
    session: Db,
    principal: Can_data_review,
):
    """Send a submitted month back for correction, with a reason."""
    reason = body.reason.strip()
    if not reason:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "a reason is required"
        )
    entry = await _entry(session, site_id, period)
    if entry is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "nothing saved for this month yet"
        )
    if entry["status"] not in ("submitted", "reviewed", "approved"):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "only a submitted, reviewed or approved month can be returned",
        )

    await session.execute(
        text(
            "UPDATE esg_site_monthly SET status = 'returned', return_reason = :reason, "
            "  approved_by_ref = NULL, approved_by_name = NULL, approved_at = NULL, "
            "  reviewed_by_ref = NULL, reviewed_by_name = NULL, reviewed_at = NULL, "
            "  updated_at = now() WHERE id = :id"
        ),
        {"id": uuid.UUID(entry["id"]), "reason": reason},
    )
    from app.routers.data_portal import month_bounds

    await session.execute(
        text(
            "UPDATE esg_site_monitoring SET status = 'draft', submitted_at = NULL, "
            "  submitted_by_name = NULL WHERE site_id = :s AND period = :p"
        ),
        {"s": site_id, "p": month_bounds(period)[0]},
    )
    await _audit(
        session,
        principal,
        uuid.UUID(entry["id"]),
        "return",
        previous_status=entry["status"],
        new_status="returned",
        reason=reason,
    )
    await session.commit()
    return await _entry(session, site_id, period)


@router.post("/sites/{site_id}/monthly-data/{period}/approve")
async def approve_month(
    site_id: uuid.UUID, period: str, session: Db, principal: Can_data_approve
):
    """Approve a month — it then counts in reports. One step: from submitted.
    Two-step review on (Setup): only after a reviewer marked it reviewed."""
    entry = await _entry(session, site_id, period)
    if entry is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "nothing saved for this month yet"
        )
    two_step = await two_step_review(session)
    allowed = ("reviewed",) if two_step else ("submitted", "reviewed")
    if entry["status"] not in allowed:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "review this month first (two-step review is on)"
            if two_step and entry["status"] == "submitted"
            else "only a submitted month can be approved",
        )
    previous = entry["status"]
    who = await _row(
        session,
        "SELECT submitted_by_ref, reviewed_by_ref FROM esg_site_monthly WHERE id = :id",
        {"id": uuid.UUID(entry["id"])},
    )
    if who["submitted_by_ref"] == principal.username and await block_self_approval(session):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "you submitted this month — someone else must approve it",
        )
    if (
        two_step
        and who["reviewed_by_ref"] == principal.username
        and await block_self_approval(session)
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "you reviewed this month — a different person must approve it",
        )

    await session.execute(
        text(
            "UPDATE esg_site_monthly SET status = 'approved', approved_by_ref = :ref, "
            "  approved_by_name = :name, approved_at = now(), updated_at = now() "
            "WHERE id = :id AND status IN ('submitted', 'reviewed')"
        ),
        {
            "id": uuid.UUID(entry["id"]),
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await _audit(
        session,
        principal,
        uuid.UUID(entry["id"]),
        "approve",
        previous_status=previous,
        new_status="approved",
    )
    await session.commit()
    return await _entry(session, site_id, period)


@router.post("/sites/{site_id}/monthly-data/{period}/review")
async def review_month(
    site_id: uuid.UUID, period: str, session: Db, principal: Can_data_review
):
    """Two-step review (BRD §5.1): the ESG Reviewer checks a submitted month
    and passes it to the Approver. Only when two-step review is on."""
    if not await two_step_review(session):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "two-step review is off — approve the month directly",
        )
    entry = await _entry(session, site_id, period)
    if entry is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "nothing saved for this month yet"
        )
    if entry["status"] != "submitted":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "only a submitted month can be reviewed"
        )
    submitted_by = (
        await _row(
            session,
            "SELECT submitted_by_ref FROM esg_site_monthly WHERE id = :id",
            {"id": uuid.UUID(entry["id"])},
        )
    )["submitted_by_ref"]
    if submitted_by == principal.username and await block_self_approval(session):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "you submitted this month — someone else must review it",
        )
    await session.execute(
        text(
            "UPDATE esg_site_monthly SET status = 'reviewed', reviewed_by_ref = :ref, "
            "  reviewed_by_name = :name, reviewed_at = now(), updated_at = now() "
            "WHERE id = :id AND status = 'submitted'"
        ),
        {
            "id": uuid.UUID(entry["id"]),
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await _audit(
        session,
        principal,
        uuid.UUID(entry["id"]),
        "review",
        previous_status="submitted",
        new_status="reviewed",
    )
    await session.commit()
    return await _entry(session, site_id, period)
