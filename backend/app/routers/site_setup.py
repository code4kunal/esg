"""ESG Setup (site types, compliance library) and site onboarding.

Plan "ESG Module — Masters, Onboarding & User Flow Plan" (2026-11-18):
- Phase 1 Setup: site types, compliance categories → sub-categories → items,
  and the item ↔ site-type mapping (a rule, not a copy per site).
- Phase 2 Onboarding: add a SiteOps site to ESG once, as Greenfield/Brownfield;
  its checklist is generated from the mapping; owners come from the site team.

Every endpoint checks a permission key (require_permission), never a role name.
Checklist status is NOT computed here: the client derives it from the document
rows (see deriveView in src/lib/esg-sites.ts), so it is never stored stale.

JSON is camelCase to match src/lib/esg-sites.ts. Ids are uuids (opaque strings
to the client).
"""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.routers.alert_settings import block_self_approval
from app.schemas.site_setup import (
    CategoryIn,
    CategoryPatch,
    CompanyManualItemIn,
    CompanyProfilePatch,
    CompanyTypeIn,
    CompanyTypePatch,
    CustomItemIn,
    ItemActivePatch,
    ItemIn,
    ManualItemIn,
    NotApplicableIn,
    OnboardSiteIn,
    OwnerPatch,
    ReasonIn,
    SiteStagePatch,
    SiteTeamPatch,
    SiteTypeIn,
    SiteTypePatch,
    SubcategoryIn,
    SubcategoryPatch,
    TeamRoleIn,
    TeamRolePatch,
    UploadIn,
)
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, require_uploaded

router = APIRouter(tags=["site-setup"])

Db = Annotated[AsyncSession, Depends(get_db)]


# One alias per permission key (module-level so FastAPI can resolve them).
Can_document_review = Annotated[
    Principal, Depends(require_permission("document.review"))
]
Can_document_upload = Annotated[
    Principal, Depends(require_permission("document.upload"))
]
Can_document_withdraw = Annotated[
    Principal, Depends(require_permission("document.withdraw"))
]
Can_master_compliance_edit = Annotated[
    Principal, Depends(require_permission("master.compliance.edit"))
]
Can_master_sitetype_edit = Annotated[
    Principal, Depends(require_permission("master.sitetype.edit"))
]
Can_site_add = Annotated[Principal, Depends(require_permission("site.add"))]
Can_site_edit = Annotated[Principal, Depends(require_permission("site.edit"))]
Can_site_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_site_delete = Annotated[Principal, Depends(require_permission("site.delete"))]


# ------------------------------- helpers ----------------------------------


async def _rows(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().all()


async def _row(session: AsyncSession, sql: str, params: dict | None = None):
    return (await session.execute(text(sql), params or {})).mappings().first()


def _not_found(what: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found")


def _iso(v: Any) -> str | None:
    return v.isoformat() if v is not None else None


async def _team_roles(session) -> list:
    return await _rows(session, "SELECT * FROM esg_team_roles ORDER BY sort, label")


def _team_role_json(r) -> dict:
    return {
        "key": r["key"],
        "label": r["label"],
        "required": r["required"],
        "sort": r["sort"],
        "active": r["active"],
        "system": r["system"],
    }


def _company_type_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "key": r["key"],
        "label": r["label"],
        "description": r["description"],
        "sort": r["sort"],
        "active": r["active"],
    }


def _company_audit_id(entity_ref: str) -> uuid.UUID:
    # audit_trail.record_id is a uuid; companies are SiteOps refs (text)
    return uuid.uuid5(uuid.NAMESPACE_URL, f"esg-company:{entity_ref}")


async def _company_owner(session, entity_ref: str, owner_role: str):
    """Owner of a new company row: the item's role holder in the earliest-added
    active site under that company, else that site's ESG owner (the same rule
    as _PUSH_COMPANY_ITEMS). None = the company has no active ESG site."""
    return await _row(
        session,
        "SELECT COALESCE(t.person_ref, e.person_ref) AS ref, "
        "       COALESCE(t.person_name, e.person_name) AS name "
        "FROM esg_sites s "
        "LEFT JOIN esg_site_team t ON t.site_id = s.id AND t.team_role = :role "
        "JOIN esg_site_team e ON e.site_id = s.id AND e.team_role = 'esg' "
        "WHERE s.active AND (s.entity_ref = :h OR s.organisation_ref = :h) "
        "ORDER BY s.created_at LIMIT 1",
        {"h": entity_ref, "role": owner_role},
    )


def _require_all_sites(principal: Principal, permission: str = "site.edit") -> None:
    """Company rows are shared by every site of the company: only someone whose
    access covers all sites may change them."""
    if principal.sites_for(permission) is not None:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "company documents need ESG access to all sites",
        )


def _team_role_audit_id(key: str) -> uuid.UUID:
    # audit_trail.record_id is a uuid; team roles are keyed by text
    return uuid.uuid5(uuid.NAMESPACE_URL, f"esg-team-role:{key}")


async def _check_owner_role(session, key: str) -> None:
    if not await _row(
        session, "SELECT 1 FROM esg_team_roles WHERE key = :k AND active", {"k": key}
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"unknown or switched-off team role '{key}'",
        )


async def _audit(session, principal, record_type, record_id, action, **kw):
    await write_audit_trail(
        session,
        principal=principal,
        record_type=record_type,
        record_id=record_id,
        action=action,
        **kw,
    )


def _actor(principal: Principal) -> tuple[str, str]:
    """Who did it, in the same (ref, name) form owners use."""
    return principal.username, principal.display_name


async def _apply_patch(session, table: str, row_id: uuid.UUID, fields: dict) -> None:
    if not fields:
        return
    set_clause = ", ".join(f"{k} = :{k}" for k in fields)
    await session.execute(
        text(f"UPDATE {table} SET {set_clause}, updated_at = now() WHERE id = :id"),
        {**fields, "id": row_id},
    )


# Checklist generation. Owners: the site's team member for the item's owner
# role, else the site's ESG owner (always present — required at onboarding).

_PUSH_SITE_ITEM = """
INSERT INTO site_compliances (item_id, site_id, entity_ref, applicability, owner_ref, owner_name)
SELECT i.id, s.id, s.entity_ref, 'applicable',
       COALESCE(t.person_ref, e.person_ref), COALESCE(t.person_name, e.person_name)
FROM compliance_items i
JOIN compliance_item_site_types m ON m.item_id = i.id
JOIN esg_sites s ON (s.site_type_id = m.site_type_id
                     OR m.site_type_id = ANY(s.also_site_type_ids)) AND s.active
LEFT JOIN esg_site_team t ON t.site_id = s.id AND t.team_role = i.owner_role
JOIN esg_site_team e ON e.site_id = s.id AND e.team_role = 'esg'
WHERE i.id = :item_id AND i.active AND i.scope = 'site'
  AND i.custom_site_id IS NULL AND i.custom_entity_ref IS NULL
ON CONFLICT (site_id, item_id) WHERE site_id IS NOT NULL DO NOTHING
RETURNING id
"""

# A company holder's type (0026): its profile row, else the default —
# 'group' for a SiteOps organisation ('org:…'), 'operating' for a company.
_HOLDER_TYPE = """COALESCE(
  (SELECT p.company_type_id FROM esg_company_profiles p WHERE p.entity_ref = {ref}),
  (SELECT ct.id FROM esg_company_types ct
   WHERE ct.key = CASE WHEN left({ref}, 4) = 'org:' THEN 'group' ELSE 'operating' END))"""

# Does company item {item} apply to holder {ref}? No company-type mapping = all.
_COMPANY_ITEM_APPLIES = (
    "(NOT EXISTS (SELECT 1 FROM compliance_item_company_types m WHERE m.item_id = {item})"
    " OR EXISTS (SELECT 1 FROM compliance_item_company_types m"
    " WHERE m.item_id = {item} AND m.company_type_id = " + _HOLDER_TYPE + "))"
)

