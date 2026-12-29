/**
 * Site onboarding + compliance library — UI-only store (mock, browser-persisted).
 *
 * Shapes mirror the planned database tables one-to-one (site_types,
 * compliance_categories, compliance_subcategories, compliance_items,
 * compliance_item_site_types, sites, site_compliances, compliance_documents),
 * so swapping this hook for API calls later changes the data source, not the
 * screens.
 *
 * Three layers, kept apart on purpose:
 *  - Masters  (site types, categories, sub-categories, items) — what SHOULD exist.
 *  - Records  (sites, site compliances)                        — what DOES exist.
 *  - Documents (versioned files on a site compliance)          — the proof.
 *
 * Status is always derived from the documents, never stored.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ESG_GROUP, ESG_TODAY, PEOPLE, RECORDS, daysUntil } from "./esg-data";
import { ESG_DATA_SOURCE } from "./esg-api";

/**
 * "Today" for status, due dates and escalation. Real data (ESG backend) uses the
 * real date; sample data (local mode, or the fallback when the backend can't be
 * reached) keeps the fixed demo date it was written around (ESG_TODAY).
 */
let sampleClock = ESG_DATA_SOURCE !== "api";
/** Set by useSitesWorkflow: true while sample data is shown (e.g. backend unreachable). */
export function setSitesSampleClock(on: boolean) {
  sampleClock = on;
}
export const sitesToday = (): Date => (sampleClock ? ESG_TODAY : new Date());

/** Whole days from `iso` (YYYY-MM-DD…) to today; negative if `iso` is later. */
export const daysSince = (iso: string, today = sitesToday()): number =>
  Math.floor(
    (today.getTime() - new Date(`${iso.slice(0, 10)}T00:00:00+05:30`).getTime()) / 86_400_000,
  );

/* --------------------------------- masters -------------------------------- */

export type SiteType = {
  id: string;
  label: string;
  description: string;
  active: boolean;
  /** API mode: stable key ("greenfield") and assessment path ("ESIA → ESMP"). */
  key?: string;
  assessmentPath?: string;
};

/**
 * Branches of the earlier ESMS lifecycle (LifecyclePanel): after ESAP / ESMP
 * the work splits into Environment, Labour and OH&S, each with Permits /
 * Compliance / Monitoring. "General" = company & site documents (corporate,
 * land) checked at onboarding. Agreed with the user 2026-11-27.
 */
export type Branch = "environment" | "labour" | "ohs" | "general";
export type ComplianceType = "permit" | "compliance" | "monitoring";

export const BRANCHES: { key: Branch; label: string; short: string; color: string }[] = [
  { key: "environment", label: "Environment", short: "Env", color: "var(--color-success)" },
  { key: "labour", label: "Labour", short: "Labour", color: "var(--color-warning)" },
  { key: "ohs", label: "OH&S", short: "OH&S", color: "var(--color-destructive)" },
  {
    key: "general",
    label: "General (company & site)",
    short: "General",
    color: "var(--color-muted-foreground)",
  },
];
export const branchLabel = (b: Branch) => BRANCHES.find((x) => x.key === b)?.label ?? b;

export const COMPLIANCE_TYPES: { key: ComplianceType; label: string }[] = [
  { key: "permit", label: "Permit / licence" },
  { key: "compliance", label: "Legal / certification" },
  { key: "monitoring", label: "Monitoring / periodic return" },
];
export const complianceTypeLabel = (t?: ComplianceType) =>
  COMPLIANCE_TYPES.find((x) => x.key === (t ?? "permit"))?.label ?? "Permit / licence";

export type ComplianceCategory = {
  id: string;
  name: string;
  order: number;
  active: boolean;
  /** Default branch of the category's items. */
  branch?: Branch;
};

export type ComplianceSubcategory = {
  id: string;
  categoryId: string;
  name: string;
  order: number;
  active: boolean;
};

/** Who on the site team owns an item by default. */
/**
 * A site team role key. The roles come from Setup → Team roles (API:
 * state.teamRoles); "esg" (ESG owner) is always there and required.
 */
export type TeamRole = string;

export type TeamRoleDef = {
  key: TeamRole;
  label: string;
  required: boolean;
  sort: number;
  active: boolean;
  /** ESG owner: always required, cannot be switched off. */
  system: boolean;
};

/** The default roles (local sample mode, or before the API answers). */
export const TEAM_ROLES: TeamRoleDef[] = [
  {
    key: "site_manager",
    label: "Site manager",
    required: true,
    sort: 10,
    active: true,
    system: false,
  },
  {
    key: "project_manager",
    label: "Project manager",
    required: false,
    sort: 20,
    active: true,
    system: false,
  },
  { key: "hse", label: "HSE officer", required: false, sort: 30, active: true, system: false },
  { key: "esg", label: "ESG owner", required: true, sort: 40, active: true, system: true },
  {
    key: "legal",
    label: "Legal / company secretary",
    required: false,
    sort: 50,
    active: true,
    system: false,
  },
];

/** Every team role (active and switched off), in Setup order. */
export const allTeamRoles = (s: Pick<SitesState, "teamRoles">): TeamRoleDef[] =>
  [...(s.teamRoles?.length ? s.teamRoles : TEAM_ROLES)].sort(
    (a, b) => a.sort - b.sort || a.label.localeCompare(b.label),
  );

/** The roles a site team is made of now (active only). */
export const teamRolesOf = (s: Pick<SitesState, "teamRoles">): TeamRoleDef[] =>
  allTeamRoles(s).filter((r) => r.active);

export const teamRoleLabel = (r: TeamRole, roles: TeamRoleDef[] = TEAM_ROLES) =>
  roles.find((x) => x.key === r)?.label ?? TEAM_ROLES.find((x) => x.key === r)?.label ?? r;

/** Site lifecycle stage. An item "required from COD" is upcoming before it. */
export type SiteStage = "construction" | "operational";
export type RequiredFrom = "onboarding" | "cod";

export type ItemScope = "site" | "company";

export type ComplianceItem = {
  id: string;
  subcategoryId: string;
  name: string;
  authority: string;
  scope: ItemScope;
  /** Site types this item applies to. Ignored for company scope. */
  siteTypeIds: string[];
  requiredFrom: RequiredFrom;
  hasExpiry: boolean;
  validityMonths?: number;
  leadDays: number;
  ownerRole: TeamRole;
  docRequired: boolean;
  mandatory: boolean;
  active: boolean;
  /** Overrides the category's branch (e.g. ISO 14001 → Environment). */
  branch?: Branch | null;
  complianceType?: ComplianceType;
  /** Company items: the company types it applies to; empty / absent = all companies. */
  companyTypeIds?: string[];
  /** A reference document ("Relevant documents"): no expiry, no renewal. */
  reference?: boolean;
  /** Set on a custom one-off document: the one site it exists for. Not in the library. */
  customSiteId?: string;
  /** Set on a custom one-off document: the one company it exists for. Not in the library. */
  customEntityId?: string;
};

/** Setup → Company types: which kind of company a company-level item applies to. */
export type CompanyType = {
  id: string;
  key: string;
  label: string;
  description: string;
  sort: number;
  active: boolean;
};

/** The defaults (local sample mode, or before the API answers). Same keys as the backend. */
export const DEFAULT_COMPANY_TYPES: CompanyType[] = [
  {
    id: "ct-operating",
    key: "operating",
    label: "Operating company / SPV",
    description: "Runs projects and sites (default for every company)",
    sort: 10,
    active: true,
  },
  {
    id: "ct-group",
    key: "group",
    label: "Holding / Group",
    description: "The parent organisation above the operating companies",
    sort: 20,
    active: true,
  },
];

/** A one-off document for one site or one company (not added to the library). */
export type CustomItemDraft = {
  subcategoryId: string;
  name: string;
  authority?: string;
  hasExpiry: boolean;
  validityMonths?: number;
  leadDays?: number;
  ownerRole: TeamRole;
  docRequired?: boolean;
  reference: boolean;
  complianceType?: ComplianceType;
};

