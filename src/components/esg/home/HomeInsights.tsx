import { useMemo, type ReactNode } from "react";
import { monthLabel, type FilterPeriod } from "@/lib/esg-filter";
import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from "recharts";
import { CalendarClock, HeartPulse, Leaf, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { AXIS_TICK, GRID, fmtIn, fmtTick } from "@/lib/esg-home";
import { useDataBook, useEvents, useInspections, useProfiles } from "@/lib/esg-site-monitoring";
import type { ComplianceView, Site } from "@/lib/esg-sites";
import {
  DEFAULT_FILTERS,
  envSummary,
  seriesVar,
  socialSummary,
  type Filters,
} from "../monitoring/overview/overview-data";
import { usePortalHistory } from "../monitoring/overview/OverviewPanel";
import { PanelCard } from "../primitives";
import { CardHead, ChartCard, Tip } from "./chart-kit";

/** The period's months, "YYYY-MM", with a chart label ("Apr", or "Apr 26"
 *  when a custom range could repeat a month name). */
function periodMonths(p: FilterPeriod) {
  return p.months.map((period) => {
    const [name, year] = monthLabel(period).split(" ");
    return { label: p.custom ? `${name} ${year.slice(2)}` : name, period };
  });
}

function Stat({
  label,
  value,
  unit,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  tone?: "good" | "bad";
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-muted/20 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "num mt-0.5 text-[20px] font-semibold leading-tight",
          tone === "good" && "text-success",
          tone === "bad" && "text-destructive",
        )}
      >
        {value}
        {unit && (
          <span className="ml-1 text-[11.5px] font-normal text-muted-foreground">{unit}</span>
        )}
      </p>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

const frame = [
  <CartesianGrid key="grid" vertical={false} {...GRID} />,
  <XAxis key="x" dataKey="label" tickLine={false} axisLine={false} tick={AXIS_TICK} interval={0} />,
  <YAxis
    key="y"
    tickLine={false}
    axisLine={false}
    width={40}
    tick={AXIS_TICK}
    tickFormatter={fmtTick}
    allowDecimals={false}
  />,
];
const seg = { stroke: "var(--color-card)", strokeWidth: 2 };

/* ------------------------------ shared data ------------------------------- */

/**
 * The Monitoring figures Home shows, loaded once: environment (CO₂ avoided,
 * diesel saved — same maths as Monitoring → Overview) from submitted data book
 * months, and the social summary. In investor view only approved months count
 * for the environment figures.
 */
export function useHomeInsights(
  period: FilterPeriod,
  sites: Site[],
  approvedMonths: Set<string> | null,
) {
  const book = useDataBook(null);
  const profiles = useProfiles();
  const events = useEvents(null);
  const inspections = useInspections(null);
  const portal = usePortalHistory();
  const { custom, fy, from, to } = period;
  const f: Filters = useMemo(
    () => ({
      ...DEFAULT_FILTERS,
      range: custom ? (`range:${from}:${to}` as const) : (`fy:${fy}` as const),
    }),
    [custom, fy, from, to],
  );
  const env = useMemo(() => {
    const months = approvedMonths
      ? book.months.filter((m) => approvedMonths.has(`${m.siteId}|${m.period}`))
      : book.months;
    return envSummary(months, sites, profiles.bySite, f);
  }, [book.months, sites, profiles.bySite, f, approvedMonths]);
  const social = useMemo(
    () =>
      socialSummary(
        book.months,
        portal,
        events.events,
        inspections.inspections,
        sites,
        profiles.bySite,
        f,
      ),
    [book.months, portal, events.events, inspections.inspections, sites, profiles.bySite, f],
  );
  return {
    env,
    social,
    loading: book.loading || events.loading || inspections.loading,
  };
}
export type HomeInsights = ReturnType<typeof useHomeInsights>;

/* ----------------------------- climate impact ----------------------------- */

/**
 * CO₂ avoided by running electric instead of diesel for the same km — the
 * same calculation as Monitoring → Overview (factors in Monitoring → Factors),
 * from submitted data book months. In investor view only approved months count.
 */
export function ClimateImpactCard({
  period,
  insights,
  approvedOnly,
}: {
  period: FilterPeriod;
  insights: HomeInsights;
  approvedOnly: boolean;
}) {
  const { env, loading } = insights;

  const rows = useMemo(() => {
    const byPeriod = new Map(env.trend.map((t) => [t.period as string, t]));
    return periodMonths(period).map(({ label, period: ym }) => {
      const t = byPeriod.get(ym);
      return { label, co2: t ? Number(t.co2) : null, diesel: t ? Number(t.diesel) : null };
    });
  }, [env.trend, period]);
  const has = env.periods.length > 0;

  return (
    <PanelCard className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-success/12 text-success">
            <Leaf className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <p className="text-[13px] font-semibold">Climate impact · {period.label}</p>
            <p className="text-[11.5px] text-muted-foreground">
              Electric fleet vs diesel for the same km
              {approvedOnly ? " · approved months only" : " · submitted data book months"}
            </p>
          </div>
        </div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      {!has ? (
        <p className="mt-4 text-center text-[12.5px] text-muted-foreground">
          {loading
            ? "Loading…"
            : approvedOnly
              ? `No approved months for ${period.label} yet — CO₂ avoided appears once months are approved in Review.`
              : `No data book months for ${period.label} yet — CO₂ avoided appears once sites submit their month.`}
        </p>
      ) : (
        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
            <Stat
              label="CO₂ avoided"
              value={fmtIn(env.co2Avoided, 1)}
              unit="t CO₂e"
              tone="good"
              hint={`${env.sitesReporting} of ${env.sitesTotal} sites reporting`}
            />
            <Stat label="Diesel saved" value={fmtIn(env.diesel)} unit="L" />
            <Stat
              label="Trees equivalent"
              value={fmtIn(env.trees)}
              hint="Trees absorbing the same CO₂ in a year"
            />
          </div>
          <ChartCard title="CO₂ avoided per month" note="t CO₂e" height={200}>
            <BarChart data={rows} maxBarSize={28}>
              {frame}
              <Tooltip
                cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
                content={<Tip format={(v) => `${fmtIn(v, 2)} t CO₂e`} />}
              />
              <Bar
                dataKey="co2"
                name="CO₂ avoided"
                fill="var(--color-success)"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ChartCard>
        </div>
      )}
    </PanelCard>
  );
}

/* ----------------------------- people & safety ---------------------------- */

/**
 * The "S" of ESG for the FY — same figures as Monitoring → Overview → Social:
 * training hours and workforce (Data portal), incidents and grievances (site
 * registers), inspection pass rate.
 */
export function PeopleSafetyCard({
  period,
  insights,
  onOpen,
}: {
  period: FilterPeriod;
  insights: HomeInsights;
  onOpen?: () => void;
}) {
  const s = insights.social;
  const rows = useMemo(() => {
    const byPeriod = new Map(s.trend.map((t) => [t.period as string, t]));
    return periodMonths(period).map(({ label, period: ym }) => {
      const t = byPeriod.get(ym);
      return {
        label,
        nearMiss: t ? Number(t.nearMiss) : 0,
        firstAid: t ? Number(t.firstAid) : 0,
        accidents: t ? Number(t.accidents) : 0,
      };
    });
  }, [s.trend, period]);
  const inc = s.incidents;
  const incidents = inc.nearMiss + inc.firstAid + inc.accidents;
  const loading = insights.loading;

  return (
    <PanelCard>
      <CardHead icon={HeartPulse} title={`People & safety · ${period.label}`} onOpen={onOpen} />
      <div className="space-y-3 p-4 pt-1">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label="Training" value={fmtIn(s.trainingHours)} unit="person-h" />
          <Stat
            label="Incidents"
            value={incidents}
            tone={inc.lti || inc.fatalities ? "bad" : undefined}
            hint={`${inc.lti} LTI · ${inc.fatalities} fatal · ${inc.nearMiss} near miss`}
          />
          <Stat
            label="Grievances"
            value={s.grievances.received}
            hint={`${s.grievances.open} open · ${s.grievances.closed} closed`}
            tone={s.grievances.open ? "bad" : undefined}
          />
          <Stat
            label="Inspection pass rate"
            value={s.inspections.passRate == null ? "—" : `${s.inspections.passRate}%`}
            hint={`${s.inspections.count} inspection(s)`}
          />
          <Stat
            label="Workforce"
            value={s.workforce ? fmtIn(s.workforce) : "—"}
            hint={s.workforce ? `${fmtIn(s.women)} women` : "From the Data portal"}
          />
          <Stat label="PPE issued" value={fmtIn(s.ppeIssued)} />
        </div>
        {incidents > 0 ? (
          <ChartCard
            title="Incidents per month"
            note="near misses, first aid and accidents"
            height={170}
            legend={[
              { label: "Near miss", color: seriesVar(4) },
              { label: "First aid", color: seriesVar(5) },
              { label: "Accident", color: "var(--color-destructive)" },
            ]}
          >
            <BarChart data={rows} maxBarSize={24}>
              {frame}
              <Tooltip
                cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
                content={<Tip total hideZero format={(v) => `${v}`} />}
              />
              <Bar dataKey="nearMiss" name="Near miss" stackId="i" fill={seriesVar(4)} {...seg} />
              <Bar dataKey="firstAid" name="First aid" stackId="i" fill={seriesVar(5)} {...seg} />
              <Bar
                dataKey="accidents"
                name="Accident"
                stackId="i"
                fill="var(--color-destructive)"
                radius={[4, 4, 0, 0]}
                {...seg}
              />
            </BarChart>
          </ChartCard>
        ) : (
          <p className="text-[12px] text-muted-foreground">
            {loading ? "Loading…" : "No incidents recorded this year."}
          </p>
        )}
      </div>
    </PanelCard>
  );
}

/* -------------------------- expiring in 90 days --------------------------- */

const fmtDay = (d: Date) =>
  d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Documents in force that expire within 90 days: by month, and the soonest. */
export function ExpiringCard({
  views,
  where,
  onOpen,
}: {
  views: ComplianceView[];
  where: (v: ComplianceView) => string;
  onOpen?: () => void;
}) {
  const { months, soonest, total } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = views
      .filter(
        (v) =>
          (v.status === "valid" || v.status === "expiring") &&
          v.daysLeft != null &&
          v.daysLeft >= 0 &&
          v.daysLeft <= 90,
      )
      .map((v) => {
        const d = new Date(today);
        d.setDate(d.getDate() + (v.daysLeft ?? 0));
        return { v, d };
      })
      .sort((a, b) => a.d.getTime() - b.d.getTime());
    const months: { label: string; key: string; count: number }[] = [];
    for (let i = 0; i < 4; i++) {
      const m = new Date(today.getFullYear(), today.getMonth() + i, 1);
      months.push({
        key: `${m.getFullYear()}-${m.getMonth()}`,
        label: m.toLocaleDateString("en-IN", { month: "short" }),
        count: 0,
      });
    }
    for (const { d } of due) {
      const k = `${d.getFullYear()}-${d.getMonth()}`;
      const m = months.find((x) => x.key === k);
      if (m) m.count++;
    }
    return { months, soonest: due.slice(0, 6), total: due.length };
  }, [views]);

  return (
    <PanelCard>
      <CardHead icon={CalendarClock} title="Expiring in the next 90 days" onOpen={onOpen} />
      <div className="space-y-3 p-4 pt-1">
        {total === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">
            Nothing in force expires in the next 90 days.
          </p>
        ) : (
          <>
            <ChartCard
              title={`${total} document${total === 1 ? "" : "s"} to renew`}
              note="by month of expiry"
              height={150}
            >
              <BarChart data={months} maxBarSize={36}>
                {frame}
                <Tooltip
                  cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
                  content={<Tip format={(v) => `${v} expiring`} />}
                />
                <Bar
                  dataKey="count"
                  name="Expiring"
                  fill="var(--color-warning)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ChartCard>
            <ul className="divide-y rounded-xl border border-border/60">
              {soonest.map(({ v, d }) => (
                <li key={v.sc.id} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{v.item.name}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {where(v)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-[11.5px]">
                    <span className="block">{fmtDay(d)}</span>
                    <span
                      className={cn(
                        "block",
                        (v.daysLeft ?? 0) <= 30 ? "text-destructive" : "text-warning",
                      )}
                    >
                      {v.daysLeft === 0 ? "today" : `in ${v.daysLeft} days`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </PanelCard>
  );
}
