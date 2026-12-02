/**
 * Training and Biannual monitoring per branch (Environment · Labour · OH&S) —
 * the last two boxes of each branch in the earlier ESMS lifecycle. Backend:
 * /sites/{id}/trainings, /sites/{id}/biannual-reviews (migration 0015).
 * Training person-hours feed the Data portal; a failed biannual check becomes
 * a monitoring finding in the risk register.
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";
import type { UploadedFile } from "./esg-files";
import type { ChecklistItem } from "./esg-site-monitoring";

export type AssuranceBranch = "environment" | "labour" | "ohs";

export const ASSURANCE_BRANCHES: { key: AssuranceBranch; label: string; color: string }[] = [
  { key: "environment", label: "Environment", color: "var(--color-success)" },
  { key: "labour", label: "Labour", color: "var(--color-warning)" },
  { key: "ohs", label: "OH&S", color: "var(--color-destructive)" },
];
export const branchName = (b: AssuranceBranch) =>
  ASSURANCE_BRANCHES.find((x) => x.key === b)?.label ?? b;

/* --------------------------------- training -------------------------------- */

export type TrainingMode = "classroom" | "toolbox" | "on_the_job" | "online" | "drill";
export const TRAINING_MODES: { key: TrainingMode; label: string }[] = [
  { key: "classroom", label: "Classroom" },
  { key: "toolbox", label: "Toolbox talk" },
  { key: "on_the_job", label: "On the job" },
  { key: "online", label: "Online" },
  { key: "drill", label: "Mock drill" },
];

/** Suggested topics per branch (typed topics are allowed too). */
export const TRAINING_TOPICS: Record<AssuranceBranch, string[]> = {
  environment: [
    "Hazardous waste handling & storage",
    "Spill response & spill kit use",
    "Solid waste segregation",
    "Water conservation & wash-bay practice",
    "ESMS / ESAP awareness",
  ],
  labour: [
    "Code of conduct",
    "POSH / anti-harassment",
    "Grievance mechanism awareness",
    "Labour rights, wages & working hours",
    "Gender sensitisation",
  ],
  ohs: [
    "HV / charging safety & LOTO",
    "Fire safety & extinguisher use",
    "First aid",
    "PPE use",
    "Defensive driving / road safety",
    "Emergency evacuation drill",
  ],
};

export type Training = {
  id: string;
  siteId: string;
  branch: AssuranceBranch;
  topic: string;
  trainingDate: string;
  trainer?: string | null;
  mode: TrainingMode;
  durationHours: number;
  participants: number;
  women?: number | null;
  personHours: number;
  attendees?: string | null;
  evidenceName?: string | null;
  hasEvidence: boolean;
  notes?: string | null;
  createdAt: string;
  createdByName?: string | null;
};

export type TrainingDraft = {
  branch: AssuranceBranch;
  topic: string;
  trainingDate: string;
  trainer?: string;
  mode: TrainingMode;
  durationHours: number;
  participants: number;
  women?: number;
  attendees?: string;
  notes?: string;
  evidence?: UploadedFile | null;
};

/* ---------------------------- biannual monitoring --------------------------- */

export type Rating = "satisfactory" | "needs_improvement" | "unsatisfactory";
export const RATING_META: Record<Rating, { label: string; color: string }> = {
  satisfactory: { label: "Satisfactory", color: "var(--color-success)" },
  needs_improvement: { label: "Needs improvement", color: "var(--color-warning)" },
  unsatisfactory: { label: "Unsatisfactory", color: "var(--color-destructive)" },
};
export const REVIEW_TYPES = [
  { key: "internal", label: "Internal review" },
  { key: "external", label: "External audit" },
  { key: "lender", label: "Lender / IFC audit" },
] as const;

/** Six-monthly review checklist per branch (IFC PS1–PS4, Indian labour & EHS law). */
export const BIANNUAL_CHECKLISTS: Record<AssuranceBranch, Omit<ChecklistItem, "result">[]> = {
  environment: [
    {
      key: "permits",
      category: "Environment",
      label: "Environmental permits (CTE / CTO / SWM / authorisations) valid",
    },
    {
      key: "databook",
      category: "Environment",
      label: "Monthly data book submitted for every month of the half-year",
    },
    {
      key: "hazwaste",
      category: "Environment",
      label: "Hazardous waste stored, labelled and disposed via authorised agency (manifests kept)",
    },
    {
      key: "solidwaste",
      category: "Environment",
      label: "Solid waste segregated and handed to authorised vendor",
    },
    {
      key: "water",
      category: "Environment",
      label: "Water use and wash-water recycling as per consent",
    },
    { key: "spills", category: "Environment", label: "No unreported spills; spill kits in place" },
    {
      key: "esap_env",
      category: "Environment",
      label: "Environmental ESAP / ESMP actions on track",
    },
    {
      key: "training_env",
      category: "Environment",
      label: "Environmental training delivered as planned",
    },
  ],
  labour: [
    { key: "wages", category: "Labour", label: "Wages paid on time and at or above minimum wage" },
    {
      key: "hours",
      category: "Labour",
      label: "Working hours, overtime and rest days within the law",
    },
    { key: "pf_esic", category: "Labour", label: "PF / ESIC for on-roll and contract workers" },
    {
      key: "contractors",
      category: "Labour",
      label: "Contractor registration and records (CLRA) maintained",
    },
    {
      key: "grievance",
      category: "Labour",
      label: "Grievance mechanism working; grievances closed on time",
    },
    { key: "posh", category: "Labour", label: "POSH Internal Committee constituted and trained" },
    {
      key: "child_forced",
      category: "Labour",
      label: "No child or forced labour (age proof on file)",
    },
    {
      key: "welfare",
      category: "Labour",
      label: "Drinking water, toilets, rest rooms and canteen adequate",
    },
    { key: "se", category: "Labour", label: "Stakeholder engagement plan followed (SE tracker)" },
  ],
  ohs: [
    {
      key: "incidents",
      category: "OH&S",
      label: "All incidents reported, investigated and CAPA closed",
    },
    {
      key: "inspections",
      category: "OH&S",
      label: "Monthly site EHS inspections done for the half-year",
    },
    { key: "ppe", category: "OH&S", label: "PPE issued, worn and register up to date" },
    {
      key: "fire",
      category: "OH&S",
      label: "Fire extinguishers within refill date; fire NOC valid",
    },
    { key: "drill", category: "OH&S", label: "Emergency / fire drill held in the half-year" },
    {
      key: "first_aid",
      category: "OH&S",
      label: "First-aid boxes stocked; trained first-aiders on each shift",
    },
    {
      key: "hv",
      category: "OH&S",
      label: "HV / charging area: LOTO, insulated tools, signage, access control",
    },
    {
      key: "contractor_safety",
      category: "OH&S",
      label: "Contractor safety induction and permits-to-work",
    },
    { key: "training_ohs", category: "OH&S", label: "OH&S training delivered as planned" },
  ],
};

