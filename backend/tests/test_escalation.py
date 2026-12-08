"""Escalation rules on the server (app/services/escalation.py) — pure, no DB.

Runs without Docker: `pytest tests/test_escalation.py --noconftest`.
"""

from __future__ import annotations

from datetime import date

from app.services import escalation as esc

TODAY = date(2026, 12, 8)

SETTINGS = {
    "missingGraceDays": 30,
    "rejectedGraceDays": 7,
    "reviewSlaDays": 3,
    "monthlyDueDay": 10,
    "monthlyReminderDays": 5,
    "levels": [
        {"daysOverdue": 1, "escalateTo": "owner"},
        {"daysOverdue": 3, "escalateTo": "site_manager"},
        {"daysOverdue": 7, "escalateTo": "esg"},
        {"daysOverdue": 10, "escalateTo": "admin"},
    ],
}


def ago(n: int) -> str:
    return date.fromordinal(TODAY.toordinal() - n).isoformat()


def ahead(n: int) -> str:
    return ago(-n)


def item(i: str, **kw) -> dict:
    return {
        "id": i,
        "name": f"Item {i}",
        "authority": "MPCB",
        "scope": "site",
        "requiredFrom": "onboarding",
        "hasExpiry": True,
        "validityMonths": None,
        "leadDays": 30,
        "ownerRole": "esg",
        "complianceType": "permit",
        **kw,
    }


def site(s: str = "s1", **kw) -> dict:
    return {
        "id": s,
        "siteopsId": f"so-{s}",
        "name": f"Site {s}",
        "entityId": "co1",
        "companyName": "Transvolt Mobility",
        "organisationRef": "org:1",
        "stage": "operational",
        "codDate": None,
        "onboardedOn": ago(100),
        "active": True,
        "team": {"site_manager": "u-sm", "esg": "u-esg"},
        "teamNames": {"site_manager": "Rohan", "esg": "Sneha"},
        **kw,
    }


def sc(i: str, item_id: str, site_id: str | None = "s1", **kw) -> dict:
    return {
        "id": i,
        "itemId": item_id,
        "siteId": site_id,
        "entityId": "co1",
        "applicability": "applicable",
        "ownerId": "u-own",
        "ownerName": "Amit",
        **kw,
    }


def doc(i: str, sc_id: str, version: int = 1, **kw) -> dict:
    return {
        "id": i,
        "siteComplianceId": sc_id,
        "version": version,
        "docType": "certificate",
        "issueDate": ago(400),
        "expiryDate": ahead(300),
        "uploadedBy": "u-up",
        "uploadedByName": "Uploader",
        "uploadedAt": ago(5),
        "reviewStatus": "verified",
        "reviewNote": None,
        "reviewedAt": ago(4),
        "withdrawn": None,
        **kw,
    }


def state(items, scs, docs=(), sites=None, roles=None) -> dict:
    return {
        "teamRoles": roles
        if roles is not None
        else [
            {"key": "site_manager", "label": "Site manager"},
            {"key": "esg", "label": "ESG owner"},
        ],
        "items": list(items),
        "sites": sites if sites is not None else [site()],
        "siteCompliances": list(scs),
        "documents": list(docs),
    }


def tasks_of(st, actions=()):
    return esc.compute(st, SETTINGS, list(actions), TODAY)


def one(st) -> dict:
    tasks = tasks_of(st)["tasks"]
    assert len(tasks) == 1, tasks
    return tasks[0]


# ------------------------------- status ----------------------------------


def test_valid_document_is_not_a_task():
    st = state([item("i1")], [sc("c1", "i1")], [doc("d1", "c1")])
    assert tasks_of(st)["tasks"] == []


def test_not_applicable_is_not_a_task():
    st = state([item("i1")], [sc("c1", "i1", applicability="not_applicable")])
    assert tasks_of(st)["tasks"] == []


def test_inactive_site_is_skipped():
    st = state([item("i1")], [sc("c1", "i1")], sites=[site(active=False)])
    assert tasks_of(st)["tasks"] == []


