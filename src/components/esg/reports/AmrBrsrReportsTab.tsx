import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Download, History, Loader2, Pencil, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  REPORT_META,
  completeFigures,
  currentFy,
  downloadMonthly,
  downloadReport,
  fmtFigure,
  fyLabel,
  getPreview,
  listRuns,
  type Override,
  type ReportField,
  type ReportKind,
  type ReportPreview,
  type ReportRun,
} from "@/lib/esg-reports";
import { PanelCard, useEsg } from "../primitives";
import { Segmented } from "../Segmented";
import { isFiltered } from "@/lib/esg-filter";
import { DataSourceNotice } from "../sites/SitesTab";
import { MonthlyReportView } from "./MonthlyReportView";
import { Coverage } from "./ReportCoverageCard";

type View = ReportKind | "monthly";

const MONTHLY_META = {
  title: "Month-wise figures",
  note: "The same figures the AMR and BRSR use, month by month for the chosen FY or custom range, with the total. Download it as Excel; the AMR and BRSR files themselves stay annual.",
};

/**
 * Reports: the AMR and the BRSR, filled from the system in the highlighted
 * cells of the user's own templates. Pick the report, FY and sites, check the
 * figures (change one with a reason if needed), download, and fill the rest of
 * the file by hand. Every download is logged.
 */
