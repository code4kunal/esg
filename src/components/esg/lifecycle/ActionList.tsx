import { useState } from "react";
import { Ban, Check, Circle, Loader2, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import {
  ACTION_CATEGORIES,
  categoryLabel,
  daysOverdue,
  type ActionCategory,
  type ActionDraft,
  type PlanAction,
  type useActions,
} from "@/lib/esg-actions";
import { PersonPicker } from "../sites/PersonPicker";
import { FileField, FileLink } from "../FileField";
import type { UploadedFile } from "@/lib/esg-files";
import type { Finding } from "@/lib/esg-findings";

type Api = ReturnType<typeof useActions>;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "Due in 5 days" / "3 days overdue" / "Due today". */
export function DueLabel({ a }: { a: PlanAction }) {
  const d = daysOverdue(a);
  if (d == null) return <span>Due {fmtDate(a.dueDate)}</span>;
  return (
    <span
      className={cn(d > 0 ? "font-medium text-destructive" : d >= -7 ? "text-warning" : undefined)}
    >
      {d > 0
        ? `${d} day${d === 1 ? "" : "s"} overdue`
        : d === 0
          ? "Due today"
          : `Due ${fmtDate(a.dueDate)}`}
    </span>
  );
}

export function ActionList({
  siteId,
  siteopsSiteId,
  api,
  canAdd,
  canReopen,
  planLabel,
  onChanged,
  gaps = [],
}: {
  siteId: string;
  siteopsSiteId?: string;
  api: Api;
  /** Risk category set and implementation not done. */
  canAdd: boolean;
  /** Implementation not done (closed actions can go back to open). */
  canReopen: boolean;
  planLabel: string;
  onChanged?: () => void;
  /** Open gaps from the risk register — each action answers one. */
  gaps?: Finding[];
}) {
  const [adding, setAdding] = useState(false);
  const open = api.actions.filter((a) => a.status === "open").length;
  const done = api.actions.filter((a) => a.status === "done").length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium">
          {planLabel} actions{" "}
          <span className="font-normal text-muted-foreground">
            · {open} open · {done} done
          </span>
        </span>
        {canAdd && !adding && (
          <Button size="sm" variant="outline" className="h-7" onClick={() => setAdding(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add action
          </Button>
        )}
      </div>

      {api.error && <p className="text-[12px] text-destructive">{api.error}</p>}
      {api.loading && api.actions.length === 0 && (
        <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading actions…
        </p>
      )}

      {adding && (
        <AddForm
          siteopsSiteId={siteopsSiteId}
          gaps={gaps}
          onCancel={() => setAdding(false)}
          onSave={async (d) => {
            await api.add(siteId, d);
            toast.success("Action added");
            setAdding(false);
            onChanged?.();
          }}
        />
      )}

      {!api.loading && api.actions.length === 0 && !adding && (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-2 text-[12px] text-muted-foreground">
          No actions yet. Add one action per gap or impact the report found — what to do, who owns
          it and by when.
        </p>
      )}

      <ul className="space-y-1.5">
        {api.actions.map((a) => (
          <ActionRow key={a.id} a={a} api={api} canReopen={canReopen} onChanged={onChanged} />
        ))}
      </ul>
    </div>
  );
}

function AddForm({
  siteopsSiteId,
  gaps,
  onSave,
  onCancel,
}: {
  siteopsSiteId?: string;
  gaps: Finding[];
  onSave: (d: ActionDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const unanswered = gaps.filter((g) => g.actions.total === 0);
  const [findingId, setFindingId] = useState<string>(unanswered[0]?.id ?? gaps[0]?.id ?? "");
  const pickedGap = gaps.find((g) => g.id === findingId);
  const [title, setTitle] = useState(pickedGap?.mitigation ?? "");
  const [category, setCategory] = useState<ActionCategory>("environment");
  const [owner, setOwner] = useState<{ id: string; name: string } | null>(null);
  const [due, setDue] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = title.trim() !== "" && !!owner && due !== "";

  const save = async () => {
    if (!ok || !owner) return;
    setBusy(true);
    try {
      await onSave({
        title: title.trim(),
        category,
        ownerRef: owner.id,
        ownerName: owner.name,
        dueDate: due,
        description: description.trim() || undefined,
        findingId: findingId || undefined,
      });
    } catch (e) {
      toast.error("Could not add the action", { description: errText(e) });
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-primary/40 bg-card p-3">
      {gaps.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor="act-gap" className="text-[12px]">
            Answers which gap
          </Label>
          <select
            id="act-gap"
            value={findingId}
            onChange={(e) => {
              setFindingId(e.target.value);
              const g = gaps.find((x) => x.id === e.target.value);
              if (g?.mitigation && !title.trim()) setTitle(g.mitigation);
            }}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]"
          >
            {gaps.map((g) => (
              <option key={g.id} value={g.id}>
                [{g.score}] {g.title}
                {g.actions.total === 0 ? " — no action yet" : ""}
              </option>
            ))}
            <option value="">Not linked to a gap</option>
          </select>
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="act-title" className="text-[12px]">
          Action
        </Label>
        <Input
          id="act-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Build a bunded area for used-oil drums"
          className="h-8 text-[12.5px]"
          autoFocus
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="act-cat" className="text-[12px]">
            Area
          </Label>
          <select
            id="act-cat"
            value={category}
            onChange={(e) => setCategory(e.target.value as ActionCategory)}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]"
          >
            {ACTION_CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="act-owner" className="text-[12px]">
            Owner
          </Label>
          <PersonPicker
            id="act-owner"
            siteopsSiteId={siteopsSiteId}
            value={owner?.id}
            valueName={owner?.name}
            onChange={(p) => setOwner({ id: p.id, name: p.name })}
            placeholder="Choose a person"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="act-due" className="text-[12px]">
            Due date
          </Label>
          <Input
            id="act-due"
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
      </div>
      <Textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
        aria-label="Details (optional)"
        placeholder="Details (optional) — the finding it closes, how to verify"
        className="text-[12.5px]"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} disabled={!ok || busy}>
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Add action
        </Button>
      </div>
    </div>
  );
}

export function ActionRow({
  a,
  api,
  canReopen,
  siteName,
  onChanged,
}: {
  a: PlanAction;
  api: Pick<Api, "close" | "drop" | "reopen">;
  canReopen: boolean;
  siteName?: string;
  onChanged?: () => void;
}) {
  const [mode, setMode] = useState<null | "close" | "drop">(null);
  const [evidence, setEvidence] = useState<UploadedFile | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(msg, { description: a.title });
      setMode(null);
      setEvidence(null);
      setNote("");
      onChanged?.();
    } catch (e) {
      toast.error("Could not update the action", { description: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  const Icon = a.status === "done" ? Check : a.status === "dropped" ? Ban : Circle;
  return (
    <li className="rounded-lg border border-border/60 bg-card px-3 py-2">
      <div className="flex items-start gap-2.5">
        <Icon
          className={cn(
            "mt-0.5 h-3.5 w-3.5 shrink-0",
            a.status === "done"
              ? "text-success"
              : a.status === "dropped"
                ? "text-muted-foreground"
                : "text-primary",
          )}
          aria-label={a.status}
        />
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "text-[12.5px] font-medium",
              a.status === "dropped" && "text-muted-foreground line-through",
            )}
          >
            {a.title}
          </p>
          <p className="text-[11.5px] text-muted-foreground">
            {siteName && <span className="font-medium text-foreground">{siteName} · </span>}
            {categoryLabel(a.category)} · {a.ownerName || "—"} · <DueLabel a={a} />
            {a.planRevision > 1 && ` · rev ${a.planRevision}`}
          </p>
          {a.description && (
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">{a.description}</p>
          )}
          {a.status !== "open" && (
            <p className="mt-0.5 text-[11.5px]">
              {a.status === "done" ? "Closed" : "Dropped"}{" "}
              {a.closedAt ? fmtDate(a.closedAt.slice(0, 10)) : ""}
              {a.closedByName ? ` by ${a.closedByName}` : ""}
              {a.evidenceName && (
                <>
                  {" · evidence: "}
                  {a.hasEvidence ? (
                    <FileLink path={`/actions/${a.id}/evidence`} name={a.evidenceName} />
                  ) : (
                    a.evidenceName
                  )}
                </>
              )}
              {a.closureNote ? ` · ${a.closureNote}` : ""}
            </p>
          )}
        </div>
        {!mode && (
          <div className="flex shrink-0 gap-1">
            {a.status === "open" ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[12px]"
                  onClick={() => setMode("drop")}
                >
                  Drop
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[12px]"
                  onClick={() => setMode("close")}
                >
                  <Check className="mr-1 h-3 w-3" /> Close
                </Button>
              </>
            ) : (
              canReopen && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[12px] text-muted-foreground"
                  disabled={busy}
                  onClick={() => run(() => api.reopen(a.id), "Action reopened")}
                >
                  <RotateCcw className="mr-1 h-3 w-3" /> Reopen
                </Button>
              )
            )}
          </div>
        )}
      </div>

      {mode === "close" && (
        <div className="mt-2 space-y-2 border-t border-border/50 pt-2">
          <FileField
            value={evidence}
            onChange={setEvidence}
            label="Attach evidence (photo, report, invoice…)"
          />
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            aria-label="What was done"
            placeholder="What was done"
            className="text-[12.5px]"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setMode(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || (!evidence && !note.trim())}
              onClick={() =>
                run(
                  () => api.close(a.id, evidence ?? undefined, note.trim() || undefined),
                  "Action closed",
                )
              }
            >
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Close action
            </Button>
          </div>
        </div>
      )}
      {mode === "drop" && (
        <div className="mt-2 space-y-2 border-t border-border/50 pt-2">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            autoFocus
            aria-label="Why is it dropped?"
            placeholder="Why is it no longer needed?"
            className="text-[12.5px]"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setMode(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={busy || !note.trim()}
              onClick={() => run(() => api.drop(a.id, note.trim()), "Action dropped")}
            >
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Drop action
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
