// src/lib/readiness/api.ts
import { AUTH_API_BASE } from "../auth";

// SiteOps base (dev: via the /siteops-api proxy; see src/lib/auth.ts).
const API_BASE = AUTH_API_BASE;

/**
 * The SiteOps token from Microsoft sign-in (/auth/callback) or the dev bypass.
 * The earlier fallback that auto-logged into SiteOps with a hardcoded admin
 * username/password was removed: credentials must never live in frontend code,
 * and SiteOps is now the shared platform (platform-service). No token → the
 * caller gets a 401 and the user signs in again.
 */
async function getAuthToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("token");
}

async function fetchApi(endpoint: string, options: RequestInit = {}) {
  const token = await getAuthToken();

  const headers: HeadersInit = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    if (response.status === 401) {
      localStorage.removeItem("token");
    }
    let errorMsg = `SiteOps error ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
    try {
      const data = await response.json();
      // FastAPI-style {detail} or SiteOps' {result, message, error}
      if (data.detail)
        errorMsg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      else if (typeof data.message === "string" && data.message)
        errorMsg = `${data.message} (SiteOps ${response.status})`;
    } catch {
      // not JSON — keep the status
    }
    throw new Error(errorMsg);
  }

  return response.json();
}

// --- Interfaces ---

export interface ChecklistItemResponse {
  id: string;
  name: string;
  team: string;
  default_owner: string;
  priority: string;
  spend_type: string;
  category: string;
  default_sla_days: number | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SiteReadinessMatrixItem {
  readiness_id: string;
  site_id: string;
  site_name: string;
  checklist_item_id: string;
  checklist_name: string;
  team: string;
  owner: string | null;
  deadline: string | null;
  priority: string;
  spend_type: string;
  category: string;
  status: string;
  classification: string;
}

export interface ChartDataPoint {
  name: string;
  value: number;
}

export interface DashboardStatsResponse {
  items_in_scope: number;
  applicable_cells: number;
  cells_ready: number;
  overall_readiness_pct: number;
  workstream_classification: {
    completed: number;
    on_track: number;
    at_risk: number;
    delayed: number;
  };
  readiness_by_type: ChartDataPoint[];
  spend_mix: ChartDataPoint[];
  status_mix: ChartDataPoint[];
  readiness_across_sites: ChartDataPoint[];
}

export interface ReadinessSnapshotResponse {
  id: string;
  snapshot_date: string;
  site_id: string | null;
  total_items: number;
  done_items: number;
  readiness_pct: number;
  created_at: string;
}

export interface SiteDropdownItem {
  id: string;
  name: string;
  code: string;
  location?: string;
  is_active?: boolean;
  site_type?: string;
  project_id?: string;
  project_name?: string;
}

// --- API Functions ---

/**
 * Every page of /onboarding/sites. SiteOps caps page_size (100), so a single
 * call silently drops sites once there are more than that — walk the pages
 * until the reported total is reached (or a page comes back short).
 */
async function fetchAllSiteRows(): Promise<any[]> {
  const PAGE_SIZE = 100;
  const MAX_PAGES = 50; // safety stop
  const rows: any[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetchApi(`/onboarding/sites?page=${page}&page_size=${PAGE_SIZE}`);
    const data: any[] = res?.data || [];
    rows.push(...data);
    const p = res?.pagination;
    const totalPages =
      p?.total_pages ?? (p?.total_items ? Math.ceil(p.total_items / PAGE_SIZE) : undefined);
    if (data.length < PAGE_SIZE || (totalPages !== undefined && page >= totalPages)) break;
  }
  return rows;
}

export async function fetchSitesDropdown(): Promise<SiteDropdownItem[]> {
  // Some SiteOps roles may read the dropdown but not the full site list (and
  // the other way round), so either one failing is fine; both failing is not.
  const [list, drop] = await Promise.allSettled([
    fetchAllSiteRows(),
    fetchApi("/onboarding/sites/dropdown"),
  ]);
  if (list.status === "rejected" && drop.status === "rejected") {
    const why = list.reason instanceof Error ? list.reason.message : String(list.reason);
    throw new Error(
      /permission|forbidden/i.test(why)
        ? "your SiteOps account is not allowed to see the site list — ask the SiteOps admin to give it access to onboarding sites"
        : why,
    );
  }
  const listRows: any[] = list.status === "fulfilled" ? list.value : [];
  const dropRes = drop.status === "fulfilled" ? drop.value : { data: [] };
  return mergeSiteRows(listRows, dropRes?.data || []);
}

/** SiteOps' paged site list + its dropdown (site type, extra sites) → one list. */
export function mergeSiteRows(listRows: any[], dropdownSites: any[]): SiteDropdownItem[] {
  const dropById = new Map(dropdownSites.map((d) => [String(d.id), d]));

  const out: SiteDropdownItem[] = listRows.map((site: any) => {
    const dropItem = dropById.get(String(site.id));
    return {
      id: site.id,
      name: site.name,
      code: site.code,
      location: site.location,
      is_active: site.is_active,
      site_type: dropItem?.site_type || site.site_type || "—",
      project_id: site.project_id,
      project_name: site.project_name,
    };
  });

  // Sites the dropdown knows about but the list did not return — keep them too.
  const seen = new Set(out.map((s) => String(s.id)));
  for (const d of dropdownSites) {
    if (seen.has(String(d.id))) continue;
    out.push({
      id: d.id,
      name: d.name ?? d.label ?? String(d.id),
      code: d.code ?? "",
      location: d.location,
      is_active: d.is_active,
      site_type: d.site_type || "—",
      project_id: d.project_id,
      project_name: d.project_name,
    });
  }
  return out;
}

/** A SiteOps user, as GET /users/ returns it (fields beyond these vary). */
export interface SiteOpsUserItem {
  id: string;
  full_name: string;
  employee_code?: string;
  email?: string;
  role?: string;
}

/**
 * Active SiteOps users — same call SiteOps' own Users screen makes
 * (ea-platform src/API/UserApi.js). `siteId` limits to users mapped to that
 * site; `search` matches name / code on the server.
 */
export async function fetchSiteOpsUsers(
  opts: { siteId?: string; search?: string } = {},
): Promise<SiteOpsUserItem[]> {
  const params = new URLSearchParams({ is_active: "true", pagination: "false" });
  if (opts.siteId) params.append("site_id", opts.siteId);
  if (opts.search) params.append("search", opts.search);
  const res = await fetchApi(`/users/?${params.toString()}`);
  const rows: any[] = Array.isArray(res?.data) ? res.data : (res?.data?.items ?? []);
  return mapSiteOpsUsers(rows);
}

/** SiteOps /users rows → the fields ESG uses. */
export function mapSiteOpsUsers(rows: any[]): SiteOpsUserItem[] {
  return rows
    .filter((u) => u && u.id !== undefined && u.id !== null)
    .map((u) => {
      const role = Array.isArray(u.roles)
        ? u.roles
            .map((r: any) => (typeof r === "string" ? r : r?.name))
            .filter(Boolean)
            .join(", ")
        : (u.role_name ?? u.role ?? undefined);
      return {
        id: String(u.id),
        full_name:
          u.full_name ||
          [u.first_name, u.last_name].filter(Boolean).join(" ") ||
          u.username ||
          String(u.id),
        employee_code: u.employee_code || undefined,
        email: u.email || undefined,
        role: role || undefined,
      };
    });
}

/** A node of SiteOps' Organisation → Company → Project → Site tree. */
export interface SiteTreeNode {
  label: string;
  value: string | number;
  type?: string; // "site" for leaves; parents carry their level (organisation/company/project)
  id?: string | number;
  children?: SiteTreeNode[];
}

/** SiteOps hierarchy (same call SiteOps' own Create User screen makes). */
export async function fetchSiteTree(): Promise<SiteTreeNode[]> {
  const res = await fetchApi("/onboarding/sites/tree?is_active=true");
  return res?.data?.tree ?? [];
}

export async function fetchChecklistItems(): Promise<{
  items: ChecklistItemResponse[];
  total: number;
}> {
  return fetchApi("/site-readiness/checklist-items?page=1&page_size=100&is_active=true").then(
    (res) => {
      const items = [...res.data].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      return {
        items,
        total: res.pagination?.total_items || res.data.length,
      };
    },
  );
}

export async function createChecklistItem(
  data: Partial<ChecklistItemResponse>,
): Promise<ChecklistItemResponse> {
  return fetchApi("/site-readiness/checklist-items", {
    method: "POST",
    body: JSON.stringify(data),
  }).then((res) => res.data); // Assuming ok(data) returns { data: ... }
}

export async function updateChecklistItem(
  id: string,
  data: Partial<ChecklistItemResponse>,
): Promise<ChecklistItemResponse> {
  return fetchApi(`/site-readiness/checklist-items/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  }).then((res) => res.data);
}

