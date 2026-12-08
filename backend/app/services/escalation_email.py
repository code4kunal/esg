"""The daily ESG summary email — one per person, HTML plus plain text.

Sections, most urgent first:
  1. Escalated to you       — tasks that reached your level today
  2. Your tasks, escalated  — copies: your task went to someone else
  3. Reminders              — documents entering their renewal window
Then a count of everything still open for you, and a button to Tasks.

Built as nested tables with inline styles — the only layout Outlook (the
Transvolt mailboxes are Microsoft 365), Gmail and phone mail apps all render
the same. Every task row is a fixed two-column table (badge column 64px,
details) so titles line up whatever the badge says. No images, no tracking.
"""

from __future__ import annotations

from datetime import date
from html import escape
from urllib.parse import urlencode

FONT = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
TEAL = "#0f766e"
INK = "#111827"
MUTED = "#6b7280"
LINE = "#e5e7eb"

LEVEL_COLOR = {1: "#d97706", 2: "#ea580c", 3: "#dc2626", 4: "#991b1b"}
REMINDER_COLOR = "#2563eb"
SECTION_COLOR = {"to": "#dc2626", "cc": "#ea580c", "rem": REMINDER_COLOR}

KIND_WORD = {
    "expired": "Expired",
    "missing": "Not uploaded",
    "rejected": "Rejected",
    "review": "Waiting for review",
    "expiring": "Expiring soon",
    "action": "Plan action overdue",
}


def task_link(app_url: str, task: dict) -> str:
    """Deep link into ESG: the review queue, plan actions or legal tasks."""
    if task["kind"] == "review":
        q = {"area": "review"}
    elif task["source"] == "plan_action":
        q = {"area": "tasks", "sub": "actions"}
    else:
        q = {"area": "tasks", "sub": "compliance"}
    return f"{app_url.rstrip('/')}/esg?{urlencode(q)}"


def _fmt(iso: str | None) -> str:
    if not iso:
        return ""
    return date.fromisoformat(iso[:10]).strftime("%d %b %Y")


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _when(item: dict) -> str:
    t = item["task"]
    if item["type"] == "reminder":
        d = t.get("daysLeft")
        return f"expires {_fmt(t.get('dueDate'))}" + (
            f" (in {_plural(d, 'day')})" if d is not None else ""
        )
    n = t.get("daysOverdue") or 0
    return f"{_plural(n, 'day')} overdue, was due {_fmt(t.get('dueDate'))}"


def _sections(items: list[dict]) -> list[tuple[str, str, str, list[dict]]]:
    to = [i for i in items if i["type"] == "escalation" and i["as"] == "to"]
    cc = [i for i in items if i["type"] == "escalation" and i["as"] == "cc"]
    rem = [i for i in items if i["type"] == "reminder"]
    return [
        (
            "to",
            "Escalated to you",
            "These are overdue and have reached you. Please act or follow up today.",
            to,
        ),
        (
            "cc",
            "Your tasks, escalated",
            "You own these. They are overdue and have gone to the next person.",
            cc,
        ),
        ("rem", "Reminders", "Coming up. Renew before they expire.", rem),
    ]


def subject_for(items: list[dict], test_for: str | None = None) -> str:
    to = sum(1 for i in items if i["type"] == "escalation" and i["as"] == "to")
    cc = sum(1 for i in items if i["type"] == "escalation" and i["as"] == "cc")
    rem = sum(1 for i in items if i["type"] == "reminder")
    parts = []
    if to:
        parts.append(f"{to} escalated to you")
    if cc:
        parts.append(f"{cc} of yours escalated")
    if rem:
        parts.append(f"{rem} reminder{'s' if rem != 1 else ''}")
    s = "ESG tasks: " + ", ".join(parts) if parts else "ESG tasks"
    return f"[TEST for {test_for}] {s}" if test_for else s


# --------------------------------- html -----------------------------------

e = escape


def _badge(item: dict) -> str:
    if item["type"] == "reminder":
        color, label = REMINDER_COLOR, "DUE"
    else:
        color, label = LEVEL_COLOR.get(item["level"], LEVEL_COLOR[4]), f"L{item['level']}"
    return (
        f'<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>'
        f'<td align="center" width="44" style="background:{color};border-radius:4px;'
        f"padding:3px 0;font:700 11px/14px {FONT};color:#ffffff;letter-spacing:.3px\">"
        f"{label}</td></tr></table>"
    )


