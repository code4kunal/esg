/**
 * ESAP / ESMP action items — ESG backend /actions, /sites/{id}/actions.
 *
 * The action plan step's content: each action has an owner, a due date and
 * evidence of closure. open → done (evidence or note) · open → dropped
 * (reason) · done/dropped → open. "Overdue" is derived here, never stored.
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";
import type { UploadedFile } from "./esg-files";

export type ActionCategory = "environment" | "social" | "health_safety" | "governance";
export type ActionStatus = "open" | "done" | "dropped";

export const ACTION_CATEGORIES: { key: ActionCategory; label: string }[] = [
  { key: "environment", label: "Environment" },
  { key: "social", label: "Social" },
  { key: "health_safety", label: "Health & safety" },
  { key: "governance", label: "Governance" },
];
export const categoryLabel = (c: ActionCategory) =>
  ACTION_CATEGORIES.find((x) => x.key === c)?.label ?? c;

export type PlanAction = {
  id: string;
  siteId: string;
  planRevision: number;
  /** The finding / risk this action answers. */
  findingId?: string | null;
  title: string;
  description?: string | null;
  category: ActionCategory;
  ownerRef: string;
  ownerName: string;
  dueDate: string; // YYYY-MM-DD
  status: ActionStatus;
  evidenceName?: string | null;
  hasEvidence?: boolean;
  closureNote?: string | null;
  closedAt?: string | null;
  closedByName?: string | null;
  createdAt: string;
  createdByName?: string | null;
};

export type ActionDraft = {
  title: string;
  description?: string;
  category: ActionCategory;
  ownerRef: string;
  ownerName: string;
  dueDate: string;
  findingId?: string;
};

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Days past due (positive) or left (negative) for an open action; null when closed. */
export function daysOverdue(a: PlanAction, today = todayIso()): number | null {
  if (a.status !== "open") return null;
  return Math.round(
    (new Date(`${today}T00:00:00`).getTime() - new Date(`${a.dueDate}T00:00:00`).getTime()) /
      86_400_000,
  );
}

/** Actions for one site (siteId) or all active sites (siteId = null). */
export function useActions(siteId: string | null, enabled = true) {
  const [actions, setActions] = useState<PlanAction[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api" && enabled);
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api"
      ? null
      : "Plan actions need the ESG backend (VITE_ESG_DATA_SOURCE=api).",
  );

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api" || !enabled) return;
    setLoading(true);
    try {
      const r = await esgApi.get<{ actions: PlanAction[] }>(
        siteId ? `/sites/${siteId}/actions` : "/actions",
      );
      setActions(r.actions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [siteId, enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  const put = (a: PlanAction) =>
    setActions((xs) =>
      xs.some((x) => x.id === a.id) ? xs.map((x) => (x.id === a.id ? a : x)) : [...xs, a],
    );

  const add = useCallback(async (site: string, draft: ActionDraft) => {
    const a = await esgApi.post<PlanAction>(`/sites/${site}/actions`, draft);
    put(a);
    return a;
  }, []);
  const edit = useCallback(async (id: string, patch: Partial<ActionDraft>) => {
    const a = await esgApi.patch<PlanAction>(`/actions/${id}`, patch);
    put(a);
    return a;
  }, []);
  const close = useCallback(async (id: string, evidence?: UploadedFile, note?: string) => {
    const a = await esgApi.post<PlanAction>(`/actions/${id}/close`, {
      evidenceName: evidence?.fileName,
      evidenceKey: evidence?.fileKey,
      note,
    });
    put(a);
    return a;
  }, []);
  const drop = useCallback(async (id: string, reason: string) => {
    const a = await esgApi.post<PlanAction>(`/actions/${id}/drop`, { reason });
    put(a);
    return a;
  }, []);
  const reopen = useCallback(async (id: string) => {
    const a = await esgApi.post<PlanAction>(`/actions/${id}/reopen`);
    put(a);
    return a;
  }, []);

  return { actions, loading, error, reload: load, add, edit, close, drop, reopen };
}
