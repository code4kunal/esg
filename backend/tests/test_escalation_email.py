"""Escalation email: SiteOps access lookup, recipients, sending, rendering.

Pure — a fake SiteOps (httpx.MockTransport) incl. its email engine; no DB.
Runs without Docker: `pytest tests/test_escalation_email.py --noconftest`.
"""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from app.services import escalation_email, escalation_job, mailer, siteops_directory
from app.services.siteops_directory import Directory, role_keys_from

# ------------------------------ fake SiteOps -------------------------------

ROLES = {
    "r-admin": {
        "name": "admin",
        "permissions": [
            {"resource": "esg_setup", "action": "update"},
            {"resource": "esg_documents", "action": "update"},
            {"resource": "users", "action": "read"},
        ],
    },
    "r-esg-lead": {
        "name": "ESG Lead",
        "permissions": [
            {"resource": "esg_setup", "action": "update"},
            {"resource": "esg_documents", "action": "update"},
        ],
    },
    "r-esg-site": {
        "name": "ESG Site Officer",
        "permissions": [
            {"resource": "esg_documents", "action": "write"},
            {"resource": "esg_sites", "action": "read"},
        ],
    },
    "r-pm": {
        "name": "Project Manager",
        "permissions": [
            {"resource": "trips", "action": "read"},
        ],
    },
}

USERS = [
    {"id": "u-it", "full_name": "IT Admin", "email": "it@t.in", "roles": ["admin"]},
    {
        "id": "u-lead",
        "full_name": "Esha Lead",
        "email": "lead@t.in",
        "roles": ["ESG Lead"],
    },
    {
        "id": "u-sm",
        "full_name": "Rohan",
        "email": "rohan@t.in",
        "roles": ["ESG Site Officer"],
    },
    {
        "id": "u-own",
        "full_name": "Amit",
        "email": "amit@t.in",
        "roles": ["ESG Site Officer"],
    },
    {
        "id": "u-pm",
        "full_name": "Pankaj PM",
        "email": "pm@t.in",
        "roles": ["Project Manager"],
    },
    {
        "id": "u-noemail",
        "full_name": "No Mail",
        "email": None,
        "roles": ["ESG Site Officer"],
    },
]
SITE_USERS = {"so-1": ["u-sm", "u-own", "u-pm", "u-lead"]}


# What the fake SiteOps email engine received, and how it answers.
EVENTS: list[dict] = []
ENGINE = {"status": "enqueued", "code": 202}


def handler(request: httpx.Request) -> httpx.Response:
    assert request.headers.get("X-Service-Key") == "k"
    path = request.url.path.removeprefix("/api/v1")
    if path == "/notifications/internal/events":
        body = json.loads(request.content)
        EVENTS.append(body)
        if ENGINE["code"] != 202:
            return httpx.Response(ENGINE["code"], text="nope")
        flows = (
            []
            if ENGINE["status"] is None
            else [
                {"workflow_key": "esg_daily", "job_id": "j", "status": ENGINE["status"]}
            ]
        )
        return httpx.Response(202, json={"result": True, "data": {"workflows": flows}})
    if path == "/access-control/roles":
        return httpx.Response(
            200, json={"data": [{"id": i, "name": r["name"]} for i, r in ROLES.items()]}
        )
    if path.startswith("/access-control/roles/"):
        rid = path.rsplit("/", 1)[-1]
        return httpx.Response(200, json={"data": {"id": rid, **ROLES[rid]}})
    if path == "/users/":
        site = request.url.params.get("site_id")
        rows = [u for u in USERS if not site or u["id"] in SITE_USERS.get(site, [])]
        return httpx.Response(200, json={"data": rows})
    return httpx.Response(404)


@pytest.fixture
def siteops(monkeypatch):
    fake = SimpleNamespace(
        SERVICE_API_KEY="k",
        SERVICE_API_KEY_HEADER="X-Service-Key",
        EA_PLATFORM_BASE_URL="http://siteops.test/api/v1",
    )
    monkeypatch.setattr(siteops_directory, "get_settings", lambda: fake)
    monkeypatch.setattr(mailer, "get_settings", lambda: fake)
    siteops_directory._cache = None
    EVENTS.clear()
    ENGINE.update(status="enqueued", code=202)
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def run(coro):
    return asyncio.run(coro)


