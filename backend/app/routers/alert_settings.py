"""Alerts & escalation settings — Setup master (plan Phase 3.4).

GET returns the saved settings, or the built-in defaults until an admin saves.
Due dates, "overdue" and escalation levels are derived on the client from these
settings and the document/entry dates, so nothing here goes stale.
"""

from __future__ import annotations

import json
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.schemas.alert_settings import AlertSettings
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["alert-settings"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_alerts_edit = Annotated[Principal, Depends(require_permission("master.alerts.edit"))]

KEY = "alerts"
# audit_trail.record_id is a uuid; settings have a text key, so use a fixed id.
_AUDIT_ID = uuid.UUID("00000000-0000-0000-0000-00000000a1e7")


async def _read(session: AsyncSession) -> dict:
    row = (
        (
            await session.execute(
                text("SELECT value, updated_at, updated_by_name FROM esg_settings WHERE key = :k"),
                {"k": KEY},
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        return {**AlertSettings().model_dump(by_alias=True), "updatedAt": None, "updatedByName": None}
    # Re-validate so settings saved by an older version get any new defaults.
    settings = AlertSettings.model_validate(row["value"])
    return {
        **settings.model_dump(by_alias=True),
        "updatedAt": row["updated_at"].isoformat(),
        "updatedByName": row["updated_by_name"],
    }


def block_self_approval(principal: Principal) -> bool:
    """Maker-checker: whoever uploaded a document or submitted a month cannot
    review, accept or approve it themselves — unless they are an Admin (decided
    2026-12-29: the team has two admins). The item and the audit trail keep
    every name, so a self-approval stays visible. The stored setting of the
    same name is no longer read."""
    return principal.role != "admin"


async def two_step_review(session: AsyncSession) -> bool:
    """Whether monthly data needs Reviewer then Approver (BRD §5.1)."""
    value = (
        await session.execute(text("SELECT value FROM esg_settings WHERE key = :k"), {"k": KEY})
    ).scalar()
    return bool(value and value.get("twoStepReview"))


@router.get("/masters/alert-settings")
async def get_alert_settings(session: Db, principal: Can_site_view):
    return await _read(session)


@router.put("/masters/alert-settings")
async def put_alert_settings(body: AlertSettings, session: Db, principal: Can_alerts_edit):
    await session.execute(
        text(
            "INSERT INTO esg_settings (key, value, updated_by_ref, updated_by_name) "
            "VALUES (:k, CAST(:v AS jsonb), :ref, :name) "
            "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "
            "  updated_by_ref = EXCLUDED.updated_by_ref, "
            "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now()"
        ),
        {
            "k": KEY,
            "v": json.dumps(body.model_dump(by_alias=True)),
            "ref": principal.username,
            "name": principal.display_name,
        },
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_settings",
        record_id=_AUDIT_ID,
        action="update",
    )
    await session.commit()
    return await _read(session)
