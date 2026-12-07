/**
 * The ESG-wide filter: project, sites and a period — a financial year or a
 * custom from-month .. to-month range — shared by Home,
 * Monitoring, Data portal, Tasks, Review and Reports (Setup and Sites stay
 * unfiltered). Kept in localStorage so it survives a reload.
 */
import type { Site } from "@/lib/esg-sites";
import { currentFy } from "@/lib/esg-reports";

export type EsgFilter = {
  /** Project name (SiteOps), or null for every project. */
  project: string | null;
  /** Chosen sites; empty = every active site of the project. */
  siteIds: string[];
  /** April–March; 2026 = FY 2026-27. With a custom range: the FY of its first month. */
  fy: number;
  /** Custom month range ("YYYY-MM", both ends included) instead of the FY; null = the FY. */
  range: { from: string; to: string } | null;
};

/** At most this many months in a custom range (the backend allows the same). */
export const MAX_RANGE_MONTHS = 36;

/** The FY a "YYYY-MM" month belongs to (April starts it). */
export const fyOfMonth = (ym: string) => {
  const y = Number(ym.slice(0, 4));
  return Number(ym.slice(5, 7)) >= 4 ? y : y - 1;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-05" → "May 2026". */
export const monthLabel = (ym: string) =>
  `${MONTHS.at(Number(ym.slice(5, 7)) - 1) ?? ""} ${ym.slice(0, 4)}`;

/** "YYYY-MM" plus n months. */
export function addMonth(ym: string, n: number) {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** Months from..to, both included ("YYYY-MM"). */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to && out.length <= MAX_RANGE_MONTHS; m = addMonth(m, 1)) out.push(m);
  return out;
}

/** The period the filter covers, worked out once for every screen. */
export type FilterPeriod = {
  custom: boolean;
  /** First and last month, "YYYY-MM". */
  from: string;
  to: string;
  months: string[];
  /** "FY 2026-27" or "May 2026 – Sep 2026". */
  label: string;
  /** The FY (or the FY of the range's first month) — for FY-only reports. */
  fy: number;
};

export function filterPeriod(f: Pick<EsgFilter, "fy" | "range">): FilterPeriod {
  if (f.range) {
    const { from, to } = f.range;
    return {
      custom: true,
      from,
      to,
      months: monthsBetween(from, to),
      label: from === to ? monthLabel(from) : `${monthLabel(from)} – ${monthLabel(to)}`,
      fy: fyOfMonth(from),
    };
  }
  const from = `${f.fy}-04`;
  const to = `${f.fy + 1}-03`;
  return {
    custom: false,
    from,
    to,
    months: monthsBetween(from, to),
    label: `FY ${f.fy}-${String(f.fy + 1).slice(2)}`,
    fy: f.fy,
  };
}

/** A "YYYY-MM" month (or a "YYYY-MM-DD" date) inside the period. */
export const inPeriod = (p: Pick<FilterPeriod, "from" | "to">, monthOrDate: string) => {
  const ym = monthOrDate.slice(0, 7);
  return ym >= p.from && ym <= p.to;
};

/** A valid custom range: both months, from ≤ to, at most MAX_RANGE_MONTHS. */
export function rangeError(from: string, to: string): string | null {
  const ok = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
  if (!ok(from) || !ok(to)) return "Pick both months";
  if (from > to) return "“From” must not be after “To”";
  if (monthsBetween(from, to).length > MAX_RANGE_MONTHS)
    return `At most ${MAX_RANGE_MONTHS} months`;
  return null;
}

export const NO_PROJECT = "Without a project";

/** The project a site belongs to (SiteOps project, else its company). */
export function projectOf(s: Pick<Site, "projectName" | "companyName">) {
  return s.projectName?.trim() || s.companyName?.trim() || NO_PROJECT;
}

export function defaultFilter(): EsgFilter {
  return { project: null, siteIds: [], fy: currentFy(), range: null };
}

const KEY = "esg.filter.v1";

export function loadFilter(): EsgFilter {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultFilter();
    const f = JSON.parse(raw) as Partial<EsgFilter>;
    return {
      project: typeof f.project === "string" ? f.project : null,
      siteIds: Array.isArray(f.siteIds) ? f.siteIds.filter((x) => typeof x === "string") : [],
      fy: typeof f.fy === "number" ? f.fy : currentFy(),
      range:
        f.range &&
        typeof f.range.from === "string" &&
        typeof f.range.to === "string" &&
        !rangeError(f.range.from, f.range.to)
          ? { from: f.range.from, to: f.range.to }
          : null,
    };
  } catch {
    return defaultFilter();
  }
}

export function saveFilter(f: EsgFilter) {
  try {
    localStorage.setItem(KEY, JSON.stringify(f));
  } catch {
    /* private window: the filter just won't survive a reload */
  }
}

/** Active sites inside the filter (project, then the chosen sites). */
export function sitesInFilter<T extends Site>(sites: T[], f: EsgFilter): T[] {
  const active = sites.filter((s) => s.active);
  const inProject = f.project ? active.filter((s) => projectOf(s) === f.project) : active;
  const chosen = f.siteIds.length ? inProject.filter((s) => f.siteIds.includes(s.id)) : inProject;
  return chosen.sort((a, b) => a.name.localeCompare(b.name));
}

/** True when the filter narrows anything. */
export function isFiltered(f: EsgFilter) {
  return f.project !== null || f.siteIds.length > 0;
}
