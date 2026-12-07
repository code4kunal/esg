import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Lock, Pencil, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/esg-sites";
import {
  DERIVED_FIELDS,
  MONTH_FIELDS,
  deriveLocal,
  fmtNum,
  gridFactorFor,
  periodLabel,
  recentPeriods,
  sumMonths,
  useDataBook,
  useFactors,
  useMonitoringSettings,
  useProfiles,
  type DataBookMonth,
  type MonthFieldKey,
} from "@/lib/esg-site-monitoring";
import { inPeriod } from "@/lib/esg-filter";
import { PanelCard, useEsg } from "../primitives";
import { LoadError } from "./LoadError";
import { ProjectDetails, Splits } from "./ProjectDetails";

export function DataBookPanel({
  site,
  sites,
  onPickSite,
}: {
  site: Site | null;
  sites: Site[];
  onPickSite: (id: string) => void;
}) {
  const book = useDataBook(site ? site.id : null);
  const factors = useFactors();
  const profiles = useProfiles();
  const settings = useMonitoringSettings();
  if (book.error) return <LoadError what="the data book" error={book.error} retry={book.reload} />;
  if (book.loading && book.months.length === 0)
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  return site ? (
    <SiteBook
      site={site}
      book={book}
      factors={factors.factors}
      profiles={profiles}
      gridMethod={settings.gridMethod}
    />
  ) : (
    <RollUp months={book.months} sites={sites} onPickSite={onPickSite} profiles={profiles} />
  );
}

/* ------------------------------ one site ---------------------------------- */

