"""Findings & risk register per ESG site — the link between the assessment and
the risk category (flow points 3, 4A-1/4B-1, 4A-2/4B-2, 4B-3).

Each row is something checked (result 'adequate') or found (result 'gap':
a red flag, risk, impact or compliance gap), tagged with an IFC Performance
Standard and scored likelihood × severity (1–5 each → 1–25).

    score ≥ 15 → A · 10–14 → B · 5–9 → C · below 5, or no open gap → D

The suggested category comes from the highest OPEN gap score and is derived on
read. ESAP/ESMP actions answer gaps (esg_site_actions.finding_id); a gap is
closed once its actions are done. Phase 1: Admin does everything
(lifecycle.edit). JSON is camelCase.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.schemas.site_findings import FindingCloseIn, FindingIn, FindingPatch
from app.schemas.site_monitoring import ResidualIn
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["site-findings"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_lifecycle_edit = Annotated[Principal, Depends(require_permission("lifecycle.edit"))]


def category_for(score: int | None) -> str:
    if score is None or score < 5:
        return "D"
    if score >= 15:
        return "A"
    if score >= 10:
        return "B"
    return "C"


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


def _json(r, actions: dict[uuid.UUID, dict] | None = None) -> dict:
    score = (
        r["likelihood"] * r["severity"] if r["likelihood"] and r["severity"] else None
    )
    residual = (
        r["residual_likelihood"] * r["residual_severity"]
        if r["residual_likelihood"] and r["residual_severity"]
        else None
    )
    a = (actions or {}).get(r["id"], {"total": 0, "open": 0})
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "source": r["source"],
        "psArea": r["ps_area"],
        "title": r["title"],
        "description": r["description"],
        "result": r["result"],
        "kind": r["kind"],
        "likelihood": r["likelihood"],
        "severity": r["severity"],
        "score": score,
        "mitigation": r["mitigation"],
        "residualLikelihood": r["residual_likelihood"],
        "residualSeverity": r["residual_severity"],
        "residualScore": residual,
        "status": r["status"],
        "closedNote": r["closed_note"],
        "closedAt": _iso(r["closed_at"]),
        "createdAt": _iso(r["created_at"]),
        "createdByName": r["created_by_name"] or r["created_by_ref"],
        "actions": a,
    }


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


async def _action_counts(session: AsyncSession, finding_ids: list[uuid.UUID]):
    if not finding_ids:
        return {}
    rows = await _rows(
        session,
        "SELECT finding_id, count(*) FILTER (WHERE status <> 'dropped') AS total, "
        "  count(*) FILTER (WHERE status = 'open') AS open "
        "FROM esg_site_actions WHERE finding_id = ANY(:ids) GROUP BY finding_id",
        {"ids": finding_ids},
    )
    return {r["finding_id"]: {"total": r["total"], "open": r["open"]} for r in rows}


async def findings_json(session: AsyncSession, where: str, params: dict) -> list[dict]:
    rows = await _rows(
        session,
        f"SELECT * FROM esg_site_findings WHERE {where} "
        "ORDER BY (status = 'closed'), (result = 'adequate'), "
        "  coalesce(likelihood * severity, 0) DESC, created_at",
        params,
    )
    counts = await _action_counts(session, [r["id"] for r in rows])
    return [_json(r, counts) for r in rows]


async def findings_summary(session: AsyncSession, site_ids: list[uuid.UUID]) -> dict:
    """Per site: counts and the suggested risk category (for the lifecycle)."""
    rows = await _rows(
        session,
        "SELECT f.site_id, "
        "  count(*) AS total, "
        "  count(*) FILTER (WHERE f.source = 'assessment') AS assessed, "
        "  count(*) FILTER (WHERE f.result = 'gap') AS gaps, "
        "  count(*) FILTER (WHERE f.result = 'gap' AND f.status = 'open') AS open_gaps, "
        "  count(*) FILTER (WHERE f.kind = 'red_flag' AND f.status = 'open') AS red_flags, "
        "  max(f.likelihood * f.severity) FILTER (WHERE f.result = 'gap' AND f.status = 'open') "
        "    AS max_score, "
        "  count(*) FILTER (WHERE f.result = 'gap' AND f.status = 'open' AND NOT EXISTS ("
        "    SELECT 1 FROM esg_site_actions a WHERE a.finding_id = f.id AND a.status <> 'dropped'"
        "  )) AS unanswered, "
        # At the risk review every assessed gap gets a residual score; open
        # monitoring gaps (from inspections) count at their own score.
        "  count(*) FILTER (WHERE f.result = 'gap' AND f.source <> 'monitoring' "
        "    AND f.residual_likelihood IS NULL) AS residual_missing, "
        "  max(CASE WHEN f.result = 'gap' AND f.source <> 'monitoring' "
        "    THEN f.residual_likelihood * f.residual_severity "
        "    WHEN f.result = 'gap' AND f.status = 'open' "
        "    THEN f.likelihood * f.severity END) AS residual_max, "
        # Greenfield ESIA: potential impact analysis (impacts and their mitigation)
        "  count(*) FILTER (WHERE f.source = 'assessment' AND f.result = 'gap' "
        "    AND f.kind = 'impact') AS impacts, "
        "  count(*) FILTER (WHERE f.source = 'assessment' AND f.result = 'gap' "
        "    AND f.kind = 'impact' AND f.status = 'open' "
        "    AND coalesce(btrim(f.mitigation), '') = '') AS impacts_unmitigated "
        "FROM esg_site_findings f WHERE f.site_id = ANY(:ids) GROUP BY f.site_id",
        {"ids": site_ids},
    )
    out = {}
    for r in rows:
        out[r["site_id"]] = {
            "total": r["total"],
            "assessed": r["assessed"],
            "gaps": r["gaps"],
            "openGaps": r["open_gaps"],
            "redFlags": r["red_flags"],
            "unanswered": r["unanswered"],
            "maxScore": r["max_score"],
            "suggestedCategory": category_for(r["max_score"]),
            "residualMissing": r["residual_missing"],
            "residualMax": r["residual_max"],
            "residualCategory": category_for(r["residual_max"]),
            "impacts": r["impacts"],
            "impactsUnmitigated": r["impacts_unmitigated"],
        }
    return out


EMPTY_SUMMARY = {
    "total": 0,
    "assessed": 0,
    "gaps": 0,
    "openGaps": 0,
    "redFlags": 0,
    "unanswered": 0,
    "maxScore": None,
    "suggestedCategory": "D",
    "residualMissing": 0,
    "residualMax": None,
    "residualCategory": "D",
    "impacts": 0,
    "impactsUnmitigated": 0,
}


async def _finding_or_404(session: AsyncSession, finding_id: uuid.UUID):
    r = await _row(
        session,
        "SELECT * FROM esg_site_findings WHERE id = :id "
        "AND site_id IN (SELECT id FROM esg_sites WHERE active)",
        {"id": finding_id},
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "finding not found")
    return r


async def _audit(session, principal, rid, action, previous=None, new=None, reason=None):
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_site_findings",
        record_id=rid,
        action=action,
        previous_status=previous,
        new_status=new,
        reason=reason,
    )


def _check_gap(result: str, kind, likelihood, severity) -> None:
    if result == "gap" and (kind is None or likelihood is None or severity is None):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "a gap needs its type, likelihood and severity",
        )


# --------------------------------- reads ----------------------------------


@router.get("/findings")
async def all_findings(session: Db, principal: Can_site_view):
    """The risk register across all active sites."""
    return {
        "findings": await findings_json(
            session,
            "site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[]))))",
            {"allowed": principal.site_filter()},
        )
    }


@router.get("/sites/{site_id}/findings")
async def site_findings(site_id: uuid.UUID, session: Db, principal: Can_site_view):
    return {"findings": await findings_json(session, "site_id = :s", {"s": site_id})}


# --------------------------------- writes ---------------------------------


@router.post("/sites/{site_id}/findings", status_code=status.HTTP_201_CREATED)
async def add_finding(
    site_id: uuid.UUID, body: FindingIn, session: Db, principal: Can_lifecycle_edit
):
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id AND active", {"id": site_id}
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")
    _check_gap(body.result, body.kind, body.likelihood, body.severity)
    if body.source == "assessment":
        screening = await _row(
            session,
            "SELECT status, decision FROM esg_site_lifecycle_steps "
            "WHERE site_id = :s AND step_key = 'screening'",
            {"s": site_id},
        )
        if screening is None or screening["status"] != "done":
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "finish the E&S screening before the assessment",
            )
        if screening["decision"] == "no_go":
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "screening decided No-Go — the site stops here",
            )
    adequate = body.result == "adequate"
    r = await _row(
        session,
        "INSERT INTO esg_site_findings (site_id, source, ps_area, title, description, result, "
        "  kind, likelihood, severity, mitigation, created_by_ref, created_by_name) "
        "VALUES (:site, :source, :ps, :title, :desc, :result, :kind, :l, :s, :mit, :ref, :name) "
        "RETURNING *",
        {
            "site": site_id,
            "source": body.source,
            "ps": body.ps_area,
            "title": body.title.strip(),
            "desc": (body.description or "").strip() or None,
            "result": body.result,
            "kind": None if adequate else body.kind,
            "l": None if adequate else body.likelihood,
            "s": None if adequate else body.severity,
            "mit": (body.mitigation or "").strip() or None,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await _audit(
        session,
        principal,
        r["id"],
        "create",
        new=body.result,
        reason=body.title.strip(),
    )
    await session.commit()
    return _json(r)


@router.patch("/findings/{finding_id}")
async def edit_finding(
    finding_id: uuid.UUID,
    body: FindingPatch,
    session: Db,
    principal: Can_lifecycle_edit,
):
    current = await _finding_or_404(session, finding_id)
    if current["status"] != "open":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "reopen the finding before editing it"
        )
    fields = body.model_dump(exclude_unset=True)
    merged = {**dict(current), **fields}
    _check_gap(
        merged["result"], merged["kind"], merged["likelihood"], merged["severity"]
    )
    if merged["result"] == "adequate":
        fields.update(kind=None, likelihood=None, severity=None)
    for k in ("title", "description", "mitigation"):
        if k in fields and fields[k] is not None:
            fields[k] = fields[k].strip() or (None if k != "title" else fields[k])
    if not fields:
        return (await findings_json(session, "id = :id", {"id": finding_id}))[0]
    sets = ", ".join(f"{k} = :{k}" for k in fields)
    await session.execute(
        text(f"UPDATE esg_site_findings SET {sets}, updated_at = now() WHERE id = :id"),
        {**fields, "id": finding_id},
    )
    await _audit(session, principal, finding_id, "update", "open", "open")
    await session.commit()
    return (await findings_json(session, "id = :id", {"id": finding_id}))[0]


@router.delete("/findings/{finding_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_finding(
    finding_id: uuid.UUID, session: Db, principal: Can_lifecycle_edit
):
    """Only a mistake with no actions attached can be deleted; otherwise close it."""
    await _finding_or_404(session, finding_id)
    if await _row(
        session,
        "SELECT 1 FROM esg_site_actions WHERE finding_id = :id",
        {"id": finding_id},
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "actions are linked to this finding — close it instead",
        )
    await session.execute(
        text("DELETE FROM esg_site_findings WHERE id = :id"), {"id": finding_id}
    )
    await _audit(session, principal, finding_id, "delete", "open", None)
    await session.commit()


@router.post("/findings/{finding_id}/close")
async def close_finding(
    finding_id: uuid.UUID,
    body: FindingCloseIn,
    session: Db,
    principal: Can_lifecycle_edit,
):
    current = await _finding_or_404(session, finding_id)
    if current["status"] != "open":
        raise HTTPException(status.HTTP_409_CONFLICT, "the finding is already closed")
    open_actions = await _row(
        session,
        "SELECT count(*) AS n FROM esg_site_actions WHERE finding_id = :id AND status = 'open'",
        {"id": finding_id},
    )
    if open_actions["n"]:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{open_actions['n']} linked action(s) still open — close them first",
        )
    await session.execute(
        text(
            "UPDATE esg_site_findings SET status = 'closed', closed_note = :note, "
            "  closed_at = now(), updated_at = now() WHERE id = :id"
        ),
        {"note": body.note.strip(), "id": finding_id},
    )
    await _audit(
        session, principal, finding_id, "close", "open", "closed", body.note.strip()
    )
    await session.commit()
    return (await findings_json(session, "id = :id", {"id": finding_id}))[0]


@router.post("/findings/{finding_id}/reopen")
async def reopen_finding(
    finding_id: uuid.UUID, session: Db, principal: Can_lifecycle_edit
):
    current = await _finding_or_404(session, finding_id)
    if current["status"] == "open":
        raise HTTPException(status.HTTP_409_CONFLICT, "the finding is already open")
    await session.execute(
        text(
            "UPDATE esg_site_findings SET status = 'open', closed_note = NULL, closed_at = NULL, "
            "  updated_at = now() WHERE id = :id"
        ),
        {"id": finding_id},
    )
    await _audit(session, principal, finding_id, "reopen", "closed", "open")
    await session.commit()
    return (await findings_json(session, "id = :id", {"id": finding_id}))[0]


@router.put("/findings/{finding_id}/residual")
async def set_residual(
    finding_id: uuid.UUID, body: ResidualIn, session: Db, principal: Can_lifecycle_edit
):
    """Residual likelihood × severity after the plan is implemented — set at
    the "risk reduced?" review, on open or closed gaps."""
    current = await _finding_or_404(session, finding_id)
    if current["result"] != "gap":
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "only a gap has a residual score"
        )
    r = await _row(
        session,
        "UPDATE esg_site_findings SET residual_likelihood = :l, residual_severity = :s, "
        "  updated_at = now() WHERE id = :id RETURNING *",
        {"l": body.residual_likelihood, "s": body.residual_severity, "id": finding_id},
    )
    await _audit(
        session,
        principal,
        finding_id,
        "residual",
        new=str(body.residual_likelihood * body.residual_severity),
    )
    await session.commit()
    counts = await _action_counts(session, [finding_id])
    return _json(r, counts)
