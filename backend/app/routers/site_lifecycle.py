"""The E&S lifecycle per ESG site — what happens after onboarding & compliance
(flow agreed with the user 2026-11-26, from the earlier ESMS module):

    screening → assessment (Brownfield: ESDD · Greenfield: ESIA)
    → risk_category (A highest risk … D lowest)
    → action_plan (Brownfield: ESAP · Greenfield: ESMP) → implementation
    → monitoring (ongoing; monthly data + logs) → risk review:
        "risk category reduced?"  NO  → action plan + implementation reopen
                                  YES → reporting

Steps run in order: a step can start only when the one before it is done.
A step with no row is "not started"; the current step is derived on read.
Labels per site type (ESDD/ESIA, ESAP/ESMP) are the client's job.
The action plan's content is its action items (app/routers/site_actions.py):
completing the plan needs ≥1 action; completing implementation needs every
action done or dropped.
Phase 1: the ESG Admin does every step (permission lifecycle.edit).
JSON is camelCase.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.routers.site_findings import EMPTY_SUMMARY, findings_summary
from app.routers.site_monitoring import monitoring_summary
from app.schemas.site_lifecycle import RiskReviewIn, StepActionIn, StepDocumentIn
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["site-lifecycle"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_lifecycle_edit = Annotated[Principal, Depends(require_permission("lifecycle.edit"))]

STEPS = ("screening", "assessment", "risk_category", "action_plan", "implementation")
# Steps whose output is a report — completing them needs the report's name.
NEEDS_DOCUMENT = {"assessment", "action_plan"}


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


def _step_json(r) -> dict:
    return {
        "status": r["status"],
        "notes": r["notes"],
        "documentName": r["document_name"],
        "hasDocument": r["document_key"] is not None,
        "startedAt": _iso(r["started_at"]),
        "completedAt": _iso(r["completed_at"]),
        "completedByName": r["completed_by_name"],
        "revision": r["revision"],
        "decision": r["decision"],
        "updatedAt": _iso(r["updated_at"]),
        "updatedByName": r["updated_by_name"] or r["updated_by_ref"],
    }


def _review_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "previousCategory": r["previous_category"],
        "newCategory": r["new_category"],
        "reduced": r["reduced"],
        "notes": r["notes"],
        "reviewedAt": _iso(r["reviewed_at"]),
        "reviewedByName": r["reviewed_by_name"] or r["reviewed_by_ref"],
    }


async def _lifecycles(
    session: AsyncSession, site_ids: list[uuid.UUID] | None
) -> list[dict]:
    where = "s.active" + (" AND s.id = ANY(:ids)" if site_ids is not None else "")
    sites = await _rows(
        session,
        f"SELECT s.id, s.risk_category, t.key AS site_type_key "
        f"FROM esg_sites s JOIN site_types t ON t.id = s.site_type_id WHERE {where}",
        {"ids": site_ids} if site_ids is not None else {},
    )
    if not sites:
        return []
    ids = [s["id"] for s in sites]
    steps = await _rows(
        session,
        "SELECT * FROM esg_site_lifecycle_steps WHERE site_id = ANY(:ids)",
        {"ids": ids},
    )
    reviews = await _rows(
        session,
        "SELECT * FROM esg_site_risk_reviews WHERE site_id = ANY(:ids) ORDER BY reviewed_at DESC",
        {"ids": ids},
    )
    action_counts = await _rows(
        session,
        "SELECT site_id, count(*) FILTER (WHERE status <> 'dropped') AS total, "
        "  count(*) FILTER (WHERE status = 'open') AS open, "
        "  count(*) FILTER (WHERE status = 'open' AND due_date < current_date) AS overdue "
        "FROM esg_site_actions WHERE site_id = ANY(:ids) GROUP BY site_id",
        {"ids": ids},
    )
    by_site: dict[uuid.UUID, dict] = {
        s["id"]: {
            "siteId": str(s["id"]),
            "siteTypeKey": s["site_type_key"],
            "riskCategory": s["risk_category"],
            "steps": {},
            "reviews": [],
            "actions": {"total": 0, "open": 0, "overdue": 0},
            "findings": dict(EMPTY_SUMMARY),
        }
        for s in sites
    }
    for sid, fs in (await findings_summary(session, ids)).items():
        by_site[sid]["findings"] = fs
    for ac in action_counts:
        by_site[ac["site_id"]]["actions"] = {
            "total": ac["total"],
            "open": ac["open"],
            "overdue": ac["overdue"],
        }
    for st in steps:
        by_site[st["site_id"]]["steps"][st["step_key"]] = _step_json(st)
    since = {
        st["site_id"]: st["completed_at"]
        for st in steps
        if st["step_key"] == "implementation" and st["status"] == "done"
    }
    for sid, ms in (await monitoring_summary(session, ids, since)).items():
        by_site[sid]["monitoring"] = ms
    for rv in reviews:
        by_site[rv["site_id"]]["reviews"].append(_review_json(rv))
    return list(by_site.values())


async def _one(session: AsyncSession, site_id: uuid.UUID) -> dict:
    found = await _lifecycles(session, [site_id])
    if not found:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")
    return found[0]


async def _audit(session, principal, site_id, action, **kw):
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_site_lifecycle",
        record_id=site_id,
        action=action,
        **kw,
    )


# --------------------------------- reads ----------------------------------


@router.get("/lifecycle")
async def all_lifecycles(session: Db, principal: Can_site_view):
    """Every active site's lifecycle (steps, risk category, risk reviews)."""
    return {
        "steps": list(STEPS),
        "sites": await _lifecycles(session, principal.site_filter()),
    }


