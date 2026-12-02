import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceArea, Tooltip, XAxis, YAxis } from "recharts";
import { fyLabel, type MonthlyReport } from "@/lib/esg-reports";
import { AXIS_TICK, GRID, fmtIn, fmtTick } from "@/lib/esg-home";
import { seriesVar } from "../monitoring/overview/overview-data";
import { PanelCard } from "../primitives";
import { ChartCard, Tip } from "./chart-kit";

type Row = { label: string; due: boolean } & Record<string, number | null | string | boolean>;

/**
 * Month-wise trends (Apr–Mar) from submitted data book months. A month with
 * no data is a gap, not zero; months that have not ended are shaded.
 */
export function HomeTrendCharts({
  fy,
  data,
  loading,
}: {
  fy: number;
  data: MonthlyReport | null;
  loading: boolean;
}) {
  const rows = useMemo<Row[]>(
    () =>
      (data?.months ?? []).map((m) => {
        const v = (k: string) => (m.due ? (m.values[k] ?? null) : null);
        return {
          label: m.label,
          due: m.due,
          km: v("km"),
          ren: v("renewable_kwh"),
          nonren: v("nonrenewable_kwh"),
          s1: v("scope1_t"),
          s2: v("scope2_t"),
        };
      }),
    [data],
  );
  const firstOpen = rows.find((r) => !r.due)?.label;
  const lastLabel = rows[rows.length - 1]?.label;
  const any = (keys: string[]) => rows.some((r) => keys.some((k) => r[k] != null));

  if (!data) return null;
  if (!any(["km", "ren", "nonren", "s1", "s2"]))
    return (
      <PanelCard className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">
        {loading
          ? "Loading monthly trends…"
          : `No submitted monthly data for ${fyLabel(fy)} yet — trends appear once sites submit their data book months in the Data portal.`}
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
  );
}
