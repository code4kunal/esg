import { CalendarCheck } from "lucide-react";
import type { FilterPeriod } from "@/lib/esg-filter";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/esg-sites";
import type { MonthlyReport } from "@/lib/esg-reports";
import { PanelCard } from "../primitives";
import { CardHead, Muted } from "./chart-kit";

type Cell = "submitted" | "draft" | "missing" | "open";

const CELL: Record<Cell, { label: string; cls: string }> = {
  submitted: { label: "Submitted", cls: "bg-success/75" },
  draft: { label: "Draft (not submitted)", cls: "border-[1.5px] border-warning bg-warning/15" },
  missing: { label: "Missing", cls: "bg-destructive/45" },
  open: { label: "Month not ended", cls: "bg-muted" },
};

/** Site × month data book status for the FY; an ended month opens in the Data portal. */
export function DataCoverageGrid({
  period,
  sites,
  data,
  loading,
  goto,
}: {
  period: FilterPeriod;
  sites: Site[];
  data: MonthlyReport | null;
  loading: boolean;
  goto: (area: string, opts?: { sub?: string }) => void;
}) {
  const months = data?.months ?? [];
  const status = new Map((data?.coverage.bySite ?? []).map((b) => [b.siteId, b.monthStatus]));

  return (
    <PanelCard>
      <CardHead
        icon={CalendarCheck}
        title={`Monthly data coverage · ${period.label}`}
        onOpen={() => goto("portal")}
      />
      {!data ? (
        <Muted spin={loading}>{loading ? "Loading coverage…" : "Coverage is not available."}</Muted>
      ) : (
        <div className="px-4 py-3">
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            {(Object.keys(CELL) as Cell[]).map((k) => (
              <span key={k} className="flex items-center gap-1">
                <span className={cn("h-2.5 w-2.5 rounded-sm", CELL[k].cls)} /> {CELL[k].label}
              </span>
            ))}
            <span>· click an ended month to open it in the Data portal</span>
          </div>
          <div className="mt-2 overflow-x-auto">
            <table className="text-[11.5px]">
              <thead>
                <tr>
                  <th className="sticky left-0 bg-card pr-3 text-left font-medium text-muted-foreground">
                    Site
                  </th>
                  {months.map((m) => (
                    <th
                      key={m.month}
                      className="px-[2px] pb-1 text-center text-[10.5px] font-normal text-muted-foreground"
                    >
                      {m.label.slice(0, 3)}
                    </th>
                  ))}
                  <th className="pl-3 text-right font-medium text-muted-foreground">Submitted</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((s) => {
                  const ms = status.get(s.id) ?? [];
                  const done = ms.filter((x) => x === "submitted").length;
                  const due = months.filter((m) => m.due).length;
                  return (
                    <tr key={s.id}>
                      <td className="sticky left-0 max-w-[180px] truncate whitespace-nowrap bg-card pr-3 font-medium">
                        {s.name}
                      </td>
                      {months.map((m, i) => {
                        const st = ms[i] ?? null;
                        const cell: Cell =
                          st === "submitted"
                            ? "submitted"
                            : st === "draft"
                              ? "draft"
                              : m.due
                                ? "missing"
                                : "open";
                        const label = `${s.name} · ${m.label}: ${CELL[cell].label}`;
                        return (
                          <td key={m.month} className="px-[2px] py-[2px]">
                            {m.due ? (
                              <button
                                type="button"
                                title={`${label} — open in the Data portal`}
                                aria-label={`${label}, open in the Data portal`}
                                onClick={() => goto("portal", { sub: `${m.month}:${s.id}` })}
                                className={cn(
                                  "block h-5 w-7 rounded-sm outline-offset-1 transition-opacity hover:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                                  CELL[cell].cls,
                                )}
                              />
                            ) : (
                              <span
                                title={label}
                                className={cn("block h-5 w-7 rounded-sm", CELL[cell].cls)}
                              />
                            )}
                          </td>
                        );
                      })}
                      <td className="num whitespace-nowrap pl-3 text-right text-muted-foreground">
                        {done} / {due}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </PanelCard>
  );
}
