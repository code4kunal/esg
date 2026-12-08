"""Reminders & escalation on the server (email trigger, step 1).

The Tasks screen derives due dates, "overdue" and the escalation level in the
browser (src/lib/esg-alerts.ts, deriveView in src/lib/esg-sites.ts). Email
needs the same answer with nobody signed in, so this module is a line-by-line
port of those rules. Keep the two in step: a change to one is a change to the
other (tests/test_escalation_parity.py runs both on the same data).

Everything here is pure: it takes the /site-setup/state payload (camelCase,
see routers.site_setup.build_state), the alert settings and today's date, and
returns plain dicts. Nothing is written; sending and the "already sent" log
come in later steps.

Rules beyond the screen (email only, the screen is unchanged):
- An upload waiting for review is the REVIEWERS' task, not the uploader's: its
  first level goes to the site's ESG reviewers (people with document.review),
  resolved against SiteOps in step 2.
- Open ESAP / ESMP plan actions past their due date climb the same ladder
  (owner → site manager → ESG owner → admin) as legal items.
- Each notification names the person for the level reached TODAY and also
  copies the task's owner, so the owner sees that it has gone over their head
  (not for reviews: the owner cannot verify).
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")

# src/lib/esg-alerts.ts ESCALATE_TO_LABEL — the fallback when a team role has
# no row in esg_team_roles (e.g. "owner" and "admin" are not team roles).
ESCALATE_TO_LABEL: dict[str, str] = {
    "owner": "The task's owner",
    "site_manager": "Site manager",
    "project_manager": "Project manager",
    "hse": "HSE officer",
    "esg": "Site's ESG owner",
    "legal": "Legal / liaison",
    "admin": "ESG Admin (lead)",
}

# The task kinds the Tasks screen lists (TasksTab.tsx TASK_KINDS).
TASK_KINDS = ("expired", "missing", "rejected", "expiring", "review")

# Tasks screen order within one level (STATUS_META[...].order).
_STATUS_ORDER = {
    "expired": 0,
    "missing": 1,
    "rejected": 2,
    "expiring": 3,
    "review": 4,
    "action": 5,
}

# What the person has to do, for the email.
ACTION_WORD = {
    "expired": "Renew",
    "missing": "Upload",
    "rejected": "Re-upload",
    "expiring": "Renew",
    "review": "Verify",
    "action": "Close",
}


def today_ist() -> date:
    """Today's calendar date in India — the date the Tasks screen uses."""
    return datetime.now(IST).date()


# ------------------------------ date helpers ------------------------------
# The client counts whole days between IST midnights (daysSince / daysUntil
# with "+05:30"); on plain calendar dates that is a simple subtraction.


def _d(iso: str) -> date:
    return date.fromisoformat(iso[:10])


def days_since(iso: str, today: date) -> int:
    return (today - _d(iso)).days


def days_until(iso: str, today: date) -> int:
    return (_d(iso) - today).days


def add_days(iso: str, days: int) -> str:
    return (_d(iso) + timedelta(days=days)).isoformat()


def add_months(iso: str, months: int) -> str:
    """addMonthsIso: same day N months on, clamped to the month's last day."""
    d = _d(iso)
    idx = d.year * 12 + (d.month - 1) + months
    y, m = divmod(idx, 12)
    last = calendar.monthrange(y, m + 1)[1]
    return date(y, m + 1, min(d.day, last)).isoformat()


# ------------------------------ derive status -----------------------------


@dataclass
class _Index:
    items: dict[str, dict]
    sites: dict[str, dict]
    docs_by_sc: dict[str, list[dict]]
    role_labels: dict[str, str]


def _index(state: dict) -> _Index:
    docs: dict[str, list[dict]] = {}
    for d in state.get("documents", []):
        docs.setdefault(d["siteComplianceId"], []).append(d)
    for rows in docs.values():
        rows.sort(key=lambda d: d["version"], reverse=True)
    return _Index(
        items={i["id"]: i for i in state.get("items", [])},
        sites={s["id"]: s for s in state.get("sites", [])},
        docs_by_sc=docs,
        role_labels={r["key"]: r["label"] for r in state.get("teamRoles") or []},
    )


