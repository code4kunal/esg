import { useEffect, useState } from "react";
import { BellRing, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_ALERT_SETTINGS,
  ESCALATE_TO_LABEL,
  useAlertSettings,
  type AlertSettings,
  type EscalateTo,
} from "@/lib/esg-alerts";
import { PanelCard } from "../primitives";
import { SectionHeader } from "./SectionHeader";

/** Setup step 4 — when tasks are due and who an overdue task escalates to. */
export function AlertsPanel() {
  const { settings, loading, error, save } = useAlertSettings();
  const [draft, setDraft] = useState<AlertSettings>(settings);
  const [busy, setBusy] = useState(false);

  useEffect(() => setDraft(settings), [settings]);

  const set = <K extends keyof AlertSettings>(k: K, v: AlertSettings[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const days = draft.levels.map((l) => l.daysOverdue);
  const levelsOk =
    draft.levels.length > 0 &&
    days.every((d) => Number.isInteger(d) && d >= 1 && d <= 365) &&
    days.every((d, i) => i === 0 || d > days[i - 1]);
  const numsOk =
    [draft.missingGraceDays, draft.rejectedGraceDays, draft.reviewSlaDays].every(
      (n) => Number.isInteger(n) && n >= 0 && n <= 365,
    ) &&
    Number.isInteger(draft.monthlyDueDay) &&
    draft.monthlyDueDay >= 1 &&
    draft.monthlyDueDay <= 28 &&
    Number.isInteger(draft.monthlyReminderDays) &&
    draft.monthlyReminderDays >= 0 &&
    draft.monthlyReminderDays <= 27;
  const dirty = JSON.stringify(strip(draft)) !== JSON.stringify(strip(settings));

  const onSave = async () => {
    setBusy(true);
    try {
      await save(draft);
      toast.success("Alert settings saved", {
        description: "Due dates and escalations in Tasks update straight away.",
      });
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const num = (k: keyof AlertSettings, label: string, hint: string, max: number, min = 0) => (
    <div>
      <Label htmlFor={`al-${k}`} className="text-[12.5px]">
        {label}
      </Label>
      <div className="mt-1 flex items-center gap-2">
        <Input
          id={`al-${k}`}
          type="number"
          min={min}
          max={max}
          value={Number.isFinite(draft[k] as number) ? String(draft[k]) : ""}
          onChange={(e) => set(k, (e.target.value === "" ? NaN : Number(e.target.value)) as never)}
          className="num h-9 w-24 text-[12.5px]"
        />
        <span className="text-[12px] text-muted-foreground">{hint}</span>
      </div>
    </div>
  );

  return (
    <PanelCard>
      <SectionHeader
        icon={BellRing}
        title="Alerts & escalation"
        description="When each task is due, when to remind, and who an overdue task goes to next. Overdue tasks show the level reached in Tasks."
        action={
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDraft({ ...DEFAULT_ALERT_SETTINGS })}
              disabled={busy}
            >
              Reset to defaults
            </Button>
            <Button size="sm" onClick={onSave} disabled={busy || !dirty || !levelsOk || !numsOk}>
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          </div>
        }
      />

      {error && (
        <p className="border-b border-border/60 bg-warning/10 px-5 py-2 text-[12px] text-muted-foreground">
          Saved settings could not be loaded ({error}) — showing the defaults.
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 px-5 py-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="space-y-6 px-5 py-5">
          <section className="space-y-3">
            <h4 className="text-[13px] font-semibold">Compliance documents</h4>
            <p className="text-[12px] text-muted-foreground">
              Renewal reminders start at each compliance's own lead days (set in the Compliance
              list). An expired document is overdue from its expiry date.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              {num(
                "missingGraceDays",
                "Upload a needed document within",
                "days of it becoming needed",
                365,
              )}
              {num("rejectedGraceDays", "Replace a rejected upload within", "days", 365)}
              {num("reviewSlaDays", "Verify an upload within", "days", 365)}
            </div>
          </section>

          <section className="space-y-3">
            <h4 className="text-[13px] font-semibold">Monthly data</h4>
            <div className="grid gap-4 sm:grid-cols-3">
              {num("monthlyDueDay", "Due on day", "of the following month", 28, 1)}
              {num("monthlyReminderDays", "Remind", "days before it is due", 27)}
            </div>
          </section>

          <section className="space-y-2">
            <h4 className="text-[13px] font-semibold">Review</h4>
            <div className="flex items-start gap-3">
              <Switch
                id="al-block-self"
                checked={draft.blockSelfApproval}
                onCheckedChange={(v) => set("blockSelfApproval", v)}
              />
              <Label htmlFor="al-block-self" className="text-[12.5px] font-normal leading-snug">
                <span className="font-medium">Block self-approval</span>
                <span className="block text-[12px] text-muted-foreground">
                  Off: whoever uploaded or submitted can also verify or approve it — shown as
                  “self-approved”. Turn on once a second person reviews, so one person can’t approve
                  their own work.
                </span>
              </Label>
            </div>
            <div className="flex items-start gap-3">
              <Switch
                id="al-two-step"
                checked={!!draft.twoStepReview}
                onCheckedChange={(v) => set("twoStepReview", v)}
              />
              <Label htmlFor="al-two-step" className="text-[12.5px] font-normal leading-snug">
                <span className="font-medium">Two-step review of monthly data (BRD)</span>
                <span className="block text-[12px] text-muted-foreground">
                  Off: a submitted month is approved in one step. On: the ESG Reviewer marks it
                  reviewed, then the ESG Approver signs it off. Either can return it with a reason.
                </span>
              </Label>
            </div>
          </section>

          <section className="space-y-3">
            <h4 className="text-[13px] font-semibold">Escalation levels</h4>
            <p className="text-[12px] text-muted-foreground">
              Once a task is this many days overdue it moves to the next person. Days must go up
              level by level.
            </p>
            <ol className="space-y-2">
              {draft.levels.map((lv, i) => {
                const bad =
                  !Number.isInteger(lv.daysOverdue) ||
                  lv.daysOverdue < 1 ||
                  (i > 0 && lv.daysOverdue <= draft.levels[i - 1].daysOverdue);
                return (
                  <li key={i} className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <span className="w-16 font-medium">Level {i + 1}</span>
                    <Input
                      type="number"
                      min={1}
                      max={365}
                      aria-label={`Level ${i + 1} days overdue`}
                      aria-invalid={bad}
                      value={Number.isFinite(lv.daysOverdue) ? String(lv.daysOverdue) : ""}
                      onChange={(e) => {
                        const v = e.target.value === "" ? NaN : Number(e.target.value);
                        set(
                          "levels",
                          draft.levels.map((x, j) => (j === i ? { ...x, daysOverdue: v } : x)),
                        );
                      }}
                      className={`num h-9 w-20 text-[12.5px] ${bad ? "border-destructive" : ""}`}
                    />
                    <span className="text-muted-foreground">days overdue →</span>
                    <Select
                      value={lv.escalateTo}
                      onValueChange={(v) =>
                        set(
                          "levels",
                          draft.levels.map((x, j) =>
                            j === i ? { ...x, escalateTo: v as EscalateTo } : x,
                          ),
                        )
                      }
                    >
                      <SelectTrigger
                        className="h-9 w-[200px] text-[12.5px]"
                        aria-label={`Level ${i + 1} goes to`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(ESCALATE_TO_LABEL) as EscalateTo[]).map((k) => (
                          <SelectItem key={k} value={k}>
                            {ESCALATE_TO_LABEL[k]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={`Remove level ${i + 1}`}
                      disabled={draft.levels.length <= 1}
                      onClick={() =>
                        set(
                          "levels",
                          draft.levels.filter((_, j) => j !== i),
                        )
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </li>
                );
              })}
            </ol>
            <Button
              variant="outline"
              size="sm"
              disabled={draft.levels.length >= 6}
              onClick={() => {
                const last = draft.levels[draft.levels.length - 1]?.daysOverdue || 0;
                set("levels", [...draft.levels, { daysOverdue: last + 3, escalateTo: "admin" }]);
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add level
            </Button>
            {!levelsOk && (
              <p className="text-[12px] text-destructive">
                Each level needs 1–365 days, more than the level before it.
              </p>
            )}
          </section>

          {settings.updatedAt && (
            <p className="text-[11.5px] text-muted-foreground">
              Last saved {new Date(settings.updatedAt).toLocaleString("en-IN")}
              {settings.updatedByName ? ` by ${settings.updatedByName}` : ""}.
            </p>
          )}
        </div>
      )}
    </PanelCard>
  );
}

const strip = ({ updatedAt: _a, updatedByName: _b, ...rest }: AlertSettings) => rest;
