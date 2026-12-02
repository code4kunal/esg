import { AlertTriangle, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ReportCoverage } from "@/lib/esg-reports";
import { PanelCard } from "../primitives";

/** How complete the data behind a report is: submitted site-months, drafts
 * left out, waste rows that could not be weighed, and sites with months missing. */
export function Coverage({
  label,
  c,
  compact,
  loading,
}: {
  label: string;
  c: ReportCoverage;
  compact?: boolean;
  loading?: boolean;
}) {
  const full = c.expectedSiteMonths > 0 && c.siteMonths >= c.expectedSiteMonths;
  const notes: string[] = [];
  if (c.draftMonths) notes.push(`${c.draftMonths} draft month(s) left out — submit them to count`);
  if (c.estimatedMonths) notes.push(`${c.estimatedMonths} month(s) use assumed kWh per vehicle`);
  if (c.wasteRowsNotWeighed)
    notes.push(
      `${c.wasteRowsNotWeighed} waste row(s) logged in pieces (nos) or an unknown unit are not counted`,
    );
  if (c.renewableWithoutKwh)
    notes.push(
      `${c.renewableWithoutKwh} month(s) have renewable kWh but no electricity figure — renewable not counted`,
    );
  if (compact && c.siteMonths === 0 && c.wasteRows === 0)
    notes.push("No data for this year — the file shows “-” in this column");
  const missing = c.bySite.filter((s) => s.months < c.monthsDue);
  return (
    <PanelCard
      className={cn(
        "flex flex-wrap items-start gap-3 px-4 py-3 text-[12.5px]",
        compact && "py-2 text-[12px]",
      )}
    >
      {full ? (
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
      ) : (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
      )}
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-medium">{label}:</span> {c.siteMonths} of {c.expectedSiteMonths}{" "}
          site-months submitted in the data book · {c.wasteRows} waste register row(s)
          {loading && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" />}
        </p>
        {notes.length > 0 && <p className="text-muted-foreground">{notes.join(" · ")}</p>}
        {!compact && missing.length > 0 && (
          <p className="text-muted-foreground">
            Months missing: {missing.map((s) => `${s.name} ${s.months}/${c.monthsDue}`).join(", ")}
          </p>
        )}
      </div>
    </PanelCard>
  );
}
