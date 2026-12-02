import { useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { periodLabel } from "@/lib/esg-monthly";
import type { Site } from "@/lib/esg-sites";
import {
  PORTAL_BRANCHES,
  REPORTS,
  SOURCE_LABEL,
  STATUS_META,
  reportsOf,
  usePortal,
  type CellPatch,
  type PortalBranch,
  type PortalData,
} from "@/lib/esg-portal";
import { PanelCard } from "../primitives";

const editableStatus = (s: string | null) => !s || s === "draft" || s === "returned";

/**
 * By indicator — one row per indicator × site, like the earlier portal's
 * indicator table (ID, scope, project & site, period, value, feeds, status).
 */
export function ByIndicator({
  data,
  sites,
  onOpen,
}: {
  data: PortalData;
  sites: Map<string, Site>;
  onOpen: (siteId: string) => void;
}) {
  const [branch, setBranch] = useState<PortalBranch | "all">("all");
  const [report, setReport] = useState<string>("all");
  const [state, setState] = useState<"all" | "pending" | "entered">("all");
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const rows = useMemo(
    () =>
      data.sites
        .filter((r) => sites.has(r.siteId))
        .flatMap((r) =>
          data.indicators
            .filter((i) => r.applicable.includes(i.id))
            .map((i) => ({ i, r, cell: r.values[i.id] })),
        )
        .filter(({ i }) => branch === "all" || i.branch === branch)
        .filter(({ i }) => report === "all" || reportsOf(i).includes(report as never))
        .filter(({ cell }) =>
          state === "all" ? true : state === "pending" ? cell?.value == null : cell?.value != null,
        )
        .filter(
          ({ i, r }) =>
            !needle ||
            [i.code, i.name, i.department, sites.get(r.siteId)?.name].some((v) =>
              v?.toLowerCase().includes(needle),
            ),
        ),
    [data, sites, branch, report, state, needle],
  );
  const sel = "h-8 rounded-md border border-input bg-background px-2 text-[12.5px]";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={sel}
          value={branch}
          onChange={(e) => setBranch(e.target.value as PortalBranch | "all")}
          aria-label="Branch"
        >
          <option value="all">All branches</option>
          {PORTAL_BRANCHES.map((b) => (
            <option key={b.key} value={b.key}>
              {b.label}
            </option>
          ))}
        </select>
        <select
          className={sel}
          value={report}
          onChange={(e) => setReport(e.target.value)}
          aria-label="Feeds report"
        >
          <option value="all">All reports</option>
          {REPORTS.map((r) => (
            <option key={r.key} value={r.key}>
              Feeds {r.label}
            </option>
          ))}
        </select>
        <select
          className={sel}
          value={state}
          onChange={(e) => setState(e.target.value as typeof state)}
          aria-label="Value status"
        >
          <option value="all">All values</option>
          <option value="pending">Pending entry</option>
          <option value="entered">Entered</option>
        </select>
        <div className="relative w-full sm:w-[240px]">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search indicator, department or site"
            aria-label="Search indicators"
            className="h-8 pl-7 text-[12.5px]"
          />
        </div>
        <span className="ml-auto text-[12px] text-muted-foreground">{rows.length} rows</span>
      </div>
      <PanelCard>
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 bg-muted text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Indicator</th>
                <th className="px-2 py-2">Site</th>
                <th className="px-2 py-2">Period</th>
                <th className="px-2 py-2 text-right">Value</th>
                <th className="px-2 py-2">Feeds reports</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ i, r, cell }) => {
                const st = STATUS_META[(r.status ?? "not_started") as keyof typeof STATUS_META];
                return (
                  <tr key={`${i.id}:${r.siteId}`} className="border-t border-border/50">
                    <td className="px-3 py-1.5">
                      <span className="mr-1.5 rounded bg-muted px-1 font-mono text-[10.5px] text-muted-foreground">
                        {i.code}
                      </span>
                      <b>{i.name}</b>
                      <span className="block text-[11px] text-muted-foreground">
                        {i.scope && i.scope !== "N/A" ? `${i.scope} · ` : ""}
                        {i.department ?? ""} · {SOURCE_LABEL[i.source]}
                      </span>
                    </td>
                    <td className="px-2 py-1.5">{sites.get(r.siteId)?.name}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">
                      {periodLabel(data.period)}
                    </td>
                    <td className="num px-2 py-1.5 text-right">
                      {cell?.value != null ? (
                        `${cell.value.toLocaleString("en-IN")} ${i.unit}`
                      ) : (
                        <span className="text-warning">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <span className="flex flex-wrap gap-1">
                        {reportsOf(i).map((k) => (
                          <span
                            key={k}
                            className="rounded border border-border/70 px-1 text-[10.5px]"
                          >
                            {REPORTS.find((x) => x.key === k)?.label}
                          </span>
                        ))}
                      </span>
                    </td>
                    <td
                      className="px-2 py-1.5"
                      style={{
                        color:
                          cell?.value == null && editableStatus(r.status)
                            ? "var(--color-warning)"
                            : st.color,
                      }}
                    >
                      {cell?.value == null && editableStatus(r.status) ? "Pending entry" : st.label}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <button
                        type="button"
                        className="text-[12px] font-medium text-primary"
                        onClick={() => onOpen(r.siteId)}
                      >
                        {editableStatus(r.status) ? "Enter data" : "View"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </PanelCard>
    </div>
  );
}

/**
 * Bulk site matrix — the earlier portal's "Bulk Site Matrix" mode: every site
 * (rows) × the typed indicators of one branch (columns) for the month. Only
 * months still in draft / returned are editable; save writes each changed site.
 */
export function BulkMatrix({
  data,
  sites,
  api,
}: {
  data: PortalData;
  sites: Map<string, Site>;
  api: ReturnType<typeof usePortal>;
}) {
  const [branch, setBranch] = useState<PortalBranch>("environment");
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const cols = data.indicators.filter(
    (i) => i.branch === branch && i.source !== "register" && i.source !== "inspection",
  );
  const rows = data.sites.filter((r) => sites.has(r.siteId));
  const changed = Object.entries(edits).filter(([, v]) => Object.keys(v).length);
  const bad = changed.some(([, v]) =>
    Object.values(v).some((x) => x.trim() !== "" && (Number.isNaN(Number(x)) || Number(x) < 0)),
  );

  const save = async () => {
    setBusy(true);
    let ok = 0;
    for (const [siteId, v] of changed) {
      const cells: Record<string, CellPatch> = {};
      for (const [id, x] of Object.entries(v))
        cells[id] = { value: x.trim() === "" ? null : Number(x) };
      try {
        await api.save(siteId, cells);
        ok++;
      } catch (e) {
        toast.error(`${sites.get(siteId)?.name}: could not save`, {
          description: e instanceof Error ? e.message : String(e),
        });
      }
    }
    setBusy(false);
    setEdits({});
    if (ok)
      toast.success(`Saved ${ok} site${ok === 1 ? "" : "s"} as draft`, {
        description: "Open each site to attach evidence and submit.",
      });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {PORTAL_BRANCHES.map((b) => (
          <button
            key={b.key}
            type="button"
            onClick={() => setBranch(b.key)}
            aria-pressed={branch === b.key}
            className={cn(
              "rounded-full border px-2.5 py-1 text-[12px] font-medium",
              branch === b.key
                ? "border-primary bg-primary/10 text-primary"
                : "border-border/70 text-muted-foreground hover:bg-muted/40",
            )}
          >
            {b.label}
          </button>
        ))}
        <span className="ml-2 text-[12px] text-muted-foreground">
          {periodLabel(data.period)} · counted values (registers, inspections) are not typed here
        </span>
        <Button
          size="sm"
          className="ml-auto h-8"
          disabled={busy || bad || changed.length === 0}
          onClick={() => void save()}
        >
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Save {changed.length ? `${changed.length} site${changed.length === 1 ? "" : "s"}` : ""} as
          draft
        </Button>
      </div>
      <PanelCard>
        <div className="overflow-x-auto">
          <table className="text-[12px]">
            <thead className="bg-muted/40 text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="sticky left-0 bg-muted px-3 py-2">Site</th>
                {cols.map((i) => (
                  <th key={i.id} className="min-w-[120px] px-2 py-2" title={i.definition ?? ""}>
                    {i.name}
                    <span className="block font-normal normal-case">{i.unit}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const editable = editableStatus(r.status);
                return (
                  <tr key={r.siteId} className="border-t border-border/50">
                    <td className="sticky left-0 bg-card px-3 py-1.5 font-medium">
                      {sites.get(r.siteId)?.name}
                      {!editable && (
                        <span className="block text-[10.5px] font-normal text-muted-foreground">
                          {
                            STATUS_META[(r.status ?? "not_started") as keyof typeof STATUS_META]
                              .label
                          }{" "}
                          — locked
                        </span>
                      )}
                    </td>
                    {cols.map((i) => {
                      const applicable = r.applicable.includes(i.id);
                      const v =
                        edits[r.siteId]?.[i.id] ??
                        (r.values[i.id]?.value != null ? String(r.values[i.id].value) : "");
                      return (
                        <td key={i.id} className="px-1 py-1">
                          {applicable ? (
                            <Input
                              value={v}
                              disabled={!editable}
                              inputMode="decimal"
                              aria-label={`${sites.get(r.siteId)?.name} ${i.name}`}
                              onChange={(e) =>
                                setEdits((x) => ({
                                  ...x,
                                  [r.siteId]: { ...x[r.siteId], [i.id]: e.target.value },
                                }))
                              }
                              className={cn(
                                "h-7 text-[12px]",
                                i.required && v.trim() === "" && editable && "border-warning/60",
                              )}
                            />
                          ) : (
                            <span className="block text-center text-muted-foreground">n/a</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </PanelCard>
    </div>
  );
}
