/**
 * Reports → AMR (IFC, Section 3 PS3) and BRSR (Principle 6), filled in the
 * highlighted cells of the user's own templates by the backend
 * (backend/app/routers/reports.py). Everything else in those files is filled
 * by hand.
 */
import { esgApi, esgDownload } from "@/lib/esg-api";

export type ReportKind = "amr" | "brsr";

export type ReportField = {
  key: string;
  label: string;
  unit: string;
  /** A person may change it (with a reason); totals follow. */
  editable: boolean;
  source: string;
  /** Where it goes in the template; null when this report does not use it. */
  where: string | null;
};

export type ReportCoverage = {
  siteMonths: number;
  expectedSiteMonths: number;
  /** Months of the FY that have ended so far. */
  monthsDue: number;
  draftMonths: number;
  estimatedMonths: number;
  wasteRows: number;
  wasteRowsNotWeighed: number;
  /** Months with renewable kWh but no electricity figure (renewable not counted). */
  renewableWithoutKwh: number;
  /** Submitted but not approved in the Data portal (only with approvedOnly). */
  awaitingApproval?: number;
  bySite: {
    siteId: string;
    name: string;
    months: number;
    drafts: number;
    /** Apr..Mar: the data book month's state (null = not started). */
    monthStatus?: ("submitted" | "draft" | "awaiting" | null)[];
  }[];
};

export type ReportPeriod = {
  fy: number;
  label: string;
  values: Record<string, number>;
  coverage: ReportCoverage;
};

export type ReportPreview = {
  kind: ReportKind;
  fy: number;
  sites: { id: string; name: string }[];
  fields: ReportField[];
  factors: { co2_per_litre: number; diesel_density: number; diesel_kwh_per_litre: number };
  current: ReportPeriod;
  previous: ReportPeriod | null;
};

export type Override = { value: number; reason: string };

export type ReportRun = {
  id: string;
  kind: ReportKind;
  fy: number;
  fyLabel: string;
  siteNames: string[];
  fileName: string;
  overrides: Record<string, Override>;
  generatedByName: string;
  createdAt: string;
};

export const REPORT_META: Record<ReportKind, { title: string; template: string; note: string }> = {
  amr: {
    title: "AMR — IFC Annual Monitoring Report",
    template: "AMR_Template_Transvolt (Excel)",
    note: "Fills the yellow cells of “AMR Section 3” (PS3): km, electricity, diesel, water, groundwater, Scope 1 / 2 and waste by type. Orange cells and every other section stay for you to fill by hand.",
  },
  brsr: {
    title: "BRSR — Principle 6 (Environment)",
    template: "01_BRSR (Word)",
    note: "Fills the green and yellow cells of Principle 6 for this FY and the previous FY: energy, renewable / non-renewable break-up, water withdrawal by source, Scope 1 / 2 and waste. Orange cells (turnover intensities, air emissions, discharge, Scope 3, plastic / bio-medical / C&D waste) stay for you to fill by hand.",
  },
};

/** April–March; fy=2025 is FY 2025-26. */
export function fyLabel(fy: number) {
  return `FY ${fy}-${String(fy + 1).slice(2)}`;
}

export function currentFy(today = new Date()) {
  return today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
}

function query(fy: number, siteIds: string[]) {
  const q = new URLSearchParams({ fy: String(fy) });
  for (const id of siteIds) q.append("siteId", id);
  return q.toString();
}

export function getPreview(kind: ReportKind, fy: number, siteIds: string[]) {
  return esgApi.get<ReportPreview>(`/reports/${kind}/preview?${query(fy, siteIds)}`);
}

export function listRuns(kind?: ReportKind) {
  return esgApi.get<{ runs: ReportRun[] }>(`/reports/runs${kind ? `?kind=${kind}` : ""}`);
}

export async function downloadReport(
  kind: ReportKind,
  fy: number,
  siteIds: string[],
  overrides: Record<string, Override>,
) {
  const { blob, fileName } = await esgDownload(`/reports/${kind}/download`, {
    fy,
    siteIds,
    overrides,
  });
  return saveBlob(blob, fileName === "report" ? `${kind.toUpperCase()}_${fyLabel(fy)}` : fileName);
}

/** Same arithmetic as the backend's complete(): totals follow a changed figure. */
export function completeFigures(
  base: Record<string, number>,
  f: ReportPreview["factors"],
): Record<string, number> {
  const v = { ...base };
  v.km_mn = v.km / 1_000_000;
  v.renewable_kwh = Math.min(v.renewable_kwh, v.kwh);
  v.nonrenewable_kwh = v.kwh - v.renewable_kwh;
  v.diesel_t = (v.diesel_l * (f.diesel_density ?? 0.84)) / 1000;
  v.diesel_kwh = v.diesel_l * (f.diesel_kwh_per_litre ?? 10.7);
  v.total_energy_kwh = v.kwh + v.diesel_kwh;
  v.water_total_kl = v.water_third_kl + v.groundwater_kl;
  v.scope1_t = (v.diesel_l * f.co2_per_litre) / 1000;
  // grid_ef is the sites' grid factor weighted by non-renewable kWh
  v.scope2_t = (v.nonrenewable_kwh / 1000) * v.grid_ef;
  v.waste_total_mt = v.haz_mt + v.nonhaz_mt + v.ewaste_mt + v.battery_mt;
  return v;
}

export function fmtFigure(v: number | undefined, unit: string) {
  if (v == null || Number.isNaN(v)) return "—";
  const dp = unit === "kWh" || unit === "km" || unit === "L" ? 0 : unit === "Mn km" ? 4 : 3;
  return v.toLocaleString("en-IN", { maximumFractionDigits: dp });
}

/* ------------------------------ month-wise ------------------------------ */

export type MonthlyRow = {
  section: string;
  key: string;
  label: string;
  unit: string;
  source: string;
};

export type MonthlyMonth = {
  /** "2026-04" */
  month: string;
  /** "Apr 2026" */
  label: string;
  /** The month has ended, so data is expected. */
  due: boolean;
  siteMonths: number;
  wasteRows: number;
  /** null where the month has no data for that row. */
  values: Record<string, number | null>;
};

export type MonthlyReport = {
  fy: number;
  label: string;
  /** A custom from/to month range rather than a whole FY. */
  custom?: boolean;
  sites: { id: string; name: string }[];
  rows: MonthlyRow[];
  months: MonthlyMonth[];
  total: Record<string, number>;
  coverage: ReportCoverage;
};

/** The months the month-wise figures cover: an FY, or a custom range. */
export type MonthWindow = { custom: boolean; fy: number; from: string; to: string; label: string };

function windowQuery(w: MonthWindow, siteIds: string[]) {
  const q = new URLSearchParams(w.custom ? { from: w.from, to: w.to } : { fy: String(w.fy) });
  for (const id of siteIds) q.append("siteId", id);
  return q.toString();
}

/** The AMR / BRSR figures month by month (an FY, or a custom range), with the total. */
export function getMonthly(w: MonthWindow, siteIds: string[], approvedOnly = false) {
  return esgApi.get<MonthlyReport>(
    `/reports/monthly?${windowQuery(w, siteIds)}${approvedOnly ? "&approvedOnly=true" : ""}`,
  );
}

export async function downloadMonthly(w: MonthWindow, siteIds: string[]) {
  const body = w.custom ? { from: w.from, to: w.to, siteIds } : { fy: w.fy, siteIds };
  const { blob, fileName } = await esgDownload(`/reports/monthly/excel`, body);
  return saveBlob(blob, fileName === "report" ? `Monthwise_${w.label}.xlsx` : fileName);
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