# Company items are held once per legal company: every SiteOps company that has
# an active ESG site, AND the SiteOps organisation above them (the parent
# company, e.g. Transvolt Mobility — the "Group" holder; it has no sites of its
# own). The owner comes from the earliest-added site team under that holder.
# Only items whose company types include the holder's type (or have none).
_PUSH_COMPANY_ITEMS = (
    """
INSERT INTO site_compliances (item_id, site_id, entity_ref, applicability, owner_ref, owner_name)
SELECT i.id, NULL, x.holder_ref, 'applicable', x.owner_ref, x.owner_name
FROM compliance_items i
CROSS JOIN LATERAL (
  SELECT DISTINCT ON (h.holder_ref) h.holder_ref, h.owner_ref, h.owner_name
  FROM (
    SELECT holder.ref AS holder_ref, s.created_at,
           COALESCE(t.person_ref, e.person_ref) AS owner_ref,
           COALESCE(t.person_name, e.person_name) AS owner_name
    FROM esg_sites s
    CROSS JOIN LATERAL (VALUES (s.entity_ref), (s.organisation_ref)) AS holder(ref)
    LEFT JOIN esg_site_team t ON t.site_id = s.id AND t.team_role = i.owner_role
    JOIN esg_site_team e ON e.site_id = s.id AND e.team_role = 'esg'
    WHERE s.active AND holder.ref IS NOT NULL
  ) h
  WHERE CAST(:entity_ref AS text) IS NULL OR h.holder_ref = :entity_ref
  ORDER BY h.holder_ref, h.created_at
) x
WHERE i.active AND i.scope = 'company'
  AND i.custom_site_id IS NULL AND i.custom_entity_ref IS NULL
  AND (CAST(:item_id AS uuid) IS NULL OR i.id = :item_id)
  AND """
    + _COMPANY_ITEM_APPLIES.format(item="i.id", ref="x.holder_ref")
    + """
ON CONFLICT (entity_ref, item_id) WHERE site_id IS NULL DO NOTHING
RETURNING id
"""
)


async def _push_item(session, item_id: uuid.UUID, scope: str) -> int:
    """Add the item to every existing holder that now qualifies (auto-push)."""
    if scope == "site":
        rows = await _rows(session, _PUSH_SITE_ITEM, {"item_id": item_id})
    else:
        rows = await _rows(
            session, _PUSH_COMPANY_ITEMS, {"item_id": item_id, "entity_ref": None}
        )
    return len(rows)


# --------------------------------- state ----------------------------------


@router.get("/site-setup/state")
async def get_state(session: Db, principal: Can_site_view):
    """Everything the Sites and Setup screens need, in one read."""
    return await build_state(session, principal.site_filter())


async def build_state(session: AsyncSession, allowed: list[uuid.UUID] | None) -> dict:
    """The /site-setup/state payload for the sites in `allowed` (None = every
    site). Also read by the escalation job (services/escalation.py), so the
    emails and the Tasks screen work from the very same rows."""
    site_types = await _rows(
        session,
        "SELECT id, key, label, description, assessment_path, active "
        "FROM site_types ORDER BY label",
    )
    categories = await _rows(
        session,
        "SELECT id, name, sort_order, active, branch FROM compliance_categories "
        "ORDER BY sort_order, name",
    )
    subcategories = await _rows(
        session,
        "SELECT id, category_id, name, sort_order, active FROM compliance_subcategories "
        "ORDER BY sort_order, name",
    )
    items = await _rows(
        session,
        "SELECT i.*, COALESCE(array_agg(m.site_type_id) FILTER (WHERE m.site_type_id IS NOT NULL), "
        "'{}') AS site_type_ids, "
        "COALESCE((SELECT array_agg(c.company_type_id) FROM compliance_item_company_types c "
        "  WHERE c.item_id = i.id), '{}') AS company_type_ids "
        "FROM compliance_items i LEFT JOIN compliance_item_site_types m ON m.item_id = i.id "
        "GROUP BY i.id ORDER BY i.name",
    )
    company_types = await _rows(
        session, "SELECT * FROM esg_company_types ORDER BY sort, label"
    )
    # Custom items of sites (or companies) this person cannot see stay hidden.
    allowed_set = None if allowed is None else {str(x) for x in allowed}
    items = [
        r
        for r in items
        if allowed_set is None
        or (r["custom_site_id"] is None and r["custom_entity_ref"] is None)
        or (r["custom_site_id"] is not None and str(r["custom_site_id"]) in allowed_set)
    ]
    profiles = (
        await _rows(
            session, "SELECT entity_ref, company_type_id FROM esg_company_profiles"
        )
        if allowed is None
        else []
    )
    in_scope = (
        "(CAST(:allowed AS uuid[]) IS NULL OR {col} = ANY(CAST(:allowed AS uuid[])))"
    )
    scope = {"allowed": allowed}
    sites = await _rows(
        session,
        f"SELECT * FROM esg_sites WHERE {in_scope.format(col='id')} ORDER BY name",
        scope,
    )
    team = await _rows(
        session,
        f"SELECT * FROM esg_site_team WHERE {in_scope.format(col='site_id')}",
        scope,
    )
    scs = await _rows(
        session,
        f"SELECT * FROM site_compliances WHERE {in_scope.format(col='site_id')} "
        "ORDER BY created_at",
        scope,
    )
    docs = await _rows(
        session,
        "SELECT d.* FROM compliance_documents d "
        "JOIN site_compliances sc ON sc.id = d.site_compliance_id "
        f"WHERE {in_scope.format(col='sc.site_id')} "
        "ORDER BY d.site_compliance_id, d.version",
        scope,
    )

    team_by_site: dict[Any, dict] = {}
    for t in team:
        team_by_site.setdefault(t["site_id"], {})[t["team_role"]] = t

    team_roles = await _team_roles(session)
    return {
        "teamRoles": [_team_role_json(r) for r in team_roles],
        "companyTypes": [_company_type_json(r) for r in company_types],
        "companyProfiles": {
            p["entity_ref"]: str(p["company_type_id"]) for p in profiles
        },
        "siteTypes": [
            {
                "id": str(r["id"]),
                "key": r["key"],
                "label": r["label"],
                "description": r["description"],
                "assessmentPath": r["assessment_path"],
                "active": r["active"],
            }
            for r in site_types
        ],
        "categories": [
            {
                "id": str(r["id"]),
                "name": r["name"],
                "order": r["sort_order"],
                "branch": r["branch"],
                "active": r["active"],
            }
            for r in categories
        ],
        "subcategories": [
            {
                "id": str(r["id"]),
                "categoryId": str(r["category_id"]),
                "name": r["name"],
                "order": r["sort_order"],
                "active": r["active"],
            }
            for r in subcategories
        ],
        "items": [
            {
                "id": str(r["id"]),
                "subcategoryId": str(r["subcategory_id"]),
                "name": r["name"],
                "authority": r["authority"],
                "scope": r["scope"],
                "siteTypeIds": [str(x) for x in r["site_type_ids"]],
                "requiredFrom": r["required_from"],
                "hasExpiry": r["has_expiry"],
                "validityMonths": r["validity_months"],
                "leadDays": r["lead_days"],
                "ownerRole": r["owner_role"],
                "docRequired": r["doc_required"],
                "mandatory": r["mandatory"],
                "active": r["active"],
                "branch": r["branch"],
                "complianceType": r["compliance_type"],
                "companyTypeIds": [str(x) for x in r["company_type_ids"]],
                "reference": r["is_reference"],
                "customSiteId": str(r["custom_site_id"])
                if r["custom_site_id"]
                else None,
                "customEntityId": r["custom_entity_ref"],
            }
            for r in items
        ],
        "sites": [
            {
                "id": str(s["id"]),
                "siteopsId": s["siteops_site_id"],
                "siteopsCode": s["siteops_code"],
                "name": s["name"],
                "location": s["location"],
                "projectName": s["project_name"],
                "entityId": s["entity_ref"],
                "companyName": s["company_name"],
                "organisationRef": s["organisation_ref"],
                "organisationName": s["organisation_name"],
                "siteTypeId": str(s["site_type_id"]),
                "alsoSiteTypeIds": [str(x) for x in (s["also_site_type_ids"] or [])],
                "stage": s["stage"],
                "codDate": _iso(s["cod_date"]),
                "team": {
                    role: m["person_ref"]
                    for role, m in team_by_site.get(s["id"], {}).items()
                },
                "teamNames": {
                    role: m["person_name"]
                    for role, m in team_by_site.get(s["id"], {}).items()
                },
                "onboardedOn": s["created_at"].date().isoformat(),
                "active": s["active"],
            }
            for s in sites
        ],
        "siteCompliances": [
            {
                "id": str(r["id"]),
                "itemId": str(r["item_id"]),
                "siteId": str(r["site_id"]) if r["site_id"] else None,
                "entityId": r["entity_ref"],
                "applicability": r["applicability"],
                "naReason": r["na_reason"],
                "ownerId": r["owner_ref"],
                "ownerName": r["owner_name"],
            }
            for r in scs
        ],
        "documents": [
            {
                "id": str(d["id"]),
                "siteComplianceId": str(d["site_compliance_id"]),
                "version": d["version"],
                "docType": d["doc_type"],
                "fileName": d["file_name"],
                "fileSize": d["file_size"],
                "hasFile": d["storage_key"] is not None,
                "refNo": d["ref_no"],
                "issueDate": _iso(d["issue_date"]),
                "expiryDate": _iso(d["expiry_date"]),
                "uploadedBy": d["uploaded_by_ref"],
                "uploadedByName": d["uploaded_by_name"],
                "uploadedAt": d["uploaded_at"].date().isoformat(),
                "reviewStatus": d["review_status"],
                "checkedBy": d["checked_by_ref"],
                "checkedByName": d["checked_by_name"],
                "checkedAt": d["checked_at"].date().isoformat()
                if d["checked_at"]
                else None,
                "reviewNote": d["review_note"],
                "reviewedBy": d["reviewed_by_ref"],
                "reviewedAt": d["reviewed_at"].date().isoformat()
                if d["reviewed_at"]
                else None,
                "withdrawn": {
                    "reason": d["withdrawn_reason"],
                    "by": d["withdrawn_by_ref"],
                    "on": d["withdrawn_at"].date().isoformat(),
                }
                if d["withdrawn_at"]
                else None,
            }
            for d in docs
        ],
    }


