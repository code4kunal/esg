"""Request bodies for monitoring per site (app/routers/site_monitoring.py)."""

from __future__ import annotations

import datetime as dt
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

NonNeg = Field(default=None, ge=0)
Register = Literal[
    "hazardous_waste",
    "solid_waste",
    "hazardous_material",
    "grievance",
    "incident",
    "ppe",
    "first_aid",
    "fire_extinguisher",
    "stakeholder",
    "mom",
]


class MonthIn(BaseModel):
    """One month of the site data book (6B). Omitted figures stay empty."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    vehicle_count: int | None = Field(default=None, ge=0, alias="vehicleCount")
    run_km: float | None = Field(default=None, ge=0, alias="runKm")
    energy_kwh: float | None = Field(default=None, ge=0, alias="energyKwh")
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
    notes: str | None = Field(default=None, max_length=4000)
    submit: bool = False


class FactorIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: float = Field(gt=0)
    note: str | None = Field(default=None, max_length=500)


class EventIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    register: Register
    event_date: dt.date = Field(alias="eventDate")
    category: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    quantity: float | None = NonNeg
    unit: str | None = Field(default=None, max_length=40)
    person: str | None = Field(default=None, max_length=200)
    action_taken: str | None = Field(default=None, alias="actionTaken", max_length=4000)
    # Extra fields of the register form (department, channel, location…).
    details: dict[str, str] = Field(default_factory=dict)
    next_due: dt.date | None = Field(default=None, alias="nextDue")


class EventPatch(BaseModel):
    """Close / reopen a grievance or incident, record the action taken, or link
    it to a monitoring finding in the risk register."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    status: Literal["open", "closed"] | None = None
    closed_on: dt.date | None = Field(default=None, alias="closedOn")
    action_taken: str | None = Field(default=None, alias="actionTaken", max_length=4000)
    finding_id: uuid.UUID | None = Field(default=None, alias="findingId")
    details: dict[str, str] | None = None
    next_due: dt.date | None = Field(default=None, alias="nextDue")


class ChecklistItem(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    key: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=300)
    category: str = Field(min_length=1, max_length=120)
    result: Literal["yes", "no", "na"]
    remark: str | None = Field(default=None, max_length=2000)
    risk: Literal["low", "medium", "high"] | None = None
    # PS area for the finding a failed item raises (default by category).
    ps_area: Literal["PS1", "PS2", "PS3", "PS4", "PS5", "PS6", "PS7", "PS8"] | None = (
        Field(default=None, alias="psArea")
    )
    corrective_action: str | None = Field(
        default=None, alias="correctiveAction", max_length=2000
    )


class InspectionIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    inspected_on: dt.date = Field(alias="inspectedOn")
    inspector_name: str = Field(alias="inspectorName", min_length=1, max_length=200)
    checklist: list[ChecklistItem] = Field(min_length=1, max_length=200)
    observations: str | None = Field(default=None, max_length=4000)
    document_name: str | None = Field(default=None, alias="documentName", max_length=300)
    document_key: str | None = Field(default=None, alias="documentKey", max_length=600)


class ResidualIn(BaseModel):
    """Residual likelihood × severity, set at the "risk reduced?" review."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    residual_likelihood: int = Field(ge=1, le=5, alias="residualLikelihood")
    residual_severity: int = Field(ge=1, le=5, alias="residualSeverity")


class ProfileIn(BaseModel):
    """Project details per site (TMPL-ESG "Emission Factors → Project mapping")."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    data_book_code: str | None = Field(default=None, alias="dataBookCode", max_length=60)
    segment: Literal["B2B", "B2G"] | None = None
    vehicle_type: Literal["e_bus", "e_truck"] | None = Field(default=None, alias="vehicleType")
    state: str | None = Field(default=None, max_length=80)
    city_tier: Literal["tier_1", "tier_2", "tier_3"] | None = Field(default=None, alias="cityTier")
    grid_region: Literal["western", "north_eastern", "other"] | None = Field(
        default=None, alias="gridRegion"
    )
    assumed_kwh_per_vehicle: float | None = Field(
        default=None, gt=0, alias="assumedKwhPerVehicle"
    )
    location_note: str | None = Field(default=None, alias="locationNote", max_length=500)
    client: str | None = Field(default=None, max_length=200)


class SettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    grid_method: Literal["all_india", "regional"] = Field(alias="gridMethod")


class ImportRow(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    period: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    vehicle_count: int | None = Field(default=None, ge=0, alias="vehicleCount")
    run_km: float | None = Field(default=None, ge=0, alias="runKm")
    energy_kwh: float | None = Field(default=None, ge=0, alias="energyKwh")
    energy_estimated: bool = Field(default=False, alias="energyEstimated")
    passenger_count: int | None = Field(default=None, ge=0, alias="passengerCount")
    tonnage_mt: float | None = Field(default=None, ge=0, alias="tonnageMt")
    teu_count: float | None = Field(default=None, ge=0, alias="teuCount")


class ImportIn(BaseModel):
    """Months from the TMPL-ESG workbook (parsed in the browser). Imported
    months are saved as submitted; months already submitted are skipped unless
    overwrite is set."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    rows: list[ImportRow] = Field(min_length=1, max_length=600)
    overwrite: bool = False
    source_name: str | None = Field(default=None, alias="sourceName", max_length=300)


class SePlanIn(BaseModel):
    """One activity of the annual stakeholder engagement tracker."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    site_id: uuid.UUID = Field(alias="siteId")
    fy: int = Field(ge=2000, le=2100)
    activity: str = Field(min_length=1, max_length=300)
    planned_months: list[int] = Field(default_factory=list, alias="plannedMonths")
    done_months: list[int] = Field(default_factory=list, alias="doneMonths")
    notes: str | None = Field(default=None, max_length=2000)
