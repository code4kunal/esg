import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, GitBranch, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import {
  RISK_META,
  STEP_KEYS,
  periodicReview,
  phaseLabel,
  phaseText,
  type Phase,
} from "@/lib/esg-lifecycle";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { useLifecycleRows } from "./useLifecycleRows";
import { EsmsLifecycleDiagram, type DiagramProject } from "../esms/EsmsLifecycleDiagram";
import { SiteLifecycleView } from "./SiteLifecycleView";
import type { LifecycleRow } from "./useLifecycleRows";
import { LifecycleDrawer } from "./LifecycleDrawer";
import { RiskRegisterPanel } from "./RiskRegisterPanel";
import { Segmented } from "../Segmented";
import { PlanActionsPanel } from "../tasks/PlanActionsPanel";
import { useActions } from "@/lib/esg-actions";

/**
 * Lifecycle: what happens to each site after onboarding & compliance —
 * screening → ESDD/ESIA → risk category → ESAP/ESMP → implement → monitor →
 * "risk reduced?". The flow chart on top explains it to end users and shows
 * how many sites are at each step.
 */
type LifecycleView = "flow" | "risks" | "plan";

export function LifecycleTab({ initialSub }: { initialSub?: string }) {
  const [tab, setTab] = useState<LifecycleView>(
    initialSub === "risks" || initialSub === "plan" ? initialSub : "flow",
  );
  const actionsApi = useActions(null, tab === "plan");
  const lc = useLifecycleRows();
  const { rows } = lc;
  const [open, setOpen] = useState<string | null>(null);
  // Two lifecycles, as in the earlier ESMS screen: all sites on the big
  // flowchart, or one site with its Environment / Labour / OH&S branches.
  const [picked, setPicked] = useState<string>(
    initialSub?.startsWith("site:") ? initialSub.slice(5) : "all",
  );
  const pickedRow = rows.find((r) => r.site.id === picked) ?? null;
  const overdueRows = rows.filter((r) => r.view.overdue);
  const diagramProjects = useMemo<DiagramProject[]>(
    () =>
      rows.map((r) => ({
        projectId: r.site.id,
        project: r.site.name,
        subtitle: `${r.site.companyName ?? r.site.location ?? ""} · ${r.type} · ${
          r.view.days ?? 0
        } days in step`,
        node: diagramNode(r),
        blocked: r.view.overdue
          ? {
              reason: `Over the ${r.view.targetDays ?? ""}-day window for ${phaseLabel(r.view.phase, r.type)}`,
            }
          : periodicReview(r.data)?.overdue
            ? { reason: "Periodic risk review overdue" }
            : undefined,
      })),
    [rows],
  );

  const order = (p: Phase) => (p === "monitoring" ? STEP_KEYS.length : STEP_KEYS.indexOf(p));
  const shown = [...rows].sort(
    (a, b) =>
      Number(b.view.overdue) - Number(a.view.overdue) ||
      order(a.view.phase) - order(b.view.phase) ||
      a.site.name.localeCompare(b.site.name),
  );
  const overdue = overdueRows.length;
  const openRow = rows.find((r) => r.site.id === open) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">Lifecycle</h2>
          <p className="text-[12px] text-muted-foreground">
            {tab === "flow"
              ? picked === "all"
                ? "All sites on the E&S flowchart — numbers show how many sites are at each step. Pick a site to see its own lifecycle."
                : "This site's lifecycle — screening, ESDD / ESIA, ESAP / ESMP, then the Environment, Labour and OH&S branches."
              : tab === "risks"
                ? "Risk register — red flags, risks, impacts and gaps from screening and ESDD / ESIA, scored likelihood × severity."
                : "ESAP / ESMP register — every action across sites, linked to the gap it closes."}
          </p>
        </div>
        <Segmented<LifecycleView>
          ariaLabel="Lifecycle view"
          value={tab}
          onChange={setTab}
          options={[
            { key: "flow", label: "Flow & sites" },
            {
              key: "risks",
              label: (() => {
                const open = rows.reduce((n, r) => n + r.data.findings.openGaps, 0);
                return open ? `Risk register (${open})` : "Risk register";
              })(),
            },
            {
              key: "plan",
              label: (() => {
                const open = rows.reduce((n, r) => n + r.data.actions.open, 0);
                return open ? `ESAP / ESMP register (${open})` : "ESAP / ESMP register";
              })(),
            },
          ]}
        />
        {tab === "flow" && rows.length > 0 && (
          <div className="flex w-full justify-end gap-4 text-[12px]">
            <span>
              <b className="num text-[15px]">{rows.length}</b>{" "}
              <span className="text-muted-foreground">sites</span>
            </span>
            <span>
              <b className="num text-[15px]">
                {rows.filter((r) => r.view.phase === "monitoring").length}
              </b>{" "}
              <span className="text-muted-foreground">in monitoring</span>
            </span>
            <span className={overdue ? "text-destructive" : undefined}>
              <b className="num text-[15px]">{overdue}</b>{" "}
              <span className={overdue ? undefined : "text-muted-foreground"}>overdue</span>
            </span>
          </div>
        )}
      </div>

      {tab === "risks" && <RiskRegisterPanel onChanged={lc.reload} />}
      {tab === "plan" && <PlanActionsPanel api={actionsApi} />}

      {tab === "flow" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <GitBranch className="h-4 w-4 text-primary" />
            <select
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
              aria-label="Lifecycle view"
              className="h-9 min-w-[260px] rounded-md border border-primary/50 bg-background px-2 text-[12.5px]"
            >
              <option value="all">All sites — pipeline view</option>
              {rows
                .slice()
                .sort((a, b) => a.site.name.localeCompare(b.site.name))
                .map((r) => (
                  <option key={r.site.id} value={r.site.id}>
                    {r.site.name}
                    {r.site.companyName ? ` · ${r.site.companyName}` : ""}
                  </option>
                ))}
            </select>
          </div>

          {picked === "all" && overdueRows.length > 0 && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive"
            >
              {overdueRows.length} site{overdueRows.length === 1 ? "" : "s"} stuck beyond the normal
              window — {overdueRows.map((r) => r.site.name).join(", ")}.
            </div>
          )}

          {picked !== "all" && pickedRow ? (
            <SiteLifecycleView row={pickedRow} onOpenSteps={() => setOpen(pickedRow.site.id)} />
          ) : (
            <>
              <PanelCard className="p-3">
                <EsmsLifecycleDiagram
                  projects={diagramProjects}
                  onSelectProject={setPicked}
                  openLabel="site lifecycle"
                />
              </PanelCard>
              {lc.error ? (
                <div
                  role="alert"
                  className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
                >
                  <p className="font-medium">The lifecycle could not be loaded</p>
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
              ) : lc.loading && rows.length === 0 ? (
                <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading…
                </div>
              ) : rows.length === 0 ? (
                <PanelCard>
                  <EmptyState
                    icon={GitBranch}
                    title="No sites yet"
                    hint="Onboard a site in Sites — it starts here at E&S screening."
                  />
                </PanelCard>
              ) : (
                <div className="space-y-2">
                  <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
                    <div
                      className={cn(
                        GRID,
                        "border-b border-border/50 bg-muted/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
                      )}
                    >
                      <span>Site</span>
                      <span className="hidden md:block">Type</span>
                      <span>Now at</span>
                      <span className="hidden sm:block">Progress</span>
                      <span>Risk</span>
                      <span className="hidden sm:block text-right">Days</span>
                      <span aria-hidden />
                    </div>
                    {shown.length === 0 ? (
                      <EmptyState
                        title="No sites at this step"
                        hint="Clear the filter to see all sites."
                      />
                    ) : (
                      <ul className="divide-y divide-border/40">
                        {shown.map(({ site, type, data, view }) => (
                          <li key={site.id}>
                            <button
                              type="button"
                              onClick={() => setOpen(site.id)}
                              className={cn(
                                GRID,
                                "group w-full px-4 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                              )}
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-[13px] font-semibold">
                                  {site.name}
                                </span>
                                <span className="block truncate text-[11.5px] text-muted-foreground">
                                  {site.companyName ?? site.projectName ?? site.location ?? ""}
                                </span>
                              </span>
                              <span className="hidden text-[12px] capitalize md:block">{type}</span>
                              <span className="min-w-0 text-[12.5px]">
                                <span className="font-medium">
                                  {phaseText(view.phase, type, data)}
                                </span>
                                {view.phase !== "monitoring" && !view.started && (
                                  <span className="text-muted-foreground"> · not started</span>
                                )}
                                {data.actions.open > 0 && (
                                  <span
                                    className={cn(
                                      "block text-[11px]",
                                      data.actions.overdue
                                        ? "text-destructive"
                                        : "text-muted-foreground",
                                    )}
                                  >
                                    {data.actions.open} open action
                                    {data.actions.open === 1 ? "" : "s"}
                                    {data.actions.overdue
                                      ? ` · ${data.actions.overdue} overdue`
                                      : ""}
                                  </span>
                                )}
                                {view.planRevision > 1 && (
                                  <span className="ml-1 text-[11px] text-warning">
                                    (plan rev {view.planRevision})
                                  </span>
                                )}
                              </span>
                              <span
                                className="hidden items-center gap-1 sm:flex"
                                aria-label={`${view.doneCount} of 5 steps done`}
                              >
                                {STEP_KEYS.map((k, i) => (
                                  <span
                                    key={k}
                                    className={cn(
                                      "h-1.5 w-4 rounded-full",
                                      i < view.doneCount
                                        ? "bg-success"
                                        : i === view.doneCount && view.started
                                          ? "bg-primary"
                                          : "bg-muted",
                                    )}
                                  />
                                ))}
                              </span>
                              <span>
                                {data.riskCategory ? (
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[11px] font-semibold"
                                    style={{
                                      color: RISK_META[data.riskCategory].color,
                                      background: `color-mix(in oklab, ${RISK_META[data.riskCategory].color} 14%, transparent)`,
                                    }}
                                    title={RISK_META[data.riskCategory].hint}
                                  >
                                    {data.riskCategory}
                                  </span>
                                ) : (
                                  <span className="text-[12px] text-muted-foreground">—</span>
                                )}
                              </span>
                              <span
                                className={cn(
                                  "num hidden text-right text-[12px] sm:block",
                                  view.overdue
                                    ? "font-semibold text-destructive"
                                    : "text-muted-foreground",
                                )}
                                title={
                                  view.targetDays != null
                                    ? `${view.days ?? 0} of ${view.targetDays} days allowed`
                                    : "Days since the last risk review"
                                }
                              >
                                {view.days ?? "—"}
                                {view.targetDays != null && (
                                  <span className="font-normal text-muted-foreground">
                                    /{view.targetDays}
                                  </span>
                                )}
                              </span>
                              <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <LifecycleDrawer
        row={openRow}
        onClose={() => setOpen(null)}
        act={lc.act}
        review={lc.review}
        onActionsChanged={lc.reload}
      />
    </div>
  );
}

const GRID =
  "grid items-center gap-x-4 grid-cols-[minmax(0,1fr)_110px_44px_16px] sm:grid-cols-[minmax(0,1fr)_130px_100px_44px_60px_16px] md:grid-cols-[minmax(0,1.4fr)_90px_150px_110px_50px_70px_16px]";

/** Where a site sits on the earlier ESMS flowchart (EsmsLifecycleDiagram node ids). */
function diagramNode(r: LifecycleRow): string {
  const g = r.type === "greenfield";
  switch (r.view.phase) {
    case "screening":
      return "screening";
    case "assessment":
      return g ? "esia" : "esdd";
    case "risk_category":
      return g ? "assign_risk_g" : "assign_risk_b";
    case "action_plan":
      return r.view.planRevision > 1 ? "update_esap" : g ? "formulate_esmp" : "formulate_esap";
    case "implementation":
      return g ? "implement_esmp" : "implement_esap";
    default: {
      // reduced → maintain operations; from 30 days before the periodic review → that box
      const pr = periodicReview(r.data);
      return pr ? (pr.dueSoon ? "periodic_review" : "maintain_ops") : "monitor_review";
    }
  }
}