# ------------------------------- site types -------------------------------


@router.post("/masters/team-roles", status_code=status.HTTP_201_CREATED)
async def create_team_role(
    body: TeamRoleIn, session: Db, principal: Can_master_compliance_edit
):
    """Setup -> Team roles: a new role a site team can have (who owns items)."""
    label = " ".join(body.label.split())
    key = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:40]
    if not key or not key[0].isalpha():
        key = f"role_{key}"[:40]
    if await _row(
        session,
        "SELECT 1 FROM esg_team_roles WHERE key = :k OR lower(btrim(label)) = lower(:l)",
        {"k": key, "l": label},
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "a team role with this name exists"
        )
    sort = (
        await _row(
            session, "SELECT COALESCE(max(sort), 0) + 10 AS n FROM esg_team_roles"
        )
    )["n"]
    row = await _row(
        session,
        "INSERT INTO esg_team_roles (key, label, required, sort) "
        "VALUES (:k, :l, :r, :s) RETURNING *",
        {"k": key, "l": label, "r": body.required, "s": sort},
    )
    await _audit(session, principal, "team_roles", _team_role_audit_id(key), "create")
    await session.commit()
    return _team_role_json(row)


@router.patch("/masters/team-roles/{key}")
async def update_team_role(
    key: str, body: TeamRolePatch, session: Db, principal: Can_master_compliance_edit
):
    row = await _row(session, "SELECT * FROM esg_team_roles WHERE key = :k", {"k": key})
    if row is None:
        raise _not_found("team role")
    if row["system"] and (body.active is False or body.required is False):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "the ESG owner is always required: unassigned items fall back to them",
        )
    fields = body.model_dump(exclude_unset=True)
    if "label" in fields:
        fields["label"] = " ".join(fields["label"].split())
        if await _row(
            session,
            "SELECT 1 FROM esg_team_roles WHERE key <> :k AND lower(btrim(label)) = lower(:l)",
            {"k": key, "l": fields["label"]},
        ):
            raise HTTPException(
                status.HTTP_409_CONFLICT, "a team role with this name exists"
            )
    if fields:
        sets = ", ".join(f"{c} = :{c}" for c in fields)
        row = await _row(
            session,
            f"UPDATE esg_team_roles SET {sets}, updated_at = now() WHERE key = :k RETURNING *",
            {**fields, "k": key},
        )
        await _audit(
            session, principal, "team_roles", _team_role_audit_id(key), "update"
        )
        await session.commit()
    return _team_role_json(row)


@router.post("/masters/site-types", status_code=status.HTTP_201_CREATED)
async def create_site_type(
    body: SiteTypeIn, session: Db, principal: Can_master_sitetype_edit
):
    key = "-".join(body.label.lower().split())
    if await _row(session, "SELECT 1 FROM site_types WHERE key = :k", {"k": key}):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "a site type with this name exists"
        )
    row = await _row(
        session,
        "INSERT INTO site_types (key, label, description, assessment_path, active) "
        "VALUES (:key, :label, :description, :assessment_path, :active) RETURNING id",
        {"key": key, **body.model_dump()},
    )
    await _audit(session, principal, "site_types", row["id"], "create")
    await session.commit()
    return {"id": str(row["id"])}


@router.patch("/masters/site-types/{type_id}")
async def update_site_type(
    type_id: uuid.UUID,
    body: SiteTypePatch,
    session: Db,
    principal: Can_master_sitetype_edit,
):
    current = await _row(
        session, "SELECT active FROM site_types WHERE id = :id", {"id": type_id}
    )
    if not current:
        raise _not_found("site type")
    fields = body.model_dump(exclude_unset=True)
    if fields.get("active", False) is None:
        fields.pop("active")  # explicit null means "leave as is"
    disabling = fields.get("active") is False and current["active"]
    if disabling and not await _row(
        session,
        "SELECT 1 FROM site_types WHERE active AND id <> :id",
        {"id": type_id},
    ):
        # Onboarding needs at least one type to pick from.
        raise HTTPException(
            status.HTTP_409_CONFLICT, "cannot disable the last active site type"
        )
    await _apply_patch(session, "site_types", type_id, fields)
    # Existing sites keep their type; only new onboarding stops offering it.
    action = "update"
    if "active" in fields and fields["active"] != current["active"]:
        action = "enable" if fields["active"] else "disable"
    await _audit(session, principal, "site_types", type_id, action)
    await session.commit()
    return {"id": str(type_id)}


# ------------------------- categories / sub-categories --------------------


@router.post("/masters/compliance-categories", status_code=status.HTTP_201_CREATED)
async def create_category(
    body: CategoryIn, session: Db, principal: Can_master_compliance_edit
):
    row = await _row(
        session,
        "INSERT INTO compliance_categories (name, branch, sort_order, active) "
        "VALUES (:name, :branch, "
        "  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM compliance_categories), :active) "
        "RETURNING id",
        body.model_dump(),
    )
    await _audit(session, principal, "compliance_categories", row["id"], "create")
    await session.commit()
    return {"id": str(row["id"])}


@router.patch("/masters/compliance-categories/{category_id}")
async def update_category(
    category_id: uuid.UUID,
    body: CategoryPatch,
    session: Db,
    principal: Can_master_compliance_edit,
):
    if not await _row(
        session,
        "SELECT 1 FROM compliance_categories WHERE id = :id",
        {"id": category_id},
    ):
        raise _not_found("category")
    await _apply_patch(
        session,
        "compliance_categories",
        category_id,
        body.model_dump(exclude_unset=True),
    )
    await _audit(session, principal, "compliance_categories", category_id, "update")
    await session.commit()
    return {"id": str(category_id)}


@router.post("/masters/compliance-subcategories", status_code=status.HTTP_201_CREATED)
async def create_subcategory(
    body: SubcategoryIn, session: Db, principal: Can_master_compliance_edit
):
    if not await _row(
        session,
        "SELECT 1 FROM compliance_categories WHERE id = :id",
        {"id": body.category_id},
    ):
        raise _not_found("category")
    row = await _row(
        session,
        "INSERT INTO compliance_subcategories (category_id, name, sort_order, active) "
        "VALUES (:category_id, :name, (SELECT COALESCE(MAX(sort_order), 0) + 1 "
        "  FROM compliance_subcategories WHERE category_id = :category_id), :active) "
        "RETURNING id",
        body.model_dump(),
    )
    await _audit(session, principal, "compliance_subcategories", row["id"], "create")
    await session.commit()
    return {"id": str(row["id"])}


@router.patch("/masters/compliance-subcategories/{subcategory_id}")
async def update_subcategory(
    subcategory_id: uuid.UUID,
    body: SubcategoryPatch,
    session: Db,
    principal: Can_master_compliance_edit,
):
    if not await _row(
        session,
        "SELECT 1 FROM compliance_subcategories WHERE id = :id",
        {"id": subcategory_id},
    ):
        raise _not_found("sub-category")
    await _apply_patch(
        session,
        "compliance_subcategories",
        subcategory_id,
        body.model_dump(exclude_unset=True),
    )
    await _audit(
        session, principal, "compliance_subcategories", subcategory_id, "update"
    )
    await session.commit()
    return {"id": str(subcategory_id)}


