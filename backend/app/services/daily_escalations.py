"""The daily escalation email timer, inside the backend.

Every minute the backend asks "is today's run due and not done yet?". It is due
from 09:00 IST. A backend that was down or restarting at 09:00 catches up when
it is back, until 21:00; after that the day is left out (the next morning's run
picks up everything still unsent).

Once a day, however many containers run: esg_settings key 'escalation_timer'
holds the last day handled, read and written under a Postgres advisory lock
that is held for the whole run (a crash releases it).

- Email off in Setup at the time → the day counts as handled, so switching it
  on later never sends at once; the first emails go out the next morning.
- SiteOps unreachable, or live emails that failed → tried again after 15
  minutes, 3 times in all. Live emails already sent are never sent twice
  (esg_notification_log and the idempotency key).

Runs only with ESG_ESCALATION_TIMER=true (production), so a developer's copy
never emails anyone.
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, time, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import AsyncSessionLocal
from app.services import escalation_job
from app.services.escalation import IST

logger = logging.getLogger(__name__)

KEY = "escalation_timer"
START = time(9, 0)
END = time(21, 0)
MAX_TRIES = 3
RETRY_AFTER = timedelta(minutes=15)
CHECK_EVERY = 60  # seconds
_LOCK_ID = 7_710_043  # not escalation_job's lock: that one guards a single run


async def _save(session: AsyncSession, state: dict) -> None:
    await session.execute(
        text(
            "INSERT INTO esg_settings (key, value, updated_by_ref, updated_by_name) "
            "VALUES (:k, CAST(:v AS jsonb), 'system', 'Daily timer') "
            "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), "
            "updated_by_ref = EXCLUDED.updated_by_ref, "
            "updated_by_name = EXCLUDED.updated_by_name"
        ),
        {"k": KEY, "v": json.dumps(state)},
    )


async def tick(now: datetime | None = None) -> str:
    """One check. Returns what happened: early | late | busy | done | wait |
    ran | failed."""
    now = (now or datetime.now(IST)).astimezone(IST)
    if now.time() < START:
        return "early"
    if now.time() >= END:
        return "late"
    today = now.date().isoformat()

    async with AsyncSessionLocal() as guard, guard.begin():
        got = await guard.scalar(
            text("SELECT pg_try_advisory_xact_lock(:id)"), {"id": _LOCK_ID}
        )
        if not got:
            return "busy"  # another container is running it
        state = (
            await guard.scalar(
                text("SELECT value FROM esg_settings WHERE key = :k"), {"k": KEY}
            )
            or {}
        )
        if state.get("date") != today:
            state = {"date": today, "done": False, "tries": 0}
        if state["done"]:
            return "done"
        last = state.get("lastTry")
        if last and now - datetime.fromisoformat(last) < RETRY_AFTER:
            return "wait"

        error: str | None = None
        try:
            async with AsyncSessionLocal() as session:
                report = await escalation_job.run(session, "send", now.date())
            failed = sum(1 for e in report.emails if e.status == "failed")
            if report.email_on:  # off is a choice, not a failure
                error = report.error
                # Test sends repeat on purpose, so only live failures are retried.
                if failed and not report.test_mode:
                    error = f"{failed} email(s) failed"
            logger.info(
                "daily escalations %s: email %s, %d email(s), %d failed%s",
                today,
                "off"
                if not report.email_on
                else "test mode"
                if report.test_mode
                else "live",
                len(report.emails),
                failed,
                f", error: {error}" if error else "",
            )
        except Exception as exc:  # the timer must outlive any one bad run
            logger.exception("daily escalations %s: run failed", today)
            error = type(exc).__name__

        tries = state["tries"] + 1
        await _save(
            guard,
            {
                "date": today,
                "done": error is None or tries >= MAX_TRIES,
                "tries": tries,
                "lastTry": now.isoformat(),
                "error": error,
            },
        )
        return "failed" if error else "ran"


async def run_forever() -> None:
    logger.info("daily escalations: timer on, %s IST", START.strftime("%H:%M"))
    while True:
        try:
            await tick()
        except Exception:
            logger.exception("daily escalations: check failed")
        await asyncio.sleep(CHECK_EVERY)
