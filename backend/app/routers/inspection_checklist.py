"""Site EHS inspection checklist: a master (Setup) plus site-wise changes.

    GET    /inspection-items                        the master list
    POST   /inspection-items                        add a master item
    PATCH  /inspection-items/{id}                   edit / reorder / on-off / site types
    GET    /sites/{id}/inspection-checklist         what a new inspection asks there
    PUT    /sites/{id}/inspection-checklist/off/{item_id}   switch a master item off (reason)
    DELETE /sites/{id}/inspection-checklist/off/{item_id}   switch it back on
    POST   /sites/{id}/inspection-checklist/extras          add a site-only item
    PATCH  /sites/{id}/inspection-checklist/extras/{extra_id}

A new inspection asks the active master items for the site's type, minus the
ones switched off for the site, plus the site's own active items. Saved
inspections keep their own copy of the questions.
"""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["inspection-checklist"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_master = Annotated[Principal, Depends(require_permission("master.compliance.edit"))]
Can_site = Annotated[Principal, Depends(require_permission("site.edit"))]

Ps = Literal["PS1", "PS2", "PS3", "PS4", "PS5", "PS6", "PS7", "PS8"]


class ItemIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    label: str = Field(min_length=1, max_length=300)
    category: str = Field(min_length=1, max_length=120)
    ps_area: Ps | None = Field(default=None, alias="psArea")
    # empty = every site type
    site_type_ids: list[uuid.UUID] = Field(default_factory=list, alias="siteTypeIds")


class ItemPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    label: str | None = Field(default=None, min_length=1, max_length=300)
    category: str | None = Field(default=None, min_length=1, max_length=120)
    ps_area: Ps | None = Field(default=None, alias="psArea")
    site_type_ids: list[uuid.UUID] | None = Field(default=None, alias="siteTypeIds")
    sort: int | None = Field(default=None, ge=0, le=100000)
    active: bool | None = None


class OffIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=3, max_length=500)


class ExtraIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    label: str = Field(min_length=1, max_length=300)
    category: str = Field(min_length=1, max_length=120)
    ps_area: Ps | None = Field(default=None, alias="psArea")


class ExtraPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    label: str | None = Field(default=None, min_length=1, max_length=300)
    category: str | None = Field(default=None, min_length=1, max_length=120)
    ps_area: Ps | None = Field(default=None, alias="psArea")
    active: bool | None = None


def _text(v: str) -> str:
    v = " ".join(v.split())
    if not v:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "text is required")
    return v


def _item_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "key": r["key"],
        "label": r["label"],
        "category": r["category"],
        "psArea": r["ps_area"],
        "siteTypeIds": [str(x) for x in (r["site_type_ids"] or [])],
        "sort": r["sort"],
        "active": r["active"],
    }


def _extra_json(r) -> dict:
    return {
        "id": str(r["id"]),
        "key": f"site_{str(r['id']).replace('-', '')[:12]}",
        "label": r["label"],
        "category": r["category"],
        "psArea": r["ps_area"],
        "active": r["active"],
    }


async def _check_types(session: AsyncSession, ids: list[uuid.UUID]) -> None:
    if not ids:
        return
    n = (
        await session.execute(
            text("SELECT count(*) FROM site_types WHERE id = ANY(:ids)"), {"ids": ids}
        )
    ).scalar_one()
    if n != len(set(ids)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "unknown site type")


async def _audit(session, principal, record_id, action, reason=None):
    await write_audit_trail(
        session,
        principal=principal,
        record_type="inspection_checklist",
        record_id=record_id,
        action=action,
        reason=reason,
    )


# --------------------------------- master ---------------------------------


@router.get("/inspection-items")
async def list_items(session: Db, principal: Can_view):
    rows = (
        (
            await session.execute(
                text(
                    "SELECT * FROM esg_inspection_items ORDER BY active DESC, sort, label"
                )
            )
        )
        .mappings()
        .all()
    )
    return {"items": [_item_json(r) for r in rows]}


