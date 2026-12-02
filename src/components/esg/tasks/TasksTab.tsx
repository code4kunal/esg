import { useMemo, useState } from "react";
import { CheckCircle2, ChevronRight, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  complianceEscalation,
  useAlertSettings,
  type AlertSettings,
  type Escalation,
} from "@/lib/esg-alerts";
import { fmtDate } from "@/lib/esg-data";
import {
  BRANCHES,
  STATUS_META,
  itemBranch,
  type Branch,
  companyLabel,
  deriveView,
  daysSince,
  personName,
  type ComplianceStatus,
  type ComplianceView,
} from "@/lib/esg-sites";
import { EmptyState, useEsg } from "../primitives";
import { DataSourceNotice } from "../sites/SitesTab";
import { ComplianceDrawer } from "../sites/ComplianceDrawer";
import { Segmented } from "../Segmented";
import { EscalationBadge } from "./EscalationBadge";
import { MonthlyDataPanel } from "./MonthlyDataPanel";
import { PlanActionsPanel } from "./PlanActionsPanel";
import { LifecycleStepsPanel, lifecycleTasks, monitoringTasks } from "./LifecycleStepsPanel";
import { useLifecycleRows } from "../lifecycle/useLifecycleRows";
import { SHOW_MONTHLY_DATA } from "@/lib/esg-modules";
import { daysOverdue, useActions } from "@/lib/esg-actions";
import { isFiltered } from "@/lib/esg-filter";

/**
 * Tasks (Phase 3.2) — every open compliance task across all sites and
 * companies, worst first. Phase 1 decision (2026-11-25): the ESG Admin does
 * every task, so this is one shared list, not "my" list; the owner column only
 * records who is responsible. Per-owner lists come when roles are switched on.
 */

type TaskKind = "expired" | "missing" | "rejected" | "expiring" | "review";
const TASK_KINDS: TaskKind[] = ["expired", "missing", "rejected", "expiring", "review"];

const ACTION: Record<TaskKind, string> = {
  expired: "Renew",
  missing: "Upload",
  rejected: "Re-upload",
  expiring: "Renew",
  review: "Verify",
};

export type Task = {
  view: ComplianceView;
  kind: TaskKind;
  where: string;
  whereKey: string; // site id, or "co:<entity>" for company items
  owner: string;
  /** Plain-words urgency, e.g. "12 days overdue", "due in 20 days". */
  when: string;
  /** Sort key within a kind: smaller = more urgent. */
  rank: number;
  /** Due date, days overdue and escalation level (Phase 3.4). */
  esc: Escalation;
};

const dayDiff = (iso: string) => Math.max(0, daysSince(iso));

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function useTasks(settings: AlertSettings): Task[] {
  const { sites } = useEsg();
  const { state } = sites;
  return useMemo(() => {
    const activeSite = new Map(state.sites.filter((s) => s.active).map((s) => [s.id, s]));
    const out: Task[] = [];
    for (const sc of state.siteCompliances) {
      const site = sc.siteId ? activeSite.get(sc.siteId) : undefined;
      if (sc.siteId && !site) continue; // site removed from ESG
      const view = deriveView(sc, state);
      if (!view || !TASK_KINDS.includes(view.status as TaskKind)) continue;
      const kind = view.status as TaskKind;

      let when = "";
      let rank = 0;
      if (kind === "expired" || kind === "expiring") {
        const d = view.daysLeft ?? 0;
        when =
          d < 0
            ? `${plural(-d, "day")} overdue`
            : d === 0
              ? "expires today"
              : `due in ${plural(d, "day")}`;
        rank = d;
      } else if (kind === "review") {
        const w = view.latest ? dayDiff(view.latest.uploadedAt) : 0;
        when = w === 0 ? "uploaded today" : `waiting ${plural(w, "day")}`;
        rank = -w;
      } else if (kind === "rejected") {
        when = view.latest?.reviewNote ? `“${view.latest.reviewNote}”` : "returned by reviewer";
      } else {
        when = "needed now";
      }

      const owner = sc.ownerName || personName(sc.ownerId);
      const esc = complianceEscalation(view, state, settings, owner);
      if (kind === "missing" && esc.dueDate) {
        when =
          esc.daysOverdue > 0
            ? `${plural(esc.daysOverdue, "day")} overdue`
            : `due ${fmtDate(esc.dueDate)}`;
        rank = -esc.daysOverdue;
      } else if (kind === "review" && esc.daysOverdue > 0) {
        when = `waiting ${plural(dayDiff(view.latest!.uploadedAt), "day")} · ${esc.daysOverdue} over`;
      }

      out.push({
        view,
        kind,
        where: site ? site.name : `${companyLabel(state, sc.entityId)} (company)`,
        whereKey: site ? site.id : `co:${sc.entityId}`,
        owner,
        when,
        rank,
        esc,
      });
    }
    return out.sort(
      (a, b) =>
        (b.esc.level ?? 0) - (a.esc.level ?? 0) ||
        STATUS_META[a.kind].order - STATUS_META[b.kind].order ||
        a.rank - b.rank ||
        a.view.item.name.localeCompare(b.view.item.name),
    );
  }, [state, settings]);
}

