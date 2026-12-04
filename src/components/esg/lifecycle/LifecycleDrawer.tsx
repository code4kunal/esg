import { useEffect, useState, type ReactNode } from "react";
import {
  CalendarClock,
  Check,
  CircleDot,
  Loader2,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import type { Site } from "@/lib/esg-sites";
import { useActions } from "@/lib/esg-actions";
import { ActionList } from "./ActionList";
import { FindingsList, ScoreChip } from "./FindingsList";
import { LIKELIHOOD, SEVERITY, useFindings, type Finding } from "@/lib/esg-findings";
import { useEsg } from "../primitives";
import { esgApi } from "@/lib/esg-api";
import { FileField, FileLink } from "../FileField";
import type { UploadedFile } from "@/lib/esg-files";
import {
  periodicReview,
  RISK_META,
  STEP_KEYS,
  stepMeta,
  type LifecycleView,
  type RiskCategory,
  type SiteLifecycle,
  type StepAction,
  type StepKey,
} from "@/lib/esg-lifecycle";

type Row = { site: Site; type: string; data: SiteLifecycle; view: LifecycleView };

const CATEGORIES: RiskCategory[] = ["A", "B", "C", "D"];

export function LifecycleDrawer({
  row,
  onClose,
  act,
  review,
  onActionsChanged,
}: {
  row: Row | null;
  onClose: () => void;
  act: (siteId: string, step: StepKey, body: StepAction) => Promise<SiteLifecycle>;
  review: (siteId: string, c: RiskCategory, notes: string) => Promise<SiteLifecycle>;
  /** Reload lifecycle counts after an action changes. */
  onActionsChanged: () => void;
}) {
  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[580px]">
        {row && <Body row={row} act={act} review={review} onActionsChanged={onActionsChanged} />}
      </SheetContent>
    </Sheet>
  );
}

