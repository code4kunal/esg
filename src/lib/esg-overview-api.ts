/**
 * Overview, NC Register, Escalations & Indicator Value workflow backed by the
 * ESG backend (/aggregation/nc-register, /aggregation/escalations, /indicator-values).
 *
 * Provides reactive hooks for the Home ("overview") dashboard with transparent
 * fallback to local derivation if running in local mode or if the backend is unreachable.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ESG_DATA_SOURCE, EsgApiError, esgApi } from "./esg-api";
import { buildNcRegister, type NcItem } from "./esg-nc";
import { generateEscalations } from "./esg-escalations";
import type { ScopeSel, EsgNotification } from "./esg-data";
import type { AuditWorkflow } from "./esg-audit";
import type { MonitoringWorkflow } from "./esg-monitoring";

export type IndicatorDef = {
  id: string;
  code: string;
  name: string;
  unit: string;
  scope: string;
  maps_to: string[];
  ghg_factor_key: string | null;
  definition?: string;
  active: boolean;
};

export type IndicatorValueRecord = {
  id: string;
  project_id: string;
  site_id: string;
  period: string;
  status: "draft" | "submitted" | "reviewed" | "approved" | "returned";
  responsible_user_id: string;
  reviewer_user_id?: string;
  return_reason?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
  values: Record<string, number>;
};

/* -------------------------------- NC Register ------------------------------- */

