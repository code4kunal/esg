"""Training and Biannual monitoring per branch (Environment · Labour · OH&S) —
the last two boxes of each branch in the earlier ESMS per-project lifecycle.
Migration 0015.

    Training             /sites/{id}/trainings   sessions → person-hours
                         (feed the Data portal, source 'training')
    Biannual monitoring  /sites/{id}/biannual-reviews   six-monthly review of
                         one branch (H1 Apr–Sep, H2 Oct–Mar); a failed check
                         raises an open monitoring finding in the risk register

Phase 1: the ESG Admin records everything (lifecycle.edit). JSON is camelCase.
"""

from __future__ import annotations

import datetime as dt
import json
import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.schemas.site_monitoring import ChecklistItem
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["site-assurance"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
# Recording site monitoring (inspections, events, training, data book): site staff.
Can_record = Annotated[Principal, Depends(require_permission("monitoring.record"))]

Branch = Literal["environment", "labour", "ohs"]
PS_BY_BRANCH = {"environment": "PS3", "labour": "PS2", "ohs": "PS2"}
RISK_SCORE = {"low": (2, 2), "medium": (3, 3), "high": (4, 4)}


class TrainingIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    branch: Branch
    topic: str = Field(min_length=1, max_length=300)
    training_date: dt.date = Field(alias="trainingDate")
    trainer: str | None = Field(default=None, max_length=200)
    mode: Literal["classroom", "toolbox", "on_the_job", "online", "drill"] = "classroom"
    duration_hours: float = Field(gt=0, le=200, alias="durationHours")
    participants: int = Field(gt=0, le=100000)
    women: int | None = Field(default=None, ge=0)
    attendees: str | None = Field(default=None, max_length=4000)
    evidence_name: str | None = Field(
        default=None, alias="evidenceName", max_length=300
    )
    evidence_key: str | None = Field(default=None, alias="evidenceKey", max_length=600)
    notes: str | None = Field(default=None, max_length=2000)


class ReviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    branch: Branch
    fy: int = Field(ge=2000, le=2100)
    half: Literal[1, 2]
    review_date: dt.date = Field(alias="reviewDate")
    reviewer: str = Field(min_length=1, max_length=200)
    review_type: Literal["internal", "external", "lender"] = Field(
        default="internal", alias="reviewType"
    )
    checklist: list[ChecklistItem] = Field(min_length=1, max_length=200)
    rating: Literal["satisfactory", "needs_improvement", "unsatisfactory"]
    summary: str | None = Field(default=None, max_length=4000)
    next_due: dt.date | None = Field(default=None, alias="nextDue")
    report_name: str | None = Field(default=None, alias="reportName", max_length=300)
    report_key: str | None = Field(default=None, alias="reportKey", max_length=600)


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


def _not_future(d: dt.date, what: str) -> None:
    if d > dt.date.today():
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"the {what} cannot be in the future"
        )


# --------------------------------- training ---------------------------------


def _training_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "branch": r["branch"],
        "topic": r["topic"],
        "trainingDate": r["training_date"].isoformat(),
        "trainer": r["trainer"],
        "mode": r["mode"],
        "durationHours": _num(r["duration_hours"]),
        "participants": r["participants"],
        "women": r["women"],
        "personHours": _num(r["duration_hours"]) * r["participants"],
        "attendees": r["attendees"],
        "evidenceName": r["evidence_name"],
        "hasEvidence": r["evidence_key"] is not None,
        "notes": r["notes"],
        "createdAt": _iso(r["created_at"]),
        "createdByName": r["created_by_name"] or r["created_by_ref"],
    }


@router.get("/trainings")
async def all_trainings(session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_trainings WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) "
        "ORDER BY training_date DESC, created_at DESC",
        {"allowed": principal.site_filter()},
    )
    return {"trainings": [_training_json(r) for r in rows]}


