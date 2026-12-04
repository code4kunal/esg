/**
 * Reminders & escalation (plan Phase 3.4, Setup master "Alerts & escalation").
 *
 * Settings live on the ESG backend (/masters/alert-settings) — or in this
 * browser in local sample mode. Due dates, "overdue" and the escalation level
 * are DERIVED here from the settings plus document / entry dates, never
 * stored, so they are always current (same rule as checklist status).
 *
 * In-app only for now: escalations show in Tasks. Email / bell notifications
 * come with Phase 4 (see the deferred review & notifications note).
 */
import { useCallback, useEffect, useState } from "react";
import { ESG_DATA_SOURCE, esgApi } from "./esg-api";
import {
  daysSince,
  personName,
  sitesToday,
  type ComplianceView,
  type Site,
  type SitesState,
  type TeamRole,
} from "./esg-sites";

export type EscalateTo = "owner" | TeamRole | "admin";

export type EscalationLevel = { daysOverdue: number; escalateTo: EscalateTo };

export type AlertSettings = {
  missingGraceDays: number;
  rejectedGraceDays: number;
  reviewSlaDays: number;
  monthlyDueDay: number;
  monthlyReminderDays: number;
  /** Maker-checker: the uploader / submitter cannot verify / approve their own work. */
  blockSelfApproval: boolean;
  /** BRD two-step review of monthly data: Reviewer, then Approver. */
  twoStepReview?: boolean;
  levels: EscalationLevel[];
  updatedAt?: string | null;
  updatedByName?: string | null;
};

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  missingGraceDays: 30,
  rejectedGraceDays: 7,
  reviewSlaDays: 3,
  monthlyDueDay: 10,
  monthlyReminderDays: 5,
  blockSelfApproval: false,
  twoStepReview: false,
  levels: [
    { daysOverdue: 1, escalateTo: "owner" },
    { daysOverdue: 3, escalateTo: "site_manager" },
    { daysOverdue: 7, escalateTo: "esg" },
    { daysOverdue: 10, escalateTo: "admin" },
  ],
};

export const ESCALATE_TO_LABEL: Record<EscalateTo, string> = {
  owner: "The task's owner",
  site_manager: "Site manager",
  project_manager: "Project manager",
  hse: "HSE officer",
  esg: "Site's ESG owner",
  legal: "Legal / liaison",
  admin: "ESG Admin (lead)",
};

const LOCAL_KEY = "esg_alert_settings_v1";

export function useAlertSettings() {
  const [settings, setSettings] = useState<AlertSettings>(DEFAULT_ALERT_SETTINGS);
  const [loading, setLoading] = useState(ESG_DATA_SOURCE === "api");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    if (ESG_DATA_SOURCE !== "api") {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        if (raw) setSettings({ ...DEFAULT_ALERT_SETTINGS, ...JSON.parse(raw) });
      } catch {
        /* defaults */
      }
      return;
    }
    esgApi
      .get<AlertSettings>("/masters/alert-settings")
      .then((s) => live && (setSettings(s), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, []);

  const save = useCallback(async (next: AlertSettings) => {
    const body: AlertSettings = {
      missingGraceDays: next.missingGraceDays,
      rejectedGraceDays: next.rejectedGraceDays,
      reviewSlaDays: next.reviewSlaDays,
      monthlyDueDay: next.monthlyDueDay,
      monthlyReminderDays: next.monthlyReminderDays,
      blockSelfApproval: next.blockSelfApproval,
      twoStepReview: next.twoStepReview ?? false,
      levels: next.levels,
    };
    if (ESG_DATA_SOURCE !== "api") {
      const saved = { ...body, updatedAt: new Date().toISOString(), updatedByName: "You" };
      try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(saved));
      } catch {
        /* this browser only */
      }
      setSettings(saved);
      return saved;
    }
    const saved = await esgApi.put<AlertSettings>("/masters/alert-settings", body);
    setSettings(saved);
    return saved;
  }, []);

  return { settings, loading, error, save };
}

/* ------------------------------- derivation ------------------------------- */

// Calendar-date arithmetic in UTC: starting at IST midnight and reading the
// result back with toISOString() landed one day early (IST midnight is the
// previous day in UTC), so every due date showed a day too soon.
const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The highest level reached after `daysOverdue` days, or null. */
export function levelFor(daysOverdue: number, s: AlertSettings) {
  let hit: { level: number; to: EscalateTo } | null = null;
  s.levels.forEach((lv, i) => {
    if (daysOverdue >= lv.daysOverdue) hit = { level: i + 1, to: lv.escalateTo };
  });
  return hit as { level: number; to: EscalateTo } | null;
}

