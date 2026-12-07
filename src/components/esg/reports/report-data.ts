/**
 * ESG status report data (flow step 7 · Reporting) — built only from what the
 * system holds today: compliance (only VERIFIED documents count as in force),
 * the E&S lifecycle, risk category and reviews, and ESAP/ESMP actions.
 * monitoring (6A inspections, 6B data book & registers) for the current FY.
 *
 * One builder feeds the on-screen report, the Excel workbook and the print view.
 */
import * as XLSX from "xlsx";
import { fmtDate } from "@/lib/esg-data";
import { categoryLabel, daysOverdue, type PlanAction } from "@/lib/esg-actions";
import { RISK_META, STEP_KEYS, phaseLabel, stepMeta } from "@/lib/esg-lifecycle";
import {
  BRANCHES,
  STATUS_META,
  branchLabel,
  countStatuses,
  itemBranch,
  type Branch,
  type ComplianceView,
  type Site,
  type SitesState,
} from "@/lib/esg-sites";
import { kindLabel, type Finding } from "@/lib/esg-findings";
import type { LifecycleRow } from "../lifecycle/useLifecycleRows";
import {
  fyLabel,
  fyOf,
  periodLabel,
  registerMeta,
  sumMonths,
  type DataBookMonth,
  type Inspection,
  type SiteEvent,
} from "@/lib/esg-site-monitoring";

export type MonitoringInput = {
  months: DataBookMonth[];
  events: SiteEvent[];
  inspections: Inspection[];
};

export type MonthLine = {
  month: string;
  vehicles: number | string;
  km: number | string;
  kwh: number | string;
  passengers: number | string;
  water: number | string;
  diesel: number | string;
  co2Avoided: number | string;
  co2Emitted: number | string;
  netCo2: number | string;
  trees: number | string;
};

export type EventLine = {
  date: string;
  register: string;
  entry: string;
  quantity: string;
  person: string;
  details: string;
  action: string;
  state: string;
};

export type InspectionLine = {
  date: string;
  inspector: string;
  checked: number;
  failedChecks: number;
  high: number;
  observations: string;
};

const r2 = (v: number | null | undefined, dp = 2): number | string =>
  v == null ? "" : Math.round(v * 10 ** dp) / 10 ** dp;

export type ComplianceLine = {
  branch: string;
  item: string;
  authority: string;
  status: string;
  refNo: string;
  validUntil: string;
  verifiedOn: string;
};

export type StepLine = {
  step: string;
  status: string;
  completed: string;
  by: string;
  report: string;
  revision: number;
};

export type ActionLine = {
  title: string;
  area: string;
  owner: string;
  due: string;
  status: string;
  closed: string;
  evidence: string;
  revision: number;
};

export type RiskLine = {
  finding: string;
  area: string;
  type: string;
  score: number | string;
  mitigation: string;
  actions: string;
  status: string;
};

export type ReviewLine = {
  date: string;
  from: string;
  to: string;
  result: string;
  by: string;
  notes: string;
};

export type SiteReport = {
  site: Site;
  type: string;
  compliance: {
    pct: number;
    done: number;
    total: number;
    needsAction: number;
    lines: ComplianceLine[];
  };
  lifecycle: {
    now: string;
    overdue: boolean;
    risk: string;
    suggested: string;
    screening: string;
    steps: StepLine[];
    reviews: ReviewLine[];
  };
  risks: { open: number; checked: number; lines: RiskLine[] };
  actions: { open: number; overdue: number; closed: number; lines: ActionLine[] };
  monitoring: {
    fy: string;
    submitted: number;
    totals: Record<string, number>;
    months: MonthLine[];
    inspections: InspectionLine[];
    lastInspection: string;
    failedChecks: number;
    openTracked: number;
    events: EventLine[];
  };
};

const d = (iso?: string | null) => (iso ? fmtDate(iso.slice(0, 10)) : "");

