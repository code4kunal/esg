/**
 * Monitoring → Overview: the earlier "Meta Data" (environment) and "Meta Data
 * Social" dashboards, rebuilt on real data only — the data book (entered in
 * the Data portal or imported from the TMPL-ESG workbook), the registers,
 * inspections and the portal's monthly values. Nothing is estimated from
 * ratios; gaps show as gaps, and data problems are found automatically.
 */
import type { Site } from "@/lib/esg-sites";
import type { DataBookMonth, Inspection, Profile, SiteEvent } from "@/lib/esg-site-monitoring";
import { fyOf } from "@/lib/esg-site-monitoring";

/* ---------------------------- colours (dataviz) ---------------------------- */

/** Validated categorical order (dataviz reference palette), light / dark. */
export const SERIES = [
  ["#2a78d6", "#3987e5"],
  ["#eb6834", "#d95926"],
  ["#1baf7a", "#199e70"],
  ["#eda100", "#c98500"],
  ["#e87ba4", "#d55181"],
  ["#008300", "#0ca30c"],
  ["#6250d6", "#9085e9"],
  ["#e34948", "#e66767"],
] as const;
export const seriesVar = (i: number) => `var(--viz-s${(i % 8) + 1})`;
export const VIZ_CSS = `
.viz-root{${SERIES.map(([l], i) => `--viz-s${i + 1}:${l};`).join("")}}
.dark .viz-root{${SERIES.map(([, d], i) => `--viz-s${i + 1}:${d};`).join("")}}`;

/* --------------------------------- filters -------------------------------- */

/** "all", the last 12 months, an FY, or a custom "range:YYYY-MM:YYYY-MM" (both ends included). */
export type Range = "all" | "12m" | `fy:${number}` | `range:${string}:${string}`;
export type Filters = {
  site: string; // "all" or site id
  vehicleType: "all" | "e_bus" | "e_truck";
  segment: "all" | "B2B" | "B2G";
  /** Client / authority from project details ("all" or the name). */
  client: string;
  range: Range;
};
export const DEFAULT_FILTERS: Filters = {
  site: "all",
  vehicleType: "all",
  segment: "all",
  client: "all",
  range: "all",
};

export function inRange(period: string, range: Range, now = new Date()): boolean {
  if (range === "all") return true;
  if (range === "12m") {
    const d = new Date(now.getFullYear(), now.getMonth() - 12, 1);
    const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return period >= from;
  }
  if (range.startsWith("range:")) {
    const [, from, to] = range.split(":");
    const ym = period.slice(0, 7);
    return ym >= from && ym <= to;
  }
  return fyOf(period) === Number(range.slice(3));
}

export function siteMatches(siteId: string, f: Filters, profiles: Map<string, Profile>): boolean {
  if (f.site !== "all" && f.site !== siteId) return false;
  const p = profiles.get(siteId);
  if (f.vehicleType !== "all" && p?.vehicleType !== f.vehicleType) return false;
  if (f.segment !== "all" && p?.segment !== f.segment) return false;
  if (f.client !== "all" && (p?.client ?? "") !== f.client) return false;
  return true;
}

/** Months that count: submitted / imported (drafts only in the coverage grid). */
export const counts = (m: DataBookMonth) => m.status === "submitted";