def derive_view(sc: dict, idx: _Index, today: date) -> dict | None:
    """deriveView (esg-sites.ts): the checklist status of one row."""
    item = idx.items.get(sc["itemId"])
    if item is None:
        return None
    versions = idx.docs_by_sc.get(sc["id"], [])
    live = [d for d in versions if not d.get("withdrawn")]
    latest = live[0] if live else None
    permit_rule = (item.get("complianceType") or "permit") == "permit"
    in_force = next(
        (
            d
            for d in live
            if d["reviewStatus"] == "verified"
            and (d["docType"] == "certificate" or not item["hasExpiry"] or not permit_rule)
        ),
        None,
    )
    effective = in_force
    if (
        in_force
        and item["hasExpiry"]
        and not in_force.get("expiryDate")
        and item.get("validityMonths")
        and in_force.get("issueDate")
    ):
        effective = {
            **in_force,
            "expiryDate": add_months(in_force["issueDate"], item["validityMonths"]),
        }
    site = idx.sites.get(sc["siteId"]) if sc.get("siteId") else None

    days_left: int | None = None
    if sc["applicability"] == "not_applicable":
        status = "na"
    elif effective:
        if not item["hasExpiry"] or not effective.get("expiryDate"):
            status = "valid"
        else:
            days_left = days_until(effective["expiryDate"], today)
            status = (
                "expired"
                if days_left < 0
                else "expiring"
                if days_left <= item["leadDays"]
                else "valid"
            )
    elif latest and latest["reviewStatus"] == "pending":
        status = "review"
    elif latest and latest["reviewStatus"] == "rejected":
        status = "rejected"
    elif item.get("requiredFrom") == "cod" and site and site.get("stage") == "construction":
        status = "upcoming"
    else:
        status = "missing"
    return {
        "sc": sc,
        "item": item,
        "status": status,
        "effective": effective,
        "latest": latest,
        "daysLeft": days_left,
    }


# ------------------------------- escalation -------------------------------


def level_for(days_overdue: int, levels: list[dict]) -> tuple[int, str] | None:
    """levelFor: the highest (1-based level, escalateTo) reached, or None."""
    hit: tuple[int, str] | None = None
    for i, lv in enumerate(levels):
        if days_overdue >= lv["daysOverdue"]:
            hit = (i + 1, lv["escalateTo"])
    return hit


def _role_label(to: str, idx: _Index) -> str:
    return idx.role_labels.get(to) or ESCALATE_TO_LABEL.get(to, to)


def _person_for(
    to: str, owner: dict, site: dict | None, idx: _Index
) -> dict:
    """Who fills level `to` for this task — escalationName (esg-alerts.ts), but
    as data. rule: "person" (a named SiteOps user) or "admin" (every ESG Admin,
    resolved in step 2). A team role nobody holds falls back to the admin, as
    the screen does."""
    if to == "admin":
        return {"rule": "admin", "role": "admin", "roleLabel": ESCALATE_TO_LABEL["admin"]}
    if to == "owner":
        if owner.get("ref") or owner.get("name"):
            return {
                "rule": "person",
                "role": "owner",
                "roleLabel": "Owner",
                "ref": owner.get("ref"),
                "name": owner.get("name") or owner.get("ref"),
            }
        return {"rule": "admin", "role": "admin", "roleLabel": ESCALATE_TO_LABEL["admin"]}
    ref = (site or {}).get("team", {}).get(to)
    name = (site or {}).get("teamNames", {}).get(to) or ref
    if ref or name:
        return {
            "rule": "person",
            "role": to,
            "roleLabel": _role_label(to, idx),
            "ref": ref,
            "name": name,
        }
    return {"rule": "admin", "role": "admin", "roleLabel": ESCALATE_TO_LABEL["admin"]}


def _escalated_to_text(person: dict) -> str:
    """The words the Tasks screen shows: "Rohan Desai (Site manager)"."""
    if person["rule"] == "admin":
        return ESCALATE_TO_LABEL["admin"]
    if person["role"] == "owner":
        return person["name"]
    return f"{person['name']} ({person['roleLabel']})"


def _with_level(
    due: str | None, settings: dict, owner: dict, site: dict | None, idx: _Index, today: date
) -> dict:
    if not due:
        return {"dueDate": None, "daysOverdue": 0, "level": None, "escalateTo": None}
    overdue = max(0, days_since(due, today))
    lv = level_for(overdue, settings["levels"]) if overdue > 0 else None
    out: dict[str, Any] = {
        "dueDate": due,
        "daysOverdue": overdue,
        "level": lv[0] if lv else None,
        "escalateTo": lv[1] if lv else None,
    }
    if lv:
        out["person"] = _person_for(lv[1], owner, site, idx)
        out["escalatedTo"] = _escalated_to_text(out["person"])
    return out


