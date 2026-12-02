/**
 * Site EHS inspection checklist: the master (Setup → Inspection checklist)
 * and each site's changes (items switched off with a reason, site-only items).
 * Backend: app/routers/inspection_checklist.py.
 */
import { esgApi } from "@/lib/esg-api";
import type { PsArea } from "@/lib/esg-findings";

export type MasterItem = {
  id: string;
  key: string;
  label: string;
  category: string;
  psArea: PsArea | null;
  /** Empty = every site type. */
  siteTypeIds: string[];
  sort: number;
  active: boolean;
};

export type SiteMasterItem = MasterItem & {
  off: boolean;
  offReason: string | null;
  offBy: string | null;
};

export type SiteExtraItem = {
  id: string;
  key: string;
  label: string;
  category: string;
  psArea: PsArea | null;
  active: boolean;
};

/** One question a new inspection asks at the site. */
export type AskItem = {
  key: string;
  label: string;
  category: string;
  psArea: PsArea | null;
  source: "master" | "site";
};

export type SiteChecklist = {
  siteId: string;
  siteName: string;
  items: AskItem[];
  master: SiteMasterItem[];
  extras: SiteExtraItem[];
};

export const CHECK_CATEGORIES = ["OHS", "Fire", "Environment", "Waste", "Community", "Labour"];

export type MasterInput = {
  label: string;
  category: string;
  psArea?: PsArea | null;
  siteTypeIds?: string[];
};

export const listMasterItems = () => esgApi.get<{ items: MasterItem[] }>("/inspection-items");

export const createMasterItem = (body: MasterInput) =>
  esgApi.post<MasterItem>("/inspection-items", body);

export const updateMasterItem = (
  id: string,
  body: Partial<MasterInput> & { sort?: number; active?: boolean },
) => esgApi.patch<MasterItem>(`/inspection-items/${id}`, body);

const site = (siteId: string) => `/sites/${siteId}/inspection-checklist`;

export const getSiteChecklist = (siteId: string) => esgApi.get<SiteChecklist>(site(siteId));

export const switchItemOff = (siteId: string, itemId: string, reason: string) =>
  esgApi.put<SiteChecklist>(`${site(siteId)}/off/${itemId}`, { reason });

export const switchItemOn = (siteId: string, itemId: string) =>
  esgApi.del<SiteChecklist>(`${site(siteId)}/off/${itemId}`);

export const addSiteItem = (
  siteId: string,
  body: { label: string; category: string; psArea?: PsArea | null },
) => esgApi.post<SiteChecklist>(`${site(siteId)}/extras`, body);

export const updateSiteItem = (
  siteId: string,
  extraId: string,
  body: { label?: string; category?: string; psArea?: PsArea | null; active?: boolean },
) => esgApi.patch<SiteChecklist>(`${site(siteId)}/extras/${extraId}`, body);
