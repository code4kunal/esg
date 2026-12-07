import { useState } from "react";
import { Can } from "../primitives";
import { GraduationCap, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import type { Site } from "@/lib/esg-sites";
import type { UploadedFile } from "@/lib/esg-files";
import { fmtNum } from "@/lib/esg-site-monitoring";
import {
  ASSURANCE_BRANCHES,
  TRAINING_MODES,
  TRAINING_TOPICS,
  branchName,
  useTrainings,
  type AssuranceBranch,
  type TrainingMode,
} from "@/lib/esg-assurance";
import { FileField, FileLink } from "../FileField";
import { inPeriod } from "@/lib/esg-filter";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { LoadError } from "./LoadError";

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Training per branch (Environment · Labour · OH&S) — the "Training" box of
 * each branch in the earlier lifecycle. Person-hours (duration × participants)
 * feed the Data portal's training indicators.
 */
export function TrainingPanel({
  site,
  sites,
  initialBranch,
}: {
  site: Site | null;
  sites: Site[];
  initialBranch?: string;
}) {
  const api = useTrainings();
  const [branch, setBranch] = useState<AssuranceBranch | "all">(
    ASSURANCE_BRANCHES.some((b) => b.key === initialBranch)
      ? (initialBranch as AssuranceBranch)
      : "all",
  );
  const [adding, setAdding] = useState(false);
  const { timeframe } = useEsg(); // FY or custom range from the ESG filter bar
  const name = new Map(sites.map((s) => [s.id, s.name]));
  if (api.error) return <LoadError what="trainings" error={api.error} retry={api.reload} />;

  const mine = api.trainings.filter((t) => (site ? t.siteId === site.id : name.has(t.siteId)));
  const thisFy = mine.filter((t) => inPeriod(timeframe, t.trainingDate));
  const shown = thisFy.filter((t) => branch === "all" || t.branch === branch);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {ASSURANCE_BRANCHES.map((b) => {
          const ts = thisFy.filter((t) => t.branch === b.key);
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => setBranch(branch === b.key ? "all" : b.key)}
              className={cn(
                "rounded-xl border bg-card p-3 text-left transition-colors",
                branch === b.key
                  ? "border-primary ring-1 ring-primary/30"
                  : "border-border/60 hover:border-primary/50",
              )}
            >
              <p
                className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide"
                style={{ color: b.color }}
              >
                <GraduationCap className="h-3.5 w-3.5" /> {b.label} · {timeframe.label}
              </p>
              <p className="mt-1 text-[20px] font-semibold num">
                {fmtNum(ts.reduce((n, t) => n + t.personHours, 0))}{" "}
                <span className="text-[12px] font-normal text-muted-foreground">person-hours</span>
              </p>
              <p className="text-[11.5px] text-muted-foreground">
                {ts.length} session{ts.length === 1 ? "" : "s"} ·{" "}
                {fmtNum(ts.reduce((n, t) => n + t.participants, 0))} participants ·{" "}
                {fmtNum(ts.reduce((n, t) => n + (t.women ?? 0), 0))} women
              </p>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-muted-foreground">
          {site ? "" : "Pick a site above to record a session. "}
          Person-hours feed the Data portal (OH&S training hours, E&S training person-hours,
          employees trained).
        </p>
        {site && !adding && (
          <Can perm="monitoring.record">
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Record training
            </Button>
          </Can>
        )}
      </div>

      {adding && site && (
        <TrainingForm
          site={site}
          defaultBranch={branch === "all" ? "ohs" : branch}
          api={api}
          onDone={() => setAdding(false)}
        />
      )}

      {api.loading && api.trainings.length === 0 ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : shown.length === 0 ? (
        <PanelCard>
          <EmptyState icon={GraduationCap} title="No training recorded yet" />
        </PanelCard>
      ) : (
        <PanelCard>
          <table className="w-full text-[12.5px]">
            <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-2 py-2">Topic</th>
                {!site && <th className="px-2 py-2">Site</th>}
                <th className="px-2 py-2 text-right">Hours</th>
                <th className="px-2 py-2 text-right">Participants</th>
                <th className="px-2 py-2 text-right">Person-hours</th>
                <th className="px-2 py-2">Evidence</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id} className="border-t border-border/50 align-top">
                  <td className="px-3 py-1.5 whitespace-nowrap">{fmtDate(t.trainingDate)}</td>
                  <td className="px-2 py-1.5">
                    <b>{t.topic}</b>
                    <span className="block text-[11px] text-muted-foreground">
                      {branchName(t.branch)} · {TRAINING_MODES.find((m) => m.key === t.mode)?.label}
                      {t.trainer ? ` · ${t.trainer}` : ""}
                    </span>
                  </td>
                  {!site && <td className="px-2 py-1.5">{name.get(t.siteId)}</td>}
                  <td className="num px-2 py-1.5 text-right">{fmtNum(t.durationHours, 1)}</td>
                  <td className="num px-2 py-1.5 text-right">
                    {t.participants}
                    {t.women ? (
                      <span className="block text-[11px] text-muted-foreground">
                        {t.women} women
                      </span>
                    ) : null}
                  </td>
                  <td className="num px-2 py-1.5 text-right font-medium">
                    {fmtNum(t.personHours, 1)}
                  </td>
                  <td className="px-2 py-1.5">
                    {t.hasEvidence ? (
                      <FileLink path={`/trainings/${t.id}/evidence`} name={t.evidenceName} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      aria-label={`Delete ${t.topic}`}
                      onClick={() =>
                        void api.remove(t.id).catch((e) =>
                          toast.error("Could not delete", {
                            description: e instanceof Error ? e.message : String(e),
                          }),
                        )
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </PanelCard>
      )}
    </div>
  );
}

function TrainingForm({
  site,
  defaultBranch,
  api,
  onDone,
}: {
  site: Site;
  defaultBranch: AssuranceBranch;
  api: ReturnType<typeof useTrainings>;
  onDone: () => void;
}) {
  const [branch, setBranch] = useState<AssuranceBranch>(defaultBranch);
  const [topic, setTopic] = useState("");
  const [date, setDate] = useState(today());
  const [trainer, setTrainer] = useState("");
  const [mode, setMode] = useState<TrainingMode>("classroom");
  const [hours, setHours] = useState("1");
  const [people, setPeople] = useState("");
  const [women, setWomen] = useState("");
  const [attendees, setAttendees] = useState("");
  const [evidence, setEvidence] = useState<UploadedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const h = Number(hours);
  const p = Number(people);
  const w = women.trim() === "" ? undefined : Number(women);
  const valid =
    topic.trim() &&
    date &&
    h > 0 &&
    Number.isInteger(p) &&
    p > 0 &&
    (w == null || (Number.isInteger(w) && w >= 0 && w <= p));
  const sel = "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]";

  return (
    <PanelCard className="space-y-3 p-4">
      <h3 className="text-[13.5px] font-semibold">Training · {site.name}</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label className="text-[12px]">Branch</Label>
          <select
            className={sel}
            value={branch}
            onChange={(e) => setBranch(e.target.value as AssuranceBranch)}
          >
            {ASSURANCE_BRANCHES.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="tr-topic" className="text-[12px]">
            Topic
          </Label>
          <Input
            id="tr-topic"
            list={`topics-${branch}`}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Pick or type"
            className="h-8 text-[12.5px]"
          />
          <datalist id={`topics-${branch}`}>
            {TRAINING_TOPICS[branch].map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-date" className="text-[12px]">
            Date
          </Label>
          <Input
            id="tr-date"
            type="date"
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px]">Mode</Label>
          <select
            className={sel}
            value={mode}
            onChange={(e) => setMode(e.target.value as TrainingMode)}
          >
            {TRAINING_MODES.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-trainer" className="text-[12px]">
            Trainer
          </Label>
          <Input
            id="tr-trainer"
            value={trainer}
            onChange={(e) => setTrainer(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-hours" className="text-[12px]">
            Duration (hours)
          </Label>
          <Input
            id="tr-hours"
            inputMode="decimal"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-people" className="text-[12px]">
            Participants
          </Label>
          <Input
            id="tr-people"
            inputMode="numeric"
            value={people}
            onChange={(e) => setPeople(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-women" className="text-[12px]">
            of which women
          </Label>
          <Input
            id="tr-women"
            inputMode="numeric"
            value={women}
            onChange={(e) => setWomen(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
      </div>
      <Textarea
        value={attendees}
        onChange={(e) => setAttendees(e.target.value)}
        rows={2}
        placeholder="Attendees (names / IDs) — optional"
        aria-label="Attendees"
        className="text-[12.5px]"
      />
      <FileField value={evidence} onChange={setEvidence} label="Attach attendance sheet / photos" />
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-[12px] text-muted-foreground">
          {h > 0 && p > 0 ? `${fmtNum(h * p, 1)} person-hours` : ""}
        </span>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || !valid}
          onClick={async () => {
            setBusy(true);
            try {
              await api.add(site.id, {
                branch,
                topic: topic.trim(),
                trainingDate: date,
                trainer: trainer.trim() || undefined,
                mode,
                durationHours: h,
                participants: p,
                women: w,
                attendees: attendees.trim() || undefined,
                evidence,
              });
              toast.success("Training recorded");
              onDone();
            } catch (e) {
              toast.error("Could not save", {
                description: e instanceof Error ? e.message : String(e),
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Record training
        </Button>
      </div>
    </PanelCard>
  );
}
