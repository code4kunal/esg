import { useMemo, useRef, useState, type ReactNode } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useActions } from "@/lib/esg-actions";
import { useFindings } from "@/lib/esg-findings";
import { fmtNum, useDataBook, useEvents, useInspections } from "@/lib/esg-site-monitoring";
import { companiesInEsg } from "@/lib/esg-sites";
import { PanelCard, useEsg } from "../primitives";
import { DataSourceNotice } from "../sites/SitesTab";
import { useLifecycleRows } from "../lifecycle/useLifecycleRows";
import {
  buildSiteReport,
  complianceLines,
  exportReportXlsx,
  printElement,
  type SiteReport,
} from "./report-data";

/**
 * Reports (flow step 7): an ESG status report for all sites or one site —
 * compliance register (verified documents only count as in force), lifecycle,
 * risk category and reviews, and ESAP/ESMP actions. View, print to PDF, or
 * export to Excel. Includes monitoring (6A inspections, 6B data book & registers).
 */
export function StatusReportTab() {
  const { sites } = useEsg();
  const { state } = sites;
  const lc = useLifecycleRows();
  const actions = useActions(null);
  const findings = useFindings(null);
  const book = useDataBook(null);
  const events = useEvents(null);
  const inspections = useInspections(null);
  const [scope, setScope] = useState<string>("all");
  const printRef = useRef<HTMLDivElement>(null);

  const active = useMemo(
    () => state.sites.filter((s) => s.active).sort((a, b) => a.name.localeCompare(b.name)),
    [state.sites],
  );
  const typeById = useMemo(
    () => new Map(state.siteTypes.map((t) => [t.id, t.key ?? t.label.toLowerCase()])),
    [state.siteTypes],
  );

  const reports: SiteReport[] = useMemo(() => {
    const rowBySite = new Map(lc.rows.map((r) => [r.site.id, r]));
    return active
      .filter((s) => scope === "all" || s.id === scope)
      .map((s) =>
        buildSiteReport(
          s,
          sites.siteViews(s.id),
          rowBySite.get(s.id),
          actions.actions,
          typeById.get(s.siteTypeId) ?? "brownfield",
          findings.findings,
          { months: book.months, events: events.events, inspections: inspections.inspections },
          state,
        ),
      );
  }, [
    active,
    scope,
    sites,
    lc.rows,
    actions.actions,
    typeById,
    findings.findings,
    book.months,
    events.events,
    inspections.inspections,
    state,
  ]);

  const companies = useMemo(() => {
    const ids =
      scope === "all"
        ? companiesInEsg(state)
        : companiesInEsg(state).filter((c) => reports.some((r) => r.site.entityId === c.id));
    return ids
      .map((c) => ({ name: c.name, lines: complianceLines(sites.companyViews(c.id), state) }))
      .filter((c) => c.lines.length);
  }, [scope, state, sites, reports]);

  const today = new Date();
  const stamp = today.toISOString().slice(0, 10);
  const title =
    scope === "all"
      ? "ESG status report — all sites"
      : `ESG status report — ${reports[0]?.site.name ?? ""}`;
  const fileBase = `ESG-status-${scope === "all" ? "all-sites" : (reports[0]?.site.name ?? "site").replace(/[^\w-]+/g, "-")}-${stamp}`;

  const totals = reports.reduce(
    (t, r) => ({
      done: t.done + r.compliance.done,
      total: t.total + r.compliance.total,
      needs: t.needs + r.compliance.needsAction,
      open: t.open + r.actions.open,
      overdue: t.overdue + r.actions.overdue,
    }),
    { done: 0, total: 0, needs: 0, open: 0, overdue: 0 },
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">Reports</h2>
          <p className="text-[12px] text-muted-foreground">
            ESG status report — compliance, lifecycle, risk and plan actions. Print to PDF or export
            to Excel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger className="h-9 w-[220px] text-[12.5px]" aria-label="Report scope">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sites</SelectItem>
              {active.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            className="h-9"
            disabled={!reports.length}
            onClick={() => {
              exportReportXlsx(fileBase, reports, companies);
              toast.success("Excel report downloaded", { description: `${fileBase}.xlsx` });
            }}
          >
            <FileSpreadsheet className="mr-1.5 h-4 w-4" /> Excel
          </Button>
          <Button
            size="sm"
            className="h-9"
            disabled={!reports.length}
            onClick={() => {
              if (printRef.current && !printElement(printRef.current, title))
                toast.error("Allow pop-ups for this site to print the report.");
            }}
          >
            <Printer className="mr-1.5 h-4 w-4" /> Print / PDF
          </Button>
        </div>
      </div>

      <DataSourceNotice />
      {(lc.error || actions.error) && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12px]">
          Part of the report could not be loaded: {lc.error || actions.error}
        </p>
      )}

      {reports.length === 0 ? (
        <PanelCard>
          <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
            No sites yet — onboard one in Sites.
          </p>
        </PanelCard>
      ) : (
        <PanelCard>
          <div ref={printRef} className="space-y-6 px-5 py-5 text-[12px]">
            <header className="border-b border-border/60 pb-3">
              <h1 className="text-[18px] font-semibold">{title}</h1>
              <p className="text-muted-foreground">
                As of{" "}
                {today.toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}{" "}
                · {reports.length} site{reports.length === 1 ? "" : "s"} · compliance{" "}
                {totals.total ? Math.round((totals.done / totals.total) * 100) : 0}% ({totals.done}{" "}
                of {totals.total} items in force) · {totals.needs} need action · {totals.open} open
                plan action{totals.open === 1 ? "" : "s"}
                {totals.overdue ? ` (${totals.overdue} overdue)` : ""}
              </p>
            </header>

            {/* summary */}
            <section>
              <H>Summary</H>
              <Table
                head={[
                  "Site",
                  "Type",
                  "Compliance",
                  "Needs action",
                  "Lifecycle step",
                  "Risk",
                  "Plan actions",
                ]}
                rows={reports.map((r) => [
                  <b key="n">{r.site.name}</b>,
                  <span key="t" className="capitalize">
                    {r.type}
                  </span>,
                  `${r.compliance.pct}% (${r.compliance.done}/${r.compliance.total})`,
                  <span
                    key="na"
                    className={r.compliance.needsAction ? "text-destructive" : undefined}
                  >
                    {r.compliance.needsAction}
                  </span>,
                  <span key="l" className={r.lifecycle.overdue ? "text-destructive" : undefined}>
                    {r.lifecycle.now}
                    {r.lifecycle.overdue ? " (overdue)" : ""}
                  </span>,
                  r.lifecycle.risk,
                  `${r.actions.open} open${r.actions.overdue ? ` · ${r.actions.overdue} overdue` : ""} · ${r.actions.closed} closed`,
                ])}
              />
            </section>

            {reports.map((r) => (
              <article key={r.site.id} className="space-y-3 border-t border-border/60 pt-4">
                <h2 className="text-[15px] font-semibold">
                  {r.site.name}{" "}
                  <span className="text-[12px] font-normal capitalize text-muted-foreground">
                    · {r.type}
                    {r.site.companyName ? ` · ${r.site.companyName}` : ""}
                  </span>
                </h2>

                <section>
                  <H>
                    E&S lifecycle · screening {r.lifecycle.screening} · risk {r.lifecycle.risk}
                    {r.lifecycle.suggested && r.lifecycle.suggested !== r.lifecycle.risk
                      ? ` (findings suggest ${r.lifecycle.suggested})`
                      : ""}
                  </H>
                  <Table
                    head={["Step", "Status", "Completed", "By", "Report"]}
                    rows={r.lifecycle.steps.map((s) => [
                      s.step + (s.revision > 1 ? ` (rev ${s.revision})` : ""),
                      s.status,
                      s.completed,
                      s.by,
                      s.report,
                    ])}
                  />
                </section>

                <section>
                  <H>
                    Risk register · {r.risks.open} open gap{r.risks.open === 1 ? "" : "s"} ·{" "}
                    {r.risks.checked} checked adequate
                  </H>
                  {r.risks.lines.length ? (
                    <Table
                      head={[
                        "Finding",
                        "IFC PS",
                        "Type",
                        "Score",
                        "Mitigation",
                        "Actions",
                        "Status",
                      ]}
                      rows={r.risks.lines.map((l) => [
                        l.finding,
                        l.area,
                        l.type,
                        l.score,
                        l.mitigation,
                        l.actions,
                        l.status,
                      ])}
                    />
                  ) : (
                    <p className="text-muted-foreground">No gaps recorded.</p>
                  )}
                </section>

                <section>
                  <H>
                    Monitoring · {r.monitoring.fy} · {r.monitoring.submitted} month
                    {r.monitoring.submitted === 1 ? "" : "s"} submitted
                  </H>
                  {r.monitoring.submitted ? (
                    <Table
                      head={[
                        "Run km",
                        "Energy kWh",
                        "Passengers",
                        "Diesel saved L",
                        "CO₂ avoided t",
                        "CO₂ emitted t",
                        "Net CO₂ t",
                        "Trees",
                      ]}
                      rows={[
                        [
                          fmtNum(r.monitoring.totals.runKm),
                          fmtNum(r.monitoring.totals.energyKwh),
                          fmtNum(r.monitoring.totals.passengerCount),
                          fmtNum(r.monitoring.totals.dieselSavedLitres),
                          fmtNum(r.monitoring.totals.co2AvoidedT, 2),
                          fmtNum(r.monitoring.totals.co2EmittedT, 2),
                          fmtNum(r.monitoring.totals.netCo2T, 2),
                          fmtNum(r.monitoring.totals.treesEquivalent),
                        ],
                      ]}
                    />
                  ) : (
                    <p className="text-muted-foreground">No data-book month submitted this FY.</p>
                  )}
                  <p className="mt-1.5 text-[12px] text-muted-foreground">
                    EHS inspections: {r.monitoring.inspections.length}
                    {r.monitoring.lastInspection
                      ? ` · last ${r.monitoring.lastInspection} · ${r.monitoring.failedChecks} failed check(s) in total`
                      : ""}
                    {" · "}open grievances / incidents: {r.monitoring.openTracked} · register
                    entries: {r.monitoring.events.length}
                  </p>
                </section>

                {r.lifecycle.reviews.length > 0 && (
                  <section>
                    <H>Risk reviews</H>
                    <Table
                      head={["Date", "Category", "Result", "By", "Notes"]}
                      rows={r.lifecycle.reviews.map((v) => [
                        v.date,
                        `${v.from} → ${v.to}`,
                        v.result,
                        v.by,
                        v.notes,
                      ])}
                    />
                  </section>
                )}

                <section>
                  <H>
                    Plan actions · {r.actions.open} open · {r.actions.closed} closed
                  </H>
                  {r.actions.lines.length ? (
                    <Table
                      head={["Action", "Area", "Owner", "Due", "Status", "Evidence / note"]}
                      rows={r.actions.lines.map((a) => [
                        a.title,
                        a.area,
                        a.owner,
                        a.due,
                        <span
                          key="s"
                          className={a.status.includes("overdue") ? "text-destructive" : undefined}
                        >
                          {a.status}
                        </span>,
                        a.evidence,
                      ])}
                    />
                  ) : (
                    <p className="text-muted-foreground">No ESAP / ESMP actions yet.</p>
                  )}
                </section>

                <section>
                  <H>Compliance register · {r.compliance.pct}% in force</H>
                  <Table
                    head={["Branch", "Compliance", "Authority", "Status", "Ref no", "Valid until"]}
                    rows={r.compliance.lines.map((l) => [
                      l.branch,
                      l.item,
                      l.authority,
                      l.status,
                      l.refNo,
                      l.validUntil,
                    ])}
                  />
                </section>
              </article>
            ))}

            {companies.length > 0 && (
              <article className="space-y-3 border-t border-border/60 pt-4">
                <h2 className="text-[15px] font-semibold">Company-level compliance</h2>
                {companies.map((c) => (
                  <section key={c.name}>
                    <H>{c.name}</H>
                    <Table
                      head={[
                        "Branch",
                        "Compliance",
                        "Authority",
                        "Status",
                        "Ref no",
                        "Valid until",
                      ]}
                      rows={c.lines.map((l) => [
                        l.branch,
                        l.item,
                        l.authority,
                        l.status,
                        l.refNo,
                        l.validUntil,
                      ])}
                    />
                  </section>
                ))}
              </article>
            )}

            <p className="border-t border-border/60 pt-3 text-[11px] text-muted-foreground">
              Only verified documents count as in force. Monitoring figures (vehicle km and energy,
              CO₂ avoided, water, waste, safety) will be added once the monitoring format is final.
            </p>
          </div>
        </PanelCard>
      )}
    </div>
  );
}

function H({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-[12px]">
        <thead>
          <tr className="border-b border-border/70">
            {head.map((h) => (
              <th key={h} className="px-2 py-1.5 font-medium text-muted-foreground">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={cn("border-b border-border/40 align-top")}>
              {r.map((c, j) => (
                <td key={j} className="px-2 py-1.5">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