@router.get("/sites/{site_id}/lifecycle")
async def site_lifecycle(site_id: uuid.UUID, session: Db, principal: Can_site_view):
    return await _one(session, site_id)


# --------------------------------- writes ---------------------------------


@router.put("/sites/{site_id}/lifecycle/{step}")
async def act_on_step(
    site_id: uuid.UUID,
    step: str,
    body: StepActionIn,
    session: Db,
    principal: Can_lifecycle_edit,
):
    if step not in STEPS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown lifecycle step")
    current = await _one(session, site_id)
    steps = current["steps"]
    idx = STEPS.index(step)
    mine = steps.get(step)
    previous = STEPS[idx - 1] if idx > 0 else None
    later_done = any(steps.get(s, {}).get("status") == "done" for s in STEPS[idx + 1 :])
    who = {"ref": principal.username, "name": principal.display_name}
    notes = body.notes.strip() if body.notes is not None else None
    doc = body.document_name.strip() if body.document_name is not None else None
    doc_key = require_uploaded(body.document_key)

    if body.action in ("start", "complete"):
        if (
            step != "screening"
            and steps.get("screening", {}).get("decision") == "no_go"
        ):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "screening decided No-Go — the site stops there",
            )
        if previous and steps.get(previous, {}).get("status") != "done":
            raise HTTPException(
                status.HTTP_409_CONFLICT, f"finish the '{previous}' step first"
            )
        if mine and mine["status"] == "done":
            raise HTTPException(
                status.HTTP_409_CONFLICT, "this step is already done — reopen it"
            )

    if body.action == "complete":
        final_doc = doc if doc is not None else (mine or {}).get("documentName")
        if step in NEEDS_DOCUMENT and not final_doc:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "add the report's name to complete this step",
            )
        findings = current["findings"]
        if step == "screening" and body.decision is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "record the screening decision (Go, Go with conditions or No-Go)",
            )
        if step == "assessment" and findings["assessed"] == 0:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "record what the assessment checked and found before completing it",
            )
        if (
            step == "assessment"
            and current["siteTypeKey"] == "greenfield"
            and findings["impactsUnmitigated"] > 0
        ):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"potential impact analysis: {findings['impactsUnmitigated']} impact(s) "
                "have no mitigation measure yet",
            )
        if (
            step == "risk_category"
            and body.risk_category is not None
            and body.risk_category != findings["suggestedCategory"]
            and not (notes or (mine or {}).get("notes"))
        ):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"the findings suggest category {findings['suggestedCategory']} — "
                f"give the reason for choosing {body.risk_category}",
            )
        if step == "action_plan" and findings["unanswered"] > 0:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"{findings['unanswered']} open gap(s) have no action yet — "
                "add an action for each",
            )
        if step == "implementation" and current["actions"]["open"] > 0:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"{current['actions']['open']} action(s) still open — close or drop them first",
            )
        if step == "risk_category" and body.risk_category is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "choose the risk category (A–D)"
            )

    if body.action == "reopen":
        if not mine or mine["status"] != "done":
            raise HTTPException(
                status.HTTP_409_CONFLICT, "only a done step can be reopened"
            )
        if later_done:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "a later step is already done — reopen that one first",
            )
        await session.execute(
            text(
                "UPDATE esg_site_lifecycle_steps SET status = 'in_progress', "
                "  completed_at = NULL, completed_by_ref = NULL, completed_by_name = NULL, "
                "  revision = revision + 1, notes = COALESCE(:notes, notes), "
                "  updated_by_ref = :ref, updated_by_name = :name, updated_at = now() "
                "WHERE site_id = :site AND step_key = :step"
            ),
            {"site": site_id, "step": step, "notes": notes, **who},
        )
    else:
        done = body.action == "complete"
        await session.execute(
            text(
                "INSERT INTO esg_site_lifecycle_steps (site_id, step_key, status, notes, "
                "  document_name, document_key, decision, completed_at, completed_by_ref, "
                "  completed_by_name, updated_by_ref, updated_by_name) "
                "VALUES (:site, :step, :status, :notes, :doc, :doc_key, :decision, "
                "  CASE WHEN :done THEN now() END, CASE WHEN :done THEN :ref END, "
                "  CASE WHEN :done THEN :name END, :ref, :name) "
                "ON CONFLICT (site_id, step_key) DO UPDATE SET status = EXCLUDED.status, "
                "  notes = COALESCE(EXCLUDED.notes, esg_site_lifecycle_steps.notes), "
                "  document_name = COALESCE(EXCLUDED.document_name, "
                "    esg_site_lifecycle_steps.document_name), "
                "  document_key = CASE WHEN EXCLUDED.document_name IS NOT NULL "
                "    THEN EXCLUDED.document_key ELSE esg_site_lifecycle_steps.document_key END, "
                "  decision = COALESCE(EXCLUDED.decision, esg_site_lifecycle_steps.decision), "
                "  completed_at = EXCLUDED.completed_at, "
                "  completed_by_ref = EXCLUDED.completed_by_ref, "
                "  completed_by_name = EXCLUDED.completed_by_name, "
                "  updated_by_ref = EXCLUDED.updated_by_ref, "
                "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now()"
            ),
            {
                "site": site_id,
                "step": step,
                "status": "done" if done else "in_progress",
                "notes": notes,
                "doc": doc,
                "doc_key": doc_key,
                "decision": body.decision if step == "screening" else None,
                "done": done,
                **who,
            },
        )
        if done and step == "risk_category":
            await session.execute(
                text(
                    "UPDATE esg_sites SET risk_category = :c, updated_at = now() WHERE id = :id"
                ),
                {"c": body.risk_category, "id": site_id},
            )

    await _audit(
        session,
        principal,
        site_id,
        f"lifecycle.{body.action}",
        previous_status=(mine or {}).get("status"),
        new_status="in_progress" if body.action != "complete" else "done",
        reason=step
        if body.risk_category is None
        else f"{step}: category {body.risk_category}",
    )
    await session.commit()
    return await _one(session, site_id)


