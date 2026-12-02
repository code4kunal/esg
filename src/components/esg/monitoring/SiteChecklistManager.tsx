import { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { Site } from "@/lib/esg-sites";
import {
  CHECK_CATEGORIES,
  addSiteItem,
  switchItemOff,
  switchItemOn,
  updateSiteItem,
  type SiteChecklist,
} from "@/lib/esg-inspection-checklist";
import { PanelCard } from "../primitives";

/**
 * One site's inspection checklist: the master items for its site type (switch
 * one off with a reason) plus items only this site asks. The master itself is
 * in Setup → Inspection checklist.
 */
export function SiteChecklistManager({
  site,
  checklist,
  onChange,
  onClose,
}: {
  site: Site;
  checklist: SiteChecklist | null;
  onChange: (c: SiteChecklist) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [offFor, setOffFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState("OHS");

  const run = async (fn: () => Promise<SiteChecklist>, ok?: string) => {
    setBusy(true);
    try {
      onChange(await fn());
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PanelCard className="space-y-3 p-4 text-[12.5px]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-semibold">Inspection checklist · {site.name}</h3>
          <p className="text-muted-foreground">
            Switch off a standard question that does not apply here (with a reason), or add
            questions only this site needs. The standard list is in Setup → Inspection checklist.
          </p>
        </div>
        <Button size="sm" variant="ghost" className="h-7 gap-1" onClick={onClose}>
          <X className="h-3.5 w-3.5" /> Close
        </Button>
      </div>
      {!checklist ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : (
        <>
          <section>
            <p className="mb-1 font-medium">
              Standard questions{" "}
              <span className="font-normal text-muted-foreground">
                ({checklist.master.filter((m) => !m.off).length} of {checklist.master.length} asked)
              </span>
            </p>
            <ul className="divide-y rounded-lg border">
              {checklist.master.map((m) => (
                <li key={m.id} className={cn("px-3 py-1.5", m.off && "bg-muted/30")}>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                      {m.category}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1",
                        m.off && "text-muted-foreground line-through",
                      )}
                    >
                      {m.label}
                    </span>
                    <Switch
                      checked={!m.off}
                      disabled={busy}
                      aria-label={`${m.off ? "Ask" : "Do not ask"} ${m.label} at this site`}
                      onCheckedChange={(v) => {
                        if (v) void run(() => switchItemOn(site.id, m.id), "Question asked again");
                        else {
                          setOffFor(m.id);
                          setReason("");
                        }
                      }}
                    />
                  </div>
                  {m.off && m.offReason && (
                    <p className="mt-0.5 pl-1 text-[11.5px] text-muted-foreground">
                      Not asked here: {m.offReason}
                      {m.offBy ? ` (${m.offBy})` : ""}
                    </p>
                  )}
                  {offFor === m.id && (
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <Input
                        autoFocus
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Why it does not apply here (e.g. no HV charging at this depot)"
                        className="h-8 min-w-[260px] flex-1 text-[12.5px]"
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8"
                        onClick={() => setOffFor(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        className="h-8"
                        disabled={busy || reason.trim().length < 3}
                        onClick={() =>
                          void run(
                            () => switchItemOff(site.id, m.id, reason.trim()),
                            "Question switched off for this site",
                          ).then(() => setOffFor(null))
                        }
                      >
                        Switch off
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section>
            <p className="mb-1 font-medium">Only at this site</p>
            {checklist.extras.length > 0 && (
              <ul className="mb-2 divide-y rounded-lg border">
                {checklist.extras.map((e) => (
                  <li
                    key={e.id}
                    className={cn("flex items-center gap-2 px-3 py-1.5", !e.active && "opacity-60")}
                  >
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                      {e.category}
                    </span>
                    <span className={cn("min-w-0 flex-1", !e.active && "line-through")}>
                      {e.label}
                    </span>
                    <Switch
                      checked={e.active}
                      disabled={busy}
                      aria-label={`${e.active ? "Stop asking" : "Ask"} ${e.label}`}
                      onCheckedChange={(v) =>
                        void run(() => updateSiteItem(site.id, e.id, { active: v }))
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label="Category"
                className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
              >
                {CHECK_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="New question for this site (e.g. ETP outlet clear and sampled)"
                className="h-8 min-w-[260px] flex-1 text-[12.5px]"
              />
              <Button
                size="sm"
                className="h-8 gap-1"
                disabled={busy || !label.trim()}
                onClick={() =>
                  void run(
                    () => addSiteItem(site.id, { label: label.trim(), category }),
                    "Question added for this site",
                  ).then(() => setLabel(""))
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </Button>
            </div>
          </section>
        </>
      )}
    </PanelCard>
  );
}