@router.post("/sites/{site_id}/trainings", status_code=status.HTTP_201_CREATED)
async def add_training(
    site_id: uuid.UUID, body: TrainingIn, session: Db, principal: Can_record
):
    await _site_or_404(session, site_id)
    _not_future(body.training_date, "training date")
    if body.women is not None and body.women > body.participants:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "women cannot exceed participants"
        )
    key = require_uploaded(body.evidence_key)
    r = await _row(
        session,
        "INSERT INTO esg_trainings (site_id, branch, topic, training_date, trainer, mode, "
        "  duration_hours, participants, women, attendees, evidence_name, evidence_key, notes, "
        "  created_by_ref, created_by_name) "
        "VALUES (:s, :b, :t, :d, :tr, :m, :h, :p, :w, :a, :en, :ek, :n, :ref, :name) RETURNING *",
        {
            "s": site_id,
            "b": body.branch,
            "t": body.topic.strip(),
            "d": body.training_date,
            "tr": (body.trainer or "").strip() or None,
            "m": body.mode,
            "h": body.duration_hours,
            "p": body.participants,
            "w": body.women,
            "a": (body.attendees or "").strip() or None,
            "en": ((body.evidence_name or "").strip() or None) if key else None,
            "ek": key,
            "n": (body.notes or "").strip() or None,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_trainings",
        record_id=r["id"],
        action="create",
        reason=f"{body.branch}: {body.topic.strip()}",
    )
    await session.commit()
    return _training_json(r)


@router.delete("/trainings/{training_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_training(training_id: uuid.UUID, session: Db, principal: Can_record):
    r = await _row(
        session,
        "DELETE FROM esg_trainings WHERE id = :id RETURNING id",
        {"id": training_id},
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "training not found")
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_trainings",
        record_id=training_id,
        action="delete",
    )
    await session.commit()


@router.get("/trainings/{training_id}/evidence")
async def training_evidence(
    training_id: uuid.UUID, session: Db, principal: Can_site_view
):
    r = await _row(
        session,
        "SELECT evidence_name, evidence_key FROM esg_trainings WHERE id = :id",
        {"id": training_id},
    )
    if r is None or r["evidence_key"] is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no evidence for this training")
    return {
        "downloadUrl": presign_download(r["evidence_key"])["download_url"],
        "fileName": r["evidence_name"],
    }


# ---------------------------- biannual monitoring ---------------------------


def _review_json(r) -> dict:
    items = (
        r["checklist"]
        if isinstance(r["checklist"], list)
        else json.loads(r["checklist"])
    )
    failed = [i for i in items if i.get("result") == "no"]
    answered = [i for i in items if i.get("result") in ("yes", "no")]
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "branch": r["branch"],
        "fy": r["fy"],
        "half": r["half"],
        "reviewDate": r["review_date"].isoformat(),
        "reviewer": r["reviewer"],
        "reviewType": r["review_type"],
        "checklist": items,
        "rating": r["rating"],
        "summary": r["summary"],
        "nextDue": _iso(r["next_due"]),
        "reportName": r["report_name"],
        "hasReport": r["report_key"] is not None,
        "failed": len(failed),
        "passRate": round(100 * (len(answered) - len(failed)) / len(answered), 1)
        if answered
        else None,
        "createdAt": _iso(r["created_at"]),
        "createdByName": r["created_by_name"] or r["created_by_ref"],
    }


@router.get("/biannual-reviews")
async def all_reviews(session: Db, principal: Can_site_view):
    rows = await _rows(
        session,
        "SELECT * FROM esg_biannual_reviews "
        "WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))) "
        "ORDER BY fy DESC, half DESC, branch",
        {"allowed": principal.site_filter()},
    )
    return {"reviews": [_review_json(r) for r in rows]}


@router.post("/sites/{site_id}/biannual-reviews", status_code=status.HTTP_201_CREATED)
async def add_review(
    site_id: uuid.UUID, body: ReviewIn, session: Db, principal: Can_record
):
    """Record the six-monthly review of one branch. Each failed check needs an
    observation and risk level and raises an open monitoring finding."""
    await _site_or_404(session, site_id)
    _not_future(body.review_date, "review date")
    if await _row(
        session,
        "SELECT 1 FROM esg_biannual_reviews WHERE site_id = :s AND branch = :b "
        "AND fy = :fy AND half = :h",
        {"s": site_id, "b": body.branch, "fy": body.fy, "h": body.half},
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "this half-year is already reviewed for this branch",
        )
    for it in body.checklist:
        if it.result == "no" and (it.risk is None or not (it.remark or "").strip()):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"'{it.label}': a failed check needs an observation and a risk level",
            )
    key = require_uploaded(body.report_key)
    half_label = f"FY{body.fy}-{(body.fy + 1) % 100:02d} H{body.half}"
    items = []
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
                    "ps": it.ps_area or PS_BY_BRANCH[body.branch],
                    "title": f"Biannual review {half_label}: {it.label}"[:300],
                    "desc": (it.remark or "").strip() or None,
                    "l": lik,
                    "sv": sev,
                    "mit": (it.corrective_action or "").strip() or None,
                    "ref": principal.username,
                    "name": principal.display_name,
                },
            )
            d["findingId"] = str(f["id"])
        items.append(d)
    r = await _row(
        session,
        "INSERT INTO esg_biannual_reviews (site_id, branch, fy, half, review_date, reviewer, "
        "  review_type, checklist, rating, summary, next_due, report_name, report_key, "
        "  created_by_ref, created_by_name) "
        "VALUES (:s, :b, :fy, :h, :d, :who, :t, CAST(:items AS jsonb), :rating, :sum, :due, "
        "  :rn, :rk, :ref, :name) RETURNING *",
        {
            "s": site_id,
            "b": body.branch,
            "fy": body.fy,
            "h": body.half,
            "d": body.review_date,
            "who": body.reviewer.strip(),
            "t": body.review_type,
            "items": json.dumps(items),
            "rating": body.rating,
            "sum": (body.summary or "").strip() or None,
            "due": body.next_due,
            "rn": ((body.report_name or "").strip() or None) if key else None,
            "rk": key,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_biannual_reviews",
        record_id=r["id"],
        action="create",
        new_status=body.rating,
        reason=f"{body.branch} {half_label}",
    )
    await session.commit()
    return _review_json(r)


@router.get("/biannual-reviews/{review_id}/report")
async def review_report(review_id: uuid.UUID, session: Db, principal: Can_site_view):
    r = await _row(
        session,
        "SELECT report_name, report_key FROM esg_biannual_reviews WHERE id = :id",
        {"id": review_id},
    )
    if r is None or r["report_key"] is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no report for this review")
    return {
        "downloadUrl": presign_download(r["report_key"])["download_url"],
        "fileName": r["report_name"],
    }