export type DocType =
  "certificate" | "application" | "acknowledgement" | "fee_receipt" | "inspection_report" | "other";

export const DOC_TYPES: { key: DocType; label: string }[] = [
  { key: "certificate", label: "Certificate / licence" },
  { key: "application", label: "Application" },
  { key: "acknowledgement", label: "Acknowledgement" },
  { key: "fee_receipt", label: "Fee receipt" },
  { key: "inspection_report", label: "Inspection report" },
  { key: "other", label: "Other" },
];

export const docTypeLabel = (d: DocType) => DOC_TYPES.find((x) => x.key === d)?.label ?? d;

/* --------------------------------- records -------------------------------- */

/**
 * An ESG site profile. The site itself lives in SiteOps; ESG stores only the
 * link (siteopsId) plus what SiteOps does not hold: type, stage, COD, team.
 * name / siteopsCode / location / projectName are a display snapshot taken
 * from SiteOps when the site was added — SiteOps stays the source of truth.
 */
export type Site = {
  id: string;
  siteopsId: string;
  siteopsCode: string;
  name: string;
  location?: string;
  projectName?: string;
  /** SiteOps company id (the legal entity) — company-level compliances are held per company. */
  entityId: string;
  /** From the SiteOps tree (Organisation → Company → Project → Site). */
  companyName?: string;
  /** "org:<id>" — the SiteOps organisation (parent company); holds the Group checklist. */
  organisationRef?: string;
  organisationName?: string;
  /** The MAIN type: decides the lifecycle path (ESIA → ESMP or ESDD → ESAP). */
  siteTypeId: string;
  /** Further types (e.g. Greenfield + Brownfield); the checklist covers all of them. */
  alsoSiteTypeIds?: string[];
  stage: SiteStage;
  codDate?: string;
  team: Partial<Record<TeamRole, string>>; // role -> person id
  /** role -> display name (API mode; SiteOps users are not in the mock PEOPLE list). */
  teamNames?: Partial<Record<TeamRole, string>>;
  onboardedOn: string;
  active: boolean;
};

export type Applicability = "applicable" | "not_applicable" | "added_manually";

/** One row of a site's (or company's) checklist. Exactly one of siteId / entityId is the holder. */
export type SiteCompliance = {
  id: string;
  itemId: string;
  siteId?: string;
  entityId: string; // always set: the site's entity, or the company itself
  applicability: Applicability;
  naReason?: string;
  ownerId: string;
  /** Display name snapshot (API mode). */
  ownerName?: string;
};

export type ReviewStatus = "pending" | "verified" | "rejected";

export type ComplianceDocument = {
  id: string;
  siteComplianceId: string;
  version: number;
  docType: DocType;
  fileName: string;
  fileSize: string;
  /** API mode: the file itself is stored (open via /compliance-documents/{id}/download). */
  hasFile?: boolean;
  refNo: string;
  issueDate: string;
  expiryDate?: string;
  uploadedBy: string;
  /** Display name snapshot (API mode). */
  uploadedByName?: string;
  uploadedAt: string;
  reviewStatus: ReviewStatus;
  /** Marked reviewed (still pending): accept / reject are unlocked. */
  checkedBy?: string | null;
  checkedByName?: string | null;
  checkedAt?: string | null;
  reviewNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  withdrawn?: { reason: string; by: string; on: string };
};

/* --------------------------------- status --------------------------------- */

export type ComplianceStatus =
  "missing" | "upcoming" | "review" | "rejected" | "valid" | "expiring" | "expired" | "na";

export const STATUS_META: Record<
  ComplianceStatus,
  { label: string; color: string; order: number; hint: string }
> = {
  expired: {
    label: "Expired",
    color: "var(--color-destructive)",
    order: 0,
    hint: "The document in force has passed its expiry date.",
  },
  missing: {
    label: "Not uploaded",
    color: "var(--color-destructive)",
    order: 1,
    hint: "Needed now, but no document has been uploaded yet.",
  },
  rejected: {
    label: "Rejected",
    color: "var(--color-destructive)",
    order: 2,
    hint: "The last upload was rejected by the reviewer — upload a corrected one.",
  },
  expiring: {
    label: "Expiring soon",
    color: "var(--color-warning)",
    order: 3,
    hint: "Valid today, but inside its renewal reminder window.",
  },
  review: {
    label: "Waiting for review",
    color: "var(--color-primary)",
    order: 4,
    hint: "Uploaded — the ESG team still has to verify it.",
  },
  upcoming: {
    label: "Not due yet",
    color: "var(--color-muted-foreground)",
    order: 5,
    hint: "Only needed once the site goes live (COD).",
  },
  valid: {
    label: "Valid",
    color: "var(--color-success)",
    order: 6,
    hint: "A verified document is in force.",
  },
  na: {
    label: "Not applicable",
    color: "var(--color-muted-foreground)",
    order: 7,
    hint: "Marked as not needed for this site, with a reason.",
  },
};

/** Statuses that need someone to act now. */
export const ACTION_STATUSES: ComplianceStatus[] = ["expired", "missing", "rejected"];

/** The branch an item belongs to: its own override, else its category's. */
export function itemBranch(
  state: Pick<SitesState, "categories" | "subcategories">,
  item: ComplianceItem,
): Branch {
  if (item.branch) return item.branch;
  const sub = state.subcategories.find((s) => s.id === item.subcategoryId);
  return state.categories.find((c) => c.id === sub?.categoryId)?.branch ?? "general";
}

export type ComplianceView = {
  sc: SiteCompliance;
  item: ComplianceItem;
  status: ComplianceStatus;
  /** Latest verified, not withdrawn — the version in force. */
  effective?: ComplianceDocument;
  /** Newest live version, whatever its review state. */
  latest?: ComplianceDocument;
  /** A newer version awaits review while an older one is still in force. */
  renewalPending: boolean;
  daysLeft?: number;
  versions: ComplianceDocument[];
};

/* ---------------------------------- state --------------------------------- */

export type SitesState = {
  /** Setup → Team roles (API). Absent in local sample mode: TEAM_ROLES apply. */
  teamRoles?: TeamRoleDef[];
  siteTypes: SiteType[];
  categories: ComplianceCategory[];
  subcategories: ComplianceSubcategory[];
  items: ComplianceItem[];
  sites: Site[];
  siteCompliances: SiteCompliance[];
  documents: ComplianceDocument[];
  /** Setup → Company types (API). Absent in local sample mode: DEFAULT_COMPANY_TYPES. */
  companyTypes?: CompanyType[];
  /** Company ref → company type id, for companies whose type was set by hand. */
  companyProfiles?: Record<string, string>;
};