export function monthSpan(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/* ------------------------------- environment ------------------------------ */

export type EnvSummary = {
  periods: string[];
  km: number;
  kwh: number;
  vehicles: number;
  diesel: number;
  co2Avoided: number;
  co2Emitted: number;
  /** CO₂ emitted (Scope 2) − CO₂ avoided; negative = more avoided than emitted. */
  netCo2Emitted: number;
  nox: number;
  so2: number;
  pm25: number;
  pm10: number;
  trees: number;
  sitesReporting: number;
  sitesWithEnergy: number;
  sitesTotal: number;
  trend: Record<string, number | string>[];
  bySite: SiteRow[];
};

export type SiteRow = {
  site: Site;
  profile?: Profile;
  latestVehicles: number | null;
  km: number;
  kwh: number;
  kwhPerKm: number | null;
  co2: number;
  passengers: number;
  first?: string;
  last?: string;
  months: number;
};

export function envSummary(
  months: DataBookMonth[],
  sites: Site[],
  profiles: Map<string, Profile>,
  f: Filters,
): EnvSummary {
  const shownSites = sites.filter((s) => siteMatches(s.id, f, profiles));
  const ids = new Set(shownSites.map((s) => s.id));
  const ms = months.filter((m) => ids.has(m.siteId) && counts(m) && inRange(m.period, f.range));
  const periods = [...new Set(ms.map((m) => m.period))].sort();
  const sum = (fn: (m: DataBookMonth) => number | null | undefined) =>
    ms.reduce((n, m) => n + (fn(m) ?? 0), 0);

  const bySite: SiteRow[] = shownSites.map((site) => {
    const own = ms
      .filter((m) => m.siteId === site.id)
      .sort((a, b) => a.period.localeCompare(b.period));
    const km = own.reduce((n, m) => n + (m.runKm ?? 0), 0);
    const kwh = own.reduce((n, m) => n + (m.derived.energyKwhUsed ?? 0), 0);
    const kmWithEnergy = own
      .filter((m) => m.derived.energyKwhUsed != null && m.runKm)
      .reduce((n, m) => n + (m.runKm ?? 0), 0);
    return {
      site,
      profile: profiles.get(site.id),
      latestVehicles: own.length ? (own[own.length - 1].vehicleCount ?? null) : null,
      km,
      kwh,
      kwhPerKm: kmWithEnergy ? kwh / kmWithEnergy : null,
      co2: own.reduce((n, m) => n + (m.derived.co2AvoidedT ?? 0), 0),
      passengers: own.reduce((n, m) => n + (m.passengerCount ?? 0), 0),
      first: own[0]?.period,
      last: own[own.length - 1]?.period,
      months: own.length,
    };
  });

  const trend = periods.map((p) => {
    const row: Record<string, number | string> = { period: p };
    const pm = ms.filter((m) => m.period === p);
    row.km = pm.reduce((n, m) => n + (m.runKm ?? 0), 0);
    row.kwh = pm.reduce((n, m) => n + (m.derived.energyKwhUsed ?? 0), 0);
    row.vehicles = pm.reduce((n, m) => n + (m.vehicleCount ?? 0), 0);
    row.co2 = pm.reduce((n, m) => n + (m.derived.co2AvoidedT ?? 0), 0);
    row.diesel = pm.reduce((n, m) => n + (m.derived.dieselSavedLitres ?? 0), 0);
    row.passengers = pm.reduce((n, m) => n + (m.passengerCount ?? 0), 0);
    for (const m of pm) row[`km:${m.siteId}`] = m.runKm ?? 0;
    return row;
  });

  return {
    periods,
    km: sum((m) => m.runKm),
    kwh: sum((m) => m.derived.energyKwhUsed),
    vehicles: bySite.reduce((n, r) => n + (r.latestVehicles ?? 0), 0),
    diesel: sum((m) => m.derived.dieselSavedLitres),
    co2Avoided: sum((m) => m.derived.co2AvoidedT),
    co2Emitted: sum((m) => m.derived.co2EmittedT),
    // Net CO₂ emitted = Scope 2 emitted − avoided; negative = more avoided
    netCo2Emitted: sum((m) => m.derived.netCo2EmittedT),
    nox: sum((m) => m.derived.noxKg),
    so2: sum((m) => m.derived.so2Kg),
    pm25: sum((m) => m.derived.pm25Kg),
    pm10: sum((m) => m.derived.pm10Kg),
    trees: sum((m) => m.derived.treesEquivalent),
    sitesReporting: bySite.filter((r) => r.months > 0).length,
    sitesWithEnergy: bySite.filter((r) => r.kwh > 0).length,
    sitesTotal: shownSites.length,
    trend,
    bySite,
  };
}

/* ------------------------------ coverage grid ----------------------------- */

export type Cell = "actual" | "imported" | "estimated" | "draft" | "missing" | "before";

export function coverage(
  months: DataBookMonth[],
  sites: Site[],
  span: string[],
): { site: Site; cells: Record<string, Cell>; latest?: string }[] {
  return sites.map((site) => {
    const own = months.filter((m) => m.siteId === site.id);
    const first = own.map((m) => m.period).sort()[0];
    const by = new Map(own.map((m) => [m.period, m]));
    const cells: Record<string, Cell> = {};
    for (const p of span) {
      const m = by.get(p);
      cells[p] = !m
        ? !first || p < first
          ? "before"
          : "missing"
        : m.status !== "submitted"
          ? "draft"
          : m.derived.energyEstimated
            ? "estimated"
            : m.source === "import"
              ? "imported"
              : "actual";
    }
    const latest = own
      .filter(counts)
      .map((m) => m.period)
      .sort()
      .pop();
    return { site, cells, latest };
  });
}

/* --------------------------- automatic data flags ------------------------- */

export type Flag = {
  site: Site;
  level: "verify" | "note";
  period?: string;
  text: string;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? s.length % 2
      ? s[(s.length - 1) / 2]
      : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
    : 0;
};

/** Found from the figures themselves (the old page listed hand-written notes). */
export function dataFlags(
  months: DataBookMonth[],
  sites: Site[],
  profiles: Map<string, Profile>,
): Flag[] {
  const out: Flag[] = [];
  for (const site of sites) {
    const own = months
      .filter((m) => m.siteId === site.id && counts(m))
      .sort((a, b) => a.period.localeCompare(b.period));
    if (!own.length) continue;
    const noEnergy = own.filter((m) => (m.runKm ?? 0) > 0 && m.derived.energyKwhUsed == null);
    if (noEnergy.length)
      out.push({
        site,
        level: noEnergy.length === own.length ? "note" : "verify",
        text:
          noEnergy.length === own.length
            ? "No energy (kWh) reported for any month — CO₂ emitted (Scope 2) cannot be calculated."
            : `kWh missing in ${noEnergy.length} month(s): ${noEnergy.map((m) => m.period).join(", ")}.`,
      });
    const ratios = own
      .filter((m) => m.runKm && m.derived.energyKwhUsed)
      .map((m) => ({ p: m.period, r: (m.derived.energyKwhUsed as number) / (m.runKm as number) }));
    const med = median(ratios.map((x) => x.r));
    for (const x of ratios)
      if (med && (x.r > med * 2 || x.r < med / 2))
        out.push({
          site,
          level: "verify",
          period: x.p,
          text: `kWh/km ${x.r.toFixed(2)} vs usual ${med.toFixed(2)} — check the meter reading or a shifted month.`,
        });
    for (let i = 1; i < own.length - 1; i++) {
      const [a, b, c] = [own[i - 1].runKm, own[i].runKm, own[i + 1].runKm];
      if (a && b && c && b > 2.5 * Math.max(a, c))
        out.push({
          site,
          level: "verify",
          period: own[i].period,
          text: `Distance ${Math.round(b).toLocaleString("en-IN")} km is over 2.5× the months around it.`,
        });
    }
    const span = monthSpan(own[0].period, own[own.length - 1].period);
    const have = new Set(own.map((m) => m.period));
    const gaps = span.filter((p) => !have.has(p));
    if (gaps.length)
      out.push({ site, level: "verify", text: `Months missing in between: ${gaps.join(", ")}.` });
    const p = profiles.get(site.id);
    if (p?.vehicleType === "e_bus" && own.every((m) => m.passengerCount == null))
      out.push({ site, level: "note", text: "E-Bus site with no passenger counts reported." });
    if (!p?.vehicleType || !p?.segment)
      out.push({
        site,
        level: "note",
        text: "Project details (vehicle type / B2B-B2G) not set — left out of the splits.",
      });
  }
  return out;
}

/* ---------------------------------- social -------------------------------- */

export type PortalMonth = {
  siteId: string;
  period: string;
  status: string;
  values: Record<string, number>;
};

export type SocialSummary = {
  passengers: number;
  workforce: number;
  drivers: number;
  technicians: number;
  women: number;
  workforceSites: number;
  trainingHours: number;
  grievances: { received: number; closed: number; open: number; avgDays: number | null };
  incidents: {
    nearMiss: number;
    firstAid: number;
    accidents: number;
    lti: number;
    fatalities: number;
  };
  ppeIssued: number;
  inspections: { count: number; passRate: number | null };
  trend: Record<string, number | string>[];
  /** Workforce per month (drivers, technicians, others). */
  workforceTrend: Record<string, number | string>[];
  grievancesByDept: { department: string; received: number; resolved: number }[];
  bySite: {
    site: Site;
    passengers: number;
    workforce: number | null;
    grievances: string;
    incidents: number;
    passRate: number | null;
    inspections: number;
  }[];
};

const inMonthRange = (date: string, f: Filters) => inRange(date.slice(0, 7), f.range);

export function socialSummary(
  months: DataBookMonth[],
  portal: PortalMonth[],
  events: SiteEvent[],
  inspections: Inspection[],
  sites: Site[],
  profiles: Map<string, Profile>,
  f: Filters,
): SocialSummary {
  const shown = sites.filter((s) => siteMatches(s.id, f, profiles));
  const ids = new Set(shown.map((s) => s.id));
  const book = months.filter((m) => ids.has(m.siteId) && counts(m) && inRange(m.period, f.range));
  const pm = portal.filter(
    (m) =>
      ids.has(m.siteId) &&
      m.status !== "draft" &&
      m.status !== "returned" &&
      inRange(m.period, f.range),
  );
  const ev = events.filter((e) => ids.has(e.siteId) && inMonthRange(e.eventDate, f));
  const ins = inspections.filter((i) => ids.has(i.siteId) && inMonthRange(i.inspectedOn, f));

  // Workforce is a stock: each site's latest month.
  const latest = new Map<string, PortalMonth>();
  for (const m of pm.sort((a, b) => a.period.localeCompare(b.period))) {
    if (m.values["IND-2026-016"] != null) latest.set(m.siteId, m);
  }
  const wf = (code: string) => [...latest.values()].reduce((n, m) => n + (m.values[code] ?? 0), 0);
  const sumCode = (code: string) => pm.reduce((n, m) => n + (m.values[code] ?? 0), 0);

  const grv = ev.filter((e) => e.register === "grievance");
  const closed = events.filter(
    (e) =>
      ids.has(e.siteId) &&
      e.register === "grievance" &&
      e.status === "closed" &&
      e.closedOn &&
      inMonthRange(e.closedOn, f),
  );
  const days = closed
    .map((e) => (new Date(e.closedOn!).getTime() - new Date(e.eventDate).getTime()) / 864e5)
    .filter((d) => d >= 0);
  const incident = ev.filter((e) => e.register === "incident");
  const isNear = (e: SiteEvent) => e.category.toLowerCase().includes("near");
  const checks = ins.flatMap((i) => i.checklist.filter((c) => c.result !== "na"));
  const passRate = (cs: typeof checks) =>
    cs.length
      ? Math.round((1000 * cs.filter((c) => c.result === "yes").length) / cs.length) / 10
      : null;

  const periods = [
    ...new Set([...book.map((m) => m.period), ...ev.map((e) => e.eventDate.slice(0, 7))]),
  ].sort();
  const trend = periods.map((p) => ({
    period: p,
    passengers: book.filter((m) => m.period === p).reduce((n, m) => n + (m.passengerCount ?? 0), 0),
    received: grv.filter((e) => e.eventDate.startsWith(p)).length,
    closed: closed.filter((e) => e.closedOn!.startsWith(p)).length,
    nearMiss: incident.filter((e) => e.eventDate.startsWith(p) && isNear(e)).length,
    firstAid: ev.filter((e) => e.register === "first_aid" && e.eventDate.startsWith(p)).length,
    accidents: incident.filter((e) => e.eventDate.startsWith(p) && !isNear(e)).length,
  }));

  return {
    workforceTrend: [...new Set(pm.map((m) => m.period))].sort().map((p) => {
      const ms = pm.filter((m) => m.period === p);
      const v = (m: PortalMonth, c: string) => m.values[c] ?? 0;
      return {
        period: p,
        drivers: ms.reduce((n, m) => n + v(m, "IND-2026-017"), 0),
        technicians: ms.reduce((n, m) => n + v(m, "IND-2026-018"), 0),
        others: ms.reduce(
          (n, m) =>
            n + Math.max(0, v(m, "IND-2026-016") - v(m, "IND-2026-017") - v(m, "IND-2026-018")),
          0,
        ),
      };
    }),
    grievancesByDept: (() => {
      const map = new Map<string, { received: number; resolved: number }>();
      for (const e of grv) {
        const d = e.details?.department || "Not recorded";
        const x = map.get(d) ?? { received: 0, resolved: 0 };
        x.received++;
        if (e.status === "closed") x.resolved++;
        map.set(d, x);
      }
      return [...map.entries()]
        .map(([department, x]) => ({ department, ...x }))
        .sort((a, b) => b.received - a.received);
    })(),
    passengers: book.reduce((n, m) => n + (m.passengerCount ?? 0), 0),
    workforce: wf("IND-2026-016"),
    drivers: wf("IND-2026-017"),
    technicians: wf("IND-2026-018"),
    women: wf("IND-2026-019"),
    workforceSites: latest.size,
    trainingHours: sumCode("IND-2026-005"),
    grievances: {
      received: grv.length,
      closed: closed.length,
      open: events.filter(
        (e) => ids.has(e.siteId) && e.register === "grievance" && e.status === "open",
      ).length,
      avgDays: days.length
        ? Math.round((10 * days.reduce((a, b) => a + b, 0)) / days.length) / 10
        : null,
    },
    incidents: {
      nearMiss: incident.filter(isNear).length,
      firstAid: ev.filter((e) => e.register === "first_aid").length,
      accidents: incident.filter((e) => !isNear(e)).length,
      lti: sumCode("IND-2026-025"),
      fatalities: sumCode("IND-2026-026"),
    },
    ppeIssued: ev.filter((e) => e.register === "ppe").reduce((n, e) => n + (e.quantity ?? 0), 0),
    inspections: { count: ins.length, passRate: passRate(checks) },
    trend,
    bySite: shown.map((site) => {
      const own = (r: string) => ev.filter((e) => e.siteId === site.id && e.register === r);
      const g = own("grievance");
      const gClosed = closed.filter((e) => e.siteId === site.id).length;
      const si = ins.filter((i) => i.siteId === site.id);
      return {
        site,
        passengers: book
          .filter((m) => m.siteId === site.id)
          .reduce((n, m) => n + (m.passengerCount ?? 0), 0),
        workforce: latest.get(site.id)?.values["IND-2026-016"] ?? null,
        grievances: g.length ? `${gClosed}/${g.length}` : "—",
        incidents: own("incident").length + own("first_aid").length,
        passRate: passRate(si.flatMap((i) => i.checklist.filter((c) => c.result !== "na"))),
        inspections: si.length,
      };
    }),
  };
}

/* ----------------------- social coverage & flags ------------------------- */

export type SocialCell = "approved" | "submitted" | "draft" | "returned" | "missing" | "before";

/** Data portal months per site (where the social figures are entered). */
export function socialCoverage(
  portal: PortalMonth[],
  sites: Site[],
  span: string[],
): { site: Site; cells: Record<string, SocialCell>; latest?: string }[] {
  return sites.map((site) => {
    const own = portal.filter((m) => m.siteId === site.id);
    const first = own.map((m) => m.period).sort()[0];
    const by = new Map(own.map((m) => [m.period, m]));
    const cells: Record<string, SocialCell> = {};
    for (const p of span) {
      const m = by.get(p);
      cells[p] = !m
        ? !first || p < first
          ? "before"
          : "missing"
        : m.status === "approved"
          ? "approved"
          : m.status === "returned"
            ? "returned"
            : m.status === "draft"
              ? "draft"
              : "submitted";
    }
    const latest = own
      .filter((m) => m.status === "approved")
      .map((m) => m.period)
      .sort()
      .pop();
    return { site, cells, latest };
  });
}

export function socialFlags(
  events: SiteEvent[],
  inspections: Inspection[],
  portal: PortalMonth[],
  sites: Site[],
  profiles: Map<string, Profile>,
  now = new Date(),
): Flag[] {
  const out: Flag[] = [];
  const today = now.toISOString().slice(0, 10);
  const ago = (d: number) => new Date(now.getTime() - d * 864e5).toISOString().slice(0, 10);
  for (const site of sites) {
    const ev = events.filter((e) => e.siteId === site.id);
    const late = ev.filter(
      (e) => e.register === "grievance" && e.status === "open" && e.eventDate < ago(30),
    );
    if (late.length)
      out.push({
        site,
        level: "verify",
        text: `${late.length} grievance(s) open for more than 30 days.`,
      });
    const noCapa = ev.filter(
      (e) => e.register === "incident" && e.status === "open" && !e.actionTaken,
    );
    if (noCapa.length)
      out.push({
        site,
        level: "verify",
        text: `${noCapa.length} open incident(s) without a CAPA recorded.`,
      });
    const fire = ev.filter(
      (e) => e.register === "fire_extinguisher" && e.nextDue && e.nextDue < today,
    );
    if (fire.length)
      out.push({
        site,
        level: "verify",
        text: `${fire.length} fire extinguisher(s) past their refill / check date.`,
      });
    const lastInsp = inspections
      .filter((i) => i.siteId === site.id)
      .map((i) => i.inspectedOn)
      .sort()
      .pop();
    if (!lastInsp || lastInsp < ago(30))
      out.push({
        site,
        level: "note",
        text: lastInsp
          ? `No site EHS inspection since ${lastInsp}.`
          : "No site EHS inspection recorded yet.",
      });
    const own = portal.filter((m) => m.siteId === site.id && m.status === "approved");
    if (own.length && own.every((m) => m.values["IND-2026-016"] == null))
      out.push({
        site,
        level: "note",
        text: "Workforce not reported in approved Data portal months.",
      });
    if (profiles.get(site.id)?.vehicleType === "e_truck")
      out.push({
        site,
        level: "note",
        text: "E-Truck freight site — passenger figures not applicable.",
      });
  }
  return out;
}