/** Grouped by branch (Environment / Labour / OH&S / General), then status. */
export function complianceLines(
  views: ComplianceView[],
  state?: Pick<SitesState, "categories" | "subcategories">,
): ComplianceLine[] {
  const br = (v: ComplianceView): Branch => (state ? itemBranch(state, v.item) : "general");
  const bIdx = (v: ComplianceView) => BRANCHES.findIndex((b) => b.key === br(v));
  return [...views]
    .sort(
      (a, b) =>
        bIdx(a) - bIdx(b) ||
        STATUS_META[a.status].order - STATUS_META[b.status].order ||
        a.item.name.localeCompare(b.item.name),
    )
    .map((v) => ({
      branch: state ? branchLabel(br(v)) : "",
      item: v.item.name,
      authority: v.item.authority,
      status: STATUS_META[v.status].label,
      refNo: v.effective?.refNo ?? "",
      validUntil: v.effective
        ? v.effective.expiryDate
          ? d(v.effective.expiryDate)
          : "No expiry"
        : "",
      verifiedOn: d(v.effective?.reviewedAt),
    }));
}

export function buildSiteReport(
  site: Site,
  views: ComplianceView[],
  row: LifecycleRow | undefined,
  actions: PlanAction[],
  fallbackType: string,
  findings: Finding[] = [],
  mon: MonitoringInput = { months: [], events: [], inspections: [] },
  state?: Pick<SitesState, "categories" | "subcategories">,
): SiteReport {
  const c = countStatuses(views);
  const type = row?.type ?? fallbackType;
  const steps: StepLine[] = STEP_KEYS.map((k) => {
    const s = row?.data.steps[k];
    return {
      step: stepMeta(k, type).title,
      status: s ? (s.status === "done" ? "Done" : "In progress") : "Not started",
      completed: s?.status === "done" ? d(s.completedAt) : "",
      by: s?.status === "done" ? (s.completedByName ?? "") : "",
      report: s?.documentName ?? "",
      revision: s?.revision ?? 1,
    };
  });
  const reviews: ReviewLine[] = (row?.data.reviews ?? []).map((r) => ({
    date: d(r.reviewedAt),
    from: r.previousCategory,
    to: r.newCategory,
    result: r.reduced ? "Reduced" : "Not reduced — plan updated",
    by: r.reviewedByName ?? "",
    notes: r.notes,
  }));
  const mine = actions.filter((a) => a.siteId === site.id);
  const fy = fyOf(new Date().toISOString().slice(0, 7));
  const months = mon.months
    .filter((m) => m.siteId === site.id && m.status === "submitted" && fyOf(m.period) === fy)
    .sort((a, b) => a.period.localeCompare(b.period));
  const insp = mon.inspections.filter((i) => i.siteId === site.id);
  const evs = mon.events.filter((e) => e.siteId === site.id);
  return {
    site,
    type,
    compliance: {
      pct: c.total ? Math.round((c.done / c.total) * 100) : 0,
      done: c.done,
      total: c.total,
      needsAction: c.expired + c.missing + c.rejected,
      lines: complianceLines(views, state),
    },
    lifecycle: {
      now: row ? phaseLabel(row.view.phase, type) : "—",
      overdue: !!row?.view.overdue,
      risk: row?.data.riskCategory ? RISK_META[row.data.riskCategory].label : "Not set",
      suggested: row ? RISK_META[row.data.findings.suggestedCategory].label : "",
      screening:
        (
          { go: "Go", go_with_conditions: "Go with conditions", no_go: "No-Go" } as Record<
            string,
            string
          >
        )[row?.data.steps.screening?.decision ?? ""] ?? "Not decided",
      steps,
      reviews,
    },
    risks: (() => {
      const own = findings.filter((f) => f.siteId === site.id);
      const gaps = own.filter((f) => f.result === "gap");
      return {
        open: gaps.filter((f) => f.status === "open").length,
        checked: own.length - gaps.length,
        lines: gaps.map((f) => ({
          finding: f.title,
          area: f.psArea,
          type: kindLabel(f.kind),
          score: f.score ?? "",
          mitigation: f.mitigation ?? "",
          actions: f.actions.total ? `${f.actions.total} (${f.actions.open} open)` : "None",
          status: f.status === "open" ? "Open" : "Closed",
        })),
      };
    })(),
    monitoring: {
      fy: fyLabel(fy),
      submitted: months.length,
      totals: sumMonths(months),
      months: months.map((m) => ({
        month: periodLabel(m.period),
        vehicles: m.vehicleCount ?? "",
        km: m.runKm ?? "",
        kwh: m.energyKwh ?? "",
        passengers: m.passengerCount ?? "",
        water: m.waterLitres ?? "",
        diesel: r2(m.derived.dieselSavedLitres, 0),
        co2Avoided: r2(m.derived.co2AvoidedT),
        co2Emitted: r2(m.derived.co2EmittedT),
        netCo2: r2(m.derived.netCo2EmittedT),
        trees: r2(m.derived.treesEquivalent, 0),
      })),
      inspections: insp.map((i) => ({
        date: d(i.inspectedOn),
        inspector: i.inspectorName,
        checked: i.checked,
        failedChecks: i.failed,
        high: i.highRisk,
        observations: [
          ...i.checklist
            .filter((x) => x.result === "no")
            .map((x) => `${x.label}: ${x.remark ?? ""}`),
          i.observations ?? "",
        ]
          .filter(Boolean)
          .join("; "),
      })),
      lastInspection: insp[0] ? d(insp[0].inspectedOn) : "",
      failedChecks: insp.reduce((n, i) => n + i.failed, 0),
      openTracked: evs.filter((e) => e.status === "open").length,
      events: evs.map((e) => ({
        date: d(e.eventDate),
        register: registerMeta(e.register).label.split(" (")[0],
        entry: e.category,
        quantity: e.quantity != null ? `${e.quantity} ${e.unit ?? ""}`.trim() : "",
        person: e.person ?? "",
        details: e.description ?? "",
        action: e.actionTaken ?? "",
        state: e.status === "logged" ? "Logged" : e.status === "open" ? "Open" : "Closed",
      })),
    },
    actions: {
      open: mine.filter((a) => a.status === "open").length,
      overdue: mine.filter((a) => (daysOverdue(a) ?? 0) > 0).length,
      closed: mine.filter((a) => a.status === "done").length,
      lines: [...mine]
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .map((a) => ({
          title: a.title,
          area: categoryLabel(a.category),
          owner: a.ownerName,
          due: d(a.dueDate),
          status:
            a.status === "open"
              ? (daysOverdue(a) ?? 0) > 0
                ? `Open · ${daysOverdue(a)} days overdue`
                : "Open"
              : a.status === "done"
                ? "Closed"
                : "Dropped",
          closed: d(a.closedAt),
          evidence: a.evidenceName ?? a.closureNote ?? "",
          revision: a.planRevision,
        })),
    },
  };
}

