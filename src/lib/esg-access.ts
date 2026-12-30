/**
 * Setup → Users & access: who has ESG access and with which role.
 * People sign in through SiteOps; ESG decides what they may do.
 * Backend: app/routers/access.py.
 */
import { useEffect, useMemo, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "@/lib/esg-api";

export type AccessRole = {
  key: string;
  name: string;
  description: string | null;
  permissions: string[];
};

export type AccessOptions = {
  roles: AccessRole[];
  /** permission key → description */
  permissions: Record<string, string>;
  /** what a role can be limited to */
  projects: { ref: string; name: string }[];
  sites: { ref: string; name: string; projectName: string | null }[];
};

export type AccessGrant = {
  id: string;
  roleKey: string;
  roleName: string;
  projectRef: string | null;
  projectName: string | null;
  siteRef: string | null;
  siteName: string | null;
};

export type AccessUser = {
  id: string;
  username: string;
  name: string;
  email: string | null;
  siteopsUserId: string | null;
  active: boolean;
  grants: AccessGrant[];
};

export type GrantInput = { roleKey: string; projectRef?: string | null; siteRef?: string | null };

export const getAccessOptions = () => esgApi.get<AccessOptions>("/access/roles");

export const listAccessUsers = () =>
  esgApi.get<{ users: AccessUser[]; me: string }>("/access/users");

export const addAccessUser = (
  body: GrantInput & { email: string; name: string; siteopsUserId?: string },
) => esgApi.post<AccessUser>("/access/users", body);

export const addGrant = (userId: string, body: GrantInput) =>
  esgApi.post<AccessUser>(`/access/users/${userId}/grants`, body);

export const removeGrant = (userId: string, grantId: string) =>
  esgApi.del<AccessUser>(`/access/users/${userId}/grants/${grantId}`);

export const setUserActive = (userId: string, active: boolean) =>
  esgApi.patch<AccessUser>(`/access/users/${userId}`, { active });

/** Every role goes and they cannot sign in; adding them again restores the account. */
export const deleteAccessUser = (userId: string) =>
  esgApi.del<{ deleted: string }>(`/access/users/${userId}`);

/** "All sites", "Project: MBMT" or "Site: Dhule". */
export function grantScope(g: AccessGrant): string {
  if (g.siteRef) return `Site: ${g.siteName ?? g.siteRef}`;
  if (g.projectRef) return `Project: ${g.projectName ?? g.projectRef}`;
  return "All sites";
}

/* ------------------------------ my own access ------------------------------ */

export type MyAccess = {
  loading: boolean;
  /** The broadest role, e.g. "admin", "site_manager". */
  role: string | null;
  /** The signed-in person's username — the "by" ref on what they submit / upload. */
  me: string | null;
  permissions: ReadonlySet<string>;
  /** True when the signed-in person holds `permission` (on at least one site). */
  can: (permission: string) => boolean;
  /** True when they hold any of these. */
  canAny: (...permissions: string[]) => boolean;
};

/**
 * What the signed-in person may do (`GET /auth/whoami`). Used to hide tabs and
 * buttons they cannot use; the backend enforces it regardless. In local sample
 * mode (no backend) everything is shown.
 */
export function useMyAccess(): MyAccess {
  const local = ESG_DATA_SOURCE !== "api";
  const [state, setState] = useState<{
    role: string | null;
    me: string | null;
    perms: Set<string>;
  } | null>(local ? { role: "admin", me: null, perms: new Set() } : null);
  useEffect(() => {
    if (local) return;
    let live = true;
    esgApi
      .get<{ role: string; username: string; permissions: string[] }>("/auth/whoami")
      .then(
        (r) => live && setState({ role: r.role, me: r.username, perms: new Set(r.permissions) }),
      )
      .catch(() => live && setState({ role: null, me: null, perms: new Set() }));
    return () => {
      live = false;
    };
  }, [local]);
  return useMemo(() => {
    const perms = state?.perms ?? new Set<string>();
    const can = (p: string) => local || perms.has(p);
    return {
      loading: state === null,
      role: state?.role ?? null,
      me: state?.me ?? null,
      permissions: perms,
      can,
      canAny: (...ps: string[]) => ps.some(can),
    };
  }, [state, local]);
}

/** Which permission opens each ESG tab. */
export const AREA_ACCESS: Record<string, string[]> = {
  masters: ["master.view", "access.manage"],
  review: ["data.review", "data.approve", "document.review"],
};
/** Every other tab needs `site.view`. */
export const canOpenArea = (a: Pick<MyAccess, "canAny">, area: string) =>
  a.canAny(...(AREA_ACCESS[area] ?? ["site.view"]));
