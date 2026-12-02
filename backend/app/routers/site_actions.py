"""ESAP / ESMP action items per ESG site — the content of the lifecycle's
"action plan" step, and what the "implement" step tracks to closure.

    open --close(evidence or note)--> done
    open --drop(reason)-->            dropped
    done / dropped --reopen-->        open

Actions can be added once the site's risk category is set (the assessment has
told us what to fix). Each action records the plan revision it was added in.
The lifecycle router enforces: action plan needs ≥1 action; implement needs
every action done or dropped. "Overdue" is derived on the client.
Phase 1: the ESG Admin does everything (permission lifecycle.edit).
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
from app.schemas.site_actions import ActionCloseIn, ActionDropIn, ActionIn, ActionPatch
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["site-actions"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_lifecycle_edit = Annotated[Principal, Depends(require_permission("lifecycle.edit"))]

_SELECT = "SELECT * FROM esg_site_actions"
_ORDER = " ORDER BY (status <> 'open'), due_date, created_at"


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


def _json(r) -> dict:
    return {
        "id": str(r["id"]),
        "siteId": str(r["site_id"]),
        "planRevision": r["plan_revision"],
        "findingId": str(r["finding_id"]) if r["finding_id"] else None,
        "title": r["title"],
        "description": r["description"],
        "category": r["category"],
        "ownerRef": r["owner_ref"],
        "ownerName": r["owner_name"],
        "dueDate": _iso(r["due_date"]),
        "status": r["status"],
        "evidenceName": r["evidence_name"],
        "hasEvidence": r["evidence_key"] is not None,
        "closureNote": r["closure_note"],
        "closedAt": _iso(r["closed_at"]),
        "closedByName": r["closed_by_name"],
        "createdAt": _iso(r["created_at"]),
        "createdByName": r["created_by_name"] or r["created_by_ref"],
    }


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


async def _action_or_404(session: AsyncSession, action_id: uuid.UUID):
    r = await _row(
        session,
        f"{_SELECT} WHERE id = :id AND site_id IN (SELECT id FROM esg_sites WHERE active)",
        {"id": action_id},
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "action not found")
    return r


async def _audit(
    session, principal, action_id, action, previous=None, new=None, reason=None
):
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_site_actions",
        record_id=action_id,
        action=action,
        previous_status=previous,
        new_status=new,
        reason=reason,
    )


async def _check_finding(session, site_id, finding_id) -> None:
    if finding_id is None:
        return
    if not await _row(
        session,
        "SELECT 1 FROM esg_site_findings WHERE id = :f AND site_id = :s",
        {"f": finding_id, "s": site_id},
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "that finding does not belong to this site",
        )


# --------------------------------- reads ----------------------------------


@router.get("/actions")
async def all_actions(session: Db, principal: Can_site_view):
    """Every action on active sites, open first by due date (Tasks → Plan actions)."""
    rows = await _rows(
        session,
        f"{_SELECT} WHERE site_id IN (SELECT id FROM esg_sites WHERE active AND (CAST(:allowed AS uuid[]) IS NULL OR id = ANY(CAST(:allowed AS uuid[])))){_ORDER}",
        {"allowed": principal.site_filter()},
    )
    return {"actions": [_json(r) for r in rows]}


@router.get("/sites/{site_id}/actions")
async def site_actions(site_id: uuid.UUID, session: Db, principal: Can_site_view):
    rows = await _rows(session, f"{_SELECT} WHERE site_id = :s{_ORDER}", {"s": site_id})
    return {"actions": [_json(r) for r in rows]}


@router.get("/actions/{action_id}/evidence")
async def download_evidence(
    action_id: uuid.UUID, session: Db, principal: Can_site_view
):
    """A short-lived link to the action's uploaded evidence."""
    r = await _action_or_404(session, action_id)
    if r["evidence_key"] is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, "no evidence file for this action"
        )
    return {
        "downloadUrl": presign_download(r["evidence_key"])["download_url"],
        "fileName": r["evidence_name"],
    }


# --------------------------------- writes ---------------------------------