# ---------------------------- compliance items ----------------------------

_ITEM_COLUMNS = (
    "branch",
    "compliance_type",
    "subcategory_id",
    "name",
    "authority",
    "scope",
    "required_from",
    "has_expiry",
    "validity_months",
    "lead_days",
    "owner_role",
    "doc_required",
    "mandatory",
    "active",
)


def _item_data(body: ItemIn) -> dict:
    return {
        **body.model_dump(include=set(_ITEM_COLUMNS)),
        "is_reference": body.reference,
    }


async def _save_company_types(
    session, item_id: uuid.UUID, company_type_ids: list[uuid.UUID]
):
    await session.execute(
        text("DELETE FROM compliance_item_company_types WHERE item_id = :id"),
        {"id": item_id},
    )
    for type_id in dict.fromkeys(company_type_ids):
        await session.execute(
            text(
                "INSERT INTO compliance_item_company_types (item_id, company_type_id) "
                "VALUES (:item_id, :type_id)"
            ),
            {"item_id": item_id, "type_id": type_id},
        )


async def _save_mapping(session, item_id: uuid.UUID, site_type_ids: list[uuid.UUID]):
    await session.execute(
        text("DELETE FROM compliance_item_site_types WHERE item_id = :id"),
        {"id": item_id},
    )
    for type_id in dict.fromkeys(site_type_ids):  # de-duplicate, keep order
        await session.execute(
            text(
                "INSERT INTO compliance_item_site_types (item_id, site_type_id) "
                "VALUES (:item_id, :type_id)"
            ),
            {"item_id": item_id, "type_id": type_id},
        )


async def _check_item_refs(session, body: ItemIn) -> None:
    await _check_owner_role(session, body.owner_role)
    if not await _row(
        session,
        "SELECT 1 FROM compliance_subcategories WHERE id = :id",
        {"id": body.subcategory_id},
    ):
        raise _not_found("sub-category")
    if body.site_type_ids:
        found = await _rows(
            session,
            "SELECT id FROM site_types WHERE id = ANY(:ids)",
            {"ids": list(body.site_type_ids)},
        )
        if len(found) != len(set(body.site_type_ids)):
            raise _not_found("site type")
    if body.company_type_ids:
        found = await _rows(
            session,
            "SELECT id FROM esg_company_types WHERE id = ANY(:ids)",
            {"ids": list(body.company_type_ids)},
        )
        if len(found) != len(set(body.company_type_ids)):
            raise _not_found("company type")


@router.post("/masters/compliance-items", status_code=status.HTTP_201_CREATED)
async def create_item(body: ItemIn, session: Db, principal: Can_master_compliance_edit):
    """Creates the item and pushes it to every existing site/company it applies to.
    Response `pushed` = how many checklist rows were added."""
    await _check_item_refs(session, body)
    data = _item_data(body)
    row = await _row(
        session,
        f"INSERT INTO compliance_items ({', '.join(data)}) "
        f"VALUES ({', '.join(':' + c for c in data)}) RETURNING id",
        data,
    )
    item_id = row["id"]
    await _save_mapping(session, item_id, body.site_type_ids)
    await _save_company_types(session, item_id, body.company_type_ids)
    pushed = (
        await _push_item(session, item_id, body.scope) if body.push_to_existing else 0
    )
    await _audit(session, principal, "compliance_items", item_id, "create")
    await session.commit()
    return {"id": str(item_id), "pushed": pushed}


@router.put("/masters/compliance-items/{item_id}")
async def update_item(
    item_id: uuid.UUID,
    body: ItemIn,
    session: Db,
    principal: Can_master_compliance_edit,
):
    """Full update. Rows already on sites stay when an item is unmapped or
    deactivated (documents are evidence); newly qualifying holders get the item
    unless pushToExisting is false."""
    if not await _row(
        session, "SELECT 1 FROM compliance_items WHERE id = :id", {"id": item_id}
    ):
        raise _not_found("compliance item")
    await _check_item_refs(session, body)
    await _apply_patch(session, "compliance_items", item_id, _item_data(body))
    await _save_mapping(session, item_id, body.site_type_ids)
    await _save_company_types(session, item_id, body.company_type_ids)
    pushed = (
        await _push_item(session, item_id, body.scope) if body.push_to_existing else 0
    )
    await _audit(session, principal, "compliance_items", item_id, "update")
    await session.commit()
    return {"id": str(item_id), "pushed": pushed}


@router.patch("/masters/compliance-items/{item_id}/active")
async def set_item_active(
    item_id: uuid.UUID,
    body: ItemActivePatch,
    session: Db,
    principal: Can_master_compliance_edit,
):
    item = await _row(
        session, "SELECT scope FROM compliance_items WHERE id = :id", {"id": item_id}
    )
    if item is None:
        raise _not_found("compliance item")
    await _apply_patch(session, "compliance_items", item_id, {"active": body.active})
    pushed = (
        await _push_item(session, item_id, item["scope"])
        if body.active and body.push_to_existing
        else 0
    )
    await _audit(
        session,
        principal,
        "compliance_items",
        item_id,
        "activate" if body.active else "deactivate",
    )
    await session.commit()
    return {"id": str(item_id), "pushed": pushed}


# ---------------------------------- sites ---------------------------------


@router.post("/sites", status_code=status.HTTP_201_CREATED)
async def onboard_site(body: OnboardSiteIn, session: Db, principal: Can_site_add):
    """Add a SiteOps site to ESG and generate its checklist from the mapping."""
    if principal.sites_for("site.add") is not None:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "adding a site needs ESG access to all sites",
        )
    if await _row(
        session,
        "SELECT 1 FROM esg_sites WHERE siteops_site_id = :sid",
        {"sid": body.siteops_id},
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "this SiteOps site is already added to ESG"
        )
    if not await _row(
        session,
        "SELECT 1 FROM site_types WHERE id = :id AND active",
        {"id": body.site_type_id},
    ):
        raise _not_found("site type")
    also_types = [
        t for t in dict.fromkeys(body.also_site_type_ids) if t != body.site_type_id
    ]
    if also_types:
        found = await _rows(
            session,
            "SELECT id FROM site_types WHERE id = ANY(:ids) AND active",
            {"ids": also_types},
        )
        if len(found) != len(also_types):
            raise _not_found("site type")
    site_types = [body.site_type_id, *also_types]
    roles = {r["key"]: r for r in await _team_roles(session)}
    for key in body.team:
        if key not in roles or not roles[key]["active"]:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"unknown or switched-off team role '{key}'",
            )
    missing = [
        r["label"]
        for r in roles.values()
        if r["active"] and r["required"] and r["key"] not in body.team
    ]
    if missing:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "the site team needs: " + ", ".join(missing),
        )

    site = await _row(
        session,
        "INSERT INTO esg_sites (siteops_site_id, siteops_code, name, location, project_ref, "
        " project_name, entity_ref, company_name, organisation_ref, organisation_name, "
        " site_type_id, also_site_type_ids, stage, cod_date, added_by_user_id) "
        "VALUES (:siteops_id, :siteops_code, :name, :location, :project_ref, :project_name, "
        " :entity_id, :company_name, :organisation_ref, :organisation_name, :site_type_id, "
        " :also_types, :stage, :cod_date, :added_by) RETURNING id",
        {
            **body.model_dump(
                include={
                    "siteops_id",
                    "siteops_code",
                    "name",
                    "location",
                    "project_ref",
                    "project_name",
                    "entity_id",
                    "company_name",
                    "organisation_ref",
                    "organisation_name",
                    "site_type_id",
                    "stage",
                    "cod_date",
                }
            ),
            "added_by": principal.user_id,
            "also_types": also_types,
        },
    )
    site_id = site["id"]
    for role, member in body.team.items():
        await session.execute(
            text(
                "INSERT INTO esg_site_team (site_id, team_role, person_ref, person_name) "
                "VALUES (:site_id, :role, :ref, :name)"
            ),
            {"site_id": site_id, "role": role, "ref": member.id, "name": member.name},
        )

    # Mapped items for the site's type(s) — once each, even if mapped to both.
    mapped = await _rows(
        session,
        "SELECT DISTINCT i.id FROM compliance_items i "
        "JOIN compliance_item_site_types m ON m.item_id = i.id "
        "AND m.site_type_id = ANY(:type_ids) "
        "WHERE i.active AND i.scope = 'site'",
        {"type_ids": site_types},
    )
    mapped_ids = {r["id"] for r in mapped}
    # Only the ticked items go on the checklist; the rest are skipped (they
    # stay suggested on the site page). A ticked item outside the type counts
    # as an extra.
    skipped_ids: set[uuid.UUID] = set()
    extra_in = list(body.extra_item_ids)
    if body.selected_item_ids is not None:
        chosen = set(body.selected_item_ids)
        skipped_ids = mapped_ids - chosen
        extra_in += [i for i in body.selected_item_ids if i not in mapped_ids]
        mapped_ids &= chosen
    extra_ids = [i for i in dict.fromkeys(extra_in) if i not in mapped_ids]
    if extra_ids:
        found = await _rows(
            session,
            "SELECT id FROM compliance_items WHERE id = ANY(:ids) AND active AND scope = 'site'",
            {"ids": extra_ids},
        )
        if len(found) != len(extra_ids):
            raise _not_found("extra compliance item")

    rows = [(i, "applicable") for i in mapped_ids] + [
        (i, "added_manually") for i in extra_ids
    ]
    for item_id, applicability in rows:
        na_reason = (
            body.na_reasons.get(item_id) if applicability == "applicable" else None
        )
        await session.execute(
            text(
                "INSERT INTO site_compliances "
                "(item_id, site_id, entity_ref, applicability, na_reason, owner_ref, owner_name) "
                "SELECT i.id, :site_id, :entity_ref, :applicability, :na_reason, "
                "       COALESCE(t.person_ref, e.person_ref), COALESCE(t.person_name, e.person_name) "
                "FROM compliance_items i "
                "LEFT JOIN esg_site_team t ON t.site_id = :site_id AND t.team_role = i.owner_role "
                "JOIN esg_site_team e ON e.site_id = :site_id AND e.team_role = 'esg' "
                "WHERE i.id = :item_id"
            ),
            {
                "item_id": item_id,
                "site_id": site_id,
                "entity_ref": body.entity_id,
                "applicability": "not_applicable" if na_reason else applicability,
                "na_reason": na_reason,
            },
        )

    # Company-level items for this site's company and its organisation (the
    # "Group" parent), if either is new to ESG.
    for holder in dict.fromkeys(filter(None, [body.entity_id, body.organisation_ref])):
        await session.execute(
            text(_PUSH_COMPANY_ITEMS), {"item_id": None, "entity_ref": holder}
        )

    await _audit(session, principal, "esg_sites", site_id, "create")
    if skipped_ids:
        names = await _rows(
            session,
            "SELECT name FROM compliance_items WHERE id = ANY(:ids) ORDER BY name",
            {"ids": list(skipped_ids)},
        )
        await _audit(
            session,
            principal,
            "esg_sites",
            site_id,
            "skip_items",
            reason=f"not added at onboarding ({len(names)}): "
            + "; ".join(r["name"] for r in names),
        )
    await session.commit()
    return {
        "id": str(site_id),
        "checklistRows": len(rows),
        "skipped": len(skipped_ids),
    }