# --------------------------- ESG access lookup -----------------------------


def test_role_keys_from_permissions():
    assert role_keys_from({"data": {"id": "x", **ROLES["r-pm"]}}) == set()
    keys = role_keys_from({"data": {"id": "x", **ROLES["r-esg-site"]}})
    assert "document.upload" in keys and "site.view" in keys
    assert "*" in role_keys_from({"data": {"id": "x", **ROLES["r-admin"]}})


def test_directory_marks_only_esg_people(siteops):
    async def go():
        d = await siteops_directory.load_directory(siteops)
        assert d.esg_role_names() == {"admin", "esg lead", "esg site officer"}
        pm = await d.person(siteops, "u-pm")
        sm = await d.person(siteops, "u-sm")
        return pm, sm

    pm, sm = run(go())
    assert not pm.has_esg  # an unrelated project manager
    assert sm.has_esg


def test_admins_leave_out_siteops_superadmins(siteops):
    async def go():
        d = await siteops_directory.load_directory(siteops)
        return [p.id for p in await d.admins(siteops)]

    assert run(go()) == ["u-lead"]


def test_reviewers_are_site_scoped(siteops):
    async def go():
        d = await siteops_directory.load_directory(siteops)
        return [p.id for p in await d.reviewers(siteops, "so-1")]

    assert run(go()) == ["u-lead"]  # u-sm can upload, not review; u-pm no ESG


# ------------------------------ recipients ---------------------------------


def _item(key, kind="expired", level=2, as_="to"):
    task = {
        "key": key.rsplit(":L", 1)[0],
        "kind": kind,
        "action": "Renew",
        "title": "CTO",
        "where": "Site 1",
        "dueDate": "2026-12-01",
        "daysOverdue": 7,
        "source": "compliance",
        "owner": {"ref": "u-own"},
    }
    return {"key": key, "type": "escalation", "level": level, "as": as_, "task": task}


def _person(ref, name="X", role="site_manager"):
    return {"rule": "person", "role": role, "roleLabel": role, "ref": ref, "name": name}


def test_resolve_routes_non_esg_person_to_admins(siteops):
    digests = [
        {"recipient": _person("u-pm", "Pankaj PM"), "items": [_item("a:L2:d")]},
        {"recipient": _person("u-sm", "Rohan"), "items": [_item("b:L2:d")]},
        {
            "recipient": _person("u-noemail", "No Mail"),
            "items": [_item("c:L2:d", as_="cc")],
        },
    ]

    async def go():
        d = await siteops_directory.load_directory(siteops)
        return await escalation_job.resolve(siteops, d, digests, copy_owner=True)

    emails, skipped = run(go())
    assert set(emails) == {"rohan@t.in", "lead@t.in"}
    assert "pm@t.in" not in emails  # never mailed: no ESG permission
    assert emails["lead@t.in"].items[0]["fallbackFor"].startswith("Pankaj PM")
    reasons = {s["who"].split(" (")[0]: s["reason"] for s in skipped}
    assert "no ESG permission" in reasons["Pankaj PM"]
    assert "copy not sent" in reasons["No Mail"]


def test_resolve_can_turn_owner_copies_off(siteops):
    digests = [
        {
            "recipient": _person("u-own", "Amit", "owner"),
            "items": [_item("a:L2:d", as_="cc")],
        }
    ]

    async def go():
        d = await siteops_directory.load_directory(siteops)
        return await escalation_job.resolve(siteops, d, digests, copy_owner=False)

    emails, _ = run(go())
    assert emails == {}


def test_resolve_keeps_to_over_copy_for_same_notification(siteops):
    digests = [
        {"recipient": _person("u-sm"), "items": [_item("a:L2:d", as_="cc")]},
        {"recipient": _person("u-sm"), "items": [_item("a:L2:d", as_="to")]},
    ]

    async def go():
        d = await siteops_directory.load_directory(siteops)
        return await escalation_job.resolve(siteops, d, digests, copy_owner=True)

    emails, _ = run(go())
    [e] = emails.values()
    assert [i["as"] for i in e.items] == ["to"]


