/**
 * Sites & compliance workflow backed by the ESG backend (app/routers/site_setup.py).
 *
 * Same `SitesWorkflow` interface as the browser-only version in esg-sites.ts, so
 * the screens don't care where data lives. Every write calls the API and then
 * re-reads `/site-setup/state`; checklist status is still derived on the client
 * (deriveView) from document rows, exactly as in local mode.
 *
 * `useSitesWorkflow()` picks the source: VITE_ESG_DATA_SOURCE=local forces the
 * browser version; otherwise the API is used, falling back to local sample data
 * (with `error` set, so the screen can say so) if the backend can't be reached.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ESG_DATA_SOURCE, EsgApiError, esgApi } from "./esg-api";
import { PEOPLE } from "./esg-data";
import {
  applicableItems,
  deriveView,
  setSitesSampleClock,
  useLocalSitesWorkflow,
  type ComplianceView,
  type SaveItemInput,
  type Site,
  type SiteDraft,
  type SitesState,
  type SitesWorkflow,
  type SiteStage,
  type SiteType,
  type TeamRole,
  type UploadDraft,
} from "./esg-sites";

const EMPTY: SitesState = {
  siteTypes: [],
  categories: [],
  subcategories: [],
  items: [],
  sites: [],
  siteCompliances: [],
  documents: [],
};

/** API returns null for absent optionals; the UI types use undefined. */
function nullsToUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(nullsToUndefined) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== null) out[k] = nullsToUndefined(v);
    return out as T;
  }
  return value;
}

const personLabel = (id: string, names?: Partial<Record<TeamRole, string>>, role?: TeamRole) =>
  (role && names?.[role]) || PEOPLE.find((p) => p.id === id)?.name || id;

