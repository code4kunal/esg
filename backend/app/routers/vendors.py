"""SPEC.md §5.8 — Vendors (D8-c). Document metadata rows only — upload
mechanism is a later ticket (SPEC.md Non-goals). Every create/update writes
audit_trail per SPEC.md §6 "Audit logging coverage"."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import VendorCategory
from app.core.security import Principal, require_roles
from app.db.session import get_db
from app.schemas.vendors import VendorCreate, VendorDocumentCreate, VendorDocumentUpdate
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["vendors"])

CONTRIBUTOR_ROLES = ("esg_team", "operations", "admin")


@router.post("/vendors", status_code=status.HTTP_201_CREATED)
async def create_vendor(
    body: VendorCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO vendors (display_ref, name, category, contract_end) "
                    "VALUES (:display_ref, :name, :category, :contract_end) "
                    "RETURNING id, display_ref, name, category, contract_end, created_at, updated_at"
                ),
                body.model_dump(),
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="vendors",
        record_id=row["id"],
        action="create",
    )
    await session.commit()
    return dict(row)


@router.get("/vendors")
async def list_vendors(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    # Round-2 review MED finding: category here (list_vendors' query param)
    # was unvalidated str, same bug class already fixed on VendorCreate.category.
    category: Annotated[VendorCategory | None, Query()] = None,
):
    query = (
        "SELECT id, display_ref, name, category, contract_end, created_at, updated_at "
        "FROM vendors WHERE deleted_at IS NULL"
    )
    params: dict = {}
    if category is not None:
        query += " AND category = :category"
        params["category"] = category
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]


@router.post("/vendors/{vendor_id}/documents", status_code=status.HTTP_201_CREATED)
async def create_vendor_document(
    vendor_id: uuid.UUID,
    body: VendorDocumentCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    vendor_row = (
        await session.execute(
            text("SELECT id FROM vendors WHERE id = :id"), {"id": vendor_id}
        )
    ).first()
    if vendor_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "vendor not found")

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO vendor_documents (vendor_id, name, section, file_url) "
                    "VALUES (:vendor_id, :name, :section, :file_url) "
                    "RETURNING id, vendor_id, name, section, status, note, file_url, "
                    "created_at, updated_at"
                ),
                {
                    "vendor_id": vendor_id,
                    "name": body.name,
                    "section": body.section,
                    "file_url": body.file_url,
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="vendor_documents",
        record_id=row["id"],
        action="create",
    )
    await session.commit()
    return dict(row)


@router.patch("/vendor-documents/{document_id}")
async def update_vendor_document(
    document_id: uuid.UUID,
    body: VendorDocumentUpdate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    existing = (
        await session.execute(
            text("SELECT id FROM vendor_documents WHERE id = :id"), {"id": document_id}
        )
    ).first()
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "vendor document not found")

    fields = body.model_dump(exclude_unset=True)
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(
                f"UPDATE vendor_documents SET {set_clause}, updated_at = now() WHERE id = :id"
            ),
            {**fields, "id": document_id},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="vendor_documents",
        record_id=document_id,
        action="update",
    )
    await session.commit()
    return {"id": str(document_id), "updated": True}
