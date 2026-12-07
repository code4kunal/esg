import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/esg-sites";
import { FY_MONTHS, MONTH_SHORT, fyLabel, useSePlan, type SePlan } from "@/lib/esg-site-monitoring";
import { PanelCard, useEsg } from "../primitives";
import { LoadError } from "./LoadError";

/**
 * Annual stakeholder engagement (SE) tracker — the "Annual SE Tracker" sheet
 * of META DATA Social: each activity planned (P) and completed (C) per month,
 * April to March. Click a month: blank → planned → completed → blank.
 */
export function SeTrackerPanel({ site, sites }: { site: Site | null; sites: Site[] }) {
  // FY follows the ESG filter bar above.
  // The SE plan is annual (April to March): with a custom range it shows the
  // FY the range starts in.
  const { timeframe } = useEsg();
  const fy = timeframe.fy;
  const api = useSePlan(fy);
  const [activity, setActivity] = useState("");
  const [busy, setBusy] = useState(false);
  const inScope = new Set(sites.map((s) => s.id));
  const rows = api.items
    .filter((r) => (site ? r.siteId === site.id : inScope.has(r.siteId)))
    .sort((a, b) => a.activity.localeCompare(b.activity));
  const name = new Map(sites.map((s) => [s.id, s.name]));

  if (api.error) return <LoadError what="the SE tracker" error={api.error} retry={api.reload} />;

  const cycle = async (r: SePlan, m: number) => {
    const planned = r.plannedMonths.includes(m);
    const done = r.doneMonths.includes(m);
    const next =
      !planned && !done ? [true, false] : planned && !done ? [true, true] : [false, false];
    try {
      await api.save({
        siteId: r.siteId,
        fy: r.fy,
        activity: r.activity,
        notes: r.notes,
        plannedMonths: next[0]
          ? [...r.plannedMonths.filter((x) => x !== m), m]
          : r.plannedMonths.filter((x) => x !== m),
        doneMonths: next[1]
          ? [...r.doneMonths.filter((x) => x !== m), m]
          : r.doneMonths.filter((x) => x !== m),
      });
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const planned = rows.reduce((n, r) => n + r.plannedMonths.length, 0);
  const done = rows.reduce((n, r) => n + r.doneMonths.length, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-muted-foreground">
          {fyLabel(fy)} · {done} of {planned} planned engagements completed
          {planned ? ` (${Math.round((100 * done) / planned)}%)` : ""}
          {timeframe.custom &&
            " · the SE plan is annual, so it shows the FY your custom range starts in"}
        </span>
        {site && (
          <div className="ml-auto flex gap-2">
            <Input
              value={activity}
              onChange={(e) => setActivity(e.target.value)}
              placeholder="New activity, e.g. Village meeting"
              aria-label="New activity"
              className="h-8 w-[240px] text-[12.5px]"
            />
            <Button
              size="sm"
              disabled={busy || !activity.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.save({
                    siteId: site.id,
                    fy,
                    activity: activity.trim(),
                    plannedMonths: [],
                    doneMonths: [],
                  });
                  setActivity("");
                } catch (e) {
                  toast.error("Could not add", {
                    description: e instanceof Error ? e.message : String(e),
                  });
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="mr-1 h-3.5 w-3.5" />
              )}
              Add activity
            </Button>
          </div>
        )}
      </div>
      {!site && (
        <p className="text-[12px] text-muted-foreground">
          Pick a site above to add activities. Showing all sites.
        </p>
      )}
      <PanelCard>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left">Stakeholder engagement activity</th>
                {FY_MONTHS.map((m) => (
                  <th key={m} className="px-1 py-2 text-center">
                    {MONTH_SHORT[m - 1]}
                  </th>
                ))}
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-3 py-6 text-center text-muted-foreground">
                    No activities planned for {fyLabel(fy)} yet.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="border-t border-border/50">
                    <td className="px-3 py-1.5">
                      <b>{r.activity}</b>
                      {!site && (
                        <span className="block text-[11px] text-muted-foreground">
                          {name.get(r.siteId)}
                        </span>
                      )}
                    </td>
                    {FY_MONTHS.map((m) => {
                      const p = r.plannedMonths.includes(m);
                      const c = r.doneMonths.includes(m);
                      return (
                        <td key={m} className="px-0.5 py-1 text-center">
                          <button
                            type="button"
                            onClick={() => void cycle(r, m)}
                            title={c ? "Completed" : p ? "Planned" : "Not planned"}
                            aria-label={`${r.activity} ${MONTH_SHORT[m - 1]}: ${c ? "completed" : p ? "planned" : "not planned"}`}
                            className={cn(
                              "h-6 w-8 rounded text-[10.5px] font-semibold",
                              c
                                ? "bg-success/20 text-success"
                                : p
                                  ? "bg-primary/15 text-primary"
                                  : "bg-muted/50 text-transparent hover:text-muted-foreground",
                            )}
                          >
                            {c ? "C" : p ? "P" : "·"}
                          </button>
                        </td>
                      );
                    })}
                    <td className="px-2 text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        aria-label={`Delete ${r.activity}`}
                        onClick={() => void api.remove(r.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border/50 px-3 py-2 text-[11px] text-muted-foreground">
          P = planned · C = completed. Click a month to change it. Entries themselves go in
          Registers → Stakeholder engagement / MOM.
        </p>
      </PanelCard>
    </div>
  );
}
