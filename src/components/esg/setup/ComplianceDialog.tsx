import { toast } from "sonner";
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
import {
  BRANCHES,
  COMPLIANCE_TYPES,
  allTeamRoles,
  companiesInEsg,
  companyItemApplies,
  companyTypeOf,
  companyTypesOf,
  type Branch,
  type ComplianceItem,
  type ComplianceType,
  type ItemScope,
  type RequiredFrom,
  type SaveItemInput,
  type SitesState,
  type TeamRole,
} from "@/lib/esg-sites";
import { useEsg } from "../primitives";

export type ItemEdit = SaveItemInput;

/**
 * How many existing sites / companies match the item's rules but don't have
 * it yet — they get it on save if "add to existing" stays on.
 */
function newHolders(state: SitesState, v: ItemEdit): { n: number; what: string } {
  const it = { ...v, id: v.id ?? "", active: v.active ?? true } as ComplianceItem;
  const has = (pred: (sc: SitesState["siteCompliances"][number]) => boolean) =>
    !!v.id && state.siteCompliances.some((sc) => sc.itemId === v.id && pred(sc));
  if (v.scope === "site") {
    const n = state.sites.filter(
      (s) =>
        s.active &&
        [s.siteTypeId, ...(s.alsoSiteTypeIds ?? [])].some((t) => v.siteTypeIds.includes(t)) &&
        !has((sc) => sc.siteId === s.id),
    ).length;
    return { n, what: n === 1 ? "site" : "sites" };
  }
  const n = companiesInEsg(state).filter(
    (c) =>
      companyItemApplies(it, companyTypeOf(state, c.id)) &&
      !has((sc) => !sc.siteId && sc.entityId === c.id),
  ).length;
  return { n, what: n === 1 ? "company" : "companies" };
}

/** A new compliance: applies to every active site type until the admin narrows it. */
export function blankCompliance(state: SitesState, subcategoryId = ""): ItemEdit {
  return {
    subcategoryId,
    name: "",
    authority: "",
    scope: "site",
    siteTypeIds: state.siteTypes.filter((t) => t.active).map((t) => t.id),
    requiredFrom: "onboarding",
    hasExpiry: true,
    validityMonths: 12,
    leadDays: 90,
    ownerRole: "site_manager",
    docRequired: true,
    mandatory: true,
    active: true,
    branch: null,
    complianceType: "permit",
    companyTypeIds: [],
    reference: false,
    pushToExisting: true,
  };
}

