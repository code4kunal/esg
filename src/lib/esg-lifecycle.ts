/**
 * The E&S lifecycle per ESG site — ESG backend /lifecycle,
 * /sites/{id}/lifecycle/{step} and /sites/{id}/risk-reviews.
 *
 * The flow after onboarding & compliance (agreed with the user 2026-11-26):
 *   screening → assessment (Brownfield ESDD · Greenfield ESIA)
 *   → risk category A–D → action plan (Brownfield ESAP · Greenfield ESMP)
 *   → implement → monitoring & data collection → "risk category reduced?"
 *        no  → update the action plan and implement again
 *        yes → reporting
 *
 * The current step, days in step and "overdue" are derived here, never stored.
 * Needs the ESG backend; there is no local/sample mode.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";

export type StepKey =
  "screening" | "assessment" | "risk_category" | "action_plan" | "implementation";
export const STEP_KEYS: StepKey[] = [
  "screening",
  "assessment",
  "risk_category",
  "action_plan",
  "implementation",
];

export type RiskCategory = "A" | "B" | "C" | "D";
export type SiteTypeKey = "brownfield" | "greenfield" | string;

export type LifecycleStep = {
  status: "in_progress" | "done";
  notes?: string | null;
  documentName?: string | null;
  /** A real file is stored (download via /sites/{id}/lifecycle/{step}/download). */
  hasDocument?: boolean;
  startedAt: string;
  completedAt?: string | null;
  completedByName?: string | null;
  revision: number;
  /** Screening only: Go / Go with conditions / No-Go. */
  decision?: "go" | "go_with_conditions" | "no_go" | null;
  updatedAt: string;
  updatedByName?: string | null;
};

export type RiskReview = {
  id: string;
  previousCategory: RiskCategory;
  newCategory: RiskCategory;
  reduced: boolean;
  notes: string;
  reviewedAt: string;
  reviewedByName?: string | null;
};

export type SiteLifecycle = {
  siteId: string;
  siteTypeKey: SiteTypeKey;
  riskCategory: RiskCategory | null;
  steps: Partial<Record<StepKey, LifecycleStep>>;
  reviews: RiskReview[];
  /** ESAP / ESMP action counts (dropped not counted in total). */
  actions: { total: number; open: number; overdue: number };
  /** Findings & risk register summary; suggestedCategory from the highest open gap. */
  findings: {
    total: number;
    assessed: number;
    gaps: number;
    openGaps: number;
    redFlags: number;
    unanswered: number;
    maxScore: number | null;
    suggestedCategory: RiskCategory;
    /** Assessed gaps still without a residual score (needed at the risk review). */
    residualMissing: number;
    residualMax: number | null;
    /** Category from residual scores + open monitoring gaps — the review's suggestion. */
    residualCategory: RiskCategory;
    /** Greenfield ESIA — potential impact analysis: impacts found / without mitigation. */
    impacts?: number;
    impactsUnmitigated?: number;
  };
  /** Monitoring evidence (6A inspections, 6B data book & registers). */
  monitoring?: {
    months: number;
    submittedMonths: number;
    lastPeriod: string | null;
    monthsSinceImplementation: number;
    inspections: number;
    lastInspection: string | null;
    inspectionsSinceImplementation: number;
    openEvents: number;
    openMonitoringGaps: number;
  };
};

/* ---------------------------- step definitions ---------------------------- */

export type StepMeta = {
  key: StepKey;
  /** Short label for tables and the flow chart. */
  short: string;
  title: string;
  /** Plain-English: what happens in this step. */
  what: string;
  /** What finishing the step needs. */
  output: string;
  /** Default days allowed (to become a Setup master later). */
  targetDays: number;
  needsDocument?: boolean;
  /** Has a report that is optional (screening). */
  allowsDocument?: boolean;
};

const isGreen = (t: SiteTypeKey) => t === "greenfield";

