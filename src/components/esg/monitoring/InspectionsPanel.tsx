import { useEffect, useState } from "react";
import { Can } from "../primitives";
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ListChecks,
  Loader2,
  Plus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import type { Site } from "@/lib/esg-sites";
import type { UploadedFile } from "@/lib/esg-files";
import {
  useInspections,
  type CheckResult,
  type ChecklistItem,
  type Inspection,
  type RiskLevel,
} from "@/lib/esg-site-monitoring";
import { inPeriod } from "@/lib/esg-filter";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { FileField, FileLink } from "../FileField";
import { LoadError } from "./LoadError";
import { SiteChecklistManager } from "./SiteChecklistManager";
import {
  CHECK_CATEGORIES,
  getSiteChecklist,
  type SiteChecklist,
} from "@/lib/esg-inspection-checklist";

const today = () => new Date().toISOString().slice(0, 10);
const RESULT_LABEL: Record<CheckResult, string> = { yes: "Yes", no: "No", na: "N/A" };
const RISK_SCORE: Record<RiskLevel, number> = { low: 4, medium: 9, high: 16 };

export function InspectionsPanel({ site, sites }: { site: Site | null; sites: Site[] }) {
  const api = useInspections(site ? site.id : null);
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  // the questions a new inspection asks at this site (Setup master + site changes)
  const [checklist, setChecklist] = useState<SiteChecklist | null>(null);
  const [checklistErr, setChecklistErr] = useState<string | null>(null);
  const siteId = site?.id ?? null;
  useEffect(() => {
    setChecklist(null);
    setChecklistErr(null);
    setManaging(false);
    setAdding(false);
    if (!siteId) return;
    let live = true;
    getSiteChecklist(siteId)
      .then((c) => live && setChecklist(c))
      .catch((e) => live && setChecklistErr(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [siteId]);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const { timeframe } = useEsg();
  if (api.error) return <LoadError what="inspections" error={api.error} retry={api.reload} />;

  // All sites = every site inside the ESG filter.
  const allInSites = site ? api.inspections : api.inspections.filter((i) => siteName.has(i.siteId));
  // The list follows the filter period (FY or custom range).
  const inspections = allInSites.filter((i) => inPeriod(timeframe, i.inspectedOn));
  // Sites with no inspection in the last 30 days (only meaningful for all sites) —
  // always counted from today, whatever the period.
  const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const stale = site
    ? []
    : sites.filter((s) => !allInSites.some((i) => i.siteId === s.id && i.inspectedOn >= cutoff));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {site ? (
          <p className="text-[12px] text-muted-foreground">
            Inspect monthly. Answer each check; a "No" needs an observation and risk level and is
            added to the risk register.
          </p>
        ) : (
          <p className="text-[12px] text-muted-foreground">
            Pick a site / depot above to record an inspection.
            {stale.length > 0 && (
              <span className="ml-1 font-medium text-warning">
                {stale.length} site{stale.length === 1 ? "" : "s"} not inspected in 30 days.
              </span>
            )}
          </p>
        )}
        {site && !adding && (
          <div className="flex gap-2">
            <Can perm="site.edit">
              <Button size="sm" variant="outline" onClick={() => setManaging((v) => !v)}>
                <ListChecks className="mr-1 h-3.5 w-3.5" /> Site checklist
                {checklist ? ` (${checklist.items.length})` : ""}
              </Button>
            </Can>
            <Can perm="monitoring.record">
              <Button size="sm" onClick={() => setAdding(true)} disabled={!checklist}>
                <Plus className="mr-1 h-3.5 w-3.5" /> New inspection
              </Button>
            </Can>
          </div>
        )}
      </div>
      {checklistErr && (
        <p className="text-[12px] text-destructive">
          The checklist could not be loaded: {checklistErr}
        </p>
      )}

      {managing && site && (
        <SiteChecklistManager
          site={site}
          checklist={checklist}
          onChange={setChecklist}
          onClose={() => setManaging(false)}
        />
      )}
      {adding && site && checklist && (
        <InspectionForm
          site={site}
          api={api}
          checklist={checklist}
          onDone={() => setAdding(false)}
        />
      )}

      {api.loading && inspections.length === 0 ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : inspections.length === 0 ? (
        <PanelCard>
          <EmptyState
            icon={ClipboardCheck}
            title={
              allInSites.length === 0
                ? "No inspections recorded yet"
                : `No inspections in ${timeframe.label}`
            }
          />
        </PanelCard>
      ) : (
        <ul className="space-y-1.5">
          {inspections.map((i) => (
            <InspectionRow key={i.id} i={i} siteName={site ? undefined : siteName.get(i.siteId)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function InspectionForm({
  site,
  api,
  checklist,
  onDone,
}: {
  site: Site;
  api: ReturnType<typeof useInspections>;
  checklist: SiteChecklist;
  onDone: () => void;
}) {
  const [date, setDate] = useState(today());
  const [who, setWho] = useState("");
  const [items, setItems] = useState<(Omit<ChecklistItem, "result"> & { result?: CheckResult })[]>(
    () =>
      checklist.items.map((x) => ({
        key: x.key,
        label: x.label,
        category: x.category,
        ...(x.psArea ? { psArea: x.psArea } : {}),
      })),
  );
  // a one-off question for this inspection only
  const [extraLabel, setExtraLabel] = useState("");
  const [extraCat, setExtraCat] = useState("OHS");
  const [obs, setObs] = useState("");
  const [doc, setDoc] = useState<UploadedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, patch: Partial<ChecklistItem>) =>
    setItems((xs) => xs.map((x) => (x.key === k ? { ...x, ...patch } : x)));

  const unanswered = items.filter((x) => !x.result).length;
  const incomplete = items.filter((x) => x.result === "no" && (!x.risk || !x.remark?.trim()));
  const naNoReason = items.filter((x) => x.result === "na" && (x.remark?.trim().length ?? 0) < 3);
  const failed = items.filter((x) => x.result === "no").length;
  // everything still needed before the inspection can be recorded
  const missing = [
    !who.trim() && "enter the inspector",
    !date && "pick the date",
    unanswered > 0 && `answer ${unanswered} check(s)`,
    incomplete.length > 0 &&
      `add an observation and risk level to ${incomplete.length} failed check(s)`,
    naNoReason.length > 0 && `say why ${naNoReason.length} check(s) are N/A`,
  ].filter(Boolean) as string[];

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.add(site.id, {
        inspectedOn: date,
        inspectorName: who.trim(),
        checklist: items.map((x) => ({ ...x, result: x.result! })),
        observations: obs.trim(),
        document: doc,
      });
      toast.success("Inspection recorded", {
        description: r.failed
          ? `${r.failed} failed check${r.failed === 1 ? "" : "s"} added to the risk register.`
          : "All checks passed.",
      });
      onDone();
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PanelCard className="space-y-3 p-4">
      <h3 className="text-[13.5px] font-semibold">Site EHS inspection · {site.name}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="in-date" className="text-[12px]">
            Inspected on
          </Label>
          <Input
            id="in-date"
            type="date"
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="in-who" className="text-[12px]">
            Inspector
          </Label>
          <Input
            id="in-who"
            value={who}
            onChange={(e) => setWho(e.target.value)}
            placeholder="Name & designation"
            className="h-8 text-[12.5px]"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-[12px]"
          onClick={() => setItems((xs) => xs.map((x) => (x.result ? x : { ...x, result: "yes" })))}
        >
          Mark unanswered as Yes
        </Button>
      </div>
      <ul className="divide-y divide-border/50 rounded-lg border border-border/60">
        {items.map((x) => (
          <li key={x.key} className="px-3 py-2 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1">
                <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                  {x.category}
                </span>
                {x.label}
              </span>
              <span className="inline-flex shrink-0 overflow-hidden rounded-md border border-border/70">
                {(["yes", "no", "na"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => set(x.key, { result: r })}
                    aria-pressed={x.result === r}
                    className={cn(
                      "px-2.5 py-1 text-[11.5px] font-medium",
                      x.result === r
                        ? r === "no"
                          ? "bg-destructive/15 text-destructive"
                          : r === "yes"
                            ? "bg-success/15 text-success"
                            : "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted/40",
                    )}
                  >
                    {RESULT_LABEL[r]}
                  </button>
                ))}
              </span>
            </div>
            {x.result === "no" && (
              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_130px]">
                <Input
                  value={x.remark ?? ""}
                  onChange={(e) => set(x.key, { remark: e.target.value })}
                  placeholder="Observation (what was found)"
                  aria-label={`Observation for ${x.label}`}
                  className="h-8 text-[12.5px]"
                />
                <select
                  value={x.risk ?? ""}
                  onChange={(e) => set(x.key, { risk: (e.target.value || undefined) as RiskLevel })}
                  aria-label={`Risk level for ${x.label}`}
                  className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
                >
                  <option value="">Risk level…</option>
                  <option value="low">Low (score 4)</option>
                  <option value="medium">Medium (score 9)</option>
                  <option value="high">High (score 16)</option>
                </select>
                <Input
                  value={x.correctiveAction ?? ""}
                  onChange={(e) => set(x.key, { correctiveAction: e.target.value })}
                  placeholder="Corrective action required"
                  aria-label={`Corrective action for ${x.label}`}
                  className="h-8 text-[12.5px] sm:col-span-2"
                />
              </div>
            )}
            {x.result === "na" && (
              <Input
                value={x.remark ?? ""}
                onChange={(e) => set(x.key, { remark: e.target.value })}
                placeholder="Why it does not apply today (e.g. no DG set at this site)"
                aria-label={`Reason N/A for ${x.label}`}
                className="mt-2 h-8 text-[12.5px]"
              />
            )}
            {x.key.startsWith("adhoc_") && (
              <button
                type="button"
                onClick={() => setItems((xs) => xs.filter((y) => y.key !== x.key))}
                className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-destructive"
              >
                <X className="h-3 w-3" /> Remove this extra question
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-muted-foreground">
          Add a question for this inspection only:
        </span>
        <select
          value={extraCat}
          onChange={(e) => setExtraCat(e.target.value)}
          aria-label="Category of the extra question"
          className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
        >
          {CHECK_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <Input
          value={extraLabel}
          onChange={(e) => setExtraLabel(e.target.value)}
          placeholder="Something noticed today"
          aria-label="Extra question"
          className="h-8 min-w-[220px] flex-1 text-[12.5px]"
        />
        <Button
          size="sm"
          variant="outline"
          className="h-8"
          disabled={!extraLabel.trim()}
          onClick={() => {
            setItems((xs) => [
              ...xs,
              { key: `adhoc_${Date.now()}`, label: extraLabel.trim(), category: extraCat },
            ]);
            setExtraLabel("");
          }}
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add
        </Button>
      </div>

      <Textarea
        value={obs}
        onChange={(e) => setObs(e.target.value)}
        rows={2}
        placeholder="Overall observations"
        aria-label="Overall observations"
        className="text-[12.5px]"
      />
      <FileField value={doc} onChange={setDoc} label="Attach signed checklist / photos" />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-[11.5px] text-muted-foreground">
          {missing.length > 0 ? (
            <span className="text-warning">To record: {missing.join(" · ")}</span>
          ) : failed ? (
            `${failed} failed — each goes to the risk register (score ${items
              .filter((x) => x.result === "no" && x.risk)
              .map((x) => RISK_SCORE[x.risk!])
              .join(", ")})`
          ) : (
            "All checks answered"
          )}
        </span>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy || missing.length > 0} onClick={save}>
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Record inspection
        </Button>
      </div>
    </PanelCard>
  );
}

function InspectionRow({ i, siteName }: { i: Inspection; siteName?: string }) {
  const [open, setOpen] = useState(false);
  const failed = i.checklist.filter((x) => x.result === "no");
  return (
    <li className="rounded-lg border border-border/60 bg-card text-[12.5px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/20"
      >
        <span className="flex items-center gap-1.5 font-medium">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          {fmtDate(i.inspectedOn)}
          {siteName ? ` · ${siteName}` : ""}
          <span className="font-normal text-muted-foreground">· {i.inspectorName}</span>
        </span>
        <span className="flex gap-3 text-[12px]">
          <span className="text-muted-foreground">{i.checked} checked</span>
          <span className={i.failed ? "font-medium text-destructive" : "text-success"}>
            {i.failed ? `${i.failed} failed` : "all passed"}
          </span>
          {i.highRisk > 0 && (
            <span className="font-medium text-destructive">{i.highRisk} high</span>
          )}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-border/50 px-3 py-2">
          {failed.length > 0 ? (
            <ul className="space-y-1">
              {failed.map((x) => (
                <li key={x.key}>
                  <span className="font-medium">{x.label}</span>{" "}
                  <span className="text-[11.5px] uppercase text-destructive">{x.risk}</span>
                  <p className="text-muted-foreground">
                    {x.remark}
                    {x.correctiveAction ? ` → ${x.correctiveAction}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Every check passed or not applicable.</p>
          )}
          {i.observations && <p>{i.observations}</p>}
          {i.hasDocument && (
            <FileLink path={`/inspections/${i.id}/download`} name={i.documentName} />
          )}
        </div>
      )}
    </li>
  );
}
