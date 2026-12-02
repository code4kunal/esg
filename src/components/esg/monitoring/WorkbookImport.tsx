import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/esg-sites";
import { parseDataBook, type ParsedSheet, type ParsedWorkbook } from "@/lib/esg-databook-import";
import {
  REGION_LABEL,
  TIER_LABEL,
  VEHICLE_TYPE_LABEL,
  periodLabel,
  useMonitoringSettings,
  useProfiles,
} from "@/lib/esg-site-monitoring";
import { postSiteImport } from "@/lib/esg-meta-import";
import { uploadFile } from "@/lib/esg-files";
import { PanelCard } from "../primitives";

type Plan = { siteId: string; saveProfile: boolean };
type ImportResult = { added: number; updated: number; skipped: number };
type Outcome = { ok: true; r: ImportResult } | { ok: false; error: string };

/**
 * Monitoring → Import: load the TMPL-ESG workbook, match each project sheet to
 * an ESG site / depot, preview, then import every month as submitted. The
 * project details (segment, vehicle type, state, tier, grid region, assumed
 * kWh) come from the workbook's "Emission Factors" mapping.
 */
export function WorkbookImport({ sites, onDone }: { sites: Site[]; onDone: () => void }) {
  const profiles = useProfiles();
  const settings = useMonitoringSettings();
  const input = useRef<HTMLInputElement>(null);
  const [book, setBook] = useState<ParsedWorkbook | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState<"parse" | "import" | null>(null);
  const [outcome, setOutcome] = useState<Record<string, Outcome>>({});

  const autoMatch = (s: ParsedSheet): string => {
    const code = s.code.toLowerCase();
    const byCode = profiles.profiles.find((p) => p.dataBookCode?.toLowerCase() === code);
    if (byCode) return byCode.siteId;
    const words = s.title.toLowerCase().split(/\s+/).slice(0, 2).join(" ");
    const hit = sites.find((x) => {
      const n = `${x.name} ${x.companyName ?? ""}`.toLowerCase();
      return n.includes(code) || (words.length > 4 && n.includes(words));
    });
    return hit?.id ?? "";
  };

  const pick = async (file?: File) => {
    if (!file) return;
    setBusy("parse");
    setOutcome({});
    try {
      const b = await parseDataBook(file);
      if (b.sheets.length === 0) {
        toast.error("No project sheets found", {
          description: "Expected sheets with a Month · Vehicle Count · Run (Km) header row.",
        });
        return;
      }
      setBook(b);
      setFile(file);
      setPlans(
        Object.fromEntries(
          b.sheets.map((s) => [s.code, { siteId: autoMatch(s), saveProfile: true }]),
        ),
      );
    } catch (e) {
      toast.error("Could not read the workbook", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  const used = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of Object.values(plans)) if (p.siteId) n.set(p.siteId, (n.get(p.siteId) ?? 0) + 1);
    return n;
  }, [plans]);
  const dup = [...used.values()].some((n) => n > 1);
  const chosen = book?.sheets.filter((s) => plans[s.code]?.siteId) ?? [];

  const run = async () => {
    if (!book) return;
    setBusy("import");
    const out: Record<string, Outcome> = {};
    // Keep the original file with the import log (import still runs if storage is down).
    let fileKey: string | undefined;
    try {
      if (file) fileKey = (await uploadFile(file)).fileKey;
    } catch (e) {
      toast.warning("The file could not be kept with the log", {
        description: e instanceof Error ? e.message : String(e),
      });
    }
    for (const s of chosen) {
      const plan = plans[s.code];
      try {
        if (plan.saveProfile && s.profile) await profiles.save(plan.siteId, s.profile);
        const res = await postSiteImport(plan.siteId, {
          kind: "databook",
          fileName: book.fileName,
          fileKey,
          overwrite,
          months: s.months,
        });
        out[s.code] = {
          ok: true,
          r: {
            added: res.counts.monthsAdded ?? 0,
            updated: res.counts.monthsUpdated ?? 0,
            skipped: res.counts.monthsSkipped ?? 0,
          },
        };
      } catch (e) {
        out[s.code] = { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      setOutcome({ ...out });
    }
    setBusy(null);
    const failed = Object.values(out).filter((o) => !o.ok).length;
    const added = Object.values(out).reduce((n, o) => n + (o.ok ? o.r.added + o.r.updated : 0), 0);
    if (failed) toast.error(`${failed} sheet(s) failed — see below`);
    else toast.success(`Imported ${added} months from ${chosen.length} project(s)`);
    onDone();
  };

  return (
    <div className="space-y-3">
      <PanelCard className="flex flex-wrap items-center gap-3 p-4">
        <FileSpreadsheet className="h-5 w-5 text-success" />
        <div className="min-w-0 flex-1 text-[12.5px]">
          <p className="font-medium">
            {book ? book.fileName : "Import the TMPL-ESG data book (Inception → today)"}
          </p>
          <p className="text-muted-foreground">
            One sheet per project. Only vehicles, km, kWh, passengers, tonnage and TEUs are read —
            emissions are recalculated with the factors. Months come in as submitted.
          </p>
        </div>
        <input
          ref={input}
          type="file"
          accept=".xlsx,.xlsm,.xls"
          className="hidden"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!!busy}
          onClick={() => input.current?.click()}
        >
          {busy === "parse" ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="mr-1.5 h-3.5 w-3.5" />
          )}
          {book ? "Choose another file" : "Choose file"}
        </Button>
      </PanelCard>

      {book && (
        <>
          {sites.length === 0 || chosen.length < book.sheets.length ? (
            <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12px]">
              Each project needs an ESG site to import into. Projects not yet onboarded: add them in{" "}
              <b>Sites</b> (from SiteOps) first, then come back — sheets left on "Skip" are not
              imported.
            </p>
          ) : null}
          {book.gridMethod && book.gridMethod !== settings.gridMethod && (
            <p className="flex flex-wrap items-center gap-2 text-[12px]">
              The workbook uses the{" "}
              <b>{book.gridMethod === "all_india" ? "All-India (CEA)" : "regional"}</b> grid factor;
              the system uses{" "}
              <b>{settings.gridMethod === "all_india" ? "All-India (CEA)" : "regional"}</b>.
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[12px]"
                onClick={() => void settings.save(book.gridMethod!)}
              >
                Use the workbook's
              </Button>
            </p>
          )}

          <PanelCard>
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Sheet / project</th>
                    <th className="px-2 py-2">Months</th>
                    <th className="px-2 py-2">Project details</th>
                    <th className="px-2 py-2">Import into site</th>
                    <th className="px-3 py-2">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {book.sheets.map((s) => {
                    const plan = plans[s.code] ?? { siteId: "", saveProfile: true };
                    const set = (p: Partial<Plan>) =>
                      setPlans((x) => ({ ...x, [s.code]: { ...plan, ...p } }));
                    const est = s.months.filter((m) => m.energyEstimated).length;
                    const o = outcome[s.code];
                    const pr = s.profile;
                    return (
                      <tr key={s.code} className="border-t border-border/50 align-top">
                        <td className="px-3 py-2">
                          <p className="font-semibold">{s.code}</p>
                          <p className="text-[11.5px] text-muted-foreground">{s.title}</p>
                          {s.location && (
                            <p className="text-[11.5px] text-muted-foreground">{s.location}</p>
                          )}
                        </td>
                        <td className="px-2 py-2 text-[12px]">
                          <p className="num font-medium">{s.months.length}</p>
                          <p className="text-muted-foreground">
                            {periodLabel(s.months[0].period)} –{" "}
                            {periodLabel(s.months[s.months.length - 1].period)}
                          </p>
                          {est > 0 && (
                            <p className="text-warning">
                              {est} with estimated energy
                              {s.assumedKwhPerVehicle
                                ? ` (${s.assumedKwhPerVehicle} kWh/vehicle)`
                                : ""}
                            </p>
                          )}
                          {s.warnings.length > 0 && (
                            <details className="text-muted-foreground">
                              <summary className="cursor-pointer text-warning">
                                {s.warnings.length} note{s.warnings.length === 1 ? "" : "s"}
                              </summary>
                              {s.warnings.map((w) => (
                                <p key={w}>{w}</p>
                              ))}
                            </details>
                          )}
                        </td>
                        <td className="px-2 py-2 text-[12px]">
                          {pr ? (
                            <>
                              <p>
                                {[
                                  pr.segment,
                                  pr.vehicleType && VEHICLE_TYPE_LABEL[pr.vehicleType],
                                  pr.state,
                                  pr.cityTier && TIER_LABEL[pr.cityTier],
                                  pr.gridRegion && `${REGION_LABEL[pr.gridRegion]} grid`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                              <label className="mt-1 flex items-center gap-1.5 text-muted-foreground">
                                <input
                                  type="checkbox"
                                  checked={plan.saveProfile}
                                  onChange={(e) => set({ saveProfile: e.target.checked })}
                                />
                                Save to the site
                              </label>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={plan.siteId}
                            onChange={(e) => set({ siteId: e.target.value })}
                            aria-label={`Site for ${s.code}`}
                            className={cn(
                              "h-8 w-[220px] rounded-md border border-input bg-background px-2 text-[12.5px]",
                              plan.siteId &&
                                (used.get(plan.siteId) ?? 0) > 1 &&
                                "border-destructive",
                            )}
                          >
                            <option value="">Skip (no site yet)</option>
                            {sites.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.companyName ? `${x.companyName} · ` : ""}
                                {x.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2 text-[12px]">
                          {!o ? null : o.ok ? (
                            <span className="inline-flex items-start gap-1 text-success">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              {o.r.added} added
                              {o.r.updated ? ` · ${o.r.updated} replaced` : ""}
                              {o.r.skipped ? ` · ${o.r.skipped} skipped (already submitted)` : ""}
                            </span>
                          ) : (
                            <span className="inline-flex items-start gap-1 text-destructive">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              {o.error}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </PanelCard>

          <div className="flex flex-wrap items-center justify-end gap-3 text-[12.5px]">
            {dup && (
              <span className="mr-auto text-destructive">
                Two sheets point to the same site — each project needs its own site.
              </span>
            )}
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => setOverwrite(e.target.checked)}
              />
              Replace months already submitted
            </label>
            <Button size="sm" disabled={!!busy || dup || chosen.length === 0} onClick={run}>
              {busy === "import" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Import {chosen.reduce((n, s) => n + s.months.length, 0)} months into {chosen.length}{" "}
              site{chosen.length === 1 ? "" : "s"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
