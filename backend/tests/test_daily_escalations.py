"""The daily 09:00 IST timer: once a day, catch up, retry, never when off."""

from __future__ import annotations

import asyncio
from datetime import datetime
from types import SimpleNamespace

import pytest

pytestmark = pytest.mark.asyncio


def at(clock: str, day: str = "2026-12-30") -> datetime:
    return datetime.fromisoformat(f"{day}T{clock}:00+05:30")


@pytest.fixture
def job(apply_schema, monkeypatch):
    """Replace the email job; `job.next` is what the next run reports."""
    from app.services import daily_escalations, escalation_job

    j = SimpleNamespace(calls=[], next={}, delay=0.0)

    async def fake_run(session, mode, today=None, **_):
        j.calls.append((mode, today.isoformat()))
        await asyncio.sleep(j.delay)
        if j.next.get("raises"):
            raise RuntimeError("boom")
        emails = [
            escalation_job.Email(person=None, status=s)
            for s in j.next.get("statuses", [])
        ]
        return escalation_job.Report(
            today=today.isoformat(),
            mode=mode,
            emails=emails,
            email_on=j.next.get("on", True),
            test_mode=j.next.get("test", False),
            error=j.next.get("error"),
        )

    monkeypatch.setattr(escalation_job, "run", fake_run)
    j.tick = daily_escalations.tick
    return j


async def test_runs_once_a_day_from_nine(job):
    assert await job.tick(at("08:59")) == "early"
    assert await job.tick(at("09:00")) == "ran"
    assert await job.tick(at("09:01")) == "done"
    assert await job.tick(at("20:59")) == "done"
    assert await job.tick(at("09:00", "2026-12-31")) == "ran"
    assert job.calls == [("send", "2026-12-30"), ("send", "2026-12-31")]


async def test_catches_up_the_same_day_only(job):
    assert await job.tick(at("21:00")) == "late"
    assert await job.tick(at("14:30")) == "ran"
    assert len(job.calls) == 1


async def test_two_containers_run_it_once(job):
    job.delay = 0.5
    got = await asyncio.gather(job.tick(at("09:00")), job.tick(at("09:00")))
    assert sorted(got) == ["busy", "ran"]
    assert len(job.calls) == 1


@pytest.mark.parametrize(
    "bad",
    [{"error": "SiteOps down"}, {"statuses": ["sent", "failed"]}, {"raises": True}],
)
async def test_failure_is_retried_three_times(job, bad):
    job.next = bad
    assert await job.tick(at("09:00")) == "failed"
    assert await job.tick(at("09:10")) == "wait"
    assert await job.tick(at("09:15")) == "failed"
    assert await job.tick(at("09:30")) == "failed"
    assert await job.tick(at("09:45")) == "done"
    assert len(job.calls) == 3


async def test_recovers_on_retry(job):
    job.next = {"error": "SiteOps down"}
    assert await job.tick(at("09:00")) == "failed"
    job.next = {}
    assert await job.tick(at("09:15")) == "ran"
    assert await job.tick(at("09:30")) == "done"


async def test_email_off_or_test_failure_counts_as_done(job):
    job.next = {"on": False, "error": "Email is switched off"}
    assert await job.tick(at("09:00")) == "ran"
    job.next = {}
    assert await job.tick(at("15:00")) == "done"
    job.next = {"test": True, "statuses": ["failed"]}
    assert await job.tick(at("09:00", "2026-12-31")) == "ran"


async def test_real_job_with_email_never_saved(apply_schema, db_conn):
    """The real job, nothing set up: nothing sent, day handled."""
    from app.services.daily_escalations import tick

    assert await tick(at("09:00")) == "ran"
    with db_conn.cursor() as cur:
        cur.execute("SELECT value FROM esg_settings WHERE key = 'escalation_timer'")
        v = cur.fetchone()[0]
        cur.execute("SELECT count(*) FROM esg_escalation_runs")
        assert cur.fetchone()[0] == 0
    assert (v["date"], v["done"], v["error"]) == ("2026-12-30", True, None)


async def test_timer_is_off_unless_switched_on(apply_schema):
    from app.core.config import Settings

    assert Settings.model_fields["ESG_ESCALATION_TIMER"].default is False