type TasksView = "compliance" | "lifecycle" | "actions" | "monthly";

/** Tasks: compliance documents (3.2), ESAP/ESMP plan actions, and monthly data
 * entry (3.3 — hidden until the monitoring format is final). */
export function TasksTab({ initialSub }: { initialSub?: string }) {
  const [view, setView] = useState<TasksView>(
    initialSub === "lifecycle" || initialSub === "actions" ? initialSub : "compliance",
  );
  const { settings } = useAlertSettings();
  const { sites, filter, scopedSites } = useEsg();
  // Everything below follows the ESG filter bar (project / sites). Company-
  // level items have no site, so they show only when nothing is filtered.
  const inScope = useMemo(() => new Set(scopedSites.map((s) => s.id)), [scopedSites]);
  const narrowed = isFiltered(filter);
  const allTasks = useTasks(settings);
  const tasks = useMemo(
    () =>
      allTasks.filter((t) => (t.whereKey.startsWith("co:") ? !narrowed : inScope.has(t.whereKey))),
    [allTasks, inScope, narrowed],
  );
  const escalated = tasks.filter((t) => t.esc.level).length;
  const openCompliance = tasks.length;
  const allActions = useActions(null);
  const actions = {
    ...allActions,
    actions: allActions.actions.filter((a) => inScope.has(a.siteId)),
  };
  const allLc = useLifecycleRows();
  const lc = { ...allLc, rows: allLc.rows.filter((r) => inScope.has(r.site.id)) };
  const noSites = !sites.loading && scopedSites.length === 0;
  const mon = monitoringTasks(lc.rows);
  const steps = [...lifecycleTasks(lc.rows), ...mon.map((t) => t.row)];
  const overdueSteps =
    lifecycleTasks(lc.rows).filter((r) => r.view.overdue).length +
    mon.filter((t) => t.overdue).length;
  const openActions = actions.actions.filter((a) => a.status === "open").length;
  const overdueActions = actions.actions.filter((a) => (daysOverdue(a) ?? 0) > 0).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">Tasks</h2>
          <p className="text-[12px] text-muted-foreground">
            {view === "compliance"
              ? "Compliance documents to upload, renew or verify across all sites, most urgent first."
              : view === "lifecycle"
                ? "Each site's next lifecycle step — screening, ESDD/ESIA, risk category, ESAP/ESMP, implementation — then monitoring due (data book, inspection, risk review)."
                : view === "actions"
                  ? "ESAP / ESMP actions across all sites — close each with evidence, earliest due first."
                  : "Each site's monthly figures — enter, save a draft and submit."}
          </p>
        </div>
        <Segmented<TasksView>
          ariaLabel="Task type"
          value={view}
          onChange={setView}
          options={[
            {
              key: "compliance",
              label: openCompliance
                ? `Compliance (${openCompliance}${escalated ? ` · ${escalated} escalated` : ""})`
                : "Compliance",
            },
            {
              key: "lifecycle",
              label: steps.length
                ? `Lifecycle (${steps.length}${overdueSteps ? ` · ${overdueSteps} overdue` : ""})`
                : "Lifecycle",
            },
            {
              key: "actions",
              label: openActions
                ? `Plan actions (${openActions}${overdueActions ? ` · ${overdueActions} overdue` : ""})`
                : "Plan actions",
            },
            ...(SHOW_MONTHLY_DATA ? [{ key: "monthly" as const, label: "Monthly data" }] : []),
          ]}
        />
      </div>
      {noSites ? (
        <p className="text-[12.5px] text-muted-foreground">
          No active sites in the chosen project / sites. Change the filter above.
        </p>
      ) : view === "compliance" ? (
        <ComplianceTasks tasks={tasks} />
      ) : view === "lifecycle" ? (
        <LifecycleStepsPanel lc={lc} />
      ) : view === "actions" ? (
        <PlanActionsPanel api={actions} />
      ) : (
        <MonthlyDataPanel settings={settings} />
      )}
    </div>
  );
}