export function stepMeta(key: StepKey, siteType: SiteTypeKey): StepMeta {
  const green = isGreen(siteType);
  switch (key) {
    case "screening":
      return {
        key,
        short: "Screening",
        title: "Preliminary E&S screening",
        what: "A first look at the site's environmental and social risks (land, water, waste, community, labour) to decide how deep the assessment must go.",
        output: "Screening report",
        targetDays: 15,
        allowsDocument: true,
      };
    case "assessment":
      return green
        ? {
            key,
            short: "ESIA",
            title: "ESIA — Environmental & Social Impact Assessment",
            what: "A new (greenfield) site: study the impacts the project will cause before and during construction — baseline, impact analysis and mitigation.",
            output: "ESIA report",
            targetDays: 60,
            needsDocument: true,
          }
        : {
            key,
            short: "ESDD",
            title: "ESDD — Environmental & Social Due Diligence",
            what: "An existing (brownfield) site: check the site as it is today — past contamination, permits, labour and community issues — and list the gaps.",
            output: "ESDD report",
            targetDays: 60,
            needsDocument: true,
          };
    case "risk_category":
      return {
        key,
        short: "Risk category",
        title: "Risk category (A–D)",
        what: `From the ${green ? "ESIA" : "ESDD"} findings, rate the site's E&S risk: A is the highest, D the lowest. The category decides how closely the site is monitored.`,
        output: "Category A, B, C or D",
        targetDays: 7,
      };
    case "action_plan":
      return green
        ? {
            key,
            short: "ESMP",
            title: "ESMP — Environmental & Social Management Plan",
            what: "The plan that manages each impact found in the ESIA: the measure, who owns it, by when, and how it is monitored.",
            output: "ESMP document",
            targetDays: 30,
            needsDocument: true,
          }
        : {
            key,
            short: "ESAP",
            title: "ESAP — Environmental & Social Action Plan",
            what: "The corrective actions that close each gap found in the ESDD: the action, who owns it, by when, and the evidence of closure.",
            output: "ESAP document",
            targetDays: 30,
            needsDocument: true,
          };
    case "implementation":
      return {
        key,
        short: "Implement",
        title: `Implement the ${green ? "ESMP" : "ESAP"}`,
        what: "Carry out the plan's actions at the site. Mark this done when the actions are in place; monitoring then shows whether they work.",
        output: "Actions in place",
        targetDays: 90,
      };
  }
}

export const RISK_META: Record<RiskCategory, { label: string; hint: string; color: string }> = {
  A: {
    label: "A · High",
    hint: "Significant, possibly irreversible impacts",
    color: "var(--color-destructive)",
  },
  B: { label: "B · Medium", hint: "Limited, site-specific impacts", color: "var(--color-warning)" },
  C: { label: "C · Low", hint: "Minimal impacts", color: "var(--color-primary)" },
  D: { label: "D · Minimal", hint: "Negligible impacts", color: "var(--color-success)" },
};

/* ------------------------------ derived state ----------------------------- */

export type Phase = StepKey | "monitoring";

export type LifecycleView = {
  /** The step to work on next, or "monitoring" when every step is done. */
  phase: Phase;
  /** Of the current step: started, or still waiting to start. */
  started: boolean;
  doneCount: number;
  /** Days in the current step (since it started, or since the previous one finished). */
  days: number | null;
  overdue: boolean;
  targetDays: number | null;
  /** Action plan revision (>1 after a "not reduced" risk review). */
  planRevision: number;
};

const DAY = 86_400_000;
const daysFrom = (iso: string | null | undefined, today: Date) =>
  iso ? Math.max(0, Math.floor((today.getTime() - new Date(iso).getTime()) / DAY)) : null;

export function deriveLifecycle(
  lc: SiteLifecycle | undefined,
  siteType: SiteTypeKey,
  onboardedOn?: string,
  today = new Date(),
): LifecycleView {
  const steps = lc?.steps ?? {};
  const doneCount = STEP_KEYS.filter((k) => steps[k]?.status === "done").length;
  const current = STEP_KEYS.find((k) => steps[k]?.status !== "done");
  const planRevision = steps.action_plan?.revision ?? 1;
  if (!current) {
    const last = lc?.reviews[0]?.reviewedAt ?? steps.implementation?.completedAt;
    return {
      phase: "monitoring",
      started: true,
      doneCount,
      days: daysFrom(last, today),
      overdue: false,
      targetDays: null,
      planRevision,
    };
  }
  const mine = steps[current];
  const idx = STEP_KEYS.indexOf(current);
  const since = mine
    ? mine.updatedAt && mine.revision > 1
      ? mine.updatedAt
      : mine.startedAt
    : idx > 0
      ? steps[STEP_KEYS[idx - 1]]?.completedAt
      : onboardedOn;
  const days = daysFrom(since, today);
  const targetDays = stepMeta(current, siteType).targetDays;
  return {
    phase: current,
    started: !!mine,
    doneCount,
    days,
    overdue: days != null && days > targetDays,
    targetDays,
    planRevision,
  };
}

