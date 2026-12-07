import { useState } from "react";
import { Building, Check, Lock, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  companiesInEsg,
  companyTypeOf,
  companyTypesOf,
  libraryItems,
  type CompanyType,
} from "@/lib/esg-sites";
import { Can, PanelCard, useEsg } from "../primitives";
import { SectionHeader } from "./SectionHeader";

/** The two types every company falls back to; they cannot be switched off. */
const DEFAULT_KEYS = new Set(["operating", "group"]);

/**
 * Setup → Company types: the kinds of company a company-level document can be
 * limited to (Legal list → "Which companies need it"). Every company has a type:
 * the SiteOps organisation is Holding / Group, every other company Operating /
 * SPV, until it is changed on Sites → Company compliances.
 */
export function CompanyTypesPanel() {
  const { sites, access } = useEsg();
  const { state } = sites;
  const types = companyTypesOf(state);
  const canEdit = access.can("master.sitetype.edit");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");

  // write() in the workflow already shows the error toast
  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  };

  const companies = companiesInEsg(state);
  const usedBy = (t: CompanyType) =>
    companies.filter((c) => companyTypeOf(state, c.id) === t.id).length;
  const itemsFor = (t: CompanyType) =>
    libraryItems(state.items).filter(
      (i) => i.active && i.scope === "company" && i.companyTypeIds?.includes(t.id),
    ).length;

  const row = (t: CompanyType) => {
    const locked = DEFAULT_KEYS.has(t.key);
    return (
      <li
        key={t.id}
        className={cn(
          "flex flex-wrap items-center gap-3 px-5 py-2.5 text-[12.5px]",
          !t.active && "opacity-60",
        )}
      >
        <div className="min-w-[220px] flex-1">
          {editing === t.id ? (
            <div className="flex items-center gap-2">
              <Input
                autoFocus
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
                className="h-8 max-w-[280px] text-[12.5px]"
                aria-label={`New name for ${t.label}`}
              />
              <Button
                size="sm"
                className="h-8 w-8 p-0"
                disabled={busy || !editLabel.trim()}
                aria-label="Save name"
                onClick={() =>
                  void run(
                    () => sites.saveCompanyType({ id: t.id, label: editLabel.trim() }),
                    "Company type renamed",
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
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t.label}</span>
              {locked && (
                <span
                  className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-medium text-primary"
                  title="Every company without a type set falls back to this one"
                >
                  <Lock className="h-3 w-3" /> default
                </span>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(t.id);
                    setEditLabel(t.label);
                  }}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={`Rename ${t.label}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          )}
          {t.description && (
            <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
              {t.description}
            </span>
          )}
        </div>
        <span className="text-[11.5px] text-muted-foreground">
          {usedBy(t)} compan{usedBy(t) === 1 ? "y" : "ies"} · {itemsFor(t)} document(s) only for
          this type
        </span>
        <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
          {t.active ? "In use" : "Switched off"}
          <Switch
            checked={t.active}
            disabled={busy || !canEdit || locked}
            aria-label={`${t.active ? "Switch off" : "Switch on"} ${t.label}`}
            onCheckedChange={(v) =>
              void run(
                () => sites.saveCompanyType({ id: t.id, label: t.label, active: v }),
                v ? `${t.label} is back on` : `${t.label} switched off`,
              )
            }
          />
        </label>
      </li>
    );
  };

  return (
    <PanelCard className="p-0">
      <SectionHeader
        icon={Building}
        title="Company types"
        description="The kinds of company in the group. A company-level document can apply to all companies, or only to some types (Legal list → Which companies need it) — e.g. a consolidated return only for the Holding / Group. The organisation is Holding / Group and every other company Operating / SPV until you change it under Sites → Company legal items."
        action={
          <Can perm="master.sitetype.edit">
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" /> Add type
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
            placeholder="e.g. Joint venture, Leasing company"
            className="h-8 min-w-[240px] flex-1 text-[12.5px]"
            aria-label="New company type name"
          />
          <Button
            size="sm"
            variant="ghost"
            className="h-8"
            onClick={() => {
              setAdding(false);
              setLabel("");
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
                () => sites.saveCompanyType({ label: label.trim() }),
                `${label.trim()} added`,
              ).then((ok) => {
                if (!ok) return;
                setAdding(false);
                setLabel("");
              })
            }
          >
            Add type
          </Button>
        </div>
      )}
      <ul className="divide-y">{types.map(row)}</ul>
    </PanelCard>
  );
}