export function useApiSitesWorkflow(enabled: boolean): SitesWorkflow {
  const [state, setState] = useState<SitesState>(EMPTY);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | undefined>();
  const stateRef = useRef(state);
  stateRef.current = state;

  const refresh = useCallback(async () => {
    const next = nullsToUndefined(await esgApi.get<SitesState>("/site-setup/state"));
    setState(next);
    stateRef.current = next;
    return next;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    refresh()
      .then(() => !cancelled && setError(undefined))
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [enabled, refresh]);

  /** Run a write, re-read state, surface failures as a toast and re-throw. */
  const write = useCallback(
    async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        const result = await fn();
        await refresh();
        return result;
      } catch (e) {
        const msg = e instanceof EsgApiError || e instanceof Error ? e.message : String(e);
        toast.error("Could not save", { description: msg });
        throw e;
      }
    },
    [refresh],
  );

  const views = useCallback(
    (match: (sc: SitesState["siteCompliances"][number]) => boolean) =>
      state.siteCompliances
        .filter(match)
        .map((sc) => deriveView(sc, state))
        .filter((v): v is ComplianceView => !!v),
    [state],
  );

  return useMemo<SitesWorkflow>(
    () => ({
      state,
      source: "api",
      loading,
      error,
      siteViews: (siteId) => views((sc) => sc.siteId === siteId),
      companyViews: (entityId) => views((sc) => !sc.siteId && sc.entityId === entityId),
      view: (id) => {
        const sc = state.siteCompliances.find((x) => x.id === id);
        return sc ? deriveView(sc, state) : null;
      },
      previewChecklist: (siteTypeId, also) => applicableItems(state.items, siteTypeId, also),

      saveTeamRole: (r) =>
        write(async () => {
          const { key, ...body } = r;
          if (key) await esgApi.patch(`/masters/team-roles/${key}`, body);
          else
            await esgApi.post("/masters/team-roles", {
              label: body.label,
              required: !!body.required,
            });
        }),
      saveSiteType: (t: Omit<SiteType, "id"> & { id?: string }) =>
        write(async () => {
          const body = {
            label: t.label,
            description: t.description,
            assessmentPath: t.assessmentPath ?? "",
            active: t.active,
          };
          if (t.id) await esgApi.patch(`/masters/site-types/${t.id}`, body);
          else await esgApi.post("/masters/site-types", body);
        }),
      saveCategory: (c) =>
        write(async () => {
          if (c.id)
            await esgApi.patch(`/masters/compliance-categories/${c.id}`, {
              name: c.name,
              ...(c.branch && { branch: c.branch }),
              ...(c.active !== undefined && { active: c.active }),
            });
          else
            await esgApi.post("/masters/compliance-categories", {
              name: c.name,
              branch: c.branch ?? "general",
              active: c.active ?? true,
            });
        }),
      saveSubcategory: (c) =>
        write(async () => {
          if (c.id)
            await esgApi.patch(`/masters/compliance-subcategories/${c.id}`, {
              name: c.name,
              categoryId: c.categoryId,
              ...(c.active !== undefined && { active: c.active }),
            });
          else
            await esgApi.post("/masters/compliance-subcategories", {
              categoryId: c.categoryId,
              name: c.name,
              active: c.active ?? true,
            });
        }),
      saveItem: (i: SaveItemInput) =>
        write(async () => {
          const existing = i.id ? stateRef.current.items.find((x) => x.id === i.id) : undefined;
          const body = {
            subcategoryId: i.subcategoryId,
            name: i.name,
            authority: i.authority,
            scope: i.scope,
            siteTypeIds: i.scope === "company" ? [] : i.siteTypeIds,
            requiredFrom: i.requiredFrom,
            hasExpiry: i.hasExpiry,
            validityMonths: i.hasExpiry ? (i.validityMonths ?? null) : null,
            leadDays: i.leadDays,
            ownerRole: i.ownerRole,
            docRequired: i.docRequired,
            mandatory: i.mandatory,
            active: i.active ?? existing?.active ?? true,
            branch: i.branch ?? null,
            complianceType: i.complianceType ?? "permit",
            companyTypeIds: i.scope === "company" ? (i.companyTypeIds ?? []) : [],
            reference: !!i.reference,
            pushToExisting: i.pushToExisting ?? true,
          };
          const r = i.id
            ? await esgApi.put<{ pushed: number }>(`/masters/compliance-items/${i.id}`, body)
            : await esgApi.post<{ pushed: number }>("/masters/compliance-items", body);
          return { pushed: r.pushed };
        }),
      setItemActive: (id, active, pushToExisting = true) =>
        write(async () => {
          await esgApi.patch(`/masters/compliance-items/${id}/active`, {
            active,
            pushToExisting,
          });
        }),

      saveCompanyType: (t) =>
        write(async () => {
          if (t.id)
            await esgApi.patch(`/masters/company-types/${t.id}`, {
              label: t.label,
              ...(t.description !== undefined && { description: t.description }),
              ...(t.active !== undefined && { active: t.active }),
            });
          else
            await esgApi.post("/masters/company-types", {
              label: t.label,
              description: t.description ?? "",
              active: t.active ?? true,
            });
        }),
      setCompanyType: (entityId, typeId) =>
        write(async () => {
          await esgApi.put("/companies/type", { entityId, companyTypeId: typeId });
        }),
      addCompanyItem: (entityId, itemId) =>
        write(async () => {
          await esgApi.post("/company-compliances/manual", { entityId, itemId });
        }),
      addCustomItem: (holder, d) =>
        write(async () => {
          await esgApi.post("/custom-items", {
            ...(holder.siteId ? { siteId: holder.siteId } : { entityId: holder.entityId }),
            subcategoryId: d.subcategoryId,
            name: d.name,
            authority: d.authority ?? "",
            hasExpiry: d.reference ? false : d.hasExpiry,
            validityMonths: d.reference || !d.hasExpiry ? null : (d.validityMonths ?? null),
            leadDays: d.leadDays ?? 90,
            ownerRole: d.ownerRole,
            docRequired: d.docRequired ?? true,
            reference: d.reference,
            complianceType: d.complianceType ?? "permit",
          });
        }),

      onboardSite: (draft: SiteDraft, opts) =>
        write(async () => {
          const team = Object.fromEntries(
            Object.entries(draft.team)
              .filter(([, id]) => !!id)
              .map(([role, id]) => [
                role,
                { id, name: personLabel(id!, draft.teamNames, role as TeamRole) },
              ]),
          );
          return esgApi.post<{ id: string }>("/sites", {
            siteopsId: draft.siteopsId,
            siteopsCode: draft.siteopsCode,
            name: draft.name,
            location: draft.location ?? null,
            projectName: draft.projectName ?? null,
            entityId: draft.entityId,
            companyName: draft.companyName ?? null,
            organisationRef: draft.organisationRef ?? null,
            organisationName: draft.organisationName ?? null,
            siteTypeId: draft.siteTypeId,
            alsoSiteTypeIds: draft.alsoSiteTypeIds ?? [],
            stage: draft.stage,
            codDate: draft.codDate || null,
            team,
            naReasons: opts.naReasons,
            extraItemIds: opts.extraItemIds,
            selectedItemIds: opts.selectedItemIds,
          });
        }).then(({ id }) => {
          const site = stateRef.current.sites.find((s) => s.id === id);
          return site ?? ({ ...draft, id, onboardedOn: "", active: true } as Site);
        }),
      setSiteStage: (siteId: string, stage: SiteStage) =>
        write(async () => {
          await esgApi.patch(`/sites/${siteId}/stage`, { stage });
        }),
      deleteSite: (siteId: string, confirmName: string) =>
        write(async () => {
          await esgApi.del(`/sites/${siteId}?confirm=${encodeURIComponent(confirmName)}`);
        }),
      setSiteTeamMember: (siteId, role, person) =>
        write(async () => {
          await esgApi.patch(`/sites/${siteId}/team`, { role, member: person });
        }),

      markNotApplicable: (scId, reason) =>
        write(async () => {
          await esgApi.post(`/site-compliances/${scId}/not-applicable`, { reason });
        }),
      markApplicable: (scId) =>
        write(async () => {
          await esgApi.post(`/site-compliances/${scId}/applicable`);
        }),
      addManualItem: (siteId, itemId) =>
        write(async () => {
          await esgApi.post(`/sites/${siteId}/manual-items`, { itemId });
        }),

      // `by` is ignored: the backend records the signed-in user.
      uploadDocument: (scId, d: UploadDraft) =>
        write(async () => {
          await esgApi.post(`/site-compliances/${scId}/documents`, {
            ...d,
            expiryDate: d.expiryDate || null,
          });
        }),
      markDocumentReviewed: (docId) =>
        write(async () => {
          await esgApi.post(`/compliance-documents/${docId}/mark-reviewed`);
        }),
      verifyDocument: (docId) =>
        write(async () => {
          await esgApi.post(`/compliance-documents/${docId}/verify`);
        }),
      rejectDocument: (docId, reason) =>
        write(async () => {
          await esgApi.post(`/compliance-documents/${docId}/reject`, { reason });
        }),
      deleteDocument: (docId) =>
        write(async () => {
          await esgApi.del(`/compliance-documents/${docId}`);
          return true;
        }).catch(() => false),
      withdrawDocument: (docId, reason) =>
        write(async () => {
          await esgApi.post(`/compliance-documents/${docId}/withdraw`, { reason });
        }),
      resetDemo: async () => {
        toast("Reset is only for local sample data", {
          description: "Data in the ESG backend is not reset from here.",
        });
      },
    }),
    [state, loading, error, views, write],
  );
}

/**
 * The hook the screens use. The ESG backend by default; local sample data only
 * when VITE_ESG_DATA_SOURCE=local (development). If the backend can't be used,
 * the screens show `error` — never sample data.
 */
export function useSitesWorkflow(): SitesWorkflow {
  const wantApi = ESG_DATA_SOURCE === "api";
  const api = useApiSitesWorkflow(wantApi);
  const local = useLocalSitesWorkflow();
  // Sample data is written around the demo date; real data uses today.
  setSitesSampleClock(!wantApi);
  return wantApi ? api : local;
}