/* ------------------- maintain operations & periodic review ------------------ */

/** Months between periodic risk reviews once the risk is reduced (higher risk → more often). */
export const REVIEW_EVERY_MONTHS: Record<RiskCategory, number> = { A: 3, B: 6, C: 12, D: 12 };

export type PeriodicReview = {
  category: RiskCategory;
  everyMonths: number;
  lastReview: string;
  /** ISO date the next periodic review is due. */
  nextDue: string;
  /** Negative when overdue. */
  daysLeft: number;
  overdue: boolean;
  /** Due within 30 days, or overdue. */
  dueSoon: boolean;
};

/**
 * After a "risk reduced" review the site maintains operations at the lower
 * risk profile, with ongoing monitoring and a periodic review every
 * REVIEW_EVERY_MONTHS[category]. Null while the site is not in that state.
 */
export function periodicReview(
  lc: SiteLifecycle | undefined,
  today = new Date(),
): PeriodicReview | null {
  const last = lc?.reviews[0];
  if (!lc || !last?.reduced || !lc.riskCategory) return null;
  const impl = lc.steps.implementation;
  if (impl?.status !== "done" || (impl.completedAt ?? "") > last.reviewedAt) return null;
  const category = lc.riskCategory;
  const everyMonths = REVIEW_EVERY_MONTHS[category];
  const d = new Date(`${last.reviewedAt.slice(0, 10)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + everyMonths);
  const nextDue = d.toISOString().slice(0, 10);
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const daysLeft = Math.round((d.getTime() - todayUtc) / 86_400_000);
  return {
    category,
    everyMonths,
    lastReview: last.reviewedAt,
    nextDue,
    daysLeft,
    overdue: daysLeft < 0,
    dueSoon: daysLeft <= 30,
  };
}

export function phaseLabel(phase: Phase, siteType: SiteTypeKey): string {
  return phase === "monitoring" ? "Monitoring" : stepMeta(phase, siteType).short;
}

/** The phase as people say it: after a reduced review, "Maintain operations". */
export function phaseText(phase: Phase, siteType: SiteTypeKey, lc?: SiteLifecycle): string {
  if (phase !== "monitoring") return phaseLabel(phase, siteType);
  const pr = periodicReview(lc);
  if (!pr) return "Monitoring";
  return pr.overdue
    ? "Periodic review overdue"
    : pr.dueSoon
      ? "Periodic review due"
      : "Maintain operations";
}

/* ---------------------------------- hook ---------------------------------- */

export type StepAction = {
  action: "start" | "complete" | "reopen";
  notes?: string;
  documentName?: string;
  documentKey?: string;
  riskCategory?: RiskCategory;
  decision?: "go" | "go_with_conditions" | "no_go";
};

export function useLifecycles() {
  const [sites, setSites] = useState<SiteLifecycle[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(
    ESG_DATA_SOURCE === "api"
      ? null
      : "The lifecycle needs the ESG backend (VITE_ESG_DATA_SOURCE=api).",
  );

  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api") return;
    setLoading(true);
    try {
      const r = await esgApi.get<{ steps: StepKey[]; sites: SiteLifecycle[] }>("/lifecycle");
      setSites(r.sites);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const put = (lc: SiteLifecycle) =>
    setSites((xs) => [...xs.filter((x) => x.siteId !== lc.siteId), lc]);

  const act = useCallback(async (siteId: string, step: StepKey, body: StepAction) => {
    const lc = await esgApi.put<SiteLifecycle>(`/sites/${siteId}/lifecycle/${step}`, body);
    put(lc);
    return lc;
  }, []);

  const review = useCallback(async (siteId: string, riskCategory: RiskCategory, notes: string) => {
    const lc = await esgApi.post<SiteLifecycle>(`/sites/${siteId}/risk-reviews`, {
      riskCategory,
      notes,
    });
    put(lc);
    return lc;
  }, []);

  const bySite = useMemo(() => new Map(sites.map((s) => [s.siteId, s])), [sites]);

  return { sites, bySite, loading, error, reload: load, act, review };
}
