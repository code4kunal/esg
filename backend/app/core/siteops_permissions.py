"""ESG permissions as SiteOps sees them, and how they map to ESG's own keys.

Users, roles and site assignments are maintained in SiteOps (like
ea-logistics-ops and cleaning-service). ESG registers the permissions below
with SiteOps on startup (services/permission_sync.py); the SiteOps admin then
builds roles from them and assigns them to people and sites. At sign-in ESG
reads the person's SiteOps permissions, roles, site_ids and project_ids and
turns them into the ESG permission keys the routers check (core/security.py).

SiteOps conventions followed here:
- permission names are ``<resource>:<action>``, actions read/write/update/delete;
- the SiteOps ``admin`` role passes every check;
- a person with no site and no project assigned covers every site.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class EsgResource:
    resource: str
    description: str
    # SiteOps action → the ESG permission keys it grants
    actions: dict[str, tuple[str, ...]]


RESOURCES: tuple[EsgResource, ...] = (
    EsgResource(
        "esg_sites",
        "ESG sites",
        {
            "read": ("site.view", "master.view"),
            "write": ("site.add",),
            "update": ("site.edit",),
            "delete": ("site.delete",),
        },
    ),
    EsgResource(
        "esg_setup",
        "ESG setup (compliance library, site types, alerts, inspection checklist)",
        {
            "read": ("master.view",),
            "write": ("master.compliance.edit", "master.sitetype.edit"),
            "update": (
                "master.compliance.edit",
                "master.sitetype.edit",
                "master.alerts.edit",
            ),
        },
    ),
    EsgResource(
        "esg_lifecycle",
        "ESG lifecycle (ESDD / ESIA, risk category, ESAP / ESMP)",
        {"write": ("lifecycle.edit",), "update": ("lifecycle.edit",)},
    ),
    EsgResource(
        "esg_monitoring",
        "ESG monitoring (inspections, events, training, biannual reviews, data book)",
        {"write": ("monitoring.record",), "delete": ("monitoring.record",)},
    ),
    EsgResource(
        "esg_data",
        "ESG monthly data (enter; review / return)",
        {"write": ("data.enter",), "update": ("data.review",)},
    ),
    EsgResource(
        "esg_data_approval",
        "ESG monthly data final approval",
        {"write": ("data.approve",)},
    ),
    EsgResource(
        "esg_documents",
        "ESG compliance documents (upload; verify / reject; withdraw)",
        {
            "write": ("document.upload",),
            "update": ("document.review",),
            "delete": ("document.withdraw",),
        },
    ),
)

_MAP: dict[str, tuple[str, ...]] = {
    f"{r.resource}:{action}": keys
    for r in RESOURCES
    for action, keys in r.actions.items()
}


def sync_payload() -> list[dict[str, str]]:
    """The list POSTed to SiteOps /access-control/permissions/sync."""
    return [
        {
            "name": f"{r.resource}:{action}",
            "description": f"{r.description} — {action}",
            "resource": r.resource,
            "action": action,
        }
        for r in RESOURCES
        for action in r.actions
    ]


def flatten(permissions: object) -> list[str]:
    """SiteOps permissions as ``resource:action`` names. Accepts a list of
    names or ``permissions_by_resource`` ({resource: [actions]})."""
    if isinstance(permissions, dict):
        return [
            f"{res}:{act}"
            for res, acts in permissions.items()
            if isinstance(acts, list)
            for act in acts
        ]
    if isinstance(permissions, list):
        return [p for p in permissions if isinstance(p, str)]
    return []


def esg_keys(siteops_permissions: list[str], siteops_roles: list[str]) -> set[str]:
    """ESG permission keys from SiteOps permissions. SiteOps admin → all keys
    (resolved by the caller from access_permissions); returns {"*"}."""
    if "admin" in siteops_roles:
        return {"*"}
    keys: set[str] = set()
    for name in siteops_permissions:
        keys.update(_MAP.get(name, ()))
    return keys


def has_esg_access(siteops_permissions: list[str], siteops_roles: list[str]) -> bool:
    return bool(esg_keys(siteops_permissions, siteops_roles))


# Legacy user_roles.role / audit snapshot for people whose ESG access comes
# from SiteOps only (audit_trail.actor_role is the esg_role enum).
def legacy_role(keys: set[str]) -> str:
    if "*" in keys:
        return "admin"
    for key, role in (
        ("master.compliance.edit", "esg_team"),
        ("data.approve", "approver"),
        ("lifecycle.edit", "project_manager"),
        ("monitoring.record", "site_manager"),
        ("data.review", "reviewer"),
        ("document.review", "reviewer"),
    ):
        if key in keys:
            return role
    return "operations"