@router.post("/inspection-items", status_code=status.HTTP_201_CREATED)
async def create_item(body: ItemIn, session: Db, principal: Can_master):
    label = _text(body.label)
    await _check_types(session, body.site_type_ids)
    base = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:40] or "item"
    key, n = base, 1
    while (
        await session.execute(
            text("SELECT 1 FROM esg_inspection_items WHERE key = :k"), {"k": key}
        )
    ).first():
        n += 1
        key = f"{base}_{n}"
    sort = (
        await session.execute(
            text("SELECT COALESCE(max(sort), 0) + 10 FROM esg_inspection_items")
        )
    ).scalar_one()
    r = (
        (
            await session.execute(
                text(
                    "INSERT INTO esg_inspection_items (key, label, category, ps_area, "
                    "  site_type_ids, sort) VALUES (:k, :l, :c, :ps, :t, :s) RETURNING *"
                ),
                {
                    "k": key,
                    "l": label,
                    "c": _text(body.category),
                    "ps": body.ps_area,
                    "t": list(dict.fromkeys(body.site_type_ids)),
                    "s": sort,
                },
            )
        )
        .mappings()
        .one()
    )
    await _audit(session, principal, r["id"], "create")
    await session.commit()
    return _item_json(r)


@router.patch("/inspection-items/{item_id}")
async def update_item(
    item_id: uuid.UUID, body: ItemPatch, session: Db, principal: Can_master
):
    fields: dict[str, Any] = {}
    if body.label is not None:
        fields["label"] = _text(body.label)
    if body.category is not None:
        fields["category"] = _text(body.category)
    if "ps_area" in body.model_fields_set:
        fields["ps_area"] = body.ps_area
    if body.site_type_ids is not None:
        await _check_types(session, body.site_type_ids)
        fields["site_type_ids"] = list(dict.fromkeys(body.site_type_ids))
    if body.sort is not None:
        fields["sort"] = body.sort
    if body.active is not None:
        fields["active"] = body.active
    sets = ", ".join(f"{k} = :{k}" for k in fields)
    r = (
        (
            await session.execute(
                text(
                    f"UPDATE esg_inspection_items SET {sets + ', ' if sets else ''}"
                    "updated_at = now() WHERE id = :id RETURNING *"
                ),
                {**fields, "id": item_id},
            )
        )
        .mappings()
        .first()
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "checklist item not found")
    action = (
        ("enable" if body.active else "disable")
        if body.active is not None
        else "update"
    )
    await _audit(session, principal, item_id, action)
    await session.commit()
    return _item_json(r)


# ------------------------------- per site ---------------------------------


async def _site(session: AsyncSession, site_id: uuid.UUID) -> dict:
    r = (
        (
            await session.execute(
                text(
                    "SELECT id, name, site_type_id, also_site_type_ids FROM esg_sites WHERE id = :id"
                ),
                {"id": site_id},
            )
        )
        .mappings()
        .first()
    )
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site not found")
    return dict(r)


async def site_checklist(session: AsyncSession, site_id: uuid.UUID) -> dict:
    site = await _site(session, site_id)
    master = (
        (
            await session.execute(
                text(
                    "SELECT i.*, o.reason AS off_reason, o.by_name AS off_by "
                    "FROM esg_inspection_items i "
                    "LEFT JOIN esg_site_inspection_off o "
                    "  ON o.item_id = i.id AND o.site_id = :s "
                    "WHERE i.active AND (cardinality(i.site_type_ids) = 0 "
                    "  OR i.site_type_ids && CAST(:t AS uuid[])) "
                    "ORDER BY i.sort, i.label"
                ),
                {
                    "s": site_id,
                    "t": [site["site_type_id"], *(site["also_site_type_ids"] or [])],
                },
            )
        )
        .mappings()
        .all()
    )
    extras = (
        (
            await session.execute(
                text(
                    "SELECT * FROM esg_site_inspection_extra WHERE site_id = :s "
                    "ORDER BY active DESC, sort, created_at"
                ),
                {"s": site_id},
            )
        )
        .mappings()
        .all()
    )
    master_rows = [
        {
            **_item_json(r),
            "off": r["off_reason"] is not None,
            "offReason": r["off_reason"],
            "offBy": r["off_by"],
        }
        for r in master
    ]
    extra_rows = [_extra_json(r) for r in extras]
    ask = [
        {
            "key": m["key"],
            "label": m["label"],
            "category": m["category"],
            "psArea": m["psArea"],
            "source": "master",
        }
        for m in master_rows
        if not m["off"]
    ] + [
        {
            "key": e["key"],
            "label": e["label"],
            "category": e["category"],
            "psArea": e["psArea"],
            "source": "site",
        }
        for e in extra_rows
        if e["active"]
    ]
    return {
        "siteId": str(site_id),
        "siteName": site["name"],
        "items": ask,
        "master": master_rows,
        "extras": extra_rows,
    }


