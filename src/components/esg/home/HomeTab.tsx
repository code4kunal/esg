import { useCallback, useMemo } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ClipboardCheck,
  FileSearch,
  GitBranch,
  ListChecks,
  Presentation,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAlertSettings } from "@/lib/esg-alerts";
import { daysOverdue, useActions } from "@/lib/esg-actions";
import {
  RISK_META,
  STEP_KEYS,
  deriveLifecycle,
  phaseLabel,
  type Phase,
  type RiskCategory,
} from "@/lib/esg-lifecycle";
import { countStatuses, type ComplianceView } from "@/lib/esg-sites";
import { isFiltered } from "@/lib/esg-filter";
import { VIZ_CSS } from "../monitoring/overview/overview-data";
import { complianceScope, useHomeMonthly } from "@/lib/esg-home";
import { ClimateImpactCard, ExpiringCard, PeopleSafetyCard, useHomeInsights } from "./HomeInsights";
import { EsgAtAGlance } from "./EsgAtAGlance";
import { projectOf } from "@/lib/esg-filter";
import { PanelCard, useEsg } from "../primitives";
import { DataSourceNotice } from "../sites/SitesTab";
import { useReviewQueue } from "../sites/ReviewQueue";
import { bucketOf, useTasks } from "../tasks/TasksTab";
import { lifecycleTasks, monitoringTasks, stepTaskLabel } from "../tasks/LifecycleStepsPanel";
import { useLifecycleRows } from "../lifecycle/useLifecycleRows";
import { CardHead } from "./chart-kit";
import { HomeKpis } from "./HomeKpis";
import { HomeTrendCharts } from "./HomeTrendCharts";
import { ComplianceByProjectChart } from "./ComplianceByProjectChart";
import { PlanActionsCard } from "./PlanActionsCard";
import { DataCoverageGrid } from "./DataCoverageGrid";

/**
 * Home — the ESG lead's dashboard (plan Phase 4.3), on real data only:
 * compliance across sites, where each site is in the lifecycle, risk
 * categories, ESAP/ESMP actions, one list of what needs attention now, and
 * the FY's monthly figures (km, energy, emissions, water, waste) with the
 * data book coverage. Everything follows the ESG filter (project / sites / FY).
 */
type TodoGroup = "overdue" | "soon" | "review";
type Todo = {
  key: string;
  title: string;
  where: string;
  detail: string;
  area: string;
  sub?: string;
};
const TODO_GROUPS: { key: TodoGroup; label: string; color: string }[] = [
  { key: "overdue", label: "Overdue & escalated", color: "var(--color-destructive)" },
  { key: "soon", label: "Due within 30 days", color: "var(--color-warning)" },
  { key: "review", label: "Waiting for review", color: "var(--color-primary)" },
];
const VERB: Record<string, string> = {
  expired: "Renew",
  expiring: "Renew",
  rejected: "Re-upload",
  review: "Verify",
  missing: "Upload",
};

