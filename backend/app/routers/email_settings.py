"""Escalation email settings — Setup → Alerts & escalation → Email.

GET  /masters/email-settings          the settings
PUT  /masters/email-settings          save
GET  /masters/email-settings/status   is the ESG event set up in SiteOps?
POST /masters/email-settings/test     send one test email through SiteOps

Email goes out through the SiteOps email engine (services/mailer.py); ESG
holds no mailbox password. All need master.alerts.edit (ESG Admin); every
save is audited.
"""

from __future__ import annotations

import time
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.schemas.email_settings import EmailSettingsIn, TestEmailIn
from app.services import escalation_email, mailer
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["email-settings"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_alerts_edit = Annotated[
    Principal, Depends(require_permission("master.alerts.edit"))
]

# audit_trail.record_id is a uuid; settings have a text key, so a fixed id.
_AUDIT_ID = uuid.UUID("00000000-0000-0000-0000-0000000e3a11")


@router.get("/masters/email-settings")
async def get_email_settings(session: Db, principal: Can_alerts_edit):
    return mailer.public_view(await mailer.read_raw(session))


@router.put("/masters/email-settings")
async def put_email_settings(
    body: EmailSettingsIn, session: Db, principal: Can_alerts_edit
):
    await mailer.write(
        session,
        body.model_dump(by_alias=True),
        principal.username,
        principal.display_name,
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="esg_settings",
        record_id=_AUDIT_ID,
        action="update",
    )
    await session.commit()
    return mailer.public_view(await mailer.read_raw(session))


@router.get("/masters/email-settings/status")
async def email_platform_status(principal: Can_alerts_edit):
    return await mailer.platform_status()


@router.post("/masters/email-settings/test")
async def send_test_email(body: TestEmailIn, principal: Can_alerts_edit):
    """Hand one test email to SiteOps for the given address."""
    subject, text, html = escalation_email.render_test(get_settings().ESG_APP_URL)
    # A fresh key each time: a test is meant to send again when asked.
    key = mailer.idempotency_key("test", body.to.lower(), str(time.time_ns()))
    [err] = await mailer.send_batch(
        [
            mailer.Outgoing(
                to=body.to, subject=subject, text=text, html=html, idempotency_key=key
            )
        ]
    )
    if err:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Test email not sent: {err}")
    return {"sent": True, "to": body.to}