const STORAGE_KEY = "esg_sites_v2"; // v2: sites link to SiteOps (siteopsId)
const todayIso = () => ESG_TODAY.toISOString().slice(0, 10);
let seq = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}`;
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/* ---------------------------------- seed ---------------------------------- */
// DRAFT starting library — applicability must be confirmed against the
// compliance team's register before the real seed is written.

const SEED_SITE_TYPES: SiteType[] = [
  {
    id: "brownfield",
    label: "Brownfield",
    description: "Existing site taken over or converted. Runs ESDD → ESAP.",
    active: true,
  },
  {
    id: "greenfield",
    label: "Greenfield",
    description: "New site built from scratch. Runs ESIA → ESMP.",
    active: true,
  },
];

const SEED_CATEGORIES: ComplianceCategory[] = [
  { id: "cat-corporate", name: "Corporate & Statutory", order: 1, active: true },
  { id: "cat-environment", name: "Environmental", order: 2, active: true },
  { id: "cat-fire", name: "Fire & Safety", order: 3, active: true },
  { id: "cat-land", name: "Land & Building", order: 4, active: true },
  { id: "cat-labour", name: "Labour", order: 5, active: true },
  { id: "cat-cert", name: "Certifications", order: 6, active: true },
];

const SEED_SUBCATEGORIES: ComplianceSubcategory[] = [
  { id: "sub-incorp", categoryId: "cat-corporate", name: "Incorporation", order: 1, active: true },
  {
    id: "sub-filings",
    categoryId: "cat-corporate",
    name: "Annual filings",
    order: 2,
    active: true,
  },
  { id: "sub-consents", categoryId: "cat-environment", name: "Consents", order: 1, active: true },
  { id: "sub-water", categoryId: "cat-environment", name: "Water", order: 2, active: true },
  { id: "sub-waste", categoryId: "cat-environment", name: "Waste", order: 3, active: true },
  { id: "sub-assess", categoryId: "cat-environment", name: "Assessment", order: 4, active: true },
  { id: "sub-fire", categoryId: "cat-fire", name: "Fire", order: 1, active: true },
  { id: "sub-factory", categoryId: "cat-fire", name: "Factory", order: 2, active: true },
  { id: "sub-approvals", categoryId: "cat-land", name: "Approvals", order: 1, active: true },
  { id: "sub-title", categoryId: "cat-land", name: "Title", order: 2, active: true },
  {
    id: "sub-construction",
    categoryId: "cat-labour",
    name: "Construction",
    order: 1,
    active: true,
  },
  {
    id: "sub-establishment",
    categoryId: "cat-labour",
    name: "Establishment",
    order: 2,
    active: true,
  },
  { id: "sub-iso", categoryId: "cat-cert", name: "ISO", order: 1, active: true },
];

const BOTH = ["brownfield", "greenfield"];
const item = (
  id: string,
  subcategoryId: string,
  name: string,
  authority: string,
  o: Partial<ComplianceItem>,
): ComplianceItem => ({
  id,
  subcategoryId,
  name,
  authority,
  scope: "site",
  siteTypeIds: BOTH,
  requiredFrom: "onboarding",
  hasExpiry: true,
  validityMonths: 12,
  leadDays: 90,
  ownerRole: "site_manager",
  docRequired: true,
  mandatory: true,
  active: true,
  ...o,
});

const SEED_ITEMS: ComplianceItem[] = [
  item("it-incorporation", "sub-incorp", "Certificate of Incorporation", "Registrar of Companies", {
    scope: "company",
    siteTypeIds: [],
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "legal",
  }),
  item("it-moa", "sub-incorp", "MOA / AOA", "Registrar of Companies", {
    scope: "company",
    siteTypeIds: [],
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "legal",
  }),
  item("it-roc", "sub-filings", "ROC Annual Filing", "Registrar of Companies", {
    scope: "company",
    siteTypeIds: [],
    ownerRole: "legal",
  }),
  item("it-cte", "sub-consents", "Consent to Establish (CTE)", "State Pollution Control Board", {
    siteTypeIds: ["greenfield"],
    validityMonths: 60,
    ownerRole: "esg",
  }),
  item("it-cto", "sub-consents", "Consent to Operate (CTO)", "State Pollution Control Board", {
    requiredFrom: "cod",
    validityMonths: 60,
    leadDays: 180,
    ownerRole: "esg",
  }),
  item("it-pcc", "sub-consents", "PCC Consent", "Pollution Control Committee", {
    requiredFrom: "cod",
    leadDays: 60,
    ownerRole: "esg",
  }),
  item("it-stp", "sub-water", "STP Compliance Certificate", "State Pollution Control Board", {
    requiredFrom: "cod",
    leadDays: 45,
  }),
  item("it-etp", "sub-water", "ETP Consent", "State Pollution Control Board", {
    requiredFrom: "cod",
    leadDays: 45,
  }),
  item("it-swm", "sub-waste", "SWM Authorisation", "Municipal Corporation", {
    requiredFrom: "cod",
    leadDays: 60,
    ownerRole: "esg",
  }),
  item(
    "it-battery",
    "sub-waste",
    "Battery Disposal Authorisation",
    "State Pollution Control Board",
    {
      requiredFrom: "cod",
      leadDays: 60,
      ownerRole: "esg",
    },
  ),
  item("it-esdd", "sub-assess", "ESDD report", "Internal / lender", {
    siteTypeIds: ["brownfield"],
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "esg",
  }),
  item("it-esia", "sub-assess", "ESIA report", "Internal / lender", {
    siteTypeIds: ["greenfield"],
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "esg",
  }),
  item("it-fire-noc", "sub-fire", "Fire NOC", "Fire & Emergency Services", {
    requiredFrom: "cod",
    leadDays: 180,
    ownerRole: "hse",
  }),
  item(
    "it-factory",
    "sub-factory",
    "Factory Licence",
    "Directorate of Industrial Safety & Health",
    {
      requiredFrom: "cod",
      ownerRole: "hse",
    },
  ),
  item("it-building-plan", "sub-approvals", "Building plan approval", "Municipal Corporation", {
    siteTypeIds: ["greenfield"],
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "project_manager",
  }),
  item("it-occupancy", "sub-approvals", "Occupancy certificate", "Municipal Corporation", {
    siteTypeIds: ["greenfield"],
    requiredFrom: "cod",
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "project_manager",
  }),
  item("it-title", "sub-title", "Lease / title deed", "Sub-registrar", {
    hasExpiry: false,
    validityMonths: undefined,
    leadDays: 0,
    ownerRole: "legal",
  }),
  item("it-bocw", "sub-construction", "BOCW registration", "Labour Department", {
    siteTypeIds: ["greenfield"],
    ownerRole: "project_manager",
  }),
  item("it-coe", "sub-establishment", "COE — Certificate of Establishment", "Labour Department", {
    ownerRole: "site_manager",
  }),
  item("it-trade", "sub-establishment", "Trade Licence", "Municipal Corporation", {}),
  item("it-mtwa", "sub-establishment", "MTWA Registration", "Labour Department", {
    requiredFrom: "cod",
    leadDays: 180,
    ownerRole: "esg",
  }),
  item("it-iso14001", "sub-iso", "ISO 14001 (Environment)", "Certification body", {
    requiredFrom: "cod",
    validityMonths: 36,
    ownerRole: "esg",
  }),
  item("it-iso45001", "sub-iso", "ISO 45001 (Health & Safety)", "Certification body", {
    requiredFrom: "cod",
    validityMonths: 36,
    ownerRole: "esg",
  }),
  item("it-iso9001", "sub-iso", "ISO 9001 (Quality)", "Certification body", {
    requiredFrom: "cod",
    validityMonths: 36,
    ownerRole: "esg",
    mandatory: false,
  }),
];

/** Today's compliance type keys → the new library items, for migrating the mock records. */
const LEGACY_TYPE_TO_ITEM: Record<string, string> = {
  incorporation: "it-incorporation",
  "roc-filing": "it-roc",
  "moa-aoa": "it-moa",
  cto: "it-mtwa", // labelled "MTWA Registration" in the old master
  coe: "it-coe",
  "trade-licence": "it-trade",
  "factory-license": "it-factory",
  "fire-noc": "it-fire-noc",
  swm: "it-swm",
  stp: "it-stp",
  etp: "it-etp",
  pcc: "it-pcc",
  "iso-14001": "it-iso14001",
  "iso-45001": "it-iso45001",
  "iso-9001": "it-iso9001",
  "battery-disposal": "it-battery",
};

const SEED_SITES: Site[] = [
  {
    id: "bhayandar",
    entityId: "mbmt",
    name: "Bhayandar Depot",
    siteTypeId: "brownfield",
    stage: "operational",
    siteopsId: "sample-bhayandar",
    siteopsCode: "BHY-01",
    location: "Mira-Bhayandar, Maharashtra",
    projectName: "MBMT",
    codDate: "2023-04-01",
    team: {
      site_manager: "rohan",
      project_manager: "arjun",
      hse: "prakash",
      esg: "priya",
      legal: "sunil",
    },
    onboardedOn: "2026-07-01",
    active: true,
  },
  {
    id: "kashimira",
    entityId: "mbmt",
    name: "Kashimira Depot",
    siteTypeId: "brownfield",
    stage: "operational",
    siteopsId: "sample-kashimira",
    siteopsCode: "KSM-01",
    location: "Mira-Bhayandar, Maharashtra",
    projectName: "MBMT",
    codDate: "2023-09-15",
    team: {
      site_manager: "rohan",
      project_manager: "arjun",
      hse: "prakash",
      esg: "priya",
      legal: "sunil",
    },
    onboardedOn: "2026-07-01",
    active: true,
  },
  {
    id: "silvassa-depot",
    entityId: "silvassa",
    name: "Silvassa Depot",
    siteTypeId: "greenfield",
    stage: "operational",
    siteopsId: "sample-silvassa-depot",
    siteopsCode: "SLV-01",
    location: "Silvassa, Dadra & Nagar Haveli",
    projectName: "Silvassa",
    codDate: "2025-02-01",
    team: {
      site_manager: "amit",
      project_manager: "arjun",
      hse: "prakash",
      esg: "rahul",
      legal: "sunil",
    },
    onboardedOn: "2026-07-01",
    active: true,
  },
];

export const ENTITIES = ESG_GROUP.entities.map((e) => ({ id: e.id, name: e.name, short: e.short }));
export const entityName = (id: string) => ENTITIES.find((e) => e.id === id)?.short ?? id;
/**
 * Holder label for company-level compliances: a SiteOps company, or the SiteOps
 * organisation (the parent company) shown as "… (Group)". Falls back to the
 * sample entity list in local mode.
 */
export function companyLabel(state: Pick<SitesState, "sites">, id: string): string {
  if (id.startsWith("org:")) {
    const org = state.sites.find((x) => x.organisationRef === id)?.organisationName;
    return `${org ?? "Organisation"} (Group)`;
  }
  return state.sites.find((x) => x.entityId === id && x.companyName)?.companyName ?? entityName(id);
}

/**
 * Who holds company-level compliances: the organisation (Group) first, then
 * every company with at least one active ESG site. Mirrors SiteOps'
 * Organisation → Company → Project → Site.
 */
export function companiesInEsg(state: Pick<SitesState, "sites">): { id: string; name: string }[] {
  const groups = new Map<string, string>();
  const companies = new Map<string, string>();
  for (const x of state.sites) {
    if (!x.active) continue;
    if (x.organisationRef && !groups.has(x.organisationRef))
      groups.set(x.organisationRef, companyLabel(state, x.organisationRef));
    if (x.entityId && !companies.has(x.entityId))
      companies.set(x.entityId, companyLabel(state, x.entityId));
  }
  const sorted = (m: Map<string, string>) =>
    [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return [...sorted(groups), ...sorted(companies)];
}

export const personName = (id?: string) =>
  id ? (PEOPLE.find((p) => p.id === id)?.name ?? id) : "—";

/** A custom one-off document (exists for one site or company, not in the library). */
export const isCustomItem = (i: Pick<ComplianceItem, "customSiteId" | "customEntityId">) =>
  !!(i.customSiteId || i.customEntityId);

/** The Setup library: every item except custom one-off documents. */
export const libraryItems = (items: ComplianceItem[]) => items.filter((i) => !isCustomItem(i));

/** Every company type (active and switched off), in Setup order. */
export const companyTypesOf = (s: Pick<SitesState, "companyTypes">): CompanyType[] =>
  [...(s.companyTypes?.length ? s.companyTypes : DEFAULT_COMPANY_TYPES)].sort(
    (a, b) => a.sort - b.sort || a.label.localeCompare(b.label),
  );

/**
 * A company's type id: the one set by hand, else the default — 'group' for a
 * SiteOps organisation ("org:…"), 'operating' for every other company.
 * Same rule as the backend (_HOLDER_TYPE).
 */
export function companyTypeOf(
  s: Pick<SitesState, "companyTypes" | "companyProfiles">,
  holder: string,
): string | undefined {
  const set = s.companyProfiles?.[holder];
  if (set) return set;
  const key = holder.startsWith("org:") ? "group" : "operating";
  return companyTypesOf(s).find((t) => t.key === key)?.id;
}

/** Does company item `it` apply to a company of type `typeId`? No types = all companies. */
export const companyItemApplies = (it: ComplianceItem, typeId?: string) =>
  !it.companyTypeIds?.length || (!!typeId && it.companyTypeIds.includes(typeId));

/**
 * A row the holder still has, but which the library rules no longer give it
 * (the item was narrowed, or the site / company changed type). Rows are never
 * removed on their own — documents are evidence — so these are flagged for
 * someone to keep or mark not applicable. Added-by-hand and custom rows are
 * exceptions on purpose and never flagged.
 */
export function outsideRules(
  sc: SiteCompliance,
  item: ComplianceItem,
  state: Pick<SitesState, "sites" | "companyTypes" | "companyProfiles">,
): boolean {
  if (sc.applicability !== "applicable" || isCustomItem(item)) return false;
  if (sc.siteId) {
    const site = state.sites.find((x) => x.id === sc.siteId);
    if (!site) return false;
    const types = [site.siteTypeId, ...(site.alsoSiteTypeIds ?? [])];
    return !item.siteTypeIds.some((t) => types.includes(t));
  }
  return !companyItemApplies(item, companyTypeOf(state, sc.entityId));
}

export function applicableItems(
  items: ComplianceItem[],
  siteTypeId: string,
  alsoSiteTypeIds: string[] = [],
) {
  const types = [siteTypeId, ...alsoSiteTypeIds];
  return items.filter(
    (i) =>
      i.active &&
      i.scope === "site" &&
      !isCustomItem(i) &&
      i.siteTypeIds.some((t) => types.includes(t)),
  );
}

function ownerFor(item: ComplianceItem, team: Partial<Record<TeamRole, string>>) {
  return team[item.ownerRole] ?? team.esg ?? "priya";
}

/**
 * Holders of company-level compliances in local mode — same rule as the backend:
 * every company with an active ESG site, plus the organisation above it (the
 * "Group" parent), plus the sample entities. Owner: the earliest site team's
 * owner for that role, else its ESG owner.
 */
function companyHolders(s: SitesState): Map<string, Partial<Record<TeamRole, string>>> {
  const holders = new Map<string, Partial<Record<TeamRole, string>>>();
  for (const site of s.sites) {
    if (!site.active) continue;
    for (const ref of [site.entityId, site.organisationRef]) {
      if (ref && !holders.has(ref)) holders.set(ref, site.team);
    }
  }
  for (const e of ENTITIES) if (!holders.has(e.id)) holders.set(e.id, {});
  return holders;
}

/** Company-level rows that are missing for `items` (all holders, or just `only`). */
function missingCompanyRows(
  s: SitesState,
  items: ComplianceItem[],
  only?: Set<string>,
): SiteCompliance[] {
  const add: SiteCompliance[] = [];
  for (const [holder, team] of companyHolders(s)) {
    if (only && !only.has(holder)) continue;
    const typeId = companyTypeOf(s, holder);
    for (const it of items) {
      if (!it.active || it.scope !== "company" || isCustomItem(it)) continue;
      if (!companyItemApplies(it, typeId)) continue;
      if (
        s.siteCompliances.some((sc) => !sc.siteId && sc.entityId === holder && sc.itemId === it.id)
      )
        continue;
      add.push({
        id: newId("sc"),
        itemId: it.id,
        entityId: holder,
        applicability: "applicable",
        ownerId: team[it.ownerRole] ?? team.esg ?? "sunil",
      });
    }
  }
  return add;
}

function buildSeed(): SitesState {
  const siteCompliances: SiteCompliance[] = [];
  const documents: ComplianceDocument[] = [];

  for (const site of SEED_SITES) {
    for (const it of applicableItems(SEED_ITEMS, site.siteTypeId)) {
      siteCompliances.push({
        id: `sc-${site.id}-${it.id}`,
        itemId: it.id,
        siteId: site.id,
        entityId: site.entityId,
        applicability: "applicable",
        ownerId: ownerFor(it, site.team),
      });
    }
  }
  for (const e of ENTITIES) {
    for (const it of SEED_ITEMS.filter((i) => i.active && i.scope === "company")) {
      siteCompliances.push({
        id: `sc-${e.id}-${it.id}`,
        itemId: it.id,
        entityId: e.id,
        applicability: "applicable",
        ownerId: "sunil",
      });
    }
  }

  // Migrate today's mock records: each becomes version 1 (verified) on its checklist row.
  for (const r of RECORDS) {
    const itemId = LEGACY_TYPE_TO_ITEM[r.typeKey];
    if (!itemId) continue;
    const site = r.depotId ? SEED_SITES.find((s) => s.id === r.depotId) : undefined;
    let sc = siteCompliances.find(
      (x) =>
        x.itemId === itemId &&
        (site ? x.siteId === site.id : !x.siteId && x.entityId === r.entityId),
    );
    if (!sc) {
      // e.g. a site-type item held at company level (COE at HQ) — kept, marked as a manual addition.
      sc = {
        id: `sc-${site?.id ?? r.entityId}-${itemId}`,
        itemId,
        siteId: site?.id,
        entityId: r.entityId,
        applicability: "added_manually",
        ownerId: r.ownerId,
      };
      siteCompliances.push(sc);
    }
    sc.ownerId = r.ownerId;
    documents.push({
      id: `doc-${r.id}`,
      siteComplianceId: sc.id,
      version: 1,
      docType: "certificate",
      fileName: r.doc.name,
      fileSize: r.doc.size,
      refNo: r.refNo,
      issueDate: r.issueDate,
      expiryDate: r.expiryDate,
      uploadedBy: r.ownerId,
      uploadedAt: r.doc.uploadedAt,
      reviewStatus: "verified",
      reviewedBy: "kavita",
      reviewedAt: r.doc.uploadedAt,
      reviewNote: "Migrated from the previous register",
    });
  }

  return {
    siteTypes: SEED_SITE_TYPES,
    categories: SEED_CATEGORIES,
    subcategories: SEED_SUBCATEGORIES,
    items: SEED_ITEMS,
    sites: SEED_SITES,
    siteCompliances,
    documents,
  };
}

/* --------------------------------- derive --------------------------------- */

/** "YYYY-MM-DD" plus whole months (end of month clamps, e.g. Jan 31 + 1 → Feb 28). */
function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function deriveView(sc: SiteCompliance, state: SitesState): ComplianceView | null {
  const item = state.items.find((i) => i.id === sc.itemId);
  if (!item) return null;
  const versions = state.documents
    .filter((d) => d.siteComplianceId === sc.id)
    .sort((a, b) => b.version - a.version);
  const live = versions.filter((d) => !d.withdrawn);
  const latest = live[0];
  // For a PERMIT only a certificate puts an expiring item in force — a verified
  // fee receipt or acknowledgement proves a renewal is under way, not that the
  // licence is valid. For certifications / audits and periodic returns the
  // verified document itself is the proof (the Form 4 acknowledgement, the ISO
  // audit report), so any verified document counts.
  const permitRule = (item.complianceType ?? "permit") === "permit";
  const inForce = live.find(
    (d) =>
      d.reviewStatus === "verified" &&
      (d.docType === "certificate" || !item.hasExpiry || !permitRule),
  );
  // No expiry date on the document → it runs for the item's validity from the
  // document date (e.g. an annual return is good for 12 months).
  const effective =
    inForce && item.hasExpiry && !inForce.expiryDate && item.validityMonths && inForce.issueDate
      ? { ...inForce, expiryDate: addMonthsIso(inForce.issueDate, item.validityMonths) }
      : inForce;
  const site = sc.siteId ? state.sites.find((s) => s.id === sc.siteId) : undefined;

  let status: ComplianceStatus;
  let daysLeft: number | undefined;
  if (sc.applicability === "not_applicable") status = "na";
  else if (effective) {
    if (!item.hasExpiry || !effective.expiryDate) status = "valid";
    else {
      daysLeft = daysUntil(effective.expiryDate, sitesToday());
      status = daysLeft < 0 ? "expired" : daysLeft <= item.leadDays ? "expiring" : "valid";
    }
  } else if (latest?.reviewStatus === "pending") status = "review";
  else if (latest?.reviewStatus === "rejected") status = "rejected";
  else if (item.requiredFrom === "cod" && site?.stage === "construction") status = "upcoming";
  else status = "missing";

  const renewalPending =
    !!effective && !!latest && latest.id !== effective.id && latest.reviewStatus === "pending";

  return { sc, item, status, effective, latest, renewalPending, daysLeft, versions };
}

export type ChecklistGroup = {
  /** Unique per branch + category (an override can split a category). */
  key: string;
  branch: Branch;
  category: ComplianceCategory;
  subgroups: { subcategory: ComplianceSubcategory; rows: ComplianceView[] }[];
  done: number;
  total: number;
};

/** "Done" = valid or expiring (still in force). N/A rows are excluded from the total. */
export function groupChecklist(views: ComplianceView[], state: SitesState): ChecklistGroup[] {
  // Branch (Environment → Labour → OH&S → General) › category › sub-category.
  const groups: ChecklistGroup[] = [];
  const categories = [...state.categories].sort((a, b) => a.order - b.order);
  for (const { key: branch } of BRANCHES) {
    for (const category of categories) {
      const subgroups = state.subcategories
        .filter((s) => s.categoryId === category.id)
        .sort((a, b) => a.order - b.order)
        .map((subcategory) => ({
          subcategory,
          rows: views
            .filter(
              (v) =>
                v.item.subcategoryId === subcategory.id && itemBranch(state, v.item) === branch,
            )
            .sort((a, b) => STATUS_META[a.status].order - STATUS_META[b.status].order),
        }))
        .filter((g) => g.rows.length > 0);
      if (subgroups.length === 0) continue;
      const rows = subgroups.flatMap((g) => g.rows).filter((r) => r.status !== "na");
      groups.push({
        key: `${branch}:${category.id}`,
        branch,
        category,
        subgroups,
        done: rows.filter((r) => r.status === "valid" || r.status === "expiring").length,
        total: rows.length,
      });
    }
  }
  return groups;
}

/** Done / total per branch (for the flow chart, Home and reports). */
export function branchCounts(
  views: ComplianceView[],
  state: Pick<SitesState, "categories" | "subcategories">,
): Record<Branch, { done: number; total: number; needsAction: number }> {
  const out = Object.fromEntries(
    BRANCHES.map((b) => [b.key, { done: 0, total: 0, needsAction: 0 }]),
  ) as Record<Branch, { done: number; total: number; needsAction: number }>;
  for (const v of views) {
    if (v.status === "na") continue;
    const c = out[itemBranch(state, v.item)];
    c.total++;
    if (v.status === "valid" || v.status === "expiring") c.done++;
    if (v.status === "expired" || v.status === "missing" || v.status === "rejected")
      c.needsAction++;
  }
  return out;
}

export type StatusCounts = Record<ComplianceStatus, number> & { total: number; done: number };

/**
 * Status counts. `total` = items due now: N/A and "not due yet" (needed only
 * from COD on a site still being built) are left out, so compliance % =
 * done / total judges a site only on what it must already have.
 */
export function countStatuses(views: ComplianceView[]): StatusCounts {
  const c = {
    missing: 0,
    upcoming: 0,
    review: 0,
    rejected: 0,
    valid: 0,
    expiring: 0,
    expired: 0,
    na: 0,
    total: 0,
    done: 0,
  } as StatusCounts;
  for (const v of views) {
    c[v.status]++;
    if (v.status !== "na" && v.status !== "upcoming") c.total++;
    if (v.status === "valid" || v.status === "expiring") c.done++;
  }
  return c;
}

/* ---------------------------------- hook ---------------------------------- */

export type SiteDraft = Omit<Site, "id" | "onboardedOn" | "active">;
export type ItemDraft = Omit<ComplianceItem, "id" | "active" | "customSiteId" | "customEntityId">;
export type SaveItemInput = ItemDraft & {
  id?: string;
  active?: boolean;
  /** Also add to existing matching sites / companies now (default true). */
  pushToExisting?: boolean;
};
export type UploadDraft = {
  docType: DocType;
  fileName: string;
  fileSize: string;
  refNo: string;
  issueDate: string;
  expiryDate?: string;
  /** API mode: S3 key of the uploaded file (from /uploads/presign). */
  storageKey?: string;
};

export type SitesSource = "api" | "local";

export interface SitesWorkflow {
  state: SitesState;
  /** Where the data lives: the ESG backend, or this browser (sample/demo). */
  source: SitesSource;
  loading: boolean;
  /** Set when the backend was requested but could not be used. */
  error?: string;
  // reads
  siteViews: (siteId: string) => ComplianceView[];
  companyViews: (entityId: string) => ComplianceView[];
  view: (siteComplianceId: string) => ComplianceView | null;
  previewChecklist: (siteTypeId: string, alsoSiteTypeIds?: string[]) => ComplianceItem[];
  // masters
  saveSiteType: (t: Omit<SiteType, "id"> & { id?: string }) => Promise<void>;
  /** Setup → Team roles: add (no key) or change one. */
  saveTeamRole: (r: {
    key?: string;
    label?: string;
    required?: boolean;
    sort?: number;
    active?: boolean;
  }) => Promise<void>;
  saveCategory: (c: {
    id?: string;
    name: string;
    active?: boolean;
    branch?: Branch;
  }) => Promise<void>;
  saveSubcategory: (s: {
    id?: string;
    categoryId: string;
    name: string;
    active?: boolean;
  }) => Promise<void>;
  /** pushToExisting (default true): also add the item to existing matching
   * sites / companies now; false = only to those onboarded from now on. */
  saveItem: (i: SaveItemInput) => Promise<{ pushed: number }>;
  setItemActive: (id: string, active: boolean, pushToExisting?: boolean) => Promise<void>;
  // company documents
  /** Setup → Company types: add (no id) or change one. */
  saveCompanyType: (t: {
    id?: string;
    label: string;
    description?: string;
    active?: boolean;
  }) => Promise<void>;
  /** Set a company's type; items for that type are added to it now. */
  setCompanyType: (entityId: string, typeId: string) => Promise<void>;
  /** Add a company-level library item to one company, outside its rules. */
  addCompanyItem: (entityId: string, itemId: string) => Promise<void>;
  /** A one-off document for one site or one company (not in the library). */
  addCustomItem: (
    holder: { siteId?: string; entityId?: string },
    d: CustomItemDraft,
  ) => Promise<void>;
  // sites
  onboardSite: (
    draft: SiteDraft,
    /** selectedItemIds: the type's items the user ticked; the rest are left
     * off (they stay suggested on the site page). Omitted = add them all. */
    opts: {
      naReasons: Record<string, string>;
      extraItemIds: string[];
      selectedItemIds?: string[];
    },
  ) => Promise<Site>;
  setSiteStage: (siteId: string, stage: SiteStage) => Promise<void>;
  /** Admin only (site.delete): remove a site and everything under it, so the
   * same SiteOps site can be onboarded again. `confirmName` repeats its name. */
  deleteSite: (siteId: string, confirmName: string) => Promise<void>;
  /** Change who holds a role in the site team; null empties an optional role.
   * Their checklist rows move with the role (hand-picked owners stay). */
  setSiteTeamMember: (
    siteId: string,
    role: TeamRole,
    person: { id: string; name: string } | null,
  ) => Promise<void>;
  // checklist rows
  markNotApplicable: (scId: string, reason: string) => Promise<void>;
  markApplicable: (scId: string) => Promise<void>;
  addManualItem: (siteId: string, itemId: string) => Promise<void>;
  // documents
  uploadDocument: (scId: string, d: UploadDraft, by: string) => Promise<void>;
  markDocumentReviewed: (docId: string, by: string) => Promise<void>;
  verifyDocument: (docId: string, by: string) => Promise<void>;
  rejectDocument: (docId: string, reason: string, by: string) => Promise<void>;
  deleteDocument: (docId: string) => Promise<boolean>;
  withdrawDocument: (docId: string, reason: string, by: string) => Promise<void>;
  /** Local mode only: restore the sample data. */
  resetDemo: () => Promise<void>;
}

function loadState(): SitesState {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (raw) return JSON.parse(raw) as SitesState;
  } catch {
    /* storage blocked or corrupt — fall back to seed */
  }
  return buildSeed();
}

/** Browser-only implementation (sample data in localStorage). */
export function useLocalSitesWorkflow(): SitesWorkflow {
  const [state, setState] = useState<SitesState>(buildSeed);
  const [hydrated, setHydrated] = useState(false);

  // Hydrate from the browser after mount (SSR renders the seed).
  useEffect(() => {
    // Backfill company checklists for sites saved before company holders existed.
    const loaded = loadState();
    const missing = missingCompanyRows(loaded, loaded.items);
    setState(
      missing.length
        ? { ...loaded, siteCompliances: [...loaded.siteCompliances, ...missing] }
        : loaded,
    );
    setHydrated(true);
  }, []);

  // Save only after hydration. Saving the initial seed first would overwrite the
  // stored data — and in React StrictMode (dev) the effects run twice, so the
  // second load would then read that seed back and lose every saved change.
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore — demo persistence is a convenience */
    }
  }, [state, hydrated]);

  const siteViews = useCallback(
    (siteId: string) =>
      state.siteCompliances
        .filter((sc) => sc.siteId === siteId)
        .map((sc) => deriveView(sc, state))
        .filter((v): v is ComplianceView => !!v),
    [state],
  );

  const companyViews = useCallback(
    (entityId: string) =>
      state.siteCompliances
        .filter((sc) => !sc.siteId && sc.entityId === entityId)
        .map((sc) => deriveView(sc, state))
        .filter((v): v is ComplianceView => !!v),
    [state],
  );

  const view = useCallback(
    (id: string) => {
      const sc = state.siteCompliances.find((x) => x.id === id);
      return sc ? deriveView(sc, state) : null;
    },
    [state],
  );

  const previewChecklist = useCallback(
    (siteTypeId: string, also?: string[]) => applicableItems(state.items, siteTypeId, also),
    [state.items],
  );

  const saveTeamRole = useCallback(
    async (r: {
      key?: string;
      label?: string;
      required?: boolean;
      sort?: number;
      active?: boolean;
    }) => {
      setState((s) => {
        const roles = allTeamRoles(s);
        if (r.key) {
          return {
            ...s,
            teamRoles: roles.map((x) =>
              x.key === r.key ? { ...x, ...r, key: x.key, system: x.system } : x,
            ),
          };
        }
        const label = (r.label ?? "").trim();
        const key = slug(label).replace(/-/g, "_") || newId("role");
        return {
          ...s,
          teamRoles: [
            ...roles,
            {
              key,
              label,
              required: !!r.required,
              sort: Math.max(0, ...roles.map((x) => x.sort)) + 10,
              active: true,
              system: false,
            },
          ],
        };
      });
    },
    [],
  );

  const saveSiteType = useCallback(async (t: Omit<SiteType, "id"> & { id?: string }) => {
    setState((s) => {
      if (t.id && s.siteTypes.some((x) => x.id === t.id)) {
        return {
          ...s,
          siteTypes: s.siteTypes.map((x) => (x.id === t.id ? { ...x, ...t, id: x.id } : x)),
        };
      }
      const id = slug(t.label) || newId("type");
      return { ...s, siteTypes: [...s.siteTypes, { ...t, id }] };
    });
  }, []);

  const saveCategory = useCallback(
    async (c: { id?: string; name: string; active?: boolean; branch?: Branch }) => {
      setState((s) => {
        if (c.id) {
          return {
            ...s,
            categories: s.categories.map((x) => (x.id === c.id ? { ...x, ...c, id: x.id } : x)),
          };
        }
        return {
          ...s,
          categories: [
            ...s.categories,
            {
              id: newId("cat"),
              name: c.name,
              order: s.categories.length + 1,
              active: c.active ?? true,
              branch: c.branch ?? "general",
            },
          ],
        };
      });
    },
    [],
  );

  const saveSubcategory = useCallback(
    async (c: { id?: string; categoryId: string; name: string; active?: boolean }) => {
      setState((s) => {
        if (c.id) {
          return {
            ...s,
            subcategories: s.subcategories.map((x) =>
              x.id === c.id ? { ...x, ...c, id: x.id } : x,
            ),
          };
        }
        const order = s.subcategories.filter((x) => x.categoryId === c.categoryId).length + 1;
        return {
          ...s,
          subcategories: [
            ...s.subcategories,
            {
              id: newId("sub"),
              categoryId: c.categoryId,
              name: c.name,
              order,
              active: c.active ?? true,
            },
          ],
        };
      });
    },
    [],
  );

  /** Saving an item pushes it to every existing holder that now qualifies (decided: auto-push). */
  const pushItem = (
    s: SitesState,
    it: ComplianceItem,
  ): { next: SiteCompliance[]; pushed: number } => {
    if (!it.active || isCustomItem(it)) return { next: s.siteCompliances, pushed: 0 };
    const add: SiteCompliance[] = [];
    if (it.scope === "site") {
      const fits = (x: Site) =>
        [x.siteTypeId, ...(x.alsoSiteTypeIds ?? [])].some((t) => it.siteTypeIds.includes(t));
      for (const site of s.sites.filter((x) => x.active && fits(x))) {
        if (s.siteCompliances.some((sc) => sc.siteId === site.id && sc.itemId === it.id)) continue;
        add.push({
          id: newId("sc"),
          itemId: it.id,
          siteId: site.id,
          entityId: site.entityId,
          applicability: "applicable",
          ownerId: ownerFor(it, site.team),
        });
      }
    } else {
      add.push(...missingCompanyRows(s, [it]));
    }
    return { next: [...s.siteCompliances, ...add], pushed: add.length };
  };

  const saveItem = useCallback(
    async ({ pushToExisting = true, ...i }: SaveItemInput) => {
      const s = state;
      const existing = i.id ? s.items.find((x) => x.id === i.id) : undefined;
      const shaped = {
        ...i,
        hasExpiry: i.reference ? false : i.hasExpiry,
        validityMonths: i.reference || !i.hasExpiry ? undefined : i.validityMonths,
        companyTypeIds: i.scope === "company" ? (i.companyTypeIds ?? []) : [],
      };
      const saved: ComplianceItem = existing
        ? { ...existing, ...shaped, id: existing.id, active: i.active ?? existing.active }
        : { ...shaped, id: newId("it"), active: i.active ?? true };
      const items = existing
        ? s.items.map((x) => (x.id === saved.id ? saved : x))
        : [...s.items, saved];
      const r = pushToExisting
        ? pushItem({ ...s, items }, saved)
        : { next: s.siteCompliances, pushed: 0 };
      setState({ ...s, items, siteCompliances: r.next });
      return { pushed: r.pushed };
    },
    [state],
  );

  // Deactivating hides the item from new sites; existing rows and their documents stay.
  const setItemActive = useCallback(async (id: string, active: boolean, pushToExisting = true) => {
    setState((s) => {
      const items = s.items.map((x) => (x.id === id ? { ...x, active } : x));
      if (!active || !pushToExisting) return { ...s, items };
      const it = items.find((x) => x.id === id)!;
      return { ...s, items, siteCompliances: pushItem({ ...s, items }, it).next };
    });
  }, []);

  const saveCompanyType = useCallback(
    async (t: { id?: string; label: string; description?: string; active?: boolean }) => {
      setState((s) => {
        const types = companyTypesOf(s);
        if (t.id)
          return {
            ...s,
            companyTypes: types.map((x) =>
              x.id === t.id
                ? {
                    ...x,
                    label: t.label,
                    description: t.description ?? x.description,
                    active: t.active ?? x.active,
                  }
                : x,
            ),
          };
        const key = slug(t.label).replace(/-/g, "_") || newId("type");
        return {
          ...s,
          companyTypes: [
            ...types,
            {
              id: newId("ct"),
              key,
              label: t.label,
              description: t.description ?? "",
              sort: Math.max(0, ...types.map((x) => x.sort)) + 10,
              active: t.active ?? true,
            },
          ],
        };
      });
    },
    [],
  );

  const setCompanyType = useCallback(async (entityId: string, typeId: string) => {
    setState((s) => {
      const next = { ...s, companyProfiles: { ...s.companyProfiles, [entityId]: typeId } };
      return {
        ...next,
        siteCompliances: [
          ...next.siteCompliances,
          ...missingCompanyRows(next, next.items, new Set([entityId])),
        ],
      };
    });
  }, []);

  const addCompanyItem = useCallback(async (entityId: string, itemId: string) => {
    setState((s) => {
      const it = s.items.find((x) => x.id === itemId);
      const team = companyHolders(s).get(entityId);
      if (
        !it ||
        !team ||
        s.siteCompliances.some((x) => !x.siteId && x.entityId === entityId && x.itemId === itemId)
      )
        return s;
      return {
        ...s,
        siteCompliances: [
          ...s.siteCompliances,
          {
            id: newId("sc"),
            itemId,
            entityId,
            applicability: "added_manually",
            ownerId: team[it.ownerRole] ?? team.esg ?? "sunil",
          },
        ],
      };
    });
  }, []);

  const addCustomItem = useCallback(
    async (holder: { siteId?: string; entityId?: string }, d: CustomItemDraft) => {
      setState((s) => {
        const site = holder.siteId ? s.sites.find((x) => x.id === holder.siteId) : undefined;
        const team = site ? site.team : companyHolders(s).get(holder.entityId ?? "");
        const entityId = site ? site.entityId : holder.entityId;
        if (!team || !entityId) return s;
        const it: ComplianceItem = {
          id: newId("it"),
          subcategoryId: d.subcategoryId,
          name: d.name.trim(),
          authority: d.authority ?? "",
          scope: site ? "site" : "company",
          siteTypeIds: [],
          requiredFrom: "onboarding",
          hasExpiry: d.reference ? false : d.hasExpiry,
          validityMonths: d.reference || !d.hasExpiry ? undefined : d.validityMonths,
          leadDays: d.leadDays ?? 90,
          ownerRole: d.ownerRole,
          docRequired: d.docRequired ?? true,
          mandatory: true,
          active: true,
          complianceType: d.complianceType ?? "permit",
          reference: d.reference,
          customSiteId: site?.id,
          customEntityId: site ? undefined : entityId,
        };
        return {
          ...s,
          items: [...s.items, it],
          siteCompliances: [
            ...s.siteCompliances,
            {
              id: newId("sc"),
              itemId: it.id,
              siteId: site?.id,
              entityId,
              applicability: "added_manually",
              ownerId: team[it.ownerRole] ?? team.esg ?? "priya",
            },
          ],
        };
      });
    },
    [],
  );

  const onboardSite = useCallback(
    async (
      draft: SiteDraft,
      opts: {
        naReasons: Record<string, string>;
        extraItemIds: string[];
        selectedItemIds?: string[];
      },
    ) => {
      const existing = state.sites.find((x) => x.siteopsId === draft.siteopsId);
      if (existing) return existing; // a SiteOps site is added to ESG once
      const base = slug(draft.name) || newId("site");
      const site: Site = {
        ...draft,
        id: state.sites.some((x) => x.id === base) ? `${base}-${Date.now().toString(36)}` : base,
        onboardedOn: todayIso(),
        active: true,
      };
      setState((s) => {
        const picked = opts.selectedItemIds && new Set(opts.selectedItemIds);
        const rows: SiteCompliance[] = applicableItems(
          s.items,
          site.siteTypeId,
          site.alsoSiteTypeIds,
        )
          .filter((it) => !picked || picked.has(it.id))
          .map((it) => ({
            id: newId("sc"),
            itemId: it.id,
            siteId: site.id,
            entityId: site.entityId,
            applicability: opts.naReasons[it.id] ? "not_applicable" : "applicable",
            naReason: opts.naReasons[it.id] || undefined,
            ownerId: ownerFor(it, site.team),
          }));
        for (const extraId of opts.extraItemIds) {
          const it = s.items.find((x) => x.id === extraId);
          if (!it || rows.some((r) => r.itemId === extraId)) continue;
          rows.push({
            id: newId("sc"),
            itemId: it.id,
            siteId: site.id,
            entityId: site.entityId,
            applicability: "added_manually",
            ownerId: ownerFor(it, site.team),
          });
        }
        // Company-level checklist for the site's company and its organisation
        // (Group), if they are new to ESG — mirrors the backend.
        const next = {
          ...s,
          sites: [...s.sites, site],
          siteCompliances: [...s.siteCompliances, ...rows],
        };
        const holders = new Set([site.entityId, site.organisationRef].filter(Boolean) as string[]);
        return {
          ...next,
          siteCompliances: [...next.siteCompliances, ...missingCompanyRows(next, s.items, holders)],
        };
      });
      return site;
    },
    [state.sites],
  );

  const setSiteStage = useCallback(async (siteId: string, stage: SiteStage) => {
    setState((s) => ({ ...s, sites: s.sites.map((x) => (x.id === siteId ? { ...x, stage } : x)) }));
  }, []);

  const deleteSite = useCallback(async (siteId: string) => {
    setState((s) => {
      const items = s.items.filter((i) => i.customSiteId !== siteId);
      const keep = new Set(items.map((i) => i.id));
      const siteCompliances = s.siteCompliances.filter(
        (sc) => sc.siteId !== siteId && keep.has(sc.itemId),
      );
      const scIds = new Set(siteCompliances.map((sc) => sc.id));
      return {
        ...s,
        items,
        sites: s.sites.filter((x) => x.id !== siteId),
        siteCompliances,
        documents: s.documents.filter((d) => scIds.has(d.siteComplianceId)),
      };
    });
  }, []);

  const setSiteTeamMember = useCallback(
    async (siteId: string, role: TeamRole, person: { id: string; name: string } | null) => {
      setState((s) => {
        const site = s.sites.find((x) => x.id === siteId);
        if (!site) return s;
        const oldTeam = site.team;
        const team = { ...oldTeam };
        const teamNames = { ...site.teamNames };
        if (person) {
          team[role] = person.id;
          teamNames[role] = person.name;
        } else {
          delete team[role];
          delete teamNames[role];
        }
        const ownerRole = (itemId: string) => s.items.find((i) => i.id === itemId)?.ownerRole;
        return {
          ...s,
          sites: s.sites.map((x) => (x.id === siteId ? { ...x, team, teamNames } : x)),
          siteCompliances: s.siteCompliances.map((sc) => {
            if (sc.siteId !== siteId) return sc;
            const r = ownerRole(sc.itemId);
            if (!r) return sc;
            // Only rows that still follow the old team move (hand-picked owners stay).
            if (sc.ownerId !== (oldTeam[r] ?? oldTeam.esg)) return sc;
            const ownerId = team[r] ?? team.esg;
            return ownerId ? { ...sc, ownerId } : sc;
          }),
        };
      });
    },
    [],
  );

  const patchSc = (id: string, patch: Partial<SiteCompliance>) =>
    setState((s) => ({
      ...s,
      siteCompliances: s.siteCompliances.map((x) => (x.id === id ? { ...x, ...patch } : x)),
    }));

  const markNotApplicable = useCallback(async (scId: string, reason: string) => {
    patchSc(scId, { applicability: "not_applicable", naReason: reason });
  }, []);

  const markApplicable = useCallback(async (scId: string) => {
    patchSc(scId, { applicability: "applicable", naReason: undefined });
  }, []);

  const addManualItem = useCallback(async (siteId: string, itemId: string) => {
    setState((s) => {
      const site = s.sites.find((x) => x.id === siteId);
      const it = s.items.find((x) => x.id === itemId);
      if (!site || !it || s.siteCompliances.some((x) => x.siteId === siteId && x.itemId === itemId))
        return s;
      const types = [site.siteTypeId, ...(site.alsoSiteTypeIds ?? [])];
      const mapped = it.siteTypeIds.some((t) => types.includes(t));
      return {
        ...s,
        siteCompliances: [
          ...s.siteCompliances,
          {
            id: newId("sc"),
            itemId,
            siteId,
            entityId: site.entityId,
            applicability: mapped ? "applicable" : "added_manually",
            ownerId: ownerFor(it, site.team),
          },
        ],
      };
    });
  }, []);

  const uploadDocument = useCallback(async (scId: string, d: UploadDraft, by: string) => {
    setState((s) => {
      const version =
        s.documents
          .filter((x) => x.siteComplianceId === scId)
          .reduce((m, x) => Math.max(m, x.version), 0) + 1;
      const doc: ComplianceDocument = {
        ...d,
        id: newId("doc"),
        siteComplianceId: scId,
        version,
        uploadedBy: by,
        uploadedAt: todayIso(),
        reviewStatus: "pending",
      };
      return { ...s, documents: [...s.documents, doc] };
    });
  }, []);

  const patchDoc = (id: string, patch: Partial<ComplianceDocument>) =>
    setState((s) => ({
      ...s,
      documents: s.documents.map((x) => (x.id === id ? { ...x, ...patch } : x)),
    }));

  const markDocumentReviewed = useCallback(async (docId: string, by: string) => {
    patchDoc(docId, { checkedBy: by, checkedAt: todayIso() });
  }, []);

  const verifyDocument = useCallback(async (docId: string, by: string) => {
    patchDoc(docId, {
      reviewStatus: "verified",
      reviewedBy: by,
      reviewedAt: todayIso(),
      reviewNote: undefined,
    });
  }, []);

  const rejectDocument = useCallback(async (docId: string, reason: string, by: string) => {
    patchDoc(docId, {
      reviewStatus: "rejected",
      reviewedBy: by,
      reviewedAt: todayIso(),
      reviewNote: reason,
    });
  }, []);

  // Hard delete only before verification; verified documents are withdrawn instead.
  const deleteDocument = useCallback(
    async (docId: string) => {
      const doc = state.documents.find((x) => x.id === docId);
      if (!doc || doc.reviewStatus === "verified") return false;
      setState((s) => ({ ...s, documents: s.documents.filter((x) => x.id !== docId) }));
      return true;
    },
    [state.documents],
  );

  const withdrawDocument = useCallback(async (docId: string, reason: string, by: string) => {
    patchDoc(docId, { withdrawn: { reason, by, on: todayIso() } });
  }, []);

  const resetDemo = useCallback(async () => setState(buildSeed()), []);

  return useMemo(
    () => ({
      state,
      source: "local" as const,
      loading: !hydrated,
      siteViews,
      companyViews,
      view,
      previewChecklist,
      saveSiteType,
      saveTeamRole,
      saveCategory,
      saveSubcategory,
      saveItem,
      setItemActive,
      saveCompanyType,
      setCompanyType,
      addCompanyItem,
      addCustomItem,
      onboardSite,
      setSiteStage,
      deleteSite,
      setSiteTeamMember,
      markNotApplicable,
      markApplicable,
      addManualItem,
      uploadDocument,
      markDocumentReviewed,
      verifyDocument,
      rejectDocument,
      deleteDocument,
      withdrawDocument,
      resetDemo,
    }),
    [
      state,
      hydrated,
      siteViews,
      companyViews,
      view,
      previewChecklist,
      saveSiteType,
      saveTeamRole,
      saveCategory,
      saveSubcategory,
      saveItem,
      setItemActive,
      saveCompanyType,
      setCompanyType,
      addCompanyItem,
      addCustomItem,
      onboardSite,
      setSiteStage,
      deleteSite,
      setSiteTeamMember,
      markNotApplicable,
      markApplicable,
      addManualItem,
      uploadDocument,
      markDocumentReviewed,
      verifyDocument,
      rejectDocument,
      deleteDocument,
      withdrawDocument,
      resetDemo,
    ],
  );
}