@router.post("/sites/{site_id}/actions", status_code=status.HTTP_201_CREATED)
async def add_action(
    site_id: uuid.UUID, body: ActionIn, session: Db, principal: Can_lifecycle_edit
):
    site = await _row(
        session,
        "SELECT s.risk_category, "
        "  (SELECT revision FROM esg_site_lifecycle_steps "
        "   WHERE site_id = s.id AND step_key = 'action_plan') AS plan_revision "
        "FROM esg_sites s WHERE s.id = :id AND s.active",
        {"id": site_id},
    )
    if site is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")
    if site["risk_category"] is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "set the site's risk category before adding actions",
        )
    await _check_finding(session, site_id, body.finding_id)
    r = await _row(
        session,
        "INSERT INTO esg_site_actions (site_id, plan_revision, title, description, category, "
        "  owner_ref, owner_name, due_date, finding_id, created_by_ref, created_by_name) "
        "VALUES (:site, :rev, :title, :desc, :cat, :owner, :owner_name, :due, :finding, "
        "  :ref, :name) "
        "RETURNING *",
        {
            "site": site_id,
            "rev": site["plan_revision"] or 1,
            "title": body.title.strip(),
            "desc": (body.description or "").strip() or None,
            "cat": body.category,
            "owner": body.owner_ref,
            "owner_name": body.owner_name,
            "due": body.due_date,
            "finding": body.finding_id,
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await _audit(
        session, principal, r["id"], "create", new="open", reason=body.title.strip()
    )
    await session.commit()
    return _json(r)


@router.patch("/actions/{action_id}")
async def edit_action(
    action_id: uuid.UUID, body: ActionPatch, session: Db, principal: Can_lifecycle_edit
):
    current = await _action_or_404(session, action_id)
    if current["status"] != "open":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "reopen the action before editing it"
        )
    fields = body.model_dump(exclude_unset=True)
    if not fields:
        return _json(current)
    if "finding_id" in fields:
        await _check_finding(session, current["site_id"], fields["finding_id"])
    if "title" in fields:
        fields["title"] = fields["title"].strip()
    if "description" in fields:
        fields["description"] = (fields["description"] or "").strip() or None
    sets = ", ".join(f"{k} = :{k}" for k in fields)
    r = await _row(
        session,
        f"UPDATE esg_site_actions SET {sets}, updated_at = now() WHERE id = :id RETURNING *",
        {**fields, "id": action_id},
    )
    await _audit(session, principal, action_id, "update", "open", "open")
    await session.commit()
    return _json(r)


@router.post("/actions/{action_id}/close")
async def close_action(
    action_id: uuid.UUID,
    body: ActionCloseIn,
    session: Db,
    principal: Can_lifecycle_edit,
):
    current = await _action_or_404(session, action_id)
    if current["status"] != "open":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "only an open action can be closed"
        )
    evidence = (body.evidence_name or "").strip() or None
    note = (body.note or "").strip() or None
    evidence_key = require_uploaded(body.evidence_key)
    if evidence_key and not evidence:
        evidence = evidence_key.split("/", 1)[1]
    if not evidence and not note:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "add evidence or a note on what was done",
        )
    r = await _row(
        session,
        "UPDATE esg_site_actions SET status = 'done', evidence_name = :ev, "
        "  evidence_key = :ev_key, closure_note = :note, "
        "  closed_at = now(), closed_by_ref = :ref, closed_by_name = :name, updated_at = now() "
        "WHERE id = :id RETURNING *",
        {
            "ev": evidence,
            "ev_key": evidence_key,
            "note": note,
            "ref": principal.username,
            "name": principal.display_name,
            "id": action_id,
        },
    )
    await _audit(session, principal, action_id, "close", "open", "done")
    await session.commit()
    return _json(r)


@router.post("/actions/{action_id}/drop")
async def drop_action(
    action_id: uuid.UUID, body: ActionDropIn, session: Db, principal: Can_lifecycle_edit
):
    current = await _action_or_404(session, action_id)
    if current["status"] != "open":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "only an open action can be dropped"
        )
    r = await _row(
        session,
        "UPDATE esg_site_actions SET status = 'dropped', closure_note = :reason, "
        "  closed_at = now(), closed_by_ref = :ref, closed_by_name = :name, updated_at = now() "
        "WHERE id = :id RETURNING *",
        {
            "reason": body.reason.strip(),
            "ref": principal.username,
            "name": principal.display_name,
            "id": action_id,
        },
    )
    await _audit(
        session, principal, action_id, "drop", "open", "dropped", body.reason.strip()
    )
    await session.commit()
    return _json(r)


@router.post("/actions/{action_id}/reopen")
async def reopen_action(
    action_id: uuid.UUID, session: Db, principal: Can_lifecycle_edit
):
    current = await _action_or_404(session, action_id)
    if current["status"] == "open":
        raise HTTPException(status.HTTP_409_CONFLICT, "the action is already open")
    impl = await _row(
        session,
        "SELECT status FROM esg_site_lifecycle_steps "
        "WHERE site_id = :s AND step_key = 'implementation'",
        {"s": current["site_id"]},
    )
    if impl is not None and impl["status"] == "done":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "implementation is done — reopen that step first"
        )
    r = await _row(
        session,
        "UPDATE esg_site_actions SET status = 'open', evidence_name = NULL, evidence_key = NULL, "
        "  closure_note = NULL, "
        "  closed_at = NULL, closed_by_ref = NULL, closed_by_name = NULL, updated_at = now() "
        "WHERE id = :id RETURNING *",
        {"id": action_id},
    )
    await _audit(session, principal, action_id, "reopen", current["status"], "open")
    await session.commit()
    return _json(r)