export function useNcRegisterApi(
  audience: "internal" | "external",
  scope: ScopeSel,
  period: string,
  audit: AuditWorkflow,
  monitoring: MonitoringWorkflow,
) {
  const [data, setData] = useState<NcItem[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | undefined>();

  // Callers often pass a fresh object (`{ entityId }`) each render. Depending on
  // the object would recreate `load` every render → effect → setData → render…
  // an endless loop that freezes the page. Depend on its values instead.
  const { entityId, depotId } = scope;

  const load = useCallback(async () => {
    const scope: ScopeSel = { entityId, depotId };
    if (ESG_DATA_SOURCE === "local") {
      setData(buildNcRegister(scope, period, audit, monitoring));
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const params = new URLSearchParams({ audience });
      if (scope.entityId) params.append("entity_id", scope.entityId);
      if (scope.depotId) params.append("depot_id", scope.depotId);

      const serverRows = await esgApi.get<any[]>(`/aggregation/nc-register?${params.toString()}`);
      // Map server representation to client NcItem shape
      const mapped: NcItem[] = serverRows.map((r) => {
        let sourceKind: NcItem["source"] = "permit";
        let backlink: NcItem["backlink"] = { kind: "record", recordId: r.id };

        if (r.source_type === "audit_findings") {
          sourceKind = "internal-audit";
          backlink = { kind: "esms", sub: "audits" };
        } else if (r.source_type === "monitoring_readings") {
          sourceKind = "monitoring";
          backlink = { kind: "esms", sub: "monitoring" };
        }

        return {
          id: r.id,
          ref: r.display_ref || `NC-${String(r.id).slice(0, 8)}`,
          source: sourceKind,
          title: r.remarks || "Non-Compliance Finding",
          entityId: r.entity_id,
          depotId: r.depot_id,
          raisedDate: new Date(Date.now() - (r.age_days || 0) * 86400000).toISOString(),
          ageDays: r.age_days || 0,
          actionStatus: "open",
          remarks: r.remarks,
          withheldExternal: !!r.withheld_external,
          backlink,
        };
      });
      setData(mapped);
      setError(undefined);
    } catch (e) {
      // Fallback to local computation
      setData(buildNcRegister(scope, period, audit, monitoring));
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [audience, entityId, depotId, period, audit, monitoring]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, error, refresh: load };
}

/* ------------------------------- Escalations -------------------------------- */

export function useEscalationsApi(email: string | null = null, role?: string) {
  const [data, setData] = useState<EsgNotification[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE === "local") {
      setData(generateEscalations(email));
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const q = role ? `?role=${role}` : "";
      const rows = await esgApi.get<any[]>(`/aggregation/escalations${q}`);
      const mapped: EsgNotification[] = rows.map((r) => ({
        id: r.id,
        kind: "escalation",
        title: `Overdue Escalation (Level ${r.level ?? 1})`,
        detail: `Item is ${r.days_overdue || 0} days overdue (escalated to ${r.escalated_to_role || "owner"}).`,
        when: r.computed_at || new Date().toISOString(),
        severity: r.severity || "escalated",
        level: r.level || 1,
        sourceType: r.source_type,
        sourceId: r.source_id,
        daysOverdue: r.days_overdue,
        owner: r.owner_user_id ? String(r.owner_user_id) : "Unassigned",
        escalatedTo: r.escalated_to_role || "None",
      }));
      setData(mapped);
      setError(undefined);
    } catch (e) {
      setData(generateEscalations(email));
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [email, role]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, error, refresh: load };
}

/* --------------------------- Indicator Workflow ----------------------------- */

export function useIndicatorWorkflowApi(period?: string, projectId?: string, siteId?: string) {
  const [definitions, setDefinitions] = useState<IndicatorDef[]>([]);
  const [records, setRecords] = useState<IndicatorValueRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const refresh = useCallback(async () => {
    if (ESG_DATA_SOURCE === "local") return;

    try {
      setLoading(true);
      const [defs, recs] = await Promise.all([
        esgApi.get<IndicatorDef[]>("/indicators"),
        (() => {
          const params = new URLSearchParams();
          if (period && period !== "all") params.append("period", period);
          if (projectId && projectId !== "all") params.append("project_id", projectId);
          if (siteId && siteId !== "all") params.append("site_id", siteId);
          const qs = params.toString();
          return esgApi.get<IndicatorValueRecord[]>(`/indicator-values${qs ? `?${qs}` : ""}`);
        })(),
      ]);

      setDefinitions(defs);
      setRecords(recs);
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [period, projectId, siteId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saveDraft = useCallback(
    async (payload: {
      projectId: string;
      siteId: string;
      period: string;
      values: Record<string, number>;
    }) => {
      try {
        const res = await esgApi.post<IndicatorValueRecord>("/indicator-values", {
          project_id: payload.projectId,
          site_id: payload.siteId,
          period: payload.period,
          values: payload.values,
        });
        toast.success("Draft saved successfully");
        await refresh();
        return res;
      } catch (e) {
        const msg = e instanceof EsgApiError ? e.message : String(e);
        toast.error("Failed to save draft", { description: msg });
        throw e;
      }
    },
    [refresh],
  );

  const submit = useCallback(
    async (ivId: string) => {
      try {
        const res = await esgApi.patch<IndicatorValueRecord>(
          `/indicator-values/${ivId}/submit`,
          {},
        );
        toast.success("Indicator value submitted for review");
        await refresh();
        return res;
      } catch (e) {
        const msg = e instanceof EsgApiError ? e.message : String(e);
        toast.error("Could not submit", { description: msg });
        throw e;
      }
    },
    [refresh],
  );

  const review = useCallback(
    async (ivId: string) => {
      try {
        const res = await esgApi.patch<IndicatorValueRecord>(
          `/indicator-values/${ivId}/review`,
          {},
        );
        toast.success("Entry reviewed and forwarded to approver");
        await refresh();
        return res;
      } catch (e) {
        const msg = e instanceof EsgApiError ? e.message : String(e);
        toast.error("Could not review", { description: msg });
        throw e;
      }
    },
    [refresh],
  );

  const approve = useCallback(
    async (ivId: string) => {
      try {
        const res = await esgApi.patch<IndicatorValueRecord>(
          `/indicator-values/${ivId}/approve`,
          {},
        );
        toast.success("Entry approved and locked for reporting");
        await refresh();
        return res;
      } catch (e) {
        const msg = e instanceof EsgApiError ? e.message : String(e);
        toast.error("Could not approve", { description: msg });
        throw e;
      }
    },
    [refresh],
  );

  const returnRecord = useCallback(
    async (ivId: string, reason: string) => {
      if (!reason.trim()) {
        toast.error("Reason is required to return a record");
        return;
      }
      try {
        const res = await esgApi.patch<IndicatorValueRecord>(`/indicator-values/${ivId}/return`, {
          reason: reason.trim(),
        });
        toast.success("Entry returned for correction");
        await refresh();
        return res;
      } catch (e) {
        const msg = e instanceof EsgApiError ? e.message : String(e);
        toast.error("Could not return entry", { description: msg });
        throw e;
      }
    },
    [refresh],
  );

  return {
    definitions,
    records,
    loading,
    error,
    refresh,
    saveDraft,
    submit,
    review,
    approve,
    returnRecord,
  };
}
