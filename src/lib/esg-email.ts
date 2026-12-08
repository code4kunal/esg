/**
 * Escalation email (Setup → Alerts & escalation → Email) — backend only.
 * Email is sent by the SiteOps email engine (Settings → Email Configuration in
 * SiteOps): ESG publishes one event per email; SiteOps' mailbox sends it. ESG
 * keeps no mailbox or password.
 */
import { useCallback, useEffect, useState } from "react";
import { esgApi } from "./esg-api";

export type EmailSettings = {
  enabled: boolean;
  testMode: boolean;
  testAddress: string | null;
  copyOwner: boolean;
  /** The SiteOps event ESG publishes (map it to a template in SiteOps). */
  event: string;
  /** False when the server has no SiteOps service key — nothing can be sent. */
  serviceKeySet: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
};

export type EmailSettingsIn = Pick<
  EmailSettings,
  "enabled" | "testMode" | "testAddress" | "copyOwner"
>;

/** Is the ESG event wired up in SiteOps' email engine? */
export type PlatformStatus = {
  ready: boolean;
  problem: string | null;
  template?: string | null;
  sender?: string | null;
  warning?: string | null;
};

export type RunItem = {
  key: string;
  type: "reminder" | "escalation";
  level: number;
  as: "to" | "cc";
  action: string;
  title: string;
  where: string;
  kind: string;
  dueDate: string | null;
  daysOverdue: number | null;
  fallbackFor?: string | null;
};

export type RunReport = {
  today: string;
  mode: "dry" | "send" | "baseline";
  tasksOpen: number;
  tasksEscalated: number;
  alreadySent: number;
  emailOn: boolean;
  testMode: boolean;
  testAddress: string | null;
  runId: string | null;
  error: string | null;
  skipped: { who: string; reason: string }[];
  emails: {
    to: { ref: string; name: string; email: string | null };
    status: "planned" | "sent" | "failed" | "test" | "baseline";
    error: string | null;
    openCount: number;
    overdueCount: number;
    items: RunItem[];
  }[];
};

export type RunRow = {
  id: string;
  runDate: string;
  mode: "live" | "test" | "baseline";
  startedAt: string;
  finishedAt: string | null;
  emailsSent: number;
  emailsFailed: number;
  itemsNew: number;
  skipped: { who: string; reason: string }[];
  error: string | null;
  failures: { name: string | null; email: string; error: string | null }[];
};

export function useEmailSettings(enabled = true) {
  const [settings, setSettings] = useState<EmailSettings | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    esgApi
      .get<EmailSettings>("/masters/email-settings")
      .then((s) => live && (setSettings(s), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [enabled]);

  const save = useCallback(async (body: EmailSettingsIn) => {
    const saved = await esgApi.put<EmailSettings>("/masters/email-settings", body);
    setSettings(saved);
    return saved;
  }, []);

  const sendTest = useCallback(
    (to: string) =>
      esgApi.post<{ sent: boolean; to: string }>("/masters/email-settings/test", { to }),
    [],
  );

  const [platform, setPlatform] = useState<PlatformStatus | null>(null);
  const checkPlatform = useCallback(() => {
    setPlatform(null);
    esgApi
      .get<PlatformStatus>("/masters/email-settings/status")
      .then(setPlatform)
      .catch((e) =>
        setPlatform({ ready: false, problem: e instanceof Error ? e.message : String(e) }),
      );
  }, []);
  useEffect(() => {
    if (enabled) checkPlatform();
  }, [enabled, checkPlatform]);

  return { settings, loading, error, save, sendTest, platform, checkPlatform };
}

export function useEscalationRuns(enabled = true) {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    esgApi
      .get<RunRow[]>("/escalations/runs?limit=10")
      .then((r) => live && setRuns(r))
      .catch(() => live && setRuns([]));
    return () => {
      live = false;
    };
  }, [enabled, tick]);
  const run = useCallback(async (mode: RunReport["mode"]) => {
    const r = await esgApi.post<RunReport>("/escalations/run", { mode });
    setTick((t) => t + 1);
    return r;
  }, []);
  return { runs, run, refresh: () => setTick((t) => t + 1) };
}
