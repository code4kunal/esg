import type { ReactNode } from "react";
import {
  ArrowLeftRight,
  ChevronRight,
  Globe,
  Heart,
  MapPin,
  ShieldCheck,
  Trash2,
  UserCog,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import { RISK_META, phaseText, stepMeta, type StepKey } from "@/lib/esg-lifecycle";
import { itemBranch, type Branch, type ComplianceView } from "@/lib/esg-sites";
import {
  useDataBook,
  useEvents,
  useInspections,
  type RegisterKey,
} from "@/lib/esg-site-monitoring";
import { useEsg } from "../primitives";
import { RATING_META, lastClosedHalf, useBiannualReviews, useTrainings } from "@/lib/esg-assurance";
import type { LifecycleRow } from "./useLifecycleRows";

/**
 * One site's lifecycle, laid out like the earlier ESMS project view
 * (LifecyclePanel): initiation → screening → ESDD / ESIA report → ESAP / ESMP,
 * then three branches — Environment, Labour, OH&S — each with Permits,
 * Compliance, Monitoring, its META DATA registers, Training and Biannual
 * monitoring. Every box shows the site's real data and opens where the work
 * is done.
 */

type Lane = {
  key: Exclude<Branch, "general">;
  title: string;
  icon: typeof Globe;
  tone: string;
  permitHint: string;
  complianceHint: string;
  monitoringTitle: string;
  monitoringHint: string;
  meta: { label: string; icon?: typeof Globe; register?: RegisterKey; view: string }[];
};

const LANES: Lane[] = [
  {
    key: "environment",
    title: "Environment",
    icon: Globe,
    tone: "var(--color-success)",
    permitHint: "Environmental clearance & licensing",
    complianceHint: "Statutory verification",
    monitoringTitle: "Environmental Monitoring",
    monitoringHint: "Resource mapping",
    meta: [
      { label: "Vehicle", icon: ArrowLeftRight, view: "book" },
      { label: "Energy", icon: Zap, view: "book" },
      { label: "Waste", icon: Trash2, view: "registers", register: "hazardous_waste" },
      { label: "Consumption", icon: Heart, view: "registers", register: "hazardous_material" },
    ],
  },
  {
    key: "labour",
    title: "Labour",
    icon: UserCog,
    tone: "var(--color-warning)",
    permitHint: "Labour law compliance",
    complianceHint: "Wage & hour verification",
    monitoringTitle: "Social Monitoring",
    monitoringHint: "Workforce demographics",
    meta: [
      { label: "Internal Grievance Tracker", view: "registers", register: "grievance" },
      { label: "Stakeholder Engagement Register", view: "registers", register: "stakeholder" },
      { label: "MOM Tracker", view: "registers", register: "mom" },
    ],
  },
  {
    key: "ohs",
    title: "OH&S",
    icon: ShieldCheck,
    tone: "var(--color-destructive)",
    permitHint: "Safety licensing",
    complianceHint: "Audit protocols",
    monitoringTitle: "Social Monitoring",
    monitoringHint: "Incident tracking",
    meta: [
      { label: "Accident / Incident Register", view: "registers", register: "incident" },
      { label: "PPE Register", view: "registers", register: "ppe" },
      { label: "OHS Inspection Register", view: "inspections" },
      { label: "First Aid Register", view: "registers", register: "first_aid" },
      { label: "Fire Extinguisher Register", view: "registers", register: "fire_extinguisher" },
    ],
  },
];

const STATUS_TEXT = { done: "Done", in_progress: "In progress" } as const;

export function SiteLifecycleView({
  row,
  onOpenSteps,
}: {
  row: LifecycleRow;
  /** Opens the site's step drawer (screening, ESDD/ESIA, category, plan…). */
  onOpenSteps: () => void;
}) {
  const { sites, goto } = useEsg();
  const { site, type, data, view } = row;
  const views = sites.siteViews(site.id);
  const events = useEvents(site.id);
  const book = useDataBook(site.id);
  const inspections = useInspections(site.id);
  const trainings = useTrainings();
  const reviews = useBiannualReviews();
  const lastHalf = lastClosedHalf();
  const now = new Date();
  const fyStart = `${now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1}-04`;
  const mon = (v: string, register?: string) =>
    goto("monitoring", { sub: `${v}:${site.id}${register ? `:${register}` : ""}` });

  const tally = (branch: Branch, kind: "permit" | "compliance") => {
    const vs = views.filter(
      (v: ComplianceView) =>
        v.status !== "na" &&
        itemBranch(sites.state, v.item) === branch &&
        (kind === "permit"
          ? (v.item.complianceType ?? "permit") === "permit"
          : v.item.complianceType === "compliance" || v.item.complianceType === "monitoring"),
    );
    return {
      total: vs.length,
      done: vs.filter((v) => v.status === "valid" || v.status === "expiring").length,
      act: vs.filter((v) => ["expired", "missing", "rejected"].includes(v.status)).length,
    };
  };

  const metaCount = (m: Lane["meta"][number]) => {
    // Vehicle: months with vehicles / km; Energy: months with kWh (any status).
    if (m.view === "book")
      return book.months.filter((x) =>
        m.label === "Energy" ? x.energyKwh != null : x.vehicleCount != null || x.runKm != null,
      ).length;
    if (m.view === "inspections") return inspections.inspections.length;
    if (m.register === "hazardous_waste")
      return events.events.filter(
        (e) => e.register === "hazardous_waste" || e.register === "solid_waste",
      ).length;
    return events.events.filter((e) => e.register === m.register).length;
  };
  const metaUnit = (m: Lane["meta"][number]) =>
    m.view === "book" ? "months" : m.view === "inspections" ? "inspections" : "entries";

  const step = (k: StepKey) => data.steps[k];
  const since =
    data.steps[view.phase === "monitoring" ? "implementation" : (view.phase as StepKey)];
  const sinceDate = since?.completedAt ?? since?.startedAt ?? site.onboardedOn;

  const trunk: { key: StepKey; title: string; sub: string; extra?: ReactNode }[] = [
    {
      key: "screening",
      title: "Preliminary E&S Screening",
      sub: "Initial impact assessment report",
      extra: step("screening")?.decision ? (
        <span className="text-success">
          {{ go: "Go", go_with_conditions: "Go with conditions", no_go: "No-Go" }[
            step("screening")!.decision!
          ] ?? ""}
        </span>
      ) : null,
    },
    {
      key: "assessment",
      title: type === "greenfield" ? "ESIA Report" : "ESDD Report",
      sub:
        type === "greenfield"
          ? "Environmental & Social Impact Assessment"
          : "Environmental & Social Due Diligence",
      extra: data.riskCategory ? (
        <span style={{ color: RISK_META[data.riskCategory].color }}>
          Risk {RISK_META[data.riskCategory].label}
          {data.findings.openGaps ? ` · ${data.findings.openGaps} open gaps` : ""}
        </span>
      ) : data.findings.total ? (
        <span>{data.findings.total} findings</span>
      ) : null,
    },
    {
      key: "action_plan",
      title: stepMeta("action_plan", type).short,
      sub:
        type === "greenfield"
          ? "Environmental & Social Management Plan"
          : "Environmental & Social Action Plan",
      extra: data.actions.total ? (
        <span className={data.actions.overdue ? "text-destructive" : undefined}>
          {data.actions.total - data.actions.open}/{data.actions.total} actions closed
          {data.actions.overdue ? ` · ${data.actions.overdue} overdue` : ""}
        </span>
      ) : null,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-[12.5px]">
        <MapPin className="h-3.5 w-3.5 text-primary" />
        <b>{site.name}</b>
        <span className="text-muted-foreground">
          · {site.companyName ?? site.location ?? ""} · in{" "}
          <b className="text-foreground">{phaseText(view.phase, type, data)}</b>
          {sinceDate ? ` since ${fmtDate(sinceDate.slice(0, 10))}` : ""}
        </span>
        {view.overdue && (
          <span className="rounded bg-destructive/12 px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-destructive">
            Overdue
          </span>
        )}
        <button
          type="button"
          onClick={onOpenSteps}
          className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
        >
          Work the steps <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border/60 bg-card px-4 py-6">
        <div className="mx-auto flex min-w-[760px] max-w-[980px] flex-col items-center">
          <span className="rounded-full bg-primary px-6 py-2 text-[13px] font-semibold text-primary-foreground">
            {site.name} Initiation
          </span>
          {trunk.map((t) => {
            const s = step(t.key);
            return (
              <div key={t.key} className="flex flex-col items-center">
                <span className="h-5 w-px bg-border" />
                <button
                  type="button"
                  onClick={onOpenSteps}
                  className={cn(
                    "w-[260px] rounded-xl border bg-card px-3 py-2 text-center transition-colors hover:border-primary/60",
                    view.phase === t.key
                      ? "border-primary ring-1 ring-primary/30"
                      : "border-border/70",
                    t.key === "action_plan" && "text-primary",
                  )}
                >
                  <span className="block text-[13px] font-semibold">{t.title}</span>
                  <span className="block text-[11px] text-muted-foreground">{t.sub}</span>
                  <span className="mt-0.5 block text-[11px]">
                    <span
                      className={
                        s?.status === "done"
                          ? "text-success"
                          : s
                            ? "text-primary"
                            : "text-muted-foreground"
                      }
                    >
                      {s ? STATUS_TEXT[s.status] : "Not started"}
                    </span>
                    {t.extra && <> · {t.extra}</>}
                  </span>
                </button>
              </div>
            );
          })}

          {/* splitter */}
          <span className="h-5 w-px bg-border" />
          <span className="h-px w-[66%] bg-border" />
          <div className="flex w-[66%] justify-between">
            <span className="h-5 w-px bg-border" />
            <span className="h-5 w-px bg-border" />
            <span className="h-5 w-px bg-border" />
          </div>

          <div className="grid w-full grid-cols-3 gap-5">
            {LANES.map((lane) => {
              const permits = tally(lane.key, "permit");
              const comp = tally(lane.key, "compliance");
              const Icon = lane.icon;
              const soft = (p: number) => `color-mix(in oklab, ${lane.tone} ${p}%, transparent)`;
              return (
                <div key={lane.key} className="flex flex-col gap-2">
                  <span
                    className="flex items-center justify-center gap-1.5 rounded-lg border py-2 text-[12px] font-bold uppercase tracking-wide"
                    style={{ color: lane.tone, background: soft(14), borderColor: soft(40) }}
                  >
                    <Icon className="h-3.5 w-3.5" /> {lane.title}
                  </span>
                  <Box
                    title="Permits"
                    sub={lane.permitHint}
                    stat={permits}
                    onClick={() => goto("sites", { sub: site.id })}
                  />
                  <Box
                    title="Compliance"
                    sub={lane.complianceHint}
                    stat={comp}
                    onClick={() => goto("sites", { sub: site.id })}
                  />
                  <Box
                    title={lane.monitoringTitle}
                    sub={lane.monitoringHint}
                    onClick={() => mon(lane.key === "environment" ? "book" : "registers")}
                    note={
                      lane.key === "labour"
                        ? `${events.events.filter((e) => e.register === "grievance" && e.status === "open").length} open grievances`
                        : lane.key === "ohs"
                          ? `${events.events.filter((e) => e.register === "incident" && e.status === "open").length} open incidents`
                          : `${book.months.filter((m) => m.status === "submitted").length} months in data book`
                    }
                  />
                  <button
                    type="button"
                    onClick={() => mon(lane.key === "environment" ? "book" : "registers")}
                    className="rounded-lg py-2 text-[12px] font-semibold text-white"
                    style={{ background: lane.tone }}
                  >
                    {lane.monitoringTitle}
                  </button>
                  <div className="overflow-hidden rounded-lg border border-border/60">
                    <div
                      className="px-3 py-1.5 text-[11.5px] font-semibold text-white"
                      style={{ background: lane.tone }}
                    >
                      META DATA
                    </div>
                    <ul className="divide-y divide-border/40">
                      {lane.meta.map((m) => {
                        const MIcon = m.icon;
                        const n = metaCount(m);
                        return (
                          <li key={m.label}>
                            <button
                              type="button"
                              onClick={() => mon(m.view, m.register)}
                              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] hover:bg-muted/30"
                            >
                              {MIcon ? (
                                <MIcon className="h-3.5 w-3.5 text-muted-foreground" />
                              ) : (
                                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                              )}
                              <span className="min-w-0 flex-1 truncate">{m.label}</span>
                              <span
                                className="num text-[11px] text-muted-foreground"
                                title={`${n} ${metaUnit(m)}`}
                              >
                                {n}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => mon("training", lane.key)}
                    className="rounded-lg py-2 text-center text-[12px] font-semibold text-white"
                    style={{ background: lane.tone }}
                  >
                    Training
                    <span className="block text-[10.5px] font-normal opacity-90">
                      {(() => {
                        const ts = trainings.trainings.filter(
                          (t) =>
                            t.siteId === site.id &&
                            t.branch === lane.key &&
                            t.trainingDate.slice(0, 7) >= fyStart,
                        );
                        return ts.length
                          ? `${ts.length} session${ts.length === 1 ? "" : "s"} · ${Math.round(ts.reduce((n, t) => n + t.personHours, 0))} person-hrs this FY`
                          : "None this FY";
                      })()}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => mon("biannual", lane.key)}
                    className="rounded-lg py-2 text-center text-[12px] font-semibold text-white"
                    style={{ background: lane.tone }}
                  >
                    Biannual monitoring
                    <span className="block text-[10.5px] font-normal opacity-90">
                      {(() => {
                        const rs = reviews.reviews
                          .filter((r) => r.siteId === site.id && r.branch === lane.key)
                          .sort((x, y) => y.fy - x.fy || y.half - x.half);
                        const done = rs.some(
                          (r) => r.fy === lastHalf.fy && r.half === lastHalf.half,
                        );
                        return rs[0]
                          ? `${RATING_META[rs[0].rating].label} · H${rs[0].half} FY${String(rs[0].fy).slice(2)}${done ? "" : " · due"}`
                          : "Not reviewed yet";
                      })()}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function Box({
  title,
  sub,
  stat,
  note,
  onClick,
}: {
  title: string;
  sub: string;
  stat?: { total: number; done: number; act: number };
  note?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg border border-border/70 bg-card px-3 py-2 text-left transition-colors hover:border-primary/60"
    >
      <span className="block text-[12.5px] font-semibold">{title}</span>
      <span className="block text-[11px] text-muted-foreground">{sub}</span>
      {stat && (
        <span className="mt-0.5 block text-[11px]">
          {stat.total === 0 ? (
            <span className="text-muted-foreground">None in the checklist</span>
          ) : (
            <>
              <span className="num font-medium">
                {stat.done}/{stat.total}
              </span>{" "}
              in force
              {stat.act > 0 && <span className="text-destructive"> · {stat.act} to act</span>}
            </>
          )}
        </span>
      )}
      {note && <span className="mt-0.5 block text-[11px] text-muted-foreground">{note}</span>}
    </button>
  );
}