export function AmrBrsrReportsTab() {
  // Period and sites come from the ESG-wide filter bar above the tabs. The AMR
  // and BRSR are annual returns, so they use the FY (with a custom range: the
  // FY of its first month); Month-wise follows the custom range itself.
  const { filter, scopedSites, timeframe } = useEsg();
  const fy = timeframe.fy;
  const narrowed = isFiltered(filter);
  const siteIds = useMemo(
    () => (narrowed ? scopedSites.map((s) => s.id) : []), // empty = all active sites
    [narrowed, scopedSites],
  );
  const noSites = narrowed && siteIds.length === 0;
  const [view, setView] = useState<View>("amr");
  const kind: ReportKind = view === "monthly" ? "amr" : view;
  const monthly = view === "monthly";
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [downloading, setDownloading] = useState(false);
  const [runs, setRuns] = useState<ReportRun[] | null>(null);

  const siteKey = siteIds.join(",");
  useEffect(() => {
    if (monthly || noSites) return;
    let live = true;
    setLoading(true);
    setError(null);
    setOverrides({});
    getPreview(kind, fy, siteKey ? siteKey.split(",") : [])
      .then((p) => live && setPreview(p))
      .catch((e) => {
        if (!live) return;
        setPreview(null);
        setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [kind, fy, siteKey, monthly, noSites]);

  const loadRuns = useCallback(async () => {
    try {
      setRuns((await listRuns()).runs);
    } catch {
      setRuns([]);
    }
  }, []);
  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const values = useMemo(() => {
    if (!preview) return null;
    const apply = (base: Record<string, number>, prefix: string) => {
      const b = { ...base };
      for (const [k, o] of Object.entries(overrides)) {
        if (prefix ? k.startsWith(prefix) : !k.includes(".")) b[k.slice(prefix.length)] = o.value;
      }
      return completeFigures(b, preview.factors);
    };
    return {
      current: apply(preview.current.values, ""),
      previous: preview.previous ? apply(preview.previous.values, "prev.") : null,
    };
  }, [preview, overrides]);

  const download = async () => {
    setDownloading(true);
    try {
      if (monthly) {
        const file = await downloadMonthly(timeframe, siteIds);
        toast.success("Month-wise figures downloaded", { description: file });
        return;
      }
      const name = await downloadReport(kind, fy, siteIds, overrides);
      toast.success(`${kind.toUpperCase()} downloaded`, {
        description: `${name} — the highlighted cells are filled; fill the rest by hand.`,
      });
      await loadRuns();
    } catch (e) {
      toast.error("Could not make the report", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setDownloading(false);
    }
  };

  const meta = monthly ? { ...MONTHLY_META, template: "" } : REPORT_META[kind];
  const fields = (preview?.fields ?? []).filter((f) => f.where);

  return (
    <div className="space-y-4">
      <DataSourceNotice />
      <PanelCard className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<View>
            ariaLabel="Report"
            value={view}
            onChange={setView}
            options={[
              { key: "amr", label: "AMR (IFC)" },
              { key: "brsr", label: "BRSR" },
              { key: "monthly", label: "Month-wise" },
            ]}
          />
          <Button
            size="sm"
            className="ml-auto h-8 gap-1.5"
            onClick={() => void download()}
            disabled={noSites || (monthly ? downloading : !preview || loading || downloading)}
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Download{" "}
            {monthly ? "month-wise (.xlsx)" : kind === "amr" ? "AMR (.xlsx)" : "BRSR (.docx)"}
          </Button>
        </div>
        <div>
          <h2 className="text-[14px] font-semibold">{meta.title}</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {meta.template && <>Template: {meta.template}. </>}
            {meta.note}
          </p>
          {timeframe.custom && !monthly && (
            <p className="mt-1.5 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-[12px]">
              The {kind.toUpperCase()} is an annual report, so it uses <b>{fyLabel(fy)}</b> — the
              financial year your custom range ({timeframe.label}) starts in. Switch to{" "}
              <b>Month-wise</b> for figures over exactly that range.
            </p>
          )}
        </div>
      </PanelCard>

      {noSites ? (
        <PanelCard className="p-4 text-[12.5px] text-muted-foreground">
          No active sites in the chosen project / sites. Change the filter above.
        </PanelCard>
      ) : monthly ? (
        <MonthlyReportView window={timeframe} siteIds={siteIds} />
      ) : error ? (
        <PanelCard className="p-4 text-[12.5px] text-destructive">{error}</PanelCard>
      ) : !preview || !values ? (
        <PanelCard className="flex items-center gap-2 p-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Working out the figures…
        </PanelCard>
      ) : (
        <>
          <Coverage label={preview.current.label} c={preview.current.coverage} loading={loading} />
          {preview.previous && (
            <Coverage label={preview.previous.label} c={preview.previous.coverage} compact />
          )}
          <PanelCard className="p-0">
            <div className="flex flex-wrap items-baseline gap-2 border-b px-4 py-3">
              <h3 className="text-[13.5px] font-semibold">Figures going into the report</h3>
              <span className="text-[12px] text-muted-foreground">
                Check them before downloading. Change one only with a reason; totals follow.
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-muted/40 text-left text-[11.5px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Figure</th>
                    <th className="px-3 py-2 font-medium">Goes to</th>
                    <th className="px-3 py-2 text-right font-medium">{preview.current.label}</th>
                    {preview.previous && (
                      <th className="px-3 py-2 text-right font-medium">{preview.previous.label}</th>
                    )}
                    <th className="px-3 py-2 font-medium">Where it comes from</th>
                  </tr>
                </thead>
                <tbody>
                  {fields.map((f) => (
                    <tr key={f.key} className="border-t align-top">
                      <td className="px-4 py-2">
                        <span className="font-medium">{f.label}</span>
                        <span className="ml-1 text-muted-foreground">({f.unit})</span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{f.where}</td>
                      <td className="px-3 py-2 text-right">
                        <FigureCell
                          field={f}
                          value={values.current[f.key]}
                          computed={preview.current.values[f.key]}
                          override={overrides[f.key]}
                          onSet={(o) =>
                            setOverrides((p) => {
                              const n = { ...p };
                              if (o) n[f.key] = o;
                              else delete n[f.key];
                              return n;
                            })
                          }
                        />
                      </td>
                      {preview.previous && values.previous && (
                        <td className="px-3 py-2 text-right">
                          <FigureCell
                            field={f}
                            value={values.previous[f.key]}
                            computed={preview.previous.values[f.key]}
                            override={overrides[`prev.${f.key}`]}
                            onSet={(o) =>
                              setOverrides((p) => {
                                const n = { ...p };
                                if (o) n[`prev.${f.key}`] = o;
                                else delete n[`prev.${f.key}`];
                                return n;
                              })
                            }
                          />
                        </td>
                      )}
                      <td className="px-3 py-2 text-[11.5px] text-muted-foreground">{f.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </>
      )}

      <RunLog runs={runs} />
    </div>
  );
}

function FigureCell({
  field,
  value,
  computed,
  override,
  onSet,
}: {
  field: ReportField;
  value: number | undefined;
  computed: number | undefined;
  override?: Override;
  onSet: (o: Override | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const num = Number(draft.replace(/,/g, ""));
  const valid =
    draft.trim() !== "" && Number.isFinite(num) && num >= 0 && reason.trim().length >= 3;

  if (editing) {
    return (
      <div className="ml-auto flex w-56 flex-col gap-1.5 text-left">
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`New value (${field.unit})`}
          className="h-7 text-[12px]"
          inputMode="decimal"
        />
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Reason (kept in the log)"
          className="h-7 text-[12px]"
        />
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => setEditing(false)}>
            <X className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            className="h-6 px-2 text-[11.5px]"
            disabled={!valid}
            onClick={() => {
              onSet({ value: num, reason: reason.trim() });
              setEditing(false);
            }}
          >
            Use this value
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-end gap-1.5">
      <span className={cn("tabular-nums", override && "font-semibold text-primary")}>
        {fmtFigure(value, field.unit)}
      </span>
      {override && (
        <span
          className="text-[11px] text-muted-foreground"
          title={`Changed from ${fmtFigure(computed, field.unit)} — ${override.reason}`}
        >
          (was {fmtFigure(computed, field.unit)})
        </span>
      )}
      {field.editable &&
        (override ? (
          <button
            type="button"
            aria-label={`Put back the system value for ${field.label}`}
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => onSet(null)}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Change ${field.label}`}
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => {
              setDraft(value != null ? String(Math.round(value * 1000) / 1000) : "");
              setReason("");
              setEditing(true);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        ))}
    </div>
  );
}

function RunLog({ runs }: { runs: ReportRun[] | null }) {
  return (
    <PanelCard className="p-0">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <History className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-[13.5px] font-semibold">Download log</h3>
        <span className="text-[12px] text-muted-foreground">
          Who made which report, when, and any figure they changed
        </span>
      </div>
      {runs == null ? (
        <p className="flex items-center gap-2 px-4 py-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : runs.length === 0 ? (
        <p className="px-4 py-6 text-[12.5px] text-muted-foreground">No reports downloaded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted/40 text-left text-[11.5px] text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Who</th>
                <th className="px-3 py-2 font-medium">Report</th>
                <th className="px-3 py-2 font-medium">FY</th>
                <th className="px-3 py-2 font-medium">Sites</th>
                <th className="px-3 py-2 font-medium">Changed figures</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const changed = Object.entries(r.overrides ?? {});
                return (
                  <tr key={r.id} className="border-t align-top">
                    <td className="whitespace-nowrap px-4 py-2">
                      {new Date(r.createdAt).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                    <td className="px-3 py-2">{r.generatedByName || "—"}</td>
                    <td className="px-3 py-2 font-medium">{r.kind.toUpperCase()}</td>
                    <td className="whitespace-nowrap px-3 py-2">{r.fyLabel}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {r.siteNames.length > 3
                        ? `${r.siteNames.length} sites`
                        : r.siteNames.join(", ")}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {changed.length === 0
                        ? "None — all from the system"
                        : changed.map(([k, o]) => `${k} = ${o.value} (${o.reason})`).join("; ")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </PanelCard>
  );
}