function SiteBook({
  site,
  book,
  factors,
  profiles,
  gridMethod,
}: {
  site: Site;
  book: ReturnType<typeof useDataBook>;
  factors: ReturnType<typeof useFactors>["factors"];
  profiles: ReturnType<typeof useProfiles>;
  gridMethod: "all_india" | "regional";
}) {
  const profile = profiles.bySite.get(site.id);
  const ctx = {
    gridFactor: gridFactorFor(factors, gridMethod, profile?.gridRegion),
    assumedKwhPerVehicle: profile?.assumedKwhPerVehicle,
  };
  const trucks =
    profile?.vehicleType === "e_truck" ||
    book.months.some((m) => m.tonnageMt != null || m.teuCount != null);
  const byPeriod = new Map(book.months.map((m) => [m.period, m]));
  // Last 12 months + anything older already entered (e.g. imported history).
  const periods = [...new Set([...recentPeriods(12), ...book.months.map((m) => m.period)])].sort(
    (a, b) => b.localeCompare(a),
  );
  // Entry happens in one place — the ESG Data Portal (it writes this data book).
  const { goto } = useEsg();
  const portal = (p: string) => goto("portal", { sub: `${p}:${site.id}` });

  return (
    <div className="space-y-3">
      <ProjectDetails
        site={site}
        profile={profile}
        save={profiles.save}
        gridFactor={ctx.gridFactor}
      />
      <PanelCard>
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Month</th>
                <th className="px-2 py-2 text-right">Vehicles</th>
                <th className="px-2 py-2 text-right">Run km</th>
                <th className="px-2 py-2 text-right">kWh</th>
                {trucks ? (
                  <>
                    <th className="px-2 py-2 text-right">Tonnage MT</th>
                    <th className="px-2 py-2 text-right">TEUs</th>
                  </>
                ) : (
                  <th className="px-2 py-2 text-right">Passengers</th>
                )}
                <th className="px-2 py-2 text-right">Water L</th>
                <th className="px-2 py-2 text-right">Diesel saved L</th>
                <th className="px-2 py-2 text-right">CO₂ avoided t</th>
                <th className="px-2 py-2 text-right">CO₂ emitted t (Scope 2)</th>
                <th
                  className="px-2 py-2 text-right"
                  title="CO₂ emitted (Scope 2) − CO₂ avoided. Negative = the fleet avoids more than it emits."
                >
                  Net CO₂ emitted t
                </th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => {
                const m = byPeriod.get(p);
                return (
                  <tr key={p} className="border-t border-border/50">
                    <td className="px-3 py-1.5 font-medium">{periodLabel(p)}</td>
                    <td className="num px-2 py-1.5 text-right">{fmtNum(m?.vehicleCount)}</td>
                    <td className="num px-2 py-1.5 text-right">{fmtNum(m?.runKm)}</td>
                    <td
                      className="num px-2 py-1.5 text-right"
                      title={
                        m?.derived.energyEstimated
                          ? "Estimated: vehicles × assumed kWh per vehicle (not metered)"
                          : undefined
                      }
                    >
                      {fmtNum(m?.derived.energyKwhUsed)}
                      {m?.derived.energyEstimated && (
                        <span className="ml-1 text-[10.5px] font-medium text-warning">est.</span>
                      )}
                    </td>
                    {trucks ? (
                      <>
                        <td className="num px-2 py-1.5 text-right">{fmtNum(m?.tonnageMt)}</td>
                        <td className="num px-2 py-1.5 text-right">{fmtNum(m?.teuCount)}</td>
                      </>
                    ) : (
                      <td className="num px-2 py-1.5 text-right">{fmtNum(m?.passengerCount)}</td>
                    )}
                    <td className="num px-2 py-1.5 text-right">{fmtNum(m?.waterLitres)}</td>
                    <td className="num px-2 py-1.5 text-right">
                      {fmtNum(m?.derived.dieselSavedLitres)}
                    </td>
                    <td className="num px-2 py-1.5 text-right">
                      {fmtNum(m?.derived.co2AvoidedT, 2)}
                    </td>
                    <td className="num px-2 py-1.5 text-right">
                      {fmtNum(m?.derived.co2EmittedT, 2)}
                    </td>
                    <td className="num px-2 py-1.5 text-right">
                      {fmtNum(m?.derived.netCo2EmittedT, 2)}
                    </td>
                    <td className="px-3 py-1.5">
                      {!m ? (
                        <span className="text-muted-foreground">Not entered</span>
                      ) : m.status === "submitted" ? (
                        <span className="inline-flex items-center gap-1 text-success">
                          <Lock className="h-3 w-3" />{" "}
                          {m.source === "import" ? "Imported" : "Submitted"}
                        </span>
                      ) : (
                        <span className="text-warning">Draft</span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {m?.source === "import" ? (
                        <span className="text-[11.5px] text-muted-foreground">from workbook</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[12px]"
                          onClick={() => portal(p)}
                        >
                          <Pencil className="mr-1 h-3 w-3" /> {m ? "Open" : "Enter"} in Data portal
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </PanelCard>
    </div>
  );
}

/* ------------------------------ roll-up ----------------------------------- */

function RollUp({
  months,
  sites,
  onPickSite,
  profiles,
}: {
  months: DataBookMonth[];
  sites: Site[];
  onPickSite: (id: string) => void;
  profiles: ReturnType<typeof useProfiles>;
}) {
  // The period (FY or custom range) follows the ESG filter bar; only sites
  // inside the filter count.
  const { timeframe } = useEsg();
  const inScope = new Set(sites.map((s) => s.id));
  const submitted = months.filter((m) => m.status === "submitted" && inScope.has(m.siteId));
  const inFy = submitted.filter((m) => inPeriod(timeframe, m.period));
  const lastMonth = recentPeriods(2)[1];

  const groups = useMemo(() => {
    const byCompany = new Map<string, Site[]>();
    for (const s of sites) {
      const k = s.companyName ?? "No company";
      byCompany.set(k, [...(byCompany.get(k) ?? []), s]);
    }
    return [...byCompany.entries()].map(([company, ss]) => ({
      company,
      sites: ss.map((s) => ({
        site: s,
        total: sumMonths(inFy.filter((m) => m.siteId === s.id)),
        months: inFy.filter((m) => m.siteId === s.id).length,
        lastDone: months.some(
          (m) => m.siteId === s.id && m.period === lastMonth && m.status === "submitted",
        ),
      })),
      total: sumMonths(inFy.filter((m) => ss.some((s) => s.id === m.siteId))),
    }));
  }, [sites, inFy, months, lastMonth]);
  const grand = sumMonths(inFy);
  const missing = sites.filter(
    (s) =>
      !months.some((m) => m.siteId === s.id && m.period === lastMonth && m.status === "submitted"),
  ).length;

  const cols: { key: string; label: string; dp: number }[] = [
    { key: "runKm", label: "Run km", dp: 0 },
    { key: "energyKwh", label: "kWh", dp: 0 },
    { key: "passengerCount", label: "Passengers", dp: 0 },
    { key: "dieselSavedLitres", label: "Diesel saved L", dp: 0 },
    { key: "co2AvoidedT", label: "CO₂ avoided t", dp: 1 },
    { key: "treesEquivalent", label: "Trees", dp: 0 },
    { key: "co2EmittedT", label: "CO₂ emitted t (Scope 2)", dp: 1 },
    { key: "netCo2EmittedT", label: "Net CO₂ emitted t", dp: 1 },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
        <span className="text-muted-foreground">
          {timeframe.label} · submitted months only · pick a site to enter data.
        </span>
        {missing > 0 && (
          <span className="ml-auto font-medium text-warning">
            {missing} site{missing === 1 ? "" : "s"} without {periodLabel(lastMonth)} submitted
          </span>
        )}
      </div>
      <Splits months={inFy} profiles={profiles.bySite} />
      <PanelCard>
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Company / site</th>
                <th className="px-2 py-2 text-right">Fleet</th>
                {cols.map((c) => (
                  <th key={c.key} className="px-2 py-2 text-right">
                    {c.label}
                  </th>
                ))}
                <th className="px-3 py-2">{periodLabel(lastMonth)}</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows key={g.company} g={g} cols={cols} onPickSite={onPickSite} />
              ))}
              <tr className="border-t-2 border-border bg-muted/30 font-semibold">
                <td className="px-3 py-2">All companies</td>
                <td className="num px-2 py-2 text-right">
                  {fmtNum(groups.reduce((n, g) => n + (g.total.vehicleCount ?? 0), 0))}
                </td>
                {cols.map((c) => (
                  <td key={c.key} className="num px-2 py-2 text-right">
                    {fmtNum(grand[c.key], c.dp)}
                  </td>
                ))}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </PanelCard>
    </div>
  );
}

function GroupRows({
  g,
  cols,
  onPickSite,
}: {
  g: {
    company: string;
    sites: { site: Site; total: Record<string, number>; months: number; lastDone: boolean }[];
    total: Record<string, number>;
  };
  cols: { key: string; label: string; dp: number }[];
  onPickSite: (id: string) => void;
}) {
  return (
    <>
      <tr className="border-t border-border/70 bg-muted/15 font-medium">
        <td className="px-3 py-1.5">{g.company}</td>
        <td className="num px-2 py-1.5 text-right">
          {fmtNum(g.sites.reduce((n, s) => n + (s.total.vehicleCount ?? 0), 0))}
        </td>
        {cols.map((c) => (
          <td key={c.key} className="num px-2 py-1.5 text-right">
            {fmtNum(g.total[c.key], c.dp)}
          </td>
        ))}
        <td />
      </tr>
      {g.sites.map((s) => (
        <tr key={s.site.id} className="border-t border-border/40">
          <td className="px-3 py-1.5 pl-6">
            <button
              type="button"
              className="text-left text-primary hover:underline"
              onClick={() => onPickSite(s.site.id)}
            >
              {s.site.name}
            </button>
            <span className="ml-1.5 text-[11px] text-muted-foreground">
              {s.months} month{s.months === 1 ? "" : "s"}
            </span>
          </td>
          <td className="num px-2 py-1.5 text-right">{fmtNum(s.total.vehicleCount)}</td>
          {cols.map((c) => (
            <td key={c.key} className="num px-2 py-1.5 text-right">
              {fmtNum(s.total[c.key], c.dp)}
            </td>
          ))}
          <td className="px-3 py-1.5">
            {s.lastDone ? (
              <span className="text-success">Submitted</span>
            ) : (
              <span className="text-warning">Due</span>
            )}
          </td>
        </tr>
      ))}
    </>
  );
}