def _row(item: dict, app_url: str, first: bool) -> str:
    t = item["task"]
    border = "" if first else f"border-top:1px solid {LINE};"
    notes = []
    if item["as"] == "cc" and t.get("escalatedTo"):
        notes.append(f"Now with <b>{e(t['escalatedTo'])}</b>")
    if t.get("reviewNote"):
        notes.append(f"Reviewer said: &ldquo;{e(t['reviewNote'])}&rdquo;")
    if item.get("fallbackFor"):
        notes.append(f"Sent to you instead of {e(item['fallbackFor'])}")
    note_html = "".join(
        f'<div style="font:400 13px/19px {FONT};color:#374151;padding-top:4px">{n}</div>'
        for n in notes
    )
    authority = (
        f" &nbsp;&middot;&nbsp; {e(t['authority'])}" if t.get("authority") else ""
    )
    when_color = "#b91c1c" if item["type"] == "escalation" else MUTED
    return (
        f'<tr><td width="64" valign="top" style="{border}padding:14px 0 14px 0">'
        f"{_badge(item)}</td>"
        f'<td valign="top" style="{border}padding:14px 0 14px 4px">'
        f'<div style="font:600 15px/21px {FONT};color:{INK}">'
        f"{e(t['action'])}: {e(t['title'])}</div>"
        f'<div style="font:400 13px/19px {FONT};color:{MUTED};padding-top:2px">'
        f"{e(t['where'])}{authority}</div>"
        f'<div style="font:600 13px/19px {FONT};color:{when_color};padding-top:2px">'
        f"{e(KIND_WORD.get(t['kind'], t['kind']))} &middot; {e(_when(item))}</div>"
        f"{note_html}"
        f'<div style="padding-top:8px"><a href="{e(task_link(app_url, t))}" '
        f'style="font:600 13px/19px {FONT};color:{TEAL};text-decoration:none">'
        f"Open in ESG &rarr;</a></div></td></tr>"
    )


def _section(key: str, title: str, hint: str, rows: list[dict], app_url: str) -> str:
    body = "".join(_row(i, app_url, n == 0) for n, i in enumerate(rows))
    return (
        f'<tr><td style="padding:24px 32px 0 32px">'
        f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">'
        f'<tr><td style="border-left:4px solid {SECTION_COLOR[key]};padding:0 0 0 10px">'
        f'<div style="font:700 16px/22px {FONT};color:{INK}">{e(title)} '
        f'<span style="color:{MUTED};font-weight:400">({len(rows)})</span></div>'
        f'<div style="font:400 13px/19px {FONT};color:{MUTED}">{e(hint)}</div>'
        f"</td></tr></table>"
        f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" '
        f'style="margin-top:6px">{body}</table></td></tr>'
    )


def _stat(n: int, label: str, color: str) -> str:
    return (
        f'<td align="center" valign="top" width="33%" style="width:33%;padding:12px 4px;background:#f9fafb;'
        f'border:1px solid {LINE};border-radius:6px">'
        f'<div style="font:700 22px/26px {FONT};color:{color}">{n}</div>'
        f'<div style="font:400 12px/16px {FONT};color:{MUTED}">{e(label)}</div></td>'
    )


def _html(
    *,
    name: str,
    items: list[dict],
    open_count: int,
    overdue_count: int,
    app_url: str,
    today: str,
    test_for: str | None,
    preheader: str,
) -> str:
    tasks_url = f"{app_url.rstrip('/')}/esg?{urlencode({'area': 'tasks'})}"
    n_to = sum(1 for i in items if i["type"] == "escalation" and i["as"] == "to")
    n_cc = sum(1 for i in items if i["type"] == "escalation" and i["as"] == "cc")
    n_rem = sum(1 for i in items if i["type"] == "reminder")
    sections = "".join(
        _section(key, title, hint, rows, app_url)
        for key, title, hint, rows in _sections(items)
        if rows
    )
    test_banner = (
        f'<tr><td style="padding:16px 32px 0 32px"><table role="presentation" width="100%" '
        f'cellspacing="0" cellpadding="0" border="0"><tr><td style="background:#fef3c7;'
        f"border:1px solid #f59e0b;border-radius:6px;padding:10px 12px;"
        f'font:400 13px/19px {FONT};color:#78350f"><b>Test mode</b> &middot; this email '
        f"was meant for {e(test_for)}.</td></tr></table></td></tr>"
        if test_for
        else ""
    )
    owned = (
        f'<tr><td style="padding:24px 32px 0 32px;font:400 14px/20px {FONT};color:#374151">'
        f"You own <b>{open_count}</b> open ESG {'task' if open_count == 1 else 'tasks'}, "
        f"<b>{overdue_count}</b> overdue.</td></tr>"
        if open_count
        else ""
    )
    return (
        "<!doctype html>"
        '<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="x-apple-disable-message-reformatting">'
        "<title>Transvolt ESG</title></head>"
        '<body style="margin:0;padding:0;background:#f3f4f6">'
        # inbox preview line, hidden in the body
        f'<div style="display:none;max-height:0;overflow:hidden;opacity:0">{e(preheader)}</div>'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" '
        'style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">'
        '<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" '
        f'style="width:100%;max-width:600px;background:#ffffff;border:1px solid {LINE};'
        'border-radius:8px">'
        # header band
        f'<tr><td style="background:{TEAL};border-radius:8px 8px 0 0;padding:18px 32px">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>'
        f'<td style="font:700 13px/18px {FONT};color:#ffffff;letter-spacing:1.5px">'
        "TRANSVOLT ESG</td>"
        f'<td align="right" style="font:400 13px/18px {FONT};color:#ccfbf1">'
        f"{e(_fmt(today))}</td></tr></table></td></tr>"
        f"{test_banner}"
        # greeting
        f'<tr><td style="padding:24px 32px 0 32px">'
        f'<div style="font:700 20px/28px {FONT};color:{INK}">Hello {e(name)},</div>'
        f'<div style="font:400 14px/20px {FONT};color:#374151;padding-top:4px">'
        "Here is what needs your attention in ESG today.</div></td></tr>"
        # counts
        '<tr><td style="padding:18px 32px 0 32px">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>'
        f"{_stat(n_to, 'Escalated to you', SECTION_COLOR['to'])}"
        '<td width="8" style="font-size:0;line-height:0">&nbsp;</td>'
        f"{_stat(n_cc, 'Yours, escalated', SECTION_COLOR['cc'])}"
        '<td width="8" style="font-size:0;line-height:0">&nbsp;</td>'
        f"{_stat(n_rem, 'Reminders', SECTION_COLOR['rem'])}"
        "</tr></table></td></tr>"
        f"{sections}{owned}"
        # button (table-based: Outlook ignores padding on <a>)
        '<tr><td style="padding:24px 32px 28px 32px">'
        '<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>'
        f'<td style="background:{TEAL};border-radius:6px">'
        f'<a href="{e(tasks_url)}" style="display:inline-block;padding:11px 22px;'
        f'font:600 14px/20px {FONT};color:#ffffff;text-decoration:none">'
        "Open ESG Tasks</a></td></tr></table></td></tr>"
        "</table>"
        # footer
        '<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" '
        'style="width:100%;max-width:600px"><tr>'
        f'<td style="padding:14px 32px;font:400 12px/18px {FONT};color:#9ca3af">'
        "Automatic daily summary from Transvolt ESG. You receive it because the escalation "
        "rules in ESG Setup name you for these tasks and you have ESG access."
        "</td></tr></table>"
        "</td></tr></table></body></html>"
    )


