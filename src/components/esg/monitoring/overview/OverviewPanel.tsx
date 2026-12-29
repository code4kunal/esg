import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell as BarCell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, Info, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ESG_DATA_SOURCE, esgApi } from "@/lib/esg-api";
import type { Site } from "@/lib/esg-sites";
import {
  VEHICLE_TYPE_LABEL,
  fmtNum,
  fyLabel,
  fyOf,
  periodLabel,
  useDataBook,
  useEvents,
  useInspections,
  useProfiles,
} from "@/lib/esg-site-monitoring";
import { Segmented } from "../../Segmented";
import { addMonth, monthLabel, rangeError, type FilterPeriod } from "@/lib/esg-filter";
import { PanelCard, useEsg } from "../../primitives";
import { ProjectDrawer } from "./ProjectDrawer";
import {
  DEFAULT_FILTERS,
  VIZ_CSS,
  coverage,
  dataFlags,
  envSummary,
  monthSpan,
  seriesVar,
  siteMatches,
  socialCoverage,
  socialFlags,
  socialSummary,
  type Cell,
  type SocialCell,
  type Filters,
  type PortalMonth,
} from "./overview-data";

type Lens = "environment" | "social";

/**
 * Monitoring → Overview: the earlier "Meta Data" and "Meta Data Social"
 * dashboards on real data — KPIs, trends, pollutants avoided, project
 * comparison, a month-by-site coverage grid and automatic data checks.
 * Sites come from the ESG filter bar (project / sites); no site picker here.
 */
const rangeOfPeriod = (p: FilterPeriod): Filters["range"] =>
  p.custom ? `range:${p.from}:${p.to}` : `fy:${p.fy}`;

