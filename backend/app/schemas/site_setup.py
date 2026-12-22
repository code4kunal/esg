"""Request bodies for ESG setup (site types, compliance library) and site
onboarding. JSON is camelCase to match the frontend's types in
src/lib/esg-sites.ts one-to-one; Python attributes stay snake_case."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

# A site team role key from Setup -> Team roles (esg_team_roles.key).
TeamRole = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{1,40}$")]
SiteStage = Literal["construction", "operational"]
ItemScope = Literal["site", "company"]
RequiredFrom = Literal["onboarding", "cod"]
# Earlier ESMS lifecycle: Environment / Labour / OH&S branches; General = company & site documents.
Branch = Literal["environment", "labour", "ohs", "general"]
ComplianceType = Literal["permit", "compliance", "monitoring"]
DocType = Literal[
    "certificate",
    "application",
    "acknowledgement",
    "fee_receipt",
    "inspection_report",
    "other",
]

NonBlank = Field(min_length=1, max_length=300)


class CamelModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid"
    )

    @field_validator("*", mode="before")
    @classmethod
    def _strip(cls, v):
        return v.strip() if isinstance(v, str) else v


# ------------------------------- masters ----------------------------------


class SiteTypeIn(CamelModel):
    label: str = NonBlank
    description: str = ""
    assessment_path: str = ""
    active: bool = True


class SiteTypePatch(CamelModel):
    label: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    assessment_path: str | None = None
    active: bool | None = None


class CategoryIn(CamelModel):
    name: str = NonBlank
    branch: Branch = "general"
    active: bool = True


class CategoryPatch(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=300)
    branch: Branch | None = None
    active: bool | None = None


class SubcategoryIn(CamelModel):
    category_id: uuid.UUID
    name: str = NonBlank
    active: bool = True


class SubcategoryPatch(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=300)
    category_id: uuid.UUID | None = None
    active: bool | None = None


class ItemIn(CamelModel):
    subcategory_id: uuid.UUID
    name: str = NonBlank
    authority: str = ""
    scope: ItemScope = "site"
    site_type_ids: list[uuid.UUID] = []
    required_from: RequiredFrom = "onboarding"
    has_expiry: bool = True
    validity_months: int | None = Field(default=None, gt=0, le=600)
    lead_days: int = Field(default=90, ge=0, le=3650)
    owner_role: TeamRole = "site_manager"
    doc_required: bool = True
    mandatory: bool = True
    active: bool = True
    # None = the category's branch.
    branch: Branch | None = None
    compliance_type: ComplianceType = "permit"
    # Company items: the company types it applies to; empty = all companies.
    company_type_ids: list[uuid.UUID] = []
    # A reference document ("Relevant documents"): no expiry, no renewal.
    reference: bool = False
    # Not stored: also add the item to existing sites / companies that match
    # now (False = only sites and companies onboarded from now on).
    push_to_existing: bool = True

    @model_validator(mode="after")
    def _shape(self):
        if self.scope == "company":
            self.site_type_ids = []  # company items are not mapped to site types
        else:
            self.company_type_ids = []  # site items are not mapped to company types
        if self.reference:
            self.has_expiry = False
        if not self.has_expiry:
            self.validity_months = None
        return self


class ItemActivePatch(CamelModel):
    active: bool
    # On switching an item back on: also add it to existing matching holders.
    push_to_existing: bool = True


# ----------------------------- company documents ----------------------------


class CompanyTypeIn(CamelModel):
    label: str = NonBlank
    description: str = ""
    active: bool = True


class CompanyTypePatch(CamelModel):
    label: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = None
    sort: int | None = None
    active: bool | None = None


class CompanyProfilePatch(CamelModel):
    """A company's type (entity = SiteOps company id or 'org:<id>')."""

    entity_id: str = NonBlank
    company_type_id: uuid.UUID


class CompanyManualItemIn(CamelModel):
    """Add a company-level library item to one company (outside its rules)."""

    entity_id: str = NonBlank
    item_id: uuid.UUID


