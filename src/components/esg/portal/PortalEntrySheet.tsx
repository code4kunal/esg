import { useMemo, useState } from "react";
import { Can } from "../primitives";
import { Check, Loader2, Lock, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import { periodLabel } from "@/lib/esg-monthly";
import { personName, type Site, type TeamRole } from "@/lib/esg-sites";
import type { UploadedFile } from "@/lib/esg-files";
import {
  DATA_SOURCES,
  OWNER_ROLE_LABEL,
  PORTAL_BRANCHES,
  REPORTS,
  SOURCE_LABEL,
  STATUS_META,
  dueDate,
  fyQuarter,
  reportsOf,
  usePortal,
  type CellPatch,
  type PortalData,
  type PortalIndicator,
  type PortalSite,
} from "@/lib/esg-portal";
import { FileField, FileLink } from "../FileField";
import { useEsg } from "../primitives";

type Draft = { value: string; dataSource: string; note: string; evidence?: UploadedFile | null };

export function PortalEntrySheet({
  site,
  period,
  data,
  row,
  api,
  onClose,
}: {
  site: Site;
  period: string;
  data: PortalData;
  row?: PortalSite;
  api: ReturnType<typeof usePortal>;
  onClose: () => void;
}) {
  const { goto, access } = useEsg();
  const status = row?.status ?? null;
  // maker-checker: the submitter can't review or approve their own month, and
  // in two-step mode the reviewer can't also approve it. An Admin may do all.
  const checked = !!access.me && access.role !== "admin";
  const submittedByMe = checked && row?.submittedBy === access.me;
  const reviewedByMe = checked && row?.reviewedBy === access.me;
  const cannotApprove = submittedByMe || (data.twoStepReview && reviewedByMe);
  const editable = !status || status === "draft" || status === "returned";
  const inds = data.indicators.filter((i) => row?.applicable.includes(i.id));
  const init = () =>
    Object.fromEntries(
      inds.map((i) => {
        const c = row?.values[i.id];
        return [
          i.id,
          {
            value: c?.value != null ? String(c.value) : "",
            dataSource: c?.dataSource ?? "",
            note: c?.note ?? "",
          },
        ];
      }),
    ) as Record<string, Draft>;
  const [drafts, setDrafts] = useState<Record<string, Draft>>(init);
  const [busy, setBusy] = useState<string | null>(null);
  const [reviewer, setReviewer] = useState(row?.reviewerName ?? "");
  const remaining = inds.filter(
    (i) =>
      i.required &&
      i.source !== "register" &&
      i.source !== "inspection" &&
      (drafts[i.id]?.value ?? "").trim() === "" &&
      (!i.vehicleTypes || !row?.vehicleType || i.vehicleTypes.includes(row.vehicleType)),
  );
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");

  const changed = useMemo(() => {
    const out: Record<string, CellPatch> = {};
    for (const i of inds) {
      const d = drafts[i.id];
      const c = row?.values[i.id];
      if (!d) continue;
      const p: CellPatch = {};
      const num = d.value.trim() === "" ? null : Number(d.value);
      if (!c?.auto && (num ?? null) !== (c?.value ?? null)) p.value = num;
      if ((d.dataSource || null) !== (c?.dataSource ?? null)) p.dataSource = d.dataSource || null;
      if ((d.note.trim() || null) !== (c?.note ?? null)) p.note = d.note.trim() || null;
      if (d.evidence !== undefined) p.evidence = d.evidence;
      if (Object.keys(p).length) out[i.id] = p;
    }
    return out;
  }, [drafts, inds, row]);
  const invalid = inds.some((i) => {
    const v = drafts[i.id]?.value.trim();
    return v && (Number.isNaN(Number(v)) || Number(v) < 0);
  });

  const owner = (role: string) => {
    const r = role as TeamRole;
    const has = !!site.team[r];
    const key: TeamRole = has ? r : "esg";
    const name = site.teamNames?.[key] || personName(site.team[key]) || "—";
    return `${name}${!has && role !== "esg" ? " (ESG owner)" : ""}`;
  };

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
      return true;
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(null);
    }
  };
  const reviewerChanged = reviewer.trim() !== (row?.reviewerName ?? "");
  const saveDraft = async () => {
    if (Object.keys(changed).length === 0 && !reviewerChanged) return true;
    const s = await api.save(
      site.id,
      changed,
      undefined,
      reviewerChanged ? reviewer.trim() : undefined,
    );
    setDrafts(
      Object.fromEntries(
        inds.map((i) => [
          i.id,
          {
            value: s.values[i.id]?.value != null ? String(s.values[i.id].value) : "",
            dataSource: s.values[i.id]?.dataSource ?? "",
            note: s.values[i.id]?.note ?? "",
          },
        ]),
      ),
    );
    return true;
  };

  const meta = STATUS_META[(status ?? "not_started") as keyof typeof STATUS_META];

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[860px]">
        <SheetHeader className="space-y-1 text-left">
          <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium">
              {periodLabel(period)}
            </span>
            <span className="font-semibold" style={{ color: meta.color }}>
              {meta.label}
            </span>
            <span className="text-muted-foreground">
              · {fyQuarter(period).fy} · {fyQuarter(period).quarter} · monthly · due{" "}
              {fmtDate(dueDate(period))}
            </span>
            {row?.submittedByName && (
              <span className="text-muted-foreground">· submitted by {row.submittedByName}</span>
            )}
            {row?.reviewedByName && (
              <span className="text-muted-foreground">· reviewed by {row.reviewedByName}</span>
            )}
            {row?.approvedByName && (
              <span className="text-muted-foreground">
                · approved by {row.approvedByName}
                {row.selfApproved ? " (self-approved)" : ""}
              </span>
            )}
          </div>
          <SheetTitle className="text-[18px]">{site.name}</SheetTitle>
          <SheetDescription>
            {[site.companyName, site.projectName, site.location].filter(Boolean).join(" · ")}
          </SheetDescription>
        </SheetHeader>

        {status === "returned" && row?.returnReason && (
          <p className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">
            Returned for correction: {row.returnReason}
          </p>
        )}
        {!editable && (
          <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
            <Lock className="h-3.5 w-3.5" /> Locked while {meta.label.toLowerCase()} — values are
            frozen as submitted. Return it to correct a figure.
          </p>
        )}

        <div className="mt-3 grid gap-3 rounded-xl border border-border/60 bg-muted/20 p-3 text-[12px] sm:grid-cols-2">
          <div>
            <p className="font-semibold">Workflow sign-off</p>
            <p className="text-muted-foreground">
              {data.twoStepReview
                ? "Submitted → Reviewer marks reviewed → Approver signs off."
                : "Submitted → approved in one step (two-step review is off in Setup)."}
            </p>
            <label className="mt-1.5 flex items-center gap-2">
              <span className="shrink-0 text-muted-foreground">Assigned reviewer</span>
              <Input
                list={`reviewers-${site.id}`}
                value={reviewer}
                disabled={!editable}
                onChange={(e) => setReviewer(e.target.value)}
                placeholder="Name"
                className="h-7 text-[12px]"
              />
              <datalist id={`reviewers-${site.id}`}>
                {Object.values(site.teamNames ?? {})
                  .filter(Boolean)
                  .map((n) => (
                    <option key={n} value={n} />
                  ))}
              </datalist>
            </label>
          </div>
          <div>
            <p className="font-semibold">
              Remaining required indicators{" "}
              <span className="num text-muted-foreground">({remaining.length})</span>
            </p>
            {remaining.length === 0 ? (
              <p className="text-success">All required values entered.</p>
            ) : (
              <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto">
                {remaining.map((i) => (
                  <li key={i.id}>
                    <a href={`#ind-${i.id}`} className="text-primary hover:underline">
                      {i.name}
                    </a>{" "}
                    <span className="text-muted-foreground">({i.unit})</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="mt-4 space-y-5">
          {PORTAL_BRANCHES.map((b) => {
            const list = inds.filter((i) => i.branch === b.key);
            if (!list.length) return null;
            return (
              <section key={b.key}>
                <h3 className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <span className="h-2 w-2 rounded-full" style={{ background: b.color }} />
                  {b.label}
                </h3>
                <div className="space-y-2">
                  {list.map((i) => (
                    <IndicatorCard
                      key={i.id}
                      i={i}
                      cell={row?.values[i.id]}
                      draft={drafts[i.id]}
                      editable={editable}
                      owner={owner(i.ownerRole)}
                      required={i.required && i.source !== "register" && i.source !== "inspection"}
                      evidencePath={`/sites/${site.id}/data-portal/${period}/evidence/${i.id}`}
                      onChange={(d) => setDrafts((x) => ({ ...x, [i.id]: { ...x[i.id], ...d } }))}
                      onOpenRegisters={() =>
                        goto("monitoring", {
                          sub: `${i.source === "inspection" ? "inspections" : "registers"}:${site.id}${
                            i.source === "register" && i.sourceKey
                              ? `:${i.sourceKey.split(":")[0]}`
                              : ""
                          }`,
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>

        <div className="sticky bottom-0 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-border/60 bg-background py-3">
          <span className="mr-auto text-[12px] text-muted-foreground">
            {row ? `${row.filled} of ${row.required} required values` : ""}
            {invalid && <span className="text-destructive"> · values must be numbers ≥ 0</span>}
          </span>
          {editable ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !!busy || invalid || (Object.keys(changed).length === 0 && !reviewerChanged)
                }
                onClick={() => void run("save", saveDraft, "Draft saved")}
              >
                {busy === "save" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Save draft
              </Button>
              <Button
                size="sm"
                disabled={!!busy || invalid}
                onClick={() =>
                  void run(
                    "submit",
                    async () => {
                      await saveDraft();
                      await api.step(site.id, "submit");
                    },
                    data.twoStepReview ? "Submitted for review" : "Submitted for approval",
                  ).then((ok) => ok && onClose())
                }
              >
                {busy === "submit" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                )}
                Submit record
              </Button>
            </>
          ) : (
            <>
              {returning ? (
                <div className="flex w-full flex-wrap items-center gap-2">
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason for returning (required)"
                    className="h-8 flex-1 text-[12.5px]"
                    aria-label="Return reason"
                  />
                  <Button size="sm" variant="ghost" onClick={() => setReturning(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={!!busy || !reason.trim()}
                    onClick={() =>
                      void run(
                        "return",
                        () => api.step(site.id, "return", reason.trim()),
                        "Returned for correction",
                      ).then((ok) => ok && onClose())
                    }
                  >
                    Return
                  </Button>
                </div>
              ) : (
                <>
                  <Can perm="data.review">
                    <Button size="sm" variant="outline" onClick={() => setReturning(true)}>
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Return for correction
                    </Button>
                  </Can>
                  {status === "submitted" && data.twoStepReview && (
                    <Can perm="data.review">
                      <Button
                        size="sm"
                        disabled={!!busy || submittedByMe}
                        title={
                          submittedByMe
                            ? "You submitted this month — someone else must review it"
                            : undefined
                        }
                        onClick={() =>
                          void run(
                            "review",
                            () => api.step(site.id, "review"),
                            "Marked reviewed",
                          ).then((ok) => ok && onClose())
                        }
                      >
                        <ShieldCheck className="mr-1.5 h-3.5 w-3.5" /> Mark reviewed
                      </Button>
                    </Can>
                  )}
                  {(status === "reviewed" || (status === "submitted" && !data.twoStepReview)) && (
                    <Can perm="data.approve">
                      <Button
                        size="sm"
                        disabled={!!busy || cannotApprove}
                        title={
                          cannotApprove
                            ? submittedByMe
                              ? "You submitted this month — someone else must approve it"
                              : "You reviewed this month — a different person must approve it"
                            : undefined
                        }
                        onClick={() =>
                          void run(
                            "approve",
                            () => api.step(site.id, "approve"),
                            "Approved — counts in reports",
                          ).then((ok) => ok && onClose())
                        }
                      >
                        <Check className="mr-1.5 h-3.5 w-3.5" /> Approve
                      </Button>
                    </Can>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function IndicatorCard({
  i,
  cell,
  draft,
  editable,
  owner,
  required,
  evidencePath,
  onChange,
  onOpenRegisters,
}: {
  i: PortalIndicator;
  cell?: PortalSite["values"][string];
  draft?: Draft;
  editable: boolean;
  owner: string;
  required: boolean;
  evidencePath: string;
  onChange: (d: Partial<Draft>) => void;
  onOpenRegisters: () => void;
}) {
  const auto = i.source === "register" || i.source === "inspection";
  const missing = required && (draft?.value ?? "").trim() === "" && !auto;
  return (
    <div
      id={`ind-${i.id}`}
      className={cn(
        "scroll-mt-4 rounded-xl border bg-card p-3",
        missing && editable ? "border-warning/50" : "border-border/60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold">
            <span className="mr-1.5 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
              {i.code}
            </span>
            {i.name}
            {required && (
              <span className="ml-1.5 text-[10.5px] font-semibold uppercase text-destructive">
                required
              </span>
            )}
          </p>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">
            {i.definition}
            {i.scope && i.scope !== "N/A" ? ` · ${i.scope}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {reportsOf(i).map((k) => (
            <span
              key={k}
              className="rounded border border-border/70 px-1.5 py-0.5 text-[10.5px] font-medium"
            >
              {REPORTS.find((r) => r.key === k)?.label}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_170px_minmax(0,1fr)]">
        {auto ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-dashed border-border/70 bg-muted/30 px-2.5 py-1.5">
            <span className="text-[12.5px]">
              <b className="num">{cell?.value ?? "—"}</b> {i.unit}
            </span>
            <button
              type="button"
              onClick={onOpenRegisters}
              className="text-[11.5px] text-primary hover:underline"
            >
              {SOURCE_LABEL[i.source]} →
            </button>
          </div>
        ) : (
          <div className="relative">
            <Input
              value={draft?.value ?? ""}
              disabled={!editable}
              inputMode="decimal"
              onChange={(e) => onChange({ value: e.target.value })}
              placeholder={`Enter value in ${i.unit}`}
              aria-label={`${i.name} (${i.unit})`}
              className="h-8 pr-12 text-[12.5px]"
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
              {i.unit}
            </span>
          </div>
        )}
        <select
          value={draft?.dataSource ?? ""}
          disabled={!editable}
          onChange={(e) => onChange({ dataSource: e.target.value })}
          aria-label={`Data source for ${i.name}`}
          className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
        >
          <option value="">{auto ? "Data source (auto)" : "Data source…"}</option>
          {DATA_SOURCES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <div className="flex min-w-0 items-center gap-2">
          {editable ? (
            <FileField
              value={draft?.evidence ?? null}
              onChange={(f) => onChange({ evidence: f })}
              label={cell?.hasEvidence ? "Replace evidence" : "Attach evidence"}
            />
          ) : null}
          {cell?.hasEvidence && !draft?.evidence && (
            <FileLink path={evidencePath} name={cell.evidenceName} />
          )}
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          {SOURCE_LABEL[i.source]} · {i.department ? `${i.department} · ` : ""}
          {OWNER_ROLE_LABEL[i.ownerRole] ?? i.ownerRole}: {owner}
        </span>
        {editable ? (
          <Textarea
            value={draft?.note ?? ""}
            onChange={(e) => onChange({ note: e.target.value })}
            rows={1}
            placeholder="Note (optional)"
            aria-label={`Note for ${i.name}`}
            className="min-h-0 w-full py-1 text-[12px] sm:w-[55%]"
          />
        ) : (
          cell?.note && <span className="italic">“{cell.note}”</span>
        )}
      </div>
    </div>
  );
}