function ComplianceTasks({ tasks }: { tasks: Task[] }) {
  const [kind, setKind] = useState<TaskKind | "all" | "escalated">("all");
  const [owner, setOwner] = useState("all");
  const [branch, setBranch] = useState<Branch | "all">("all");
  const [q, setQ] = useState("");
  const [openSc, setOpenSc] = useState<string | null>(null);
  const { sites } = useEsg();
  const branchOf = (t: Task) => itemBranch(sites.state, t.view.item);

  const counts = useMemo(() => {
    const c = Object.fromEntries(TASK_KINDS.map((k) => [k, 0])) as Record<TaskKind, number>;
    for (const t of tasks) c[t.kind]++;
    return c;
  }, [tasks]);

  const owners = useMemo(() => [...new Set(tasks.map((t) => t.owner))].sort(), [tasks]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tasks.filter(
      (t) =>
        (kind === "all" || (kind === "escalated" ? !!t.esc.level : t.kind === kind)) &&
        (owner === "all" || t.owner === owner) &&
        (branch === "all" || branchOf(t) === branch) &&
        (!needle ||
          [t.view.item.name, t.view.item.authority, t.where, t.owner].some((v) =>
            v?.toLowerCase().includes(needle),
          )),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, kind, owner, q, branch]);

  /** Urgency groups, in this order, so the list reads top-down by what to do first. */
  const groups = useMemo(() => {
    const out: Record<Bucket, Task[]> = { overdue: [], soon: [], later: [], review: [] };
    for (const t of rows) out[bucketOf(t)].push(t);
    return BUCKETS.map((b) => ({ ...b, tasks: out[b.key] })).filter((g) => g.tasks.length);
  }, [rows]);

  const chip = (key: TaskKind | "all" | "escalated", label: string, n: number, color?: string) => {
    const on = kind === key;
    return (
      <button
        key={key}
        type="button"
        aria-pressed={on}
        onClick={() => setKind(on && key !== "all" ? "all" : key)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
          on
            ? "border-primary/50 bg-primary/10 text-foreground"
            : "border-border/60 bg-card text-muted-foreground hover:bg-muted/40",
          n === 0 && !on && "opacity-60",
        )}
      >
        {color && (
          <span className="h-2 w-2 rounded-full" style={{ background: color }} aria-hidden />
        )}
        {label}
        <span className="num font-semibold text-foreground">{n}</span>
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <DataSourceNotice />

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by task type">
        {chip("all", "All tasks", tasks.length)}
        {chip(
          "escalated",
          "Escalated",
          tasks.filter((t) => t.esc.level).length,
          "var(--color-destructive)",
        )}
        {TASK_KINDS.map((k) =>
          chip(
            k,
            k === "review" ? "To verify" : STATUS_META[k].label,
            counts[k],
            STATUS_META[k].color,
          ),
        )}
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by branch">
        {(
          [["all", "All branches"], ...BRANCHES.map((b) => [b.key, b.label])] as [
            Branch | "all",
            string,
          ][]
        ).map(([k, label]) => {
          const n = k === "all" ? tasks.length : tasks.filter((t) => branchOf(t) === k).length;
          const on = branch === k;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={on}
              onClick={() => setBranch(k)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition-colors",
                on
                  ? "border-primary/50 bg-primary/10 text-foreground"
                  : "border-border/60 bg-card text-muted-foreground hover:bg-muted/40",
                n === 0 && !on && "opacity-60",
              )}
            >
              {k !== "all" && (
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: BRANCHES.find((b) => b.key === k)?.color }}
                  aria-hidden
                />
              )}
              {label}
              <span className="num font-semibold text-foreground">{n}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] max-w-md flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search compliance, authority, site or owner"
            className="h-9 pl-8 text-[12.5px]"
            aria-label="Search tasks"
          />
        </div>
        <Select value={owner} onValueChange={setOwner}>
          <SelectTrigger className="h-9 w-[170px] text-[12.5px]" aria-label="Owner">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All owners</SelectItem>
            {owners.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="ml-auto text-[12px] text-muted-foreground">
          {rows.length === tasks.length
            ? plural(tasks.length, "task")
            : `${rows.length} of ${tasks.length} tasks`}
        </span>
      </div>

      {tasks.length === 0 ? (
        <div className="rounded-xl border border-border/60 bg-card">
          <EmptyState
            icon={CheckCircle2}
            title="Nothing to do"
            hint="Every compliance on every site is valid or not due yet."
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70">
          <EmptyState title="No tasks match" hint="Try another filter or search." />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <div
            className={cn(
              TASK_GRID,
              "border-b border-border/50 bg-muted/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
            )}
          >
            <span>Task</span>
            <span className="hidden md:block">Site / company</span>
            <span className="hidden lg:block">Owner</span>
            <span>Status</span>
            <span aria-hidden />
          </div>
          <ul className="divide-y divide-border/40">
            {groups.flatMap((g) => [
              <li
                key={`h-${g.key}`}
                className="flex items-center gap-2 bg-muted/20 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide"
                style={{ color: g.color }}
              >
                {g.label}
                <span className="num rounded-full bg-muted px-1.5 font-medium text-foreground">
                  {g.tasks.length}
                </span>
              </li>,
              ...g.tasks.map((t) => {
                const meta = STATUS_META[t.kind as ComplianceStatus];
                return (
                  <li key={t.view.sc.id}>
                    <button
                      type="button"
                      onClick={() => setOpenSc(t.view.sc.id)}
                      className={cn(
                        TASK_GRID,
                        "group w-full px-4 py-2 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px]">
                          <span className="font-semibold">{ACTION[t.kind]}</span> {t.view.item.name}
                        </span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">
                          {t.view.item.authority}
                          <span className="md:hidden"> · {t.where}</span>
                        </span>
                      </span>
                      <span className="hidden truncate text-[12.5px] md:block">{t.where}</span>
                      <span className="hidden truncate text-[12.5px] text-muted-foreground lg:block">
                        {t.owner}
                      </span>
                      <span className="min-w-0">
                        <span
                          className="flex min-w-0 items-center gap-1.5 text-[12px]"
                          title={`${meta.label} · ${t.when}`}
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: meta.color }}
                            aria-hidden
                          />
                          <span className="shrink-0 font-medium">{meta.label}</span>
                          <span className="truncate text-muted-foreground">· {t.when}</span>
                        </span>
                        {t.esc.level && <EscalationBadge esc={t.esc} />}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 shrink-0 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5"
                        aria-hidden
                      />
                    </button>
                  </li>
                );
              }),
            ])}
          </ul>
        </div>
      )}

      <ComplianceDrawer siteComplianceId={openSc} onClose={() => setOpenSc(null)} />
    </div>
  );
}