def test_directory_without_siteops_key_raises(monkeypatch):
    monkeypatch.setattr(
        siteops_directory,
        "get_settings",
        lambda: SimpleNamespace(
            SERVICE_API_KEY=None, SERVICE_API_KEY_HEADER="X", EA_PLATFORM_BASE_URL="x"
        ),
    )
    siteops_directory._cache = None
    with pytest.raises(siteops_directory.SiteOpsUnavailable):
        run(siteops_directory.load_directory(httpx.AsyncClient()))


# ------------------------- sending via SiteOps -----------------------------


def _out(to="a@x.co", key="K1"):
    return mailer.Outgoing(to, "Subj", "text & more", "<p>h</p>", idempotency_key=key)


def test_send_publishes_one_event_per_email(siteops):
    out = run(mailer.send_batch([_out(), _out("b@x.co", "K2")], client=siteops))
    assert out == [None, None]
    assert [e["context"]["recipient_email"] for e in EVENTS] == ["a@x.co", "b@x.co"]
    e = EVENTS[0]
    # The envelope is extra="forbid": exactly these fields, `event` not `event_key`.
    assert set(e) == {"event", "idempotency_key", "source_service", "context"}
    assert e["event"] == mailer.EVENT and e["source_service"] == "esg"
    assert e["idempotency_key"] == "K1" and "site_id" not in e["context"]
    assert e["context"]["html_body"] == "<p>h</p>" and e["context"]["subject"] == "Subj"


def test_replayed_counts_as_handed_over(siteops):
    ENGINE["status"] = "replayed"
    assert run(mailer.send_batch([_out()], client=siteops)) == [None]


def test_no_mapping_in_siteops_is_a_failure_that_says_so(siteops):
    ENGINE["status"] = None
    [err] = run(mailer.send_batch([_out()], client=siteops))
    assert "no email set up" in err and mailer.EVENT in err


def test_disabled_type_and_errors_are_reported(siteops):
    ENGINE["status"] = "definition_disabled"
    assert "switched off" in run(mailer.send_batch([_out()], client=siteops))[0]
    ENGINE["code"] = 503
    assert "retry" in run(mailer.send_batch([_out()], client=siteops))[0]
    ENGINE["code"] = 409
    assert "idempotency" in run(mailer.send_batch([_out()], client=siteops))[0]


def test_send_without_service_key_sends_nothing(monkeypatch):
    monkeypatch.setattr(
        mailer,
        "get_settings",
        lambda: SimpleNamespace(
            SERVICE_API_KEY=None, SERVICE_API_KEY_HEADER="X", EA_PLATFORM_BASE_URL="x"
        ),
    )
    [err] = run(mailer.send_batch([_out()]))
    assert "SERVICE_API_KEY" in err


def test_idempotency_key_is_stable_and_scoped():
    a = mailer.idempotency_key("2026-12-08", "a@x.co", "k2", "k1")
    assert a == mailer.idempotency_key("2026-12-08", "a@x.co", "k2", "k1")
    assert a.startswith("ESG_ESCALATION:2026-12-08:a@x.co:")
    assert a != mailer.idempotency_key("2026-12-08", "a@x.co", "k1")
    assert a != mailer.idempotency_key("2026-12-09", "a@x.co", "k2", "k1")


def test_public_view_ignores_old_smtp_fields():
    view = mailer.public_view({"enabled": True, "host": "smtp.x", "passwordEnc": "zzz"})
    assert "passwordEnc" not in view and "host" not in view and view["enabled"] is True


# ------------------------------ rendering ----------------------------------


def _render_items():
    t = {
        "key": "sc:1:rejected",
        "kind": "rejected",
        "action": "Re-upload",
        "title": "Fire <NOC>",
        "where": "Bhayandar",
        "dueDate": "2026-12-01",
        "daysOverdue": 7,
        "source": "compliance",
        "reviewNote": "<script>x</script>",
        "authority": "Fire Dept",
        "escalatedTo": "Rohan (Site manager)",
        "daysLeft": None,
    }
    return [
        {"key": "k1", "type": "escalation", "level": 2, "as": "to", "task": t},
        {
            "key": "k2",
            "type": "escalation",
            "level": 3,
            "as": "cc",
            "task": {**t, "key": "x"},
        },
        {
            "key": "k3",
            "type": "reminder",
            "level": 0,
            "as": "to",
            "task": {**t, "kind": "expiring", "action": "Renew", "daysLeft": 12},
        },
    ]


