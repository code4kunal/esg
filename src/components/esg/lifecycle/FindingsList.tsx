import { useState } from "react";
import { Check, CircleCheck, Loader2, Plus, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  KINDS,
  LIKELIHOOD,
  PS_AREAS,
  SEVERITY,
  kindLabel,
  psLabel,
  scoreTone,
  type Finding,
  type FindingDraft,
  type FindingKind,
  type FindingSource,
  type PsArea,
  type useFindings,
} from "@/lib/esg-findings";

type Api = ReturnType<typeof useFindings>;
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ScoreChip({ score, label }: { score?: number | null; label?: string }) {
  if (score == null) return null;
  const c = scoreTone(score);
  return (
    <span
      className="num inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[11px] font-semibold"
      style={{ color: c, background: `color-mix(in oklab, ${c} 14%, transparent)` }}
      title="Likelihood × severity (1–25)"
    >
      {label ? `${label} ` : ""}
      {score}
    </span>
  );
}

/**
 * Findings for one site and one source — screening red flags, or what the
 * ESDD / ESIA checked and found. Gaps are scored likelihood × severity.
 */
export function FindingsList({
  siteId,
  source,
  api,
  canAdd,
  onChanged,
  intro,
}: {
  siteId: string;
  source: FindingSource;
  api: Api;
  canAdd: boolean;
  onChanged?: () => void;
  intro: string;
}) {
  const [adding, setAdding] = useState(false);
  const mine = api.findings.filter((f) => f.source === source);
  const gaps = mine.filter((f) => f.result === "gap");

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium">
          {source === "screening" ? "Red flags & checks" : "Findings"}{" "}
          <span className="font-normal text-muted-foreground">
            · {mine.length - gaps.length} adequate · {gaps.length} gap{gaps.length === 1 ? "" : "s"}
          </span>
        </span>
        {canAdd && !adding && (
          <Button size="sm" variant="outline" className="h-7" onClick={() => setAdding(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add
          </Button>
        )}
      </div>
      {mine.length === 0 && !adding && (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-2 text-[12px] text-muted-foreground">
          {intro}
        </p>
      )}
      {adding && (
        <FindingForm
          source={source}
          onCancel={() => setAdding(false)}
          onSave={async (d) => {
            await api.add(siteId, d);
            toast.success(d.result === "gap" ? "Gap recorded" : "Check recorded");
            setAdding(false);
            onChanged?.();
          }}
        />
      )}
      <ul className="space-y-1.5">
        {mine.map((f) => (
          <FindingRow key={f.id} f={f} api={api} onChanged={onChanged} />
        ))}
      </ul>
    </div>
  );
}

export function FindingForm({
  source,
  onSave,
  onCancel,
}: {
  source: FindingSource;
  onSave: (d: FindingDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const [result, setResult] = useState<"adequate" | "gap">(
    source === "screening" ? "gap" : "adequate",
  );
  const [ps, setPs] = useState<PsArea>("PS3");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<FindingKind>(source === "screening" ? "red_flag" : "risk");
  const [l, setL] = useState(3);
  const [s, setS] = useState(3);
  const [mitigation, setMitigation] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await onSave({
        source,
        psArea: ps,
        title: title.trim(),
        result,
        description: description.trim() || undefined,
        ...(result === "gap"
          ? { kind, likelihood: l, severity: s, mitigation: mitigation.trim() || undefined }
          : {}),
      });
    } catch (e) {
      toast.error("Could not save", { description: err(e) });
      setBusy(false);
    }
  };

  const sel = "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]";
  return (
    <div className="space-y-2 rounded-lg border border-primary/40 bg-card p-3">
      <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Result">
        {(["adequate", "gap"] as const).map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={result === r}
            onClick={() => setResult(r)}
            className={cn(
              "rounded-md border px-2 py-1.5 text-[12px] font-medium",
              result === r
                ? r === "gap"
                  ? "border-warning bg-warning/10"
                  : "border-success bg-success/10"
                : "border-border/70 text-muted-foreground",
            )}
          >
            {r === "gap" ? "Gap / risk found" : "Checked — adequate"}
          </button>
        ))}
      </div>
      <div className="space-y-1">
        <Label htmlFor="f-title" className="text-[12px]">
          {result === "gap" ? "What was found" : "What was checked"}
        </Label>
        <Input
          id="f-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            result === "gap"
              ? "e.g. Used oil stored on open ground near the drain"
              : "e.g. Fire NOC and hydrant coverage"
          }
          className="h-8 text-[12.5px]"
          autoFocus
        />
      </div>
      <div className={cn("grid gap-2", result === "gap" ? "sm:grid-cols-2" : "")}>
        <div className="space-y-1">
          <Label htmlFor="f-ps" className="text-[12px]">
            IFC Performance Standard
          </Label>
          <select
            id="f-ps"
            className={sel}
            value={ps}
            onChange={(e) => setPs(e.target.value as PsArea)}
          >
            {PS_AREAS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        {result === "gap" && (
          <div className="space-y-1">
            <Label htmlFor="f-kind" className="text-[12px]">
              Type
            </Label>
            <select
              id="f-kind"
              className={sel}
              value={kind}
              onChange={(e) => setKind(e.target.value as FindingKind)}
            >
              {KINDS.map((k) => (
                <option key={k.key} value={k.key}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {result === "gap" && (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <div className="space-y-1">
              <Label htmlFor="f-l" className="text-[12px]">
                Likelihood
              </Label>
              <select
                id="f-l"
                className={sel}
                value={l}
                onChange={(e) => setL(Number(e.target.value))}
              >
                {LIKELIHOOD.map((x, i) => (
                  <option key={x} value={i + 1}>
                    {i + 1} · {x}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="f-s" className="text-[12px]">
                Severity
              </Label>
              <select
                id="f-s"
                className={sel}
                value={s}
                onChange={(e) => setS(Number(e.target.value))}
              >
                {SEVERITY.map((x, i) => (
                  <option key={x} value={i + 1}>
                    {i + 1} · {x}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end pb-1">
              <ScoreChip score={l * s} label="Score" />
            </div>
          </div>
          <Textarea
            value={mitigation}
            onChange={(e) => setMitigation(e.target.value)}
            rows={2}
            aria-label="Proposed mitigation"
            placeholder="Proposed mitigation — becomes the ESAP / ESMP action"
            className="text-[12.5px]"
          />
        </>
      )}
      <Textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={1}
        aria-label="Details (optional)"
        placeholder="Details (optional)"
        className="text-[12.5px]"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} disabled={busy || !title.trim()}>
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Save
        </Button>
      </div>
    </div>
  );
}

export function FindingRow({
  f,
  api,
  siteName,
  onChanged,
}: {
  f: Finding;
  api: Pick<Api, "close" | "reopen" | "remove">;
  siteName?: string;
  onChanged?: () => void;
}) {
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(msg, { description: f.title });
      setClosing(false);
      setNote("");
      onChanged?.();
    } catch (e) {
      toast.error("Could not update the finding", { description: err(e) });
    } finally {
      setBusy(false);
    }
  };
  const gap = f.result === "gap";

  return (
    <li className="rounded-lg border border-border/60 bg-card px-3 py-2">
      <div className="flex items-start gap-2.5">
        {gap ? (
          <TriangleAlert
            className={cn(
              "mt-0.5 h-3.5 w-3.5 shrink-0",
              f.status === "closed" ? "text-success" : "text-warning",
            )}
            aria-label="gap"
          />
        ) : (
          <CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-label="adequate" />
        )}
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "text-[12.5px] font-medium",
              f.status === "closed" && "text-muted-foreground",
            )}
          >
            {f.title}
            {f.status === "closed" && (
              <span className="ml-1.5 text-[11px] text-success">closed</span>
            )}
          </p>
          <p className="text-[11.5px] text-muted-foreground">
            {siteName && <span className="font-medium text-foreground">{siteName} · </span>}
            {psLabel(f.psArea)}
            {gap && ` · ${kindLabel(f.kind)}`}
            {gap &&
              ` · ${f.actions.total ? `${f.actions.total} action${f.actions.total === 1 ? "" : "s"} (${f.actions.open} open)` : "no action yet"}`}
          </p>
          {f.mitigation && (
            <p className="mt-0.5 text-[11.5px]">
              <span className="text-muted-foreground">Mitigation:</span> {f.mitigation}
            </p>
          )}
          {f.closedNote && (
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">Closed: {f.closedNote}</p>
          )}
        </div>
        {gap && (
          <span className="flex shrink-0 flex-col items-end gap-0.5">
            <ScoreChip score={f.score} />
            {f.residualScore != null && <ScoreChip score={f.residualScore} label="now" />}
          </span>
        )}
        {!closing && (
          <span className="flex shrink-0 gap-0.5">
            {gap && f.status === "open" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[12px]"
                onClick={() => setClosing(true)}
                title="Close the gap once its actions are done"
              >
                <Check className="h-3.5 w-3.5" />
              </Button>
            )}
            {f.status === "closed" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-muted-foreground"
                disabled={busy}
                onClick={() => run(() => api.reopen(f.id), "Finding reopened")}
                title="Reopen"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            )}
            {f.actions.total === 0 && f.status === "open" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-muted-foreground hover:text-destructive"
                disabled={busy}
                onClick={() => run(() => api.remove(f.id), "Deleted")}
                title="Delete (only a mistake with no actions)"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </span>
        )}
      </div>
      {closing && (
        <div className="mt-2 space-y-2 border-t border-border/50 pt-2">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            autoFocus
            aria-label="How was it resolved?"
            placeholder="How was it resolved? (all linked actions must be closed)"
            className="text-[12.5px]"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setClosing(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || !note.trim()}
              onClick={() => run(() => api.close(f.id, note.trim()), "Gap closed")}
            >
              Close gap
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