export type Bucket = "overdue" | "soon" | "later" | "review";
const BUCKETS: { key: Bucket; label: string; color: string }[] = [
  { key: "overdue", label: "Overdue & escalated", color: "var(--color-destructive)" },
  { key: "soon", label: "Due within 30 days", color: "var(--color-warning)" },
  { key: "review", label: "To verify", color: "var(--color-primary)" },
  { key: "later", label: "Later", color: "var(--color-muted-foreground)" },
];

/** Which urgency group a task belongs to. */
export function bucketOf(t: Task): Bucket {
  if (t.kind === "expired" || t.esc.level || t.esc.daysOverdue > 0) return "overdue";
  if (t.kind === "review") return "review";
  if (t.kind === "rejected") return "soon";
  const daysLeft =
    t.kind === "expiring"
      ? (t.view.daysLeft ?? 0)
      : t.esc.dueDate
        ? Math.round((new Date(`${t.esc.dueDate}T00:00:00`).getTime() - Date.now()) / 86_400_000)
        : 0;
  return daysLeft <= 30 ? "soon" : "later";
}

/** Shared by the header and every row so the columns line up. */
const TASK_GRID =
  "grid items-center gap-x-4 grid-cols-[minmax(0,1fr)_160px_16px] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_190px_16px] lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.8fr)_210px_16px]";
