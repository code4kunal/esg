"""Escalation email settings, and sending through the SiteOps email engine.

ESG does not hold a mailbox or an SMTP password. It is a *producer* on the
SiteOps email engine (EMAIL_ENGINE_GUIDE §10): for each email it publishes one
event, and SiteOps sends it from its own mailbox with its own retries and
delivery log.

    POST {EA_PLATFORM_BASE_URL}/notifications/internal/events   X-Service-Key
    { "event": EVENT, "idempotency_key": …, "source_service": "esg",
      "context": { "recipient_email": …, "subject": …, "html_body": …,
                   "text_body": …, … } }

The email itself (subject, Outlook-safe HTML, plain text) is still rendered by
ESG (services/escalation_email.py) and carried in the context, so the SiteOps
template only places it:

    subject  {{ subject }}
    html     {{ html_body | safe }}
    text     {{ text_body | safe }}

Each event names exactly one person in `recipient_email` (the engine's
"direct recipient from the context"), which keeps ESG's rule that only people
with ESG access get mail. The SiteOps notification type must therefore have
NO role-based recipient rule — a rule would also mail everyone in that role.

Settings (on/off, test mode, test address, copy owner) live in esg_settings
under key 'email'.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.schemas.email_settings import EmailSettingsBase

KEY = "email"
EVENT = "esg:escalation:daily-summary"
SOURCE = "esg"
TIMEOUT = 30


class EmailNotReady(RuntimeError):
    """ESG cannot hand email to SiteOps (says what is missing)."""


# ------------------------------- settings ---------------------------------


async def read_raw(session: AsyncSession) -> dict:
    """The stored document, or {} before the first save."""
    row = (
        (
            await session.execute(
                text(
                    "SELECT value, updated_at, updated_by_name FROM esg_settings WHERE key = :k"
                ),
                {"k": KEY},
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        return {}
    return {
        **(row["value"] or {}),
        "_updatedAt": row["updated_at"].isoformat(),
        "_updatedByName": row["updated_by_name"],
    }


_FIELDS = set(EmailSettingsBase.model_fields) | {
    f.alias for f in EmailSettingsBase.model_fields.values() if f.alias
}


def settings_from(raw: dict) -> EmailSettingsBase:
    # Older documents also hold SMTP fields (host, passwordEnc, …): ignored.
    return EmailSettingsBase.model_validate(
        {k: v for k, v in raw.items() if k in _FIELDS}
    )


def public_view(raw: dict) -> dict:
    return {
        **settings_from(raw).model_dump(by_alias=True),
        "event": EVENT,
        "serviceKeySet": bool(get_settings().SERVICE_API_KEY),
        "updatedAt": raw.get("_updatedAt"),
        "updatedByName": raw.get("_updatedByName"),
    }


async def write(session: AsyncSession, doc: dict, ref: str, name: str) -> None:
    await session.execute(
        text(
            "INSERT INTO esg_settings (key, value, updated_by_ref, updated_by_name) "
            "VALUES (:k, CAST(:v AS jsonb), :ref, :name) "
            "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "
            "  updated_by_ref = EXCLUDED.updated_by_ref, "
            "  updated_by_name = EXCLUDED.updated_by_name, updated_at = now()"
        ),
        {"k": KEY, "v": json.dumps(doc), "ref": ref, "name": name},
    )


# -------------------------------- sending ---------------------------------


@dataclass
class Outgoing:
    to: str
    subject: str
    text: str
    html: str
    # Deterministic, so a re-run of the same email is a no-op in SiteOps.
    idempotency_key: str = ""
    extra: dict = field(default_factory=dict)  # more template variables


def idempotency_key(*parts: str) -> str:
    """ESG_ESCALATION:<date>:<address>:<hash of the rest> — stable per email."""
    head, rest = parts[:2], parts[2:]
    digest = hashlib.sha256("|".join(rest).encode()).hexdigest()[:16]
    return ":".join(("ESG_ESCALATION", *head, digest))


def _base() -> tuple[str, dict[str, str]]:
    s = get_settings()
    if not s.SERVICE_API_KEY:
        raise EmailNotReady(
            "the SiteOps service key (SERVICE_API_KEY) is not set on the server"
        )
    return s.EA_PLATFORM_BASE_URL.rstrip("/"), {
        s.SERVICE_API_KEY_HEADER: s.SERVICE_API_KEY
    }


def _body(msg: Outgoing) -> dict:
    return {
        "event": EVENT,  # the envelope field is `event`, not `event_key`
        "idempotency_key": msg.idempotency_key,
        "source_service": SOURCE,
        "context": {
            **msg.extra,
            "recipient_email": msg.to,
            "subject": msg.subject,
            "html_body": msg.html,
            "text_body": msg.text,
        },
    }


def _outcome(resp: httpx.Response) -> str | None:
    """None when SiteOps took the email, else why not (short, user-readable)."""
    if resp.status_code >= 500:
        return f"SiteOps email engine error ({resp.status_code}) — will retry on the next run"
    if resp.status_code == 409:
        return "SiteOps refused a repeat of this email with different content (idempotency conflict)"
    if resp.status_code >= 400:
        detail = resp.text[:200].replace("\n", " ")
        return f"SiteOps rejected the email ({resp.status_code}): {detail}"
    data = (resp.json() or {}).get("data") or {}
    flows = data.get("workflows") or []
    if any(w.get("status") in ("enqueued", "replayed") for w in flows):
        return None
    if not flows:
        return (
            f"SiteOps has no email set up for the event '{EVENT}' — add the event "
            "mapping in SiteOps → Settings → Email Configuration"
        )
    states = ", ".join(sorted({str(w.get("status")) for w in flows}))
    if "definition_disabled" in states:
        return "the ESG notification type is switched off in SiteOps"
    return f"SiteOps did not queue the email ({states})"


async def send_batch(
    messages: list[Outgoing], *, client: httpx.AsyncClient | None = None
) -> list[str | None]:
    """Publish one event per email; per message None (queued) or the reason."""
    if not messages:
        return []
    try:
        base, headers = _base()
    except EmailNotReady as exc:
        return [str(exc)] * len(messages)
    own = client is None
    client = client or httpx.AsyncClient(timeout=TIMEOUT)
    results: list[str | None] = []
    try:
        for msg in messages:
            try:
                resp = await client.post(
                    f"{base}/notifications/internal/events",
                    headers=headers,
                    json=_body(msg),
                )
                results.append(_outcome(resp))
            except httpx.RequestError as exc:
                results.append(f"SiteOps unreachable ({exc.__class__.__name__})")
    finally:
        if own:
            await client.aclose()
    return results


async def platform_status(client: httpx.AsyncClient | None = None) -> dict:
    """Is the ESG event wired up in SiteOps? Read-only (service key may GET config)."""
    try:
        base, headers = _base()
    except EmailNotReady as exc:
        return {"ready": False, "problem": str(exc)}
    own = client is None
    client = client or httpx.AsyncClient(timeout=10)
    try:
        cfg = f"{base}/notifications/config"
        maps = await client.get(f"{cfg}/event-mappings", headers=headers)
        if maps.status_code != 200:
            return {"ready": False, "problem": f"SiteOps returned {maps.status_code}"}
        mine = [
            m
            for m in maps.json()
            if m.get("event_key") == EVENT and m.get("is_enabled")
        ]
        if not mine:
            return {
                "ready": False,
                "problem": f"no enabled event mapping for '{EVENT}' in SiteOps yet",
            }
        types = await client.get(f"{cfg}/notification-types", headers=headers)
        defs = {t["id"]: t for t in (types.json() if types.status_code == 200 else [])}
        enabled = [
            m for m in mine if defs.get(m.get("definition_id"), {}).get("is_enabled")
        ]
        if not enabled:
            return {
                "ready": False,
                "problem": "the ESG notification type is off in SiteOps",
            }
        rules = await client.get(
            f"{cfg}/recipient-rules",
            headers=headers,
            params={"definition_id": enabled[0]["definition_id"]},
        )
        active_rules = [
            r
            for r in (rules.json() if rules.status_code == 200 else [])
            if r.get("is_active")
        ]
        provider = await client.get(f"{cfg}/providers", headers=headers)
        sender = next(
            (
                p
                for p in (provider.json() if provider.status_code == 200 else [])
                if p.get("is_active")
            ),
            None,
        )
        return {
            "ready": True,
            "problem": None,
            "template": f"{enabled[0].get('template_key')} {enabled[0].get('template_version')}",
            "sender": sender.get("from_address") if sender else None,
            # A role rule would mail everyone holding that role, not just ESG people.
            "warning": (
                f"{len(active_rules)} recipient rule(s) are set on the ESG notification type "
                "in SiteOps — they send every email to those roles too; remove them"
                if active_rules
                else None
            ),
        }
    except (httpx.RequestError, ValueError) as exc:
        return {
            "ready": False,
            "problem": f"SiteOps unreachable ({exc.__class__.__name__})",
        }
    finally:
        if own:
            await client.aclose()
