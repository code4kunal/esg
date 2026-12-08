import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Eye, Loader2, Mail, RefreshCw, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  useEmailSettings,
  useEscalationRuns,
  type EmailSettings,
  type EmailSettingsIn,
  type RunReport,
} from "@/lib/esg-email";
import { PanelCard } from "../primitives";
import { SectionHeader } from "./SectionHeader";

const EMAIL_RE = /^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$/;
const okEmail = (v: string | null | undefined) => !v || EMAIL_RE.test(v.trim());

type Draft = EmailSettingsIn;

/** Where admins set up the ESG email in SiteOps. */
const SITEOPS_EMAIL_CONFIG = "https://platform.transvolt.in/settings/email-config";

const toDraft = (s: EmailSettings): Draft => ({
  enabled: s.enabled,
  testMode: s.testMode,
  testAddress: s.testAddress,
  copyOwner: s.copyOwner,
});

/**
 * Setup → Alerts & escalation → Email. On/off, test mode, whether the SiteOps
 * email engine is set up for ESG, a test email, today's preview and the last
 * runs. ESG has no mailbox: SiteOps sends every email (services/mailer.py).
 * Only people with ESG access in SiteOps are ever emailed (decided 2026-12-08).
 */
export function EmailAlertsPanel() {
  const { settings, loading, error, save, sendTest, platform, checkPlatform } = useEmailSettings();
  const { runs, run } = useEscalationRuns(!!settings);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<null | "save" | "test" | "dry" | "send" | "baseline">(null);
  const [testTo, setTestTo] = useState("");
  const [report, setReport] = useState<RunReport | null>(null);

  useEffect(() => {
    if (settings) {
      setDraft(toDraft(settings));
      setTestTo((t) => t || settings.testAddress || "");
    }
  }, [settings]);

  const dirty = useMemo(
    () => !!settings && !!draft && JSON.stringify(draft) !== JSON.stringify(toDraft(settings)),
    [settings, draft],
  );

  if (loading) {
    return (
      <PanelCard>
        <div className="flex items-center gap-2 px-5 py-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading email settings…
        </div>
      </PanelCard>
    );
  }
  if (error || !settings || !draft) {
    return (
      <PanelCard>
        <SectionHeader icon={Mail} title="Email" description="Escalation emails." />
        <p className="px-5 py-4 text-[12.5px] text-muted-foreground">
          Email settings could not be loaded{error ? ` (${error})` : ""}.
        </p>
      </PanelCard>
    );
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) =>
    setDraft((d) => (d ? { ...d, [k]: v } : d));

  const addressesOk = okEmail(draft.testAddress);
  const missing: string[] = [];
  if (draft.enabled && draft.testMode && !draft.testAddress) missing.push("test address");
  const canSave = dirty && addressesOk && missing.length === 0 && busy === null;

  const onSave = async () => {
    setBusy("save");
    try {
      const body: EmailSettingsIn = {
        ...draft,
        testAddress: draft.testAddress?.trim() || null,
      };
      await save(body);
      toast.success("Email settings saved");
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const onTest = async () => {
    setBusy("test");
    try {
      await sendTest(testTo.trim());
      toast.success(`Test email handed to SiteOps for ${testTo.trim()}`, {
        description: "It usually arrives within a minute. Check the inbox (and spam folder).",
      });
    } catch (e) {
      toast.error("Test email failed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const onRun = async (mode: RunReport["mode"]) => {
    setBusy(mode);
    try {
      const r = await run(mode);
      setReport(r);
      if (r.error) toast.error("Run did not finish", { description: r.error });
      else if (mode === "send") {
        const failed = r.emails.filter((e) => e.status === "failed").length;
        toast[failed ? "warning" : "success"](
          `${r.emails.length - failed} email(s) sent${r.testMode ? ` to ${r.testAddress} (test mode)` : ""}` +
            (failed ? `, ${failed} failed` : ""),
        );
      } else if (mode === "baseline") {
        toast.success("Marked as already known", {
          description: `${r.emails.reduce((n, e) => n + e.items.length, 0)} item(s) will not be emailed. New escalations from now on will.`,
        });
      }
    } catch (e) {
      toast.error("Run failed", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const status = !settings.enabled
    ? { text: "Off — nothing is emailed", tone: "muted" }
    : settings.testMode
      ? { text: `Test mode — every email goes to ${settings.testAddress}`, tone: "warn" }
      : { text: "Live — emails go to the people named by the escalation levels", tone: "ok" };

  return (
    <PanelCard>
      <SectionHeader
        icon={Mail}
        title="Email"
        description="A daily summary email per person: tasks escalated to them, their own tasks that escalated, and renewal reminders. Only people with ESG access in SiteOps are emailed."
        action={
          <Button size="sm" onClick={onSave} disabled={!canSave}>
            {busy === "save" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Save
          </Button>
        }
      />

      <div className="space-y-6 px-5 py-5">
        <div
          className={cn(
            "rounded-md border px-3 py-2 text-[12.5px]",
            status.tone === "ok" && "border-success/40 bg-success/10",
            status.tone === "warn" && "border-warning/40 bg-warning/10",
            status.tone === "muted" && "border-border/60 bg-muted/30",
          )}
        >
          <span className="font-medium">{status.text}</span>
          {!settings.serviceKeySet && (
            <span className="mt-1 block text-[12px] text-destructive">
              The server has no SiteOps service key (SERVICE_API_KEY), so no email can be sent. Ask
              whoever deploys ESG to set it.
            </span>
          )}
        </div>

        <section className="space-y-3">
          <div className="flex items-start gap-3">
            <Switch id="em-on" checked={draft.enabled} onCheckedChange={(v) => set("enabled", v)} />
            <Label htmlFor="em-on" className="text-[12.5px] font-normal leading-snug">
              <span className="font-medium">Send escalation emails</span>
              <span className="block text-[12px] text-muted-foreground">
                The daily job emails each person once per level reached. Off: it only works out who
                would be emailed.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-3">
            <Switch
              id="em-test"
              checked={draft.testMode}
              onCheckedChange={(v) => set("testMode", v)}
            />
            <Label htmlFor="em-test" className="text-[12.5px] font-normal leading-snug">
              <span className="font-medium">Test mode</span>
              <span className="block text-[12px] text-muted-foreground">
                Every email goes to the test address instead, saying who it was meant for. Nothing
                counts as sent, so switching to live later sends for real.
              </span>
            </Label>
          </div>
          {draft.testMode && (
            <Field label="Test address" id="em-test-addr" bad={!okEmail(draft.testAddress)}>
              <Input
                id="em-test-addr"
                value={draft.testAddress ?? ""}
                onChange={(e) => set("testAddress", e.target.value || null)}
                placeholder="you@transvolt.in"
                className="h-9 text-[12.5px]"
              />
            </Field>
          )}
          <div className="flex items-start gap-3">
            <Switch
              id="em-copy"
              checked={draft.copyOwner}
              onCheckedChange={(v) => set("copyOwner", v)}
            />
            <Label htmlFor="em-copy" className="text-[12.5px] font-normal leading-snug">
              <span className="font-medium">Copy the owner when their task escalates</span>
              <span className="block text-[12px] text-muted-foreground">
                So the owner knows it has gone to the next person.
              </span>
            </Label>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-[13px] font-semibold">Sent by SiteOps</h4>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[12px]"
              onClick={checkPlatform}
              disabled={platform === null}
            >
              <RefreshCw
                className={cn("mr-1.5 h-3.5 w-3.5", platform === null && "animate-spin")}
              />
              Check again
            </Button>
          </div>
          <p className="text-[12px] leading-snug text-muted-foreground">
            ESG has no mailbox of its own. Each email goes through the SiteOps email engine, which
            sends it from the Transvolt notifications mailbox and retries if mail is down. In
            SiteOps (Settings → Email Configuration) the event{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-[11.5px]">{settings.event}</code>{" "}
            must be mapped to a published template, with no recipient rule: ESG names each person
            itself.
          </p>
          {platform === null ? (
            <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking SiteOps…
            </p>
          ) : platform.ready ? (
            <div className="space-y-1 rounded-md border border-success/40 bg-success/10 px-3 py-2 text-[12.5px]">
              <p className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden /> Set up in SiteOps
              </p>
              <p className="text-[12px] text-muted-foreground">
                Template {platform.template}
                {platform.sender ? ` · sent from ${platform.sender}` : ""}
              </p>
              {platform.warning && (
                <p className="text-[12px] text-destructive">{platform.warning}</p>
              )}
            </div>
          ) : (
            <div className="space-y-1 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px]">
              <p className="flex items-center gap-1.5 font-medium">
                <TriangleAlert className="h-3.5 w-3.5 text-warning" aria-hidden /> Not ready in
                SiteOps
              </p>
              <p className="text-[12px] text-muted-foreground">
                {platform.problem}.{" "}
                <a
                  href={SITEOPS_EMAIL_CONFIG}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  Open SiteOps email configuration
                </a>
              </p>
            </div>
          )}
          {missing.length > 0 && (
            <p className="text-[12px] text-destructive">
              To switch email on, fill in: {missing.join(", ")}.
            </p>
          )}
        </section>

        <section className="space-y-3">
          <h4 className="text-[13px] font-semibold">Check it works</h4>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Send a test email to" id="em-test-to" bad={!okEmail(testTo)}>
              <Input
                id="em-test-to"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="you@transvolt.in"
                className="h-9 w-[260px] text-[12.5px]"
              />
            </Field>
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={onTest}
              disabled={busy !== null || dirty || !testTo.trim() || !okEmail(testTo)}
              title={dirty ? "Save first" : undefined}
            >
              {busy === "test" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-3.5 w-3.5" />
              )}
              Send test email
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRun("dry")}
              disabled={busy !== null}
            >
              {busy === "dry" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Eye className="mr-1.5 h-3.5 w-3.5" />
              )}
              Preview today's emails
            </Button>
            <Button
              size="sm"
              onClick={() => onRun("send")}
              disabled={busy !== null || dirty || !settings.enabled}
              title={!settings.enabled ? "Switch email on and save first" : undefined}
            >
              {busy === "send" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Send today's emails now{settings.testMode ? " (test)" : ""}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onRun("baseline")}
              disabled={busy !== null}
              title="Before going live: mark everything overdue today as already known, so people get only NEW escalations from now on."
            >
              {busy === "baseline" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Mark today's items as already known
            </Button>
          </div>
          {report && <ReportView report={report} />}
        </section>

        {runs.length > 0 && (
          <section className="space-y-2">
            <h4 className="text-[13px] font-semibold">Last runs</h4>
            <ul className="divide-y divide-border/60 rounded-md border border-border/60 text-[12px]">
              {runs.map((r) => (
                <li key={r.id} className="px-3 py-2">
                  <span className="font-medium">
                    {new Date(r.startedAt).toLocaleString("en-IN")}
                  </span>{" "}
                  · {r.mode === "live" ? "Live" : r.mode === "test" ? "Test" : "Marked as known"} ·{" "}
                  {r.mode === "baseline"
                    ? `${r.itemsNew} item(s)`
                    : `${r.emailsSent} sent${r.emailsFailed ? `, ${r.emailsFailed} failed` : ""}`}
                  {r.error && <span className="block text-destructive">{r.error}</span>}
                  {r.failures.map((f) => (
                    <span key={f.email} className="block text-destructive">
                      {f.name ?? f.email}: {f.error}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        )}

        {settings.updatedAt && (
          <p className="text-[11.5px] text-muted-foreground">
            Last saved {new Date(settings.updatedAt).toLocaleString("en-IN")}
            {settings.updatedByName ? ` by ${settings.updatedByName}` : ""}.
          </p>
        )}
      </div>
    </PanelCard>
  );
}

function Field({
  label,
  id,
  hint,
  bad,
  children,
}: {
  label: string;
  id: string;
  hint?: string;
  bad?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <Label htmlFor={id} className="text-[12.5px]">
        {label}
      </Label>
      <div className={cn("mt-1", bad && "[&_input]:border-destructive")}>{children}</div>
      {bad ? (
        <p className="mt-1 text-[11.5px] text-destructive">Not a valid email address.</p>
      ) : (
        hint && <p className="mt-1 text-[11.5px] text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function ReportView({ report }: { report: RunReport }) {
  const title =
    report.mode === "dry"
      ? `Preview for ${report.today} — nothing sent`
      : report.mode === "baseline"
        ? `Marked as known on ${report.today}`
        : `Sent on ${report.today}${report.testMode ? " (test mode)" : ""}`;
  return (
    <div className="space-y-2 rounded-md border border-border/60 bg-muted/20 px-3 py-3 text-[12px]">
      <p className="font-medium">{title}</p>
      <p className="text-muted-foreground">
        {report.tasksOpen} open task(s), {report.tasksEscalated} escalated · {report.emails.length}{" "}
        email(s)
        {report.alreadySent ? ` · ${report.alreadySent} item(s) already emailed before` : ""}
      </p>
      {report.error && <p className="text-destructive">{report.error}</p>}
      {report.emails.length === 0 && !report.error && (
        <p className="text-muted-foreground">Nothing new to email today.</p>
      )}
      <ul className="space-y-2">
        {report.emails.map((e) => (
          <li
            key={e.to.email ?? e.to.ref}
            className="rounded border border-border/50 bg-card px-2.5 py-2"
          >
            <span className="font-medium">{e.to.name}</span>{" "}
            <span className="text-muted-foreground">&lt;{e.to.email}&gt;</span>
            {e.status !== "planned" && (
              <span
                className={cn(
                  "ml-2 rounded px-1.5 py-0.5 text-[10.5px] font-medium",
                  e.status === "failed" ? "bg-destructive/15 text-destructive" : "bg-muted",
                )}
              >
                {e.status}
                {e.error ? `: ${e.error}` : ""}
              </span>
            )}
            <ul className="mt-1 space-y-0.5">
              {e.items.map((i) => (
                <li key={`${i.key}-${i.as}`} className="text-[11.5px]">
                  <span className="font-medium">
                    {i.type === "reminder" ? "Reminder" : `L${i.level}`}
                  </span>{" "}
                  {i.action} · {i.title} — {i.where}
                  {i.type === "escalation" && i.daysOverdue
                    ? ` · ${i.daysOverdue} days overdue`
                    : ""}
                  {i.as === "cc" && <span className="text-muted-foreground"> (copy: owner)</span>}
                  {i.fallbackFor && (
                    <span className="text-muted-foreground"> (instead of {i.fallbackFor})</span>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {report.skipped.length > 0 && (
        <div>
          <p className="font-medium">Left out</p>
          <ul className="list-disc pl-5 text-muted-foreground">
            {report.skipped.map((s, i) => (
              <li key={i}>
                {s.who}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