def render(
    *,
    name: str,
    items: list[dict],
    open_count: int,
    overdue_count: int,
    app_url: str,
    today: str,
    test_for: str | None = None,
) -> tuple[str, str, str]:
    """(subject, text, html) for one person's summary."""
    subject = subject_for(items, test_for)
    tasks_url = f"{app_url.rstrip('/')}/esg?{urlencode({'area': 'tasks'})}"

    # ---- plain text ----
    lines = [f"Hello {name},", "", f"Your ESG tasks for {_fmt(today)}:", ""]
    if test_for:
        lines[0:0] = [f"TEST MODE - this email was meant for {test_for}.", ""]
    for _key, title, _hint, rows in _sections(items):
        if not rows:
            continue
        lines.append(title.upper())
        for i in rows:
            t = i["task"]
            lvl = f"[L{i['level']}] " if i["type"] == "escalation" else "[DUE] "
            lines.append(f"- {lvl}{t['action']}: {t['title']} - {t['where']}")
            lines.append(f"  {KIND_WORD.get(t['kind'], t['kind'])}, {_when(i)}")
            if i["as"] == "cc" and t.get("escalatedTo"):
                lines.append(f"  Now with: {t['escalatedTo']}")
            if t.get("reviewNote"):
                lines.append(f"  Reviewer said: {t['reviewNote']}")
            if i.get("fallbackFor"):
                lines.append(f"  Sent to you instead of {i['fallbackFor']}")
            lines.append(f"  Open: {task_link(app_url, t)}")
        lines.append("")
    if open_count:
        lines.append(f"You own {open_count} open ESG task(s), {overdue_count} overdue.")
    lines += [f"All tasks: {tasks_url}", "", "Transvolt ESG - automatic daily summary."]
    text = "\n".join(lines)

    preheader = subject.removeprefix("ESG tasks: ").capitalize()
    html = _html(
        name=name,
        items=items,
        open_count=open_count,
        overdue_count=overdue_count,
        app_url=app_url,
        today=today,
        test_for=test_for,
        preheader=preheader,
    )
    return subject, text, html


def render_test(app_url: str) -> tuple[str, str, str]:
    subject = "ESG test email"
    text = (
        "This is a test from Transvolt ESG. The mailbox settings work.\n\n"
        f"{app_url.rstrip('/')}/esg"
    )
    html = (
        '<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">'
        '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">'
        '<tr><td align="center" style="padding:24px 12px">'
        '<table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" '
        f'style="width:100%;max-width:600px;background:#ffffff;border:1px solid {LINE};'
        'border-radius:8px">'
        f'<tr><td style="background:{TEAL};border-radius:8px 8px 0 0;padding:18px 32px;'
        f'font:700 13px/18px {FONT};color:#ffffff;letter-spacing:1.5px">TRANSVOLT ESG</td></tr>'
        f'<tr><td style="padding:24px 32px 28px 32px;font:400 14px/21px {FONT};color:{INK}">'
        "<b>The mailbox works.</b><br>Escalation emails can be sent from this address."
        "</td></tr></table></td></tr></table></body></html>"
    )
    return subject, text, html