def compliance_due_date(view: dict, state: dict, idx: _Index, settings: dict) -> str | None:
    """complianceEscalation's due date (esg-alerts.ts)."""
    sc = view["sc"]
    site = idx.sites.get(sc["siteId"]) if sc.get("siteId") else None
    status = view["status"]
    if status == "expired":
        return (view.get("effective") or {}).get("expiryDate")
    if status == "missing":
        if site:
            cod = site.get("codDate")
            needed = (
                cod
                if view["item"].get("requiredFrom") == "cod" and cod and cod > site["onboardedOn"]
                else site["onboardedOn"]
            )
        else:
            dates = sorted(
                s["onboardedOn"]
                for s in state.get("sites", [])
                if s["active"]
                and (s["entityId"] == sc["entityId"] or s.get("organisationRef") == sc["entityId"])
            )
            needed = dates[0] if dates else None
        return add_days(needed, settings["missingGraceDays"]) if needed else None
    if status == "rejected":
        latest = view.get("latest") or {}
        at = latest.get("reviewedAt") or latest.get("uploadedAt")
        return add_days(at, settings["rejectedGraceDays"]) if at else None
    if status == "review":
        latest = view.get("latest")
        return add_days(latest["uploadedAt"], settings["reviewSlaDays"]) if latest else None
    return None


def _company_label(state: dict, entity_ref: str) -> str:
    for s in state.get("sites", []):
        if s["entityId"] == entity_ref and s.get("companyName"):
            return s["companyName"]
        if s.get("organisationRef") == entity_ref and s.get("organisationName"):
            return s["organisationName"]
    return entity_ref


def compliance_tasks(state: dict, settings: dict, today: date) -> list[dict]:
    """useTasks (TasksTab.tsx): every open legal task, with its escalation."""
    idx = _index(state)
    active = {s["id"]: s for s in state.get("sites", []) if s["active"]}
    out: list[dict] = []
    for sc in state.get("siteCompliances", []):
        site = active.get(sc["siteId"]) if sc.get("siteId") else None
        if sc.get("siteId") and site is None:
            continue  # site removed from ESG
        view = derive_view(sc, idx, today)
        if view is None or view["status"] not in TASK_KINDS:
            continue
        kind = view["status"]
        owner = {"ref": sc.get("ownerId"), "name": sc.get("ownerName") or sc.get("ownerId")}
        due = compliance_due_date(view, state, idx, settings)
        esc = _with_level(due, settings, owner, site, idx, today)
        latest = view.get("latest") or {}
        task: dict[str, Any] = {
            "key": f"sc:{sc['id']}:{kind}",
            "source": "compliance",
            "kind": kind,
            "action": ACTION_WORD[kind],
            "title": view["item"]["name"],
            "authority": view["item"].get("authority"),
            "siteComplianceId": sc["id"],
            "siteId": site["id"] if site else None,
            "siteopsSiteId": site.get("siteopsId") if site else None,
            "where": site["name"] if site else f"{_company_label(state, sc['entityId'])} (company)",
            "entityId": sc["entityId"],
            "owner": owner,
            "daysLeft": view.get("daysLeft"),
            "reviewNote": latest.get("reviewNote") if kind == "rejected" else None,
            "uploadedBy": (
                {"ref": latest.get("uploadedBy"), "name": latest.get("uploadedByName")}
                if kind == "review"
                else None
            ),
            **esc,
        }
        # Expiring: still valid, so not overdue — a reminder, due on expiry.
        if kind == "expiring":
            task["dueDate"] = (view.get("effective") or {}).get("expiryDate")
        out.append(task)
    return out


def action_tasks(actions: list[dict], state: dict, settings: dict, today: date) -> list[dict]:
    """Open ESAP / ESMP actions past their due date (email only: the screen
    shows them as overdue without a level)."""
    idx = _index(state)
    active = {s["id"]: s for s in state.get("sites", []) if s["active"]}
    out: list[dict] = []
    for a in actions:
        site = active.get(a["siteId"])
        if site is None or a["status"] != "open":
            continue
        owner = {"ref": a.get("ownerRef"), "name": a.get("ownerName") or a.get("ownerRef")}
        esc = _with_level(a["dueDate"], settings, owner, site, idx, today)
        if not esc["daysOverdue"]:
            continue
        out.append(
            {
                "key": f"act:{a['id']}",
                "source": "plan_action",
                "kind": "action",
                "action": ACTION_WORD["action"],
                "title": a["title"],
                "authority": None,
                "actionId": a["id"],
                "siteId": site["id"],
                "siteopsSiteId": site.get("siteopsId"),
                "where": site["name"],
                "entityId": site["entityId"],
                "owner": owner,
                "daysLeft": None,
                "reviewNote": None,
                "uploadedBy": None,
                **esc,
            }
        )
    return out