# Steps that produce a report (screening's is optional).
REPORT_STEPS = {"screening", "assessment", "action_plan"}


@router.put("/sites/{site_id}/lifecycle/{step}/document")
async def attach_step_document(
    site_id: uuid.UUID,
    step: str,
    body: StepDocumentIn,
    session: Db,
    principal: Can_lifecycle_edit,
):
    """Attach or replace the report of a started or finished step (e.g. the
    screening report uploaded after the step was completed). Status unchanged."""
    if step not in REPORT_STEPS:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "this step has no report"
        )
    key = require_uploaded(body.document_key)
    r = await _row(
        session,
        "UPDATE esg_site_lifecycle_steps SET document_name = :n, document_key = :k, "
        "  updated_by_ref = :ref, updated_by_name = :name, updated_at = now() "
        "WHERE site_id = :s AND step_key = :step RETURNING site_id",
        {
            "n": body.document_name.strip(),
            "k": key,
            "ref": principal.username,
            "name": principal.display_name,
            "s": site_id,
            "step": step,
        },
    )
    if r is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "start the step before attaching its report"
        )
    await _audit(
        session,
        principal,
        site_id,
        "lifecycle.document",
        new_status=step,
        reason=body.document_name.strip(),
    )
    await session.commit()
    return await _one(session, site_id)


