"""The server's escalation rules must give the same answer as the Tasks screen.

Builds a mixed sample state, runs the REAL client code (deriveView +
complianceEscalation from src/lib, bundled with esbuild, run in node) and
app/services/escalation.py on it, and compares status, due date, days overdue,
level and "escalated to" for every row. Skipped when node or the repo's
esbuild is not available.

Runs without Docker: `pytest tests/test_escalation_parity.py --noconftest`.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from app.services import escalation as esc

REPO = Path(__file__).resolve().parents[2]
LIB = REPO / "src" / "lib"
ESBUILD = REPO / "node_modules" / ".bin" / ("esbuild.cmd" if shutil.which("cmd") else "esbuild")

ENTRY = """
import { readFileSync } from "node:fs";
import { deriveView } from "@lib/esg-sites";
import { complianceEscalation } from "@lib/esg-alerts";
const { state, settings } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const TASK = ["expired", "missing", "rejected", "expiring", "review"];
const active = new Map(state.sites.filter((s) => s.active).map((s) => [s.id, s]));
const out = [];
for (const sc of state.siteCompliances) {
  if (sc.siteId && !active.get(sc.siteId)) continue;
  const view = deriveView(sc, state);
  if (!view || !TASK.includes(view.status)) continue;
  const owner = sc.ownerName || sc.ownerId;
  const e = complianceEscalation(view, state, settings, owner);
  out.push({ id: sc.id, status: view.status, dueDate: e.dueDate ?? null,
             daysOverdue: e.daysOverdue, level: e.level ?? null,
             escalatedTo: e.escalatedTo ?? null });
}
console.log(JSON.stringify(out));
"""


def _sample() -> tuple[dict, dict]:
    today = esc.today_ist()

    def ago(n: int) -> str:
        return date_fromordinal(today.toordinal() - n)

    def date_fromordinal(o: int) -> str:
        from datetime import date

        return date.fromordinal(o).isoformat()

    sites = [
        {"id": "s1", "siteopsId": "so1", "name": "Bhayandar", "entityId": "co1",
         "companyName": "TML", "organisationRef": "org:1", "stage": "operational",
         "codDate": None, "onboardedOn": ago(45), "active": True,
         "team": {"site_manager": "u-sm", "esg": "u-esg"},
         "teamNames": {"site_manager": "Rohan", "esg": "Sneha"}},
        {"id": "s2", "siteopsId": "so2", "name": "Kashimira", "entityId": "co1",
         "companyName": "TML", "organisationRef": "org:1", "stage": "construction",
         "codDate": ago(-20), "onboardedOn": ago(31), "active": True,
         "team": {"esg": "u-esg2"}, "teamNames": {"esg": "Neha"}},
        {"id": "s3", "siteopsId": "so3", "name": "Old", "entityId": "co2",
         "stage": "operational", "codDate": None, "onboardedOn": ago(400),
         "active": False, "team": {}, "teamNames": {}},
    ]
    items = []
    scs = []
    docs = []

    def add(n: int, site_id: str | None, item_kw: dict, doc_list: list[dict]):
        iid, cid = f"i{n}", f"c{n}"
        items.append({"id": iid, "name": f"Item {n}", "authority": "A", "scope": "site",
                      "requiredFrom": "onboarding", "hasExpiry": True,
                      "validityMonths": None, "leadDays": 30, "ownerRole": "esg",
                      "complianceType": "permit", **item_kw})
        scs.append({"id": cid, "itemId": iid, "siteId": site_id,
                    "entityId": "co1" if site_id != "s3" else "co2",
                    "applicability": "applicable", "ownerId": "u-own", "ownerName": "Amit"})
        for v, d in enumerate(doc_list, start=1):
            docs.append({"id": f"d{n}-{v}", "siteComplianceId": cid, "version": v,
                         "docType": "certificate", "issueDate": ago(300),
                         "expiryDate": ago(-200), "uploadedBy": "u-up",
                         "uploadedAt": ago(5), "reviewStatus": "verified",
                         "reviewNote": None, "reviewedAt": ago(4), "withdrawn": None, **d})

    n = 0
    for site_id in ("s1", "s2", "s3", None):
        for exp in (-40, -10, -5, -2, -1, 0, 1, 10, 29, 30, 31, 200):
            n += 1
            add(n, site_id, {}, [{"expiryDate": ago(-exp)}])
        for up in (0, 2, 3, 4, 6, 9, 13, 20):
            n += 1
            add(n, site_id, {}, [{"reviewStatus": "pending", "uploadedAt": ago(up), "reviewedAt": None}])
            n += 1
            add(n, site_id, {}, [{"reviewStatus": "rejected", "reviewedAt": ago(up), "reviewNote": "x"}])
        n += 1
        add(n, site_id, {}, [])  # missing
        n += 1
        add(n, site_id, {"requiredFrom": "cod"}, [])  # missing / upcoming
        n += 1
        add(n, site_id, {}, [{"docType": "receipt"}])  # permit without certificate
        n += 1
        add(n, site_id, {"complianceType": "return", "validityMonths": 12},
            [{"docType": "acknowledgement", "expiryDate": None, "issueDate": ago(350)}])
        n += 1
        add(n, site_id, {"hasExpiry": False}, [{"expiryDate": None}])
        n += 1
        add(n, site_id, {}, [{"reviewStatus": "rejected", "reviewedAt": ago(3)},
                             {"reviewStatus": "pending", "uploadedAt": ago(1),
                              "withdrawn": {"reason": "r", "by": "u", "on": ago(1)}}])
    state = {"teamRoles": [{"key": "site_manager", "label": "Site manager"},
                           {"key": "esg", "label": "Site's ESG owner"}],
             "items": items, "sites": sites, "siteCompliances": scs, "documents": docs}
    settings = {"missingGraceDays": 30, "rejectedGraceDays": 7, "reviewSlaDays": 3,
                "monthlyDueDay": 10, "monthlyReminderDays": 5,
                "levels": [{"daysOverdue": 1, "escalateTo": "owner"},
                           {"daysOverdue": 3, "escalateTo": "site_manager"},
                           {"daysOverdue": 7, "escalateTo": "esg"},
                           {"daysOverdue": 10, "escalateTo": "admin"}]}
    return state, settings


@pytest.mark.skipif(
    shutil.which("node") is None or not ESBUILD.exists(), reason="needs node + repo esbuild"
)
def test_server_matches_tasks_screen(tmp_path: Path):
    state, settings = _sample()
    (tmp_path / "data.json").write_text(json.dumps({"state": state, "settings": settings}))
    (tmp_path / "entry.ts").write_text(ENTRY)
    bundle = tmp_path / "bundle.cjs"
    env_define = {
        "import.meta.env.VITE_API_URL": '"http://x/api/v1"',
        "import.meta.env.VITE_ESG_DATA_SOURCE": '"api"',
        "import.meta.env.VITE_SITE_OPS_API_URL": '"http://x"',
        "import.meta.env.DEV": "false",
    }
    cmd = [str(ESBUILD), str(tmp_path / "entry.ts"), "--bundle", "--platform=node",
           "--format=cjs", "--log-level=error", f"--outfile={bundle}",
           f"--alias:@lib={LIB}", f"--alias:@={REPO / 'src'}"]
    cmd += [f"--define:{k}={v}" for k, v in env_define.items()]
    subprocess.run(cmd, check=True, cwd=REPO)
    raw = subprocess.run(["node", str(bundle), str(tmp_path / "data.json")],
                         check=True, capture_output=True, text=True, cwd=REPO).stdout
    client = {r["id"]: r for r in json.loads(raw)}

    server = {}
    for t in esc.compliance_tasks(state, settings, esc.today_ist()):
        server[t["siteComplianceId"]] = {
            "id": t["siteComplianceId"],
            "status": t["kind"],
            # expiring: the server adds the expiry as due date for reminders
            "dueDate": None if t["kind"] == "expiring" else t["dueDate"],
            "daysOverdue": t["daysOverdue"],
            "level": t["level"],
            "escalatedTo": t.get("escalatedTo"),
        }
    assert len(client) > 80
    assert set(server) == set(client)
    diffs = {k: (client[k], server[k]) for k in client if client[k] != server[k]}
    assert diffs == {}
