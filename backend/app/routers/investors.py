"""Investors and the sites each one invested in (Setup → Investors).

The ESG team opens Home in investor view for one investor: the dashboard is
limited to that investor's sites and shows approved monthly data only.

    GET    /investors              every investor with its site ids
    POST   /investors              add one (name, note, sites)
    PATCH  /investors/{id}         rename, note, sites, active on / off
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_permission
from app.db.session import get_db
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["investors"])

Db = Annotated[AsyncSession, Depends(get_db)]
Can_view = Annotated[Principal, Depends(require_permission("site.view"))]
Can_edit = Annotated[Principal, Depends(require_permission("site.edit"))]


class InvestorIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    name: str = Field(min_length=1, max_length=200)
    note: str | None = Field(default=None, max_length=1000)
    site_ids: list[uuid.UUID] = Field(default_factory=list, alias="siteIds")


class InvestorPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    name: str | None = Field(default=None, min_length=1, max_length=200)
    note: str | None = Field(default=None, max_length=1000)
    site_ids: list[uuid.UUID] | None = Field(default=None, alias="siteIds")
    active: bool | None = None


async def _one(session: AsyncSession, inv_id: uuid.UUID) -> dict[str, Any]:
    rows = await _list(session, inv_id)
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "investor not found")
    return rows[0]


async def _list(session: AsyncSession, inv_id: uuid.UUID | None = None) -> list[dict]:
    sql = (
        "SELECT i.*, COALESCE(array_agg(s.site_id) FILTER (WHERE s.site_id IS NOT NULL), "
        "'{}') AS site_ids FROM esg_investors i "
        "LEFT JOIN esg_investor_sites s ON s.investor_id = i.id"
    )
    params: dict[str, Any] = {}
    if inv_id:
        sql += " WHERE i.id = :id"
        params["id"] = inv_id
    sql += " GROUP BY i.id ORDER BY i.active DESC, lower(i.name)"
    rows = (await session.execute(text(sql), params)).mappings().all()
    return [
        {
            "id": str(r["id"]),
            "name": r["name"],
            "note": r["note"],
            "active": r["active"],
            "siteIds": sorted(str(x) for x in r["site_ids"]),
            "createdByName": r["created_by_name"],
            "updatedAt": r["updated_at"].isoformat(),
        }
        for r in rows
    ]


async def _set_sites(
    session: AsyncSession, inv_id: uuid.UUID, site_ids: list[uuid.UUID]
):
    ids = list(dict.fromkeys(site_ids))
    if ids:
        known = (
            await session.execute(
                text("SELECT count(*) FROM esg_sites WHERE id = ANY(:ids)"),
                {"ids": ids},
            )
        ).scalar_one()
        if known != len(ids):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "unknown site")
    await session.execute(
        text("DELETE FROM esg_investor_sites WHERE investor_id = :id"), {"id": inv_id}
    )
    for sid in ids:
        await session.execute(
            text(
                "INSERT INTO esg_investor_sites (investor_id, site_id) VALUES (:i, :s)"
            ),
            {"i": inv_id, "s": sid},
        )


def _clean(name: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "name is required")
    return name


@router.get("/investors")
async def list_investors(session: Db, principal: Can_view):
    return {"investors": await _list(session)}


@router.post("/investors", status_code=status.HTTP_201_CREATED)
async def create_investor(body: InvestorIn, session: Db, principal: Can_edit):
    try:
        inv_id = (
            await session.execute(
                text(
                    "INSERT INTO esg_investors (name, note, created_by_ref, created_by_name) "
                    "VALUES (:n, :note, :ref, :by) RETURNING id"
                ),
                {
                    "n": _clean(body.name),
                    "note": (body.note or "").strip() or None,
                    "ref": principal.username,
                    "by": principal.display_name,
                },
            )
        ).scalar_one()
    except IntegrityError as exc:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "an investor with this name already exists"
        ) from exc
    await _set_sites(session, inv_id, body.site_ids)
    await write_audit_trail(
        session,
        principal=principal,
        record_type="investor",
        record_id=inv_id,
        action="create",
        reason=f"{len(body.site_ids)} site(s)",
    )
    await session.commit()
    return await _one(session, inv_id)


@router.patch("/investors/{inv_id}")
async def update_investor(
    inv_id: uuid.UUID, body: InvestorPatch, session: Db, principal: Can_edit
):
    before = await _one(session, inv_id)
    fields: dict[str, Any] = {}
    if body.name is not None:
        fields["name"] = _clean(body.name)
    if "note" in body.model_fields_set:
        fields["note"] = (body.note or "").strip() or None
    if body.active is not None:
        fields["active"] = body.active
    if fields:
        sets = ", ".join(f"{k} = :{k}" for k in fields)
        try:
            await session.execute(
                text(
                    f"UPDATE esg_investors SET {sets}, updated_at = now() WHERE id = :id"
                ),
                {**fields, "id": inv_id},
            )
        except IntegrityError as exc:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "an investor with this name already exists"
            ) from exc
    if body.site_ids is not None:
        await _set_sites(session, inv_id, body.site_ids)
        await session.execute(
            text("UPDATE esg_investors SET updated_at = now() WHERE id = :id"),
            {"id": inv_id},
        )
    action = (
        ("enable" if body.active else "disable")
        if body.active is not None and body.active != before["active"]
        else "update"
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="investor",
        record_id=inv_id,
        action=action,
    )
    await session.commit()
    return await _one(session, inv_id)