def test_missing_due_after_grace_and_levels():
    # onboarded 100 days ago, grace 30 → due 70 days ago → level 4 (admin)
    t = one(state([item("i1")], [sc("c1", "i1")]))
    assert t["kind"] == "missing"
    assert t["dueDate"] == ago(70)
    assert t["daysOverdue"] == 70
    assert t["level"] == 4
    assert t["person"]["rule"] == "admin"
    assert t["escalatedTo"] == "ESG Admin (lead)"


def test_missing_from_cod_counts_from_cod_date():
    st = state(
        [item("i1", requiredFrom="cod")],
        [sc("c1", "i1")],
        sites=[site(codDate=ago(32))],
    )
    t = one(st)
    assert t["dueDate"] == ago(2)  # cod + 30
    assert t["level"] == 1
    assert t["person"] == {
        "rule": "person",
        "role": "owner",
        "roleLabel": "Owner",
        "ref": "u-own",
        "name": "Amit",
    }
    assert t["escalatedTo"] == "Amit"


def test_cod_item_on_construction_site_is_upcoming_not_a_task():
    st = state(
        [item("i1", requiredFrom="cod")],
        [sc("c1", "i1")],
        sites=[site(stage="construction")],
    )
    assert tasks_of(st)["tasks"] == []


def test_expired_document_level_site_manager():
    st = state([item("i1")], [sc("c1", "i1")], [doc("d1", "c1", expiryDate=ago(4))])
    t = one(st)
    assert t["kind"] == "expired"
    assert t["daysOverdue"] == 4
    assert t["level"] == 2
    assert t["escalatedTo"] == "Rohan (Site manager)"


def test_expiring_is_a_reminder_not_overdue():
    st = state([item("i1")], [sc("c1", "i1")], [doc("d1", "c1", expiryDate=ahead(10))])
    t = one(st)
    assert t["kind"] == "expiring"
    assert t["daysOverdue"] == 0 and t["level"] is None
    assert t["dueDate"] == ahead(10)


def test_expiry_from_validity_months_when_doc_has_none():
    it = item("i1", validityMonths=12)
    d = doc("d1", "c1", expiryDate=None, issueDate="2025-12-31")
    # 2025-12-31 + 12 months = 2026-12-31 → 23 days left (lead 30) → expiring
    t = one(state([it], [sc("c1", "i1")], [d]))
    assert t["kind"] == "expiring" and t["daysLeft"] == 23


def test_add_months_clamps_month_end():
    assert esc.add_months("2026-01-31", 1) == "2026-02-28"
    assert esc.add_months("2024-01-31", 1) == "2024-02-29"
    assert esc.add_months("2026-11-15", 3) == "2027-02-15"


def test_permit_needs_certificate_to_be_in_force():
    # A verified fee receipt does not put a permit in force → still missing.
    st = state([item("i1")], [sc("c1", "i1")], [doc("d1", "c1", docType="receipt")])
    assert one(st)["kind"] == "missing"


def test_rejected_due_after_grace():
    d = doc("d1", "c1", reviewStatus="rejected", reviewNote="blurred", reviewedAt=ago(10))
    t = one(state([item("i1")], [sc("c1", "i1")], [d]))
    assert t["kind"] == "rejected"
    assert t["dueDate"] == ago(3)
    assert t["level"] == 2
    assert t["reviewNote"] == "blurred"


def test_withdrawn_latest_is_ignored():
    d1 = doc("d1", "c1", 1, reviewStatus="rejected", reviewedAt=ago(2))
    d2 = doc("d2", "c1", 2, reviewStatus="pending", withdrawn={"reason": "x", "by": "u", "on": ago(1)})
    assert one(state([item("i1")], [sc("c1", "i1")], [d1, d2]))["kind"] == "rejected"


def test_team_role_without_person_falls_back_to_admin():
    st = state(
        [item("i1")],
        [sc("c1", "i1")],
        [doc("d1", "c1", expiryDate=ago(4))],
        sites=[site(team={}, teamNames={})],
    )
    t = one(st)
    assert t["level"] == 2 and t["person"]["rule"] == "admin"