/* --------------------------------- Excel ---------------------------------- */

export function exportReportXlsx(
  filename: string,
  reports: SiteReport[],
  companies: { name: string; lines: ComplianceLine[] }[],
) {
  const wb = XLSX.utils.book_new();
  const add = (name: string, rows: Record<string, string | number>[]) =>
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: "Nothing to report" }]),
      name.slice(0, 31),
    );

  add(
    "Summary",
    reports.map((r) => ({
      Site: r.site.name,
      Company: r.site.companyName ?? "",
      Type: r.type,
      "Legal %": r.compliance.pct,
      "Items in force": `${r.compliance.done} of ${r.compliance.total}`,
      "Needs action": r.compliance.needsAction,
      "Lifecycle step": r.lifecycle.now + (r.lifecycle.overdue ? " (overdue)" : ""),
      "Screening decision": r.lifecycle.screening,
      "Risk category": r.lifecycle.risk,
      "Suggested by findings": r.lifecycle.suggested,
      "Open gaps": r.risks.open,
      "Open actions": r.actions.open,
      "Overdue actions": r.actions.overdue,
      "Closed actions": r.actions.closed,
      "Last risk review": r.lifecycle.reviews[0]?.date ?? "",
      [`Months submitted (${r.monitoring.fy})`]: r.monitoring.submitted,
      "Run km": r2(r.monitoring.totals.runKm, 0),
      "Energy kWh": r2(r.monitoring.totals.energyKwh, 0),
      "Diesel saved L": r2(r.monitoring.totals.dieselSavedLitres, 0),
      "CO2 avoided t": r2(r.monitoring.totals.co2AvoidedT),
      "CO2 emitted t (Scope 2)": r2(r.monitoring.totals.co2EmittedT),
      "Net CO2 emitted t (Scope 2 - avoided)": r2(r.monitoring.totals.netCo2EmittedT),
      "Last EHS inspection": r.monitoring.lastInspection,
      "Open grievances / incidents": r.monitoring.openTracked,
    })),
  );
  add("Legal", [
    ...reports.flatMap((r) =>
      r.compliance.lines.map((l) => ({ "Site / company": r.site.name, ...cap(l) })),
    ),
    ...companies.flatMap((c) =>
      c.lines.map((l) => ({ "Site / company": `${c.name} (company)`, ...cap(l) })),
    ),
  ]);
  add(
    "Lifecycle",
    reports.flatMap((r) => r.lifecycle.steps.map((s) => ({ Site: r.site.name, ...cap(s) }))),
  );
  add(
    "Risk register",
    reports.flatMap((r) => r.risks.lines.map((l) => ({ Site: r.site.name, ...cap(l) }))),
  );
  add(
    "Risk reviews",
    reports.flatMap((r) => r.lifecycle.reviews.map((v) => ({ Site: r.site.name, ...cap(v) }))),
  );
  add(
    "Plan actions",
    reports.flatMap((r) => r.actions.lines.map((a) => ({ Site: r.site.name, ...cap(a) }))),
  );
  add(
    "Monitoring data book",
    reports.flatMap((r) => r.monitoring.months.map((m) => ({ Site: r.site.name, ...cap(m) }))),
  );
  add(
    "EHS inspections",
    reports.flatMap((r) => r.monitoring.inspections.map((i) => ({ Site: r.site.name, ...cap(i) }))),
  );
  add(
    "Registers",
    reports.flatMap((r) => r.monitoring.events.map((e) => ({ Site: r.site.name, ...cap(e) }))),
  );
  XLSX.writeFile(wb, filename.endsWith(".xlsx") ? filename : `${filename}.xlsx`);
}

