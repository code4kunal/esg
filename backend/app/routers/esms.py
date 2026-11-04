"""SPEC.md §5.6 — ESMS continuous capture (D7): five ungated capture tables,
no dedicated tests in this suite. Kept intentionally lean per the ticket's
own priority order (D8: this is priority (a)'s neighbor, not its focus).
Every create/update still writes audit_trail per SPEC.md §6 "Audit logging
coverage" — D7's "no approval gate" is about workflow status, not about
who-did-what traceability."""

from __future__ import annotations

import json
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, check_entity_scope, require_roles
from app.db.session import get_db
from app.schemas.esms import (
    LabTestCreate,
    LabTestUpdate,
    PayloadRecordCreate,
    SiteObservationCreate,
    SiteObservationUpdate,
)
from app.services.audit_log import write_audit_trail

router = APIRouter(prefix="/esms", tags=["esms"])

CONTRIBUTOR_ROLES = (
    "esg_team",
    "site_manager",
    "project_manager",
    "operations",
    "hse",
    "admin",
)


def _ca_params(ca) -> dict:
    if ca is None:
        return {
            "ca_description": None,
            "ca_owner_user_id": None,
            "ca_target_date": None,
            "ca_status": None,
            "ca_closure_date": None,
            "ca_closure_remarks": None,
        }
    return {
        "ca_description": ca.description,
        "ca_owner_user_id": ca.owner_user_id,
        "ca_target_date": ca.target_date,
        "ca_status": ca.status,
        "ca_closure_date": ca.closure_date,
        "ca_closure_remarks": ca.closure_remarks,
    }


def _ca_params_partial(ca) -> dict:
    """Round-2 review finding: a PATCH's `corrective_action` is a *partial*
    update (SPEC.md §5.6: "incl. corrective_action sub-object close/update")
    — e.g. `{"status": "closed", "closure_date": "..."}` to close an open
    CA. `_ca_params` above always returns all six `ca_*` keys (any field the
    caller omitted maps to `None`), which is correct for a fresh CREATE but
    would silently NULL out `ca_description`/`ca_owner_user_id`/
    `ca_target_date` on an UPDATE that only meant to close it. Only the
    fields actually present in the request are included here."""
    ca_fields = ca.model_dump(exclude_unset=True)
    return {f"ca_{k}": v for k, v in ca_fields.items()}


async def _check_depot_belongs_to_entity(
    session: AsyncSession, depot_id: uuid.UUID, entity_id: uuid.UUID
) -> None:
    """Round-2 review MED finding: depot_id was validated only by its own
    FK, not cross-checked against entity_id — a depot belonging to a
    different entity was silently accepted (same bug class already fixed on
    compliance.py's create path)."""
    depot_row = (
        await session.execute(
            text(
                "SELECT id FROM org_depots WHERE id = :depot_id AND entity_id = :entity_id"
            ),
            {"depot_id": depot_id, "entity_id": entity_id},
        )
    ).first()
    if depot_row is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "depot_id does not belong to the given entity_id",
        )


