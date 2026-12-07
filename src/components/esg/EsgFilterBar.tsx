import { useMemo, useState } from "react";
import { ChevronDown, Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  addMonth,
  fyOfMonth,
  isFiltered,
  MAX_RANGE_MONTHS,
  projectOf,
  rangeError,
  sitesInFilter,
} from "@/lib/esg-filter";
import { currentFy, fyLabel } from "@/lib/esg-reports";
import { useEsg } from "./primitives";

/**
 * One Project / Site / period filter for Home, Monitoring, Data portal, Tasks,
 * Review and Reports. Choosing a project limits the site list to its sites.
 * The period is a financial year or a custom from-month .. to-month range.
 */
export function EsgFilterBar({ className }: { className?: string }) {
  const { sites, filter, setFilter, investor, timeframe } = useEsg();
  // investor view: only that investor's sites can be chosen
  const active = useMemo(
    () =>
      sites.state.sites.filter((s) => s.active && (!investor || investor.siteIds.includes(s.id))),
    [sites.state.sites, investor],
  );
  const projects = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of active) m.set(projectOf(s), (m.get(projectOf(s)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [active]);
  const projectSites = useMemo(
    () => sitesInFilter(active, { ...filter, siteIds: [] }),
    [active, filter],
  );
  const inScope = sitesInFilter(active, filter);
  const fys = useMemo(() => Array.from({ length: 6 }, (_, i) => currentFy() - i), []);
  // the custom range being typed; applied once both months are valid
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null);
  const shown = draft ?? filter.range;
  const draftError = draft ? rangeError(draft.from, draft.to) : null;
  const setRange = (from: string, to: string) => {
    setDraft({ from, to });
    if (!rangeError(from, to)) {
      setFilter({ ...filter, range: { from, to }, fy: fyOfMonth(from) });
      setDraft(null);
    }
  };

  const siteLabel =
    filter.siteIds.length === 0
      ? `All sites (${projectSites.length})`
      : inScope.length === 1
        ? inScope[0].name
        : `${inScope.length} sites`;
  const toggle = (id: string) =>
    setFilter({
      ...filter,
      siteIds: filter.siteIds.includes(id)
        ? filter.siteIds.filter((x) => x !== id)
        : [...filter.siteIds, id],
    });

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-xl border bg-card/70 px-3 py-2 text-[12.5px]",
        className,
      )}
      role="group"
      aria-label="ESG filter"
    >
      <Filter className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <span className="text-[11.5px] font-medium text-muted-foreground">Project</span>
      <select
        value={filter.project ?? ""}
        onChange={(e) => setFilter({ ...filter, project: e.target.value || null, siteIds: [] })}
        aria-label="Project"
        className="h-8 max-w-[260px] rounded-md border border-input bg-background px-2"
      >
        <option value="">All projects ({projects.length})</option>
        {projects.map(([p, n]) => (
          <option key={p} value={p}>
            {p} ({n})
          </option>
        ))}
      </select>
      <span className="text-[11.5px] font-medium text-muted-foreground">Site</span>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="h-8 min-w-[180px] justify-between gap-2">
            <span className="truncate">{siteLabel}</span>
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-2">
          <button
            type="button"
            onClick={() => setFilter({ ...filter, siteIds: [] })}
            className={cn(
              "mb-1 w-full rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-muted",
              filter.siteIds.length === 0 && "font-medium text-primary",
            )}
          >
            All sites{filter.project ? " of this project" : ""}
          </button>
          <div className="max-h-64 space-y-0.5 overflow-y-auto">
            {projectSites.map((s) => (
              <label
                key={s.id}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-muted"
              >
                <Checkbox
                  checked={filter.siteIds.includes(s.id)}
                  onCheckedChange={() => toggle(s.id)}
                />
                <span className="truncate">{s.name}</span>
              </label>
            ))}
            {projectSites.length === 0 && (
              <p className="px-2 py-1.5 text-muted-foreground">No active sites.</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <span className="text-[11.5px] font-medium text-muted-foreground">Period</span>
      <select
        value={shown ? "custom" : String(filter.fy)}
        onChange={(e) => {
          if (e.target.value === "custom") {
            // start from the last 6 months up to last month
            const now = new Date();
            const last = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
            setRange(addMonth(last, -6), addMonth(last, -1));
          } else {
            setDraft(null);
            setFilter({ ...filter, fy: Number(e.target.value), range: null });
          }
        }}
        aria-label="Period"
        className="h-8 rounded-md border border-input bg-background px-2"
      >
        {fys.map((y) => (
          <option key={y} value={y}>
            {fyLabel(y)} (Apr {y} – Mar {y + 1})
          </option>
        ))}
        <option value="custom">Custom range…</option>
      </select>
      {shown && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] text-muted-foreground">From</span>
          <input
            type="month"
            value={shown.from}
            max={shown.to || undefined}
            onChange={(e) => setRange(e.target.value, shown.to)}
            aria-label="From month"
            className="h-8 rounded-md border border-input bg-background px-2"
          />
          <span className="text-[11.5px] text-muted-foreground">To</span>
          <input
            type="month"
            value={shown.to}
            min={shown.from || undefined}
            onChange={(e) => setRange(shown.from, e.target.value)}
            aria-label="To month"
            className="h-8 rounded-md border border-input bg-background px-2"
          />
          {draftError && (
            <span role="alert" className="text-[11.5px] text-destructive">
              {draftError}
            </span>
          )}
          <span className="sr-only">At most {MAX_RANGE_MONTHS} months.</span>
        </span>
      )}
      {isFiltered(filter) && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-muted-foreground"
          onClick={() => setFilter({ ...filter, project: null, siteIds: [] })}
        >
          <X className="h-3.5 w-3.5" /> Clear
        </Button>
      )}
      <span className="ml-auto text-[11.5px] text-muted-foreground">
        Showing {inScope.length} of {active.length} active site(s) · {timeframe.label}
      </span>
    </div>
  );
}