def test_render_escapes_and_sections():
    subject, text_body, html = escalation_email.render(
        name="Amit",
        items=_render_items(),
        open_count=4,
        overdue_count=2,
        app_url="https://esg.transvolt.in",
        today="2026-12-08",
    )
    assert subject == "ESG tasks: 1 escalated to you, 1 of yours escalated, 1 reminder"
    assert "<script>" not in html and "&lt;script&gt;" in html
    assert "Fire &lt;NOC&gt;" in html
    assert "Escalated to you <span" in html and "Reminders <span" in html
    assert html.count(">(1)</span>") == 3  # one row in each section
    assert "https://esg.transvolt.in/esg?area=tasks&amp;sub=compliance" in html
    assert "You own 4 open ESG task(s), 2 overdue." in text_body


def test_render_test_mode_says_who_it_was_for():
    subject, text_body, html = escalation_email.render(
        name="Amit",
        items=_render_items()[:1],
        open_count=0,
        overdue_count=0,
        app_url="https://x",
        today="2026-12-08",
        test_for="Amit <amit@t.in>",
    )
    assert subject.startswith("[TEST for Amit <amit@t.in>]")
    assert "meant for Amit &lt;amit@t.in&gt;" in html
    assert text_body.startswith("TEST MODE")


def test_review_link_goes_to_review_queue():
    t = {"kind": "review", "source": "compliance"}
    assert escalation_email.task_link("https://x/", t) == "https://x/esg?area=review"


# ------------------------------ settings -----------------------------------


def test_settings_test_mode_needs_test_address():
    from app.schemas.email_settings import EmailSettingsIn

    with pytest.raises(ValueError, match="test address"):
        EmailSettingsIn(enabled=True)
    ok = EmailSettingsIn(enabled=True, testMode=False)
    assert ok.enabled and ok.test_address is None
    with pytest.raises(ValueError):
        EmailSettingsIn(testAddress="not-an-email")


def test_unused_directory_constructor():
    # A Directory can be built from known role keys (used by tests and callers).
    d = Directory({"esg lead": {"master.alerts.edit"}, "pm": set()})
    assert d.has_esg_roles(["ESG Lead"]) and not d.has_esg_roles(["PM"])


# ------------------------------ whole job ----------------------------------


class FakeResult:
    def __init__(self, rows=(), scalar=None):
        self._rows, self._scalar = list(rows), scalar

    def all(self):
        return self._rows

    def scalar(self):
        return self._scalar

    def scalar_one(self):
        return self._scalar


class FakeSession:
    """Records SQL; answers the advisory lock, the 'already sent' lookup and
    the run insert."""

    def __init__(self, already=()):
        self.sql: list[tuple[str, dict]] = []
        self.already = list(already)
        self.commits = 0

    async def execute(self, stmt, params=None):
        q = str(stmt)
        self.sql.append((q, params or {}))
        if "pg_try_advisory_xact_lock" in q:
            return FakeResult(scalar=True)
        if "FROM esg_notification_log" in q:
            return FakeResult(rows=self.already)
        if "INSERT INTO esg_escalation_runs" in q:
            return FakeResult(scalar="run-1")
        return FakeResult()

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        pass

    def logged(self):
        return [p for q, p in self.sql if "INSERT INTO esg_notification_log" in q]


def _job_setup(monkeypatch, siteops, email_doc):
    from test_escalation import SETTINGS, TODAY, doc, item, sc, site, state

    from app.routers import escalations as esc_router
    from app.services import escalation as esc

    st = state(
        [item("i1", name="Consent to Operate"), item("i2", name="Fire NOC")],
        [
            sc("c1", "i1", ownerId="u-own"),
            sc("c2", "i2", ownerId="u-pm", ownerName="Pankaj PM"),
        ],
        [
            doc("d1", "c1", expiryDate="2026-12-04"),
            doc("d2", "c2", expiryDate="2026-12-07"),
        ],
        sites=[
            {
                **site(),
                "siteopsId": "so-1",
                "team": {"site_manager": "u-sm", "esg": "u-lead"},
                "teamNames": {"site_manager": "Rohan", "esg": "Esha Lead"},
            }
        ],
    )

    async def fake_compute(session, allowed, today=None):
        return esc.compute(st, SETTINGS, [], TODAY)

    async def fake_raw(session):
        return email_doc

    monkeypatch.setattr(esc_router, "run_compute", fake_compute)
    monkeypatch.setattr(mailer, "read_raw", fake_raw)
    monkeypatch.setattr(
        escalation_job,
        "get_settings",
        lambda: SimpleNamespace(ESG_APP_URL="https://esg.test"),
    )