@router.get("/sites/{site_id}/inspection-checklist")
async def get_site_checklist(site_id: uuid.UUID, session: Db, principal: Can_view):
    return await site_checklist(session, site_id)


@router.put("/sites/{site_id}/inspection-checklist/off/{item_id}")
async def switch_off(
    site_id: uuid.UUID,
    item_id: uuid.UUID,
    body: OffIn,
    session: Db,
    principal: Can_site,
):
    await _site(session, site_id)
    if not (
        await session.execute(
            text("SELECT 1 FROM esg_inspection_items WHERE id = :id"), {"id": item_id}
        )
    ).first():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "checklist item not found")
    reason = _text(body.reason)
    await session.execute(
        text(
            "INSERT INTO esg_site_inspection_off (site_id, item_id, reason, by_name) "
            "VALUES (:s, :i, :r, :by) ON CONFLICT (site_id, item_id) "
            "DO UPDATE SET reason = EXCLUDED.reason, by_name = EXCLUDED.by_name"
        ),
        {"s": site_id, "i": item_id, "r": reason, "by": principal.display_name},
    )
    await _audit(session, principal, item_id, "site_off", f"{site_id}: {reason}"[:500])
    await session.commit()
    return await site_checklist(session, site_id)


@router.delete("/sites/{site_id}/inspection-checklist/off/{item_id}")
async def switch_on(
    site_id: uuid.UUID, item_id: uuid.UUID, session: Db, principal: Can_site
):
    await _site(session, site_id)
    await session.execute(
        text("DELETE FROM esg_site_inspection_off WHERE site_id = :s AND item_id = :i"),
        {"s": site_id, "i": item_id},
    )
    await _audit(session, principal, item_id, "site_on", str(site_id))
    await session.commit()
    return await site_checklist(session, site_id)


@router.post(
    "/sites/{site_id}/inspection-checklist/extras",
    status_code=status.HTTP_201_CREATED,
)
async def add_extra(
    site_id: uuid.UUID, body: ExtraIn, session: Db, principal: Can_site
):
    await _site(session, site_id)
    r = (
        (
            await session.execute(
                text(
                    "INSERT INTO esg_site_inspection_extra (site_id, label, category, "
                    "  ps_area, sort) VALUES (:s, :l, :c, :ps, (SELECT COALESCE(max(sort), 0) "
                    "  + 10 FROM esg_site_inspection_extra WHERE site_id = :s)) RETURNING id"
                ),
                {
                    "s": site_id,
                    "l": _text(body.label),
                    "c": _text(body.category),
                    "ps": body.ps_area,
                },
            )
        )
        .mappings()
        .one()
    )
    await _audit(session, principal, r["id"], "site_extra_add", str(site_id))
    await session.commit()
    return await site_checklist(session, site_id)


@router.patch("/sites/{site_id}/inspection-checklist/extras/{extra_id}")
async def update_extra(
    site_id: uuid.UUID,
    extra_id: uuid.UUID,
    body: ExtraPatch,
    session: Db,
    principal: Can_site,
):
    fields: dict[str, Any] = {}
    if body.label is not None:
        fields["label"] = _text(body.label)
    if body.category is not None:
        fields["category"] = _text(body.category)
    if "ps_area" in body.model_fields_set:
        fields["ps_area"] = body.ps_area
    if body.active is not None:
        fields["active"] = body.active
    sets = ", ".join(f"{k} = :{k}" for k in fields)
    r = (
        await session.execute(
            text(
                f"UPDATE esg_site_inspection_extra SET {sets + ', ' if sets else ''}"
                "updated_at = now() WHERE id = :id AND site_id = :s RETURNING id"
            ),
            {**fields, "id": extra_id, "s": site_id},
        )
    ).first()
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "site checklist item not found")
    await _audit(session, principal, extra_id, "site_extra_update", str(site_id))
    await session.commit()
    return await site_checklist(session, site_id)