function Body({
  row,
  act,
  review,
  onActionsChanged,
}: {
  row: Row;
  act: (siteId: string, step: StepKey, body: StepAction) => Promise<SiteLifecycle>;
  review: (siteId: string, c: RiskCategory, notes: string) => Promise<SiteLifecycle>;
  onActionsChanged: () => void;
}) {
  const { site, type, data, view } = row;
  const actions = useActions(site.id);
  const findings = useFindings(site.id);
  const canEdit = useEsg().access.can("lifecycle.edit");
  // Findings and actions feed each other's counts and the lifecycle summary.
  const refresh = () => {
    onActionsChanged();
    void findings.reload();
    void actions.reload();
  };
  const implDone = data.steps.implementation?.status === "done";
  const riskDone = data.steps.risk_category?.status === "done";
  const screeningDecision = data.steps.screening?.decision;
  const openGaps = findings.findings.filter((f) => f.result === "gap" && f.status === "open");
  const fs = data.findings;
  const planBlock = (
    <ActionList
      siteId={site.id}
      siteopsSiteId={site.siteopsId}
      api={actions}
      canAdd={canEdit && !!data.riskCategory && !implDone}
      canReopen={!implDone}
      planLabel={stepMeta("action_plan", type).short}
      onChanged={refresh}
      gaps={openGaps}
    />
  );
  const steps = data.steps;
  const lastDone = [...STEP_KEYS].reverse().find((k) => steps[k]?.status === "done");

  return (
    <>
      <SheetHeader className="space-y-1.5 text-left">
        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium capitalize">{type}</span>
          {data.riskCategory && (
            <span
              className="rounded-full px-2 py-0.5 font-semibold"
              style={{
                color: RISK_META[data.riskCategory].color,
                background: `color-mix(in oklab, ${RISK_META[data.riskCategory].color} 14%, transparent)`,
              }}
            >
              Risk {RISK_META[data.riskCategory].label}
            </span>
          )}
          {view.overdue && (
            <span className="inline-flex items-center gap-1 font-medium text-destructive">
              <TriangleAlert className="h-3 w-3" /> Overdue
            </span>
          )}
        </div>
        <SheetTitle className="text-[18px]">{site.name}</SheetTitle>
        <SheetDescription>
          {type === "greenfield"
            ? "Greenfield (new site): screening → ESIA → risk category → ESMP → implement → monitor."
            : "Brownfield (existing site): screening → ESDD → risk category → ESAP → implement → monitor."}
        </SheetDescription>
      </SheetHeader>

      <ol className="mt-5 space-y-0">
        {STEP_KEYS.map((k, i) => (
          <StepItem
            key={`${k}-${steps[k]?.revision ?? 0}-${steps[k]?.status ?? "none"}`}
            n={i + 1}
            stepKey={k}
            row={row}
            isCurrent={view.phase === k}
            canReopen={lastDone === k}
            act={act}
            onChanged={refresh}
            extra={
              k === "screening" ? (
                <FindingsList
                  siteId={site.id}
                  source="screening"
                  api={findings}
                  canAdd={canEdit && data.steps.screening?.status !== "done"}
                  onChanged={refresh}
                  intro="Note any red flags (e.g. protected land, community objection, contamination) before deciding Go / No-Go."
                />
              ) : k === "assessment" &&
                data.steps.screening?.status === "done" &&
                screeningDecision !== "no_go" ? (
                <>
                  <FindingsList
                    siteId={site.id}
                    source="assessment"
                    api={findings}
                    canAdd={canEdit && !riskDone}
                    onChanged={refresh}
                    intro={
                      type === "greenfield"
                        ? "Risk identification & analysis: record each parameter the ESIA checked — adequate, or a gap scored by likelihood × severity. Record what the project will cause as type “Impact”."
                        : `Record each parameter the ${stepMeta("assessment", type).short} checked: adequate, or a gap scored by likelihood × severity. The risk category is suggested from these scores.`
                    }
                  />
                  {type === "greenfield" && (
                    <ImpactAnalysis
                      impacts={findings.findings.filter(
                        (f) =>
                          f.source === "assessment" && f.result === "gap" && f.kind === "impact",
                      )}
                      canEdit={canEdit && data.steps.assessment?.status !== "done"}
                      findings={findings}
                      onChanged={refresh}
                    />
                  )}
                </>
              ) : k === "risk_category" && data.steps.assessment?.status === "done" ? (
                <RiskSuggestion findings={fs} chosen={data.riskCategory} />
              ) : k === "action_plan" && data.riskCategory ? (
                planBlock
              ) : k === "implementation" && data.actions.total > 0 ? (
                <ImplementationProgress
                  open={data.actions.open}
                  total={data.actions.total}
                  overdue={data.actions.overdue}
                />
              ) : null
            }
            suggested={fs.suggestedCategory}
            blocker={
              k === "assessment" && fs.assessed === 0
                ? "Record at least one finding (adequate or gap) from the assessment."
                : k === "assessment" && type === "greenfield" && (fs.impactsUnmitigated ?? 0) > 0
                  ? `Potential impact analysis: ${fs.impactsUnmitigated} impact${fs.impactsUnmitigated === 1 ? " has" : "s have"} no mitigation yet.`
                  : k === "action_plan" && fs.unanswered > 0
                    ? `${fs.unanswered} open gap${fs.unanswered === 1 ? " has" : "s have"} no action yet — add an action for each.`
                    : k === "implementation" && data.actions.open > 0
                      ? `${data.actions.open} action${data.actions.open === 1 ? "" : "s"} still open — close or drop them first.`
                      : null
            }
          />
        ))}
        <MonitoringItem row={row} review={review} findings={findings} onChanged={refresh} />
      </ol>
    </>
  );
}

