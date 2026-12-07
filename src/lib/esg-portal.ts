/**
 * ESG Data Portal — one central place per site and month to enter, track and
 * approve ESG indicators (BRD §3 who enters what, §5.1 workflow, §7.4 states).
 * Backend: /data-portal, /sites/{id}/data-portal/{period}, and the workflow on
 * /sites/{id}/monthly-data/{period}/submit|review|approve|return.
 *
 * Values come from their source: typed here (manual), the monitoring data book
 * (also typed here — the data book stores them), or counted from the registers
 * and inspections (read-only here). Each value can carry a data source, an
 * evidence file and a note. Approved months feed the four reports.
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";
import type { UploadedFile } from "./esg-files";

export type PortalBranch = "environment" | "labour" | "ohs" | "governance";
export type PortalSource = "manual" | "data_book" | "register" | "inspection";
export type PortalStatus = "draft" | "submitted" | "reviewed" | "returned" | "approved";
export type ReportKey = "amr" | "brsr" | "ghg" | "impact";

export type PortalIndicator = {
  id: string;
  code: string;
  name: string;
  unit: string;
  scope?: string | null;
  definition?: string | null;
  mapsTo: string[];
  branch: PortalBranch;
  ownerRole: string;
  /** Responsible department (old portal: Responsible dept). */
  department?: string | null;
  source: PortalSource;
  sourceKey?: string | null;
  required: boolean;
  vehicleTypes?: string[] | null;
};

export type PortalCell = {
  value: number | null;
  auto: boolean;
  dataSource?: string | null;
  evidenceName?: string | null;
  hasEvidence: boolean;
  note?: string | null;
};

export type PortalSite = {
  siteId: string;
  vehicleType?: string | null;
  status: PortalStatus | null;
  returnReason?: string | null;
  notes?: string | null;
  updatedAt?: string | null;
  updatedByName?: string | null;
  submittedAt?: string | null;
  /** Username of who submitted / reviewed — maker-checker: they can't approve it. */
  submittedBy?: string | null;
  submittedByName?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  reviewedByName?: string | null;
  approvedAt?: string | null;
  approvedByName?: string | null;
  /** Assigned reviewer (workflow sign-off). */
  reviewerName?: string | null;
  selfApproved?: boolean;
  values: Record<string, PortalCell>;
  applicable: string[];
  required: number;
  filled: number;
};

export type PortalData = {
  period: string;
  twoStepReview: boolean;
  indicators: PortalIndicator[];
  sites: PortalSite[];
};

/** The four reports the data feeds (BRD §5.4; GHG and Carbon are one ledger). */
export const REPORTS: { key: ReportKey; label: string; long: string }[] = [
  { key: "amr", label: "AMR", long: "Annual Monitoring Report (lenders)" },
  { key: "brsr", label: "BRSR", long: "Business Responsibility & Sustainability Report" },
  { key: "ghg", label: "GHG / Carbon", long: "GHG Scope 1 · 2 ledger and carbon avoided" },
  { key: "impact", label: "Impact", long: "Impact report (avoided emissions, social reach)" },
];
export const reportsOf = (i: PortalIndicator): ReportKey[] =>
  REPORTS.map((r) => r.key).filter(
    (k) => i.mapsTo.includes(k) || (k === "ghg" && i.mapsTo.includes("carbon")),
  );

export const PORTAL_BRANCHES: { key: PortalBranch; label: string; color: string }[] = [
  { key: "environment", label: "Environment", color: "var(--color-success)" },
  { key: "labour", label: "Labour", color: "var(--color-warning)" },
  { key: "ohs", label: "OH&S", color: "var(--color-destructive)" },
  { key: "governance", label: "Governance", color: "var(--color-primary)" },
];

/** BRD §3 roles. hr / operations / finance are not site-team roles yet → ESG owner. */
export const OWNER_ROLE_LABEL: Record<string, string> = {
  site_manager: "Site / depot manager",
  project_manager: "Project manager",
  hse: "HSE officer",
  esg: "ESG owner",
  legal: "Legal",
  hr: "HR / people",
  operations: "Energy / operations",
  finance: "Finance",
};

export const DATA_SOURCES = [
  "Meter reading",
  "Utility bill / invoice",
  "Vehicle telematics / MIS",
  "Register / logbook",
  "HR records",
  "Estimate",
];

export const SOURCE_LABEL: Record<PortalSource, string> = {
  manual: "Entered",
  data_book: "Data book",
  register: "From registers",
  inspection: "From inspections",
};

export const STATUS_META: Record<
  PortalStatus | "not_started",
  { label: string; color: string; order: number }
> = {
  returned: { label: "Returned", color: "var(--color-destructive)", order: 0 },
  not_started: { label: "Pending entry", color: "var(--color-warning)", order: 1 },
  draft: { label: "Draft", color: "var(--color-primary)", order: 2 },
  submitted: { label: "Submitted", color: "var(--color-primary)", order: 3 },
  reviewed: { label: "Reviewed", color: "var(--color-primary)", order: 4 },
  approved: { label: "Approved", color: "var(--color-success)", order: 5 },
};

/** Due on the 10th of the following month (BRD §5.1 escalations). */
export function dueDate(period: string, dueDay = 10): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(y, m, dueDay); // month index m = next month
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export type CellPatch = {
  value?: number | null;
  dataSource?: string | null;
  evidence?: UploadedFile | null;
  note?: string | null;
};

export function usePortal(period: string, siteId?: string) {
  const [data, setData] = useState<PortalData | null>(null);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api" ? null : "The data portal needs the ESG backend.",
  );

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api") return;
    setLoading(true);
    try {
      setData(
        await esgApi.get<PortalData>(
          `/data-portal?period=${period}${siteId ? `&siteId=${siteId}` : ""}`,
        ),
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [period, siteId]);
  useEffect(() => {
    void load();
  }, [load]);

  const put = (s: PortalSite) =>
    setData((d) => (d ? { ...d, sites: d.sites.map((x) => (x.siteId === s.siteId ? s : x)) } : d));

  const save = useCallback(
    async (
      site: string,
      cells: Record<string, CellPatch>,
      notes?: string,
      reviewerName?: string,
    ) => {
      const values: Record<string, Record<string, unknown>> = {};
      for (const [id, c] of Object.entries(cells)) {
        const v: Record<string, unknown> = {};
        if ("value" in c) v.value = c.value;
        if ("dataSource" in c) v.dataSource = c.dataSource;
        if ("note" in c) v.note = c.note;
        if ("evidence" in c) {
          v.evidenceKey = c.evidence?.fileKey ?? null;
          v.evidenceName = c.evidence?.fileName ?? null;
        }
        values[id] = v;
      }
      const s = await esgApi.put<PortalSite>(`/sites/${site}/data-portal/${period}`, {
        values,
        notes,
        ...(reviewerName !== undefined && { reviewerName }),
      });
      put(s);
      return s;
    },
    [period],
  );

  const step = useCallback(
    async (site: string, action: "submit" | "review" | "approve" | "return", reason?: string) => {
      await esgApi.post(
        `/sites/${site}/monthly-data/${period}/${action}`,
        action === "return" ? { reason } : undefined,
      );
      await load();
    },
    [period, load],
  );

  return { data, loading, error, reload: load, save, step };
}

/** "2026-10" → { fy: "FY 2026-27", quarter: "Q3" } (Indian FY, Apr–Mar). */
export function fyQuarter(period: string): { fy: string; quarter: string } {
  const [y, m] = period.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  const q = m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4;
  return { fy: `FY ${start}-${String((start + 1) % 100).padStart(2, "0")}`, quarter: `Q${q}` };
}