@router.get("/sites/{site_id}/lifecycle/{step}/download")
async def download_step_document(
    site_id: uuid.UUID, step: str, session: Db, principal: Can_site_view
):
    """A short-lived link to the step's uploaded report."""
    r = await _row(
        session,
        "SELECT document_name, document_key FROM esg_site_lifecycle_steps "
        "WHERE site_id = :s AND step_key = :k",
        {"s": site_id, "k": step},
    )
    if r is None or r["document_key"] is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no file for this step")
    return {
        "downloadUrl": presign_download(r["document_key"])["download_url"],
        "fileName": r["document_name"],
    }


@router.post("/sites/{site_id}/risk-reviews", status_code=status.HTTP_201_CREATED)
async def record_risk_review(
    site_id: uuid.UUID,
    body: RiskReviewIn,
    session: Db,
    principal: Can_lifecycle_edit,
):
    """The "risk category reduced?" check (flow point 7), once the plan is
    implemented AND monitored: it needs a site EHS inspection (6A) and a
    submitted data-book month (6B) since implementation was completed, and a
    residual score on every assessed gap. The residual category (derived)
    is the suggestion; choosing another needs the reason in the notes.
    Not reduced → the action plan and implementation reopen (new revision).
    D is the lowest category, so staying at D counts as reduced. Once a review
    was reduced (maintain operations), a periodic review that keeps the
    category also counts as reduced; only a higher risk reopens the plan."""
    current = await _one(session, site_id)
    if any(current["steps"].get(s, {}).get("status") != "done" for s in STEPS):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "a risk review needs every step done — the site must be in monitoring",
        )
    mon = current["monitoring"]
    if mon["inspectionsSinceImplementation"] == 0:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "record a site EHS inspection after implementation before the risk review",
        )
    if mon["monthsSinceImplementation"] == 0:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "submit at least one month of monitoring data after implementation "
            "before the risk review",
        )
    if current["findings"]["residualMissing"]:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{current['findings']['residualMissing']} gap(s) still need a residual "
            "score (likelihood × severity after the plan)",
        )
    previous = current["riskCategory"]
    if previous is None:  # defensive: risk_category step done always sets it
        raise HTTPException(
            status.HTTP_409_CONFLICT, "the site has no risk category yet"
        )
    new = body.risk_category
    # Maintaining operations after a reduced review: a periodic review that
    # keeps the category holds the lower risk profile; only a rise reopens.
    maintaining = bool(current["reviews"]) and current["reviews"][0]["reduced"]
    reduced = (
        new > previous or new == previous == "D" or (maintaining and new == previous)
    )
    who = {"ref": principal.username, "name": principal.display_name}

    await session.execute(
        text(
            "INSERT INTO esg_site_risk_reviews (site_id, previous_category, new_category, "
            "  reduced, notes, reviewed_by_ref, reviewed_by_name) "
            "VALUES (:site, :prev, :new, :reduced, :notes, :ref, :name)"
        ),
        {
            "site": site_id,
            "prev": previous,
            "new": new,
            "reduced": reduced,
            "notes": body.notes.strip(),
            **who,
        },
    )
    await session.execute(
        text(
            "UPDATE esg_sites SET risk_category = :c, updated_at = now() WHERE id = :id"
        ),
        {"c": new, "id": site_id},
    )
    if not reduced:
        await session.execute(
            text(
                "UPDATE esg_site_lifecycle_steps SET status = 'in_progress', "
                "  completed_at = NULL, completed_by_ref = NULL, completed_by_name = NULL, "
                "  revision = revision + 1, updated_by_ref = :ref, updated_by_name = :name, "
                "  updated_at = now() "
                "WHERE site_id = :site AND step_key IN ('action_plan', 'implementation')"
            ),
            {"site": site_id, **who},
        )
    await _audit(
        session,
        principal,
        site_id,
        "lifecycle.risk_review",
        previous_status=previous,
        new_status=new,
        reason="reduced" if reduced else "not reduced: action plan reopened",
    )
    await session.commit()
    return await _one(session, site_id)
