import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Database, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import { defaultPeriod, periodLabel } from "@/lib/esg-monthly";
import {
  REPORTS,
  STATUS_META,
  dueDate,
  reportsOf,
  usePortal,
  type PortalSite,
  type PortalStatus,
} from "@/lib/esg-portal";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { LoadError } from "../monitoring/LoadError";
import { PortalEntrySheet } from "./PortalEntrySheet";
import { BulkMatrix, ByIndicator } from "./PortalViews";
import { Segmented } from "../Segmented";

type StatusFilter = PortalStatus | "not_started" | "all";

/** The twelve months of a financial year, April to March (YYYY-MM). */
function fyPeriods(fy: number): string[] {
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((i + 3) % 12) + 1;
    return `${i < 9 ? fy : fy + 1}-${String(m).padStart(2, "0")}`;
  });
}

/** The latest month of the FY that has ended, else April. */
function fyDefaultPeriod(fy: number): string {
  const last = defaultPeriod();
  const months = fyPeriods(fy);
  return months.includes(last) ? last : last > months[11] ? months[11] : months[0];
}

/**
 * ESG Data Portal — one centralized place to enter, track and approve ESG
 * indicators for every site and month (earlier screen: Project Regulatory
 * Compliance → ESG Data Portal). Approved months feed AMR, BRSR, GHG / Carbon
 * and Impact reports. ?sub=<YYYY-MM>:<siteId> opens a site's month.
 */
