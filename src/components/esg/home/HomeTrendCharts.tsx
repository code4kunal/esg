import { useMemo } from "react";
import type { FilterPeriod } from "@/lib/esg-filter";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { MonthlyReport } from "@/lib/esg-reports";
import { AXIS_TICK, GRID, fmtIn, fmtTick } from "@/lib/esg-home";
import { seriesVar } from "../monitoring/overview/overview-data";
import { PanelCard } from "../primitives";
import { ChartCard, Tip } from "./chart-kit";

type Row = { label: string; due: boolean } & Record<string, number | null | string | boolean>;

/**
 * Month-wise trends (Apr–Mar) from submitted data book months and register
 * entries. A month with no data is a gap, not zero; the current month shows
 * what is recorded so far, and months that have not ended are shaded.
 */
export function HomeTrendCharts({
  period,
  data,
  loading,
}: {
  period: FilterPeriod;
  data: MonthlyReport | null;
  loading: boolean;
}) {
  const rows = useMemo<Row[]>(
    () =>
      (data?.months ?? []).map((m) => {
        // the current month shows what is recorded so far (e.g. waste register
        // entries), shaded as "not ended"; a month with no data stays a gap
        const v = (k: string) => m.values[k] ?? null;
        return {
          label: m.label,
          due: m.due,
          km: v("km"),
          ren: v("renewable_kwh"),
          nonren: v("nonrenewable_kwh"),
          s1: v("scope1_t"),
          s2: v("scope2_t"),
          w3: v("water_third_kl"),
          wg: v("groundwater_kl"),
          haz: v("haz_mt"),
          nonhaz: v("nonhaz_mt"),
          ewaste: v("ewaste_mt"),
          battery: v("battery_mt"),
          // grams CO₂e per km: only where the month has both distance and emissions
          intensity: (() => {
            const km = v("km");
            const s1 = v("scope1_t");
            const s2 = v("scope2_t");
            if (!km || (s1 == null && s2 == null)) return null;
            return (((s1 ?? 0) + (s2 ?? 0)) * 1_000_000) / km;
          })(),
        };
      }),
    [data],
  );
  const firstOpen = rows.find((r) => !r.due)?.label;
  const lastLabel = rows[rows.length - 1]?.label;
  const any = (keys: string[]) => rows.some((r) => keys.some((k) => r[k] != null));

  if (!data) return null;
  const hasWater = any(["w3", "wg"]);
  const hasWaste = any(["haz", "nonhaz", "ewaste", "battery"]);
  const hasIntensity = any(["intensity"]);
  if (!any(["km", "ren", "nonren", "s1", "s2"]) && !hasWater && !hasWaste)
    return (
      <PanelCard className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
        {loading
          ? "Loading monthly trends…"
          : `No submitted monthly data for ${period.label} yet — trends appear once sites submit their data book months in the Data portal.`}
      </PanelCard>
    );

  // recharts 2 only sees direct children (arrays are flattened, fragments are not)
  const frame = [
    <CartesianGrid key="grid" vertical={false} {...GRID} />,
    <XAxis
      key="x"
      dataKey="label"
      tickLine={false}
      axisLine={false}
      tick={AXIS_TICK}
      tickFormatter={(l: string) => l.slice(0, 3)}
      interval={0}
    />,
    <YAxis
      key="y"
      tickLine={false}
      axisLine={false}
      width={44}
      tick={AXIS_TICK}
      tickFormatter={fmtTick}
    />,
    firstOpen ? (
      <ReferenceArea
        key="open"
        x1={firstOpen}
        x2={lastLabel}
        fill="var(--color-muted)"
        fillOpacity={0.5}
        ifOverflow="extendDomain"
      />
    ) : null,
  ];
  const seg = { stroke: "var(--color-card)", strokeWidth: 2 };
  const note = firstOpen ? " · shaded months have not ended" : "";

  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-3">
        <ChartCard title="Distance driven" note={`km per month${note}`}>
          <BarChart data={rows} maxBarSize={28}>
            {frame}
            <Tooltip
              cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
              content={<Tip format={(v) => `${fmtIn(v)} km`} />}
            />
            <Bar dataKey="km" name="Distance" fill={seriesVar(0)} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartCard>
        <ChartCard
          title="Electricity"
          note={`kWh per month by source${note}`}
          legend={[
            { label: "Non-renewable", color: seriesVar(0) },
            { label: "Renewable", color: seriesVar(1) },
          ]}
        >
          <BarChart data={rows} maxBarSize={28}>
            {frame}
            <Tooltip
              cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
              content={<Tip total format={(v) => `${fmtIn(v)} kWh`} />}
            />
            <Bar dataKey="nonren" name="Non-renewable" stackId="e" fill={seriesVar(0)} {...seg} />
            <Bar
              dataKey="ren"
              name="Renewable"
              stackId="e"
              fill={seriesVar(1)}
              radius={[4, 4, 0, 0]}
              {...seg}
            />
          </BarChart>
        </ChartCard>
        <ChartCard
          title="Emissions"
          note={`t CO₂e per month${note}`}
          legend={[
            { label: "Scope 1 (diesel)", color: seriesVar(0) },
            { label: "Scope 2 (grid electricity)", color: seriesVar(1) },
          ]}
        >
          <BarChart data={rows} maxBarSize={28}>
            {frame}
            <Tooltip
              cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
              content={<Tip total format={(v) => `${fmtIn(v, 2)} t`} />}
            />
            <Bar dataKey="s1" name="Scope 1" stackId="c" fill={seriesVar(0)} {...seg} />
            <Bar
              dataKey="s2"
              name="Scope 2"
              stackId="c"
              fill={seriesVar(1)}
              radius={[4, 4, 0, 0]}
              {...seg}
            />
          </BarChart>
        </ChartCard>
      </div>
      {(hasIntensity || hasWater || hasWaste) && (
        <div className="grid gap-3 lg:grid-cols-3">
          {hasIntensity && (
            <ChartCard
              title="Emissions intensity"
              note={`g CO₂e per km (Scope 1 + 2 ÷ distance)${note}`}
            >
              <LineChart data={rows}>
                {frame}
                <Tooltip content={<Tip format={(v) => `${fmtIn(v, 1)} g/km`} />} />
                <Line
                  dataKey="intensity"
                  name="Intensity"
                  stroke={seriesVar(2)}
                  strokeWidth={2}
                  dot={{ r: 4, strokeWidth: 2, stroke: "var(--color-card)", fill: seriesVar(2) }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ChartCard>
          )}
          {hasWater && (
            <ChartCard
              title="Water"
              note={`kL withdrawn per month${note}`}
              legend={[
                { label: "Third-party", color: seriesVar(3) },
                { label: "Groundwater", color: seriesVar(4) },
              ]}
            >
              <BarChart data={rows} maxBarSize={28}>
                {frame}
                <Tooltip
                  cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
                  content={<Tip total format={(v) => `${fmtIn(v, 1)} kL`} />}
                />
                <Bar dataKey="w3" name="Third-party" stackId="w" fill={seriesVar(3)} {...seg} />
                <Bar
                  dataKey="wg"
                  name="Groundwater"
                  stackId="w"
                  fill={seriesVar(4)}
                  radius={[4, 4, 0, 0]}
                  {...seg}
                />
              </BarChart>
            </ChartCard>
          )}
          {hasWaste && (
            <ChartCard
              title="Waste"
              note={`MT per month by type${note}`}
              legend={[
                { label: "Hazardous", color: seriesVar(5) },
                { label: "Non-hazardous", color: seriesVar(6) },
                { label: "E-waste", color: seriesVar(7) },
                { label: "Battery", color: seriesVar(0) },
              ]}
            >
              <BarChart data={rows} maxBarSize={28}>
                {frame}
                <Tooltip
                  cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
                  content={<Tip total format={(v) => `${fmtIn(v, 2)} MT`} />}
                />
                <Bar dataKey="haz" name="Hazardous" stackId="x" fill={seriesVar(5)} {...seg} />
                <Bar
                  dataKey="nonhaz"
                  name="Non-hazardous"
                  stackId="x"
                  fill={seriesVar(6)}
                  {...seg}
                />
                <Bar dataKey="ewaste" name="E-waste" stackId="x" fill={seriesVar(7)} {...seg} />
                <Bar
                  dataKey="battery"
                  name="Battery"
                  stackId="x"
                  fill={seriesVar(0)}
                  radius={[4, 4, 0, 0]}
                  {...seg}
                />
              </BarChart>
            </ChartCard>
          )}
        </div>
      )}
    </div>
  );
}
