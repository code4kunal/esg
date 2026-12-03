"""Create the ESG roles in SiteOps (platform-service), with their permissions.

The same roles exist in ESG (migration 0024). Run it once with a SiteOps admin
login; roles that already exist (same name) are skipped.

    # 1. sign in to SiteOps in the browser, copy your access token
    #    (DevTools → Application → Local / Session storage, or a request's
    #    "Authorization: Bearer …" header)
    # 2. PowerShell:
    $env:SITEOPS_TOKEN = "<your token>"
    python scripts/siteops_create_esg_roles.py            # shows what it would do
    python scripts/siteops_create_esg_roles.py --apply    # creates the roles

SITEOPS_URL defaults to production (https://platform-service.transvolt.in).
Only the standard library is used.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

BASE = os.environ.get("SITEOPS_URL", "https://platform-service.transvolt.in").rstrip("/")
if not BASE.endswith("/api/v1"):
    BASE += "/api/v1"

ALL = {
    "esg_sites": ("read", "write", "update"),
    "esg_setup": ("read", "write", "update"),
    "esg_lifecycle": ("write", "update"),
    "esg_monitoring": ("write", "delete"),
    "esg_data": ("write", "update"),
    "esg_data_approval": ("write",),
    "esg_documents": ("write", "update", "delete"),
}


def every() -> list[str]:
    return [f"{r}:{a}" for r, acts in ALL.items() for a in acts]


# name, description, SiteOps permissions
ROLES: list[tuple[str, str, list[str]]] = [
    ("ESG Admin", "Full ESG access on all sites.", every()),
    ("ESG Lead", "Runs the ESG programme on all sites.", every()),
    (
        "ESG Champion",
        "Drives ESG at their sites: lifecycle, monitoring, monthly data, documents.",
        ["esg_sites:read", "esg_lifecycle:write", "esg_lifecycle:update",
         "esg_monitoring:write", "esg_monitoring:delete", "esg_data:write",
         "esg_documents:write"],
    ),
    (
        "ESG Project Manager",
        "Their project's sites: lifecycle, monitoring, monthly data, documents.",
        ["esg_sites:read", "esg_sites:update", "esg_lifecycle:write",
         "esg_lifecycle:update", "esg_monitoring:write", "esg_monitoring:delete",
         "esg_data:write", "esg_documents:write", "esg_documents:delete"],
    ),
    (
        "ESG Safety Head",
        "OH&S oversight: monitoring, lifecycle, reviews data, verifies documents.",
        ["esg_sites:read", "esg_monitoring:write", "esg_monitoring:delete",
         "esg_lifecycle:write", "esg_lifecycle:update", "esg_data:update",
         "esg_documents:write", "esg_documents:update"],
    ),
    (
        "ESG OHS Officer",
        "Their sites: inspections, safety data and documents.",
        ["esg_sites:read", "esg_monitoring:write", "esg_data:write", "esg_documents:write"],
    ),
    (
        "ESG OHS Trainer",
        "Their sites: training records and documents.",
        ["esg_sites:read", "esg_monitoring:write", "esg_documents:write"],
    ),
    (
        "ESG HR Compliance",
        "Reviews HR / labour data and verifies documents.",
        ["esg_sites:read", "esg_data:update", "esg_documents:write", "esg_documents:update"],
    ),
    (
        "ESG Site HR Officer",
        "Their sites: monthly HR data and documents.",
        ["esg_sites:read", "esg_data:write", "esg_documents:write"],
    ),
    (
        "ESG Legal Head",
        "Compliance library; verifies and withdraws documents.",
        ["esg_sites:read", "esg_setup:read", "esg_setup:write", "esg_setup:update",
         "esg_documents:write", "esg_documents:update", "esg_documents:delete"],
    ),
    (
        "ESG Finance Manager",
        "Enters, reviews and approves monthly data.",
        ["esg_sites:read", "esg_data:write", "esg_data:update",
         "esg_data_approval:write", "esg_documents:write"],
    ),
    (
        "ESG Finance Officer",
        "Monthly finance data and documents.",
        ["esg_sites:read", "esg_data:write", "esg_documents:write"],
    ),
    (
        "ESG MIS Head",
        "Reviews monthly data; reports.",
        ["esg_sites:read", "esg_setup:read", "esg_data:update"],
    ),
    (
        "ESG Engg & Maintenance",
        "Their sites: monthly data, monitoring and documents.",
        ["esg_sites:read", "esg_data:write", "esg_monitoring:write", "esg_documents:write"],
    ),
    ("ESG IT Support", "Read-only ESG access for support.", ["esg_sites:read", "esg_setup:read"]),
]


def call(method: str, path: str, token: str, body: object | None = None):
    req = urllib.request.Request(
        f"{BASE}/{path.lstrip('/')}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as e:
        sys.exit(f"SiteOps {method} {path} -> {e.code}: {e.read()[:300]!r}")


def rows(payload) -> list[dict]:
    """SiteOps lists come as a list, {data: [...]} or {data: {items: [...]}}."""
    data = payload.get("data", payload) if isinstance(payload, dict) else payload
    if isinstance(data, dict):
        data = data.get("items") or data.get("results") or data.get("permissions") or []
    return data if isinstance(data, list) else []


def main() -> None:
    apply = "--apply" in sys.argv
    token = os.environ.get("SITEOPS_TOKEN", "").strip()
    if not token:
        sys.exit("Set SITEOPS_TOKEN to a SiteOps admin access token first.")

    perms = rows(call("GET", "access-control/permissions?page=1&page_size=1000", token))
    by_name = {}
    for p in perms:
        name = p.get("name") or f"{p.get('resource')}:{p.get('action')}"
        by_name[name] = p.get("id")
    existing = {
        (r.get("name") or r.get("label") or "").strip().lower()
        for r in rows(call("GET", "access-control/roles/dropdown", token))
    }

    for name, description, wanted in ROLES:
        missing = [w for w in wanted if w not in by_name]
        if missing:
            sys.exit(f"{name}: SiteOps has no permission {missing} — restart the ESG backend first.")
        if name.lower() in existing:
            print(f"skip    {name} (already exists)")
            continue
        if not apply:
            print(f"create  {name}: {', '.join(wanted)}")
            continue
        call(
            "POST",
            "access-control/role-with-permissions",
            token,
            {"name": name, "description": description,
             "permission_ids": [by_name[w] for w in wanted]},
        )
        print(f"created {name}")
    if not apply:
        print("\nDry run. Add --apply to create the roles.")


if __name__ == "__main__":
    main()
