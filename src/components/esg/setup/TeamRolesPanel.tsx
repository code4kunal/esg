import { useState } from "react";
import { ArrowDown, ArrowUp, Check, Lock, Pencil, Plus, UsersRound, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { allTeamRoles, type TeamRoleDef } from "@/lib/esg-sites";
import { Can, PanelCard, useEsg } from "../primitives";
import { SectionHeader } from "./SectionHeader";

/**
 * Setup → Team roles: the people a site's team is made of (Sites → Add site
 * → Team). Each compliance item is owned by one of these roles; items whose
 * role has nobody at a site go to the ESG owner, which is why the ESG owner is
 * always required and cannot be switched off.
 */
export function TeamRolesPanel() {
  const { sites, access } = useEsg();
  const roles = allTeamRoles(sites.state);
  const canEdit = access.can("master.compliance.edit");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [required, setRequired] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
      return true;
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const active = roles.filter((r) => r.active);
  const off = roles.filter((r) => !r.active);
  // swap sort numbers with the neighbour to move a role up / down
  const move = (i: number, dir: -1 | 1) => {
    const a = active[i];
    const b = active[i + dir];
    if (!a || !b) return;
    void run(async () => {
      await sites.saveTeamRole({ key: a.key, sort: b.sort });
      await sites.saveTeamRole({ key: b.key, sort: a.sort === b.sort ? a.sort + dir : a.sort });
    });
  };

  const row = (r: TeamRoleDef, i: number | null) => (
    <li
      key={r.key}
      className={cn(
        "flex flex-wrap items-center gap-3 px-5 py-2.5 text-[12.5px]",
        !r.active && "opacity-60",
      )}
    >
      <div className="min-w-[200px] flex-1">
        {editing === r.key ? (
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              value={editLabel}
              onChange={(e) => setEditLabel(e.target.value)}
              className="h-8 max-w-[280px] text-[12.5px]"
              aria-label={`New name for ${r.label}`}
            />
            <Button
              size="sm"
              className="h-8 w-8 p-0"
              disabled={busy || !editLabel.trim()}
              aria-label="Save name"
              onClick={() =>
                void run(
                  () => sites.saveTeamRole({ key: r.key, label: editLabel.trim() }),
                  "Role renamed",
                ).then((ok) => ok && setEditing(null))
              }
            >
              <Check className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 w-8 p-0"
              aria-label="Cancel"
              onClick={() => setEditing(null)}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        ) : (
          <span className="flex items-center gap-2">
            <span className="font-medium">{r.label}</span>
            {r.system && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-medium text-primary"
                title="Items whose role has nobody at a site go to the ESG owner"
              >
                <Lock className="h-3 w-3" /> always required
              </span>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setEditing(r.key);
                  setEditLabel(r.label);
                }}
                className="text-muted-foreground hover:text-foreground"
                aria-label={`Rename ${r.label}`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        )}
      </div>
      {i !== null && canEdit && (
        <span className="flex">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            disabled={busy || i === 0}
            aria-label={`Move ${r.label} up`}
            onClick={() => move(i, -1)}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            disabled={busy || i === active.length - 1}
            aria-label={`Move ${r.label} down`}
            onClick={() => move(i, 1)}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </Button>
        </span>
      )}
      <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        Required
        <Switch
          checked={r.required}
          disabled={busy || !canEdit || r.system || !r.active}
          aria-label={`${r.label} required`}
          onCheckedChange={(v) => void run(() => sites.saveTeamRole({ key: r.key, required: v }))}
        />
      </label>
      <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        {r.active ? "In use" : "Switched off"}
        <Switch
          checked={r.active}
          disabled={busy || !canEdit || r.system}
          aria-label={`${r.active ? "Switch off" : "Switch on"} ${r.label}`}
          onCheckedChange={(v) =>
            void run(
              () =>
                sites.saveTeamRole(
                  v ? { key: r.key, active: true } : { key: r.key, active: false, required: false },
                ),
              v ? `${r.label} is back on site teams` : `${r.label} switched off`,
            )
          }
        />
      </label>
    </li>
  );

  return (
    <PanelCard className="p-0">
      <SectionHeader
        icon={UsersRound}
        title="Team roles"
        description="The roles a site's team is made of (Sites → Add site → Team). Each compliance item is owned by one of these roles; when a site has nobody in that role, the item goes to the ESG owner. Add the roles your organisation uses, mark the ones every site must fill, and switch off roles you no longer need — sites keep the people already named."
        action={
          <Can perm="master.compliance.edit">
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" /> Add role
            </Button>
          </Can>
        }
      />
      {adding && (
        <div className="flex flex-wrap items-center gap-3 border-b bg-muted/20 px-5 py-3 text-[12.5px]">
          <Input
            autoFocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. OHS trainer, Finance officer, HR officer"
            className="h-8 min-w-[240px] flex-1 text-[12.5px]"
            aria-label="New role name"
          />
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox checked={required} onCheckedChange={(v) => setRequired(v === true)} />
            Every site must fill it
          </label>
          <Button
            size="sm"
            variant="ghost"
            className="h-8"
            onClick={() => {
              setAdding(false);
              setLabel("");
              setRequired(false);
            }}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="h-8"
            disabled={busy || !label.trim()}
            onClick={() =>
              void run(
                () => sites.saveTeamRole({ label: label.trim(), required }),
                `${label.trim()} added`,
              ).then((ok) => {
                if (!ok) return;
                setAdding(false);
                setLabel("");
                setRequired(false);
              })
            }
          >
            Add role
          </Button>
        </div>
      )}
      <p className="border-b px-5 py-2 text-[11.5px] text-muted-foreground">
        {active.length} role(s) in use · {active.filter((r) => r.required).length} required ·{" "}
        {off.length} switched off
      </p>
      <ul className="divide-y">{active.map((r, i) => row(r, i))}</ul>
      {off.length > 0 && (
        <>
          <p className="border-y bg-muted/30 px-5 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Switched off (not offered on new sites)
          </p>
          <ul className="divide-y">{off.map((r) => row(r, null))}</ul>
        </>
      )}
    </PanelCard>
  );
}