# ------------------------------ notifications -----------------------------


def _reviewers(task: dict) -> dict:
    return {
        "rule": "reviewers",
        "role": "reviewer",
        "roleLabel": "ESG reviewer",
        "siteId": task.get("siteId"),
        "siteopsSiteId": task.get("siteopsSiteId"),
    }


def notifications_for(task: dict, settings: dict) -> list[dict]:
    """What this task should email TODAY, before the "already sent" check.

    - expiring (inside the item's renewal window): one reminder to the owner
      per expiry date.
    - overdue at level N: one escalation to the level-N person, copying the
      owner. Keyed by level AND due date, so a new due date (e.g. rejected
      again) starts the ladder afresh, but a level is never sent twice.
    - review: the first level goes to the ESG reviewers instead of the owner.
    """
    out: list[dict] = []
    if task["kind"] == "expiring":
        if task.get("dueDate"):
            owner = _person_for("owner", task["owner"], None, _EMPTY)
            out.append(
                {
                    "key": f"{task['key']}:reminder:{task['dueDate']}",
                    "type": "reminder",
                    "level": 0,
                    "to": owner,
                    "cc": [],
                }
            )
        return out
    if not task.get("level"):
        return out
    to = task["person"]
    if task["kind"] == "review" and task["escalateTo"] == "owner":
        to = _reviewers(task)
    cc: list[dict] = []
    owner = _person_for("owner", task["owner"], None, _EMPTY)
    # A review is the reviewers' job: the owner cannot verify, so no copy.
    if task["kind"] != "review" and owner["rule"] == "person" and not _same(owner, to):
        cc.append({**owner, "roleLabel": "Owner"})
    out.append(
        {
            "key": f"{task['key']}:L{task['level']}:{task['dueDate']}",
            "type": "escalation",
            "level": task["level"],
            "to": to,
            "cc": cc,
        }
    )
    return out


_EMPTY = _Index(items={}, sites={}, docs_by_sc={}, role_labels={})


def _same(a: dict, b: dict) -> bool:
    if a["rule"] != b["rule"]:
        return False
    if a["rule"] == "person":
        return bool(a.get("ref")) and a.get("ref") == b.get("ref")
    return a.get("siteId") == b.get("siteId")


def recipient_key(r: dict) -> str:
    """One digest per key: a named person, all admins, or a site's reviewers."""
    if r["rule"] == "person":
        return f"user:{r.get('ref') or r.get('name')}"
    if r["rule"] == "reviewers":
        return f"reviewers:{r.get('siteId') or 'company'}"
    return "admins"


def sort_tasks(tasks: list[dict]) -> list[dict]:
    """Tasks screen order: highest level first, then status, then most overdue."""
    return sorted(
        tasks,
        key=lambda t: (
            -(t.get("level") or 0),
            _STATUS_ORDER.get(t["kind"], 9),
            -(t.get("daysOverdue") or 0),
            t["title"].lower(),
        ),
    )


def compute(
    state: dict, settings: dict, actions: list[dict], today: date
) -> dict:
    """Everything the job needs for one day: the open tasks and, per recipient,
    what is new for them today (before the "already sent" check)."""
    tasks = sort_tasks(
        compliance_tasks(state, settings, today) + action_tasks(actions, state, settings, today)
    )
    digests: dict[str, dict] = {}

    def bucket(r: dict) -> dict:
        k = recipient_key(r)
        if k not in digests:
            digests[k] = {"recipient": {**r}, "items": []}
        return digests[k]

    for t in tasks:
        for n in notifications_for(t, settings):
            bucket(n["to"])["items"].append({**n, "as": "to", "task": t})
            for c in n["cc"]:
                bucket(c)["items"].append({**n, "as": "cc", "task": t})
    return {
        "today": today.isoformat(),
        "tasks": tasks,
        "digests": list(digests.values()),
    }
