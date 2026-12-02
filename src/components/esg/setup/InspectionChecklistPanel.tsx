import { useCallback, useEffect, useMemo, useState } from "react";
import { Can } from "../primitives";
import { ArrowDown, ArrowUp, ClipboardCheck, Loader2, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PsArea } from "@/lib/esg-findings";
import {
  CHECK_CATEGORIES,
  createMasterItem,
  listMasterItems,
  updateMasterItem,
  type MasterItem,
} from "@/lib/esg-inspection-checklist";
import { PanelCard, useEsg } from "../primitives";
import { SectionHeader } from "./SectionHeader";

const PS: PsArea[] = ["PS1", "PS2", "PS3", "PS4", "PS5", "PS6", "PS7", "PS8"];

/**
 * Setup → Inspection checklist: the questions every site EHS inspection asks.
 * Each item can apply to all site types or only some; a site can switch an
 * item off (with a reason) or add its own in Monitoring → Inspections.
 */
export function InspectionChecklistPanel() {
  const { sites } = useEsg();
  const types = sites.state.siteTypes.filter((t) => t.active);
  const typeName = useMemo(
    () => new Map(sites.state.siteTypes.map((t) => [t.id, t.label])),
    [sites.state.siteTypes],
  );
  const [items, setItems] = useState<MasterItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MasterItem | "new" | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await listMasterItems()).items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const active = (items ?? []).filter((i) => i.active);
  const off = (items ?? []).filter((i) => !i.active);
  // swap sort numbers with the neighbour to move an item up / down
  const move = (i: number, dir: -1 | 1) => {
    const a = active[i];
    const b = active[i + dir];
    if (!a || !b) return;
    void run(async () => {
      await updateMasterItem(a.id, { sort: b.sort });
      await updateMasterItem(b.id, { sort: a.sort === b.sort ? a.sort + dir : a.sort });
    });
  };

  const row = (it: MasterItem, i: number | null) => (
    <li
      key={it.id}
      className={cn(
        "flex flex-wrap items-center gap-2 px-5 py-2 text-[12.5px]",
        !it.active && "opacity-60",
      )}
    >
      <span className="rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
        {it.category}
      </span>
      <span className="min-w-0 flex-1">
        {it.label}
        <span className="ml-2 text-[11px] text-muted-foreground">
          {it.siteTypeIds.length === 0
            ? "All site types"
            : it.siteTypeIds.map((id) => typeName.get(id) ?? "?").join(", ")}
          {it.psArea ? ` · ${it.psArea}` : ""}
        </span>
      </span>
      {i !== null && (
        <>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            disabled={busy || i === 0}
            aria-label={`Move ${it.label} up`}
            onClick={() => move(i, -1)}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            disabled={busy || i === active.length - 1}
            aria-label={`Move ${it.label} down`}
            onClick={() => move(i, 1)}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
        </>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="h-7 w-7 p-0"
        aria-label={`Edit ${it.label}`}
        onClick={() => setEditing(it)}
      >
        <Pencil className="h-3.5 w-3.5" />
      </Button>
      <Switch
        checked={it.active}
        disabled={busy}
        onCheckedChange={(v) => void run(() => updateMasterItem(it.id, { active: v }))}
        aria-label={`${it.active ? "Turn off" : "Turn on"} ${it.label}`}
      />
    </li>
  );

  return (
    <PanelCard className="p-0">
      <SectionHeader
        icon={ClipboardCheck}
        title="Inspection checklist"
        description="The questions every site EHS inspection asks (Monitoring → Inspections). An item can apply to all site types or only some. A site can switch an item off with a reason, or add its own items, from its Inspections page. Past inspections keep the questions they were asked."
        action={
          <Can perm="master.compliance.edit">
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setEditing("new")}>
              <Plus className="h-3.5 w-3.5" /> Add item
            </Button>
          </Can>
        }
      />
      {editing && (
        <ItemForm
          item={editing === "new" ? null : editing}
          types={types}
          onCancel={() => setEditing(null)}
          onSave={(body) =>
            void run(async () => {
              if (editing === "new") await createMasterItem(body);
              else await updateMasterItem(editing.id, body);
              setEditing(null);
              toast.success(editing === "new" ? "Item added" : "Item saved");
            })
          }
          busy={busy}
        />
      )}
      {items == null ? (
        error ? (
          <p className="px-5 py-6 text-[12.5px] text-destructive">{error}</p>
        ) : (
          <p className="flex items-center gap-2 px-5 py-6 text-[12.5px] text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        )
      ) : (
        <>
          <p className="border-b px-5 py-2 text-[11.5px] text-muted-foreground">
            {active.length} item(s) asked · {off.length} switched off
          </p>
          <ul className="divide-y">{active.map((it, i) => row(it, i))}</ul>
          {off.length > 0 && (
            <>
              <p className="border-y bg-muted/30 px-5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Switched off (not asked at any site)
              </p>
              <ul className="divide-y">{off.map((it) => row(it, null))}</ul>
            </>
          )}
        </>
      )}
    </PanelCard>
  );
}

function ItemForm({
  item,
  types,
  onSave,
  onCancel,
  busy,
}: {
  item: MasterItem | null;
  types: { id: string; label: string }[];
  onSave: (b: {
    label: string;
    category: string;
    psArea: PsArea | null;
    siteTypeIds: string[];
  }) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const [label, setLabel] = useState(item?.label ?? "");
  const [category, setCategory] = useState(item?.category ?? "OHS");
  const [ps, setPs] = useState<PsArea | "">(item?.psArea ?? "");
  const [typeIds, setTypeIds] = useState<string[]>(item?.siteTypeIds ?? []);
  const cats = CHECK_CATEGORIES.includes(category)
    ? CHECK_CATEGORIES
    : [...CHECK_CATEGORIES, category];
  const sel = "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]";
  return (
    <div className="space-y-3 border-b bg-muted/20 px-5 py-4 text-[12.5px]">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px_150px]">
        <label className="space-y-1">
          <span className="font-medium">Question</span>
          <Input
            autoFocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Charging cables and connectors free of damage"
            className="h-8 text-[12.5px]"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium">Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={sel}>
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="font-medium">IFC PS (a “No” goes to)</span>
          <select value={ps} onChange={(e) => setPs(e.target.value as PsArea | "")} className={sel}>
            <option value="">By category</option>
            {PS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <p className="mb-1 font-medium">Applies to</p>
        <div className="flex flex-wrap gap-3">
          <label className="flex cursor-pointer items-center gap-1.5">
            <Checkbox checked={typeIds.length === 0} onCheckedChange={() => setTypeIds([])} />
            All site types
          </label>
          {types.map((t) => (
            <label key={t.id} className="flex cursor-pointer items-center gap-1.5">
              <Checkbox
                checked={typeIds.includes(t.id)}
                onCheckedChange={() =>
                  setTypeIds((x) => (x.includes(t.id) ? x.filter((y) => y !== t.id) : [...x, t.id]))
                }
              />
              {t.label} only
            </label>
          ))}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-8 gap-1" onClick={onCancel}>
          <X className="h-3.5 w-3.5" /> Cancel
        </Button>
        <Button
          size="sm"
          className="h-8"
          disabled={busy || !label.trim()}
          onClick={() =>
            onSave({ label: label.trim(), category, psArea: ps || null, siteTypeIds: typeIds })
          }
        >
          {item ? "Save" : "Add item"}
        </Button>
      </div>
    </div>
  );
}
