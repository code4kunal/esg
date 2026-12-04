import { useState } from "react";
import { CheckCircle2, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import { periodicReview, stepMeta, type StepKey } from "@/lib/esg-lifecycle";
import { EmptyState, useEsg } from "../primitives";
import { fmtDate } from "@/lib/esg-data";
import { periodLabel, recentPeriods } from "@/lib/esg-site-monitoring";
import { LifecycleDrawer } from "../lifecycle/LifecycleDrawer";
import type { LifecycleRow, useLifecycleRows } from "../lifecycle/useLifecycleRows";

/** "Set risk category", "Start ESIA", "Finish ESAP"… */
export function stepTaskLabel(r: LifecycleRow): string {
  const phase = r.view.phase as StepKey;
  if (phase === "risk_category") return "Set the risk category";
  const m = stepMeta(phase, r.type);
  const what =
    phase === "screening"
      ? "E&S screening"
      : phase === "implementation"
        ? `implementing the ${stepMeta("action_plan", r.type).short}`
        : m.short;
  if (phase === "implementation") {
    return r.data.actions.open
      ? `Close ${r.data.actions.open} ${stepMeta("action_plan", r.type).short} action${r.data.actions.open === 1 ? "" : "s"}`
      : `Finish ${what}`;
  }
  return `${r.view.started ? "Finish" : "Start"} ${what}`;
}

/** Sites whose lifecycle is waiting on someone (everything before monitoring). */
export function lifecycleTasks(rows: LifecycleRow[]): LifecycleRow[] {
  return rows
    .filter((r) => r.view.phase !== "monitoring")
    .sort(
      (a, b) =>
        Number(b.view.overdue) - Number(a.view.overdue) ||
        (b.view.days ?? 0) -
          (b.view.targetDays ?? 0) -
          ((a.view.days ?? 0) - (a.view.targetDays ?? 0)) ||
        a.site.name.localeCompare(b.site.name),
    );
}

export type MonitoringTask = {
  key: string;
  row: LifecycleRow;
  title: string;
  detail: string;
  overdue: boolean;
  /** Monitoring view to open ("book" | "inspections"), or "review" = the site drawer. */
  /** Where it is done: Data portal (monthly data), Monitoring inspections, or the site drawer. */
  target: "portal" | "inspections" | "review";
  /** Monitoring / portal deep link (?sub=). */
  sub?: string;
};

/**
 * Sites in monitoring (flow 6A / 6B / 7): last month's data book due by the
 * 10th, an EHS inspection every 30 days, and the risk review once there is
 * evidence since implementation and no review since then.
 */
export function monitoringTasks(rows: LifecycleRow[], now = new Date()): MonitoringTask[] {
  const out: MonitoringTask[] = [];
  const last = recentPeriods(2, now)[1];
  const cutoff = new Date(now.getTime() - 30 * 864e5).toISOString().slice(0, 10);
  for (const r of rows) {
    if (r.view.phase !== "monitoring") continue;
    const m = r.data.monitoring;
    if (!m) continue;
    if (!m.lastPeriod || m.lastPeriod < last)
      out.push({
        key: `mb-${r.site.id}`,
        row: r,
        title: `Submit ${periodLabel(last)} data in the Data portal`,
        detail: `Monthly data (6B) · due by the 10th${m.lastPeriod ? ` · last ${periodLabel(m.lastPeriod)}` : ""}`,
        overdue: now.getDate() > 10,
        target: "portal",
        sub: `${last}:${r.site.id}`,
      });
    if (!m.lastInspection || m.lastInspection < cutoff)
      out.push({
        key: `mi-${r.site.id}`,
        row: r,
        title: "Monthly site EHS inspection",
        detail: `Monitoring 6A · ${m.lastInspection ? `last ${fmtDate(m.lastInspection)}` : "never inspected"}`,
        overdue: true,
        target: "inspections",
      });
    const impl = r.data.steps.implementation?.completedAt ?? "";
    const reviewed = (r.data.reviews[0]?.reviewedAt ?? "") >= impl;
    if (!reviewed && m.inspectionsSinceImplementation > 0 && m.monthsSinceImplementation > 0)
      out.push({
        key: `mr-${r.site.id}`,
        row: r,
        title: "Risk review: re-score gaps, is the risk reduced?",
        detail: r.data.findings.residualMissing
          ? `Flow 7 · ${r.data.findings.residualMissing} gap(s) to re-score`
          : `Flow 7 · residual scores suggest ${r.data.findings.residualCategory}`,
        overdue: false,
        target: "review",
      });
    // Maintain operations: the periodic risk review, shown from 30 days before it is due
    const pr = periodicReview(r.data, now);
    if (pr?.dueSoon)
      out.push({
        key: `mp-${r.site.id}`,
        row: r,
        title: "Periodic risk review: is the lower risk profile holding?",
        detail: `Maintain operations · category ${pr.category}, every ${pr.everyMonths} months · ${
          pr.overdue ? `overdue since ${fmtDate(pr.nextDue)}` : `due ${fmtDate(pr.nextDue)}`
        }`,
        overdue: pr.overdue,
        target: "review",
      });
  }
  return out.sort((a, b) => Number(b.overdue) - Number(a.overdue));
}

/** Tasks → Lifecycle steps: the next step of every site, overdue first;
 * then monitoring due for sites in monitoring. */
export function LifecycleStepsPanel({ lc }: { lc: ReturnType<typeof useLifecycleRows> }) {
  const [open, setOpen] = useState<string | null>(null);
  const tasks = lifecycleTasks(lc.rows);
  const mon = monitoringTasks(lc.rows);
  const { goto } = useEsg();
  const openRow = lc.rows.find((r) => r.site.id === open) ?? null;

  if (lc.error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
      >
        <p className="font-medium">Lifecycle steps could not be loaded</p>
        <p className="mt-0.5 text-muted-foreground">{lc.error}</p>
        {needsSignIn(lc.error) ? (
          <Button size="sm" className="mt-2 h-7" onClick={signInAgain}>
            Sign in again
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="mt-2 h-7" onClick={lc.reload}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  if (lc.loading && lc.rows.length === 0) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  return (
    <>
      {tasks.length === 0 ? (
        <div className="rounded-xl border border-border/60 bg-card">
          <EmptyState
            icon={CheckCircle2}
            title="No lifecycle steps waiting"
            hint="Every site is in monitoring, or no site has been onboarded yet."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <div
            className={cn(
              GRID,
              "border-b border-border/50 bg-muted/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
            )}
          >
            <span>Task</span>
            <span className="hidden md:block">Site</span>
            <span className="text-right">Days</span>
            <span aria-hidden />
          </div>
          <ul className="divide-y divide-border/40">
            {tasks.map((r) => (
              <li key={r.site.id}>
                <button
                  type="button"
                  onClick={() => setOpen(r.site.id)}
                  className={cn(
                    GRID,
                    "group w-full px-4 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">
                      {stepTaskLabel(r)}
                    </span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      <span className="capitalize">{r.type}</span>
                      <span className="md:hidden"> · {r.site.name}</span>
                      {r.data.actions.overdue > 0 &&
                        ` · ${r.data.actions.overdue} action${r.data.actions.overdue === 1 ? "" : "s"} overdue`}
                    </span>
                  </span>
                  <span className="hidden truncate text-[12.5px] md:block">{r.site.name}</span>
                  <span
                    className={cn(
                      "num text-right text-[12px]",
                      r.view.overdue ? "font-semibold text-destructive" : "text-muted-foreground",
                    )}
                    title={`${r.view.days ?? 0} of ${r.view.targetDays} days allowed`}
                  >
                    {r.view.days ?? 0}/{r.view.targetDays}
                    {r.view.overdue && <span className="block text-[10.5px]">overdue</span>}
                  </span>
                  <ChevronRight className="h-4 w-4 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {mon.length > 0 && (
        <div className="mt-4 overflow-hidden rounded-xl border border-border/60 bg-card">
          <div className="border-b border-border/50 bg-muted/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Monitoring due · {mon.length}
          </div>
          <ul className="divide-y divide-border/40">
            {mon.map((t) => (
              <li key={t.key}>
                <button
                  type="button"
                  onClick={() =>
                    t.target === "review"
                      ? setOpen(t.row.site.id)
                      : t.target === "portal"
                        ? goto("portal", { sub: t.sub })
                        : goto("monitoring", { sub: `${t.target}:${t.row.site.id}` })
                  }
                  className={cn(
                    GRID,
                    "group w-full px-4 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">{t.title}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {t.detail}
                      <span className="md:hidden"> · {t.row.site.name}</span>
                    </span>
                  </span>
                  <span className="hidden truncate text-[12.5px] md:block">{t.row.site.name}</span>
                  <span
                    className={cn(
                      "text-right text-[11.5px]",
                      t.overdue ? "font-semibold text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {t.overdue ? "overdue" : "ready"}
                  </span>
                  <ChevronRight className="h-4 w-4 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <LifecycleDrawer
        row={openRow}
        onClose={() => setOpen(null)}
        act={lc.act}
        review={lc.review}
        onActionsChanged={lc.reload}
      />
    </>
  );
}

const GRID =
  "grid items-center gap-x-4 grid-cols-[minmax(0,1fr)_64px_16px] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_72px_16px]";
