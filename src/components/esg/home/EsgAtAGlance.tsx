import type { ReactNode } from "react";
import {
  ArrowRight,
  Bus,
  CloudFog,
  Leaf,
  Scale,
  ShieldCheck,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fyLabel, type MonthlyReport } from "@/lib/esg-reports";
import { fmtIn } from "@/lib/esg-home";
import type { RiskCategory } from "@/lib/esg-lifecycle";
import { PanelCard } from "../primitives";
import type { HomeInsights } from "./HomeInsights";

export type Governance = {
  sites: number;
  projects: number;
  compliancePct: number;
  complianceDone: number;
  complianceDue: number;
  risk: Record<RiskCategory, number>;
  inMonitoring: number;
  openActions: number;
  overdueActions: number;
};

/* ------------------------------ impact chain ------------------------------ */

function Node({
  icon: Icon,
  label,
  value,
  unit,
  sub,
  outcome,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit?: string;
  sub?: ReactNode;
  outcome?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-1 items-start gap-3 rounded-2xl border px-4 py-3.5 backdrop-blur-sm",
        outcome
          ? "border-emerald-300/40 bg-emerald-400/15 shadow-[0_0_40px_-12px] shadow-emerald-400/60"
          : "border-white/10 bg-white/[0.06]",
      )}
    >
      <span
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
          outcome
            ? "bg-gradient-to-br from-emerald-300 to-emerald-500 text-emerald-950"
            : "bg-white/10 text-white",
        )}
      >
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block text-[11px] font-medium uppercase tracking-wide text-white/60">
          {label}
        </span>
        <span className="num block text-[22px] font-semibold leading-tight text-white">
          {value}
          {unit && <span className="ml-1 text-[12px] font-normal text-white/60">{unit}</span>}
        </span>
        {sub && <span className="block text-[11.5px] text-white/70">{sub}</span>}
      </span>
    </div>
  );
}

function Arrow() {
  return (
    <span className="flex shrink-0 items-center justify-center text-white/40" aria-hidden>
      <ArrowRight className="hidden h-5 w-5 lg:block" />
      <ArrowRight className="h-5 w-5 rotate-90 lg:hidden" />
    </span>
  );
}

/* --------------------------------- pillars -------------------------------- */

function Pillar({
  letter,
  title,
  tone,
  icon: Icon,
  rows,
  footer,
}: {
  letter: string;
  title: string;
  tone: "e" | "s" | "g";
  icon: LucideIcon;
  rows: { label: string; value: ReactNode; hint?: string }[];
  footer?: ReactNode;
}) {
  const color = {
    e: "from-emerald-400 to-emerald-600 shadow-emerald-500/30",
    s: "from-sky-400 to-sky-600 shadow-sky-500/30",
    g: "from-violet-400 to-violet-600 shadow-violet-500/30",
  }[tone];
  return (
    <div className="flex flex-col rounded-2xl border border-border/60 bg-card p-4">
      <div className="mb-3 flex items-center gap-2.5">
        <span
          className={cn(
            "flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br text-[15px] font-bold text-white shadow-md",
            color,
          )}
        >
          {letter}
        </span>
        <span className="min-w-0">
          <span className="block text-[13.5px] font-semibold">{title}</span>
        </span>
        <Icon className="ml-auto h-4 w-4 text-muted-foreground" aria-hidden />
      </div>
      <dl className="space-y-2.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-[12px] text-muted-foreground">
              {r.label}
              {r.hint && <span className="block text-[10.5px] opacity-80">{r.hint}</span>}
            </dt>
            <dd className="num shrink-0 text-right text-[14px] font-semibold">{r.value}</dd>
          </div>
        ))}
      </dl>
      {footer && <div className="mt-auto pt-3">{footer}</div>}
    </div>
  );
}

const RISK: { k: RiskCategory; cls: string }[] = [
  { k: "A", cls: "bg-destructive/15 text-destructive" },
  { k: "B", cls: "bg-warning/15 text-warning" },
  { k: "C", cls: "bg-sky-500/15 text-sky-600 dark:text-sky-300" },
  { k: "D", cls: "bg-success/15 text-success" },
];

/**
 * The page investors see first: the FY's impact chain (fleet km → electricity
 * → emissions → CO₂ avoided vs diesel) and the E / S / G pillars. In investor
 * view the figures come from approved months only.
 */
