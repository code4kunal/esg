"""One run of the daily escalation email job.

    compute (services/escalation.py)
      → recipients from SiteOps: only people with ESG access and an email
      → drop what each address already got (esg_notification_log)
      → dry run: report only | baseline: mark as already known | send
      → log every notification per address, and the run itself

Modes
  dry       nothing written or sent (preview / --dry-run)
  baseline  mark everything due today as known WITHOUT sending — for go-live,
            so people are not flooded with old overdue items
  send      email on (Setup): test mode → everything to the test address,
            logged as 'test' (does not count as sent); live → real people,
            logged 'sent' / 'failed'. "Sent" = handed to the SiteOps email
            engine, which delivers and retries (services/mailer.py)

Who gets what (decision 2026-12-08: only users whose SiteOps role carries an
ESG permission):
  named person without ESG access / email → their "to" items go to the ESG
    Admins instead (noted in `skipped`); a copy to them is simply dropped
  ESG Admins / a site's reviewers → see services/siteops_directory.py
Two runs at once are blocked with a Postgres advisory lock.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from datetime import date
from typing import Literal

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.services import escalation_email, mailer
from app.services.siteops_directory import (
    Directory,
    Person,
    SiteOpsUnavailable,
    load_directory,
)

logger = logging.getLogger(__name__)

Mode = Literal["dry", "baseline", "send"]
_LOCK_ID = 7_710_042  # pg advisory lock: one escalation run at a time


class JobBusy(RuntimeError):
    pass


@dataclass
class Email:
    person: Person
    items: list[dict] = field(default_factory=list)
    open_count: int = 0
    overdue_count: int = 0
    status: str = "planned"  # planned | sent | failed | test | baseline
    error: str | None = None


@dataclass
class Report:
    today: str
    mode: Mode
    tasks_open: int = 0
    tasks_escalated: int = 0
    emails: list[Email] = field(default_factory=list)
    skipped: list[dict] = field(default_factory=list)
    already_sent: int = 0
    email_on: bool = False
    test_mode: bool = True
    test_address: str | None = None
    run_id: str | None = None
    error: str | None = None

    def as_dict(self) -> dict:
        return {
            "today": self.today,
            "mode": self.mode,
            "tasksOpen": self.tasks_open,
            "tasksEscalated": self.tasks_escalated,
            "alreadySent": self.already_sent,
            "emailOn": self.email_on,
            "testMode": self.test_mode,
            "testAddress": self.test_address,
            "runId": self.run_id,
            "error": self.error,
            "skipped": self.skipped,
            "emails": [
                {
                    "to": {**e.person.as_dict()},
                    "status": e.status,
                    "error": e.error,
                    "openCount": e.open_count,
                    "overdueCount": e.overdue_count,
                    "items": [
                        {
                            "key": i["key"],
                            "type": i["type"],
                            "level": i["level"],
                            "as": i["as"],
                            "action": i["task"]["action"],
                            "title": i["task"]["title"],
                            "where": i["task"]["where"],
                            "kind": i["task"]["kind"],
                            "dueDate": i["task"].get("dueDate"),
                            "daysOverdue": i["task"].get("daysOverdue"),
                            "fallbackFor": i.get("fallbackFor"),
                        }
                        for i in e.items
                    ],
                }
                for e in self.emails
            ],
        }


# ------------------------------ recipients --------------------------------


async def resolve(
    client: httpx.AsyncClient,
    directory: Directory,
    digests: list[dict],
    copy_owner: bool,
) -> tuple[dict[str, Email], list[dict]]:
    """Recipient rules → real people with ESG access and an email address."""
    emails: dict[str, Email] = {}
    skipped: list[dict] = []

    def add(p: Person, item: dict) -> None:
        k = p.email.lower()  # type: ignore[union-attr]
        e = emails.setdefault(k, Email(person=p))
        for j, have in enumerate(e.items):
            if have["key"] == item["key"]:
                if have["as"] == "cc" and item["as"] == "to":
                    e.items[j] = item  # "to" beats a copy of the same thing
                return
        e.items.append(item)

    async def admins_or_skip(item: dict, why: str, who: str) -> None:
        admins = await directory.admins(client)
        if not admins:
            skipped.append(
                {"who": who, "reason": f"{why}; and no ESG Admin has an email"}
            )
            return
        skipped.append(
            {"who": who, "reason": f"{why} — sent to the ESG Admins instead"}
        )
        for a in admins:
            add(a, {**item, "fallbackFor": who})

    for d in digests:
        r = d["recipient"]
        for item in d["items"]:
            if item["as"] == "cc" and not copy_owner:
                continue
            if r["rule"] == "person":
                who = f"{r.get('name') or r.get('ref')} ({r.get('roleLabel')})"
                p = await directory.person(client, r.get("ref"))
                why = (
                    "not found in SiteOps (inactive or removed)"
                    if p is None
                    else "has no ESG permission in SiteOps"
                    if not p.has_esg
                    else "has no email address in SiteOps"
                    if not p.email
                    else None
                )
                if why is None:
                    add(p, item)  # type: ignore[arg-type]
                elif item["as"] == "cc":
                    skipped.append({"who": who, "reason": f"{why} — copy not sent"})
                else:
                    await admins_or_skip(item, why, who)
            elif r["rule"] == "reviewers":
                people = await directory.reviewers(client, r.get("siteopsSiteId"))
                if people:
                    for p in people:
                        add(p, item)
                else:
                    await admins_or_skip(
                        item,
                        "no ESG reviewer with an email is assigned to this site",
                        f"reviewers of {item['task']['where']}",
                    )
            else:
                admins = await directory.admins(client)
                if not admins:
                    skipped.append(
                        {"who": "ESG Admins", "reason": "no ESG Admin has an email"}
                    )
                for a in admins:
                    add(a, item)
    # de-duplicate the skipped notes
    seen: set[tuple[str, str]] = set()
    uniq = []
    for s in skipped:
        k = (s["who"], s["reason"])
        if k not in seen:
            seen.add(k)
            uniq.append(s)
    return emails, uniq


async def _already(session: AsyncSession, keys: list[str]) -> set[tuple[str, str]]:
    if not keys:
        return set()
    rows = await session.execute(
        text(
            "SELECT notification_key, lower(recipient_email) FROM esg_notification_log "
            "WHERE status IN ('sent', 'baseline') AND notification_key = ANY(:k)"
        ),
        {"k": keys},
    )
    return {(a, b) for a, b in rows.all()}


# --------------------------------- run ------------------------------------


async def run(
    session: AsyncSession,
    mode: Mode,
    today: date | None = None,
    *,
    client: httpx.AsyncClient | None = None,
) -> Report:
    from app.routers.escalations import run_compute  # avoid an import cycle

    raw = await mailer.read_raw(session)
    view = mailer.public_view(raw)
    result = await run_compute(session, None, today)
    report = Report(
        today=result["today"],
        mode=mode,
        tasks_open=len(result["tasks"]),
        tasks_escalated=sum(1 for t in result["tasks"] if t.get("level")),
        email_on=view["enabled"],
        test_mode=view["testMode"],
        test_address=view["testAddress"],
    )
    if mode == "send" and not view["enabled"]:
        report.error = "Email is switched off in Setup → Alerts & escalation → Email."
        return report

    if mode != "dry":
        # Transaction-level: held until the run's single commit (in _log_run),
        # i.e. across sending — a second run waits out or gives up.
        got = (
            await session.execute(
                text("SELECT pg_try_advisory_xact_lock(:id)"), {"id": _LOCK_ID}
            )
        ).scalar()
        if not got:
            raise JobBusy("another escalation run is in progress")
    try:
        return await _run_locked(session, mode, result, raw, view, report, client)
    finally:
        if mode != "dry":
            await (
                session.rollback()
            )  # no-op after _log_run's commit; frees the lock on errors


async def _run_locked(
    session, mode, result, raw, view, report: Report, client
) -> Report:
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=30)
    try:
        try:
            directory = await load_directory(client, fresh=True)
            emails, skipped = await resolve(
                client, directory, result["digests"], view["copyOwner"]
            )
        except SiteOpsUnavailable as exc:
            report.error = f"SiteOps could not be read, so no recipients: {exc}"
            if mode != "dry":
                await _log_run(session, report, mode, [], error=report.error)
            return report
    finally:
        if own_client:
            await client.aclose()
    report.skipped = skipped

    # Drop what each address already got.
    keys = sorted({i["key"] for e in emails.values() for i in e.items})
    done = await _already(session, keys)
    for addr, e in list(emails.items()):
        before = len(e.items)
        e.items = [i for i in e.items if (i["key"], addr) not in done]
        report.already_sent += before - len(e.items)
        if not e.items:
            del emails[addr]

    # "You own N open tasks" line.
    for e in emails.values():
        mine = [
            t
            for t in result["tasks"]
            if (t.get("owner") or {}).get("ref") == e.person.id
        ]
        e.open_count = len(mine)
        e.overdue_count = sum(1 for t in mine if (t.get("daysOverdue") or 0) > 0)
    order = {"to": 0, "cc": 1}
    for e in emails.values():
        e.items.sort(
            key=lambda i: (
                i["type"] != "escalation",
                order[i["as"]],
                -(i["level"] or 0),
            )
        )
    report.emails = sorted(emails.values(), key=lambda e: e.person.name.lower())

    if mode == "dry":
        return report
    if mode == "baseline":
        for e in report.emails:
            e.status = "baseline"
        await _log_run(session, report, mode, report.emails)
        return report

    # send — each email is one event to the SiteOps email engine
    app_url = get_settings().ESG_APP_URL
    test = bool(view["testMode"])
    run_nonce = str(time.time_ns())  # test sends repeat on purpose; live ones never
    outgoing = []
    for e in report.emails:
        subject, body_text, body_html = escalation_email.render(
            name=e.person.name,
            items=e.items,
            open_count=e.open_count,
            overdue_count=e.overdue_count,
            app_url=app_url,
            today=report.today,
            test_for=f"{e.person.name} <{e.person.email}>" if test else None,
        )
        to = view["testAddress"] if test else e.person.email
        item_keys = sorted(i["key"] for i in e.items)
        outgoing.append(
            mailer.Outgoing(
                to=to,  # type: ignore[arg-type]
                subject=subject,
                text=body_text,
                html=body_html,
                # Same day + same person + same items → same key, so a re-run
                # (or a crash after SiteOps took it) never mails twice.
                idempotency_key=mailer.idempotency_key(
                    report.today,
                    (to or "").lower(),
                    *(["test", e.person.email or "", run_nonce] if test else []),
                    *item_keys,
                ),
                extra={
                    "recipient_name": e.person.name,
                    "report_date": report.today,
                    "escalated_to_you": sum(
                        1
                        for i in e.items
                        if i["type"] == "escalation" and i["as"] == "to"
                    ),
                    "reminders": sum(1 for i in e.items if i["type"] == "reminder"),
                    "test_mode": test,
                },
            )
        )
    results = await mailer.send_batch(outgoing, client=None if own_client else client)
    for e, err in zip(report.emails, results, strict=True):
        e.status = "failed" if err else ("test" if test else "sent")
        e.error = err
    await _log_run(session, report, "test" if test else "live", report.emails)
    return report


async def _log_run(
    session, report: Report, mode: str, emails: list[Email], error: str | None = None
):
    import json

    run_id = (
        await session.execute(
            text(
                "INSERT INTO esg_escalation_runs (run_date, mode, finished_at, emails_sent, "
                "emails_failed, items_new, skipped, error) VALUES (:d, :m, now(), :s, :f, :n, "
                "CAST(:sk AS jsonb), :e) RETURNING id"
            ),
            {
                "d": date.fromisoformat(report.today),
                "m": mode,
                "s": sum(1 for e in emails if e.status in ("sent", "test")),
                "f": sum(1 for e in emails if e.status == "failed"),
                "n": sum(len(e.items) for e in emails),
                "sk": json.dumps(report.skipped),
                "e": error,
            },
        )
    ).scalar_one()
    report.run_id = str(run_id)
    for e in emails:
        for i in e.items:
            await session.execute(
                text(
                    "INSERT INTO esg_notification_log (run_id, notification_key, task_key, type, "
                    "level, recipient_ref, recipient_email, recipient_name, as_copy, status, error) "
                    "VALUES (:run, :k, :tk, :t, :l, :ref, :email, :name, :cc, :st, :err) "
                    "ON CONFLICT DO NOTHING"
                ),
                {
                    "run": run_id,
                    "k": i["key"],
                    "tk": i["task"]["key"],
                    "t": i["type"],
                    "l": i["level"] or 0,
                    "ref": e.person.id,
                    "email": e.person.email,
                    "name": e.person.name,
                    "cc": i["as"] == "cc",
                    "st": e.status,
                    "err": e.error,
                },
            )
    await session.commit()
