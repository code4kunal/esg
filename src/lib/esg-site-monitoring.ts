/**
 * Site monitoring (new flow; the legacy ESMS screens use esg-monitoring.ts) —
 * per site / depot, flow points 6A and 6B (ESG backend
 * /sites/{id}/data-book, /sites/{id}/events, /sites/{id}/inspections,
 * /monitoring-factors). Fields follow the user's META DATA Environment /
 * Social Excel files and the TMPL-ESG data book.
 *
 * Derived figures (diesel saved, CO2 avoided, NOx/SO2/PM, trees, Scope-2 CO2)
 * come from the backend, computed from the factors in Setup.
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";
import type { UploadedFile } from "./esg-files";
import type { PsArea } from "./esg-findings";

/* -------------------------------- data book ------------------------------- */

export type Derived = {
  /** kWh used: metered, or vehicles × assumed kWh when not metered. */
  energyKwhUsed: number | null;
  energyEstimated: boolean;
  /** Grid factor applied (t CO2 / MWh): All-India, or the site's region. */
  gridFactor: number;
  energyMwh: number | null;
  dieselSavedLitres: number | null;
  co2AvoidedT: number | null;
  noxKg: number | null;
  so2Kg: number | null;
  pm25Kg: number | null;
  pm10Kg: number | null;
  treesEquivalent: number | null;
  co2EmittedT: number | null;
  /** Net CO₂ emitted = CO₂ emitted (Scope 2) − CO₂ avoided; negative = more avoided. */
  netCo2EmittedT: number | null;
};

export const MONTH_FIELDS = [
  { key: "vehicleCount", label: "Vehicle count", unit: "nos", int: true },
  { key: "runKm", label: "Run", unit: "km" },
  { key: "energyKwh", label: "Energy consumed", unit: "kWh" },
  { key: "passengerCount", label: "Passengers", unit: "nos", int: true },
  { key: "waterLitres", label: "Water consumed (bill)", unit: "L" },
  { key: "drinkingWaterLitres", label: "Drinking water", unit: "L" },
  { key: "washWaterLitres", label: "Fresh water for washing", unit: "L" },
  { key: "recycledWaterLitres", label: "Water recycled", unit: "L" },
  { key: "tonnageMt", label: "Tonnage (E-Truck)", unit: "MT" },
  { key: "teuCount", label: "TEUs (E-Truck)", unit: "nos" },
  { key: "drinkingPeople", label: "People using drinking water", unit: "nos", int: true },
  { key: "sludgeKg", label: "Sludge (wash-water treatment)", unit: "kg" },
  { key: "dieselLitres", label: "Diesel consumed (DG set / support vehicles)", unit: "L" },
  { key: "groundwaterLitres", label: "Groundwater drawn (borewell)", unit: "L" },
  { key: "renewableKwh", label: "Electricity from renewable sources", unit: "kWh" },
] as const;
export type MonthFieldKey = (typeof MONTH_FIELDS)[number]["key"];

export type DerivedNumKey = Exclude<
  keyof Derived,
  "energyEstimated" | "gridFactor" | "energyKwhUsed"
>;
export const DERIVED_FIELDS: { key: DerivedNumKey; label: string; unit: string; dp: number }[] = [
  { key: "energyMwh", label: "Energy", unit: "MWh", dp: 2 },
  { key: "dieselSavedLitres", label: "Diesel saved", unit: "L", dp: 0 },
  { key: "co2AvoidedT", label: "CO₂ avoided", unit: "t", dp: 2 },
  { key: "noxKg", label: "NOx reduced", unit: "kg", dp: 2 },
  { key: "so2Kg", label: "SO₂ reduced", unit: "kg", dp: 2 },
  { key: "pm25Kg", label: "PM2.5 reduced", unit: "kg", dp: 3 },
  { key: "pm10Kg", label: "PM10 reduced", unit: "kg", dp: 3 },
  { key: "treesEquivalent", label: "Trees equivalent", unit: "nos", dp: 0 },
  { key: "co2EmittedT", label: "CO₂ emitted (Scope 2)", unit: "t", dp: 2 },
  { key: "netCo2EmittedT", label: "Net CO₂ emitted", unit: "t", dp: 2 },
];

