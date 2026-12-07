import { useState } from "react";
import { Can } from "../primitives";
import { ChevronDown, Library, Pencil, Plus, RotateCcw, Shapes } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  teamRolesOf,
  teamRoleLabel,
  type ComplianceItem,
  type ItemDraft,
  type ItemScope,
  type RequiredFrom,
  type SiteType,
  type TeamRole,
  libraryItems,
} from "@/lib/esg-sites";
import { PanelCard, useEsg } from "../primitives";

/* ------------------------------- site types ------------------------------- */

const LAST_ACTIVE_TYPE_HINT =
  "At least one site type must stay active, otherwise no new site can be onboarded.";

export function SiteTypesPanel() {
  const { sites } = useEsg();
  const [edit, setEdit] = useState<(Omit<SiteType, "id"> & { id?: string }) | null>(null);
  // Type waiting for "yes, disable" because existing sites already use it.
  const [confirmOff, setConfirmOff] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const activeCount = sites.state.siteTypes.filter((t) => t.active).length;
  const sitesUsing = (id: string) => sites.state.sites.filter((s) => s.siteTypeId === id).length;
  // The last active type can't be switched off: onboarding needs one to pick.
  const isLastActive = (t: SiteType) => t.active && activeCount <= 1;

  const setActive = (t: SiteType, active: boolean) => {
    setBusy(t.id);
    sites
      .saveSiteType({ ...t, active })
      .then(() => {
        toast.success(active ? `${t.label} enabled` : `${t.label} disabled`, {
          description: active
            ? "Offered again when onboarding a new site."
            : "No longer offered for new sites. Existing sites are unchanged.",
        });
        setConfirmOff(null);
      })
      .catch(() => {})
      .finally(() => setBusy(null));
  };

  return (
    <PanelCard>
      <div className="flex items-start justify-between gap-3 border-b border-border/60 px-5 py-3.5">
        <div>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <Shapes className="h-4 w-4 text-primary" aria-hidden /> Site types
          </h3>
          <p className="text-[12px] text-muted-foreground">
            Picked at onboarding. Decides which legal items a site gets.
          </p>
        </div>
        <Can perm="master.sitetype.edit">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setEdit({ label: "", description: "", active: true })}
          >
            <Plus className="mr-1 h-3.5 w-3.5" /> Add type
          </Button>
        </Can>
      </div>
      <ul className="divide-y divide-border/40">
        {sites.state.siteTypes.map((t) => {
          const n = libraryItems(sites.state.items).filter(
            (i) => i.active && i.scope === "site" && i.siteTypeIds.includes(t.id),
          ).length;
          const used = sitesUsing(t.id);
          const locked = isLastActive(t);
          return (
            <li key={t.id} className={cn("px-5 py-3", !t.active && "bg-muted/30")}>
              <div className="flex items-center gap-3">
                <div className={cn("min-w-0 flex-1", !t.active && "opacity-60")}>
                  <div className="flex items-center gap-2 text-[13px] font-medium">
                    {t.label}
                    {!t.active && (
                      <Badge variant="outline" className="px-1.5 py-0 text-[10.5px] font-medium">
                        Disabled
                      </Badge>
                    )}
                  </div>
                  <div className="truncate text-[12px] text-muted-foreground">{t.description}</div>
                </div>
                <span
                  className={cn(
                    "num shrink-0 text-[11.5px] text-muted-foreground",
                    !t.active && "opacity-60",
                  )}
                >
                  {n} items · {used} sites
                </span>
                <span title={locked ? LAST_ACTIVE_TYPE_HINT : undefined}>
                  <Switch
                    checked={t.active}
                    disabled={locked || busy === t.id}
                    aria-label={t.active ? `Disable ${t.label}` : `Enable ${t.label}`}
                    onCheckedChange={(on) => {
                      if (on) setActive(t, true);
                      else if (used > 0) setConfirmOff(t.id);
                      else setActive(t, false);
                    }}
                  />
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  onClick={() => setEdit(t)}
                  aria-label={`Edit ${t.label}`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              </div>
              {locked && (
                <p className="mt-1 text-[11.5px] text-muted-foreground">{LAST_ACTIVE_TYPE_HINT}</p>
              )}
              {confirmOff === t.id && t.active && (
                <div
                  role="alert"
                  className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[12px]"
                >
                  <p>
                    <span className="font-medium">
                      {used} existing {used === 1 ? "site uses" : "sites use"} {t.label}.
                    </span>{" "}
                    They keep their type and checklist. Only new sites won't be able to pick it.
                  </p>
                  <div className="mt-2 flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setConfirmOff(null)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy === t.id}
                      onClick={() => setActive(t, false)}
                    >
                      Disable {t.label}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{edit?.id ? "Edit site type" : "Add site type"}</DialogTitle>
          </DialogHeader>
          {edit && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="st-label" className="text-[12px]">
                  Name
                </Label>
                <Input
                  id="st-label"
                  value={edit.label}
                  onChange={(e) => setEdit({ ...edit, label: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="st-desc" className="text-[12px]">
                  Description
                </Label>
                <Textarea
                  id="st-desc"
                  rows={2}
                  value={edit.description}
                  onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                />
              </div>
              {(() => {
                const saved = edit.id
                  ? sites.state.siteTypes.find((t) => t.id === edit.id)
                  : undefined;
                const locked = !!saved && isLastActive(saved);
                const used = edit.id ? sitesUsing(edit.id) : 0;
                return (
                  <div className="space-y-1">
                    <label className="flex items-center gap-2 text-[12.5px]">
                      <Switch
                        checked={edit.active}
                        disabled={locked}
                        onCheckedChange={(c) => setEdit({ ...edit, active: c })}
                      />{" "}
                      Active (offered at onboarding)
                    </label>
                    {locked && (
                      <p className="text-[11.5px] text-muted-foreground">{LAST_ACTIVE_TYPE_HINT}</p>
                    )}
                    {saved?.active && !edit.active && used > 0 && (
                      <p className="text-[11.5px] text-amber-700 dark:text-amber-400">
                        {used} existing {used === 1 ? "site uses" : "sites use"} this type. They
                        keep their type and checklist. Only new sites won't be able to pick it.
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={!edit?.label.trim()}
              onClick={() => {
                if (!edit) return;
                sites
                  .saveSiteType({ ...edit, label: edit.label.trim() })
                  .then(() => {
                    toast.success("Site type saved");
                    setEdit(null);
                  })
                  .catch(() => {});
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelCard>
  );
}

/* ---------------------------- compliance library -------------------------- */

type NameEdit = {
  kind: "category" | "subcategory";
  id?: string;
  categoryId?: string;
  name: string;
  active: boolean;
};

const blankItem = (subcategoryId: string): ItemDraft & { id?: string; active?: boolean } => ({
  subcategoryId,
  name: "",
  authority: "",
  scope: "site",
  siteTypeIds: ["brownfield", "greenfield"],
  requiredFrom: "onboarding",
  hasExpiry: true,
  validityMonths: 12,
  leadDays: 90,
  ownerRole: "site_manager",
  docRequired: true,
  mandatory: true,
  active: true,
});

export function ComplianceLibraryPanel() {
  const { sites } = useEsg();
  const { state } = sites;
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [nameEdit, setNameEdit] = useState<NameEdit | null>(null);
  const [itemEdit, setItemEdit] = useState<(ItemDraft & { id?: string; active?: boolean }) | null>(
    null,
  );
  const [showInactive, setShowInactive] = useState(false);

  const typeLabel = (id: string) => state.siteTypes.find((t) => t.id === id)?.label ?? id;
  const usage = (itemId: string) =>
    state.siteCompliances.filter((sc) => sc.itemId === itemId).length;

  const saveItem = async () => {
    if (!itemEdit) return;
    let pushed: number;
    try {
      ({ pushed } = await sites.saveItem({
        ...itemEdit,
        name: itemEdit.name.trim(),
        authority: itemEdit.authority.trim(),
      }));
    } catch {
      return; // the hook already showed the error; keep the dialog open
    }
    toast.success("Legal item saved", {
      description: pushed
        ? `Added to ${pushed} existing ${pushed === 1 ? "checklist" : "checklists"} as missing.`
        : undefined,
    });
    setItemEdit(null);
  };

  const itemValid =
    !!itemEdit &&
    itemEdit.name.trim() !== "" &&
    itemEdit.authority.trim() !== "" &&
    (itemEdit.scope === "company" || itemEdit.siteTypeIds.length > 0) &&
    (!itemEdit.hasExpiry || ((itemEdit.validityMonths ?? 0) > 0 && itemEdit.leadDays >= 0));

  return (
    <PanelCard>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 px-5 py-3.5">
        <div>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <Library className="h-4 w-4 text-primary" aria-hidden /> Legal library
          </h3>
          <p className="max-w-[640px] text-[12px] text-muted-foreground">
            Category › sub-category › legal item. Each legal item says which site types it applies
            to. Adding one here adds it to every matching site as missing. Deactivating hides it
            from new sites; uploaded documents are kept.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <Switch checked={showInactive} onCheckedChange={setShowInactive} /> Show inactive
          </label>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setNameEdit({ kind: "category", name: "", active: true })}
          >
            <Plus className="mr-1 h-3.5 w-3.5" /> Category
          </Button>
        </div>
      </div>

      <div className="divide-y divide-border/50">
        {[...state.categories]
          .sort((a, b) => a.order - b.order)
          .filter((c) => showInactive || c.active)
          .map((c) => {
            const subs = state.subcategories
              .filter((s) => s.categoryId === c.id && (showInactive || s.active))
              .sort((a, b) => a.order - b.order);
            const count = libraryItems(state.items).filter(
              (i) => subs.some((s) => s.id === i.subcategoryId) && i.active,
            ).length;
            const isClosed = closed[c.id];
            return (
              <div key={c.id} className={cn(!c.active && "opacity-60")}>
                <div className="flex items-center gap-2 px-5 py-2.5">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    onClick={() => setClosed((x) => ({ ...x, [c.id]: !x[c.id] }))}
                    aria-expanded={!isClosed}
                  >
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                        isClosed && "-rotate-90",
                      )}
                      aria-hidden
                    />
                    <span className="truncate text-[14px] font-semibold">{c.name}</span>
                    <span className="num shrink-0 text-[11.5px] text-muted-foreground">
                      {count} items
                    </span>
                  </button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-[12px]"
                    onClick={() =>
                      setNameEdit({ kind: "subcategory", categoryId: c.id, name: "", active: true })
                    }
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Sub-category
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    aria-label={`Edit ${c.name}`}
                    onClick={() =>
                      setNameEdit({ kind: "category", id: c.id, name: c.name, active: c.active })
                    }
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {!isClosed &&
                  subs.map((s) => {
                    const items = libraryItems(state.items)
                      .filter((i) => i.subcategoryId === s.id && (showInactive || i.active))
                      .sort((a, b) => a.name.localeCompare(b.name));
                    return (
                      <div key={s.id} className={cn("pb-2", !s.active && "opacity-60")}>
                        <div className="flex items-center gap-2 bg-muted/30 px-5 py-1.5 pl-11">
                          <span className="flex-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                            {s.name}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 text-[11.5px]"
                            onClick={() => setItemEdit(blankItem(s.id))}
                          >
                            <Plus className="mr-1 h-3 w-3" /> Legal item
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            aria-label={`Edit ${s.name}`}
                            onClick={() =>
                              setNameEdit({
                                kind: "subcategory",
                                id: s.id,
                                categoryId: s.categoryId,
                                name: s.name,
                                active: s.active,
                              })
                            }
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                        </div>
                        {items.length === 0 ? (
                          <div className="px-5 py-2 pl-11 text-[12px] text-muted-foreground">
                            No legal items yet.
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[720px] text-[12.5px]">
                              <tbody>
                                {items.map((i) => (
                                  <ItemRow
                                    key={i.id}
                                    item={i}
                                    typeLabel={typeLabel}
                                    usage={usage(i.id)}
                                    onEdit={() => setItemEdit({ ...i })}
                                    onToggle={(a) => {
                                      void sites
                                        .setItemActive(i.id, a)
                                        .then(() =>
                                          toast(
                                            a ? "Legal item activated" : "Legal item deactivated",
                                            {
                                              description: a
                                                ? undefined
                                                : "Hidden from new sites. Existing checklist rows and documents are kept.",
                                            },
                                          ),
                                        )
                                        .catch(() => {});
                                    }}
                                  />
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            );
          })}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border/60 px-5 py-3 text-[11.5px] text-muted-foreground">
        <span>
          Draft starting library. Applicability must be confirmed against the legal team's register.
        </span>
        {sites.source === "local" && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-[11.5px]"
            onClick={() => {
              void sites.resetDemo();
              toast("Demo data reset");
            }}
          >
            <RotateCcw className="mr-1 h-3 w-3" /> Reset demo data
          </Button>
        )}
      </div>

      {/* category / sub-category name dialog */}
      <Dialog open={!!nameEdit} onOpenChange={(o) => !o && setNameEdit(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>
              {nameEdit?.id ? "Edit" : "Add"}{" "}
              {nameEdit?.kind === "category" ? "category" : "sub-category"}
            </DialogTitle>
          </DialogHeader>
          {nameEdit && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="ne-name" className="text-[12px]">
                  Name
                </Label>
                <Input
                  id="ne-name"
                  value={nameEdit.name}
                  onChange={(e) => setNameEdit({ ...nameEdit, name: e.target.value })}
                />
              </div>
              {nameEdit.id && (
                <label className="flex items-center gap-2 text-[12.5px]">
                  <Switch
                    checked={nameEdit.active}
                    onCheckedChange={(a) => setNameEdit({ ...nameEdit, active: a })}
                  />{" "}
                  Active
                </label>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              disabled={!nameEdit?.name.trim()}
              onClick={() => {
                if (!nameEdit) return;
                const saving =
                  nameEdit.kind === "category"
                    ? sites.saveCategory({
                        id: nameEdit.id,
                        name: nameEdit.name.trim(),
                        active: nameEdit.active,
                      })
                    : sites.saveSubcategory({
                        id: nameEdit.id,
                        categoryId: nameEdit.categoryId!,
                        name: nameEdit.name.trim(),
                        active: nameEdit.active,
                      });
                saving
                  .then(() => {
                    toast.success("Saved");
                    setNameEdit(null);
                  })
                  .catch(() => {});
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* compliance item dialog */}
      <Dialog open={!!itemEdit} onOpenChange={(o) => !o && setItemEdit(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{itemEdit?.id ? "Edit legal item" : "Add legal item"}</DialogTitle>
            <DialogDescription>
              {state.subcategories.find((s) => s.id === itemEdit?.subcategoryId)?.name}
            </DialogDescription>
          </DialogHeader>
          {itemEdit && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="ci-name" className="text-[12px]">
                  Name
                </Label>
                <Input
                  id="ci-name"
                  value={itemEdit.name}
                  onChange={(e) => setItemEdit({ ...itemEdit, name: e.target.value })}
                  placeholder="e.g. Consent to Operate (CTO)"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="ci-auth" className="text-[12px]">
                  Issuing authority
                </Label>
                <Input
                  id="ci-auth"
                  value={itemEdit.authority}
                  onChange={(e) => setItemEdit({ ...itemEdit, authority: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[12px]">Held by</Label>
                <Select
                  value={itemEdit.scope}
                  onValueChange={(x) => setItemEdit({ ...itemEdit, scope: x as ItemScope })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="site">Each site</SelectItem>
                    <SelectItem value="company">The company</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-[12px]">Default owner</Label>
                <Select
                  value={itemEdit.ownerRole}
                  onValueChange={(x) => setItemEdit({ ...itemEdit, ownerRole: x as TeamRole })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {teamRolesOf(sites.state).map((r) => (
                      <SelectItem key={r.key} value={r.key}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {itemEdit.scope === "site" && (
                <>
                  <fieldset className="space-y-1.5 sm:col-span-2">
                    <legend className="text-[12px] font-medium">Applies to site types</legend>
                    <div className="flex flex-wrap gap-4">
                      {state.siteTypes
                        .filter((t) => t.active)
                        .map((t) => (
                          <label key={t.id} className="flex items-center gap-2 text-[12.5px]">
                            <Checkbox
                              checked={itemEdit.siteTypeIds.includes(t.id)}
                              onCheckedChange={(c) =>
                                setItemEdit({
                                  ...itemEdit,
                                  siteTypeIds: c
                                    ? [...itemEdit.siteTypeIds, t.id]
                                    : itemEdit.siteTypeIds.filter((x) => x !== t.id),
                                })
                              }
                            />
                            {t.label}
                          </label>
                        ))}
                    </div>
                  </fieldset>
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-[12px]">Required from</Label>
                    <Select
                      value={itemEdit.requiredFrom}
                      onValueChange={(x) =>
                        setItemEdit({ ...itemEdit, requiredFrom: x as RequiredFrom })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="onboarding">
                          Onboarding (needed straight away)
                        </SelectItem>
                        <SelectItem value="cod">
                          COD (shows as upcoming during construction)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
              <label className="flex items-center gap-2 text-[12.5px] sm:col-span-2">
                <Switch
                  checked={itemEdit.hasExpiry}
                  onCheckedChange={(c) => setItemEdit({ ...itemEdit, hasExpiry: c })}
                />{" "}
                Expires and needs renewal
              </label>
              {itemEdit.hasExpiry && (
                <>
                  <div className="space-y-1">
                    <Label htmlFor="ci-val" className="text-[12px]">
                      Validity (months)
                    </Label>
                    <Input
                      id="ci-val"
                      type="number"
                      min={1}
                      value={itemEdit.validityMonths ?? ""}
                      onChange={(e) =>
                        setItemEdit({
                          ...itemEdit,
                          validityMonths: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="ci-lead" className="text-[12px]">
                      Alert before expiry (days)
                    </Label>
                    <Input
                      id="ci-lead"
                      type="number"
                      min={0}
                      value={itemEdit.leadDays}
                      onChange={(e) =>
                        setItemEdit({ ...itemEdit, leadDays: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                </>
              )}
              <label className="flex items-center gap-2 text-[12.5px]">
                <Switch
                  checked={itemEdit.docRequired}
                  onCheckedChange={(c) => setItemEdit({ ...itemEdit, docRequired: c })}
                />{" "}
                Document required
              </label>
              <label className="flex items-center gap-2 text-[12.5px]">
                <Switch
                  checked={itemEdit.mandatory}
                  onCheckedChange={(c) => setItemEdit({ ...itemEdit, mandatory: c })}
                />{" "}
                Mandatory
              </label>
            </div>
          )}
          <DialogFooter>
            <Button disabled={!itemValid} onClick={saveItem}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelCard>
  );
}

function ItemRow({
  item,
  typeLabel,
  usage,
  onEdit,
  onToggle,
}: {
  item: ComplianceItem;
  typeLabel: (id: string) => string;
  usage: number;
  onEdit: () => void;
  onToggle: (active: boolean) => void;
}) {
  return (
    <tr
      className={cn(
        "border-b border-border/30 last:border-0 hover:bg-muted/15",
        !item.active && "opacity-55",
      )}
    >
      <td className="py-2 pl-11 pr-3">
        <div className="font-medium">{item.name}</div>
        <div className="text-[11.5px] text-muted-foreground">{item.authority}</div>
      </td>
      <td className="px-3 py-2">
        {item.scope === "company" ? (
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">
            Company
          </span>
        ) : (
          <span className="flex flex-wrap gap-1">
            {item.siteTypeIds.map((t) => (
              <span
                key={t}
                className={cn(
                  "rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold",
                  t === "greenfield"
                    ? "bg-success/12 text-success"
                    : t === "brownfield"
                      ? "bg-warning/12 text-warning"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {typeLabel(t)}
              </span>
            ))}
          </span>
        )}
      </td>
      <td className="px-3 py-2 text-[12px] text-muted-foreground">
        {item.scope === "site" && item.requiredFrom === "cod" ? "From COD" : "From onboarding"}
      </td>
      <td className="num px-3 py-2 text-[12px]">
        {item.hasExpiry ? (
          `${item.validityMonths ?? "—"} mo · alert ${item.leadDays}d`
        ) : (
          <span className="text-muted-foreground">No expiry</span>
        )}
      </td>
      <td className="px-3 py-2 text-[12px] text-muted-foreground">
        {teamRoleLabel(item.ownerRole)}
      </td>
      <td className="num px-3 py-2 text-right text-[11.5px] text-muted-foreground">
        {usage} in use
      </td>
      <td className="px-3 py-2 pr-5">
        <span className="flex items-center justify-end gap-1.5">
          <Switch
            checked={item.active}
            onCheckedChange={onToggle}
            aria-label={`${item.name} active`}
          />
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            onClick={onEdit}
            aria-label={`Edit ${item.name}`}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        </span>
      </td>
    </tr>
  );
}