@router.patch("/sites/{site_id}/stage")
async def set_site_stage(
    site_id: uuid.UUID, body: SiteStagePatch, session: Db, principal: Can_site_edit
):
    site = await _row(
        session, "SELECT stage, cod_date FROM esg_sites WHERE id = :id", {"id": site_id}
    )
    if site is None:
        raise _not_found("site")
    cod_date = body.cod_date or site["cod_date"]
    if body.stage == "construction" and cod_date is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "codDate is required while the site is under construction",
        )
    await _apply_patch(
        session, "esg_sites", site_id, {"stage": body.stage, "cod_date": cod_date}
    )
    await _audit(
        session,
        principal,
        "esg_sites",
        site_id,
        "stage_change",
        previous_status=site["stage"],
        new_status=body.stage,
    )
    await session.commit()
    return {"id": str(site_id)}


# Everything recorded under a site, children before parents (the foreign keys
# mostly have no ON DELETE CASCADE). Each statement takes :id = the site.
# tests/test_site_delete.py checks every foreign key to esg_sites is covered.
_SITE_SC = (
    "SELECT id FROM site_compliances WHERE site_id = :id OR item_id IN "
    "(SELECT id FROM compliance_items WHERE custom_site_id = :id)"
)
_SITE_FINDINGS = "SELECT id FROM esg_site_findings WHERE site_id = :id"
_SITE_IMPORTS = "SELECT id FROM esg_monitoring_imports WHERE site_id = :id"
_SITE_DELETES: tuple[tuple[str, str], ...] = (
    ("documents", f"DELETE FROM compliance_documents WHERE site_compliance_id IN ({_SITE_SC})"),
    ("checklist", f"DELETE FROM site_compliances WHERE id IN ({_SITE_SC})"),
    (
        "custom items",
        "DELETE FROM compliance_item_site_types WHERE item_id IN "
        "(SELECT id FROM compliance_items WHERE custom_site_id = :id)",
    ),
    (
        "custom items",
        "DELETE FROM compliance_item_company_types WHERE item_id IN "
        "(SELECT id FROM compliance_items WHERE custom_site_id = :id)",
    ),
    ("custom items", "DELETE FROM compliance_items WHERE custom_site_id = :id"),
    (
        "actions",
        f"DELETE FROM esg_site_actions WHERE site_id = :id OR finding_id IN ({_SITE_FINDINGS})",
    ),
    (
        "events",
        f"DELETE FROM esg_site_events WHERE site_id = :id "
        f"OR finding_id IN ({_SITE_FINDINGS}) OR import_id IN ({_SITE_IMPORTS})",
    ),
    (
        "inspections",
        f"DELETE FROM esg_site_inspections WHERE site_id = :id OR import_id IN ({_SITE_IMPORTS})",
    ),
    (
        "monitoring",
        f"DELETE FROM esg_site_monitoring WHERE site_id = :id OR import_id IN ({_SITE_IMPORTS})",
    ),
    (
        "monitoring",
        f"DELETE FROM esg_se_plan WHERE site_id = :id OR import_id IN ({_SITE_IMPORTS})",
    ),
    ("findings", "DELETE FROM esg_site_findings WHERE site_id = :id"),
    ("monitoring", "DELETE FROM esg_monitoring_imports WHERE site_id = :id"),
    ("monitoring", "DELETE FROM esg_site_monitoring_profile WHERE site_id = :id"),
    ("monthly data", "DELETE FROM esg_site_monthly WHERE site_id = :id"),  # values cascade
    ("lifecycle", "DELETE FROM esg_site_lifecycle_steps WHERE site_id = :id"),
    ("lifecycle", "DELETE FROM esg_site_risk_reviews WHERE site_id = :id"),
    ("training", "DELETE FROM esg_trainings WHERE site_id = :id"),
    ("biannual reviews", "DELETE FROM esg_biannual_reviews WHERE site_id = :id"),
    ("inspection checklist", "DELETE FROM esg_site_inspection_extra WHERE site_id = :id"),
    ("inspection checklist", "DELETE FROM esg_site_inspection_off WHERE site_id = :id"),
    ("investors", "DELETE FROM esg_investor_sites WHERE site_id = :id"),
    ("team", "DELETE FROM esg_site_team WHERE site_id = :id"),
)


@router.delete("/sites/{site_id}")
async def delete_site(
    site_id: uuid.UUID, confirm: str, session: Db, principal: Can_site_delete
):
    """Permanently remove an onboarded site and everything recorded under it,
    so the same SiteOps site can be onboarded again from scratch (e.g. a site
    set up with test data). `confirm` must repeat the site's name. Company-level
    rows stay: they belong to the company, not the site. Uploaded files stay in
    storage. One audit_trail row records the deletion."""
    if principal.sites_for("site.delete") is not None:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "deleting a site needs ESG access to all sites",
        )
    site = await _row(
        session,
        "SELECT name, siteops_code, siteops_site_id FROM esg_sites WHERE id = :id",
        {"id": site_id},
    )
    if site is None:
        raise _not_found("site")
    if confirm.strip().casefold() != site["name"].strip().casefold():
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "type the site's name exactly to confirm the delete",
        )
    removed: dict[str, int] = {}
    for label, sql in _SITE_DELETES:
        n = (await session.execute(text(sql), {"id": site_id})).rowcount or 0
        if n:
            removed[label] = removed.get(label, 0) + n
    await session.execute(text("DELETE FROM esg_sites WHERE id = :id"), {"id": site_id})
    summary = ", ".join(f"{k} {v}" for k, v in removed.items()) or "no other rows"
    await _audit(
        session,
        principal,
        "esg_sites",
        site_id,
        "delete",
        previous_status=site["siteops_site_id"],
        reason=f"deleted '{site['name']}' ({site['siteops_code'] or 'no code'}): {summary}",
    )
    await session.commit()
    return {"id": str(site_id), "removed": removed}