export type DataBookMonth = Record<MonthFieldKey, number | null> & {
  id: string;
  siteId: string;
  period: string; // YYYY-MM
  notes?: string | null;
  status: "draft" | "submitted";
  /** Energy was assumed (pre-metering), not metered. */
  energyEstimated: boolean;
  source: "entry" | "import";
  submittedAt?: string | null;
  submittedByName?: string | null;
  updatedAt: string;
  updatedByName?: string | null;
  derived: Derived;
};

export type MonthDraft = Partial<Record<MonthFieldKey, number | null>> & {
  notes?: string;
  submit?: boolean;
};

export function fmtNum(v: number | null | undefined, dp = 0): string {
  if (v == null) return "—";
  return v.toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: 0 });
}

/** "2026-10" → "Oct 2026". */
export function periodLabel(p: string): string {
  const [y, m] = p.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleString("en-IN", { month: "short", year: "numeric" });
}

/** The last n months, newest first, as YYYY-MM. */
export function recentPeriods(n: number, from = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(from.getFullYear(), from.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/** Indian financial year (Apr–Mar) of a period: "2026-10" → 2026 (FY 2026-27). */
export const fyOf = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return m >= 4 ? y : y - 1;
};
export const fyLabel = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, "0")}`;

/** Sum the figures of several months (project / company roll-up). */
export function sumMonths(ms: DataBookMonth[]) {
  const t: Record<string, number> = {};
  const add = (k: string, v: number | null) => {
    if (v != null) t[k] = (t[k] ?? 0) + v;
  };
  for (const m of ms) {
    for (const f of MONTH_FIELDS)
      if (f.key !== "vehicleCount" && f.key !== "energyKwh") add(f.key, m[f.key]);
    // metered, or estimated from the assumed kWh per vehicle
    add("energyKwh", m.derived.energyKwhUsed ?? m.energyKwh);
    for (const f of DERIVED_FIELDS) add(f.key, m.derived[f.key]);
  }
  // Fleet size is a stock, not a flow: take the latest month's count.
  const latest = [...ms].sort((a, b) => b.period.localeCompare(a.period))[0];
  t.vehicleCount = latest?.vehicleCount ?? 0;
  return t;
}

/* --------------------------------- factors -------------------------------- */

export type Factor = {
  key: string;
  label: string;
  unit: string;
  value: number;
  note: string;
  updatedAt: string;
  updatedByName?: string;
};

/* -------------------------------- registers ------------------------------- */

export type RegisterKey =
  | "hazardous_waste"
  | "solid_waste"
  | "hazardous_material"
  | "grievance"
  | "incident"
  | "ppe"
  | "first_aid"
  | "fire_extinguisher"
  | "stakeholder"
  | "mom";

/** An extra field of a register form (stored in the entry's details). */
export type RegisterField = {
  key: string;
  label: string;
  options?: string[];
  /** Long text (textarea). */
  long?: boolean;
};

export type RegisterMeta = {
  key: RegisterKey;
  label: string;
  /** Branch of the earlier ESMS lifecycle the register belongs to. */
  group: "environment" | "labour" | "ohs";
  /** What "category" means for this register, with suggested values. */
  categoryLabel: string;
  categories: string[];
  quantity?: { label: string; units: string[] };
  personLabel?: string;
  descriptionLabel: string;
  actionLabel?: string;
  tracked?: boolean;
  /** Extra form fields from the user's META DATA Excel sheets. */
  fields?: RegisterField[];
  /** Has a next-due date (refill / next inspection) with reminders. */
  nextDueLabel?: string;
  /** IFC PS area when an entry is added to the risk register. */
  ps: PsArea;
};

const OK = ["OK", "Not OK"];

export const REGISTERS: RegisterMeta[] = [
  {
    key: "hazardous_waste",
    label: "Hazardous waste (5.1 / 5.2 / 33.3)",
    group: "environment",
    categoryLabel: "Waste",
    categories: [
      "Used engine / gear / hydraulic oil (5.1)",
      "Grease (5.1)",
      "Spent coolant / glycol (5.1)",
      "Used brake fluid (5.1)",
      "Diesel (5.1)",
      "Thinner / chemical (5.1)",
      "Oil-contaminated cotton rags (5.2)",
      "Greasing cloths (5.2)",
      "Used PPE (5.2)",
      "Used oil filter cartridges (5.2)",
      "Chemical degreaser sludge (5.2)",
      "Lead-acid battery scrap / residue",
      "Discarded containers / barrels (33.3)",
      "E-waste",
      "Battery waste (EPR / OEM)",
    ],
    quantity: { label: "Quantity", units: ["L", "kg", "nos"] },
    personLabel: "Vehicle no / vendor",
    descriptionLabel: "Snag / driver complaint, storage, disposal",
    fields: [
      {
        key: "purpose",
        label: "Purpose / activity",
        options: [
          "Brake & hydraulic fluid service",
          "Coolant replacement / flush",
          "Battery bay servicing & acid check",
          "Compressor / gearbox oil change",
          "HVAC degreasing & filter cleaning",
          "Chassis washing & sump cleaning",
          "Scheduled periodic maintenance",
          "General depot maintenance",
        ],
      },
      {
        key: "storage",
        label: "Storage",
        options: ["Labelled, bunded area", "Drum store", "Not stored — disposed same day"],
      },
      { key: "disposedTo", label: "Disposed to (authorised recycler / TSDF)" },
      { key: "manifestNo", label: "Manifest / challan no." },
    ],
    ps: "PS3",
  },
  {
    key: "solid_waste",
    label: "Solid waste (dry / wet)",
    group: "environment",
    categoryLabel: "Waste type",
    categories: [
      "Dry — plastic (films, bottles, wraps)",
      "Dry — cardboard & packaging paper",
      "Dry — scrap metal & fasteners",
      "Dry — rubber / worn tyres",
      "Dry — glass bottles & cullet",
      "Dry — non-hazardous electrical scrap",
      "Dry — mixed recyclables",
      "Wet — canteen food scraps",
      "Wet — horticulture leaves & prunings",
      "Wet — composted organic matter",
      "Wet — mixed biodegradable",
      "Domestic hazardous — bandage, medicine",
    ],
    quantity: { label: "Quantity", units: ["kg"] },
    personLabel: "Vendor / receiver",
    descriptionLabel: "Notes",
    fields: [
      {
        key: "disposal",
        label: "Disposal",
        options: [
          "Municipal collection",
          "Authorised recycler",
          "On-site compost",
          "Stored on site",
        ],
      },
    ],
    ps: "PS3",
  },
  {
    key: "hazardous_material",
    label: "Hazardous material used",
    group: "environment",
    categoryLabel: "Material used",
    categories: [
      "Oil",
      "Grease",
      "Coolant",
      "Brake fluid",
      "Chemical / thinner",
      "Battery electrolyte",
      "Degreaser",
    ],
    quantity: { label: "Quantity", units: ["kg", "L"] },
    personLabel: "Vehicle no",
    descriptionLabel: "Purpose",
    fields: [{ key: "storage", label: "Storage & containment" }],
    ps: "PS3",
  },
  {
    key: "grievance",
    label: "Grievance tracker",
    group: "labour",
    categoryLabel: "Nature of issue",
    categories: [
      "Wages / payment",
      "Working hours",
      "Safety",
      "Facilities / amenities",
      "Behaviour / harassment",
      "Leave",
      "Community",
      "Other",
    ],
    personLabel: "Employee name & ID",
    descriptionLabel: "Details of the grievance",
    actionLabel: "Clarification / resolution given",
    tracked: true,
    fields: [
      {
        key: "employeeStatus",
        label: "Employee status",
        options: ["Company roll", "Contract", "Community / external"],
      },
      {
        key: "channel",
        label: "Grievance came through",
        options: ["Grievance box", "Verbal", "Email", "Phone", "Supervisor", "Committee meeting"],
      },
      {
        key: "department",
        label: "Department",
        options: [
          "Electrical ops",
          "Depot admin",
          "Stores & PPE",
          "Driver amenities",
          "Workshop / maintenance",
          "HR",
          "Security",
          "Other",
        ],
      },
    ],
    ps: "PS2",
  },
  {
    key: "incident",
    label: "Accident & incident",
    group: "ohs",
    categoryLabel: "Type",
    categories: [
      "Accident",
      "Near miss",
      "Dangerous occurrence",
      "Lost time injury",
      "Fire",
      "Spill",
      "Property damage",
    ],
    personLabel: "Person(s) involved / injured",
    descriptionLabel: "Details of the incident",
    actionLabel: "Corrective & preventive action (CAPA)",
    tracked: true,
    fields: [
      { key: "time", label: "Time of incident" },
      { key: "location", label: "Location / work area" },
      { key: "injury", label: "Nature of injury / damage" },
      { key: "immediateAction", label: "Immediate action taken", long: true },
      { key: "reportedBy", label: "Reported by (name & designation)" },
      { key: "remarks", label: "Supervisor / safety officer remarks", long: true },
    ],
    ps: "PS2",
  },
  {
    key: "ppe",
    label: "PPE register",
    group: "ohs",
    categoryLabel: "PPE issued",
    categories: [
      "Helmet",
      "Safety shoes",
      "Gloves",
      "Reflective jacket",
      "Goggles",
      "Ear plugs",
      "Insulated gloves (HV)",
    ],
    quantity: { label: "Quantity issued", units: ["nos"] },
    personLabel: "Employee (name, ID)",
    descriptionLabel: "Remarks",
    fields: [
      { key: "designation", label: "Designation" },
      { key: "department", label: "Contractor / department" },
      { key: "condition", label: "Issue condition", options: ["New", "Used"] },
      { key: "issuedBy", label: "Issued by" },
    ],
    ps: "PS2",
  },
  {
    key: "first_aid",
    label: "First aid register",
    group: "ohs",
    categoryLabel: "Type of aid",
    categories: ["Dressing", "Burn care", "Eye wash", "Medicine", "Referred to hospital"],
    personLabel: "Employee (name, ID)",
    descriptionLabel: "Injury description",
    fields: [
      { key: "designation", label: "Designation" },
      { key: "department", label: "Contractor / department" },
      { key: "materials", label: "Materials used" },
      { key: "issuedBy", label: "Given by" },
    ],
    ps: "PS2",
  },
  {
    key: "fire_extinguisher",
    label: "Fire extinguisher checks",
    group: "ohs",
    categoryLabel: "Extinguisher type",
    categories: ["ABC", "CO2", "Water", "Foam", "Clean agent"],
    personLabel: "Location",
    descriptionLabel: "Remarks",
    fields: [
      { key: "capacity", label: "Capacity" },
      { key: "makeId", label: "Make / ID no." },
      { key: "pinSeal", label: "Safety pin & seal", options: OK },
      { key: "condition", label: "Physical condition", options: ["OK", "Damaged"] },
      { key: "hose", label: "Hose / nozzle", options: OK },
      { key: "mounting", label: "Mounting / accessibility", options: OK },
      { key: "lastRefill", label: "Last refill date" },
    ],
    nextDueLabel: "Next refill / check due",
    ps: "PS4",
  },
  {
    key: "stakeholder",
    label: "Stakeholder engagement",
    group: "labour",
    categoryLabel: "Activity",
    categories: [
      "Community meeting",
      "Grievance from community",
      "Awareness drive",
      "Authority visit",
      "Health camp / CSR",
    ],
    personLabel: "Stakeholder / name of aggrieved",
    descriptionLabel: "Details",
    actionLabel: "Action taken / communicated",
    fields: [
      {
        key: "mode",
        label: "Mode of communication",
        options: ["In person", "Phone", "Email", "Letter", "Meeting"],
      },
      { key: "recordedBy", label: "Recorded by" },
      { key: "communicatedOn", label: "Date action communicated" },
    ],
    ps: "PS1",
  },
  {
    key: "mom",
    label: "MOM — consultation minutes",
    group: "labour",
    categoryLabel: "Consultation",
    categories: [
      "Community consultation",
      "Worker consultation",
      "Authority meeting",
      "Client meeting",
    ],
    personLabel: "Facilitated by",
    descriptionLabel: "Points discussed",
    actionLabel: "Decisions & action items",
    fields: [
      { key: "facility", label: "Name of the facility" },
      { key: "purpose", label: "Purpose of consultation" },
      { key: "place", label: "Place of consultation" },
      { key: "participants", label: "Participants (names / numbers)", long: true },
      { key: "women", label: "Women participants" },
      { key: "language", label: "Language used" },
    ],
    ps: "PS1",
  },
];
export const registerMeta = (k: RegisterKey) => REGISTERS.find((r) => r.key === k)!;

export type SiteEvent = {
  id: string;
  siteId: string;
  register: RegisterKey;
  eventDate: string;
  category: string;
  description?: string | null;
  quantity?: number | null;
  unit?: string | null;
  person?: string | null;
  actionTaken?: string | null;
  status: "logged" | "open" | "closed";
  closedOn?: string | null;
  findingId?: string | null;
  details: Record<string, string>;
  nextDue?: string | null;
  createdAt: string;
  createdByName?: string | null;
};

export type EventDraft = {
  register: RegisterKey;
  eventDate: string;
  category: string;
  description?: string;
  quantity?: number;
  unit?: string;
  person?: string;
  actionTaken?: string;
  details?: Record<string, string>;
  nextDue?: string;
};

/* --------------------------- annual SE tracker ---------------------------- */

export type SePlan = {
  id: string;
  siteId: string;
  fy: number;
  activity: string;
  plannedMonths: number[];
  doneMonths: number[];
  notes?: string | null;
  updatedAt: string;
  updatedByName?: string;
};

/** Apr → Mar, as in the Annual SE Tracker sheet. */
export const FY_MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
export const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function useSePlan(fy: number) {
  const [items, setItems] = useState<SePlan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api") return;
    try {
      setItems((await esgApi.get<{ activities: SePlan[] }>(`/se-plan?fy=${fy}`)).activities);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [fy]);
  useEffect(() => {
    void load();
  }, [load]);
  const save = useCallback(async (p: Omit<SePlan, "id" | "updatedAt" | "updatedByName">) => {
    const r = await esgApi.put<SePlan>("/se-plan", p);
    setItems((xs) => [...xs.filter((x) => x.id !== r.id), r]);
    return r;
  }, []);
  const remove = useCallback(async (id: string) => {
    await esgApi.del(`/se-plan/${id}`);
    setItems((xs) => xs.filter((x) => x.id !== id));
  }, []);
  return { items, error, reload: load, save, remove };
}

/* ------------------------------- inspections ------------------------------ */

export type CheckResult = "yes" | "no" | "na";
export type RiskLevel = "low" | "medium" | "high";

export type ChecklistItem = {
  key: string;
  label: string;
  category: string;
  result: CheckResult;
  remark?: string;
  risk?: RiskLevel;
  correctiveAction?: string;
  psArea?: PsArea;
  findingId?: string;
};

/** Monthly site EHS checklist (OHS + fire extinguisher sheets of META DATA Social). */
export const DEFAULT_CHECKLIST: Omit<ChecklistItem, "result">[] = [
  {
    key: "housekeeping",
    category: "OHS",
    label: "Workshop and yard housekeeping (clear walkways, no oil on floor)",
  },
  { key: "ppe_use", category: "OHS", label: "PPE worn by all staff in work areas" },
  { key: "ppe_stock", category: "OHS", label: "PPE stock available and PPE register up to date" },
  {
    key: "first_aid",
    category: "OHS",
    label: "First-aid box stocked; trained first-aider on each shift",
  },
  {
    key: "hv_safety",
    category: "OHS",
    label: "Charging / HV area: insulated tools, LOTO, signage, access control",
  },
  {
    key: "electrical",
    category: "OHS",
    label: "Electrical panels closed, earthing and cabling in good condition",
  },
  {
    key: "fire_ext",
    category: "Fire",
    label: "Fire extinguishers in place, pin & seal OK, within refill date",
  },
  {
    key: "fire_exit",
    category: "Fire",
    label: "Emergency exits and assembly point marked and unobstructed",
  },
  {
    key: "fire_drill",
    category: "Fire",
    label: "Emergency / fire drill done in the last 6 months",
  },
  {
    key: "haz_storage",
    category: "Waste",
    label: "Hazardous waste stored in labelled, bunded area; manifest kept",
  },
  {
    key: "spill_kit",
    category: "Environment",
    label: "Spill kit available at workshop and charging bay",
  },
  {
    key: "solid_waste",
    category: "Waste",
    label: "Dry / wet waste segregated and handed to authorised vendor",
  },
  {
    key: "water",
    category: "Environment",
    label: "No leakages; wash water recycled / drained as permitted",
  },
  {
    key: "welfare",
    category: "OHS",
    label: "Drinking water, toilets and rest area clean and adequate",
  },
  {
    key: "grievance",
    category: "Community",
    label: "Grievance box / number displayed; open grievances followed up",
  },
  {
    key: "traffic",
    category: "Community",
    label: "Depot entry / exit traffic managed safely (marshals, signage)",
  },
];

export type Inspection = {
  id: string;
  siteId: string;
  inspectedOn: string;
  inspectorName: string;
  checklist: ChecklistItem[];
  observations?: string | null;
  documentName?: string | null;
  hasDocument: boolean;
  checked: number;
  failed: number;
  highRisk: number;
  createdAt: string;
  createdByName?: string | null;
};

export type InspectionDraft = {
  inspectedOn: string;
  inspectorName: string;
  checklist: ChecklistItem[];
  observations?: string;
  document?: UploadedFile | null;
};

/* ---------------------------------- hooks --------------------------------- */

function useList<T>(path: string | null, key: string, enabled = true) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api" && enabled);
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api" ? null : "Monitoring needs the ESG backend.",
  );
  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api" || !path || !enabled) return;
    setLoading(true);
    try {
      const r = await esgApi.get<Record<string, T[]>>(path);
      setItems(r[key] ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [path, key, enabled]);
  useEffect(() => {
    void load();
  }, [load]);
  return { items, setItems, loading, error, reload: load };
}

const upsert =
  <T extends { id: string }>(x: T) =>
  (xs: T[]) =>
    xs.some((y) => y.id === x.id) ? xs.map((y) => (y.id === x.id ? x : y)) : [x, ...xs];

/** Data book months for one site, or every active site (null). */
export function useDataBook(siteId: string | null, enabled = true) {
  const l = useList<DataBookMonth>(
    siteId ? `/sites/${siteId}/data-book` : "/data-book",
    "months",
    enabled,
  );
  const save = useCallback(
    async (site: string, period: string, d: MonthDraft) => {
      const m = await esgApi.put<DataBookMonth>(`/sites/${site}/data-book/${period}`, d);
      l.setItems(upsert(m));
      return m;
    },
    [l],
  );
  const reopen = useCallback(
    async (site: string, period: string) => {
      const m = await esgApi.post<DataBookMonth>(`/sites/${site}/data-book/${period}/reopen`);
      l.setItems(upsert(m));
      return m;
    },
    [l],
  );
  return { months: l.items, loading: l.loading, error: l.error, reload: l.reload, save, reopen };
}

export function useEvents(siteId: string | null, enabled = true) {
  const l = useList<SiteEvent>(
    siteId ? `/sites/${siteId}/events` : "/site-events",
    "events",
    enabled,
  );
  const add = useCallback(
    async (site: string, d: EventDraft) => {
      const e = await esgApi.post<SiteEvent>(`/sites/${site}/events`, d);
      l.setItems(upsert(e));
      return e;
    },
    [l],
  );
  const edit = useCallback(
    async (
      id: string,
      patch: {
        status?: "open" | "closed";
        closedOn?: string;
        actionTaken?: string;
        findingId?: string;
      },
    ) => {
      const e = await esgApi.patch<SiteEvent>(`/site-events/${id}`, patch);
      l.setItems(upsert(e));
      return e;
    },
    [l],
  );
  const remove = useCallback(
    async (id: string) => {
      await esgApi.del(`/site-events/${id}`);
      l.setItems((xs) => xs.filter((x) => x.id !== id));
    },
    [l],
  );
  return {
    events: l.items,
    loading: l.loading,
    error: l.error,
    reload: l.reload,
    add,
    edit,
    remove,
  };
}

export function useInspections(siteId: string | null, enabled = true) {
  const l = useList<Inspection>(
    siteId ? `/sites/${siteId}/inspections` : "/inspections",
    "inspections",
    enabled,
  );
  const add = useCallback(
    async (site: string, d: InspectionDraft) => {
      const i = await esgApi.post<Inspection>(`/sites/${site}/inspections`, {
        inspectedOn: d.inspectedOn,
        inspectorName: d.inspectorName,
        checklist: d.checklist.map(({ findingId: _f, ...it }) => it),
        observations: d.observations || undefined,
        documentName: d.document?.fileName,
        documentKey: d.document?.fileKey,
      });
      l.setItems(upsert(i));
      return i;
    },
    [l],
  );
  return { inspections: l.items, loading: l.loading, error: l.error, reload: l.reload, add };
}

export function useFactors(enabled = true) {
  const l = useList<Factor>("/monitoring-factors", "factors", enabled);
  const set = useCallback(
    async (key: string, value: number) => {
      const r = await esgApi.put<{ factors: Factor[] }>(`/monitoring-factors/${key}`, { value });
      l.setItems(r.factors);
    },
    [l],
  );
  return { factors: l.items, loading: l.loading, error: l.error, reload: l.reload, set };
}

/** Same formulas as the backend (live preview while typing). */
export function deriveLocal(
  m: { runKm?: number | null; energyKwh?: number | null; vehicleCount?: number | null },
  factors: Factor[],
  ctx: { gridFactor?: number; assumedKwhPerVehicle?: number | null } = {},
): Derived {
  const f = Object.fromEntries(factors.map((x) => [x.key, x.value])) as Record<string, number>;
  const km = m.runKm ?? null;
  let kwh = m.energyKwh ?? null;
  let estimated = false;
  if (kwh == null && ctx.assumedKwhPerVehicle && m.vehicleCount != null) {
    kwh = m.vehicleCount * ctx.assumedKwhPerVehicle;
    estimated = true;
  }
  const ok = (k: string) => typeof f[k] === "number";
  const ef = ctx.gridFactor ?? f.grid_ef ?? 0;
  const diesel = km != null && ok("km_per_litre") ? km / f.km_per_litre : null;
  const co2 = diesel != null && ok("co2_per_litre") ? (diesel * f.co2_per_litre) / 1000 : null;
  const pm25 = km != null && ok("pm25_per_km") ? km * f.pm25_per_km : null;
  const mwh = kwh != null ? kwh / 1000 : null;
  const emitted = mwh != null && ef ? mwh * ef : null;
  return {
    energyKwhUsed: kwh,
    energyEstimated: estimated,
    gridFactor: ef,
    energyMwh: mwh,
    dieselSavedLitres: diesel,
    co2AvoidedT: co2,
    noxKg: diesel != null && ok("nox_per_litre") ? diesel * f.nox_per_litre : null,
    so2Kg: diesel != null && ok("so2_per_litre") ? diesel * f.so2_per_litre : null,
    pm25Kg: pm25,
    pm10Kg: pm25 != null && ok("pm25_share") ? pm25 / f.pm25_share : null,
    treesEquivalent: co2 != null && ok("trees_per_tco2") ? co2 * f.trees_per_tco2 : null,
    co2EmittedT: emitted,
    netCo2EmittedT: co2 != null && emitted != null ? emitted - co2 : null,
  };
}

/** The grid factor a site gets (All-India unless the method is regional). */
export function gridFactorFor(
  factors: Factor[],
  method: GridMethod,
  region?: ProfileDraft["gridRegion"],
): number {
  const f = Object.fromEntries(factors.map((x) => [x.key, x.value])) as Record<string, number>;
  if (method === "regional" && (region === "western" || region === "north_eastern"))
    return f[`grid_ef_${region}`] ?? f.grid_ef;
  return f.grid_ef;
}

/* ---------------------------- project details ----------------------------- */

export type GridMethod = "all_india" | "regional";

export type ProfileDraft = {
  dataBookCode?: string;
  segment?: "B2B" | "B2G";
  vehicleType?: "e_bus" | "e_truck";
  state?: string;
  cityTier?: "tier_1" | "tier_2" | "tier_3";
  gridRegion?: "western" | "north_eastern" | "other";
  assumedKwhPerVehicle?: number;
  locationNote?: string;
  /** Client / authority, e.g. MBMT, UMC, Ultratech. */
  client?: string;
};

export type Profile = ProfileDraft & { siteId: string; updatedAt: string; updatedByName?: string };

export const VEHICLE_TYPE_LABEL = { e_bus: "E-Bus", e_truck: "E-Truck" } as const;
export const TIER_LABEL = { tier_1: "Tier 1", tier_2: "Tier 2", tier_3: "Tier 3" } as const;
export const REGION_LABEL = {
  western: "Western",
  north_eastern: "North-Eastern",
  other: "Other",
} as const;

export function useProfiles(enabled = true) {
  const l = useList<Profile>("/monitoring-profiles", "profiles", enabled);
  const save = useCallback(
    async (siteId: string, d: ProfileDraft) => {
      const p = await esgApi.put<Profile>(`/sites/${siteId}/monitoring-profile`, d);
      l.setItems((xs) => [...xs.filter((x) => x.siteId !== siteId), p]);
      return p;
    },
    [l],
  );
  const bySite = new Map(l.items.map((p) => [p.siteId, p]));
  return { profiles: l.items, bySite, loading: l.loading, error: l.error, reload: l.reload, save };
}

export function useMonitoringSettings() {
  const [gridMethod, setGridMethod] = useState<GridMethod>("all_india");
  useEffect(() => {
    if (ESG_DATA_SOURCE !== "api") return;
    esgApi
      .get<{ gridMethod: GridMethod }>("/monitoring-settings")
      .then((r) => setGridMethod(r.gridMethod))
      .catch(() => undefined);
  }, []);
  const save = useCallback(async (m: GridMethod) => {
    const r = await esgApi.put<{ gridMethod: GridMethod }>("/monitoring-settings", {
      gridMethod: m,
    });
    setGridMethod(r.gridMethod);
  }, []);
  return { gridMethod, save };
}

export type ImportResult = { added: number; updated: number; skipped: number };

export function importMonths(
  siteId: string,
  rows: unknown[],
  overwrite: boolean,
  sourceName?: string,
): Promise<ImportResult> {
  return esgApi.post<ImportResult>(`/sites/${siteId}/data-book/import`, {
    rows,
    overwrite,
    sourceName,
  });
}
