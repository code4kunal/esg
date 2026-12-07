import { Fragment, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtFigure, getMonthly, type MonthlyReport, type MonthWindow } from "@/lib/esg-reports";
import { PanelCard } from "../primitives";
import { Coverage } from "./ReportCoverageCard";

/**
 * Reports → Month-wise: the same figures the AMR / BRSR use, month by month
 * for the FY (April to March) or the filter's custom range, with the total.
 * Read-only; changed figures only apply to the annual files.
 */
export function MonthlyReportView({ window, siteIds }: { window: MonthWindow; siteIds: string[] }) {
  const { custom, fy, from, to, label } = window;
  const [data, setData] = useState<MonthlyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const siteKey = siteIds.join(",");
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    getMonthly({ custom, fy, from, to, label }, siteKey ? siteKey.split(",") : [])
      .then((d) => live && setData(d))
      .catch((e) => {
        if (!live) return;
        setData(null);
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [custom, fy, from, to, label, siteKey]);

  if (error) return <PanelCard className="p-4 text-[12.5px] text-destructive">{error}</PanelCard>;
  if (!data)
    return (
      <PanelCard className="flex items-center gap-2 p-6 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Working out the months…
      </PanelCard>
    );

  const sites = data.sites.length;
  let section = "";
  return (
    <>
      <Coverage label={data.label} c={data.coverage} loading={loading} />
      <PanelCard className="p-0">
        <div className="flex flex-wrap items-baseline gap-2 border-b px-4 py-3">
          <h3 className="text-[13.5px] font-semibold">Month by month</h3>
          <span className="text-[12px] text-muted-foreground">
            Submitted data book months and the waste registers, as in the AMR / BRSR. “—” = no data
            for that month; greyed months have not ended yet.
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-[12px]">
            <thead className="bg-muted/40 text-[11.5px] text-muted-foreground">
              <tr>
                <th className="sticky left-0 z-10 bg-muted px-4 py-2 text-left font-medium">
                  Figure
                </th>
                {data.months.map((m) => (
                  <th
                    key={m.month}
                    className={cn("px-2 py-2 text-right font-medium", !m.due && "opacity-50")}
                  >
                    <div className="whitespace-nowrap">{m.label}</div>
                    <div
                      className={cn(
                        "text-[10.5px] font-normal",
                        m.due && m.siteMonths < sites && "text-warning",
                      )}
                      title="Sites with this month submitted in the data book"
                    >
                      {m.due ? `${m.siteMonths}/${sites} sites` : "not yet"}
                    </div>
                  </th>
                ))}
                <th className="bg-muted px-3 py-2 text-right font-semibold text-foreground">
                  {data.label}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const head = r.section !== section;
                section = r.section;
                return (
                  <Fragment key={r.key}>
                    {head && (
                      <tr className="border-t bg-muted/20">
                        <td
                          colSpan={data.months.length + 2}
                          className="sticky left-0 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                        >
                          {r.section}
                        </td>
                      </tr>
                    )}
                    <tr className="border-t hover:bg-muted/30">
                      <td
                        className="sticky left-0 z-10 bg-card px-4 py-1.5"
                        title={`Where it comes from: ${r.source}`}
                      >
                        <span className="font-medium">{r.label}</span>
                        <span className="ml-1 text-muted-foreground">({r.unit})</span>
                      </td>
                      {data.months.map((m) => {
                        const v = m.values[r.key];
                        return (
                          <td
                            key={m.month}
                            className={cn(
                              "whitespace-nowrap px-2 py-1.5 text-right tabular-nums",
                              v == null && "text-muted-foreground/60",
                              !m.due && "opacity-50",
                            )}
                          >
                            {v == null ? "—" : fmtFigure(v, r.unit)}
                          </td>
                        );
                      })}
                      <td className="whitespace-nowrap bg-muted/30 px-3 py-1.5 text-right font-semibold tabular-nums">
                        {fmtFigure(data.total[r.key], r.unit)}
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </PanelCard>
    </>
  );
}