def test_company_item_missing_uses_first_site_of_company():
    sites = [site("s1", onboardedOn=ago(40)), site("s2", onboardedOn=ago(35))]
    st = state([item("i1", scope="company")], [sc("c1", "i1", site_id=None)], sites=sites)
    t = one(st)
    assert t["where"] == "Transvolt Mobility (company)"
    assert t["dueDate"] == ago(10)
    assert t["level"] == 4  # admin: a company has no site team


# ---------------------------- notifications --------------------------------


def test_escalation_notifies_level_person_and_copies_owner():
    st = state([item("i1")], [sc("c1", "i1")], [doc("d1", "c1", expiryDate=ago(4))])
    out = tasks_of(st)
    by = {esc.recipient_key(d["recipient"]): d for d in out["digests"]}
    assert set(by) == {"user:u-sm", "user:u-own"}
    to = by["user:u-sm"]["items"][0]
    assert to["as"] == "to" and to["level"] == 2
    assert to["key"] == f"sc:c1:expired:L2:{ago(4)}"
    assert by["user:u-own"]["items"][0]["as"] == "cc"


def test_level_one_owner_gets_no_copy_of_their_own_email():
    st = state(
        [item("i1", requiredFrom="cod")], [sc("c1", "i1")], sites=[site(codDate=ago(31))]
    )
    out = tasks_of(st)
    assert len(out["digests"]) == 1
    assert out["digests"][0]["items"][0]["as"] == "to"


def test_review_first_level_goes_to_reviewers_not_uploader():
    d = doc("d1", "c1", reviewStatus="pending", uploadedAt=ago(4), reviewedAt=None)
    out = tasks_of(state([item("i1")], [sc("c1", "i1")], [d]))
    t = out["tasks"][0]
    assert t["kind"] == "review" and t["level"] == 1  # due 1 day ago
    keys = {esc.recipient_key(x["recipient"]) for x in out["digests"]}
    assert keys == {"reviewers:s1"}  # no copy to the owner / uploader


def test_review_later_levels_follow_the_ladder():
    d = doc("d1", "c1", reviewStatus="pending", uploadedAt=ago(7), reviewedAt=None)
    out = tasks_of(state([item("i1")], [sc("c1", "i1")], [d]))
    assert out["tasks"][0]["level"] == 2
    keys = {esc.recipient_key(x["recipient"]) for x in out["digests"]}
    assert "user:u-sm" in keys and "reviewers:s1" not in keys


def test_expiring_reminder_goes_to_owner_once_per_expiry():
    st = state([item("i1")], [sc("c1", "i1")], [doc("d1", "c1", expiryDate=ahead(10))])
    out = tasks_of(st)
    [d] = out["digests"]
    assert d["recipient"]["ref"] == "u-own"
    assert d["items"][0]["type"] == "reminder"
    assert d["items"][0]["key"] == f"sc:c1:expiring:reminder:{ahead(10)}"


def test_overdue_plan_action_escalates():
    st = state([], [])
    act = {
        "id": "a1",
        "siteId": "s1",
        "title": "Install STP meter",
        "ownerRef": "u-act",
        "ownerName": "Priya",
        "dueDate": ago(8),
        "status": "open",
    }
    out = tasks_of(st, [act, {**act, "id": "a2", "dueDate": ahead(3)}])
    [t] = out["tasks"]
    assert t["source"] == "plan_action" and t["level"] == 3
    assert t["escalatedTo"] == "Sneha (ESG owner)"


def test_tasks_sorted_highest_level_first():
    st = state(
        [item("i1"), item("i2")],
        [sc("c1", "i1"), sc("c2", "i2")],
        [doc("d1", "c1", expiryDate=ago(1)), doc("d2", "c2", expiryDate=ago(8))],
    )
    levels = [t["level"] for t in tasks_of(st)["tasks"]]
    assert levels == [3, 1]