@router.patch("/sites/{site_id}/team")
async def set_site_team_member(
    site_id: uuid.UUID, body: SiteTeamPatch, session: Db, principal: Can_site_edit
):
    """Change who holds one role in the site team (after onboarding).

    The site's checklist rows that the previous person held through this role
    move to the new person: rows of items owned by this role and, for the ESG
    owner, rows that fell back to the ESG owner because their role is empty.
    A role filled for the first time takes its rows back from the ESG owner;
    a role emptied hands them to the ESG owner. Rows whose owner was changed
    by hand to someone else are left alone.
    """
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id", {"id": site_id}
    ):
        raise _not_found("site")
    role = await _row(
        session, "SELECT * FROM esg_team_roles WHERE key = :k", {"k": body.role}
    )
    if role is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, f"unknown team role '{body.role}'"
        )
    old = await _row(
        session,
        "SELECT person_ref, person_name FROM esg_site_team "
        "WHERE site_id = :s AND team_role = :r",
        {"s": site_id, "r": body.role},
    )
    if body.member is None:
        if body.role == "esg" or (role["active"] and role["required"]):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"{role['label']} is required and cannot be left empty",
            )
        if old is None:
            return {"id": str(site_id), "reassigned": 0}
    else:
        if not role["active"]:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"team role '{role['label']}' is switched off",
            )
        if old and old["person_ref"] == body.member.id:
            # Same person: only refresh the name snapshot.
            await session.execute(
                text(
                    "UPDATE esg_site_team SET person_name = :n "
                    "WHERE site_id = :s AND team_role = :r"
                ),
                {"n": body.member.name, "s": site_id, "r": body.role},
            )
            await session.commit()
            return {"id": str(site_id), "reassigned": 0}

    # Rows this role's holder owns today, worked out BEFORE the team changes.
    affected = []
    if old is None:
        # Role filled for the first time: its items had fallen back to the
        # ESG owner; they move to the new person.
        affected = await _rows(
            session,
            "SELECT sc.id FROM site_compliances sc "
            "JOIN compliance_items i ON i.id = sc.item_id "
            "JOIN esg_site_team e ON e.site_id = sc.site_id AND e.team_role = 'esg' "
            "WHERE sc.site_id = :s AND i.owner_role = :r AND sc.owner_ref = e.person_ref",
            {"s": site_id, "r": body.role},
        )
    else:
        affected = await _rows(
            session,
            "SELECT sc.id FROM site_compliances sc "
            "JOIN compliance_items i ON i.id = sc.item_id "
            "LEFT JOIN esg_site_team t ON t.site_id = sc.site_id AND t.team_role = i.owner_role "
            "WHERE sc.site_id = :s AND sc.owner_ref = :old "
            "  AND (i.owner_role = :r OR (:r = 'esg' AND t.person_ref IS NULL))",
            {"s": site_id, "old": old["person_ref"], "r": body.role},
        )

    if body.member is None:
        await session.execute(
            text("DELETE FROM esg_site_team WHERE site_id = :s AND team_role = :r"),
            {"s": site_id, "r": body.role},
        )
    else:
        await session.execute(
            text(
                "INSERT INTO esg_site_team (site_id, team_role, person_ref, person_name) "
                "VALUES (:s, :r, :ref, :name) "
                "ON CONFLICT (site_id, team_role) DO UPDATE "
                "SET person_ref = EXCLUDED.person_ref, person_name = EXCLUDED.person_name"
            ),
            {
                "s": site_id,
                "r": body.role,
                "ref": body.member.id,
                "name": body.member.name,
            },
        )

    # Re-derive the owner of those rows from the new team (same rule as onboarding).
    if affected:
        await session.execute(
            text(
                "UPDATE site_compliances sc "
                "SET owner_ref = COALESCE(t.person_ref, e.person_ref), "
                "    owner_name = COALESCE(t.person_name, e.person_name), "
                "    updated_at = now() "
                "FROM compliance_items i "
                "JOIN esg_site_team e ON e.site_id = :s AND e.team_role = 'esg' "
                "LEFT JOIN esg_site_team t ON t.site_id = :s AND t.team_role = i.owner_role "
                "WHERE i.id = sc.item_id AND sc.id = ANY(:ids)"
            ),
            {"s": site_id, "ids": [r["id"] for r in affected]},
        )

    await _audit(
        session,
        principal,
        "esg_sites",
        site_id,
        "team_change",
        previous_status=f"{body.role}: {old['person_name'] or old['person_ref']}"
        if old
        else None,
        new_status=(
            f"{body.role}: {body.member.name or body.member.id}"
            if body.member
            else None
        ),
    )
    await session.commit()
    return {"id": str(site_id), "reassigned": len(affected)}


# ------------------------------ company types ------------------------------


@router.post("/masters/company-types", status_code=status.HTTP_201_CREATED)
async def create_company_type(
    body: CompanyTypeIn, session: Db, principal: Can_master_sitetype_edit
):
    """Setup -> Company types: e.g. Operating company / SPV, Holding / Group, JV."""
    label = " ".join(body.label.split())
    key = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:40]
    if not key or not key[0].isalpha():
        key = f"type_{key}"[:40]
    if await _row(
        session,
        "SELECT 1 FROM esg_company_types WHERE key = :k OR lower(btrim(label)) = lower(:l)",
        {"k": key, "l": label},
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "a company type with this name exists"
        )
    sort = (
        await _row(
            session, "SELECT COALESCE(max(sort), 0) + 10 AS n FROM esg_company_types"
        )
    )["n"]
    row = await _row(
        session,
        "INSERT INTO esg_company_types (key, label, description, sort, active) "
        "VALUES (:k, :l, :d, :s, :a) RETURNING *",
        {"k": key, "l": label, "d": body.description, "s": sort, "a": body.active},
    )
    await _audit(session, principal, "esg_company_types", row["id"], "create")
    await session.commit()
    return _company_type_json(row)


@router.patch("/masters/company-types/{type_id}")
async def update_company_type(
    type_id: uuid.UUID,
    body: CompanyTypePatch,
    session: Db,
    principal: Can_master_sitetype_edit,
):
    row = await _row(
        session, "SELECT * FROM esg_company_types WHERE id = :id", {"id": type_id}
    )
    if row is None:
        raise _not_found("company type")
    fields = body.model_dump(exclude_unset=True)
    if "label" in fields:
        fields["label"] = " ".join(fields["label"].split())
        if await _row(
            session,
            "SELECT 1 FROM esg_company_types "
            "WHERE id <> :id AND lower(btrim(label)) = lower(:l)",
            {"id": type_id, "l": fields["label"]},
        ):
            raise HTTPException(
                status.HTTP_409_CONFLICT, "a company type with this name exists"
            )
    if fields.get("active") is False and row["key"] in ("operating", "group"):
        # the defaults every company without a profile falls back to
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"'{row['label']}' is a default company type and cannot be switched off",
        )
    await _apply_patch(session, "esg_company_types", type_id, fields)
    await _audit(session, principal, "esg_company_types", type_id, "update")
    await session.commit()
    row = await _row(
        session, "SELECT * FROM esg_company_types WHERE id = :id", {"id": type_id}
    )
    return _company_type_json(row)


