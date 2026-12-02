import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  History,
  Loader2,
  RotateCcw,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/esg-sites";
import { openFile, uploadFile } from "@/lib/esg-files";
import {
  TEMPLATE_URL,
  listImports,
  parseMetaWorkbook,
  postSiteImport,
  undoImport,
  type ImportLogEntry,
  type MetaKind,
  type ParsedMeta,
} from "@/lib/esg-meta-import";
import { fyLabel, fyOf, periodLabel, registerMeta } from "@/lib/esg-site-monitoring";
import type { RegisterKey } from "@/lib/esg-site-monitoring";
import { PanelCard } from "../primitives";
import { Segmented } from "../Segmented";
import { WorkbookImport } from "./WorkbookImport";

type Kind = MetaKind | "databook";

const KIND_LABEL: Record<Kind, string> = {
  environment: "Meta Data · Environment",
  social: "Meta Data · Social",
  databook: "Data book workbook (all projects)",
};

const TODAY = new Date().toISOString().slice(0, 10);
const fmt = (n?: number) =>
  n == null ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: 1 });

/**
 * Monitoring → Import. Pick the type (Environment / Social), the site, then the
 * site's Excel (the META DATA templates). The preview shows what each sheet
 * will add; Import saves it in one go. Every import is logged — who, when,
 * which file, what was added — and can be undone. The TMPL-ESG data book (all
 * projects in one workbook) stays as a third type for the history load.
 */