class CustomItemIn(CamelModel):
    """A one-off document for exactly one site or one company; it is not added
    to the Setup library and no other holder gets it."""

    site_id: uuid.UUID | None = None
    entity_id: str | None = Field(default=None, min_length=1, max_length=300)
    subcategory_id: uuid.UUID
    name: str = NonBlank
    authority: str = ""
    has_expiry: bool = True
    validity_months: int | None = Field(default=None, gt=0, le=600)
    lead_days: int = Field(default=90, ge=0, le=3650)
    owner_role: TeamRole = "esg"
    doc_required: bool = True
    reference: bool = False
    compliance_type: ComplianceType = "permit"

    @model_validator(mode="after")
    def _shape(self):
        if (self.site_id is None) == (self.entity_id is None):
            raise ValueError("give exactly one of siteId or entityId")
        if self.reference:
            self.has_expiry = False
        if not self.has_expiry:
            self.validity_months = None
        return self


# -------------------------------- sites -----------------------------------


class TeamMember(CamelModel):
    id: str = NonBlank  # SiteOps user id
    name: str = ""


class OnboardSiteIn(CamelModel):
    siteops_id: str = NonBlank
    siteops_code: str = ""
    name: str = NonBlank
    location: str | None = None
    project_ref: str | None = None
    project_name: str | None = None
    entity_id: str = (
        NonBlank  # SiteOps company id (Organisation → Company → Project → Site)
    )
    company_name: str | None = None
    # SiteOps organisation (the parent company). When set, it also gets a
    # company-level checklist — the "Group" holder. Must differ from entity_id.
    organisation_ref: str | None = None
    organisation_name: str | None = None
    site_type_id: uuid.UUID  # the MAIN type: decides the lifecycle path
    # further types (e.g. Brownfield + Greenfield); the checklist covers all
    also_site_type_ids: list[uuid.UUID] = []
    stage: SiteStage
    cod_date: date | None = None
    team: dict[TeamRole, TeamMember]
    na_reasons: dict[uuid.UUID, str] = {}
    extra_item_ids: list[uuid.UUID] = []
    # The type's legal items the user ticked. None = the old behaviour (every
    # mapped item is added); a list = only these; the rest are left off the
    # checklist (no reason needed) and can be added later from the site page.
    selected_item_ids: list[uuid.UUID] | None = None

    @model_validator(mode="after")
    def _rules(self):
        if self.stage == "construction" and self.cod_date is None:
            raise ValueError("codDate is required while the site is under construction")
        if "esg" not in self.team:
            raise ValueError("an ESG owner (team.esg) is required")
        for item_id, reason in self.na_reasons.items():
            if not reason.strip():
                raise ValueError(
                    f"a reason is required to mark item {item_id} not applicable"
                )
        return self


class SiteStagePatch(CamelModel):
    stage: SiteStage
    cod_date: date | None = None


class SiteTeamPatch(CamelModel):
    """Change who holds one role in a site's team. member None = nobody (only
    for a role that is not required)."""

    role: TeamRole
    member: TeamMember | None = None


class NotApplicableIn(CamelModel):
    reason: str = NonBlank


class ManualItemIn(CamelModel):
    item_id: uuid.UUID


class OwnerPatch(CamelModel):
    owner: TeamMember


# ------------------------------ documents ---------------------------------


class UploadIn(CamelModel):
    doc_type: DocType
    file_name: str = NonBlank
    file_size: str = ""
    ref_no: str = ""
    issue_date: date
    expiry_date: date | None = None
    storage_key: str | None = None

    @model_validator(mode="after")
    def _dates(self):
        if self.expiry_date is not None and self.expiry_date < self.issue_date:
            raise ValueError("expiryDate cannot be before issueDate")
        return self


class ReasonIn(CamelModel):
    reason: str = NonBlank


class TeamRoleIn(CamelModel):
    label: str = Field(min_length=1, max_length=80)
    required: bool = False


class TeamRolePatch(CamelModel):
    label: str | None = Field(default=None, min_length=1, max_length=80)
    required: bool | None = None
    sort: int | None = None
    active: bool | None = None