@router.put("/companies/type")
async def set_company_type(
    body: CompanyProfilePatch, session: Db, principal: Can_site_edit
):
    """Set a company's type. Company items mapped to the new type are added to
    it now; rows it already has stay (documents are evidence) — the screen
    flags the ones the type no longer covers for review."""
    _require_all_sites(principal)
    company_type = await _row(
        session,
        "SELECT id, label, active FROM esg_company_types WHERE id = :id",
        {"id": body.company_type_id},
    )
    if company_type is None:
        raise _not_found("company type")
    if not company_type["active"]:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"company type '{company_type['label']}' is switched off",
        )
    if not await _row(
        session,
        "SELECT 1 FROM esg_sites WHERE active AND (entity_ref = :h OR organisation_ref = :h)",
        {"h": body.entity_id},
    ):
        raise _not_found("company in ESG")
    old = await _row(
        session,
        "SELECT company_type_id FROM esg_company_profiles WHERE entity_ref = :h",
        {"h": body.entity_id},
    )
    await session.execute(
        text(
            "INSERT INTO esg_company_profiles (entity_ref, company_type_id) "
            "VALUES (:h, :t) ON CONFLICT (entity_ref) DO UPDATE "
            "SET company_type_id = EXCLUDED.company_type_id, updated_at = now()"
        ),
        {"h": body.entity_id, "t": body.company_type_id},
    )
    pushed = await _rows(
        session, _PUSH_COMPANY_ITEMS, {"item_id": None, "entity_ref": body.entity_id}
    )
    await _audit(
        session,
        principal,
        "esg_company_profiles",
        _company_audit_id(body.entity_id),
        "type_change",
        previous_status=str(old["company_type_id"]) if old else None,
        new_status=str(body.company_type_id),
    )
    await session.commit()
    return {"entityId": body.entity_id, "pushed": len(pushed)}


@router.post("/company-compliances/manual", status_code=status.HTTP_201_CREATED)
async def add_company_manual_item(
    body: CompanyManualItemIn, session: Db, principal: Can_site_edit
):
    """Add a company-level library item to one company, outside its rules."""
    _require_all_sites(principal)
    item = await _row(
        session,
        "SELECT id, owner_role FROM compliance_items WHERE id = :id AND active "
        "AND scope = 'company' AND custom_site_id IS NULL AND custom_entity_ref IS NULL",
        {"id": body.item_id},
    )
    if item is None:
        raise _not_found("company compliance item")
    owner = await _company_owner(session, body.entity_id, item["owner_role"])
    if owner is None:
        raise _not_found("company in ESG")
    row = await _row(
        session,
        "INSERT INTO site_compliances "
        "(item_id, site_id, entity_ref, applicability, owner_ref, owner_name) "
        "VALUES (:item_id, NULL, :h, 'added_manually', :ref, :name) "
        "ON CONFLICT (entity_ref, item_id) WHERE site_id IS NULL DO NOTHING RETURNING id",
        {
            "item_id": body.item_id,
            "h": body.entity_id,
            "ref": owner["ref"],
            "name": owner["name"],
        },
    )
    if row is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "item is already on this company")
    await _audit(session, principal, "site_compliances", row["id"], "add_manual")
    await session.commit()
    return {"id": str(row["id"])}


@router.post("/custom-items", status_code=status.HTTP_201_CREATED)
async def add_custom_item(body: CustomItemIn, session: Db, principal: Can_site_edit):
    """A one-off document for one site or one company: an item that is not in
    the Setup library (no other holder gets it) plus its checklist row."""
    await _check_owner_role(session, body.owner_role)
    if not await _row(
        session,
        "SELECT 1 FROM compliance_subcategories WHERE id = :id",
        {"id": body.subcategory_id},
    ):
        raise _not_found("sub-category")

    if body.site_id is not None:
        site = await _row(
            session,
            "SELECT id, entity_ref FROM esg_sites WHERE id = :id",
            {"id": body.site_id},
        )
        if site is None:
            raise _not_found("site")
        if not principal.can_site("site.edit", body.site_id):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "no edit access to this site"
            )
        owner = await _row(
            session,
            "SELECT COALESCE(t.person_ref, e.person_ref) AS ref, "
            "       COALESCE(t.person_name, e.person_name) AS name "
            "FROM esg_site_team e "
            "LEFT JOIN esg_site_team t ON t.site_id = e.site_id AND t.team_role = :role "
            "WHERE e.site_id = :s AND e.team_role = 'esg'",
            {"s": body.site_id, "role": body.owner_role},
        )
        holder_entity = site["entity_ref"]
        scope = "site"
    else:
        _require_all_sites(principal)
        owner = await _company_owner(session, body.entity_id, body.owner_role)
        if owner is None:
            raise _not_found("company in ESG")
        holder_entity = body.entity_id
        scope = "company"

    name = " ".join(body.name.split())
    clash = await _row(
        session,
        "SELECT 1 FROM compliance_items WHERE lower(btrim(name)) = lower(:n) AND ("
        " (CAST(:s AS uuid) IS NOT NULL AND custom_site_id = CAST(:s AS uuid))"
        " OR (CAST(:h AS text) IS NOT NULL AND custom_entity_ref = CAST(:h AS text)))",
        {"n": name, "s": body.site_id, "h": body.entity_id},
    )
    if clash:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "a custom document with this name already exists here",
        )
    item = await _row(
        session,
        "INSERT INTO compliance_items (subcategory_id, name, authority, scope, "
        " required_from, has_expiry, validity_months, lead_days, owner_role, doc_required, "
        " mandatory, active, compliance_type, is_reference, custom_site_id, custom_entity_ref) "
        "VALUES (:sub, :name, :authority, :scope, 'onboarding', :has_expiry, :validity, "
        " :lead, :owner_role, :doc_required, true, true, :ctype, :ref_doc, :site, :entity) "
        "RETURNING id",
        {
            "sub": body.subcategory_id,
            "name": name,
            "authority": body.authority,
            "scope": scope,
            "has_expiry": body.has_expiry,
            "validity": body.validity_months,
            "lead": body.lead_days,
            "owner_role": body.owner_role,
            "doc_required": body.doc_required,
            "ctype": body.compliance_type,
            "ref_doc": body.reference,
            "site": body.site_id,
            "entity": body.entity_id,
        },
    )
    row = await _row(
        session,
        "INSERT INTO site_compliances "
        "(item_id, site_id, entity_ref, applicability, owner_ref, owner_name) "
        "VALUES (:item, :site, :entity, 'added_manually', :ref, :name) RETURNING id",
        {
            "item": item["id"],
            "site": body.site_id,
            "entity": holder_entity,
            "ref": owner["ref"] if owner else "",
            "name": owner["name"] if owner else "",
        },
    )
    await _audit(session, principal, "compliance_items", item["id"], "create_custom")
    await _audit(session, principal, "site_compliances", row["id"], "add_manual")
    await session.commit()
    return {"id": str(row["id"]), "itemId": str(item["id"])}


@router.post("/sites/{site_id}/manual-items", status_code=status.HTTP_201_CREATED)
async def add_manual_item(
    site_id: uuid.UUID, body: ManualItemIn, session: Db, principal: Can_site_edit
):
    if not await _row(
        session, "SELECT 1 FROM esg_sites WHERE id = :id", {"id": site_id}
    ):
        raise _not_found("site")
    if not await _row(
        session,
        "SELECT 1 FROM compliance_items WHERE id = :id AND active AND scope = 'site'",
        {"id": body.item_id},
    ):
        raise _not_found("compliance item")
    row = await _row(
        session,
        "INSERT INTO site_compliances "
        "(item_id, site_id, entity_ref, applicability, owner_ref, owner_name) "
        "SELECT i.id, s.id, s.entity_ref, "
        "       CASE WHEN EXISTS (SELECT 1 FROM compliance_item_site_types m "
        "         WHERE m.item_id = i.id AND (m.site_type_id = s.site_type_id "
        "           OR m.site_type_id = ANY(s.also_site_type_ids))) "
        "       THEN 'applicable' ELSE 'added_manually' END, "
        "       COALESCE(t.person_ref, e.person_ref), COALESCE(t.person_name, e.person_name) "
        "FROM compliance_items i CROSS JOIN esg_sites s "
        "LEFT JOIN esg_site_team t ON t.site_id = s.id AND t.team_role = i.owner_role "
        "JOIN esg_site_team e ON e.site_id = s.id AND e.team_role = 'esg' "
        "WHERE i.id = :item_id AND s.id = :site_id "
        "ON CONFLICT (site_id, item_id) WHERE site_id IS NOT NULL DO NOTHING RETURNING id",
        {"item_id": body.item_id, "site_id": site_id},
    )
    if row is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "item is already on this site")
    await _audit(session, principal, "site_compliances", row["id"], "add_manual")
    await session.commit()
    return {"id": str(row["id"])}


# ----------------------------- checklist rows -----------------------------


async def _sc_or_404(session, sc_id: uuid.UUID):
    sc = await _row(
        session,
        "SELECT id, applicability FROM site_compliances WHERE id = :id",
        {"id": sc_id},
    )
    if sc is None:
        raise _not_found("checklist row")
    return sc