export function ImportPanel({ sites }: { sites: Site[] }) {
  const [kind, setKind] = useState<Kind>("environment");
  const [siteId, setSiteId] = useState("");
  const site = sites.find((s) => s.id === siteId) ?? null;
  const [log, setLog] = useState<ImportLogEntry[] | null>(null);
  const [logSite, setLogSite] = useState("all");

  const loadLog = useCallback(async () => {
    try {
      setLog((await listImports()).imports);
    } catch (e) {
      toast.error("Could not load the import log", {
        description: e instanceof Error ? e.message : String(e),
      });
      setLog([]);
    }
  }, []);
  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  return (
    <div className="space-y-4">
      <PanelCard className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<Kind>
            ariaLabel="What to import"
            value={kind}
            onChange={setKind}
            options={[
              { key: "environment", label: "Meta Data · Environment" },
              { key: "social", label: "Meta Data · Social" },
              { key: "databook", label: "Data book (all projects)" },
            ]}
          />
          {kind !== "databook" && (
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              aria-label="Site / depot"
              className="h-8 min-w-[260px] rounded-md border border-input bg-background px-2 text-[12.5px]"
            >
              <option value="">Choose the site / depot…</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.companyName ? `${s.companyName} · ` : ""}
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {kind !== "databook" && (
            <a
              href={TEMPLATE_URL[kind]}
              download
              className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-primary hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              Download the {kind === "environment" ? "Environment" : "Social"} template
            </a>
          )}
        </div>
        <p className="text-[12px] text-muted-foreground">
          {kind === "environment"
            ? "One site's META DATA Environment workbook: Vehicle Data, Drinking Water, water consumption and waste water go to the monthly data book; Dry / Wet Waste, 5.1 / 5.2 / 33.3 and Hazardous go to the registers."
            : kind === "social"
              ? "One site's META DATA Social workbook: grievance tracker, accident / incident, PPE, first aid, fire extinguisher checklist, stakeholder engagement and MOM go to the registers; OHS becomes an inspection (failed checks raise findings); Annual SE Tracker goes to the SE tracker."
              : "The TMPL-ESG history workbook — one sheet per project, each matched to a site. Logged per site."}
        </p>
      </PanelCard>

      {kind === "databook" ? (
        <WorkbookImport sites={sites} onDone={() => void loadLog()} />
      ) : (
        <MetaImport key={`${kind}:${siteId}`} kind={kind} site={site} onDone={loadLog} />
      )}

      <ImportLog
        log={log}
        sites={sites}
        siteFilter={logSite}
        onSiteFilter={setLogSite}
        onChanged={loadLog}
      />
    </div>
  );
}

/* ------------------------------ one-site import ----------------------------- */

function MetaImport({
  kind,
  site,
  onDone,
}: {
  kind: MetaKind;
  site: Site | null;
  onDone: () => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedMeta | null>(null);
  const [busy, setBusy] = useState<"parse" | "import" | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [ohsDate, setOhsDate] = useState(TODAY);
  const [inspector, setInspector] = useState("");
  const [fy, setFy] = useState(fyOf(TODAY.slice(0, 7)));
  const [result, setResult] = useState<ImportLogEntry | null>(null);

  const pick = async (f?: File) => {
    if (!f) return;
    setBusy("parse");
    setResult(null);
    try {
      const p = await parseMetaWorkbook(f, kind);
      if (p.sheets.length === 0) {
        toast.error(
          `This is not a META DATA ${kind === "environment" ? "Environment" : "Social"} file`,
          {
            description: `None of its sheets match the template. Check the type above${
              p.ignored.length ? ` (sheets found: ${p.ignored.slice(0, 5).join(", ")})` : ""
            }.`,
          },
        );
        return;
      }
      setFile(f);
      setParsed(p);
      setInspector(p.ohs?.inspectorName ?? "");
    } catch (e) {
      toast.error("Could not read the workbook", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  const byRegister = useMemo(() => {
    const m = new Map<RegisterKey, number>();
    for (const e of parsed?.events ?? []) m.set(e.register, (m.get(e.register) ?? 0) + 1);
    return [...m.entries()];
  }, [parsed]);
  const total =
    (parsed?.months.length ?? 0) +
    (parsed?.events.length ?? 0) +
    (parsed?.ohs ? 1 : 0) +
    (parsed?.sePlan.length ?? 0);
  const ohsBlocked = !!parsed?.ohs && (!ohsDate || !inspector.trim());

  const run = async () => {
    if (!parsed || !site || !file) return;
    setBusy("import");
    let fileKey: string | undefined;
    try {
      fileKey = (await uploadFile(file)).fileKey;
    } catch (e) {
      toast.warning("The file could not be kept with the log — importing anyway", {
        description: e instanceof Error ? e.message : String(e),
      });
    }
    try {
      const r = await postSiteImport(site.id, {
        kind,
        fileName: parsed.fileName,
        fileKey,
        overwrite,
        months: parsed.months,
        events: parsed.events,
        inspection: parsed.ohs
          ? {
              inspectedOn: ohsDate,
              inspectorName: inspector.trim(),
              checklist: parsed.ohs.checklist,
            }
          : undefined,
        sePlan: parsed.sePlan.map((s) => ({ ...s, fy })),
      });
      setResult(r);
      setParsed(null);
      setFile(null);
      toast.success(`Imported into ${site.name}`, { description: summary(r) });
      await onDone();
    } catch (e) {
      toast.error("Import failed — nothing was saved", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <PanelCard className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <FileSpreadsheet className="h-5 w-5 text-success" />
        <div className="min-w-0 flex-1 text-[12.5px]">
          <p className="font-medium">
            {parsed ? parsed.fileName : `Upload the ${KIND_LABEL[kind]} Excel`}
          </p>
          <p className="text-muted-foreground">
            {site
              ? `For ${site.companyName ? `${site.companyName} · ` : ""}${site.name}`
              : "Choose the site first — the file is imported for that site only."}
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
          disabled={!site || !!busy}
          onClick={() => input.current?.click()}
        >
          {busy === "parse" ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="mr-1.5 h-3.5 w-3.5" />
          )}
          {parsed ? "Choose another file" : "Choose Excel"}
        </Button>
      </div>

      {result && (
        <p className="rounded-md bg-success/10 px-3 py-2 text-[12.5px] text-success">
          Imported {result.fileName}: {summary(result)}. It is in the log below — Undo is there if
          the wrong file was used.
        </p>
      )}

      {parsed && (
        <>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-[12.5px]">
              <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Sheet</th>
                  <th className="px-3 py-2 font-medium">Goes into</th>
                  <th className="px-3 py-2 text-right font-medium">Rows read</th>
                  <th className="px-3 py-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody>
                {parsed.sheets.map((s) => (
                  <tr key={s.sheet} className="border-t align-top">
                    <td className="px-3 py-2 font-medium">{s.sheet}</td>
                    <td className="px-3 py-2 text-muted-foreground">{s.target}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {s.rows || <span className="text-muted-foreground">empty</span>}
                    </td>
                    <td className="px-3 py-2">
                      {s.warnings.length > 0 && (
                        <details>
                          <summary className="cursor-pointer text-warning">
                            <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                            {s.warnings.length} row(s) not read
                          </summary>
                          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                            {s.warnings.slice(0, 20).map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsed.ignored.length > 0 && (
            <p className="text-[12px] text-muted-foreground">
              Not part of the template, ignored: {parsed.ignored.join(", ")}
            </p>
          )}

          {parsed.months.length > 0 && (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-[12.5px]">
                <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Month</th>
                    {[
                      "Vehicles",
                      "Run km",
                      "kWh",
                      "Water (bill) L",
                      "Drinking L",
                      "People",
                      "Washing L",
                      "Recycled L",
                    ].map((h) => (
                      <th key={h} className="px-3 py-2 text-right font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parsed.months.map((m) => (
                    <tr key={m.period} className="border-t">
                      <td className="px-3 py-1.5">{periodLabel(m.period)}</td>
                      {[
                        m.vehicleCount,
                        m.runKm,
                        m.energyKwh,
                        m.waterLitres,
                        m.drinkingWaterLitres,
                        m.drinkingPeople,
                        m.washWaterLitres,
                        m.recycledWaterLitres,
                      ].map((v, i) => (
                        <td key={i} className="px-3 py-1.5 text-right tabular-nums">
                          {fmt(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {byRegister.length > 0 && (
            <div className="flex flex-wrap gap-2 text-[12px]">
              {byRegister.map(([k, n]) => (
                <span key={k} className="rounded-full border bg-muted/40 px-2.5 py-1">
                  {registerMeta(k).label}: <b className="tabular-nums">{n}</b>
                </span>
              ))}
            </div>
          )}

          {(parsed.ohs || parsed.sePlan.length > 0) && (
            <div className="flex flex-wrap items-end gap-4 rounded-md border bg-muted/20 p-3 text-[12.5px]">
              {parsed.ohs && (
                <>
                  <label className="space-y-1">
                    <span className="block text-[12px] text-muted-foreground">
                      OHS inspection date ({parsed.ohs.checklist.length} checkpoints,{" "}
                      {parsed.ohs.checklist.filter((c) => c.result === "no").length} failed)
                    </span>
                    <Input
                      type="date"
                      max={TODAY}
                      value={ohsDate}
                      onChange={(e) => setOhsDate(e.target.value)}
                      className="h-8 w-[170px] text-[12.5px]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[12px] text-muted-foreground">Inspector</span>
                    <Input
                      value={inspector}
                      onChange={(e) => setInspector(e.target.value)}
                      placeholder="Name of the inspector"
                      className="h-8 w-[220px] text-[12.5px]"
                    />
                  </label>
                </>
              )}
              {parsed.sePlan.length > 0 && (
                <label className="space-y-1">
                  <span className="block text-[12px] text-muted-foreground">
                    Annual SE Tracker is for ({parsed.sePlan.length} activities)
                  </span>
                  <select
                    value={fy}
                    onChange={(e) => setFy(Number(e.target.value))}
                    className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
                  >
                    {[0, 1, 2, 3].map((i) => {
                      const y = fyOf(TODAY.slice(0, 7)) - i;
                      return (
                        <option key={y} value={y}>
                          {fyLabel(y)}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3 text-[12.5px]">
            {parsed.months.length > 0 && (
              <label className="mr-auto flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={overwrite}
                  onChange={(e) => setOverwrite(e.target.checked)}
                />
                Replace months already submitted in the data book (months locked in the Data portal
                are never changed)
              </label>
            )}
            {total === 0 && (
              <span className="text-muted-foreground">The file has no rows yet.</span>
            )}
            {ohsBlocked && (
              <span className="text-destructive">Enter the OHS inspection date and inspector.</span>
            )}
            <Button
              size="sm"
              disabled={!site || total === 0 || ohsBlocked || !!busy}
              onClick={() => void run()}
            >
              {busy === "import" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Import into {site?.name ?? "site"}
            </Button>
          </div>
        </>
      )}
    </PanelCard>
  );
}

/* ---------------------------------- log ------------------------------------ */

function summary(r: ImportLogEntry): string {
  const c = r.counts;
  const parts: string[] = [];
  const months = (c.monthsAdded ?? 0) + (c.monthsUpdated ?? 0);
  if (months)
    parts.push(`${months} month(s)${c.monthsUpdated ? ` (${c.monthsUpdated} replaced)` : ""}`);
  if (c.eventsAdded) parts.push(`${c.eventsAdded} register row(s)`);
  if (c.inspections) parts.push(`1 inspection${c.findings ? ` · ${c.findings} finding(s)` : ""}`);
  if (c.sePlanRows) parts.push(`${c.sePlanRows} SE tracker row(s)`);
  const skipped = (c.monthsSkipped ?? 0) + (c.eventsSkipped ?? 0);
  if (skipped) parts.push(`${skipped} skipped`);
  return parts.join(" · ") || "nothing new";
}

function ImportLog({
  log,
  sites,
  siteFilter,
  onSiteFilter,
  onChanged,
}: {
  log: ImportLogEntry[] | null;
  sites: Site[];
  siteFilter: string;
  onSiteFilter: (v: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const rows = (log ?? []).filter((r) => siteFilter === "all" || r.siteId === siteFilter);

  const undo = async (r: ImportLogEntry) => {
    setBusy(r.id);
    try {
      const u = await undoImport(r.id);
      toast.success("Import undone", { description: u.undoNote ?? undefined });
      setConfirm(null);
      await onChanged();
    } catch (e) {
      toast.error("Could not undo", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <PanelCard className="p-0">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <History className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-[13.5px] font-semibold">Import log</h3>
        <span className="text-[12px] text-muted-foreground">
          Who imported which file, when, and what it added
        </span>
        <select
          value={siteFilter}
          onChange={(e) => onSiteFilter(e.target.value)}
          aria-label="Filter the log by site"
          className="ml-auto h-8 min-w-[200px] rounded-md border border-input bg-background px-2 text-[12.5px]"
        >
          <option value="all">All sites</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      {log == null ? (
        <p className="flex items-center gap-2 px-4 py-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className="px-4 py-6 text-[12.5px] text-muted-foreground">No imports yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Imported by</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Site</th>
                <th className="px-3 py-2 font-medium">File</th>
                <th className="px-3 py-2 font-medium">Result</th>
                <th className="px-4 py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className={cn("border-t align-top", r.undoneAt && "text-muted-foreground")}
                >
                  <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                    {new Date(r.createdAt).toLocaleString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="px-3 py-2">{r.importedByName || "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">{KIND_LABEL[r.kind]}</td>
                  <td className="px-3 py-2">{r.siteName}</td>
                  <td className="max-w-[220px] px-3 py-2">
                    {r.hasFile ? (
                      <button
                        type="button"
                        className="truncate text-left text-primary hover:underline"
                        title={r.fileName}
                        onClick={() =>
                          void openFile(`/imports/${r.id}/download`).catch((e) =>
                            toast.error("Could not open the file", {
                              description: e instanceof Error ? e.message : String(e),
                            }),
                          )
                        }
                      >
                        {r.fileName}
                      </button>
                    ) : (
                      <span className="truncate" title={r.fileName}>
                        {r.fileName}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {summary(r)}
                    {(r.counts.notes?.length ?? 0) > 0 && (
                      <details className="mt-0.5">
                        <summary className="cursor-pointer text-[11.5px] text-muted-foreground">
                          Why some were skipped
                        </summary>
                        <ul className="list-disc pl-5 text-[11.5px] text-muted-foreground">
                          {r.counts.notes!.slice(0, 20).map((n) => (
                            <li key={n}>{n}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {r.undoNote && <p className="mt-0.5 text-[11.5px]">{r.undoNote}</p>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {r.undoneAt ? (
                      <span title={r.undoNote ?? undefined}>
                        Undone by {r.undoneByName}
                        <br />
                        {new Date(r.undoneAt).toLocaleDateString("en-IN")}
                      </span>
                    ) : confirm === r.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-[12px]">Remove what it added?</span>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-7"
                          disabled={busy === r.id}
                          onClick={() => void undo(r)}
                        >
                          {busy === r.id && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                          Undo
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7"
                          onClick={() => setConfirm(null)}
                        >
                          Keep
                        </Button>
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7"
                        onClick={() => setConfirm(r.id)}
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" />
                        Undo
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PanelCard>
  );
}