def _doc(**kw):
    return {
        "enabled": True,
        "testMode": False,
        "testAddress": None,
        "copyOwner": True,
        **kw,
    }


def _sent():
    return [e["context"] for e in EVENTS]


def test_job_live_sends_to_esg_people_only_and_logs(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc())
    s = FakeSession()
    rep = run(escalation_job.run(s, "send", client=siteops))
    assert rep.error is None
    to = sorted(m["recipient_email"] for m in _sent())
    # c1 expired 4 days → L2 site manager Rohan + copy owner Amit.
    # c2 expired 1 day → L1 owner Pankaj PM: no ESG access → ESG Admins (Esha).
    assert to == ["amit@t.in", "lead@t.in", "rohan@t.in"]
    assert "pm@t.in" not in to and "it@t.in" not in to
    assert any("Pankaj PM" in x["who"] for x in rep.skipped)
    statuses = {p["st"] for p in s.logged()}
    assert statuses == {"sent"} and len(s.logged()) == 3
    assert s.commits >= 1


def test_job_skips_what_was_already_sent(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc())
    first = FakeSession()
    run(escalation_job.run(first, "send", client=siteops))
    already = [(p["k"], p["email"].lower()) for p in first.logged()]
    EVENTS.clear()
    rep = run(escalation_job.run(FakeSession(already=already), "send", client=siteops))
    assert EVENTS == [] and rep.already_sent == 3 and rep.emails == []


def test_job_test_mode_sends_everything_to_test_address(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc(testMode=True, testAddress="qa@t.in"))
    s = FakeSession()
    run(escalation_job.run(s, "send", client=siteops))
    assert {m["recipient_email"] for m in _sent()} == {"qa@t.in"}
    assert all(m["subject"].startswith("[TEST for ") for m in _sent())
    # one event per intended person, each with its own key
    assert len({e["idempotency_key"] for e in EVENTS}) == len(EVENTS) == 3
    assert {p["st"] for p in s.logged()} == {"test"}  # does not count as sent


def test_job_off_sends_nothing(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc(enabled=False))
    s = FakeSession()
    rep = run(escalation_job.run(s, "send", client=siteops))
    assert "switched off" in rep.error and EVENTS == [] and s.sql == []


def test_job_dry_run_writes_nothing(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc(enabled=False))
    s = FakeSession()
    rep = run(escalation_job.run(s, "dry", client=siteops))
    assert len(rep.emails) == 3 and EVENTS == []
    assert not any("INSERT" in q for q, _ in s.sql) and s.commits == 0


def test_job_baseline_marks_without_sending(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc(enabled=False))
    s = FakeSession()
    run(escalation_job.run(s, "baseline", client=siteops))
    assert EVENTS == [] and {p["st"] for p in s.logged()} == {"baseline"}


def test_job_live_keys_repeat_on_rerun(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc())
    run(escalation_job.run(FakeSession(), "send", client=siteops))
    first = sorted(e["idempotency_key"] for e in EVENTS)
    EVENTS.clear()
    run(escalation_job.run(FakeSession(), "send", client=siteops))
    assert (
        sorted(e["idempotency_key"] for e in EVENTS) == first
    )  # SiteOps replays, no 2nd mail


def test_job_engine_not_set_up_is_logged_as_failed(monkeypatch, siteops):
    _job_setup(monkeypatch, siteops, _doc())
    ENGINE["status"] = None
    s = FakeSession()
    rep = run(escalation_job.run(s, "send", client=siteops))
    assert {e.status for e in rep.emails} == {"failed"}
    assert {p["st"] for p in s.logged()} == {"failed"}  # not 'sent' → retried next run
    assert all("no email set up" in e.error for e in rep.emails)
