"""Request bodies for Monitoring → Import (app/routers/site_imports.py).

The browser reads the site Excel templates (META DATA Environment, META DATA
Social, TMPL-ESG data book) and sends one site's rows here in one call; the
backend saves them in one transaction and logs the import so it can be undone.
"""

from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.site_monitoring import ChecklistItem, Register

NonNeg = Field(default=None, ge=0)


class ImportMonthIn(BaseModel):
    """One month of the data book. Only the figures given are written; the
    others on an existing month are kept."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    period: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    vehicle_count: int | None = Field(default=None, ge=0, alias="vehicleCount")
    run_km: float | None = Field(default=None, ge=0, alias="runKm")
    energy_kwh: float | None = Field(default=None, ge=0, alias="energyKwh")
    energy_estimated: bool = Field(default=False, alias="energyEstimated")
    passenger_count: int | None = Field(default=None, ge=0, alias="passengerCount")
    water_litres: float | None = Field(default=None, ge=0, alias="waterLitres")
    drinking_water_litres: float | None = Field(
        default=None, ge=0, alias="drinkingWaterLitres"
    )
    wash_water_litres: float | None = Field(default=None, ge=0, alias="washWaterLitres")
    recycled_water_litres: float | None = Field(
        default=None, ge=0, alias="recycledWaterLitres"
    )
    tonnage_mt: float | None = Field(default=None, ge=0, alias="tonnageMt")
    teu_count: float | None = Field(default=None, ge=0, alias="teuCount")
    drinking_people: int | None = Field(default=None, ge=0, alias="drinkingPeople")
    sludge_kg: float | None = Field(default=None, ge=0, alias="sludgeKg")
    diesel_litres: float | None = Field(default=None, ge=0, alias="dieselLitres")
    groundwater_litres: float | None = Field(
        default=None, ge=0, alias="groundwaterLitres"
    )
    renewable_kwh: float | None = Field(default=None, ge=0, alias="renewableKwh")


class ImportEventIn(BaseModel):
    """One register row (waste, grievance, incident, PPE, first aid…)."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    register: Register
    event_date: dt.date = Field(alias="eventDate")
    category: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    quantity: float | None = NonNeg
    unit: str | None = Field(default=None, max_length=40)
    person: str | None = Field(default=None, max_length=200)
    action_taken: str | None = Field(default=None, alias="actionTaken", max_length=4000)
    details: dict[str, str] = Field(default_factory=dict)
    next_due: dt.date | None = Field(default=None, alias="nextDue")
    # Grievances and incidents only: the sheet's Open / Closed column.
    status: Literal["open", "closed"] | None = None
    closed_on: dt.date | None = Field(default=None, alias="closedOn")


class ImportInspectionIn(BaseModel):
    """The OHS sheet: one inspection with its checklist."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    inspected_on: dt.date = Field(alias="inspectedOn")
    inspector_name: str = Field(alias="inspectorName", min_length=1, max_length=200)
    checklist: list[ChecklistItem] = Field(min_length=1, max_length=300)
    observations: str | None = Field(default=None, max_length=4000)


class ImportSePlanIn(BaseModel):
    """One activity row of the Annual SE Tracker sheet."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    fy: int = Field(ge=2000, le=2100)
    activity: str = Field(min_length=1, max_length=300)
    planned_months: list[int] = Field(default_factory=list, alias="plannedMonths")
    done_months: list[int] = Field(default_factory=list, alias="doneMonths")


class SiteImportIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    kind: Literal["environment", "social", "databook"]
    file_name: str = Field(alias="fileName", min_length=1, max_length=300)
    file_key: str | None = Field(default=None, alias="fileKey", max_length=600)
    overwrite: bool = False
    months: list[ImportMonthIn] = Field(default_factory=list, max_length=600)
    events: list[ImportEventIn] = Field(default_factory=list, max_length=5000)
    inspection: ImportInspectionIn | None = None
    se_plan: list[ImportSePlanIn] = Field(
        default_factory=list, alias="sePlan", max_length=200
    )
