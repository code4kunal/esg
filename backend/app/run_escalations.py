"""Daily escalation email job.

    python -m app.run_escalations --dry-run     who would get what today (nothing sent)
    python -m app.run_escalations --send        send (test or live, as set in Setup)
    python -m app.run_escalations --baseline    go-live: mark today's items as known,
                                                send nothing

Options:
  --today YYYY-MM-DD   pretend it is another day (dry run only)
  --json               print the raw report

In prod the backend sends once a day by itself (services/daily_escalations.py);
this command is for running it by hand. Sending respects Setup -> Alerts & escalation -> Email: switched
off -> nothing goes out; test mode -> everything to the test address.
Exit code 1 when the run failed or any email failed.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import date


def _print(rep: dict) -> None:
    label = {"dry": "DRY RUN - nothing sent", "baseline": "BASELINE - nothing sent",
             "send": "TEST MODE" if rep["testMode"] else "LIVE"}[rep["mode"]]
    print(f"ESG escalations for {rep['today']} ({label})")
    print(f"  email in Setup: {'on' if rep['emailOn'] else 'off'}"
          + (f", test mode -> {rep['testAddress']}" if rep["testMode"] else ", live"))
    print(f"  open tasks: {rep['tasksOpen']}   escalated: {rep['tasksEscalated']}   "
          f"already emailed before: {rep['alreadySent']}")
    if rep["error"]:
        print(f"  ERROR: {rep['error']}")
    print(f"  emails: {len(rep['emails'])}\n")
    for e in rep["emails"]:
        to = e["to"]
        status = (
            "" if e["status"] == "planned"
            else f"  [{e['status']}{': ' + e['error'] if e['error'] else ''}]"
        )
        print(f"  To: {to['name']} <{to['email']}>{status}")
        for i in e["items"]:
            head = "REMINDER" if i["type"] == "reminder" else f"L{i['level']}"
            when = (f"due {i['dueDate']}" if i["type"] == "reminder"
                    else f"{i['daysOverdue']} day(s) overdue")
            note = " (copy: you own it)" if i["as"] == "cc" else ""
            if i.get("fallbackFor"):
                note += f" (instead of {i['fallbackFor']})"
            print(f"    {head:<8} {i['action']:<9} {i['title']} - {i['where']} - {when}{note}")
        print()
    if rep["skipped"]:
        print("  Left out:")
        for s in rep["skipped"]:
            print(f"    {s['who']}: {s['reason']}")


async def _main(args: argparse.Namespace) -> int:
    from app.db.session import AsyncSessionLocal
    from app.services import escalation_job

    mode = "send" if args.send else "baseline" if args.baseline else "dry"
    async with AsyncSessionLocal() as session:
        try:
            report = await escalation_job.run(session, mode, args.today if mode == "dry" else None)
        except escalation_job.JobBusy as exc:
            print(f"Not run: {exc}", file=sys.stderr)
            return 1
    rep = report.as_dict()
    if args.json:
        print(json.dumps(rep, indent=2, default=str))
    else:
        _print(rep)
    failed = rep["error"] or any(e["status"] == "failed" for e in rep["emails"])
    return 1 if failed and mode != "dry" else 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        prog="python -m app.run_escalations",
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--dry-run", action="store_true")
    g.add_argument("--send", action="store_true")
    g.add_argument("--baseline", action="store_true")
    p.add_argument("--today", type=date.fromisoformat)
    p.add_argument("--json", action="store_true")
    return asyncio.run(_main(p.parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