@router.post("/site-compliances/{sc_id}/not-applicable")
async def mark_not_applicable(
    sc_id: uuid.UUID, body: NotApplicableIn, session: Db, principal: Can_site_edit
):
    sc = await _sc_or_404(session, sc_id)
    await _apply_patch(
        session,
        "site_compliances",
        sc_id,
        {"applicability": "not_applicable", "na_reason": body.reason},
    )
    await _audit(
        session,
        principal,
        "site_compliances",
        sc_id,
        "mark_not_applicable",
        previous_status=sc["applicability"],
        new_status="not_applicable",
        reason=body.reason,
    )
    await session.commit()
    return {"id": str(sc_id)}


@router.post("/site-compliances/{sc_id}/applicable")
async def mark_applicable(sc_id: uuid.UUID, session: Db, principal: Can_site_edit):
    sc = await _sc_or_404(session, sc_id)
    await _apply_patch(
        session,
        "site_compliances",
        sc_id,
        {"applicability": "applicable", "na_reason": None},
    )
    await _audit(
        session,
        principal,
        "site_compliances",
        sc_id,
        "mark_applicable",
        previous_status=sc["applicability"],
        new_status="applicable",
    )
    await session.commit()
    return {"id": str(sc_id)}


@router.patch("/site-compliances/{sc_id}/owner")
async def change_owner(
    sc_id: uuid.UUID, body: OwnerPatch, session: Db, principal: Can_site_edit
):
    await _sc_or_404(session, sc_id)
    await _apply_patch(
        session,
        "site_compliances",
        sc_id,
        {"owner_ref": body.owner.id, "owner_name": body.owner.name},
    )
    await _audit(session, principal, "site_compliances", sc_id, "change_owner")
    await session.commit()
    return {"id": str(sc_id)}


# -------------------------------- documents -------------------------------


@router.post("/site-compliances/{sc_id}/documents", status_code=status.HTTP_201_CREATED)
async def upload_document(
    sc_id: uuid.UUID, body: UploadIn, session: Db, principal: Can_document_upload
):
    """Adds the next version. Review starts as pending; status is derived client-side."""
    await _sc_or_404(session, sc_id)
    require_uploaded(body.storage_key)
    by_ref, by_name = _actor(principal)
    row = await _row(
        session,
        "INSERT INTO compliance_documents (site_compliance_id, version, doc_type, file_name, "
        " file_size, storage_key, ref_no, issue_date, expiry_date, uploaded_by_ref, uploaded_by_name) "
        "VALUES (:sc_id, (SELECT COALESCE(MAX(version), 0) + 1 FROM compliance_documents "
        "  WHERE site_compliance_id = :sc_id), :doc_type, :file_name, :file_size, :storage_key, "
        " :ref_no, :issue_date, :expiry_date, :by_ref, :by_name) RETURNING id, version",
        {**body.model_dump(), "sc_id": sc_id, "by_ref": by_ref, "by_name": by_name},
    )
    await _audit(
        session,
        principal,
        "compliance_documents",
        row["id"],
        "upload",
        new_status="pending",
    )
    await session.commit()
    return {"id": str(row["id"]), "version": row["version"]}


@router.get("/compliance-documents/{doc_id}/download")
async def download_document(doc_id: uuid.UUID, session: Db, principal: Can_site_view):
    """A short-lived link to the uploaded file (404 when only metadata was recorded)."""
    doc = await _row(
        session,
        "SELECT file_name, storage_key FROM compliance_documents WHERE id = :id",
        {"id": doc_id},
    )
    if doc is None or doc["storage_key"] is None:
        raise _not_found("file")
    return {
        "downloadUrl": presign_download(doc["storage_key"])["download_url"],
        "fileName": doc["file_name"],
    }


async def _doc_or_404(session, doc_id: uuid.UUID):
    doc = await _row(
        session,
        "SELECT id, review_status, withdrawn_at, uploaded_by_ref, checked_at "
        "FROM compliance_documents "
        "WHERE id = :id",
        {"id": doc_id},
    )
    if doc is None:
        raise _not_found("document")
    return doc


async def _review(session, principal, doc_id, new_status: str, note: str | None):
    doc = await _doc_or_404(session, doc_id)
    if doc["review_status"] != "pending" or doc["withdrawn_at"] is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "only a pending, live document can be reviewed"
        )
    by_ref, by_name = _actor(principal)
    if (
        new_status == "verified"
        and doc["uploaded_by_ref"] == by_ref
        and block_self_approval(principal)
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "you uploaded this document — someone else must verify it",
        )
    # Reviewed first, then accepted / rejected (0029). The uploader may still
    # reject their own upload directly: that only takes it back.
    if doc["checked_at"] is None and (
        new_status == "verified" or doc["uploaded_by_ref"] != by_ref
    ):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "mark the document reviewed first, then accept or reject it",
        )
    await session.execute(
        text(
            "UPDATE compliance_documents SET review_status = :st, review_note = :note, "
            "reviewed_by_ref = :ref, reviewed_by_name = :name, reviewed_at = now() "
            "WHERE id = :id"
        ),
        {"st": new_status, "note": note, "ref": by_ref, "name": by_name, "id": doc_id},
    )
    await _audit(
        session,
        principal,
        "compliance_documents",
        doc_id,
        "verify" if new_status == "verified" else "reject",
        previous_status="pending",
        new_status=new_status,
        reason=note,
    )
    await session.commit()
    return {"id": str(doc_id), "reviewStatus": new_status}


@router.post("/compliance-documents/{doc_id}/mark-reviewed")
async def mark_document_reviewed(
    doc_id: uuid.UUID, session: Db, principal: Can_document_review
):
    """Unlocks accept / reject, which the same person may then do. Not for the
    uploader, unless they are an Admin."""
    doc = await _doc_or_404(session, doc_id)
    by_ref, by_name = _actor(principal)
    if (
        doc["uploaded_by_ref"] == by_ref
        and block_self_approval(principal)
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "you uploaded this document — someone else must review it",
        )
    marked = await session.execute(
        text(
            "UPDATE compliance_documents SET checked_by_ref = :ref, "
            "checked_by_name = :name, checked_at = now() WHERE id = :id "
            "AND review_status = 'pending' AND withdrawn_at IS NULL "
            "AND checked_at IS NULL"
        ),
        {"ref": by_ref, "name": by_name, "id": doc_id},
    )
    if marked.rowcount == 0:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "only a pending document that is not yet reviewed can be marked reviewed",
        )
    await _audit(session, principal, "compliance_documents", doc_id, "review")
    await session.commit()
    return {"id": str(doc_id), "checkedBy": by_ref}


@router.post("/compliance-documents/{doc_id}/verify")
async def verify_document(
    doc_id: uuid.UUID, session: Db, principal: Can_document_review
):
    return await _review(session, principal, doc_id, "verified", None)


@router.post("/compliance-documents/{doc_id}/reject")
async def reject_document(
    doc_id: uuid.UUID, body: ReasonIn, session: Db, principal: Can_document_review
):
    return await _review(session, principal, doc_id, "rejected", body.reason)


@router.delete("/compliance-documents/{doc_id}")
async def delete_document(
    doc_id: uuid.UUID, session: Db, principal: Can_document_withdraw
):
    """Hard delete only before verification; a verified document is evidence
    and must be withdrawn instead."""
    doc = await _doc_or_404(session, doc_id)
    if doc["review_status"] == "verified":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "a verified document cannot be deleted — withdraw it",
        )
    await session.execute(
        text("DELETE FROM compliance_documents WHERE id = :id"), {"id": doc_id}
    )
    await _audit(session, principal, "compliance_documents", doc_id, "delete")
    await session.commit()
    return {"id": str(doc_id), "deleted": True}


@router.post("/compliance-documents/{doc_id}/withdraw")
async def withdraw_document(
    doc_id: uuid.UUID, body: ReasonIn, session: Db, principal: Can_document_withdraw
):
    doc = await _doc_or_404(session, doc_id)
    if doc["withdrawn_at"] is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "document is already withdrawn")
    by_ref, _ = _actor(principal)
    await session.execute(
        text(
            "UPDATE compliance_documents SET withdrawn_reason = :reason, "
            "withdrawn_by_ref = :ref, withdrawn_at = now() WHERE id = :id"
        ),
        {"reason": body.reason, "ref": by_ref, "id": doc_id},
    )
    await _audit(
        session,
        principal,
        "compliance_documents",
        doc_id,
        "withdraw",
        reason=body.reason,
    )
    await session.commit()
    return {"id": str(doc_id)}