function Section({
  n,
  title,
  hint,
  children,
}: {
  n: number;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-3 rounded-xl border border-border/60 p-4">
      <legend className="px-1">
        <span className="text-[13px] font-semibold">
          {n}. {title}
        </span>
      </legend>
      <p className="-mt-1 text-[11.5px] text-muted-foreground">{hint}</p>
      {children}
    </fieldset>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <label className="flex items-start gap-3 text-[12.5px]">
      <Switch checked={checked} onCheckedChange={onChange} className="mt-0.5" />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-[11.5px] text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

/** Add / edit one compliance, in four plain-language steps. */
export function ComplianceDialog({
  value,
  onChange,
  onClose,
}: {
  value: ItemEdit | null;
  onChange: (v: ItemEdit) => void;
  onClose: () => void;
}) {
  const { sites } = useEsg();
  const { state } = sites;
  const v = value;

  const categoryId = state.subcategories.find((s) => s.id === v?.subcategoryId)?.categoryId ?? "";
  const subsOf = (catId: string) =>
    state.subcategories
      .filter((s) => s.categoryId === catId && s.active)
      .sort((a, b) => a.order - b.order);

  const valid =
    !!v &&
    v.subcategoryId !== "" &&
    v.name.trim() !== "" &&
    v.authority.trim() !== "" &&
    (v.scope === "company" || v.siteTypeIds.length > 0) &&
    (v.reference || !v.hasExpiry || ((v.validityMonths ?? 0) > 0 && v.leadDays >= 0));
  const reach = v ? newHolders(state, v) : { n: 0, what: "" };
  const companyTypes = companyTypesOf(state).filter(
    (t) => t.active || v?.companyTypeIds?.includes(t.id),
  );

  const save = async () => {
    if (!v || !valid) return;
    try {
      const { pushed } = await sites.saveItem({
        ...v,
        name: v.name.trim(),
        authority: v.authority.trim(),
        hasExpiry: v.reference ? false : v.hasExpiry,
        pushToExisting: v.pushToExisting ?? true,
      });
      toast.success(v.id ? "Legal item updated" : "Legal item added", {
        description: pushed
          ? `Added to ${pushed} existing ${pushed === 1 ? "checklist" : "checklists"} as missing.`
          : reach.n > 0 && v.pushToExisting === false
            ? `Existing ${reach.what} were left as they are; new ones get it.`
            : undefined,
      });
      onClose();
    } catch {
      /* the hook already showed the error; keep the form open */
    }
  };

  return (
    <Dialog open={!!v} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{v?.id ? "Edit legal item" : "Add legal item"}</DialogTitle>
          <DialogDescription>
            A permit, licence or filing the company or its sites must hold. Every matching site gets
            it on its checklist.
          </DialogDescription>
        </DialogHeader>

        {v && (
          <div className="space-y-4">
            <Section n={1} title="What it is" hint="Where it sits in the list, and who issues it.">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-[12px]">Category</Label>
                  <Select
                    value={categoryId || undefined}
                    onValueChange={(c) => onChange({ ...v, subcategoryId: subsOf(c)[0]?.id ?? "" })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Choose category" />
                    </SelectTrigger>
                    <SelectContent>
                      {[...state.categories]
                        .filter((c) => c.active)
                        .sort((a, b) => a.order - b.order)
                        .map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[12px]">Sub-category</Label>
                  <Select
                    value={v.subcategoryId || undefined}
                    onValueChange={(x) => onChange({ ...v, subcategoryId: x })}
                    disabled={!categoryId}
                  >
                    <SelectTrigger>
                      <SelectValue
                        placeholder={categoryId ? "Choose sub-category" : "Choose category first"}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {subsOf(categoryId).map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ci-type" className="text-[12px]">
                    Type
                  </Label>
                  <select
                    id="ci-type"
                    value={v.complianceType ?? "permit"}
                    onChange={(e) =>
                      onChange({ ...v, complianceType: e.target.value as ComplianceType })
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"
                  >
                    {COMPLIANCE_TYPES.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ci-branch" className="text-[12px]">
                    Branch
                  </Label>
                  <select
                    id="ci-branch"
                    value={v.branch ?? ""}
                    onChange={(e) =>
                      onChange({ ...v, branch: (e.target.value || null) as Branch | null })
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"
                  >
                    <option value="">
                      Same as category (
                      {BRANCHES.find(
                        (b) =>
                          b.key ===
                          (state.categories.find((c) => c.id === categoryId)?.branch ?? "general"),
                      )?.label ?? "General"}
                      )
                    </option>
                    {BRANCHES.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="ci-name" className="text-[12px]">
                    Name
                  </Label>
                  <Input
                    id="ci-name"
                    value={v.name}
                    onChange={(e) => onChange({ ...v, name: e.target.value })}
                    placeholder="e.g. Consent to Operate (CTO)"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="ci-auth" className="text-[12px]">
                    Issued by
                  </Label>
                  <Input
                    id="ci-auth"
                    value={v.authority}
                    onChange={(e) => onChange({ ...v, authority: e.target.value })}
                    placeholder="e.g. State Pollution Control Board"
                  />
                </div>
              </div>
            </Section>

            <Section
              n={2}
              title="Who holds it"
              hint="Held once by the company (e.g. ROC filing), or by each site (e.g. Fire NOC)."
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-[12px]">Held by</Label>
                  <Select
                    value={v.scope}
                    onValueChange={(x) => onChange({ ...v, scope: x as ItemScope })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="site">Each site</SelectItem>
                      <SelectItem value="company">The company (once per company)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[12px]">Responsible person (default)</Label>
                  <Select
                    value={v.ownerRole}
                    onValueChange={(x) => onChange({ ...v, ownerRole: x as TeamRole })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {allTeamRoles(sites.state)
                        .filter((r) => r.active || r.key === v.ownerRole)
                        .map((r) => (
                          <SelectItem key={r.key} value={r.key}>
                            {r.active ? r.label : `${r.label} (switched off)`}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                {v.scope === "site" && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <span className="text-[12px] font-medium">Which sites need it</span>
                    <div className="flex flex-wrap gap-4">
                      {state.siteTypes
                        .filter((t) => t.active)
                        .map((t) => (
                          <label key={t.id} className="flex items-center gap-2 text-[12.5px]">
                            <Checkbox
                              checked={v.siteTypeIds.includes(t.id)}
                              onCheckedChange={(c) =>
                                onChange({
                                  ...v,
                                  siteTypeIds: c
                                    ? [...v.siteTypeIds, t.id]
                                    : v.siteTypeIds.filter((x) => x !== t.id),
                                })
                              }
                            />
                            {t.label} sites
                          </label>
                        ))}
                    </div>
                    {v.siteTypeIds.length === 0 && (
                      <p className="text-[11.5px] text-destructive">Pick at least one.</p>
                    )}
                  </div>
                )}
                {v.scope === "company" && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <span className="text-[12px] font-medium">Which companies need it</span>
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-2 text-[12.5px]">
                        <Checkbox
                          checked={!v.companyTypeIds?.length}
                          onCheckedChange={(c) => c && onChange({ ...v, companyTypeIds: [] })}
                        />
                        All companies
                      </label>
                      {companyTypes.map((t) => (
                        <label key={t.id} className="flex items-center gap-2 text-[12.5px]">
                          <Checkbox
                            checked={!!v.companyTypeIds?.includes(t.id)}
                            onCheckedChange={(c) => {
                              const cur = v.companyTypeIds ?? [];
                              onChange({
                                ...v,
                                companyTypeIds: c ? [...cur, t.id] : cur.filter((x) => x !== t.id),
                              });
                            }}
                          />
                          Only {t.label}
                        </label>
                      ))}
                    </div>
                    <p className="text-[11.5px] text-muted-foreground">
                      Company types are set up in Setup → Company types.
                    </p>
                  </div>
                )}
              </div>
            </Section>

            <Section
              n={3}
              title="When it's needed"
              hint="From day one, or only once the site runs."
            >
              {v.scope === "site" && (
                <div className="space-y-1">
                  <Label className="text-[12px]">Needed from</Label>
                  <Select
                    value={v.requiredFrom}
                    onValueChange={(x) => onChange({ ...v, requiredFrom: x as RequiredFrom })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="onboarding">
                        Day one — as soon as the site is added
                      </SelectItem>
                      <SelectItem value="cod">
                        Go-live (COD) — shows as Upcoming during construction
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              <Toggle
                checked={!!v.reference}
                onChange={(c) =>
                  onChange({ ...v, reference: c, hasExpiry: c ? false : v.hasExpiry })
                }
                label="Reference document (Relevant documents)"
                hint="Kept on file, never expires — e.g. MoA / AoA, Certificate of Incorporation, PAN, GST certificate. Listed under Relevant documents."
              />
              {!v.reference && (
                <Toggle
                  checked={v.hasExpiry}
                  onChange={(c) => onChange({ ...v, hasExpiry: c })}
                  label="Expires and must be renewed"
                  hint="Off for one-time papers like a Certificate of Incorporation."
                />
              )}
              {v.hasExpiry && !v.reference && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="ci-val" className="text-[12px]">
                      Valid for (months)
                    </Label>
                    <Input
                      id="ci-val"
                      type="number"
                      min={1}
                      value={v.validityMonths ?? ""}
                      onChange={(e) =>
                        onChange({
                          ...v,
                          validityMonths: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="ci-lead" className="text-[12px]">
                      Remind before expiry (days)
                    </Label>
                    <Input
                      id="ci-lead"
                      type="number"
                      min={0}
                      value={v.leadDays}
                      onChange={(e) => onChange({ ...v, leadDays: Number(e.target.value) || 0 })}
                    />
                  </div>
                </div>
              )}
            </Section>

            <Section n={4} title="Rules" hint="How strictly it is checked.">
              <Toggle
                checked={v.docRequired}
                onChange={(c) => onChange({ ...v, docRequired: c })}
                label="Proof document required"
                hint="A file must be uploaded and verified before it counts as done."
              />
              <Toggle
                checked={v.mandatory}
                onChange={(c) => onChange({ ...v, mandatory: c })}
                label="Mandatory"
                hint="Counts toward the site's legal score. Turn off for nice-to-haves (e.g. ISO 9001)."
              />
            </Section>
          </div>
        )}

        {v && (v.active ?? true) && reach.n > 0 && (
          <label className="flex items-start gap-2.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-[12.5px]">
            <Checkbox
              className="mt-0.5"
              checked={v.pushToExisting ?? true}
              onCheckedChange={(c) => onChange({ ...v, pushToExisting: c === true })}
            />
            <span>
              <span className="font-medium">
                Also add it to the {reach.n} existing {reach.what} that match now
              </span>
              <span className="block text-[11.5px] text-muted-foreground">
                Untick to give it only to {v.scope === "site" ? "sites" : "companies"} added from
                now on. Either way, a site or company can still add or remove it on its own
                checklist.
              </span>
            </span>
          </label>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!valid} onClick={save}>
            {v?.id ? "Save changes" : "Add legal item"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