export function OverviewPanel({ sites }: { sites: Site[] }) {
  const book = useDataBook(null);
  const profiles = useProfiles();
  const events = useEvents(null);
  const inspections = useInspections(null);
  const portal = usePortalHistory();
  const [lens, setLens] = useState<Lens>("environment");
  // The timeframe starts from the ESG filter bar's period (FY or custom range)
  // and follows it when it changes; it can still be changed here.
  const { timeframe } = useEsg();
  const [f, setF] = useState<Filters>(() => ({
    ...DEFAULT_FILTERS,
    range: rangeOfPeriod(timeframe),
  }));
  useEffect(() => {
    setF((cur) => ({ ...cur, range: rangeOfPeriod(timeframe) }));
  }, [timeframe]);
  const [unit, setUnit] = useState<"kWh" | "MWh">("kWh");

  const fys = useMemo(
    () =>
      [...new Set([timeframe.fy, ...book.months.map((m) => fyOf(m.period))])].sort((a, b) => b - a),
    [book.months, timeframe.fy],
  );
  const env = useMemo(
    () => envSummary(book.months, sites, profiles.bySite, f),
    [book.months, sites, profiles.bySite, f],
  );
  const shownSites = sites.filter((s) => siteMatches(s.id, f, profiles.bySite));
  const clients = [
    ...new Set(profiles.profiles.map((p) => p.client).filter((c): c is string => !!c)),
  ].sort();
  const colorOf = useMemo(() => {
    const order = [...sites].sort((a, b) => a.name.localeCompare(b.name));
    return new Map(order.map((s, i) => [s.id, seriesVar(i)]));
  }, [sites]);

  if (book.loading && book.months.length === 0)
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );

  const sel = "h-8 rounded-md border border-input bg-background px-2 text-[12.5px]";
  const kwh = (v: number) => (unit === "kWh" ? v : v / 1000);

  return (
    <div className="viz-root space-y-4">
      <style>{VIZ_CSS}</style>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Lens>
          ariaLabel="Overview lens"
          value={lens}
          onChange={setLens}
          options={[
            { key: "environment", label: "Meta Data · Environment" },
            { key: "social", label: "Meta Data · Social" },
          ]}
        />
        <select
          className={sel}
          value={f.vehicleType}
          onChange={(e) => setF({ ...f, vehicleType: e.target.value as Filters["vehicleType"] })}
          aria-label="Vehicle type"
        >
          <option value="all">All vehicle types</option>
          <option value="e_bus">E-Bus</option>
          <option value="e_truck">E-Truck</option>
        </select>
        <select
          className={sel}
          value={f.segment}
          onChange={(e) => setF({ ...f, segment: e.target.value as Filters["segment"] })}
          aria-label="Business model"
        >
          <option value="all">B2B & B2G</option>
          <option value="B2G">B2G</option>
          <option value="B2B">B2B</option>
        </select>
        {clients.length > 0 && (
          <select
            className={sel}
            value={f.client}
            onChange={(e) => setF({ ...f, client: e.target.value })}
            aria-label="Client / authority"
          >
            <option value="all">All clients</option>
            {clients.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        <select
          className={sel}
          value={f.range.startsWith("range:") ? "custom" : f.range}
          onChange={(e) => {
            if (e.target.value !== "custom") {
              setF({ ...f, range: e.target.value as Filters["range"] });
              return;
            }
            // start from the ESG filter's custom range, else the last 6 ended months
            const now = new Date();
            const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
            const from = timeframe.custom ? timeframe.from : addMonth(thisMonth, -6);
            const to = timeframe.custom ? timeframe.to : addMonth(thisMonth, -1);
            setF({ ...f, range: `range:${from}:${to}` });
          }}
          aria-label="Timeframe"
        >
          <option value="all">All time (since inception)</option>
          <option value="12m">Last 12 months</option>
          {fys.map((y) => (
            <option key={y} value={`fy:${y}`}>
              {fyLabel(y)}
            </option>
          ))}
          <option value="custom">Custom range…</option>
        </select>
        {f.range.startsWith("range:") &&
          (() => {
            const [, from, to] = f.range.split(":");
            const set = (a: string, b: string) => {
              if (!rangeError(a, b)) setF({ ...f, range: `range:${a}:${b}` });
            };
            return (
              <span className="flex items-center gap-1.5 text-[12px]">
                <span className="text-muted-foreground">From</span>
                <input
                  type="month"
                  className={sel}
                  value={from}
                  max={to}
                  onChange={(e) => set(e.target.value, to)}
                  aria-label="From month"
                />
                <span className="text-muted-foreground">To</span>
                <input
                  type="month"
                  className={sel}
                  value={to}
                  min={from}
                  onChange={(e) => set(from, e.target.value)}
                  aria-label="To month"
                />
              </span>
            );
          })()}
        {lens === "environment" && (
          <button
            type="button"
            onClick={() => setUnit(unit === "kWh" ? "MWh" : "kWh")}
            className="ml-auto rounded-md border border-border/70 px-2 py-1 text-[12px]"
          >
            Unit: {unit} (switch)
          </button>
        )}
      </div>

      {lens === "environment" ? (
        <Environment
          env={env}
          f={f}
          unit={unit}
          kwh={kwh}
          colorOf={colorOf}
          book={book.months}
          sites={shownSites}
          profiles={profiles.bySite}
        />
      ) : (
        <Social
          data={socialSummary(
            book.months,
            portal,
            events.events,
            inspections.inspections,
            sites,
            profiles.bySite,
            f,
          )}
          coverageRows={(() => {
            const periods = portal
              .filter((m) => shownSites.some((s) => s.id === m.siteId))
              .map((m) => m.period)
              .sort();
            return periods.length
              ? socialCoverage(
                  portal,
                  shownSites,
                  monthSpan(periods[0], periods[periods.length - 1]),
                )
              : [];
          })()}
          flags={socialFlags(
            events.events,
            inspections.inspections,
            portal,
            shownSites,
            profiles.bySite,
          )}
          colorOf={colorOf}
        />
      )}
    </div>
  );
}

export function usePortalHistory(): PortalMonth[] {
  const [months, setMonths] = useState<PortalMonth[]>([]);
  useEffect(() => {
    if (ESG_DATA_SOURCE !== "api") return;
    const to = new Date().toISOString().slice(0, 7);
    esgApi
      .get<{ months: PortalMonth[] }>(`/data-portal/history?from=2020-01&to=${to}`)
      .then((r) => setMonths(r.months))
      .catch(() => setMonths([]));
  }, []);
  return months;
}

/* ------------------------------- environment ------------------------------ */

function Environment({
  env,
  f,
  unit,
  kwh,
  colorOf,
  book,
  sites,
  profiles,
}: {
  env: ReturnType<typeof envSummary>;
  f: Filters;
  unit: "kWh" | "MWh";
  kwh: (v: number) => number;
  colorOf: Map<string, string>;
  book: Parameters<typeof envSummary>[0];
  sites: Site[];
  profiles: Parameters<typeof envSummary>[2];
}) {
  const [byProject, setByProject] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const span = env.periods.length
    ? monthSpan(env.periods[0], env.periods[env.periods.length - 1])
    : [];
  const flags = dataFlags(book, sites, profiles);
  const effic = env.bySite.filter((r) => r.kwhPerKm != null);
  const kmWithKwh = effic.reduce((n, r) => n + r.km, 0);
  const eff = kmWithKwh ? effic.reduce((n, r) => n + r.kwh, 0) / kmWithKwh : null;
  const chartSites = sites.filter((s) =>
    env.bySite.find((r) => r.site.id === s.id && r.months > 0),
  );

  if (!env.periods.length)
    return (
      <PanelCard className="p-6 text-center text-[12.5px] text-muted-foreground">
        No submitted data-book months for this selection yet — enter them in the Data portal or
        import the TMPL-ESG workbook (Monitoring → Import history).
      </PanelCard>
    );

  return (
    <div className="space-y-4">
      <p className="text-[12px] text-muted-foreground">
        {periodLabel(env.periods[0])} – {periodLabel(env.periods[env.periods.length - 1])} ·{" "}
        {env.sitesReporting} of {env.sitesTotal} sites reporting · submitted & imported months
      </p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi
          label="Distance travelled"
          value={fmtNum(env.km)}
          unit="km"
          sub={`${env.sitesReporting} of ${env.sitesTotal} sites reporting`}
        />
        <Kpi
          label="Active vehicles"
          value={fmtNum(env.vehicles)}
          unit="vehicles"
          sub="latest month per site"
        />
        <Kpi
          label="Electricity consumed"
          value={fmtNum(kwh(env.kwh), unit === "MWh" ? 1 : 0)}
          unit={unit}
          sub={`${env.sitesWithEnergy} of ${env.sitesReporting} sites with energy data`}
        />
        <Kpi
          label="Est. diesel saved"
          value={fmtNum(env.diesel)}
          unit="L"
          sub="distance ÷ km-per-litre factor"
          est
        />
        <Kpi
          label="Est. CO₂ avoided"
          value={fmtNum(env.co2Avoided, 1)}
          unit="t CO₂e"
          sub={`Scope 2 emitted ${fmtNum(env.co2Emitted, 1)} t · net emitted ${fmtNum(env.netCo2Emitted, 1)} t`}
          est
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <PanelCard className="p-4">
          <p className="text-[13px] font-semibold">Energy efficiency</p>
          <p className="text-[11.5px] text-muted-foreground">kWh ÷ km, months with both figures</p>
          <p className="mt-2 text-[28px] font-semibold num">
            {eff != null ? eff.toFixed(2) : "—"}{" "}
            <span className="text-[13px] font-normal text-muted-foreground">kWh/km</span>
          </p>
          <ul className="mt-2 space-y-1 text-[12px]">
            {effic
              .sort((a, b) => (a.kwhPerKm ?? 0) - (b.kwhPerKm ?? 0))
              .map((r) => (
                <li key={r.site.id} className="flex justify-between gap-2">
                  <span className="truncate">{r.site.name}</span>
                  <span className="num font-medium">{r.kwhPerKm!.toFixed(2)}</span>
                </li>
              ))}
          </ul>
        </PanelCard>
        <PanelCard className="p-4">
          <p className="text-[13px] font-semibold">Tailpipe pollutants prevented</p>
          <p className="text-[11.5px] text-muted-foreground">
            Estimated from distance with the Factors tab (diesel = km ÷ 3, CO₂ 2.64 kg/L, NOx, SO₂,
            PM)
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Mini label="NOx reduced" value={`${fmtNum(env.nox)} kg`} />
            <Mini label="SO₂ reduced" value={`${fmtNum(env.so2)} kg`} />
            <Mini label="PM2.5 reduced" value={`${fmtNum(env.pm25, 1)} kg`} />
            <Mini label="PM10 reduced" value={`${fmtNum(env.pm10, 1)} kg`} />
            <Mini label="Trees equivalent" value={fmtNum(env.trees)} />
          </div>
        </PanelCard>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <TrendCard
          title="Distance travelled"
          note="km per month"
          data={env.trend}
          format={(v) => `${fmtNum(v)} km`}
          stacked
          series={
            byProject && chartSites.length > 1
              ? chartSites.slice(0, 8).map((s) => ({
                  key: `km:${s.id}`,
                  name: s.name,
                  color: colorOf.get(s.id) ?? seriesVar(0),
                }))
              : [{ key: "km", name: "Distance", color: seriesVar(0) }]
          }
          action={
            f.site === "all" && chartSites.length > 1 ? (
              <button
                type="button"
                onClick={() => setByProject((v) => !v)}
                className="text-[12px] text-primary"
              >
                {byProject ? "Show total" : "By site"}
              </button>
            ) : null
          }
        />
        <TrendCard
          title="Fleet deployment"
          note="active vehicles per month (sum of sites)"
          data={env.trend}
          format={(v) => `${fmtNum(v)} vehicles`}
          defaultKind="line"
          series={[{ key: "vehicles", name: "Vehicles", color: seriesVar(0) }]}
        />
        <TrendCard
          title={`Electricity consumption (${unit})`}
          note="months with no energy data show as gaps"
          data={env.trend.map((r) => ({ ...r, e: r.kwh ? kwh(r.kwh as number) : null }))}
          format={(v) => `${fmtNum(v, unit === "MWh" ? 1 : 0)} ${unit}`}
          series={[{ key: "e", name: "Electricity", color: seriesVar(0) }]}
        />
        <TrendCard
          title="CO₂ avoided"
          note="t CO₂e per month (estimated)"
          data={env.trend}
          format={(v) => `${fmtNum(v, 1)} t`}
          series={[{ key: "co2", name: "CO₂ avoided", color: seriesVar(2) }]}
        />
      </div>

      <PanelCard>
        <p className="px-4 pt-3 text-[13px] font-semibold">Project performance comparison</p>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-[12.5px]">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2">Site / project</th>
                <th className="px-2 py-2">Type</th>
                <th className="px-2 py-2 text-right">Vehicles</th>
                <th className="px-2 py-2 text-right">Distance km</th>
                <th className="px-2 py-2 text-right">Energy {unit}</th>
                <th className="px-2 py-2 text-right">kWh/km</th>
                <th className="px-2 py-2 text-right">Est. CO₂ t</th>
                <th className="px-4 py-2">Reporting period</th>
              </tr>
            </thead>
            <tbody>
              {env.bySite
                .sort((a, b) => b.km - a.km)
                .map((r) => (
                  <tr
                    key={r.site.id}
                    className="cursor-pointer border-t border-border/50 hover:bg-muted/30"
                    onClick={() => setDetail(r.site.id)}
                    title="Open project details"
                  >
                    <td className="px-4 py-1.5">
                      <span
                        className="mr-1.5 inline-block h-2 w-2 rounded-full"
                        style={{ background: colorOf.get(r.site.id) }}
                      />
                      <b>{r.site.name}</b>
                      <span className="block pl-3.5 text-[11px] text-muted-foreground">
                        {r.site.companyName}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-[12px]">
                      {r.profile?.vehicleType ? VEHICLE_TYPE_LABEL[r.profile.vehicleType] : "—"}
                      {r.profile?.segment ? ` · ${r.profile.segment}` : ""}
                    </td>
                    <td className="num px-2 py-1.5 text-right">{fmtNum(r.latestVehicles)}</td>
                    <td className="num px-2 py-1.5 text-right">{r.months ? fmtNum(r.km) : "—"}</td>
                    <td className="num px-2 py-1.5 text-right">
                      {r.kwh ? (
                        fmtNum(kwh(r.kwh), unit === "MWh" ? 1 : 0)
                      ) : (
                        <span className="text-muted-foreground">No energy data</span>
                      )}
                    </td>
                    <td className="num px-2 py-1.5 text-right">
                      {r.kwhPerKm != null ? r.kwhPerKm.toFixed(2) : "—"}
                    </td>
                    <td className="num px-2 py-1.5 text-right">
                      {r.months ? fmtNum(r.co2, 1) : "—"}
                    </td>
                    <td className="px-4 py-1.5 text-[12px] text-muted-foreground">
                      {r.first
                        ? `${monthLabel(r.first)} to ${monthLabel(r.last ?? r.first)} · ${r.months} mo`
                        : "No monthly data"}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </PanelCard>

      <CoverageGrid book={book} sites={sites} span={span} />
      <ProjectDrawer
        row={env.bySite.find((r) => r.site.id === detail) ?? null}
        months={book.filter((m) => m.siteId === detail && m.status === "submitted")}
        onClose={() => setDetail(null)}
      />

      <PanelCard className="p-4">
        <p className="text-[13px] font-semibold">Data audit & quality flags</p>
        <p className="text-[11.5px] text-muted-foreground">
          Found automatically from the figures — fix in the Data portal (return the month) or
          re-import.
        </p>
        {flags.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-success">No issues found.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {flags.map((x, i) => (
              <li key={i} className="flex gap-2 text-[12.5px]">
                {x.level === "verify" ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                ) : (
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <b>{x.site.name}</b>
                  {x.period
                    ? ` · ${/^\d{4}-\d{2}$/.test(x.period) ? monthLabel(x.period) : x.period}`
                    : ""}{" "}
                  <span className="text-[10.5px] font-semibold uppercase text-muted-foreground">
                    {x.level === "verify" ? "needs verification" : "data note"}
                  </span>
                  <span className="block text-muted-foreground">{x.text}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}

const SOCIAL_CELL: Record<SocialCell, { label: string; cls: string }> = {
  approved: { label: "Approved", cls: "bg-success/70" },
  submitted: { label: "Submitted / reviewed", cls: "bg-primary/50" },
  draft: { label: "Draft", cls: "bg-primary/25" },
  returned: { label: "Returned", cls: "bg-warning/60" },
  missing: { label: "Missing", cls: "bg-destructive/50" },
  before: { label: "Before first month", cls: "bg-muted" },
};

const CELL: Record<Cell, { label: string; cls: string }> = {
  actual: { label: "Reported", cls: "bg-success/70" },
  imported: { label: "Imported (workbook)", cls: "bg-success/40" },
  estimated: { label: "Pre-metering estimated", cls: "bg-warning/60" },
  draft: { label: "Draft (not submitted)", cls: "bg-primary/40" },
  missing: { label: "Missing", cls: "bg-destructive/50" },
  before: { label: "Before first month", cls: "bg-muted" },
};

function CoverageGrid({
  book,
  sites,
  span,
}: {
  book: Parameters<typeof coverage>[0];
  sites: Site[];
  span: string[];
}) {
  const rows = coverage(book, sites, span);
  if (!span.length) return null;
  return (
    <PanelCard className="p-4">
      <p className="text-[13px] font-semibold">Data coverage & completeness</p>
      <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
        {(Object.keys(CELL) as Cell[]).map((k) => (
          <span key={k} className="flex items-center gap-1">
            <span className={cn("h-2.5 w-2.5 rounded-sm", CELL[k].cls)} /> {CELL[k].label}
          </span>
        ))}
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="text-[11px]">
          <thead>
            <tr>
              <th className="sticky left-0 bg-card pr-3 text-left font-medium text-muted-foreground">
                Site
              </th>
              {span.map((p) => (
                <th key={p} className="px-[1px] font-normal text-muted-foreground">
                  <span className="block w-4 rotate-[-60deg] whitespace-nowrap text-[9.5px]">
                    {monthLabel(p)}
                  </span>
                </th>
              ))}
              <th className="pl-3 text-left font-medium text-muted-foreground">Latest</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.site.id}>
                <td className="sticky left-0 whitespace-nowrap bg-card pr-3 font-medium">
                  {r.site.name}
                </td>
                {span.map((p) => (
                  <td key={p} className="px-[1px] py-[1px]">
                    <span
                      title={`${r.site.name} · ${p}: ${CELL[r.cells[p]].label}`}
                      className={cn("block h-4 w-4 rounded-sm", CELL[r.cells[p]].cls)}
                    />
                  </td>
                ))}
                <td className="whitespace-nowrap pl-3 text-muted-foreground">
                  {r.latest ?? "No data"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelCard>
  );
}

/* ---------------------------------- social -------------------------------- */

function Social({
  data,
  coverageRows,
  flags,
  colorOf,
}: {
  data: ReturnType<typeof socialSummary>;
  coverageRows: ReturnType<typeof socialCoverage>;
  flags: ReturnType<typeof socialFlags>;
  colorOf: Map<string, string>;
}) {
  const span = coverageRows.length ? Object.keys(coverageRows[0].cells) : [];
  const paxBySite = data.bySite
    .filter((r) => r.passengers > 0)
    .map((r) => ({ name: r.site.name, id: r.site.id, passengers: r.passengers }));
  const passBySite = data.bySite
    .filter((r) => r.passRate != null)
    .map((r) => ({ name: r.site.name, id: r.site.id, rate: r.passRate }));
  const g = data.grievances;
  const pct = g.received ? Math.round((100 * g.closed) / g.received) : null;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi
          label="Passenger journeys"
          value={fmtNum(data.passengers)}
          unit="passengers"
          sub="E-Bus sites, from the data book"
        />
        <Kpi
          label="Workforce"
          value={data.workforceSites ? fmtNum(data.workforce) : "—"}
          unit="people"
          sub={
            data.workforceSites
              ? `${fmtNum(data.drivers)} drivers · ${fmtNum(data.technicians)} techs · ${fmtNum(data.women)} women`
              : "enter in the Data portal (Labour)"
          }
        />
        <Kpi
          label="Grievances resolved"
          value={pct != null ? `${pct}%` : "—"}
          sub={`${g.closed} of ${g.received} closed · ${g.open} open${g.avgDays != null ? ` · avg ${g.avgDays} days` : ""}`}
        />
        <Kpi
          label="Lost time injuries"
          value={fmtNum(data.incidents.lti)}
          unit="LTI"
          sub={`${data.incidents.fatalities} fatalities · ${data.incidents.nearMiss} near misses`}
        />
        <Kpi
          label="Inspection pass rate"
          value={data.inspections.passRate != null ? `${data.inspections.passRate}%` : "—"}
          sub={`${data.inspections.count} site EHS inspections · ${fmtNum(data.ppeIssued)} PPE items issued`}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <TrendCard
          title="Passenger mobility"
          note="passenger journeys per month"
          data={data.trend}
          format={(v) => `${fmtNum(v)} passengers`}
          series={[{ key: "passengers", name: "Passengers", color: seriesVar(0) }]}
        />
        <TrendCard
          title="Grievances"
          note="received vs resolved per month"
          data={data.trend}
          format={(v) => `${v}`}
          series={[
            { key: "received", name: "Received", color: seriesVar(1) },
            { key: "closed", name: "Resolved", color: seriesVar(2) },
          ]}
        />
        <TrendCard
          title="Safety incidents & severity"
          note="near misses, first aid and accidents per month"
          data={data.trend}
          format={(v) => `${v}`}
          stacked
          series={[
            { key: "nearMiss", name: "Near misses", color: seriesVar(0) },
            { key: "firstAid", name: "First aid", color: seriesVar(3) },
            { key: "accidents", name: "Accidents", color: seriesVar(1) },
          ]}
        />
        <PanelCard className="p-4">
          <p className="text-[13px] font-semibold">Safety pyramid</p>
          <p className="text-[11.5px] text-muted-foreground">
            Registers (near miss, first aid, accidents) and the Data portal (LTI, fatalities)
          </p>
          <div className="mt-3 space-y-1.5 text-[12.5px]">
            {(
              [
                ["Near misses", data.incidents.nearMiss],
                ["First aid cases", data.incidents.firstAid],
                ["Accidents & incidents", data.incidents.accidents],
                ["Lost time injuries", data.incidents.lti],
                ["Fatalities", data.incidents.fatalities],
              ] as const
            ).map(([l, n]) => (
              <div key={l} className="flex justify-between border-b border-border/40 pb-1">
                <span>{l}</span>
                <span className="num font-semibold">{n}</span>
              </div>
            ))}
            <p className="pt-1 text-[11.5px] text-muted-foreground">
              Training delivered: {fmtNum(data.trainingHours)} hours (Data portal)
            </p>
          </div>
        </PanelCard>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <TrendCard
          title="Workforce deployment"
          note="drivers, technicians and others per month (Data portal)"
          data={data.workforceTrend}
          format={(v) => `${fmtNum(v)} people`}
          stacked
          series={[
            { key: "drivers", name: "Drivers & crew", color: seriesVar(0) },
            { key: "technicians", name: "Technicians", color: seriesVar(1) },
            { key: "others", name: "Others", color: seriesVar(2) },
          ]}
        />
        <ChartCard title="Passengers by project" note="total passenger journeys in the period">
          <BarChart maxBarSize={28} data={paxBySite} layout="vertical">
            <CartesianGrid horizontal={false} stroke="var(--color-border)" strokeOpacity={0.5} />
            <XAxis
              type="number"
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={90}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
            />
            <Tooltip content={<Tip format={(v) => `${fmtNum(v)} passengers`} />} />
            <Bar dataKey="passengers" name="Passengers" radius={[0, 4, 4, 0]}>
              {paxBySite.map((r) => (
                <BarCell key={r.id} fill={colorOf.get(r.id)} />
              ))}
            </Bar>
          </BarChart>
        </ChartCard>
        <ChartCard
          title="Grievances by department"
          note="received vs resolved (department from the grievance tracker)"
        >
          <BarChart maxBarSize={28} data={data.grievancesByDept} barGap={2}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeOpacity={0.5} />
            <XAxis
              dataKey="department"
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
              interval={0}
            />
            <YAxis
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              width={32}
              tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
            />
            <Tooltip />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="received" name="Received" fill={seriesVar(1)} radius={[4, 4, 0, 0]} />
            <Bar dataKey="resolved" name="Resolved" fill={seriesVar(2)} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
        <ChartCard
          title="Inspection pass rate by site"
          note="site EHS inspections — PPE, fire, OHS checks passed (%)"
        >
          <BarChart maxBarSize={36} data={passBySite}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeOpacity={0.5} />
            <XAxis
              dataKey="name"
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
            />
            <YAxis
              domain={[0, 100]}
              tickLine={false}
              axisLine={false}
              width={32}
              tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
            />
            <Tooltip />
            <Bar dataKey="rate" name="Pass rate %" radius={[4, 4, 0, 0]}>
              {passBySite.map((r) => (
                <BarCell key={r.id} fill={colorOf.get(r.id)} />
              ))}
            </Bar>
          </BarChart>
        </ChartCard>
      </div>

      <PanelCard>
        <p className="px-4 pt-3 text-[13px] font-semibold">Project social performance comparison</p>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-[12.5px]">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2">Site / project</th>
                <th className="px-2 py-2 text-right">Passengers</th>
                <th className="px-2 py-2 text-right">Workforce</th>
                <th className="px-2 py-2 text-right">Grievances resolved</th>
                <th className="px-2 py-2 text-right">Incidents & first aid</th>
                <th className="px-2 py-2 text-right">Inspections</th>
                <th className="px-4 py-2 text-right">Pass rate</th>
              </tr>
            </thead>
            <tbody>
              {data.bySite.map((r) => (
                <tr key={r.site.id} className="border-t border-border/50">
                  <td className="px-4 py-1.5">
                    <b>{r.site.name}</b>
                    <span className="block text-[11px] text-muted-foreground">
                      {r.site.companyName}
                    </span>
                  </td>
                  <td className="num px-2 py-1.5 text-right">
                    {r.passengers ? fmtNum(r.passengers) : "—"}
                  </td>
                  <td className="num px-2 py-1.5 text-right">
                    {r.workforce != null ? fmtNum(r.workforce) : "—"}
                  </td>
                  <td className="num px-2 py-1.5 text-right">{r.grievances}</td>
                  <td className="num px-2 py-1.5 text-right">{r.incidents}</td>
                  <td className="num px-2 py-1.5 text-right">{r.inspections}</td>
                  <td className="num px-4 py-1.5 text-right">
                    {r.passRate != null ? `${r.passRate}%` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PanelCard>
      <p className="text-[11.5px] text-muted-foreground">
        Everything here is recorded data (no driver ratios or estimated hours): passengers from the
        data book, workforce / LTI / training from approved or submitted Data portal months,
        grievances and incidents from the registers, pass rate from site inspections. Nothing is
        estimated from ratios.
      </p>

      {span.length > 0 && (
        <PanelCard className="p-4">
          <p className="text-[13px] font-semibold">Social data coverage & completeness</p>
          <p className="text-[11.5px] text-muted-foreground">
            Data portal months per site (workforce, LTI, training are entered there)
          </p>
          <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
            {(Object.keys(SOCIAL_CELL) as SocialCell[]).map((k) => (
              <span key={k} className="flex items-center gap-1">
                <span className={cn("h-2.5 w-2.5 rounded-sm", SOCIAL_CELL[k].cls)} />{" "}
                {SOCIAL_CELL[k].label}
              </span>
            ))}
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="text-[11px]">
              <tbody>
                {coverageRows.map((r) => (
                  <tr key={r.site.id}>
                    <td className="sticky left-0 whitespace-nowrap bg-card pr-3 font-medium">
                      {r.site.name}
                    </td>
                    {span.map((p) => (
                      <td key={p} className="px-[1px] py-[1px]">
                        <span
                          title={`${r.site.name} · ${p}: ${SOCIAL_CELL[r.cells[p]].label}`}
                          className={cn("block h-4 w-4 rounded-sm", SOCIAL_CELL[r.cells[p]].cls)}
                        />
                      </td>
                    ))}
                    <td className="whitespace-nowrap pl-3 text-muted-foreground">
                      {r.latest ? `approved to ${r.latest}` : "none approved"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PanelCard>
      )}

      <PanelCard className="p-4">
        <p className="text-[13px] font-semibold">Social data audit & quality flags</p>
        {flags.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-success">No issues found.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {flags.map((x, i) => (
              <li key={i} className="flex gap-2 text-[12.5px]">
                {x.level === "verify" ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                ) : (
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span>
                  <b>{x.site.name}</b> <span className="text-muted-foreground">{x.text}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}

/* --------------------------------- pieces --------------------------------- */

function Kpi({
  label,
  value,
  unit,
  sub,
  est,
}: {
  label: string;
  value: string;
  unit?: string;
  sub: string;
  est?: boolean;
}) {
  return (
    <PanelCard className="p-4">
      <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
        {est && <span className="rounded bg-muted px-1 text-[9.5px]">Est.</span>}
      </p>
      <p className="mt-1 text-[22px] font-semibold num">
        {value}{" "}
        {unit && <span className="text-[12px] font-normal text-muted-foreground">{unit}</span>}
      </p>
      <p className="text-[11.5px] text-muted-foreground">{sub}</p>
    </PanelCard>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="text-[15px] font-semibold num">{value}</p>
    </div>
  );
}

function ChartCard({
  title,
  note,
  action,
  children,
}: {
  title: string;
  note: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <PanelCard className="p-4">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-semibold">{title}</p>
          <p className="text-[11.5px] text-muted-foreground">{note}</p>
        </div>
        {action}
      </div>
      <div className="h-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          {children as React.ReactElement}
        </ResponsiveContainer>
      </div>
    </PanelCard>
  );
}

type TrendSeries = { key: string; name: string; color: string };

/** A month-by-month chart with a Bar / Line choice. `stacked` applies to bars
 * only: as lines, each series is drawn at its own value. */
function TrendCard({
  title,
  note,
  action,
  data,
  series,
  format,
  stacked,
  defaultKind = "bar",
}: {
  title: string;
  note: string;
  action?: ReactNode;
  data: Record<string, number | string | null>[];
  series: TrendSeries[];
  format: (v: number) => string;
  stacked?: boolean;
  defaultKind?: "bar" | "line";
}) {
  const [kind, setKind] = useState(defaultKind);
  const multi = series.length > 1;
  const stack = stacked && multi;
  return (
    <ChartCard
      title={title}
      note={note}
      action={
        <div className="flex shrink-0 items-center gap-3">
          {action}
          <select
            className="h-7 rounded-md border border-border bg-background px-1.5 text-[12px]"
            value={kind}
            onChange={(e) => setKind(e.target.value as "bar" | "line")}
            aria-label={`Chart type for ${title}`}
          >
            <option value="bar">Bar graph</option>
            <option value="line">Line graph</option>
          </select>
        </div>
      }
    >
      {kind === "bar" ? (
        <BarChart maxBarSize={36} data={data} barGap={2}>
          {axes()}
          <Tooltip content={<Tip format={format} />} />
          {multi && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {series.map((x) => (
            <Bar
              key={x.key}
              dataKey={x.key}
              name={x.name}
              fill={x.color}
              stackId={stack ? "s" : undefined}
              stroke={stack ? "var(--color-card)" : undefined}
              strokeWidth={stack ? 1 : undefined}
              radius={stack ? undefined : [4, 4, 0, 0]}
            />
          ))}
        </BarChart>
      ) : (
        <LineChart data={data}>
          {axes(true)}
          <Tooltip content={<Tip format={format} />} />
          {multi && <Legend wrapperStyle={{ fontSize: 11 }} />}
          {series.map((x) => (
            <Line
              key={x.key}
              dataKey={x.key}
              name={x.name}
              stroke={x.color}
              strokeWidth={2}
              // dots, so a single month (or one between gaps) is still visible
              dot={{ r: 3, fill: x.color, strokeWidth: 0 }}
              activeDot={{ r: 5 }}
            />
          ))}
        </LineChart>
      )}
    </ChartCard>
  );
}

/** Grid + axes as direct chart children: Recharts 2 only draws axes it finds
 * among the chart's own children, so a wrapper component would hide them. */
function axes(line = false) {
  return [
    <CartesianGrid key="grid" vertical={false} stroke="var(--color-border)" strokeOpacity={0.5} />,
    <XAxis
      key="x"
      dataKey="period"
      tickFormatter={monthLabel}
      padding={line ? { left: 28, right: 28 } : undefined}
      tickLine={false}
      axisLine={false}
      tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
      minTickGap={16}
    />,
    <YAxis
      key="y"
      tickLine={false}
      axisLine={false}
      width={48}
      tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }}
      tickFormatter={(v: number) =>
        v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(v)
      }
    />,
  ];
}

function Tip({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
  format: (v: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11.5px] shadow-md">
      <p className="font-medium">{label ? periodLabel(label) : ""}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name}</span>
          <span className="num ml-auto font-medium">{format(p.value)}</span>
        </p>
      ))}
    </div>
  );
}