@router.post("/observations", status_code=status.HTTP_201_CREATED)
async def create_observation(
    body: SiteObservationCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    check_entity_scope(principal, body.entity_id)
    await _check_depot_belongs_to_entity(session, body.depot_id, body.entity_id)

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO site_observations "
                    "(display_ref, entity_id, depot_id, monitoring_date, period, "
                    " monitor_user_id, monitoring_area, observation, compliance, severity, "
                    " metadata_snapshot, ca_description, ca_owner_user_id, ca_target_date, "
                    " ca_status, ca_closure_date, ca_closure_remarks) "
                    "VALUES (:display_ref, :entity_id, :depot_id, :monitoring_date, :period, "
                    " :monitor_user_id, :monitoring_area, :observation, :compliance, :severity, "
                    " :metadata_snapshot, :ca_description, :ca_owner_user_id, :ca_target_date, "
                    " :ca_status, :ca_closure_date, :ca_closure_remarks) "
                    "RETURNING id, display_ref, entity_id, depot_id, monitoring_date, period, "
                    "monitoring_area, observation, compliance, severity, created_at, updated_at"
                ),
                {
                    "display_ref": body.display_ref,
                    "entity_id": body.entity_id,
                    "depot_id": body.depot_id,
                    "monitoring_date": body.monitoring_date,
                    "period": body.period,
                    "monitor_user_id": principal.user_id,
                    "monitoring_area": body.monitoring_area,
                    "observation": body.observation,
                    "compliance": body.compliance,
                    "severity": body.severity,
                    "metadata_snapshot": None,
                    **_ca_params(body.corrective_action),
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="site_observations",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
        depot_id=row["depot_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/observations")
async def list_observations(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    depot_id: Annotated[uuid.UUID | None, Query()] = None,
    period: Annotated[str | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = (
        "SELECT id, display_ref, entity_id, depot_id, monitoring_date, period, "
        "monitoring_area, observation, compliance, severity, created_at, updated_at "
        "FROM site_observations WHERE true"
    )
    params: dict = {}
    if entity_id is not None:
        query += " AND entity_id = :entity_id"
        params["entity_id"] = entity_id
    if depot_id is not None:
        query += " AND depot_id = :depot_id"
        params["depot_id"] = depot_id
    if period is not None:
        query += " AND period = :period"
        params["period"] = period
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]


@router.patch("/observations/{observation_id}")
async def update_observation(
    observation_id: uuid.UUID,
    body: SiteObservationUpdate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    existing = (
        (
            await session.execute(
                text("SELECT id, entity_id FROM site_observations WHERE id = :id"),
                {"id": observation_id},
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "observation not found")
    check_entity_scope(principal, existing["entity_id"])

    fields = body.model_dump(exclude_unset=True, exclude={"corrective_action"})
    if body.corrective_action is not None:
        fields.update(_ca_params_partial(body.corrective_action))
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(
                f"UPDATE site_observations SET {set_clause}, updated_at = now() WHERE id = :id"
            ),
            {**fields, "id": observation_id},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="site_observations",
        record_id=observation_id,
        action="update",
    )
    await session.commit()
    return {"id": str(observation_id), "updated": True}


@router.post("/lab-tests", status_code=status.HTTP_201_CREATED)
async def create_lab_test(
    body: LabTestCreate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    check_entity_scope(principal, body.entity_id)
    await _check_depot_belongs_to_entity(session, body.depot_id, body.entity_id)

    row = (
        (
            await session.execute(
                text(
                    "INSERT INTO lab_tests "
                    "(display_ref, entity_id, depot_id, test_type, test_date, period, "
                    " monitor_name, results, overall_compliance, tested_count, within_count, "
                    " exceed_count, remarks, ca_description, ca_owner_user_id, ca_target_date, "
                    " ca_status, ca_closure_date, ca_closure_remarks) "
                    "VALUES (:display_ref, :entity_id, :depot_id, :test_type, :test_date, "
                    " :period, :monitor_name, :results, :overall_compliance, :tested_count, "
                    " :within_count, :exceed_count, :remarks, :ca_description, "
                    " :ca_owner_user_id, :ca_target_date, :ca_status, :ca_closure_date, "
                    " :ca_closure_remarks) "
                    "RETURNING id, display_ref, entity_id, depot_id, test_type, test_date, "
                    "period, monitor_name, overall_compliance, tested_count, within_count, "
                    "exceed_count, remarks, created_at, updated_at"
                ),
                {
                    "display_ref": body.display_ref,
                    "entity_id": body.entity_id,
                    "depot_id": body.depot_id,
                    "test_type": body.test_type,
                    "test_date": body.test_date,
                    "period": body.period,
                    "monitor_name": body.monitor_name,
                    "results": json.dumps(body.results),
                    "overall_compliance": body.overall_compliance,
                    "tested_count": body.tested_count,
                    "within_count": body.within_count,
                    "exceed_count": body.exceed_count,
                    "remarks": body.remarks,
                    **_ca_params(body.corrective_action),
                },
            )
        )
        .mappings()
        .first()
    )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="lab_tests",
        record_id=row["id"],
        action="create",
        entity_id=row["entity_id"],
        depot_id=row["depot_id"],
    )
    await session.commit()
    return dict(row)


@router.get("/lab-tests")
async def list_lab_tests(
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
    entity_id: Annotated[uuid.UUID | None, Query()] = None,
    depot_id: Annotated[uuid.UUID | None, Query()] = None,
    period: Annotated[str | None, Query()] = None,
):
    check_entity_scope(principal, entity_id)
    if entity_id is None and principal.entity_scope is not None:
        entity_id = principal.entity_scope

    query = (
        "SELECT id, display_ref, entity_id, depot_id, test_type, test_date, period, "
        "monitor_name, overall_compliance, tested_count, within_count, exceed_count, "
        "remarks, created_at, updated_at FROM lab_tests WHERE true"
    )
    params: dict = {}
    if entity_id is not None:
        query += " AND entity_id = :entity_id"
        params["entity_id"] = entity_id
    if depot_id is not None:
        query += " AND depot_id = :depot_id"
        params["depot_id"] = depot_id
    if period is not None:
        query += " AND period = :period"
        params["period"] = period
    rows = (await session.execute(text(query), params)).mappings().all()
    return [dict(r) for r in rows]


@router.patch("/lab-tests/{lab_test_id}")
async def update_lab_test(
    lab_test_id: uuid.UUID,
    body: LabTestUpdate,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
):
    existing = (
        (
            await session.execute(
                text("SELECT id, entity_id FROM lab_tests WHERE id = :id"),
                {"id": lab_test_id},
            )
        )
        .mappings()
        .first()
    )
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "lab test not found")
    check_entity_scope(principal, existing["entity_id"])

    fields = body.model_dump(exclude_unset=True, exclude={"corrective_action"})
    if body.corrective_action is not None:
        fields.update(_ca_params_partial(body.corrective_action))
    if fields:
        set_clause = ", ".join(f"{k} = :{k}" for k in fields)
        await session.execute(
            text(
                f"UPDATE lab_tests SET {set_clause}, updated_at = now() WHERE id = :id"
            ),
            {**fields, "id": lab_test_id},
        )
    await write_audit_trail(
        session,
        principal=principal,
        record_type="lab_tests",
        record_id=lab_test_id,
        action="update",
    )
    await session.commit()
    return {"id": str(lab_test_id), "updated": True}


def _payload_crud(resource: str, table: str, tags_label: str) -> APIRouter:

    sub_router = APIRouter(prefix=f"/{resource}", tags=[tags_label])

    @sub_router.post("", status_code=status.HTTP_201_CREATED)
    async def create_record(
        body: PayloadRecordCreate,
        session: Annotated[AsyncSession, Depends(get_db)],
        principal: Annotated[Principal, Depends(require_roles(*CONTRIBUTOR_ROLES))],
    ):
        check_entity_scope(principal, body.entity_id)
        await _check_depot_belongs_to_entity(session, body.depot_id, body.entity_id)

        row = (
            (
                await session.execute(
                    text(
                        f"INSERT INTO {table} (entity_id, depot_id, period, payload) "
                        "VALUES (:entity_id, :depot_id, :period, :payload) "
                        "RETURNING id, entity_id, depot_id, period, payload, created_at, updated_at"
                    ),
                    {
                        "entity_id": body.entity_id,
                        "depot_id": body.depot_id,
                        "period": body.period,
                        "payload": json.dumps(body.payload),
                    },
                )
            )
            .mappings()
            .first()
        )
        await write_audit_trail(
            session,
            principal=principal,
            record_type=table,
            record_id=row["id"],
            action="create",
            entity_id=row["entity_id"],
            depot_id=row["depot_id"],
        )
        await session.commit()
        return dict(row)

    @sub_router.get("")
    async def list_records(
        session: Annotated[AsyncSession, Depends(get_db)],
        principal: Annotated[Principal, Depends(require_roles())],
        entity_id: Annotated[uuid.UUID | None, Query()] = None,
        depot_id: Annotated[uuid.UUID | None, Query()] = None,
        period: Annotated[str | None, Query()] = None,
    ):
        check_entity_scope(principal, entity_id)
        if entity_id is None and principal.entity_scope is not None:
            entity_id = principal.entity_scope

        query = (
            f"SELECT id, entity_id, depot_id, period, payload, created_at, updated_at "
            f"FROM {table} WHERE true"
        )
        params: dict = {}
        if entity_id is not None:
            query += " AND entity_id = :entity_id"
            params["entity_id"] = entity_id
        if depot_id is not None:
            query += " AND depot_id = :depot_id"
            params["depot_id"] = depot_id
        if period is not None:
            query += " AND period = :period"
            params["period"] = period
        rows = (await session.execute(text(query), params)).mappings().all()
        return [dict(r) for r in rows]

    return sub_router


vehicle_data_router = _payload_crud("vehicle-data", "vehicle_data_records", "esms")
drinking_water_router = _payload_crud(
    "drinking-water", "drinking_water_records", "esms"
)
waste_water_router = _payload_crud("waste-water", "waste_water_records", "esms")
