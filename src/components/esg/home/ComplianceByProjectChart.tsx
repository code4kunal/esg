import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ShieldCheck } from "lucide-react";
import type { ComplianceView, Site } from "@/lib/esg-sites";
import { projectOf } from "@/lib/esg-filter";
import {
  AXIS_TICK,
  GRID,
  HEALTH_BUCKETS,
  addHealth,
  emptyHealth,
  type HealthCounts,
} from "@/lib/esg-home";
import { PanelCard } from "../primitives";
import { CardHead, Legend, Muted, Tip } from "./chart-kit";

/**
 * Compliance health (Sites → checklist status) per project, or per site when
 * only one project is in scope. Bars count compliance items; N/A left out.
 */
export function ComplianceByProjectChart({
  sites,
  siteViews,
  onOpen,
}: {
  sites: Site[];
  siteViews: (siteId: string) => ComplianceView[];
  onOpen: () => void;
}) {
  const { rows, byProject } = useMemo(() => {
    const byProject = new Set(sites.map(projectOf)).size > 1;
    const groups = new Map<string, HealthCounts>();
    for (const s of sites) {
      const k = byProject ? projectOf(s) : s.name;
      groups.set(k, addHealth(groups.get(k) ?? emptyHealth(), siteViews(s.id)));
    }
    const rows = [...groups.entries()]
      .map(([name, c]) => ({ name, ...c }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    return { rows, byProject };
  }, [sites, siteViews]);

  const empty = rows.every((r) => r.total === 0);
  const height = 40 + rows.length * 30;
  const last = [...HEALTH_BUCKETS].reverse().find((b) => rows.some((r) => r[b.key] > 0))?.key;

  return (
    <PanelCard>
      <CardHead
        icon={ShieldCheck}
        title={byProject ? "Compliance health by project" : "Compliance health by site"}
        onOpen={onOpen}
      />
      {empty ? (
        <Muted>No compliance items on the checklists of these sites yet.</Muted>
      ) : (
        <div className="px-4 py-3">
          <Legend items={HEALTH_BUCKETS} />
          <div className="mt-2" style={{ height }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} layout="vertical" barCategoryGap={6} margin={{ right: 8 }}>
                <CartesianGrid horizontal={false} {...GRID} />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={AXIS_TICK}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={130}
                  tickLine={false}
                  axisLine={false}
                  tick={{ ...AXIS_TICK, fontSize: 11 }}
                  tickFormatter={(n: string) => (n.length > 20 ? `${n.slice(0, 19)}…` : n)}
                />
                <Tooltip
                  cursor={{ fill: "var(--color-muted)", fillOpacity: 0.4 }}
                  content={<Tip total hideZero format={(v) => `${v} item${v === 1 ? "" : "s"}`} />}
                />
                {HEALTH_BUCKETS.map((b) => (
                  <Bar
                    key={b.key}
                    dataKey={b.key}
                    name={b.label}
                    stackId="h"
                    fill={b.color}
                    stroke="var(--color-card)"
                    strokeWidth={2}
                    maxBarSize={18}
                    radius={b.key === last ? [0, 4, 4, 0] : undefined}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Checklist items in each state · N/A items left out
          </p>
        </div>
      )}
    </PanelCard>
  );
}