export async function deleteChecklistItem(id: string): Promise<void> {
  await fetchApi(`/site-readiness/checklist-items/${id}`, {
    method: "DELETE",
  });
}

export async function fetchMatrix(
  siteId?: string,
  projectId?: string,
): Promise<SiteReadinessMatrixItem[]> {
  const params = new URLSearchParams();
  if (siteId) params.append("site_id", siteId);
  if (projectId) params.append("project_id", projectId);
  const url = `/site-readiness/readiness/matrix${params.toString() ? "?" + params.toString() : ""}`;
  return fetchApi(url).then((res) => res.data);
}

export async function fetchPendingQueue(
  siteId?: string,
  projectId?: string,
): Promise<SiteReadinessMatrixItem[]> {
  const params = new URLSearchParams();
  if (siteId) params.append("site_id", siteId);
  if (projectId) params.append("project_id", projectId);
  const url = `/site-readiness/readiness/pending${params.toString() ? "?" + params.toString() : ""}`;
  return fetchApi(url).then((res) => res.data);
}

export async function fetchDashboardStats(projectId?: string): Promise<DashboardStatsResponse> {
  const url = projectId
    ? `/site-readiness/readiness/stats/dashboard?project_id=${projectId}`
    : "/site-readiness/readiness/stats/dashboard";
  return fetchApi(url).then((res) => res.data);
}

export async function fetchGlobalStats(): Promise<any> {
  return fetchApi("/site-readiness/readiness/stats/global").then((res) => res.data);
}

export async function fetchSnapshots(): Promise<ReadinessSnapshotResponse[]> {
  return fetchApi("/site-readiness/snapshots").then((res) => res.data);
}

export async function updateSiteReadiness(id: string, data: any): Promise<any> {
  return fetchApi(`/site-readiness/readiness/${id}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  }).then((res) => res.data);
}
