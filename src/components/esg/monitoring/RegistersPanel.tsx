import { useState } from "react";
import { Check, ClipboardList, Loader2, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import type { Site } from "@/lib/esg-sites";
import { useFindings } from "@/lib/esg-findings";
import {
  REGISTERS,
  registerMeta,
  useEvents,
  type RegisterKey,
  type SiteEvent,
} from "@/lib/esg-site-monitoring";
import { inPeriod } from "@/lib/esg-filter";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { LoadError } from "./LoadError";

const today = () => new Date().toISOString().slice(0, 10);
const soon = () => new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
type Api = ReturnType<typeof useEvents>;

export function RegistersPanel({
  site,
  sites,
  initialRegister,
}: {
  site: Site | null;
  sites: Site[];
  initialRegister?: string;
}) {
  const api = useEvents(site ? site.id : null);
  const findings = useFindings(site ? site.id : null);
  const [reg, setReg] = useState<RegisterKey | "open">(
    REGISTERS.some((r) => r.key === initialRegister)
      ? (initialRegister as RegisterKey)
      : site
        ? "hazardous_waste"
        : "open",
  );
  const [adding, setAdding] = useState(false);
  const siteName = new Map(sites.map((s) => [s.id, s.name]));
  const { timeframe } = useEsg();

  if (api.error) return <LoadError what="the registers" error={api.error} retry={api.reload} />;

  // All sites = every site inside the ESG filter.
  const events = site ? api.events : api.events.filter((e) => siteName.has(e.siteId));
  // Open grievances / incidents stay listed whatever their date (they still
  // need action); the registers show entries dated inside the filter period.
  const openTracked = events.filter((e) => e.status === "open");
  const inWindow = events.filter((e) => inPeriod(timeframe, e.eventDate));
  const shown = reg === "open" ? openTracked : inWindow.filter((e) => e.register === reg);
  const count = (k: RegisterKey) => inWindow.filter((e) => e.register === k).length;
  const meta = reg === "open" ? null : registerMeta(reg);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <Chip on={reg === "open"} onClick={() => setReg("open")} warn={openTracked.length > 0}>
          Open grievances & incidents <span className="num">{openTracked.length}</span>
        </Chip>
      </div>
      <div className="grid gap-2 md:grid-cols-3">
        {(
          [
            ["environment", "Environment", "var(--color-success)"],
            ["labour", "Labour", "var(--color-warning)"],
            ["ohs", "OH&S", "var(--color-destructive)"],
          ] as const
        ).map(([g, label, color]) => (
          <div key={g} className="rounded-lg border border-border/60 p-2">
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <span className="h-2 w-2 rounded-full" style={{ background: color }} />
              {label}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {REGISTERS.filter((r) => r.group === g).map((r) => (
                <Chip key={r.key} on={reg === r.key} onClick={() => setReg(r.key)}>
                  {r.label} <span className="num">{count(r.key)}</span>
                </Chip>
              ))}
            </div>
          </div>
        ))}
      </div>

      {meta && site && (
        <div className="flex justify-end">
          {!adding && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add entry
            </Button>
          )}
        </div>
      )}
      {meta && !site && (
        <p className="text-[12px] text-muted-foreground">
          Pick a site / depot above to add entries. Showing every site · {timeframe.label}.
        </p>
      )}
      {meta && site && (
        <p className="text-[12px] text-muted-foreground">Entries dated in {timeframe.label}.</p>
      )}
      {adding && meta && site && (
        <AddForm
          key={meta.key}
          site={site}
          register={meta.key}
          api={api}
          onDone={() => setAdding(false)}
        />
      )}

      {api.loading && events.length === 0 ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : shown.length === 0 ? (
        <PanelCard>
          <EmptyState
            icon={ClipboardList}
            title={
              reg === "open"
                ? "No open grievances or incidents"
                : `No entries in ${timeframe.label}`
            }
          />
        </PanelCard>
      ) : (
        <ul className="space-y-1.5">
          {shown.map((e) => (
            <EventRow
              key={e.id}
              e={e}
              api={api}
              siteName={site ? undefined : siteName.get(e.siteId)}
              addFinding={async () => {
                const m = registerMeta(e.register);
                const f = await findings.add(e.siteId, {
                  source: "monitoring",
                  psArea: m.ps,
                  title: `${m.label.split(" (")[0]}: ${e.category}`.slice(0, 300),
                  description: e.description ?? undefined,
                  result: "gap",
                  kind: e.register === "incident" ? "risk" : "gap",
                  likelihood: 3,
                  severity: e.register === "incident" ? 4 : 3,
                  mitigation: e.actionTaken ?? undefined,
                });
                await api.edit(e.id, { findingId: f.id });
                toast.success("Added to the risk register", {
                  description: "Adjust its score in Lifecycle → Risk register.",
                });
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Chip({
  on,
  warn,
  onClick,
  children,
}: {
  on: boolean;
  warn?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors",
        on
          ? "border-primary bg-primary/10 text-primary"
          : "border-border/70 text-muted-foreground hover:bg-muted/40",
        warn && !on && "text-destructive",
      )}
    >
      {children}
    </button>
  );
}

function AddForm({
  site,
  register,
  api,
  onDone,
}: {
  site: Site;
  register: RegisterKey;
  api: Api;
  onDone: () => void;
}) {
  const m = registerMeta(register);
  const [date, setDate] = useState(today());
  const [category, setCategory] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState(m.quantity?.units[0] ?? "");
  const [person, setPerson] = useState("");
  const [desc, setDesc] = useState("");
  const [action, setAction] = useState("");
  const [details, setDetails] = useState<Record<string, string>>({});
  const [nextDue, setNextDue] = useState("");
  const [busy, setBusy] = useState(false);
  const q = qty.trim() === "" ? undefined : Number(qty);
  const bad = q != null && (Number.isNaN(q) || q < 0);

  const save = async () => {
    setBusy(true);
    try {
      await api.add(site.id, {
        register,
        eventDate: date,
        category: category.trim(),
        quantity: q,
        unit: q != null ? unit : undefined,
        person: person.trim() || undefined,
        description: desc.trim() || undefined,
        actionTaken: action.trim() || undefined,
        details,
        nextDue: nextDue || undefined,
      });
      toast.success("Entry added");
      onDone();
    } catch (e) {
      toast.error("Could not add", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <PanelCard className="space-y-3 p-4">
      <h3 className="text-[13.5px] font-semibold">
        {m.label} · {site.name}
      </h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="ev-date" className="text-[12px]">
            Date
          </Label>
          <Input
            id="ev-date"
            type="date"
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="ev-cat" className="text-[12px]">
            {m.categoryLabel}
          </Label>
          <Input
            id="ev-cat"
            list={`cats-${register}`}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Pick or type"
            className="h-8 text-[12.5px]"
          />
          <datalist id={`cats-${register}`}>
            {m.categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        {m.quantity && (
          <div className="space-y-1">
            <Label htmlFor="ev-qty" className="text-[12px]">
              {m.quantity.label}
            </Label>
            <div className="flex gap-1.5">
              <Input
                id="ev-qty"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="h-8 text-[12.5px]"
              />
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                aria-label="Unit"
                className="h-8 rounded-md border border-input bg-background px-1.5 text-[12.5px]"
              >
                {m.quantity.units.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        {m.personLabel && (
          <div className={cn("space-y-1", m.quantity ? "sm:col-span-2" : "sm:col-span-3")}>
            <Label htmlFor="ev-person" className="text-[12px]">
              {m.personLabel}
            </Label>
            <Input
              id="ev-person"
              value={person}
              onChange={(e) => setPerson(e.target.value)}
              className="h-8 text-[12.5px]"
            />
          </div>
        )}
      </div>
      {(m.fields?.length || m.nextDueLabel) && (
        <div className="grid gap-3 sm:grid-cols-3">
          {m.fields?.map((f) => (
            <div key={f.key} className={cn("space-y-1", f.long && "sm:col-span-3")}>
              <Label htmlFor={`ev-${f.key}`} className="text-[12px]">
                {f.label}
              </Label>
              {f.options ? (
                <select
                  id={`ev-${f.key}`}
                  value={details[f.key] ?? ""}
                  onChange={(e) => setDetails((d) => ({ ...d, [f.key]: e.target.value }))}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]"
                >
                  <option value="">—</option>
                  {f.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : f.long ? (
                <Textarea
                  id={`ev-${f.key}`}
                  value={details[f.key] ?? ""}
                  onChange={(e) => setDetails((d) => ({ ...d, [f.key]: e.target.value }))}
                  rows={2}
                  className="text-[12.5px]"
                />
              ) : (
                <Input
                  id={`ev-${f.key}`}
                  value={details[f.key] ?? ""}
                  onChange={(e) => setDetails((d) => ({ ...d, [f.key]: e.target.value }))}
                  className="h-8 text-[12.5px]"
                />
              )}
            </div>
          ))}
          {m.nextDueLabel && (
            <div className="space-y-1">
              <Label htmlFor="ev-next" className="text-[12px]">
                {m.nextDueLabel}
              </Label>
              <Input
                id="ev-next"
                type="date"
                value={nextDue}
                onChange={(e) => setNextDue(e.target.value)}
                className="h-8 text-[12.5px]"
              />
            </div>
          )}
        </div>
      )}
      <Textarea
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
        rows={2}
        placeholder={m.descriptionLabel}
        aria-label={m.descriptionLabel}
        className="text-[12.5px]"
      />
      {m.actionLabel && (
        <Textarea
          value={action}
          onChange={(e) => setAction(e.target.value)}
          rows={2}
          placeholder={`${m.actionLabel}${m.tracked ? " (needed to close)" : ""}`}
          aria-label={m.actionLabel}
          className="text-[12.5px]"
        />
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy || !category.trim() || !date || bad} onClick={save}>
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Add
        </Button>
      </div>
    </PanelCard>
  );
}

function EventRow({
  e,
  api,
  siteName,
  addFinding,
}: {
  e: SiteEvent;
  api: Api;
  siteName?: string;
  addFinding: () => Promise<void>;
}) {
  const m = registerMeta(e.register);
  const [closing, setClosing] = useState(false);
  const [action, setAction] = useState(e.actionTaken ?? "");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error("Could not save", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-lg border border-border/60 bg-card px-3 py-2 text-[12.5px]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            {e.category}
            {e.quantity != null && (
              <span className="num ml-1.5 text-muted-foreground">
                · {e.quantity} {e.unit}
              </span>
            )}
          </p>
          <p className="text-[11.5px] text-muted-foreground">
            {fmtDate(e.eventDate)}
            {siteName ? ` · ${siteName}` : ""} · {m.label.split(" (")[0]}
            {e.person ? ` · ${e.person}` : ""}
          </p>
          {m.fields && Object.keys(e.details ?? {}).length > 0 && (
            <p className="mt-0.5 text-[11.5px] text-muted-foreground">
              {m.fields
                .filter((f) => e.details?.[f.key])
                .map((f) => `${f.label}: ${e.details[f.key]}`)
                .join(" · ")}
            </p>
          )}
          {e.nextDue && (
            <p
              className={cn(
                "mt-0.5 text-[11.5px] font-medium",
                e.nextDue < today()
                  ? "text-destructive"
                  : e.nextDue <= soon()
                    ? "text-warning"
                    : "text-muted-foreground",
              )}
            >
              {m.nextDueLabel ?? "Next due"}: {fmtDate(e.nextDue)}
              {e.nextDue < today()
                ? " — overdue"
                : e.nextDue <= soon()
                  ? " — due within 30 days"
                  : ""}
            </p>
          )}
          {e.description && <p className="mt-0.5 text-muted-foreground">{e.description}</p>}
          {e.actionTaken && (
            <p className="mt-0.5">
              <span className="text-muted-foreground">{m.actionLabel ?? "Action"}:</span>{" "}
              {e.actionTaken}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {e.status === "open" && <span className="font-medium text-warning">Open</span>}
          {e.status === "closed" && (
            <span className="text-success">Closed {e.closedOn ? fmtDate(e.closedOn) : ""}</span>
          )}
          {e.findingId ? (
            <span className="inline-flex items-center gap-1 text-[11.5px] text-primary">
              <ShieldAlert className="h-3 w-3" /> In risk register
            </span>
          ) : (
            (e.register === "incident" || e.register === "grievance") && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-[12px]"
                disabled={busy}
                onClick={() => run(addFinding)}
                title="Raise a monitoring finding so the risk review accounts for it"
              >
                <ShieldAlert className="mr-1 h-3 w-3" /> To risk register
              </Button>
            )
          )}
          {e.status === "open" && !closing && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[12px]"
              onClick={() => setClosing(true)}
            >
              <Check className="mr-1 h-3 w-3" /> Close
            </Button>
          )}
          {e.status === "closed" && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[12px]"
              disabled={busy}
              onClick={() => run(() => api.edit(e.id, { status: "open" }))}
            >
              Reopen
            </Button>
          )}
          {e.status !== "closed" && (
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              aria-label="Delete entry"
              disabled={busy}
              onClick={() => run(() => api.remove(e.id))}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
      {closing && (
        <div className="mt-2 space-y-2">
          <Textarea
            value={action}
            onChange={(ev) => setAction(ev.target.value)}
            rows={2}
            placeholder={m.actionLabel ?? "Resolution"}
            aria-label="Resolution"
            className="text-[12.5px]"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setClosing(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || !action.trim()}
              onClick={() =>
                run(async () => {
                  await api.edit(e.id, { status: "closed", actionTaken: action.trim() });
                  setClosing(false);
                })
              }
            >
              Close entry
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
