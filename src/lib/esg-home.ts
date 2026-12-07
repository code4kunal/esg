/**
 * Home dashboard helpers — scoping the existing compliance / review / action
 * data to the ESG filter, compliance status buckets, and the FY month-wise
 * figures (GET /reports/monthly) shared by the KPI row, trends and coverage grid.
 */
import { useEffect, useMemo, useState } from "react";
import { ESG_DATA_SOURCE } from "@/lib/esg-api";
import { getMonthly, type MonthlyReport, type MonthWindow } from "@/lib/esg-reports";
import type { ComplianceView, Site, SiteCompliance } from "@/lib/esg-sites";

/* --------------------------------- scope ---------------------------------- */

/**
 * A compliance row is in scope when its site is, or — for company-level rows —
 * when one of the scoped sites belongs to that company.
 */
export function complianceScope(scoped: Site[]) {
  const siteIds = new Set(scoped.map((s) => s.id));
  const entities = new Set(scoped.map((s) => s.entityId));
  return (sc: Pick<SiteCompliance, "siteId" | "entityId"> | undefined) =>
    !!sc && (sc.siteId ? siteIds.has(sc.siteId) : entities.has(sc.entityId));
}

/* --------------------------- compliance buckets --------------------------- */

export type HealthBucket = "valid" | "expiring" | "expired" | "missing" | "review" | "upcoming";

/** Fixed order; status colours carry meaning and always ship with these labels. */
export const HEALTH_BUCKETS: { key: HealthBucket; label: string; color: string }[] = [
  { key: "valid", label: "In force", color: "var(--color-success)" },
  { key: "expiring", label: "Expiring soon", color: "var(--color-warning)" },
  { key: "expired", label: "Expired", color: "var(--color-destructive)" },
  {
    key: "missing",
    label: "Not uploaded / rejected",
    color: "color-mix(in oklab, var(--color-destructive) 45%, var(--color-card))",
  },
  { key: "review", label: "In review", color: "var(--color-primary)" },
  {
    key: "upcoming",
    label: "Not due yet",
    color: "color-mix(in oklab, var(--color-muted-foreground) 35%, var(--color-card))",
  },
];

export type HealthCounts = Record<HealthBucket, number> & { total: number };

export const emptyHealth = (): HealthCounts => ({
  valid: 0,
  expiring: 0,
  expired: 0,
  missing: 0,
  review: 0,
  upcoming: 0,
  total: 0,
});

/** Adds a site's compliance views into the bucket counts (N/A rows left out). */
export function addHealth(into: HealthCounts, views: ComplianceView[]) {
  for (const v of views) {
    const b: HealthBucket | null =
      v.status === "rejected" ? "missing" : v.status === "na" ? null : (v.status as HealthBucket);
    if (!b) continue;
    into[b]++;
    into.total++;
  }
  return into;
}

/* ------------------------------- month-wise ------------------------------- */

/** Month-wise figures (the FY or a custom range) for the scoped sites ([] siteIds = every active site). */
export function useHomeMonthly(
  window: MonthWindow,
  siteIds: string[],
  skip: boolean,
  approvedOnly = false,
) {
  const key = siteIds.join(",");
  const { custom, fy, from, to, label } = window;
  const [data, setData] = useState<MonthlyReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (skip) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (ESG_DATA_SOURCE !== "api") {
      setError("Monthly figures need the ESG backend (VITE_ESG_DATA_SOURCE=api).");
      return;
    }
    let live = true;
    setLoading(true);
    getMonthly({ custom, fy, from, to, label }, key ? key.split(",") : [], approvedOnly)
      .then((r) => {
        if (!live) return;
        setData(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        setData(null);
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [custom, fy, from, to, label, key, skip, approvedOnly]);

  return useMemo(() => ({ data, loading, error }), [data, loading, error]);
}

/* -------------------------------- numbers --------------------------------- */

export function fmtIn(v: number | null | undefined, dp = 0) {
  if (v == null || Number.isNaN(v)) return "—";
  return v.toLocaleString("en-IN", { maximumFractionDigits: dp });
}

/** Short axis ticks in Indian units: 12.5k, 3.2L, 1.1Cr. */
export function fmtTick(v: number) {
  const a = Math.abs(v);
  if (a >= 1e7) return `${+(v / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${+(v / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${+(v / 1e3).toFixed(1)}k`;
  return String(+v.toFixed(2));
}

/* ------------------------------ chart styling ----------------------------- */

export const AXIS_TICK = { fontSize: 10, fill: "var(--color-muted-foreground)" };
export const GRID = { stroke: "var(--color-border)", strokeOpacity: 0.5 };