function StepItem({
  n,
  stepKey,
  row,
  isCurrent,
  canReopen,
  act,
  onChanged,
  extra,
  blocker,
  suggested,
}: {
  n: number;
  stepKey: StepKey;
  row: Row;
  isCurrent: boolean;
  canReopen: boolean;
  act: (siteId: string, step: StepKey, body: StepAction) => Promise<SiteLifecycle>;
  /** Reload the lifecycle after a report is attached to a finished step. */
  onChanged: () => void;
  /** Shown under the step (action list, implementation progress). */
  extra?: ReactNode;
  /** Why the step can't be marked done yet. */
  blocker?: string | null;
  /** Risk category suggested by the findings. */
  suggested?: RiskCategory;
}) {
  const meta = stepMeta(stepKey, row.type);
  const step = row.data.steps[stepKey];
  const done = step?.status === "done";
  const [notes, setNotes] = useState(step?.notes ?? "");
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [cat, setCat] = useState<RiskCategory | null>(
    row.data.riskCategory ?? (stepKey === "risk_category" ? (suggested ?? null) : null),
  );
  const [decision, setDecision] = useState<StepAction["decision"] | null>(step?.decision ?? null);
  const [busy, setBusy] = useState<StepAction["action"] | null>(null);

  const run = async (action: StepAction["action"]) => {
    setBusy(action);
    try {
      await act(row.site.id, stepKey, {
        action,
        notes: notes.trim() || undefined,
        documentName: file?.fileName,
        documentKey: file?.fileKey,
        riskCategory:
          stepKey === "risk_category" && action === "complete" ? (cat ?? undefined) : undefined,
        decision: stepKey === "screening" ? (decision ?? undefined) : undefined,
      });
      toast.success(
        action === "complete"
          ? `${meta.short} done`
          : action === "reopen"
            ? `${meta.short} reopened`
            : `${meta.short} saved`,
        { description: row.site.name },
      );
    } catch (e) {
      toast.error("Could not update the step", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(null);
    }
  };

  const needsReason =
    stepKey === "risk_category" && !!cat && !!suggested && cat !== suggested && !notes.trim();
  const canComplete =
    !blocker &&
    !needsReason &&
    (stepKey !== "screening" || !!decision) &&
    (!meta.needsDocument || !!file || !!step?.documentName) &&
    (stepKey !== "risk_category" || cat !== null);

  return (
    <li className="relative flex gap-3 pb-5">
      <span aria-hidden className="absolute left-[11px] top-6 h-[calc(100%-20px)] w-px bg-border" />
      <span
        className={cn(
          "relative z-10 grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold",
          done
            ? "border-success bg-success text-white"
            : isCurrent
              ? "border-primary bg-primary/10 text-primary"
              : "border-border bg-card text-muted-foreground",
        )}
      >
        {done ? (
          <Check className="h-3.5 w-3.5" />
        ) : isCurrent && step ? (
          <CircleDot className="h-3.5 w-3.5" />
        ) : (
          n
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3
            className={cn(
              "text-[13.5px] font-semibold",
              !done && !isCurrent && "text-muted-foreground",
            )}
          >
            {meta.title}
            {step && step.revision > 1 && (
              <span className="ml-1.5 text-[11px] font-medium text-warning">
                rev {step.revision}
              </span>
            )}
          </h3>
          {done && canReopen && (
            <button
              type="button"
              onClick={() => run("reopen")}
              disabled={!!busy}
              className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" /> Reopen
            </button>
          )}
        </div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">{meta.what}</p>

        {done && step && (
          <div className="mt-1.5 space-y-0.5 text-[12px]">
            <p>
              Done {fmtDate(step.completedAt!.slice(0, 10))}
              {step.completedByName ? ` by ${step.completedByName}` : ""}
              {stepKey === "risk_category" && row.data.riskCategory
                ? ` · category ${RISK_META[row.data.riskCategory].label}`
                : ""}
              {stepKey === "screening" && step.decision
                ? ` · decision: ${DECISION_LABEL[step.decision]}`
                : ""}
            </p>
            {step.documentName && (
              <p className="text-muted-foreground">
                Report:{" "}
                {step.hasDocument ? (
                  <FileLink
                    path={`/sites/${row.site.id}/lifecycle/${stepKey}/download`}
                    name={step.documentName}
                  />
                ) : (
                  step.documentName
                )}
              </p>
            )}
            {step.notes && <p className="text-muted-foreground">Notes: {step.notes}</p>}
            {(meta.needsDocument || meta.allowsDocument) && (
              <DoneReport
                siteId={row.site.id}
                stepKey={stepKey}
                hasReport={!!step.hasDocument}
                label={meta.output}
                onChanged={onChanged}
              />
            )}
          </div>
        )}

        {extra && <div className="mt-2.5">{extra}</div>}

        {isCurrent && (
          <div className="mt-2.5 space-y-2.5 rounded-xl border border-border/60 bg-muted/20 p-3">
            {!step && (
              <p className="text-[12px]">
                Not started. Target: <b>{meta.targetDays} days</b> · Output: {meta.output}.
              </p>
            )}
            {(meta.needsDocument || meta.allowsDocument) && (
              <div className="space-y-1">
                <Label htmlFor={`doc-${stepKey}`} className="text-[12px]">
                  {meta.output}
                  {!meta.needsDocument && (
                    <span className="text-muted-foreground"> (optional)</span>
                  )}
                </Label>
                {step?.documentName && !file && (
                  <p className="text-[12px] text-muted-foreground">
                    Current:{" "}
                    {step.hasDocument ? (
                      <FileLink
                        path={`/sites/${row.site.id}/lifecycle/${stepKey}/download`}
                        name={step.documentName}
                      />
                    ) : (
                      step.documentName
                    )}{" "}
                    — attach a new file to replace it.
                  </p>
                )}
                <FileField
                  id={`doc-${stepKey}`}
                  value={file}
                  onChange={setFile}
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
                  label={`Attach the ${meta.output}`}
                />
              </div>
            )}
            {stepKey === "screening" && <DecisionPicker value={decision} onChange={setDecision} />}
            {stepKey === "risk_category" && (
              <fieldset className="space-y-1">
                <legend className="text-[12px] font-medium">Risk category</legend>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCat(c)}
                      aria-pressed={cat === c}
                      className={cn(
                        "rounded-lg border px-2 py-1.5 text-left text-[12px] transition-colors",
                        cat === c
                          ? "border-primary bg-primary/10"
                          : "border-border/70 hover:bg-muted/40",
                      )}
                    >
                      <span className="block font-semibold" style={{ color: RISK_META[c].color }}>
                        {RISK_META[c].label}
                      </span>
                      <span className="block text-[10.5px] leading-tight text-muted-foreground">
                        {RISK_META[c].hint}
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="space-y-1">
              <Label htmlFor={`notes-${stepKey}`} className="text-[12px]">
                {needsReason ||
                (stepKey === "risk_category" && cat && suggested && cat !== suggested)
                  ? `Reason for ${cat} instead of the suggested ${suggested} (required)`
                  : "Notes"}
              </Label>
              <Textarea
                id={`notes-${stepKey}`}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Findings, consultant, decisions…"
                className="text-[12.5px]"
              />
            </div>
            {blocker && <p className="text-[12px] text-warning">{blocker}</p>}
            {stepKey === "screening" && !decision && (
              <p className="text-[12px] text-muted-foreground">
                Choose Go, Go with conditions or No-Go to finish screening.
              </p>
            )}
            {stepKey === "screening" && decision === "no_go" && (
              <p className="text-[12px] text-destructive">
                No-Go stops this site's lifecycle after screening.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => run("start")} disabled={!!busy}>
                {busy === "start" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {step ? "Save" : "Start"}
              </Button>
              <Button size="sm" onClick={() => run("complete")} disabled={!!busy || !canComplete}>
                {busy === "complete" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                )}
                Mark done
              </Button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

function MonitoringItem({
  row,
  review,
  findings,
  onChanged,
}: {
  row: Row;
  review: (siteId: string, c: RiskCategory, notes: string) => Promise<SiteLifecycle>;
  findings: ReturnType<typeof useFindings>;
  onChanged: () => void;
}) {
  const { goto } = useEsg();
  const { data, view } = row;
  const active = view.phase === "monitoring";
  const mon = data.monitoring;
  const fs = data.findings;
  const suggested = fs.residualCategory ?? "D";
  const [cat, setCat] = useState<RiskCategory | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCat(null);
    setNotes("");
  }, [data.reviews.length]);

  const prev = data.riskCategory;
  const chosen = cat ?? suggested;
  // Maintaining operations after a reduced review: holding the category is fine.
  const maintaining = !!data.reviews[0]?.reduced;
  const reduced = prev
    ? chosen > prev || (chosen === prev && (chosen === "D" || maintaining))
    : null;
  const pr = periodicReview(data);
  const [reviewNow, setReviewNow] = useState(false);
  const assessedGaps = findings.findings.filter(
    (f) => f.result === "gap" && f.source !== "monitoring",
  );
  const monitoringGaps = findings.findings.filter(
    (f) => f.result === "gap" && f.source === "monitoring" && f.status === "open",
  );
  const hasInspection = (mon?.inspectionsSinceImplementation ?? 0) > 0;
  const hasMonth = (mon?.monthsSinceImplementation ?? 0) > 0;
  const residualOk = (fs.residualMissing ?? 0) === 0;
  const ready = hasInspection && hasMonth && residualOk;
  const go = (sub: string) => goto("monitoring", { sub: `${sub}:${row.site.id}` });

  const submit = async () => {
    setBusy(true);
    try {
      const r = await review(row.site.id, chosen, notes.trim());
      const latest = r.reviews[0];
      if (latest?.reduced)
        toast.success("Risk review recorded", {
          description:
            "Lower risk profile — maintain operations; the next periodic review is scheduled.",
        });
      else
        toast.warning("Risk not reduced", {
          description: "The action plan and implementation are reopened as a new revision.",
        });
    } catch (e) {
      toast.error("Could not record the review", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex gap-3">
      <span
        className={cn(
          "grid h-6 w-6 shrink-0 place-items-center rounded-full border",
          active
            ? "border-primary bg-primary/10 text-primary"
            : "border-border bg-card text-muted-foreground",
        )}
      >
        <ShieldCheck className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <h3 className={cn("text-[13.5px] font-semibold", !active && "text-muted-foreground")}>
          Monitoring & &ldquo;risk reduced?&rdquo; review
        </h3>
        <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
          6A monthly EHS inspection and 6B data book & registers (in Monitoring) show whether the
          plan works. Then re-score each gap and review the category: reduced → maintain operations
          with periodic reviews; not reduced → update the plan and implement again.
        </p>

        {active && pr && (
          <div
            className={cn(
              "mt-2.5 rounded-xl border p-3 text-[12.5px]",
              pr.overdue
                ? "border-destructive/40 bg-destructive/5"
                : pr.dueSoon
                  ? "border-warning/40 bg-warning/5"
                  : "border-success/40 bg-success/5",
            )}
          >
            <p className="font-semibold text-success">
              Maintain operations · lower risk profile ({RISK_META[pr.category].label})
            </p>
            <p className="mt-1 flex items-start gap-1.5 text-muted-foreground">
              <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                Ongoing monitoring continues (6A inspections, 6B data). Next periodic risk review{" "}
                <b
                  className={cn(
                    pr.overdue
                      ? "text-destructive"
                      : pr.dueSoon
                        ? "text-warning"
                        : "text-foreground",
                  )}
                >
                  {pr.overdue
                    ? `overdue since ${fmtDate(pr.nextDue)}`
                    : `due ${fmtDate(pr.nextDue)}`}
                </b>{" "}
                — every {pr.everyMonths} months for category {pr.category}. Keeping the category
                holds the profile; a higher risk reopens the plan.
              </span>
            </p>
            {!pr.dueSoon && !reviewNow && (
              <Button
                size="sm"
                variant="outline"
                className="mt-2 h-7 text-[12px]"
                onClick={() => setReviewNow(true)}
              >
                Review now
              </Button>
            )}
          </div>
        )}

        {active && (!pr || pr.dueSoon || reviewNow) && (
          <div className="mt-2.5 space-y-3 rounded-xl border border-border/60 bg-muted/20 p-3">
            <ul className="space-y-2 text-[12.5px]">
              <Evidence
                ok={hasInspection}
                label="6A · Site EHS inspection since implementation"
                detail={
                  mon?.lastInspection
                    ? `Last inspected ${fmtDate(mon.lastInspection)} · ${mon.inspections} in total`
                    : "None recorded yet"
                }
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[12px]"
                    onClick={() => go("inspections")}
                  >
                    {hasInspection ? "Open" : "Record"}
                  </Button>
                }
              />
              <Evidence
                ok={hasMonth}
                label="6B · Data book month submitted since implementation"
                detail={
                  mon?.lastPeriod
                    ? `Last submitted ${mon.lastPeriod} · ${mon.submittedMonths} month(s)`
                    : "No month submitted yet"
                }
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[12px]"
                    onClick={() => go("book")}
                  >
                    {hasMonth ? "Open" : "Enter"}
                  </Button>
                }
              />
              {(mon?.openEvents ?? 0) > 0 && (
                <Evidence
                  ok={false}
                  label={`${mon?.openEvents} open grievance / incident`}
                  detail="Not a blocker — consider them in the review."
                  action={
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[12px]"
                      onClick={() => go("registers")}
                    >
                      Open
                    </Button>
                  }
                />
              )}
            </ul>

            <div>
              <p className="text-[12px] font-medium">
                Residual risk — re-score each gap after the plan
                {!residualOk && (
                  <span className="ml-1 text-warning">({fs.residualMissing} left)</span>
                )}
              </p>
              {assessedGaps.length === 0 && monitoringGaps.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">No gaps recorded for this site.</p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {assessedGaps.map((f) => (
                    <ResidualRow key={f.id} f={f} findings={findings} onChanged={onChanged} />
                  ))}
                  {monitoringGaps.map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="min-w-0 truncate">
                        <span className="mr-1 rounded bg-warning/15 px-1 text-[10.5px] text-warning">
                          monitoring
                        </span>
                        {f.title}
                      </span>
                      <ScoreChip score={f.score} label="open" />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <p className="text-[12px]">
              Current category: <b>{prev ? RISK_META[prev].label : "—"}</b> · residual scores
              suggest{" "}
              <b style={{ color: RISK_META[suggested].color }}>{RISK_META[suggested].label}</b>.
              What is it now?
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCat(c)}
                  aria-pressed={chosen === c}
                  className={cn(
                    "rounded-lg border px-2 py-1.5 text-[12px] font-semibold transition-colors",
                    chosen === c
                      ? "border-primary bg-primary/10"
                      : "border-border/70 hover:bg-muted/40",
                  )}
                  style={{ color: RISK_META[c].color }}
                >
                  {RISK_META[c].label}
                </button>
              ))}
            </div>
            {reduced != null && (
              <p
                className={cn(
                  "text-[12px] font-medium",
                  reduced ? "text-success" : "text-destructive",
                )}
              >
                {reduced
                  ? "Reduced → recorded for reporting."
                  : "Not reduced → the action plan and implementation will reopen."}
              </p>
            )}
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              aria-label="Review notes"
              placeholder={
                chosen !== suggested
                  ? `Why ${RISK_META[chosen].label} and not the suggested ${RISK_META[suggested].label}?`
                  : "What the monitoring showed, e.g. no oil spills for 3 months"
              }
              className="text-[12.5px]"
            />
            <div className="flex items-center justify-end gap-2">
              {!ready && (
                <span className="mr-auto text-[11.5px] text-warning">
                  {!hasInspection
                    ? "Record an inspection first."
                    : !hasMonth
                      ? "Submit a data-book month first."
                      : "Re-score every gap first."}
                </span>
              )}
              <Button size="sm" onClick={submit} disabled={busy || !ready || !notes.trim()}>
                {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                Record review
              </Button>
            </div>
          </div>
        )}

        {data.reviews.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {data.reviews.map((r) => (
              <li key={r.id} className="rounded-lg border border-border/50 px-3 py-2 text-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {r.previousCategory} → {r.newCategory}{" "}
                    <span className={r.reduced ? "text-success" : "text-destructive"}>
                      ·{" "}
                      {!r.reduced
                        ? "not reduced"
                        : r.previousCategory === r.newCategory
                          ? "held (periodic review)"
                          : "reduced"}
                    </span>
                  </span>
                  <span className="text-muted-foreground">
                    {fmtDate(r.reviewedAt.slice(0, 10))}
                    {r.reviewedByName ? ` · ${r.reviewedByName}` : ""}
                  </span>
                </div>
                <p className="mt-0.5 text-muted-foreground">{r.notes}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** Greenfield ESIA sub-step: each potential impact, its score and its mitigation. */
function ImpactAnalysis({
  impacts,
  canEdit,
  findings,
  onChanged,
}: {
  impacts: Finding[];
  canEdit: boolean;
  findings: ReturnType<typeof useFindings>;
  onChanged: () => void;
}) {
  const missing = impacts.filter((f) => f.status === "open" && !f.mitigation?.trim()).length;
  return (
    <div className="mt-3 rounded-xl border border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] font-semibold">Potential impact analysis</p>
        <span
          className={cn(
            "text-[11.5px] font-medium",
            impacts.length === 0
              ? "text-muted-foreground"
              : missing
                ? "text-warning"
                : "text-success",
          )}
        >
          {impacts.length === 0
            ? "No impacts recorded"
            : missing
              ? `${missing} of ${impacts.length} need a mitigation`
              : `${impacts.length} impact${impacts.length === 1 ? "" : "s"} · all mitigated`}
        </span>
      </div>
      <p className="mt-0.5 text-[11.5px] text-muted-foreground">
        What the new project will cause (land, dust, noise, traffic, community), how severe and
        likely, and the mitigation the ESMP will carry. Add impacts above as type “Impact”.
      </p>
      {impacts.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {impacts.map((f) => (
            <ImpactRow
              key={f.id}
              f={f}
              canEdit={canEdit}
              findings={findings}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ImpactRow({
  f,
  canEdit,
  findings,
  onChanged,
}: {
  f: Finding;
  canEdit: boolean;
  findings: ReturnType<typeof useFindings>;
  onChanged: () => void;
}) {
  const [text, setText] = useState(f.mitigation ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await findings.edit(f.id, { mitigation: text.trim() });
      onChanged();
    } catch (e) {
      toast.error("Could not save the mitigation", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };
  const dirty = text.trim() !== (f.mitigation ?? "").trim();
  return (
    <li className="rounded-lg border border-border/50 bg-card px-2.5 py-2 text-[12px]">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-medium">
          <span className="mr-1 text-muted-foreground">{f.psArea}</span>
          {f.title}
        </span>
        <ScoreChip score={f.score} label={SEVERITY[(f.severity ?? 1) - 1]?.toLowerCase() ?? ""} />
      </div>
      {canEdit ? (
        <div className="mt-1.5 flex gap-1.5">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Mitigation, e.g. water sprinkling twice a day"
            aria-label={`Mitigation for ${f.title}`}
            className="h-7 text-[12px]"
          />
          <Button
            size="sm"
            className="h-7 px-2 text-[12px]"
            disabled={busy || !dirty || !text.trim()}
            onClick={() => void save()}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
          </Button>
        </div>
      ) : (
        <p className="mt-0.5 text-muted-foreground">
          {f.mitigation?.trim() ? `Mitigation: ${f.mitigation}` : "No mitigation recorded"}
        </p>
      )}
    </li>
  );
}

function Evidence({
  ok,
  label,
  detail,
  action,
}: {
  ok: boolean;
  label: string;
  detail: string;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-start justify-between gap-2">
      <span className="flex items-start gap-1.5">
        {ok ? (
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
        ) : (
          <CircleDot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
        )}
        <span>
          <span className="font-medium">{label}</span>
          <span className="block text-[11.5px] text-muted-foreground">{detail}</span>
        </span>
      </span>
      {action}
    </li>
  );
}

function ResidualRow({
  f,
  findings,
  onChanged,
}: {
  f: Finding;
  findings: ReturnType<typeof useFindings>;
  onChanged: () => void;
}) {
  const [l, setL] = useState(f.residualLikelihood ?? 0);
  const [s, setS] = useState(f.residualSeverity ?? 0);
  const [busy, setBusy] = useState(false);
  const save = async (nl: number, ns: number) => {
    setL(nl);
    setS(ns);
    if (!nl || !ns) return;
    setBusy(true);
    try {
      await findings.setResidual(f.id, nl, ns);
      onChanged();
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const sel = "h-7 rounded-md border border-input bg-background px-1 text-[11.5px]";
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
      <span className="min-w-0 flex-1 truncate" title={f.title}>
        {f.title}
        {f.status === "closed" && <span className="ml-1 text-success">· closed</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <ScoreChip score={f.score} label="was" />
        <select
          value={l}
          onChange={(e) => save(Number(e.target.value), s)}
          aria-label={`Residual likelihood for ${f.title}`}
          className={sel}
          disabled={busy}
        >
          <option value={0}>Likelihood…</option>
          {LIKELIHOOD.map((x, i) => (
            <option key={x} value={i + 1}>
              {i + 1} {x}
            </option>
          ))}
        </select>
        <select
          value={s}
          onChange={(e) => save(l, Number(e.target.value))}
          aria-label={`Residual severity for ${f.title}`}
          className={sel}
          disabled={busy}
        >
          <option value={0}>Severity…</option>
          {SEVERITY.map((x, i) => (
            <option key={x} value={i + 1}>
              {i + 1} {x}
            </option>
          ))}
        </select>
        {l > 0 && s > 0 ? <ScoreChip score={l * s} label="now" /> : <span className="w-12" />}
      </span>
    </li>
  );
}

function ImplementationProgress({
  open,
  total,
  overdue,
}: {
  open: number;
  total: number;
  overdue: number;
}) {
  const closed = total - open;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[12px]">
        <span>
          <b className="num">{closed}</b> of <b className="num">{total}</b> actions closed
        </span>
        {overdue > 0 && <span className="font-medium text-destructive">{overdue} overdue</span>}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-success" style={{ width: `${(closed / total) * 100}%` }} />
      </div>
    </div>
  );
}

const DECISIONS: { key: NonNullable<StepAction["decision"]>; label: string; hint: string }[] = [
  { key: "go", label: "Go", hint: "No red flags — proceed to the assessment" },
  {
    key: "go_with_conditions",
    label: "Go with conditions",
    hint: "Proceed; red flags must be handled",
  },
  { key: "no_go", label: "No-Go", hint: "Stop — the site does not proceed" },
];

export function DecisionPicker({
  value,
  onChange,
}: {
  value: StepAction["decision"] | null;
  onChange: (d: NonNullable<StepAction["decision"]>) => void;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-[12px] font-medium">Screening decision</legend>
      <div className="grid gap-1.5 sm:grid-cols-3">
        {DECISIONS.map((d) => (
          <button
            key={d.key}
            type="button"
            aria-pressed={value === d.key}
            onClick={() => onChange(d.key)}
            className={cn(
              "rounded-lg border px-2 py-1.5 text-left text-[12px] transition-colors",
              value === d.key
                ? d.key === "no_go"
                  ? "border-destructive bg-destructive/10"
                  : "border-primary bg-primary/10"
                : "border-border/70 hover:bg-muted/40",
            )}
          >
            <span className="block font-semibold">{d.label}</span>
            <span className="block text-[10.5px] leading-tight text-muted-foreground">
              {d.hint}
            </span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const DECISION_LABEL: Record<string, string> = {
  go: "Go",
  go_with_conditions: "Go with conditions",
  no_go: "No-Go",
};

function RiskSuggestion({
  findings,
  chosen,
}: {
  findings: SiteLifecycle["findings"];
  chosen: RiskCategory | null;
}) {
  const c = findings.suggestedCategory;
  return (
    <div className="rounded-lg border border-border/60 bg-card px-3 py-2 text-[12px]">
      <p>
        Findings suggest <b style={{ color: RISK_META[c].color }}>{RISK_META[c].label}</b>
        {findings.maxScore != null
          ? ` — highest open gap scores ${findings.maxScore}/25`
          : " — no open gaps recorded"}
        {` · ${findings.openGaps} open gap${findings.openGaps === 1 ? "" : "s"}`}.
      </p>
      <p className="text-[11px] text-muted-foreground">
        Bands: 15–25 → A · 10–14 → B · 5–9 → C · below 5 → D.
        {chosen && chosen !== c ? ` Chosen ${chosen}: the reason is in the notes.` : ""}
      </p>
    </div>
  );
}

/** Attach or replace the report of a finished step without reopening it. */
function DoneReport({
  siteId,
  stepKey,
  hasReport,
  label,
  onChanged,
}: {
  siteId: string;
  stepKey: StepKey;
  hasReport: boolean;
  label: string;
  onChanged: () => void;
}) {
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <FileField
        value={file}
        onChange={setFile}
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
        label={hasReport ? `Replace the ${label}` : `Attach the ${label}`}
      />
      {file && (
        <Button
          size="sm"
          className="h-7"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await esgApi.put(`/sites/${siteId}/lifecycle/${stepKey}/document`, {
                documentName: file.fileName,
                documentKey: file.fileKey,
              });
              toast.success(`${label} saved`);
              setFile(null);
              onChanged();
            } catch (e) {
              toast.error("Could not save the file", {
                description: e instanceof Error ? e.message : String(e),
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Save file
        </Button>
      )}
    </div>
  );
}
