import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "../Segmented";
import { useEsg } from "../primitives";
import { DataBookPanel } from "./DataBookPanel";
import { RegistersPanel } from "./RegistersPanel";
import { InspectionsPanel } from "./InspectionsPanel";
import { FactorsPanel } from "./FactorsPanel";
import { ImportPanel } from "./ImportPanel";
import { OverviewPanel } from "./overview/OverviewPanel";
import { SeTrackerPanel } from "./SeTrackerPanel";
import { TrainingPanel } from "./TrainingPanel";
import { BiannualPanel } from "./BiannualPanel";

/**
 * Monitoring (flow points 6A · 6B) — per site / depot, after implementation:
 *   Data book    monthly vehicles, km, kWh, passengers, water → diesel saved,
 *                CO2 avoided, NOx/SO2/PM, trees, Scope-2 CO2 (derived)
 *   Registers    waste, hazardous material, grievance, accident & incident,
 *                PPE, first aid, fire extinguisher, stakeholder engagement
 *   Inspections  monthly site EHS checklist; a failed item becomes a
 *                monitoring finding in the risk register
 *   Factors      the emission factors the data book uses
 * The "risk reduced?" review (Lifecycle → site) needs an inspection and a
 * submitted month after implementation.
 */
type View =
  | "overview"
  | "book"
  | "registers"
  | "inspections"
  | "training"
  | "biannual"
  | "se"
  | "factors"
  | "import";
const VIEWS: View[] = [
  "overview",
  "book",
  "registers",
  "inspections",
  "training",
  "biannual",
  "se",
  "factors",
  "import",
];

export function MonitoringTab({ initialSub }: { initialSub?: string }) {
  const { sites, filter, scopedSites } = useEsg();
  // ?sub=<view> or ?sub=<view>:<siteId> (deep link from a site's lifecycle drawer)
  // ?sub=<view>:<siteId>:<register> — the register opens a given register
  const [v0, s0, r0] = (initialSub ?? "").split(":");
  const [view, setView] = useState<View>(VIEWS.includes(v0 as View) ? (v0 as View) : "overview");
  // A deep-linked site stays reachable even when the ESG filter would hide it.
  const [linkedId, setLinkedId] = useState<string | null>(s0 || null);
  const active = useMemo(() => {
    const linked =
      linkedId && !scopedSites.some((s) => s.id === linkedId)
        ? sites.state.sites.find((s) => s.id === linkedId && s.active)
        : undefined;
    return (linked ? [...scopedSites, linked] : scopedSites)
      .slice()
      .sort(
        (a, b) =>
          (a.companyName ?? "").localeCompare(b.companyName ?? "") || a.name.localeCompare(b.name),
      );
  }, [sites.state.sites, scopedSites, linkedId]);
  const [siteId, setSiteId] = useState<string>(s0 || "all");
  const site = active.find((s) => s.id === siteId) ?? null;

  // When the ESG filter changes: drop the deep-linked site, keep the chosen
  // site only if it is still in scope, and preselect a lone site.
  const filterKey = `${filter.project ?? ""}|${filter.siteIds.join(",")}`;
  const lastKey = useRef(filterKey);
  useEffect(() => {
    if (lastKey.current === filterKey) return;
    lastKey.current = filterKey;
    setLinkedId(null);
    setSiteId((cur) =>
      scopedSites.length === 1
        ? scopedSites[0].id
        : scopedSites.some((s) => s.id === cur)
          ? cur
          : "all",
    );
  }, [filterKey, scopedSites]);
  // Exactly one site in scope (and nothing chosen yet): open it directly.
  useEffect(() => {
    if (siteId === "all" && scopedSites.length === 1 && !linkedId) setSiteId(scopedSites[0].id);
  }, [siteId, scopedSites, linkedId]);

  const picker = (
    <select
      value={site ? site.id : "all"}
      onChange={(e) => setSiteId(e.target.value)}
      aria-label="Site / depot"
      className="h-8 min-w-[220px] rounded-md border border-input bg-background px-2 text-[12.5px]"
    >
      {active.length > 1 && (
        <option value="all">
          {filter.project || filter.siteIds.length
            ? `Chosen sites together (${active.length}) · roll-up`
            : `All sites together (${active.length}) · roll-up`}
        </option>
      )}
      {active.map((s) => (
        <option key={s.id} value={s.id}>
          {s.companyName ? `${s.companyName} · ` : ""}
          {s.name}
        </option>
      ))}
    </select>
  );
  const noSites = !sites.loading && active.length === 0 && view !== "factors";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">Monitoring</h2>
          <p className="text-[12px] text-muted-foreground">
            {view === "overview"
              ? "Meta Data overview — environment and social performance from the data book, registers, inspections and the Data portal."
              : view === "book"
                ? "6B · Monthly data book per site / depot — figures entered at month end; emissions avoided are calculated."
                : view === "registers"
                  ? "6B · Site registers — waste, hazardous material, grievances, incidents, PPE, first aid, fire checks, stakeholders."
                  : view === "training"
                    ? "Training per branch — sessions, participants and person-hours (feed the Data portal)."
                    : view === "biannual"
                      ? "Biannual monitoring — six-monthly E&S review of each branch; failed checks go to the risk register."
                      : view === "se"
                        ? "Annual stakeholder engagement tracker: planned vs completed per month (Annual SE Tracker sheet)."
                        : view === "inspections"
                          ? "6A · Monthly site EHS inspection — a failed check goes to the risk register as a monitoring finding."
                          : view === "import"
                            ? "Import a site's Meta Data Excel (Environment or Social) — every import is logged with who, when and the file, and can be undone."
                            : "Factors used to calculate diesel saved, CO₂ avoided, NOx / SO₂ / PM, trees and Scope-2 CO₂."}
          </p>
        </div>
        <Segmented<View>
          ariaLabel="Monitoring view"
          value={view}
          onChange={setView}
          options={[
            { key: "overview", label: "Overview" },
            { key: "book", label: "Data book · Env" },
            { key: "registers", label: "Registers" },
            { key: "inspections", label: "Inspections · OH&S" },
            { key: "training", label: "Training" },
            { key: "biannual", label: "Biannual review" },
            { key: "se", label: "SE tracker" },
            { key: "factors", label: "Factors" },
            { key: "import", label: "Import" },
          ]}
        />
      </div>

      {noSites && (
        <p className="text-[12.5px] text-muted-foreground">
          No active sites in the chosen project / sites. Change the filter above.
        </p>
      )}

      {!noSites && view !== "factors" && view !== "import" && view !== "overview" && (
        <div className="flex flex-wrap items-center gap-2">{picker}</div>
      )}

      {!noSites && view === "overview" && <OverviewPanel sites={active} />}
      {!noSites && view === "book" && (
        <DataBookPanel site={site} sites={active} onPickSite={setSiteId} />
      )}
      {!noSites && view === "registers" && (
        <RegistersPanel site={site} sites={active} initialRegister={r0 || undefined} />
      )}
      {!noSites && view === "inspections" && <InspectionsPanel site={site} sites={active} />}
      {!noSites && view === "se" && <SeTrackerPanel site={site} sites={active} />}
      {!noSites && view === "training" && (
        <TrainingPanel site={site} sites={active} initialBranch={r0 || undefined} />
      )}
      {!noSites && view === "biannual" && (
        <BiannualPanel site={site} sites={active} initialBranch={r0 || undefined} />
      )}
      {view === "factors" && <FactorsPanel />}
      {!noSites && view === "import" && <ImportPanel sites={active} />}
    </div>
  );
}
