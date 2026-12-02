/**
 * Which ESG screens are switched on, and in what order.
 *
 * The module follows the plan agreed with the PM ("ESG Module — Masters,
 * Onboarding & User Flow Plan", 2026-11-18) — the same flow as the earlier
 * module, optimised:
 *   Setup → Sites (onboarding + compliances) → Home (data entry / dashboard)
 *   → ESMS (policies, monitoring, training, audits) → Vendors → Reports.
 *
 * Setup and Sites are rebuilt on the ESG backend. The other areas are the
 * earlier module's screens, shown with a "sample data" note (LegacyNotice)
 * until each is rebuilt. Earlier screens that the new ones REPLACE stay hidden:
 * the old Masters panels (dev role switcher, BRD questions) and "Project
 * Regulatory Compliance" (duplicate of Sites). Their code stays in the repo.
 *
 * VITE_ESG_SHOW_LEGACY=true restores the earlier module exactly as it was.
 */
export const SHOW_LEGACY_ESG = import.meta.env.VITE_ESG_SHOW_LEGACY === "true";

export type EsgAreaDef = {
  key: string;
  label: string;
  /** true = earlier-module screen on sample data, not yet on the ESG backend. */
  legacy?: boolean;
};

/**
 * Areas in the order users work. Only flows rebuilt on the ESG backend are
 * listed — the rest are added here one by one as each is built (decided with
 * the user 2026-11-19: show the flow step by step, not the old screens).
 *
 * Next, in order (earlier-module screen to rebuild from, in brackets):
 *   { key: "overview", label: "Home" }      // data entry / My Tasks (OverviewTab)
 *   { key: "esms",     label: "ESMS" }      // policies, monitoring, training, audits (EsmsTab)
 *   { key: "vendors",  label: "Vendors" }   // (VendorsTab)
 *   { key: "reports",  label: "Reports" }   // review & reports (ReportsTab)
 * An area may be added with `legacy: true` to preview its old screen with a
 * "sample data" note before it is rebuilt.
 */
export const NEW_ESG_AREAS: EsgAreaDef[] = [
  { key: "masters", label: "Setup" },
  { key: "sites", label: "Sites" },
  // After compliance: screening → ESDD/ESIA → risk A–D → ESAP/ESMP → implement
  // → monitor → "risk reduced?" (flow chart for end users on top).
  { key: "lifecycle", label: "Lifecycle" },
  // 6A site EHS inspections · 6B monthly data book & registers per site/depot.
  { key: "monitoring", label: "Monitoring" },
  // ESG Data Portal: one place to enter / approve monthly indicators per
  // site (BRD §5.1); approved months feed AMR, BRSR, GHG / Carbon, Impact.
  { key: "portal", label: "Data portal" },
  // Phase 3: open compliance tasks across all sites (Admin does every task for now).
  { key: "tasks", label: "Tasks" },
  // Phase 4: verify documents and approve monthly data (one step).
  { key: "review", label: "Review" },
  { key: "overview", label: "Home" },
  // Flow step 7: the AMR (IFC) and BRSR, filled in the highlighted cells of
  // the user's templates (the ESG status report is hidden for now).
  { key: "reports", label: "Reports" },
];

/**
 * Monthly data entry (Tasks → Monthly data, Review → Monthly data) is hidden:
 * its 6 indicators are placeholders. It comes back when the real monitoring
 * format (vehicle km / kWh, water, waste and social logs) is final — decided
 * with the user 2026-11-26. The backend (/monthly-data) stays.
 */
export const SHOW_MONTHLY_DATA = false;

export const DEFAULT_ESG_AREA = SHOW_LEGACY_ESG ? "overview" : "sites";

export const isNewEsgArea = (key: string) => NEW_ESG_AREAS.some((a) => a.key === key);

/** Shown, but still the earlier module's sample-data screen. */
export const isLegacyEsgArea = (key: string) =>
  NEW_ESG_AREAS.some((a) => a.key === key && a.legacy);