export function EsgAtAGlance({
  fy,
  monthly,
  insights,
  gov,
  investorName,
}: {
  fy: number;
  monthly: MonthlyReport | null;
  insights: HomeInsights;
  gov: Governance;
  investorName?: string;
}) {
  const t = monthly?.total ?? {};
  const has = (k: string) => !!monthly?.months.some((m) => m.values[k] != null);
  const km = has("km") ? t.km : null;
  const kwh = has("kwh") ? t.kwh : null;
  const emissions =
    has("scope1_t") || has("scope2_t") ? (t.scope1_t ?? 0) + (t.scope2_t ?? 0) : null;
  const renewable = kwh ? Math.round(((t.renewable_kwh ?? 0) / kwh) * 100) : null;
  const intensity = km && emissions != null ? (emissions * 1_000_000) / km : null;
  const { env, social } = insights;
  const inc = social.incidents;
  const v = (n: number | null | undefined, dp = 0) => (n == null ? "—" : fmtIn(n, dp));
  const categorised = RISK.reduce((n, r) => n + gov.risk[r.k], 0);

  return (
    <PanelCard className="overflow-hidden p-0">
      {/* impact chain on the brand teal */}
      <div className="relative overflow-hidden bg-[#0B2E33] px-5 py-5 text-white">
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={{
            background:
              "radial-gradient(ellipse 60% 90% at 100% 0%, rgba(52,211,153,0.22), transparent 60%), radial-gradient(ellipse 50% 80% at 0% 100%, rgba(45,212,191,0.16), transparent 60%)",
          }}
          aria-hidden
        />
        <div className="relative">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-emerald-300">
                ESG at a glance · {fyLabel(fy)}
              </p>
              <h2 className="mt-1 text-[19px] font-semibold tracking-tight">
                {investorName ? `${investorName} portfolio` : "Transvolt ESG portfolio"}
              </h2>
              <p className="text-[12.5px] text-white/70">
                {gov.sites} site{gov.sites === 1 ? "" : "s"} · {gov.projects} project
                {gov.projects === 1 ? "" : "s"} · electric fleet operations
              </p>
            </div>
            <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] text-white/80">
              {investorName ? "Approved data only" : "Submitted data · drafts not counted"}
            </span>
          </div>

          <div className="mt-4 flex flex-col items-stretch gap-2 lg:flex-row lg:items-center">
            <Node icon={Bus} label="EV fleet" value={v(km)} unit="km" sub="driven electric" />
            <Arrow />
            <Node
              icon={Zap}
              label="Electricity"
              value={v(kwh)}
              unit="kWh"
              sub={renewable == null ? "Renewable share —" : `${renewable}% renewable`}
            />
            <Arrow />
            <Node
              icon={CloudFog}
              label="Emissions"
              value={v(emissions, 1)}
              unit="t CO₂e"
              sub={intensity == null ? "Scope 1 + 2" : `${fmtIn(intensity, 0)} g CO₂e per km`}
            />
            <Arrow />
            <Node
              icon={Leaf}
              label="CO₂ avoided vs diesel"
              value={env.periods.length ? fmtIn(env.co2Avoided, 1) : "—"}
              unit="t CO₂e"
              sub={
                env.periods.length
                  ? `${fmtIn(env.diesel)} L diesel saved · ${fmtIn(env.trees)} trees`
                  : investorName
                    ? "Appears once months are approved"
                    : "Appears once months are submitted"
              }
              outcome
            />
          </div>
        </div>
      </div>

      {/* E / S / G */}
      <div className="grid gap-3 bg-muted/20 p-4 md:grid-cols-3">
        <Pillar
          letter="E"
          title="Environment"
          tone="e"
          icon={Leaf}
          rows={[
            {
              label: "CO₂ avoided",
              value: env.periods.length ? `${fmtIn(env.co2Avoided, 1)} t` : "—",
            },
            {
              label: "Emissions intensity",
              value: intensity == null ? "—" : `${fmtIn(intensity, 0)} g/km`,
            },
            {
              label: "Water withdrawn",
              value: has("water_total_kl") ? `${fmtIn(t.water_total_kl, 1)} kL` : "—",
            },
            {
              label: "Waste",
              value: has("waste_total_mt") ? `${fmtIn(t.waste_total_mt, 2)} MT` : "—",
            },
          ]}
        />
        <Pillar
          letter="S"
          title="Social"
          tone="s"
          icon={Users}
          rows={[
            { label: "Training", value: `${fmtIn(social.trainingHours)} person-h` },
            {
              label: "Lost-time injuries",
              value: (
                <span className={inc.lti || inc.fatalities ? "text-destructive" : "text-success"}>
                  {inc.lti}
                </span>
              ),
              hint: `${inc.fatalities} fatalities · ${inc.nearMiss} near misses`,
            },
            {
              label: "Grievances",
              value: social.grievances.received,
              hint: `${social.grievances.open} open`,
            },
            {
              label: "Workforce",
              value: social.workforce ? fmtIn(social.workforce) : "—",
              hint: social.workforce ? `${fmtIn(social.women)} women` : undefined,
            },
          ]}
        />
        <Pillar
          letter="G"
          title="Governance"
          tone="g"
          icon={Scale}
          rows={[
            {
              label: "Compliance in force",
              value: `${gov.compliancePct}%`,
              hint: `${gov.complianceDone} of ${gov.complianceDue} items due`,
            },
            {
              label: "Sites in monitoring",
              value: `${gov.inMonitoring} of ${gov.sites}`,
              hint: "ESDD / ESIA → ESAP done",
            },
            {
              label: "Plan actions open",
              value: (
                <span className={gov.overdueActions ? "text-destructive" : undefined}>
                  {gov.openActions}
                </span>
              ),
              hint: gov.overdueActions ? `${gov.overdueActions} overdue` : "None overdue",
            },
          ]}
          footer={
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Risk category ({categorised} of{" "}
                {gov.sites} rated)
              </p>
              <div className="flex gap-1.5">
                {RISK.map((r) => (
                  <span
                    key={r.k}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1 rounded-lg py-1 text-[12px] font-semibold",
                      r.cls,
                    )}
                  >
                    {r.k}
                    <span className="num">{gov.risk[r.k]}</span>
                  </span>
                ))}
              </div>
            </div>
          }
        />
      </div>
    </PanelCard>
  );
}
