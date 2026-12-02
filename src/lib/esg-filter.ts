/**
 * The ESG-wide filter: project, sites and financial year, shared by Home,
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
  /** April–March; 2026 = FY 2026-27. */
  fy: number;
};

export const NO_PROJECT = "Without a project";

/** The project a site belongs to (SiteOps project, else its company). */
export function projectOf(s: Pick<Site, "projectName" | "companyName">) {
  return s.projectName?.trim() || s.companyName?.trim() || NO_PROJECT;
}

export function defaultFilter(): EsgFilter {
  return { project: null, siteIds: [], fy: currentFy() };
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