export function DataPortalTab({ initialSub }: { initialSub?: string }) {
  const { sites, filter, scopedSites } = useEsg();
  const [p0, s0] = (initialSub ?? "").split(":");
  // Months follow the FY in the ESG filter bar; a deep-linked month is kept
  // on first load even if it sits outside that FY.
  const [period, setPeriod] = useState(/^\d{4}-\d{2}$/.test(p0) ? p0 : fyDefaultPeriod(filter.fy));
  const lastFy = useRef(filter.fy);
  useEffect(() => {
    if (lastFy.current === filter.fy) return;
    lastFy.current = filter.fy;
    setPeriod(fyDefaultPeriod(filter.fy));
  }, [filter.fy]);
  // Months of the FY up to this month (future months can't be entered yet).
  const thisMonth = new Date().toISOString().slice(0, 7);
  const fyMonths = fyPeriods(filter.fy);
  const periods = fyMonths.filter((p) => p <= thisMonth).reverse();
  if (periods.length === 0) periods.push(fyMonths[0]);
  const periodOptions = periods.includes(period) ? periods : [period, ...periods];
  const api = usePortal(period);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"site" | "indicator" | "matrix">("site");
  const [open, setOpen] = useState<string | null>(s0 || null);
  // Every site (a deep-linked site opens even outside the filter) …
  const allById = useMemo(
    () => new Map(sites.state.sites.map((s) => [s.id, s])),
    [sites.state.sites],
  );
  // … but lists and totals only cover the sites inside the ESG filter.
  const siteById = useMemo(() => new Map(scopedSites.map((s) => [s.id, s])), [scopedSites]);
  const noSites = !sites.loading && scopedSites.length === 0;

  const rows = (api.data?.sites ?? []).filter((r) => siteById.has(r.siteId));
  const st = (r: PortalSite): StatusFilter => r.status ?? "not_started";
  const needle = q.trim().toLowerCase();
  const shown = rows
    .filter((r) => status === "all" || st(r) === status)
    .filter((r) => {
      const s = siteById.get(r.siteId);
      return (
        !needle ||
        [s?.name, s?.companyName, s?.projectName].some((v) => v?.toLowerCase().includes(needle))
      );
    })
    .sort(
      (a, b) =>
        STATUS_META[st(a) as keyof typeof STATUS_META].order -
          STATUS_META[st(b) as keyof typeof STATUS_META].order ||
        (siteById.get(a.siteId)?.name ?? "").localeCompare(siteById.get(b.siteId)?.name ?? ""),
    );

  const required = rows.reduce((n, r) => n + r.required, 0);
  const filled = rows.reduce((n, r) => n + r.filled, 0);
  const pct = required ? Math.round((filled / required) * 100) : 0;
  const counts = (k: StatusFilter) => rows.filter((r) => st(r) === k).length;
  const pending = rows.filter((r) => !r.status || r.status === "draft" || r.status === "returned");
  const inds = api.data?.indicators ?? [];
  const next = (() => {
    for (const r of [...pending].sort(
      (a, b) => Number(b.status === "returned") - Number(a.status === "returned"),
    )) {
      const miss = inds.find(
        (i) =>
          r.applicable.includes(i.id) &&
          i.source !== "register" &&
          i.source !== "inspection" &&
          r.values[i.id]?.value == null,
      );
      if (r.status === "returned" || miss)
        return {
          site: r.siteId,
          text: r.status === "returned" ? "Correct the returned month" : `Enter ${miss!.name}`,
        };
    }
    return null;
  })();
  const due = dueDate(period);
  const overdue = new Date().toISOString().slice(0, 10) > due;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight">
            <Database className="h-4 w-4 text-primary" /> ESG Data Portal
          </h2>
          <p className="text-[12px] text-muted-foreground">
            One centralized portal to enter, track and approve ESG indicators across all sites —
            approved months feed AMR, BRSR, GHG / Carbon and Impact reports.
          </p>
        </div>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          aria-label="Reporting period"
          className="h-9 rounded-md border border-input bg-background px-2 text-[12.5px]"
        >
          {periodOptions.map((p) => (
            <option key={p} value={p}>
              {periodLabel(p)}
            </option>
          ))}
        </select>
      </div>

      {noSites ? (
        <p className="text-[12.5px] text-muted-foreground">
          No active sites in the chosen project / sites. Change the filter above.
        </p>
      ) : api.error ? (
        <LoadError what="the data portal" error={api.error} retry={api.reload} />
      ) : api.loading && !api.data ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <PanelCard className="border-primary/30 bg-primary/5 p-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-primary">
                Next required action
              </p>
              {next ? (
                <>
                  <p className="mt-1 text-[13px] font-semibold">
                    {next.text} for {siteById.get(next.site)?.name} ({periodLabel(period)})
                  </p>
                  <Button size="sm" className="mt-2 h-7" onClick={() => setOpen(next.site)}>
                    Enter data now <ArrowRight className="ml-1 h-3.5 w-3.5" />
                  </Button>
                </>
              ) : (
                <p className="mt-1 text-[13px] font-semibold text-success">
                  Nothing pending for {periodLabel(period)}
                </p>
              )}
            </PanelCard>
            <PanelCard className="p-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                Data completeness
              </p>
              <p className="mt-1 text-[22px] font-semibold num">{pct}%</p>
              <p className="text-[11.5px] text-muted-foreground">
                {filled} / {required} required values · due {fmtDate(due)}
                {overdue && pending.length > 0 && (
                  <span className="text-destructive"> · overdue</span>
                )}
              </p>
              <div className="mt-1.5 h-1.5 rounded-full bg-muted">
                <div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
              </div>
            </PanelCard>
            <PanelCard className="p-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                Review status
              </p>
              <div className="mt-1.5 grid grid-cols-3 gap-y-1 text-[12px]">
                {(
                  ["not_started", "draft", "submitted", "reviewed", "approved", "returned"] as const
                )
                  .filter((k) => k !== "reviewed" || api.data?.twoStepReview)
                  .map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setStatus(status === k ? "all" : k)}
                      className={cn("text-left", status === k && "font-semibold underline")}
                    >
                      <span
                        className="num block text-[15px] font-semibold"
                        style={{ color: STATUS_META[k].color }}
                      >
                        {counts(k)}
                      </span>
                      <span className="text-muted-foreground">{STATUS_META[k].label}</span>
                    </button>
                  ))}
              </div>
            </PanelCard>
            <PanelCard className="p-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                Connected reports
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {REPORTS.map((r) => (
                  <span
                    key={r.key}
                    title={r.long}
                    className="rounded-full border border-border/70 px-2 py-0.5 text-[11.5px] font-medium"
                  >
                    {r.label}{" "}
                    <span className="num text-muted-foreground">
                      {inds.filter((i) => reportsOf(i).includes(r.key)).length}
                    </span>
                  </span>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Indicators per report · approved values only
                {api.data?.twoStepReview ? " · two-step review on" : ""}
              </p>
            </PanelCard>
          </div>

          <Segmented<"site" | "indicator" | "matrix">
            ariaLabel="Portal view"
            value={mode}
            onChange={setMode}
            options={[
              { key: "site", label: "By site" },
              { key: "indicator", label: "By indicator" },
              { key: "matrix", label: "Bulk site matrix" },
            ]}
          />
          {mode === "indicator" && api.data && (
            <ByIndicator data={api.data} sites={siteById} onOpen={setOpen} />
          )}
          {mode === "matrix" && api.data && (
            <BulkMatrix data={api.data} sites={siteById} api={api} />
          )}
          {mode === "site" && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-[260px]">
                  <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search site, company or project"
                    aria-label="Search sites"
                    className="h-8 pl-7 text-[12.5px]"
                  />
                </div>
                {status !== "all" && (
                  <button
                    type="button"
                    onClick={() => setStatus("all")}
                    className="rounded-full bg-primary/10 px-2.5 py-1 text-[12px] font-medium text-primary"
                  >
                    {STATUS_META[status].label} ✕
                  </button>
                )}
              </div>

              {shown.length === 0 ? (
                <PanelCard>
                  <EmptyState
                    icon={Database}
                    title={rows.length ? "No sites match" : "No sites yet"}
                    hint={
                      rows.length
                        ? undefined
                        : "Onboard sites in Sites — each gets a monthly entry here."
                    }
                  />
                </PanelCard>
              ) : (
                <PanelCard>
                  <table className="w-full text-[12.5px]">
                    <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-2">Site / project</th>
                        <th className="px-3 py-2">Completeness</th>
                        <th className="hidden px-3 py-2 md:table-cell">Last update</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => {
                        const s = siteById.get(r.siteId)!;
                        const p = r.required ? Math.round((r.filled / r.required) * 100) : 100;
                        const meta = STATUS_META[st(r) as keyof typeof STATUS_META];
                        return (
                          <tr
                            key={r.siteId}
                            className="cursor-pointer border-t border-border/50 hover:bg-muted/30"
                            onClick={() => setOpen(r.siteId)}
                          >
                            <td className="px-4 py-2">
                              <p className="font-semibold">{s.name}</p>
                              <p className="text-[11.5px] text-muted-foreground">
                                {[s.companyName, s.projectName].filter(Boolean).join(" · ")}
                              </p>
                            </td>
                            <td className="px-3 py-2">
                              <span className="num text-[12px]">
                                {r.filled}/{r.required}
                              </span>
                              <div className="mt-1 h-1.5 w-28 rounded-full bg-muted">
                                <div
                                  className={cn(
                                    "h-1.5 rounded-full",
                                    p === 100 ? "bg-success" : "bg-primary",
                                  )}
                                  style={{ width: `${p}%` }}
                                />
                              </div>
                            </td>
                            <td className="hidden px-3 py-2 text-[12px] text-muted-foreground md:table-cell">
                              {r.updatedAt
                                ? `${fmtDate(r.updatedAt.slice(0, 10))} · ${r.updatedByName ?? ""}`
                                : "—"}
                            </td>
                            <td className="px-3 py-2">
                              <span className="font-medium" style={{ color: meta.color }}>
                                {meta.label}
                              </span>
                              {r.selfApproved && (
                                <span className="ml-1 text-[11px] text-muted-foreground">
                                  (self-approved)
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <span className="inline-flex items-center gap-1 text-[12px] font-medium text-primary">
                                {!r.status || r.status === "draft" || r.status === "returned"
                                  ? "Enter data"
                                  : "View"}
                                <ChevronRight className="h-3.5 w-3.5" />
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </PanelCard>
              )}
            </>
          )}
        </>
      )}

      {api.data && open && allById.get(open) && (
        <PortalEntrySheet
          site={allById.get(open)!}
          period={period}
          data={api.data}
          row={api.data.sites.find((r) => r.siteId === open)}
          api={api}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
