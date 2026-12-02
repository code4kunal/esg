/**
 * Findings & risk register per site — ESG backend /findings,
 * /sites/{id}/findings. The link between the assessment and the risk category
 * (flow points 3, 4A-1/4B-1, 4A-2/4B-2, 4B-3).
 *
 * A finding is something checked ("adequate") or found ("gap": red flag,
 * risk, impact or compliance gap), tagged with an IFC Performance Standard and
 * scored likelihood × severity (1–5 each). The risk category is suggested from
 * the highest open score: ≥15 A · 10–14 B · 5–9 C · otherwise D.
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";
import type { RiskCategory } from "./esg-lifecycle";

export type PsArea = "PS1" | "PS2" | "PS3" | "PS4" | "PS5" | "PS6" | "PS7" | "PS8";
export type FindingKind = "risk" | "impact" | "gap" | "red_flag";
export type FindingSource = "screening" | "assessment" | "monitoring" | "review";

export const PS_AREAS: { key: PsArea; label: string }[] = [
  { key: "PS1", label: "PS1 · E&S assessment & management" },
  { key: "PS2", label: "PS2 · Labour & working conditions" },
  { key: "PS3", label: "PS3 · Resource efficiency & pollution" },
  { key: "PS4", label: "PS4 · Community health, safety & security" },
  { key: "PS5", label: "PS5 · Land acquisition & resettlement" },
  { key: "PS6", label: "PS6 · Biodiversity & natural resources" },
  { key: "PS7", label: "PS7 · Indigenous peoples" },
  { key: "PS8", label: "PS8 · Cultural heritage" },
];
export const psLabel = (k: PsArea) => PS_AREAS.find((x) => x.key === k)?.label ?? k;

export const KINDS: { key: FindingKind; label: string }[] = [
  { key: "risk", label: "Risk" },
  { key: "impact", label: "Impact" },
  { key: "gap", label: "Compliance gap" },
  { key: "red_flag", label: "Red flag" },
];
export const kindLabel = (k?: FindingKind | null) => KINDS.find((x) => x.key === k)?.label ?? "";

export const LIKELIHOOD = ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"];
export const SEVERITY = ["Negligible", "Minor", "Moderate", "Major", "Severe"];

export function categoryFor(score: number | null | undefined): RiskCategory {
  if (score == null || score < 5) return "D";
  if (score >= 15) return "A";
  if (score >= 10) return "B";
  return "C";
}

/** Colour for a 1–25 score, same bands as the category. */
export function scoreTone(score: number | null | undefined): string {
  const c = categoryFor(score);
  return c === "A"
    ? "var(--color-destructive)"
    : c === "B"
      ? "var(--color-warning)"
      : c === "C"
        ? "var(--color-primary)"
        : "var(--color-success)";
}

export type Finding = {
  id: string;
  siteId: string;
  source: FindingSource;
  psArea: PsArea;
  title: string;
  description?: string | null;
  result: "adequate" | "gap";
  kind?: FindingKind | null;
  likelihood?: number | null;
  severity?: number | null;
  score?: number | null;
  mitigation?: string | null;
  residualLikelihood?: number | null;
  residualSeverity?: number | null;
  residualScore?: number | null;
  status: "open" | "closed";
  closedNote?: string | null;
  closedAt?: string | null;
  createdAt: string;
  createdByName?: string | null;
  actions: { total: number; open: number };
};

export type FindingDraft = {
  source: FindingSource;
  psArea: PsArea;
  title: string;
  description?: string;
  result: "adequate" | "gap";
  kind?: FindingKind;
  likelihood?: number;
  severity?: number;
  mitigation?: string;
};

/** Findings for one site (siteId) or every active site (null). */
export function useFindings(siteId: string | null) {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api" ? null : "The risk register needs the ESG backend.",
  );

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api") return;
    setLoading(true);
    try {
      const r = await esgApi.get<{ findings: Finding[] }>(
        siteId ? `/sites/${siteId}/findings` : "/findings",
      );
      setFindings(r.findings);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const put = (f: Finding) =>
    setFindings((xs) =>
      xs.some((x) => x.id === f.id) ? xs.map((x) => (x.id === f.id ? f : x)) : [...xs, f],
    );

  const add = useCallback(async (site: string, d: FindingDraft) => {
    const f = await esgApi.post<Finding>(`/sites/${site}/findings`, d);
    put(f);
    return f;
  }, []);
  const edit = useCallback(
    async (
      id: string,
      patch: Partial<FindingDraft> & {
        residualLikelihood?: number;
        residualSeverity?: number;
      },
    ) => {
      const f = await esgApi.patch<Finding>(`/findings/${id}`, patch);
      put(f);
      return f;
    },
    [],
  );
  const close = useCallback(async (id: string, note: string) => {
    const f = await esgApi.post<Finding>(`/findings/${id}/close`, { note });
    put(f);
    return f;
  }, []);
  const reopen = useCallback(async (id: string) => {
    const f = await esgApi.post<Finding>(`/findings/${id}/reopen`);
    put(f);
    return f;
  }, []);
  const setResidual = useCallback(async (id: string, l: number, s: number) => {
    const f = await esgApi.put<Finding>(`/findings/${id}/residual`, {
      residualLikelihood: l,
      residualSeverity: s,
    });
    put(f);
    return f;
  }, []);
  const remove = useCallback(async (id: string) => {
    await esgApi.del(`/findings/${id}`);
    setFindings((xs) => xs.filter((x) => x.id !== id));
  }, []);

  return { findings, loading, error, reload: load, add, edit, close, reopen, remove, setResidual };
}
