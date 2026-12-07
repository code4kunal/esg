/**
 * Monthly data entry per ESG site (plan Phase 3.3) — ESG backend
 * /monthly-data and /sites/{id}/monthly-data/{period}.
 *
 * Status per site and month: not started → draft → submitted, and
 * submitted → returned (with a reason) → submitted again. Review/approve come
 * with Phase 4. Needs the ESG backend; there is no local/sample mode.
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";

export type MonthlyIndicator = {
  id: string;
  code: string;
  name: string;
  unit: string;
  scope?: string | null;
  definition?: string | null;
};

export type MonthlyStatus = "not_started" | "draft" | "returned" | "submitted" | "approved";

export type MonthlyEntry = {
  id: string;
  siteId: string;
  period: string;
  status: Exclude<MonthlyStatus, "not_started">;
  notes?: string | null;
  returnReason?: string | null;
  values: Record<string, number | null>;
  updatedAt?: string | null;
  updatedByName?: string | null;
  submittedAt?: string | null;
  /** Username of who submitted — maker-checker: they can't approve it. */
  submittedBy?: string | null;
  submittedByName?: string | null;
  approvedAt?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  approvedByName?: string | null;
  /** Approved by the person who submitted it — only months approved before 2026-12-07. */
  selfApproved?: boolean;
};

type MonthOverview = { period: string; indicators: MonthlyIndicator[]; entries: MonthlyEntry[] };

export const MONTHLY_STATUS_META: Record<
  MonthlyStatus,
  { label: string; color: string; order: number }
> = {
  returned: { label: "Returned", color: "var(--color-destructive)", order: 0 },
  not_started: { label: "Not started", color: "var(--color-warning)", order: 1 },
  draft: { label: "Draft", color: "var(--color-primary)", order: 2 },
  submitted: { label: "Waiting approval", color: "var(--color-primary)", order: 3 },
  approved: { label: "Approved", color: "var(--color-success)", order: 4 },
};

/** "2026-10" for a Date. */
export const periodOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/** Data for a month is entered after it ends, so default to last month. */
export function defaultPeriod(today = new Date()): string {
  return periodOf(new Date(today.getFullYear(), today.getMonth() - 1, 1));
}

/** The last `n` months, newest first (current month included). */
export function recentPeriods(n = 12, today = new Date()): string[] {
  return Array.from({ length: n }, (_, i) =>
    periodOf(new Date(today.getFullYear(), today.getMonth() - i, 1)),
  );
}

export function periodLabel(p: string): string {
  const [y, m] = p.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

export function useMonthlyData(period: string) {
  const [data, setData] = useState<MonthOverview>({ period, indicators: [], entries: [] });
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api"
      ? null
      : "Monthly data needs the ESG backend (VITE_ESG_DATA_SOURCE=api).",
  );

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api") return;
    setLoading(true);
    try {
      setData(await esgApi.get<MonthOverview>(`/monthly-data?period=${period}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Replace one site's entry in place after a write. */
  const put = (entry: MonthlyEntry) =>
    setData((d) => ({
      ...d,
      entries: [...d.entries.filter((e) => e.siteId !== entry.siteId), entry],
    }));

  const base = (siteId: string) => `/sites/${siteId}/monthly-data/${period}`;

  const save = useCallback(
    async (siteId: string, values: Record<string, number | null>, notes?: string) => {
      const e = await esgApi.put<MonthlyEntry>(base(siteId), { values, notes });
      put(e);
      return e;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [period],
  );

  const submit = useCallback(
    async (siteId: string) => {
      const e = await esgApi.post<MonthlyEntry>(`${base(siteId)}/submit`);
      put(e);
      return e;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [period],
  );

  const returnForFix = useCallback(
    async (siteId: string, reason: string) => {
      const e = await esgApi.post<MonthlyEntry>(`${base(siteId)}/return`, { reason });
      put(e);
      return e;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [period],
  );

  const approve = useCallback(
    async (siteId: string) => {
      const e = await esgApi.post<MonthlyEntry>(`${base(siteId)}/approve`);
      put(e);
      return e;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [period],
  );

  return { ...data, loading, error, reload: load, save, submit, returnForFix, approve };
}

/* ------------------------------ review queue ------------------------------ */

/** Every submitted month waiting for approval (all sites, all months). */
export function useMonthlyReviewQueue(enabled = true) {
  const [indicators, setIndicators] = useState<MonthlyIndicator[]>([]);
  const [entries, setEntries] = useState<MonthlyEntry[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api" ? null : "Monthly data needs the ESG backend.",
  );

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api" || !enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const r = await esgApi.get<{ indicators: MonthlyIndicator[]; entries: MonthlyEntry[] }>(
        "/monthly-data/review-queue",
      );
      setIndicators(r.indicators);
      setEntries(r.entries);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = (e: MonthlyEntry) => setEntries((xs) => xs.filter((x) => x.id !== e.id));
  const url = (e: MonthlyEntry) => `/sites/${e.siteId}/monthly-data/${e.period}`;

  const approve = useCallback(async (e: MonthlyEntry) => {
    const r = await esgApi.post<MonthlyEntry>(`${url(e)}/approve`);
    done(e);
    return r;
  }, []);
  const returnForFix = useCallback(async (e: MonthlyEntry, reason: string) => {
    const r = await esgApi.post<MonthlyEntry>(`${url(e)}/return`, { reason });
    done(e);
    return r;
  }, []);

  return { indicators, entries, loading, error, reload: load, approve, returnForFix };
}