export function HomeTab() {
  const { sites, goto: rawGoto, filter, scopedSites, investor, timeframe } = useEsg();
  // investor view: a presentation, so nothing on the page navigates away
  const inv = investor !== null;
  const goto: typeof rawGoto = (...args) => {
    if (!inv) rawGoto(...args);
  };
  const { state } = sites;
  const { settings } = useAlertSettings();
  const allTasks = useTasks(settings);
  const allReviews = useReviewQueue();
  const lcRows = useLifecycleRows();
  const lc = lcRows;
  const actions = useActions(null);

  /* everything on Home follows the ESG filter */
  const activeSites = scopedSites;
  const scopeIds = useMemo(() => new Set(scopedSites.map((s) => s.id)), [scopedSites]);
  const inScope = useMemo(() => complianceScope(scopedSites), [scopedSites]);
  const tasks = useMemo(() => allTasks.filter((t) => inScope(t.view.sc)), [allTasks, inScope]);
  const reviews = useMemo(() => {
    const scById = new Map(state.siteCompliances.map((sc) => [sc.id, sc]));
    return allReviews.filter((r) => inScope(scById.get(r.scId)));
  }, [allReviews, state.siteCompliances, inScope]);
  const scopedLcRows = useMemo(
    () => lcRows.rows.filter((r) => scopeIds.has(r.site.id)),
    [lcRows.rows, scopeIds],
  );
  const scopedActions = useMemo(
    () => actions.actions.filter((a) => scopeIds.has(a.siteId)),
    [actions.actions, scopeIds],
  );
  const monthly = useHomeMonthly(
    timeframe,
    isFiltered(filter) || inv ? scopedSites.map((s) => s.id) : [],
    scopedSites.length === 0,
    inv, // investors see approved months only
  );
  const siteViews = useCallback((id: string) => sites.siteViews(id), [sites]);
  // investor view: the site-months whose data was approved (monthly report, approved only)
  const approvedMonths = useMemo(() => {
    const out = new Set<string>();
    const months = monthly.data?.months ?? [];
    for (const b of monthly.data?.coverage.bySite ?? []) {
      (b.monthStatus ?? []).forEach((st, i) => {
        if (st === "submitted" && months[i]) out.add(`${b.siteId}|${months[i].month}`);
      });
    }
    return out;
  }, [monthly.data]);
  const insights = useHomeInsights(timeframe, activeSites, inv ? approvedMonths : null);
  // every checklist item in scope: the sites' own and their companies'
  const scopedViews = useMemo(
    () => [
      ...scopedSites.flatMap((s) => sites.siteViews(s.id)),
      ...[...new Set(scopedSites.map((s) => s.entityId))].flatMap((e) => sites.companyViews(e)),
    ],
    [scopedSites, sites],
  );
  const whereOf = useCallback(
    (v: ComplianceView) => {
      if (v.sc.siteId) return state.sites.find((x) => x.id === v.sc.siteId)?.name ?? "Site";
      const s = state.sites.find((x) => x.entityId === v.sc.entityId);
      return `${s?.companyName ?? "Company"} (company)`;
    },
    [state.sites],
  );
  const siteName = useMemo(() => {
    const m = new Map(state.sites.map((x) => [x.id, x.name]));
    return (id: string) => m.get(id) ?? "Unknown site";
  }, [state.sites]);
  const typeKey = useMemo(() => {
    const byId = new Map(state.siteTypes.map((t) => [t.id, t.key ?? t.label.toLowerCase()]));
    return (siteTypeId: string) => byId.get(siteTypeId) ?? "brownfield";
  }, [state.siteTypes]);

  /* compliance per site and overall */
  const perSite = useMemo(
    () =>
      activeSites.map((s) => {
        const views: ComplianceView[] = sites.siteViews(s.id);
        const c = countStatuses(views);
        const type = lc.bySite.get(s.id)?.siteTypeKey ?? typeKey(s.siteTypeId);
        const life = lc.bySite.has(s.id)
          ? deriveLifecycle(lc.bySite.get(s.id), type, s.onboardedOn)
          : null;
        return {
          site: s,
          type,
          c,
          pct: c.total ? Math.round((c.done / c.total) * 100) : 0,
          needs: c.expired + c.missing + c.rejected,
          life,
          risk: (lc.bySite.get(s.id)?.riskCategory ?? null) as RiskCategory | null,
          openActions: lc.bySite.get(s.id)?.actions.open ?? 0,
        };
      }),
    [activeSites, sites, lc.bySite, typeKey],
  );

  const totals = useMemo(() => {
    let done = 0;
    let total = 0;
    let needs = 0;
    let upcoming = 0;
    for (const r of perSite) {
      done += r.c.done;
      total += r.c.total;
      needs += r.needs;
      upcoming += r.c.upcoming;
    }
    return { done, total, needs, upcoming, pct: total ? Math.round((done / total) * 100) : 0 };
  }, [perSite]);

  const escalated = tasks.filter((t) => t.esc.level).length;
  const openActions = scopedActions.filter((a) => a.status === "open");
  const overdueActions = openActions.filter((a) => (daysOverdue(a) ?? 0) > 0);
  // site types: a Brownfield + Greenfield site counts as "both"
  const both = activeSites.filter((s) => (s.alsoSiteTypeIds?.length ?? 0) > 0).length;
  const brown = perSite.filter(
    (r) => r.type === "brownfield" && !(r.site.alsoSiteTypeIds?.length ?? 0),
  ).length;
  const green = activeSites.length - brown - both;

  const phases = useMemo(() => {
    const c: Partial<Record<Phase, number>> = {};
    const risk: Record<RiskCategory, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const r of perSite) {
      if (r.life) c[r.life.phase] = (c[r.life.phase] ?? 0) + 1;
      if (r.risk) risk[r.risk]++;
    }
    return { c, risk };
  }, [perSite]);

  /* one "to do" list in three groups — the same urgency rules as Tasks */
  const todo = useMemo(() => {
    const g: Record<TodoGroup, (Todo & { rank: number })[]> = {
      overdue: [],
      soon: [],
      review: [],
    };
    for (const t of tasks) {
      const b = bucketOf(t);
      if (b === "later") continue;
      g[b].push({
        key: `c-${t.view.sc.id}`,
        title: `${VERB[t.kind]} ${t.view.item.name}`,
        where: t.where,
        detail: t.esc.level
          ? `${t.when} · escalated to ${t.esc.escalatedTo ?? `level ${t.esc.level}`}`
          : t.when,
        area: b === "review" ? "review" : "tasks",
        rank: t.esc.daysOverdue,
      });
    }
    for (const r of lifecycleTasks(scopedLcRows)) {
      g[r.view.overdue ? "overdue" : "soon"].push({
        key: `l-${r.site.id}`,
        title: stepTaskLabel(r),
        where: r.site.name,
        detail: `Lifecycle · ${r.view.days ?? 0} of ${r.view.targetDays} days`,
        area: "tasks",
        sub: "lifecycle",
        rank: (r.view.days ?? 0) - (r.view.targetDays ?? 0),
      });
    }
    for (const t of monitoringTasks(scopedLcRows)) {
      g[t.overdue ? "overdue" : "soon"].push({
        key: t.key,
        title: t.title,
        where: t.row.site.name,
        detail: t.detail,
        area: t.target === "review" ? "lifecycle" : t.target === "portal" ? "portal" : "monitoring",
        sub:
          t.target === "review"
            ? undefined
            : t.target === "portal"
              ? t.sub
              : `${t.target}:${t.row.site.id}`,
        rank: t.overdue ? 1 : 0,
      });
    }
    const siteName = new Map(activeSites.map((x) => [x.id, x.name]));
    for (const a of openActions) {
      const d = daysOverdue(a) ?? 0;
      if (d < -30) continue;
      const due =
        d > 0
          ? `${d} day${d === 1 ? "" : "s"} overdue`
          : d === 0
            ? "due today"
            : `due in ${-d} days`;
      g[d > 0 ? "overdue" : "soon"].push({
        key: `a-${a.id}`,
        title: a.title,
        where: siteName.get(a.siteId) ?? "Unknown site",
        detail: `Plan action · ${due} · ${a.ownerName || "no owner"}`,
        area: "tasks",
        sub: "actions",
        rank: d,
      });
    }
    for (const k of Object.keys(g) as TodoGroup[]) g[k].sort((x, y) => y.rank - x.rank);
    return g;
  }, [tasks, scopedLcRows, openActions, activeSites]);
  const todoCount = todo.overdue.length + todo.soon.length + todo.review.length;

  const loadErr = lc.error || actions.error;

  return (
    <div className="viz-root space-y-4">
      <style>{VIZ_CSS}</style>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">
            {investor ? `ESG performance — ${investor.name}` : "Home"}
          </h2>
          <p className="text-[12px] text-muted-foreground">
            {investor
              ? "Sites in this portfolio: lifecycle, legal and environmental performance (approved data)."
              : "Where every site stands today — legal, lifecycle, risk and plan actions."}
          </p>
        </div>
        <InvestorSwitch />
        <span className="text-[12px] text-muted-foreground">
          {new Date().toLocaleDateString("en-IN", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
        </span>
      </div>

      {!inv && <DataSourceNotice />}
      {investor && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-primary/50 bg-primary/5 px-4 py-2.5 text-[12px]">
          <Presentation className="h-4 w-4 text-primary" aria-hidden />
          <span>
            <span className="font-semibold">Investor view · {investor.name}</span> — only their{" "}
            {investor.siteIds.length} site(s), approved monthly data only. Internal to-dos,
            non-compliance details, plan-action owners and data gaps are hidden.
          </span>
        </div>
      )}
      {loadErr && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12px]">
          Lifecycle or plan-action data could not be loaded: {loadErr}
        </p>
      )}

      {scopedSites.length === 0 ? (
        <PanelCard className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
          {inv
            ? "This investor has no active sites. Add sites to them in Setup → Investors."
            : "No active sites in the chosen project / sites. Change the filter above."}
        </PanelCard>
      ) : (
        <>
          {/* the investor-facing summary: impact chain + E / S / G */}
          <EsgAtAGlance
            period={timeframe}
            monthly={monthly.data}
            insights={insights}
            investorName={investor?.name}
            gov={{
              sites: activeSites.length,
              projects: new Set(activeSites.map(projectOf)).size,
              compliancePct: totals.pct,
              complianceDone: totals.done,
              complianceDue: totals.total,
              risk: phases.risk,
              inMonitoring: phases.c.monitoring ?? 0,
              openActions: openActions.length,
              overdueActions: overdueActions.length,
            }}
          />
          {/* KPI tiles */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <Tile
              icon={Building2}
              label="Sites in ESG"
              value={activeSites.length}
              hint={`${brown} brownfield · ${green} greenfield${both ? ` · ${both} both` : ""}`}
              onClick={() => goto("sites")}
            />
            <Tile
              icon={ShieldCheck}
              label="Legal"
              value={`${totals.pct}%`}
              hint={`${totals.done} of ${totals.total} due${totals.upcoming ? ` · ${totals.upcoming} later` : ""}`}
              bar={totals.pct}
              onClick={() => goto("sites")}
            />
            {!inv && (
              <>
                <Tile
                  icon={AlertTriangle}
                  label="Needs action"
                  value={totals.needs}
                  hint={escalated ? `${escalated} escalated` : "Expired, missing or rejected"}
                  tone={escalated ? "red" : totals.needs ? "amber" : undefined}
                  onClick={() => goto("tasks")}
                />
                <Tile
                  icon={ListChecks}
                  label="Plan actions open"
                  value={openActions.length}
                  hint={overdueActions.length ? `${overdueActions.length} overdue` : "None overdue"}
                  tone={overdueActions.length ? "red" : undefined}
                  onClick={() => goto("tasks")}
                />
                <Tile
                  icon={FileSearch}
                  label="Waiting review"
                  value={reviews.length}
                  hint={
                    reviews.length
                      ? `oldest ${Math.max(...reviews.map((r) => r.waitingDays))} days`
                      : "Nothing waiting"
                  }
                  onClick={() => goto("review")}
                />
              </>
            )}
          </div>

          <div className={cn("grid gap-4", !inv && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
            {/* to do */}
            {!inv && (
              <PanelCard>
                <CardHead
                  icon={AlertTriangle}
                  title="To do"
                  right={todoCount ? `${todoCount}` : undefined}
                  onOpen={() => goto("tasks")}
                />
                {todoCount === 0 ? (
                  <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
                    Nothing overdue, due soon or waiting for review.
                  </p>
                ) : (
                  <div className="max-h-[420px] overflow-y-auto">
                    {TODO_GROUPS.map((grp) =>
                      todo[grp.key].length === 0 ? null : (
                        <section key={grp.key}>
                          <h3
                            className="flex items-center gap-2 bg-muted/20 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide"
                            style={{ color: grp.color }}
                          >
                            {grp.label}
                            <span className="num rounded-full bg-muted px-1.5 font-medium text-foreground">
                              {todo[grp.key].length}
                            </span>
                          </h3>
                          <ul className="divide-y divide-border/40">
                            {todo[grp.key].slice(0, 5).map((t) => (
                              <li key={t.key}>
                                <button
                                  type="button"
                                  onClick={() => goto(t.area, t.sub ? { sub: t.sub } : undefined)}
                                  className="group flex w-full items-center gap-2.5 px-4 py-1.5 text-left hover:bg-muted/40"
                                >
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-[12.5px] font-medium">
                                      {t.title}
                                    </span>
                                    <span className="block truncate text-[11.5px] text-muted-foreground">
                                      {t.where} · {t.detail}
                                    </span>
                                  </span>
                                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
                                </button>
                              </li>
                            ))}
                            {todo[grp.key].length > 5 && (
                              <li>
                                <button
                                  type="button"
                                  onClick={() => goto(grp.key === "review" ? "review" : "tasks")}
                                  className="w-full px-4 py-1.5 text-left text-[12px] text-primary hover:underline"
                                >
                                  + {todo[grp.key].length - 5} more
                                </button>
                              </li>
                            )}
                          </ul>
                        </section>
                      ),
                    )}
                  </div>
                )}
              </PanelCard>
            )}

            {/* lifecycle + risk */}
            <PanelCard>
              <CardHead icon={GitBranch} title="Lifecycle" onOpen={() => goto("lifecycle")} />
              <div className="space-y-1.5 px-4 py-3">
                {[...STEP_KEYS, "monitoring" as const].map((p) => {
                  const n = phases.c[p] ?? 0;
                  const max = Math.max(1, ...Object.values(phases.c).map((x) => x ?? 0));
                  return (
                    <div
                      key={p}
                      className="grid grid-cols-[110px_minmax(0,1fr)_28px] items-center gap-2"
                    >
                      <span className="truncate text-[12px] text-muted-foreground">
                        {p === "assessment"
                          ? "ESDD / ESIA"
                          : p === "action_plan"
                            ? "ESAP / ESMP"
                            : phaseLabel(p, "brownfield")}
                      </span>
                      <span className="h-2 overflow-hidden rounded-full bg-muted">
                        <span
                          className={cn(
                            "block h-full rounded-full",
                            p === "monitoring" ? "bg-success" : "bg-primary",
                          )}
                          style={{ width: `${(n / max) * 100}%` }}
                        />
                      </span>
                      <span className="num text-right text-[12px] font-medium">{n}</span>
                    </div>
                  );
                })}
              </div>
              <div className="border-t border-border/50 px-4 py-3">
                <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Risk category
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {(Object.keys(RISK_META) as RiskCategory[]).map((k) => (
                    <div
                      key={k}
                      className="rounded-lg px-2 py-1.5"
                      style={{
                        background: `color-mix(in oklab, ${RISK_META[k].color} 10%, transparent)`,
                      }}
                      title={RISK_META[k].hint}
                    >
                      <span
                        className="num block text-[16px] font-semibold"
                        style={{ color: RISK_META[k].color }}
                      >
                        {phases.risk[k]}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {RISK_META[k].label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </PanelCard>
          </div>

          {/* compliance health + plan actions (internal only) */}
          {!inv && (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <ComplianceByProjectChart
                sites={scopedSites}
                siteViews={siteViews}
                onOpen={() => goto("sites")}
              />
              <PlanActionsCard
                actions={scopedActions}
                siteName={siteName}
                loading={actions.loading}
                error={actions.error}
                goto={goto}
              />
            </div>
          )}

          {/* FY figures (submitted data book months) */}
          <HomeKpis period={timeframe} {...monthly} approvedOnly={inv} />
          <ClimateImpactCard period={timeframe} insights={insights} approvedOnly={inv} />
          <HomeTrendCharts period={timeframe} data={monthly.data} loading={monthly.loading} />
          {!inv && (
            <div className="grid gap-3 xl:grid-cols-2">
              <PeopleSafetyCard
                period={timeframe}
                insights={insights}
                onOpen={() => goto("monitoring")}
              />
              <ExpiringCard views={scopedViews} where={whereOf} onOpen={() => goto("tasks")} />
            </div>
          )}
          {!inv && (
            <DataCoverageGrid
              period={timeframe}
              sites={scopedSites}
              data={monthly.data}
              loading={monthly.loading}
              goto={goto}
            />
          )}

          {/* by site */}
          <PanelCard>
            <CardHead
              icon={ClipboardCheck}
              title="By site"
              onOpen={inv ? undefined : () => goto("sites")}
            />
            {perSite.length === 0 ? (
              <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
                No sites yet — onboard one in Sites.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-border/50 bg-muted/30 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Site</th>
                      <th className="px-2 py-2 font-medium">Legal</th>
                      {!inv && <th className="px-2 py-2 text-right font-medium">Needs action</th>}
                      <th className="px-2 py-2 font-medium">Lifecycle</th>
                      <th className="px-2 py-2 font-medium">Risk</th>
                      {!inv && <th className="px-4 py-2 text-right font-medium">Open actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {[...perSite]
                      .sort((a, b) => b.needs - a.needs || a.pct - b.pct)
                      .map((r) => (
                        <tr key={r.site.id} className="hover:bg-muted/30">
                          <td className="px-4 py-2">
                            <span className="block font-medium">{r.site.name}</span>
                            <span className="block text-[11px] capitalize text-muted-foreground">
                              {r.type}
                            </span>
                          </td>
                          <td className="px-2 py-2">
                            <span className="flex items-center gap-2">
                              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                                <span
                                  className={cn(
                                    "block h-full",
                                    r.pct >= 80
                                      ? "bg-success"
                                      : r.pct >= 50
                                        ? "bg-warning"
                                        : "bg-destructive",
                                  )}
                                  style={{ width: `${r.pct}%` }}
                                />
                              </span>
                              <span className="num">{r.pct}%</span>
                            </span>
                          </td>
                          {!inv && (
                            <td
                              className={cn(
                                "num px-2 py-2 text-right",
                                r.needs
                                  ? "font-semibold text-destructive"
                                  : "text-muted-foreground",
                              )}
                            >
                              {r.needs}
                            </td>
                          )}
                          <td
                            className={cn(
                              "px-2 py-2",
                              !inv && r.life?.overdue && "text-destructive",
                            )}
                          >
                            {r.life ? phaseLabel(r.life.phase, r.type) : "—"}
                            {!inv && r.life?.overdue && " · overdue"}
                          </td>
                          <td className="px-2 py-2">
                            {r.risk ? (
                              <span
                                className="font-semibold"
                                style={{ color: RISK_META[r.risk].color }}
                              >
                                {r.risk}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          {!inv && <td className="num px-4 py-2 text-right">{r.openActions}</td>}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </PanelCard>
        </>
      )}
    </div>
  );
}

function Tile({
  icon: Icon,
  label,
  value,
  hint,
  bar,
  tone,
  onClick,
}: {
  icon: typeof Building2;
  label: string;
  value: number | string;
  hint: string;
  bar?: number;
  tone?: "red" | "amber";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-2xl border border-border/60 bg-card px-4 py-3 text-left shadow-elevated transition-colors hover:border-primary/50"
    >
      <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
      </span>
      <span
        className={cn(
          "num mt-1 block text-[24px] font-semibold leading-none",
          tone === "red" && "text-destructive",
          tone === "amber" && "text-warning",
        )}
      >
        {value}
      </span>
      {bar != null && (
        <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted">
          <span className="block h-full bg-success" style={{ width: `${bar}%` }} />
        </span>
      )}
      <span className="mt-1.5 block truncate text-[11.5px] text-muted-foreground">{hint}</span>
    </button>
  );
}

/** Internal / Investor view switch. Investor view shows one investor only
 * their sites (Setup → Investors), with approved data and no internal detail. */
function InvestorSwitch() {
  const { investors, investor, setInvestorView, goto } = useEsg();
  const usable = (investors.investors ?? []).filter((i) => i.active && i.siteIds.length > 0);
  if (!investor && usable.length === 0) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1.5"
        onClick={() => goto("masters")}
        title="Add investors and their sites in Setup → Investors"
      >
        <Presentation className="h-3.5 w-3.5" /> Set up investor view
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Investor view"
        value={investor?.id ?? ""}
        onChange={(e) => setInvestorView(e.target.value || null)}
        className={cn(
          "h-8 rounded-md border px-2 text-[12.5px]",
          investor ? "border-primary bg-primary/5 font-medium" : "border-input bg-background",
        )}
      >
        <option value="">Internal view (everything)</option>
        {usable.map((i) => (
          <option key={i.id} value={i.id}>
            Investor view: {i.name} ({i.siteIds.length} site{i.siteIds.length === 1 ? "" : "s"})
          </option>
        ))}
      </select>
      {investor && (
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1 px-2"
          onClick={() => setInvestorView(null)}
        >
          <X className="h-3.5 w-3.5" /> Exit
        </Button>
      )}
    </div>
  );
}
