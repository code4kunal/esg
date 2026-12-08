"""Escalations computed on the server (email trigger).

GET  /escalations          open tasks with due date, days overdue and level,
                           for the sites this person can see (site.view).
GET  /escalations/preview  today's notifications per recipient RULE, before
                           the SiteOps lookup (master.alerts.edit, every site).
POST /escalations/run      run the email job now: dry | send | baseline.
GET  /escalations/runs     recent runs, with failures (Setup → Last runs).

The GETs accept ?today=YYYY-MM-DD to look at another day (preview / testing).
"""

from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.routers.alert_settings import _read as read_alert_settings
from app.routers.site_setup import build_state
from app.schemas.site_setup import CamelModel
from app.services import escalation

router = APIRouter(tags=["escalations"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_alerts_edit = Annotated[Principal, Depends(require_permission("master.alerts.edit"))]


async def load_open_actions(
    session: AsyncSession, allowed: list[uuid.UUID] | None
) -> list[dict]:
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, site_id, title, owner_ref, owner_name, due_date, status "
                    "FROM esg_site_actions WHERE status = 'open' "
                    "AND (CAST(:allowed AS uuid[]) IS NULL "
                    "     OR site_id = ANY(CAST(:allowed AS uuid[])))"
                ),
                {"allowed": allowed},
            )
        )
        .mappings()
        .all()
    )
    return [
        {
            "id": str(r["id"]),
            "siteId": str(r["site_id"]),
            "title": r["title"],
            "ownerRef": r["owner_ref"],
            "ownerName": r["owner_name"],
            "dueDate": r["due_date"].isoformat(),
            "status": r["status"],
        }
        for r in rows
    ]


async def run_compute(
    session: AsyncSession, allowed: list[uuid.UUID] | None, today: date | None = None
) -> dict:
    """Load everything and compute one day's escalations (used by the job)."""
    state = await build_state(session, allowed)
    settings = await read_alert_settings(session)
    actions = await load_open_actions(session, allowed)
    return escalation.compute(state, settings, actions, today or escalation.today_ist())


@router.get("/escalations")
async def list_escalations(
    session: Db,
    principal: Can_site_view,
    today: Annotated[date | None, Query()] = None,
):
    result = await run_compute(session, principal.site_filter(), today)
    return {"today": result["today"], "tasks": result["tasks"]}


@router.get("/escalations/preview")
async def preview_escalations(
    session: Db,
    principal: Can_alerts_edit,
    today: Annotated[date | None, Query()] = None,
):
    return await run_compute(session, None, today)


# ------------------------------ email job ---------------------------------


class RunIn(CamelModel):
    # dry: preview only; send: email now (test or live, as set in Setup);
    # baseline: mark everything due today as known, send nothing (go-live).
    mode: Literal["dry", "send", "baseline"] = "dry"


@router.post("/escalations/run")
async def run_now(body: RunIn, session: Db, principal: Can_alerts_edit):
    """Run today's escalation emails now — what the daily job does."""
    from app.services import escalation_job

    try:
        report = await escalation_job.run(session, body.mode)
    except escalation_job.JobBusy as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    return report.as_dict()


@router.get("/escalations/runs")
async def list_runs(
    session: Db,
    principal: Can_alerts_edit,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT id, run_date, mode, started_at, finished_at, emails_sent, "
                    "emails_failed, items_new, skipped, error FROM esg_escalation_runs "
                    "ORDER BY started_at DESC LIMIT :n"
                ),
                {"n": limit},
            )
        )
        .mappings()
        .all()
    )
    failed = (
        (
            await session.execute(
                text(
                    "SELECT run_id, recipient_name, recipient_email, error FROM "
                    "esg_notification_log WHERE status = 'failed' AND run_id = ANY(:ids) "
                    "GROUP BY run_id, recipient_name, recipient_email, error"
                ),
                {"ids": [r["id"] for r in rows]},
            )
        )
        .mappings()
        .all()
    )
    by_run: dict = {}
    for f in failed:
        by_run.setdefault(f["run_id"], []).append(
            {"name": f["recipient_name"], "email": f["recipient_email"], "error": f["error"]}
        )
    return [
        {
            "id": str(r["id"]),
            "runDate": r["run_date"].isoformat(),
            "mode": r["mode"],
            "startedAt": r["started_at"].isoformat(),
            "finishedAt": r["finished_at"].isoformat() if r["finished_at"] else None,
            "emailsSent": r["emails_sent"],
            "emailsFailed": r["emails_failed"],
            "itemsNew": r["items_new"],
            "skipped": r["skipped"],
            "error": r["error"],
            "failures": by_run.get(r["id"], []),
        }
        for r in rows
    ]
