/**
 * SiteOps → ESG data layer for sites.
 *
 * SiteOps owns the hierarchy Organisation → Company → Project → Site. ESG only
 * reads it (GET /onboarding/sites + /onboarding/sites/tree) and links its own
 * profile by SiteOps site id; a site's company comes from SiteOps, it is never
 * typed into ESG. Screens call this hook, never the API directly.
 *
 * When SiteOps cannot be reached (offline, no access, CORS), the hook falls
 * back to a small sample list and says so via `source: "sample"` — the screen
 * must show that, so nobody onboards a sample site thinking it is real.
 */
import { useCallback, useEffect, useState } from "react";
import {
  fetchSiteOpsUsers,
  fetchSitesDropdown,
  fetchSiteTree,
  type SiteDropdownItem,
  type SiteTreeNode,
} from "./readiness/api";
import { PEOPLE } from "./esg-data";

export type SiteOpsSite = {
  id: string;
  code: string;
  name: string;
  location?: string;
  projectName?: string;
  /** From the SiteOps tree: the company (legal entity) the site belongs to. */
  companyId?: string;
  companyName?: string;
  /** "org:<SiteOps organisation id>" — the parent company; holds the Group checklist. */
  organisationRef?: string;
  organisationName?: string;
  active: boolean;
};

export type SiteOpsSource = "siteops" | "sample";

const ORG = { organisationRef: "org:sample", organisationName: "Transvolt" };
const MBMT = { companyId: "mbmt", companyName: "MBMT", ...ORG };
const SILVASSA = { companyId: "silvassa", companyName: "Silvassa", ...ORG };

const SAMPLE_SITES: SiteOpsSite[] = [
  {
    id: "sample-bhayandar",
    code: "BHY-01",
    name: "Bhayandar Depot",
    location: "Mira-Bhayandar, Maharashtra",
    projectName: "MBMT",
    ...MBMT,
    active: true,
  },
  {
    id: "sample-kashimira",
    code: "KSM-01",
    name: "Kashimira Depot",
    location: "Mira-Bhayandar, Maharashtra",
    projectName: "MBMT",
    ...MBMT,
    active: true,
  },
  {
    id: "sample-silvassa-depot",
    code: "SLV-01",
    name: "Silvassa Depot",
    location: "Silvassa, Dadra & Nagar Haveli",
    projectName: "Silvassa",
    ...SILVASSA,
    active: true,
  },
  {
    id: "sample-ulhasnagar",
    code: "ULH-01",
    name: "Ulhasnagar Depot",
    location: "Ulhasnagar, Maharashtra",
    projectName: "MBMT",
    ...MBMT,
    active: true,
  },
  {
    id: "sample-thane-old",
    code: "THN-00",
    name: "Thane Old Yard",
    location: "Thane, Maharashtra",
    projectName: "MBMT",
    ...MBMT,
    active: false,
  },
];

type Lineage = Pick<
  SiteOpsSite,
  "companyId" | "companyName" | "organisationRef" | "organisationName"
>;

const isType = (n: SiteTreeNode, re: RegExp) => re.test(String(n.type ?? ""));

/**
 * Walk the tree once; for every site leaf remember its company/organisation.
 * Keys: the leaf's value and id (as strings) and its label, so a site can be
 * matched by id first and by name as a fallback.
 * If parents carry no recognisable type, the chain is read by position:
 * organisation → company → project → site.
 */
function lineageIndex(tree: SiteTreeNode[]): Map<string, Lineage> {
  const index = new Map<string, Lineage>();
  const walk = (nodes: SiteTreeNode[], path: SiteTreeNode[]) => {
    for (const node of nodes) {
      if (isType(node, /^site$/i)) {
        const company =
          [...path].reverse().find((p) => isType(p, /compan/i)) ??
          (path.length >= 2 ? path[path.length - 2] : undefined);
        const org =
          path.find((p) => isType(p, /organi[sz]/i)) ?? (path.length >= 3 ? path[0] : undefined);
        const lineage: Lineage = {
          companyId: company ? String(company.value ?? company.id ?? company.label) : undefined,
          companyName: company?.label,
          organisationRef: org ? `org:${org.value ?? org.id ?? org.label}` : undefined,
          organisationName: org?.label,
        };
        for (const key of [node.value, node.id, node.label]) {
          if (key !== undefined && key !== null && key !== "") index.set(String(key), lineage);
        }
      } else if (node.children?.length) {
        walk(node.children, [...path, node]);
      }
    }
  };
  walk(tree, []);
  return index;
}

