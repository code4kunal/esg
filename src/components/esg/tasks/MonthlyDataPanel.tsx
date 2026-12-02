import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import { companyLabel, type Site } from "@/lib/esg-sites";
import {
  MONTHLY_STATUS_META,
  defaultPeriod,
  periodLabel,
  recentPeriods,
  useMonthlyData,
  type MonthlyEntry,
  type MonthlyIndicator,
  type MonthlyStatus,
} from "@/lib/esg-monthly";
import { EmptyState, useEsg } from "../primitives";
import { fmtDate } from "@/lib/esg-data";
import { monthlyDueDate, monthlyEscalation, type AlertSettings } from "@/lib/esg-alerts";
import { EscalationBadge } from "./EscalationBadge";

/**
 * Monthly data (plan Phase 3.3): one row per active ESG site for the chosen
 * month. Open a row to enter its indicators, save a draft and submit. A
 * submitted month can be returned for correction (Admin does both for now).
 */
export function MonthlyDataPanel({ settings }: { settings: AlertSettings }) {
  const { sites, scopedSites } = useEsg();
  const [period, setPeriod] = useState(defaultPeriod);
  const [statusFilter, setStatusFilter] = useState<MonthlyStatus | "all">("all");
  const [openSite, setOpenSite] = useState<string | null>(null);
  const monthly = useMonthlyData(period);

  const rows = useMemo(() => {
    const byId = new Map(monthly.entries.map((e) => [e.siteId, e]));
    // Only the sites inside the ESG filter bar.
    return scopedSites
      .map((site) => {
        const entry = byId.get(site.id);
        const status: MonthlyStatus = entry?.status ?? "not_started";
        const filled = monthly.indicators.filter((i) => entry?.values[i.id] != null).length;
        // Only open months are due / escalate; a submitted month is done.
        const esc =
          status === "submitted" || status === "approved"
            ? undefined
            : monthlyEscalation(period, site, settings);
        return { site, entry, status, filled, esc };
      })
      .sort(
        (a, b) =>
          (b.esc?.level ?? 0) - (a.esc?.level ?? 0) ||
          MONTHLY_STATUS_META[a.status].order - MONTHLY_STATUS_META[b.status].order ||
          a.site.name.localeCompare(b.site.name),
      );
  }, [scopedSites, monthly.entries, monthly.indicators, period, settings]);

  const counts = useMemo(() => {
    const c: Record<MonthlyStatus, number> = {
      returned: 0,
      not_started: 0,
      draft: 0,
      submitted: 0,
      approved: 0,
    };
    for (const r of rows) c[r.status]++;
    return c;
  }, [rows]);

  const shown = rows.filter((r) => statusFilter === "all" || r.status === statusFilter);
  const open = rows.find((r) => r.site.id === openSite);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={period} onValueChange={setPeriod}>
          <SelectTrigger className="h-9 w-[190px] text-[12.5px]" aria-label="Month">
            <CalendarDays className="mr-1.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {recentPeriods(12).map((p) => (
              <SelectItem key={p} value={p}>
                {periodLabel(p)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-[12px] text-muted-foreground">
          Due {fmtDate(monthlyDueDate(period, settings))}
        </span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          {(["all", "returned", "not_started", "draft", "submitted", "approved"] as const).map(
            (k) => {
              const on = statusFilter === k;
              const n = k === "all" ? rows.length : counts[k];
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setStatusFilter(on && k !== "all" ? "all" : k)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                    on
                      ? "border-primary/50 bg-primary/10 text-foreground"
                      : "border-border/60 bg-card text-muted-foreground hover:bg-muted/40",
                    n === 0 && !on && "opacity-60",
                  )}
                >
                  {k !== "all" && (
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: MONTHLY_STATUS_META[k].color }}
                      aria-hidden
                    />
                  )}
                  {k === "all" ? "All sites" : MONTHLY_STATUS_META[k].label}
                  <span className="num font-semibold text-foreground">{n}</span>
                </button>
              );
            },
          )}
        </div>
        {monthly.loading && (
          <Loader2 className="ml-auto h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
        )}
      </div>

      {monthly.error ? (
        <div
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
        >
          <p className="font-medium">Monthly data could not be loaded</p>
          <p className="mt-0.5 text-muted-foreground">{monthly.error}</p>
          {needsSignIn(monthly.error) ? (
            <Button size="sm" className="mt-2 h-7" onClick={signInAgain}>
              Sign in again
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="mt-2 h-7" onClick={monthly.reload}>
              Try again
            </Button>
          )}
        </div>
      ) : !monthly.loading && monthly.indicators.length === 0 ? (
        <div className="rounded-xl border border-border/60 bg-card">
          <EmptyState
            title="No site indicators set up"
            hint="Load the starter list on the backend: python -m app.seed_indicators"
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border/60 bg-card">
          <EmptyState title="No sites in ESG yet" hint="Add a site in Sites first." />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <div
            className={cn(
              GRID,
              "border-b border-border/50 bg-muted/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
            )}
          >
            <span>Site</span>
            <span>Status</span>
            <span className="hidden sm:block">Filled</span>
            <span className="hidden md:block">Last change</span>
            <span aria-hidden />
          </div>
          <ul className="divide-y divide-border/40">
            {shown.map(({ site, entry, status, filled, esc }) => (
              <li key={site.id}>
                <button
                  type="button"
                  onClick={() => setOpenSite(site.id)}
                  className={cn(
                    GRID,
                    "group w-full px-4 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold">{site.name}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {companyLabel(sites.state, site.entityId)}
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: MONTHLY_STATUS_META[status].color }}
                        aria-hidden
                      />
                      {MONTHLY_STATUS_META[status].label}
                    </span>
                    {esc && (
                      <span
                        className={cn(
                          "block truncate text-[11.5px]",
                          esc.daysOverdue > 0
                            ? "text-destructive"
                            : esc.dueInDays !== undefined
                              ? "text-warning"
                              : "text-muted-foreground",
                        )}
                      >
                        {esc.daysOverdue > 0
                          ? `${esc.daysOverdue} day${esc.daysOverdue === 1 ? "" : "s"} overdue`
                          : esc.dueInDays === 0
                            ? "due today"
                            : esc.dueInDays !== undefined
                              ? `due in ${esc.dueInDays} day${esc.dueInDays === 1 ? "" : "s"}`
                              : `due ${fmtDate(esc.dueDate!)}`}
                      </span>
                    )}
                    {esc?.level && <EscalationBadge esc={esc} />}
                  </span>
                  <span className="num hidden text-[12px] text-muted-foreground sm:block">
                    {filled} of {monthly.indicators.length}
                  </span>
                  <span className="hidden truncate text-[12px] text-muted-foreground md:block">
                    {entry?.updatedAt
                      ? `${entry.submittedByName && (status === "submitted" || status === "approved") ? entry.submittedByName : (entry.updatedByName ?? "")} · ${fmtDateTime(entry.submittedAt && (status === "submitted" || status === "approved") ? entry.submittedAt : entry.updatedAt)}`
                      : "—"}
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open && (
        <MonthlyEntryDialog
          key={`${open.site.id}-${period}`}
          site={open.site}
          period={period}
          indicators={monthly.indicators}
          entry={open.entry}
          onClose={() => setOpenSite(null)}
          onSave={monthly.save}
          onSubmit={monthly.submit}
          onReturn={monthly.returnForFix}
          onApprove={monthly.approve}
        />
      )}
    </div>
  );
}

const GRID =
  "grid items-center gap-x-4 grid-cols-[minmax(0,1fr)_170px_16px] sm:grid-cols-[minmax(0,1fr)_190px_80px_16px] md:grid-cols-[minmax(0,1.3fr)_210px_80px_minmax(0,1fr)_16px]";

function fmtDateTime(iso?: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const toText = (v: number | null | undefined) => (v == null ? "" : String(v));

function MonthlyEntryDialog({
  site,
  period,
  indicators,
  entry,
  onClose,
  onSave,
  onSubmit,
  onReturn,
  onApprove,
}: {
  site: Site;
  period: string;
  indicators: MonthlyIndicator[];
  entry?: MonthlyEntry;
  onClose: () => void;
  onSave: (
    siteId: string,
    values: Record<string, number | null>,
    notes?: string,
  ) => Promise<MonthlyEntry>;
  onSubmit: (siteId: string) => Promise<MonthlyEntry>;
  onReturn: (siteId: string, reason: string) => Promise<MonthlyEntry>;
  onApprove: (siteId: string) => Promise<MonthlyEntry>;
}) {
  const locked = entry?.status === "submitted" || entry?.status === "approved";
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(indicators.map((i) => [i.id, toText(entry?.values[i.id])])),
  );
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const [busy, setBusy] = useState<null | "save" | "submit" | "return" | "approve">(null);
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");

  // Keep the form in step when the entry changes underneath (after a write).
  useEffect(() => {
    setText(Object.fromEntries(indicators.map((i) => [i.id, toText(entry?.values[i.id])])));
    setNotes(entry?.notes ?? "");
  }, [entry, indicators]);

  const parsed = Object.fromEntries(
    indicators.map((i) => {
      const t = (text[i.id] ?? "").trim();
      return [i.id, t === "" ? null : Number(t)];
    }),
  ) as Record<string, number | null>;
  const invalid = indicators.filter((i) => {
    const v = parsed[i.id];
    return v !== null && (!Number.isFinite(v) || v < 0);
  });
  const empty = indicators.filter((i) => parsed[i.id] === null);
  const dirty =
    indicators.some((i) => toText(entry?.values[i.id]) !== (text[i.id] ?? "").trim()) ||
    (entry?.notes ?? "") !== notes;

  const fail = (e: unknown) =>
    toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });

  const save = async () => {
    setBusy("save");
    try {
      await onSave(site.id, parsed, notes);
      toast.success("Draft saved");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    setBusy("submit");
    try {
      if (dirty || !entry) await onSave(site.id, parsed, notes);
      await onSubmit(site.id);
      toast.success(`${periodLabel(period)} submitted for ${site.name}`);
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    setBusy("approve");
    try {
      const e = await onApprove(site.id);
      toast.success(`${periodLabel(period)} approved for ${site.name}`, {
        description: e.selfApproved ? "Recorded as self-approved." : undefined,
      });
      onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const sendBack = async () => {
    setBusy("return");
    try {
      await onReturn(site.id, reason.trim());
      toast.success("Returned for correction");
      setReturning(false);
      setReason("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            {site.name} · {periodLabel(period)}
          </DialogTitle>
          <DialogDescription>
            {locked
              ? entry?.status === "approved"
                ? `Approved${entry.approvedByName ? ` by ${entry.approvedByName}` : ""}${entry.approvedAt ? ` on ${fmtDateTime(entry.approvedAt)}` : ""}${entry.selfApproved ? " (self-approved — same person submitted it)" : ""}. It counts in reports; return it to correct it.`
                : `Submitted${entry?.submittedByName ? ` by ${entry.submittedByName}` : ""}${entry?.submittedAt ? ` on ${fmtDateTime(entry.submittedAt)}` : ""}, waiting for approval. Approve it, or return it to change values.`
              : "Enter this month's figures. Save a draft any time; submit once every value is in (enter 0 if none)."}
          </DialogDescription>
        </DialogHeader>

        {entry?.status === "returned" && entry.returnReason && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-[12.5px]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden />
            <span>
              <span className="font-medium">Returned for correction:</span> {entry.returnReason}
            </span>
          </div>
        )}

        <div className="divide-y divide-border/40 rounded-lg border border-border/60">
          {indicators.map((i) => {
            const bad = invalid.some((x) => x.id === i.id);
            return (
              <div key={i.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <Label htmlFor={`ind-${i.id}`} className="text-[12.5px] font-medium">
                    {i.name}
                  </Label>
                  {i.definition && (
                    <p className="truncate text-[11px] text-muted-foreground" title={i.definition}>
                      {i.definition}
                    </p>
                  )}
                </div>
                <div className="flex w-[170px] shrink-0 items-center gap-1.5">
                  <Input
                    id={`ind-${i.id}`}
                    inputMode="decimal"
                    value={text[i.id] ?? ""}
                    onChange={(e) => setText((t) => ({ ...t, [i.id]: e.target.value }))}
                    disabled={locked || !!busy}
                    aria-invalid={bad}
                    className={cn(
                      "num h-8 text-right text-[12.5px]",
                      bad && "border-destructive focus-visible:ring-destructive/40",
                    )}
                    placeholder="—"
                  />
                  <span className="w-12 shrink-0 text-[11.5px] text-muted-foreground">
                    {i.unit}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        {invalid.length > 0 && (
          <p className="text-[12px] text-destructive">
            Enter a number of 0 or more for: {invalid.map((i) => i.name).join(", ")}.
          </p>
        )}

        <div>
          <Label htmlFor="monthly-notes" className="text-[12px]">
            Notes <span className="text-muted-foreground">(optional)</span>
          </Label>
          <Textarea
            id="monthly-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={locked || !!busy}
            rows={2}
            className="mt-1 text-[12.5px]"
            placeholder="e.g. meter read on the 30th; DG ran 3 days for a grid outage"
          />
        </div>

        {returning && (
          <div className="space-y-1.5 rounded-lg border border-border/60 p-3">
            <Label htmlFor="return-reason" className="text-[12px]">
              Why does it need correcting?
            </Label>
            <Textarea
              id="return-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              autoFocus
              className="text-[12.5px]"
              placeholder="e.g. Grid electricity looks 10x too high — check the meter reading"
            />
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {locked ? (
            returning ? (
              <>
                <Button variant="ghost" onClick={() => setReturning(false)} disabled={!!busy}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={sendBack}
                  disabled={!reason.trim() || !!busy}
                >
                  {busy === "return" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Return for correction
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={onClose}>
                  Close
                </Button>
                <Button variant="outline" onClick={() => setReturning(true)} disabled={!!busy}>
                  <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Return for correction
                </Button>
                {entry?.status === "submitted" && (
                  <Button onClick={approve} disabled={!!busy}>
                    {busy === "approve" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                    <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Approve
                  </Button>
                )}
              </>
            )
          ) : (
            <>
              <Button variant="ghost" onClick={onClose} disabled={!!busy}>
                Cancel
              </Button>
              <Button
                variant="outline"
                onClick={save}
                disabled={!!busy || invalid.length > 0 || (!dirty && !!entry)}
              >
                {busy === "save" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save draft
              </Button>
              <Button
                onClick={submit}
                disabled={!!busy || invalid.length > 0 || empty.length > 0}
                title={
                  empty.length ? `Still empty: ${empty.map((i) => i.name).join(", ")}` : undefined
                }
              >
                {busy === "submit" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Submit
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