export type BiannualReview = {
  id: string;
  siteId: string;
  branch: AssuranceBranch;
  fy: number;
  half: 1 | 2;
  reviewDate: string;
  reviewer: string;
  reviewType: "internal" | "external" | "lender";
  checklist: ChecklistItem[];
  rating: Rating;
  summary?: string | null;
  nextDue?: string | null;
  reportName?: string | null;
  hasReport: boolean;
  failed: number;
  passRate: number | null;
  createdAt: string;
  createdByName?: string | null;
};

/** FY of a date (Apr–Mar) and its half: H1 Apr–Sep, H2 Oct–Mar. */
export function halfOf(dateIso: string): { fy: number; half: 1 | 2 } {
  const [y, m] = dateIso.slice(0, 7).split("-").map(Number);
  const fy = m >= 4 ? y : y - 1;
  return { fy, half: m >= 4 && m <= 9 ? 1 : 2 };
}
export const halfLabel = (fy: number, half: 1 | 2) =>
  `FY ${fy}-${String((fy + 1) % 100).padStart(2, "0")} H${half} (${half === 1 ? "Apr–Sep" : "Oct–Mar"})`;
/** The last day of a half (its review is due by the next month's end). */
export function halfEnd(fy: number, half: 1 | 2): string {
  return half === 1 ? `${fy}-09-30` : `${fy + 1}-03-31`;
}
/** The half that ended most recently before today. */
export function lastClosedHalf(today = new Date()): { fy: number; half: 1 | 2 } {
  const cur = halfOf(today.toISOString().slice(0, 10));
  return cur.half === 2 ? { fy: cur.fy, half: 1 } : { fy: cur.fy - 1, half: 2 };
}

/* ----------------------------------- hooks ---------------------------------- */

function useList<T>(path: string, key: string) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (ESG_DATA_SOURCE !== "api") return;
    setLoading(true);
    try {
      setItems((await esgApi.get<Record<string, T[]>>(path))[key] ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [path, key]);
  useEffect(() => {
    void load();
  }, [load]);
  return { items, setItems, loading, error, reload: load };
}

export function useTrainings() {
  const l = useList<Training>("/trainings", "trainings");
  const { setItems } = l;
  const add = useCallback(
    async (site: string, d: TrainingDraft) => {
      const { evidence, ...rest } = d;
      const t = await esgApi.post<Training>(`/sites/${site}/trainings`, {
        ...rest,
        evidenceName: evidence?.fileName,
        evidenceKey: evidence?.fileKey,
      });
      setItems((xs) => [t, ...xs]);
      return t;
    },
    [setItems],
  );
  const remove = useCallback(
    async (id: string) => {
      await esgApi.del(`/trainings/${id}`);
      setItems((xs) => xs.filter((x) => x.id !== id));
    },
    [setItems],
  );
  return { trainings: l.items, loading: l.loading, error: l.error, reload: l.reload, add, remove };
}

export function useBiannualReviews() {
  const l = useList<BiannualReview>("/biannual-reviews", "reviews");
  const { setItems } = l;
  const add = useCallback(
    async (
      site: string,
      d: Omit<
        BiannualReview,
        | "id"
        | "siteId"
        | "failed"
        | "passRate"
        | "createdAt"
        | "createdByName"
        | "hasReport"
        | "reportName"
      > & {
        report?: UploadedFile | null;
      },
    ) => {
      const { report, ...rest } = d;
      const r = await esgApi.post<BiannualReview>(`/sites/${site}/biannual-reviews`, {
        ...rest,
        checklist: rest.checklist.map(({ findingId: _f, ...it }) => it),
        reportName: report?.fileName,
        reportKey: report?.fileKey,
      });
      setItems((xs) => [r, ...xs]);
      return r;
    },
    [setItems],
  );
  return { reviews: l.items, loading: l.loading, error: l.error, reload: l.reload, add };
}
