import { useMemo, useState } from "react";
import { Can } from "../primitives";
import { Loader2, Pencil, Plus, Presentation, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { projectOf } from "@/lib/esg-filter";
import { createInvestor, updateInvestor, type Investor } from "@/lib/esg-investors";
import { PanelCard, useEsg } from "../primitives";
import { SectionHeader } from "./SectionHeader";

/**
 * Setup → Investors: each investor and the sites they invested in. Home's
 * investor view shows an investor only these sites, with approved data only.
 */
export function InvestorsPanel() {
  const { investors: list, sites, goto, setInvestorView } = useEsg();
  const [editing, setEditing] = useState<Investor | "new" | null>(null);
  const siteName = useMemo(
    () => new Map(sites.state.sites.map((s) => [s.id, s.name])),
    [sites.state.sites],
  );

  const toggleActive = async (inv: Investor) => {
    try {
      await updateInvestor(inv.id, { active: !inv.active });
      await list.reload();
    } catch (e) {
      toast.error("Could not change the investor", {
        description: e instanceof Error ? e.message : String(e),
      });
    }
  };

  return (
    <PanelCard className="p-0">
      <SectionHeader
        icon={Users}
        title="Investors"
        description="Each investor and the sites they invested in. On Home, “Investor view” shows an investor only their sites, with approved monthly data only and no internal to-dos."
        action={
          <Can perm="site.edit">
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setEditing("new")}>
              <Plus className="h-3.5 w-3.5" /> Add investor
            </Button>
          </Can>
        }
      />
      {editing && (
        <InvestorForm
          investor={editing === "new" ? null : editing}
          onDone={async (saved) => {
            setEditing(null);
            if (saved) await list.reload();
          }}
        />
      )}
      {list.investors == null ? (
        <p className="flex items-center gap-2 px-5 py-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : list.error && list.investors.length === 0 ? (
        <p className="px-5 py-6 text-[12.5px] text-destructive">{list.error}</p>
      ) : list.investors.length === 0 ? (
        <p className="px-5 py-6 text-[12.5px] text-muted-foreground">
          No investors yet. Add one and tick the sites they invested in.
        </p>
      ) : (
        <ul className="divide-y">
          {list.investors.map((inv) => (
            <li
              key={inv.id}
              className={cn(
                "flex flex-wrap items-start gap-3 px-5 py-3 text-[12.5px]",
                !inv.active && "opacity-60",
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {inv.name}
                  {!inv.active && (
                    <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-normal text-muted-foreground">
                      Off
                    </span>
                  )}
                </p>
                {inv.note && <p className="text-muted-foreground">{inv.note}</p>}
                <p className="mt-0.5 text-muted-foreground">
                  {inv.siteIds.length === 0
                    ? "No sites chosen yet"
                    : inv.siteIds.map((id) => siteName.get(id) ?? "Removed site").join(", ")}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1.5 text-[12px]"
                disabled={!inv.active || inv.siteIds.length === 0}
                onClick={() => {
                  setInvestorView(inv.id);
                  goto("overview");
                }}
              >
                <Presentation className="h-3.5 w-3.5" /> Open investor view
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0"
                aria-label={`Edit ${inv.name}`}
                onClick={() => setEditing(inv)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Switch
                checked={inv.active}
                onCheckedChange={() => void toggleActive(inv)}
                aria-label={`${inv.active ? "Turn off" : "Turn on"} ${inv.name}`}
              />
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

function InvestorForm({
  investor,
  onDone,
}: {
  investor: Investor | null;
  onDone: (saved: boolean) => void | Promise<void>;
}) {
  const { sites } = useEsg();
  const [name, setName] = useState(investor?.name ?? "");
  const [note, setNote] = useState(investor?.note ?? "");
  const [chosen, setChosen] = useState<string[]>(investor?.siteIds ?? []);
  const [saving, setSaving] = useState(false);

  // active sites grouped by project, plus any inactive site already chosen
  const groups = useMemo(() => {
    const m = new Map<string, { id: string; name: string; active: boolean }[]>();
    for (const s of sites.state.sites) {
      if (!s.active && !chosen.includes(s.id)) continue;
      const p = projectOf(s);
      m.set(p, [...(m.get(p) ?? []), { id: s.id, name: s.name, active: s.active }]);
    }
    return [...m.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([p, list]) => [p, list.sort((a, b) => a.name.localeCompare(b.name))] as const);
  }, [sites.state.sites, chosen]);

  const toggle = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const toggleProject = (ids: string[]) =>
    setChosen((c) =>
      ids.every((id) => c.includes(id))
        ? c.filter((x) => !ids.includes(x))
        : [...new Set([...c, ...ids])],
    );

  const save = async () => {
    setSaving(true);
    try {
      const body = { name: name.trim(), note: note.trim() || null, siteIds: chosen };
      if (investor) await updateInvestor(investor.id, body);
      else await createInvestor(body);
      toast.success(investor ? "Investor saved" : "Investor added");
      await onDone(true);
    } catch (e) {
      toast.error("Could not save the investor", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 border-b bg-muted/20 px-5 py-4 text-[12.5px]">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="font-medium">Investor name</span>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Green Mobility Fund"
            className="h-8 text-[12.5px]"
          />
        </label>
        <label className="space-y-1">
          <span className="font-medium">Note (optional)</span>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Series A, 2026"
            className="h-8 text-[12.5px]"
          />
        </label>
      </div>
      <div>
        <p className="mb-1.5 font-medium">
          Sites they invested in <span className="text-muted-foreground">({chosen.length})</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map(([project, list]) => {
            const ids = list.map((s) => s.id);
            const all = ids.every((id) => chosen.includes(id));
            return (
              <div key={project} className="rounded-lg border bg-card p-2">
                <label className="flex cursor-pointer items-center gap-2 px-1 py-1 font-medium">
                  <Checkbox checked={all} onCheckedChange={() => toggleProject(ids)} />
                  <span className="truncate">{project}</span>
                </label>
                {list.map((s) => (
                  <label
                    key={s.id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 pl-6 hover:bg-muted"
                  >
                    <Checkbox
                      checked={chosen.includes(s.id)}
                      onCheckedChange={() => toggle(s.id)}
                    />
                    <span className="truncate">
                      {s.name}
                      {!s.active && <span className="text-muted-foreground"> (inactive)</span>}
                    </span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-8" onClick={() => void onDone(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="h-8"
          disabled={saving || name.trim() === ""}
          onClick={() => void save()}
        >
          {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          {investor ? "Save" : "Add investor"}
        </Button>
      </div>
    </div>
  );
}