function fromApi(s: SiteDropdownItem, index: Map<string, Lineage>): SiteOpsSite {
  const lineage = index.get(String(s.id)) ?? index.get(s.name) ?? {};
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    location: s.location || undefined,
    projectName: s.project_name || undefined,
    ...lineage,
    active: s.is_active !== false,
  };
}

export function useSiteOpsSites(enabled = true) {
  const [sites, setSites] = useState<SiteOpsSite[]>([]);
  const [source, setSource] = useState<SiteOpsSource>("siteops");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // The tree only adds company/organisation; a failure there must not
      // hide the site list itself.
      const [rows, tree] = await Promise.all([
        fetchSitesDropdown(),
        fetchSiteTree().catch(() => [] as SiteTreeNode[]),
      ]);
      const index = lineageIndex(tree);
      setSites(rows.map((r) => fromApi(r, index)));
      setSource("siteops");
    } catch (e) {
      setSites(SAMPLE_SITES);
      setSource("sample");
      setError(e instanceof Error ? e.message : "SiteOps could not be reached");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  return { sites, source, loading, error, reload: load };
}

/* --------------------------------- people --------------------------------- */

/** A SiteOps user who can be named owner of a site role / checklist row. */
export type SiteOpsPerson = {
  id: string;
  name: string;
  code?: string;
  email?: string;
  role?: string;
  /** Mapped to the site in SiteOps — listed first in pickers. */
  onSite: boolean;
};

const SAMPLE_PEOPLE: SiteOpsPerson[] = PEOPLE.map((p) => ({
  id: p.id,
  name: p.name,
  role: p.role,
  onSite: false,
}));

/**
 * People for owner pickers: SiteOps users mapped to `siteopsSiteId` first, then
 * everyone else who matches `search` (server-side, typed ≥ 2 chars). Owners are
 * saved as SiteOps id + name, so My Tasks can match them to whoever signs in.
 * Falls back to the sample people (source "sample") when SiteOps fails — the
 * screen must say so, as an owner picked from samples cannot sign in.
 */
export function useSiteOpsPeople(
  siteopsSiteId: string | undefined,
  search: string,
  enabled = true,
) {
  const [onSite, setOnSite] = useState<SiteOpsPerson[]>([]);
  const [found, setFound] = useState<SiteOpsPerson[]>([]);
  const [source, setSource] = useState<SiteOpsSource>("siteops");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Users mapped to the site (sample sites have no SiteOps id → skip).
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const real = siteopsSiteId && !siteopsSiteId.startsWith("sample-");
    setLoading(true);
    setError(null);
    fetchSiteOpsUsers(real ? { siteId: siteopsSiteId } : {})
      .then((rows) => {
        if (!live) return;
        setOnSite(
          rows.map((u) => ({
            id: u.id,
            name: u.full_name,
            code: u.employee_code,
            email: u.email,
            role: u.role,
            onSite: !!real,
          })),
        );
        setSource("siteops");
      })
      .catch((e) => {
        if (!live) return;
        setOnSite(SAMPLE_PEOPLE);
        setSource("sample");
        setError(e instanceof Error ? e.message : "SiteOps users could not be loaded");
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [siteopsSiteId, enabled]);

  // Anyone in SiteOps matching the search (debounced).
  const needle = search.trim();
  useEffect(() => {
    if (!enabled || source !== "siteops" || needle.length < 2) {
      setFound([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      fetchSiteOpsUsers({ search: needle })
        .then((rows) => {
          if (!live) return;
          setFound(
            rows.map((u) => ({
              id: u.id,
              name: u.full_name,
              code: u.employee_code,
              email: u.email,
              role: u.role,
              onSite: false,
            })),
          );
        })
        .catch(() => live && setFound([]));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [needle, enabled, source]);

  const q = needle.toLowerCase();
  const match = (p: SiteOpsPerson) =>
    !q || [p.name, p.code, p.email, p.role].some((v) => v?.toLowerCase().includes(q));
  const seen = new Set<string>();
  const people = [...onSite.filter(match), ...found].filter((p) =>
    seen.has(p.id) ? false : (seen.add(p.id), true),
  );

  return { people, source, loading, error };
}
