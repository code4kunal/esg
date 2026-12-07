import { Loader2 } from "lucide-react";
import type { FilterPeriod } from "@/lib/esg-filter";
import type { MonthlyReport } from "@/lib/esg-reports";
import { fmtIn } from "@/lib/esg-home";
import { PanelCard } from "../primitives";

/** FY figures from submitted data book months (GET /reports/monthly → total). */
export function HomeKpis({
  period,
  data,
  loading,
  error,
  approvedOnly,
}: {
  approvedOnly?: boolean;
  period: FilterPeriod;
  data: MonthlyReport | null;
  loading: boolean;
  error: string | null;
}) {
  const t = data?.total ?? {};
  const cov = data?.coverage;
  const has = (k: string) => !!data?.months.some((m) => m.values[k] != null);
  const share = t.kwh ? Math.round(((t.renewable_kwh ?? 0) / t.kwh) * 100) : null;
  const val = (k: string, dp = 0) => (has(k) ? fmtIn(t[k], dp) : "—");
  const scope = has("scope1_t") || has("scope2_t");

  const tiles = [
    { label: "Distance", value: val("km"), unit: "km", sub: "Vehicle km driven" },
    {
      label: "Electricity",
      value: val("kwh"),
      unit: "kWh",
      sub: share != null && has("kwh") ? `${share}% renewable` : "Renewable share —",
    },
    {
      label: "Emissions",
      value: scope ? fmtIn((t.scope1_t ?? 0) + (t.scope2_t ?? 0), 1) : "—",
      unit: "t CO₂e",
      sub: scope
        ? `Scope 1 ${fmtIn(t.scope1_t, 1)} · Scope 2 ${fmtIn(t.scope2_t, 1)}`
        : "Scope 1 + Scope 2",
    },
    {
      label: "Water",
      value: val("water_total_kl", 1),
      unit: "kL",
      sub: has("groundwater_kl") ? `${fmtIn(t.groundwater_kl, 1)} kL groundwater` : "Withdrawal",
    },
    { label: "Waste", value: val("waste_total_mt", 2), unit: "MT", sub: "All waste types" },
  ];

  return (
    <section aria-label={`${period.label} figures`}>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-semibold">{period.label} so far</h3>
        <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
          {error
            ? `Monthly figures could not be loaded: ${error}`
            : cov && approvedOnly
              ? `Approved months only · ${cov.siteMonths} of ${cov.expectedSiteMonths} site-months`
              : cov
                ? `${cov.siteMonths} of ${cov.expectedSiteMonths} site-months submitted${
                    cov.draftMonths ? ` · ${cov.draftMonths} in draft` : ""
                  } · drafts not counted`
                : loading
                  ? "Loading monthly figures…"
                  : ""}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {tiles.map((k) => (
          <PanelCard key={k.label} className="px-4 py-3">
            <p className="text-[11.5px] text-muted-foreground">{k.label}</p>
            <p className="num mt-1 text-[22px] font-semibold leading-none">
              {loading && !data ? "…" : k.value}{" "}
              <span className="text-[12px] font-normal text-muted-foreground">{k.unit}</span>
            </p>
            <p className="mt-1.5 truncate text-[11.5px] text-muted-foreground">{k.sub}</p>
          </PanelCard>
        ))}
      </div>
    </section>
  );
}