const HEADERS: Record<string, string> = {
  branch: "Branch",
  item: "Legal",
  authority: "Authority",
  status: "Status",
  refNo: "Ref no",
  validUntil: "Valid until",
  verifiedOn: "Verified on",
  step: "Step",
  completed: "Completed",
  by: "By",
  report: "Report",
  revision: "Revision",
  date: "Date",
  from: "From",
  to: "To",
  result: "Result",
  notes: "Notes",
  title: "Action",
  area: "Area",
  owner: "Owner",
  due: "Due",
  closed: "Closed",
  evidence: "Evidence / note",
  finding: "Finding",
  type: "Type",
  score: "Score (L×S)",
  mitigation: "Mitigation",
  actions: "Actions",
  month: "Month",
  vehicles: "Vehicles",
  km: "Run km",
  kwh: "Energy kWh",
  passengers: "Passengers",
  water: "Water L",
  diesel: "Diesel saved L",
  co2Avoided: "CO2 avoided t",
  co2Emitted: "CO2 emitted t (Scope 2)",
  netCo2: "Net CO2 emitted t (Scope 2 - avoided)",
  trees: "Trees equivalent",
  inspector: "Inspector",
  checked: "Checks",
  failedChecks: "Failed",
  high: "High risk",
  observations: "Observations",
  register: "Register",
  entry: "Entry",
  quantity: "Quantity",
  person: "Person / vehicle",
  details: "Details",
  action: "Action / resolution",
  state: "Status",
};

function cap(o: Record<string, string | number>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [HEADERS[k] ?? k, v]));
}

/* --------------------------------- print ---------------------------------- */

/** Print one element on its own (app chrome excluded) — "Save as PDF" in the dialog. */
export function printElement(el: HTMLElement, title: string) {
  const w = window.open("", "_blank", "width=1100,height=800");
  if (!w) return false;
  const styles = [...document.querySelectorAll('style, link[rel="stylesheet"]')]
    .map((n) => n.outerHTML)
    .join("\n");
  w.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, "&lt;")}</title>${styles}
<style>body{background:#fff;padding:24px} @page{size:A4;margin:14mm} .no-print{display:none!important}
section{break-inside:avoid-page}</style></head><body>${el.outerHTML}</body></html>`,
  );
  w.document.close();
  let printed = false;
  const go = () => {
    if (printed) return;
    printed = true;
    w.focus();
    w.print();
  };
  w.onload = go;
  setTimeout(go, 1500); // some browsers skip onload for document.write

  return true;
}