export type Escalation = {
  /** ISO date the task was due (absent: no due date, e.g. expiring soon). */
  dueDate?: string;
  /** > 0 when overdue. */
  daysOverdue: number;
  /** 1-based level reached, if overdue enough. */
  level?: number;
  /** Who it is escalated to, in words: "Rohan Desai (Site manager)". */
  escalatedTo?: string;
};

/** Name of whoever fills `to` for this task. */
function escalationName(to: EscalateTo, ownerName: string, site?: Site): string {
  if (to === "admin") return ESCALATE_TO_LABEL.admin;
  if (to === "owner") return ownerName;
  const name = site ? site.teamNames?.[to] || (site.team[to] ? personName(site.team[to]) : "") : "";
  return name ? `${name} (${ESCALATE_TO_LABEL[to]})` : ESCALATE_TO_LABEL.admin;
}

function withLevel(
  dueDate: string | undefined,
  s: AlertSettings,
  ownerName: string,
  site?: Site,
): Escalation {
  if (!dueDate) return { daysOverdue: 0 };
  const daysOverdue = Math.max(0, daysSince(dueDate, sitesToday()));
  const lv = daysOverdue > 0 ? levelFor(daysOverdue, s) : null;
  return {
    dueDate,
    daysOverdue,
    level: lv?.level,
    escalatedTo: lv ? escalationName(lv.to, ownerName, site) : undefined,
  };
}

/**
 * When a compliance task was due and how far it has escalated.
 * - expired: due on the expiry date
 * - missing: due `missingGraceDays` after it became needed (site added to ESG,
 *   or its COD date for "required from COD" items; company items: the first
 *   site of that company added to ESG)
 * - rejected: due `rejectedGraceDays` after the rejection
 * - review: due `reviewSlaDays` after the upload
 * - expiring: not overdue yet (reminder only)
 */
export function complianceEscalation(
  view: ComplianceView,
  state: SitesState,
  s: AlertSettings,
  ownerName: string,
): Escalation {
  const site = view.sc.siteId ? state.sites.find((x) => x.id === view.sc.siteId) : undefined;
  let due: string | undefined;
  switch (view.status) {
    case "expired":
      due = view.effective?.expiryDate;
      break;
    case "missing": {
      let needed: string | undefined;
      if (site) {
        needed =
          view.item.requiredFrom === "cod" && site.codDate && site.codDate > site.onboardedOn
            ? site.codDate
            : site.onboardedOn;
      } else {
        needed = state.sites
          .filter(
            (x) =>
              x.active &&
              (x.entityId === view.sc.entityId || x.organisationRef === view.sc.entityId),
          )
          .map((x) => x.onboardedOn)
          .sort()[0];
      }
      due = needed ? addDays(needed, s.missingGraceDays) : undefined;
      break;
    }
    case "rejected": {
      const at = view.latest?.reviewedAt ?? view.latest?.uploadedAt;
      due = at ? addDays(at, s.rejectedGraceDays) : undefined;
      break;
    }
    case "review":
      due = view.latest ? addDays(view.latest.uploadedAt, s.reviewSlaDays) : undefined;
      break;
    default:
      due = undefined;
  }
  return withLevel(due, s, ownerName, site);
}

/** Monthly data for `period` (YYYY-MM) is due on `monthlyDueDay` of the next month. */
export function monthlyDueDate(period: string, s: AlertSettings): string {
  const [y, m] = period.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, s.monthlyDueDay)); // month index m = next month
  return next.toISOString().slice(0, 10);
}

/** For a site's month that is not submitted yet. */
export function monthlyEscalation(
  period: string,
  site: Site,
  s: AlertSettings,
): Escalation & {
  /** Days until due, when inside the reminder window and not yet overdue. */
  dueInDays?: number;
} {
  const due = monthlyDueDate(period, s);
  const owner =
    site.teamNames?.site_manager || personName(site.team.site_manager) || "Site manager";
  const e = withLevel(due, s, owner, site);
  const until = -daysSince(due, sitesToday());
  return {
    ...e,
    dueInDays:
      e.daysOverdue === 0 && until >= 0 && until <= s.monthlyReminderDays ? until : undefined,
  };
}
