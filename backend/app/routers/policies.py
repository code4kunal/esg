"""SPEC.md §5.8 — Policies / Training (D8-c, lowest priority, no dedicated
tests). Straightforward CRUD matching SCHEMA.sql, not gold-plated. Every
create writes audit_trail per SPEC.md §6 "Audit logging coverage"."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.schemas.policies import PolicyCreate, PolicyVersionCreate, TrainingCreate
from app.services.audit_log import write_audit_trail

router = APIRouter(tags=["policies"])

CONTRIBUTOR_ROLES = ("esg_team", "hr", "legal", "admin")


@router.post("/policies", status_code=status.HTTP_201_CREATED)
async def create_policy(
    body: PolicyCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    check_entity_scope(principal, body.entity_id)

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO policies (display_ref, name, entity_id, current_version, "
                    " owner_user_id, review_due) "
                    "VALUES (:display_ref, :name, :entity_id, :current_version, :owner_user_id, "
                    " :review_due) "
                    "RETURNING id, display_ref, name, entity_id, current_version, owner_user_id, "
                    "review_due, created_at, updated_at"
                ),
                {
                    "display_ref": body.display_ref,
                    "name": body.name,
                    "entity_id": body.entity_id,
                    "current_version": body.current_version,
                    "owner_user_id": principal.user_id,
                    "review_due": body.review_due,
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="policies",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/policies")
async def list_policies(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = (
        "SELECT id, display_ref, name, entity_id, current_version, owner_user_id, "
        "review_due, created_at, updated_at FROM policies WHERE deleted_at IS NULL"
    )
    params: dict = {}
    if entity_id is not None:
        query += " AND entity_id = :entity_id"
        params["entity_id"] = entity_id
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]


@router.post("/policies/{policy_id}/versions", status_code=status.HTTP_201_CREATED)
async def create_policy_version(
    policy_id: uuid.UUID,
    body: PolicyVersionCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    policy_row = (
        (
            await session.execute(
                text("SELECT id, entity_id FROM policies WHERE id = :id"),
                {"id": policy_id},
            )
        )
        .mappings()
        .first()
    )
    if policy_row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "policy not found")
    check_entity_scope(principal, policy_row["entity_id"])

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO policy_versions (policy_id, version, uploaded_by_user_id, "
                    " doc_name, doc_size, file_url) "
                    "VALUES (:policy_id, :version, :uploaded_by, :doc_name, :doc_size, :file_url) "
                    "RETURNING id, policy_id, version, status, uploaded_by_user_id, uploaded_at, "
                    "doc_name, doc_size, file_url"
                ),
                {
                    "policy_id": policy_id,
                    "version": body.version,
                    "uploaded_by": principal.user_id,
                    "doc_name": body.doc_name,
                    "doc_size": body.doc_size,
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
        record_type="policy_versions",
        record_id=row["id"],
        action="create",
    )
    await session.commit()
    return dict(row)


@router.post("/training", status_code=status.HTTP_201_CREATED)
async def create_training(
    body: TrainingCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    check_entity_scope(principal, body.entity_id)

    if body.depot_id is not None:
        depot_row = (
            await session.execute(
                text(
                    "SELECT id FROM org_depots WHERE id = :depot_id AND entity_id = :entity_id"
                ),
                {"depot_id": body.depot_id, "entity_id": body.entity_id},
            )
        ).first()
        if depot_row is None:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND,
                "depot_id does not belong to the given entity_id",
            )

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO trainings (entity_id, depot_id, subject, trainer, "
                    " session_date, hours) "
                    "VALUES (:entity_id, :depot_id, :subject, :trainer, :session_date, :hours) "
                    "RETURNING id, entity_id, depot_id, subject, trainer, session_date, hours, "
                    "created_at, updated_at"
                ),
                {
                    "entity_id": body.entity_id,
                    "depot_id": body.depot_id,
                    "subject": body.subject,
                    "trainer": body.trainer,
                    "session_date": body.session_date,
                    "hours": body.hours,
                },
            )
        )
        .mappings()
        .first()
    )
    for name in body.attendees:
        await session.execute(
            text(
                "INSERT INTO training_attendees (training_id, name) VALUES (:training_id, :name)"
            ),
            {"training_id": row["id"], "name": name},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="trainings",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
        depot_id=row["depot_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/training")
async def list_training(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    period: Annotated[str | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = (
        "SELECT id, entity_id, depot_id, subject, trainer, session_date, hours, "
        "created_at, updated_at FROM trainings WHERE true"
    )
    params: dict = {}
    if entity_id is not None:
        query += " AND entity_id = :entity_id"
        params["entity_id"] = entity_id
    if period is not None:
        query += " AND to_char(session_date, 'YYYY-MM') = :period"
        params["period"] = period
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]
