import { useMemo, useState } from "react";
import { Check, CloudOff, Loader2, Plus, Search, X } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { PersonPicker } from "./PersonPicker";
import {
  libraryItems,
  teamRolesOf,
  type SiteDraft,
  type SiteStage,
  type TeamRole,
} from "@/lib/esg-sites";
import { useSiteOpsSites, type SiteOpsSite } from "@/lib/esg-siteops";
import { useEsg } from "../primitives";

const STEPS = ["SiteOps site", "Type", "Team", "Checklist"] as const;

const EMPTY: SiteDraft = {
  siteopsId: "",
  siteopsCode: "",
  name: "",
  location: undefined,
  projectName: undefined,
  entityId: "",
  siteTypeId: "",
  stage: "construction",
  codDate: undefined,
  team: {},
};

export function OnboardSiteWizard({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated: (siteId: string) => void;
}) {
  const { sites, access } = useEsg();
  const { state } = sites;
  // Team roles this site does without (optional ones removed in the Team step)
  const [removedRoles, setRemovedRoles] = useState<Set<string>>(new Set());
  const [newRole, setNewRole] = useState<string | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const siteRoles = teamRolesOf(state).filter((r) => r.required || !removedRoles.has(r.key));
  const addableRoles = teamRolesOf(state).filter((r) => !r.required && removedRoles.has(r.key));
  const removeRole = (key: string) => {
    setRemovedRoles((x) => new Set(x).add(key));
    setDraft((d) => {
      const team = { ...d.team };
      const teamNames = { ...d.teamNames };
      delete team[key];
      delete teamNames[key];
      return { ...d, team, teamNames };
    });
  };
  const addRole = (key: string) =>
    setRemovedRoles((x) => {
      const n = new Set(x);
      n.delete(key);
      return n;
    });
  const createRole = async () => {
    const label = (newRole ?? "").trim();
    if (!label) return;
    setSavingRole(true);
    try {
      // saved in Setup → Team roles, so other sites can use it too; it shows here at once
      await sites.saveTeamRole({ label });
      setNewRole(null);
      toast.success(`${label} added to the team roles`);
    } catch (e) {
      toast.error("Could not add the role", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSavingRole(false);
    }
  };
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<SiteDraft>(EMPTY);
  // The type's legal items the user ticked — nothing is ticked to start with.
  // Items left unticked are not added; they stay suggested on the site page.
  const [selected, setSelected] = useState<string[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const siteops = useSiteOpsSites(open);
  const inEsg = useMemo(() => new Set(state.sites.map((x) => x.siteopsId)), [state.sites]);
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return siteops.sites
      .filter(
        (x) =>
          !needle ||
          [x.name, x.code, x.location, x.projectName, x.companyName].some((v) =>
            v?.toLowerCase().includes(needle),
          ),
      )
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
  }, [siteops.sites, q]);

  const pickSite = (x: SiteOpsSite) =>
    setDraft((d) => ({
      ...d,
      siteopsId: x.id,
      siteopsCode: x.code,
      name: x.name,
      location: x.location,
      projectName: x.projectName,
      // Company comes from SiteOps (Organisation → Company → Project → Site), never typed here.
      entityId: x.companyId ?? "",
      companyName: x.companyName,
      organisationRef: x.organisationRef,
      organisationName: x.organisationName,
    }));

  const set = <K extends keyof SiteDraft>(k: K, val: SiteDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: val }));

  const applicable = useMemo(
    () => (draft.siteTypeId ? sites.previewChecklist(draft.siteTypeId, draft.alsoSiteTypeIds) : []),
    [draft.siteTypeId, draft.alsoSiteTypeIds, sites],
  );
  // Site types offered; "all of them together" when there is more than one.
  const activeTypes = state.siteTypes.filter((t) => t.active);
  const isCombined = (draft.alsoSiteTypeIds?.length ?? 0) > 0;
  const pickTypes = (main: string, combined: boolean) => {
    setDraft((d) => ({
      ...d,
      siteTypeId: main,
      alsoSiteTypeIds: combined ? activeTypes.map((t) => t.id).filter((id) => id !== main) : [],
    }));
    setSelected([]);
    setExtra([]);
  };
  const extraCandidates = useMemo(
    () =>
      libraryItems(state.items).filter(
        (i) => i.active && i.scope === "site" && !applicable.some((a) => a.id === i.id),
      ),
    [state.items, applicable],
  );

  const reset = () => {
    setStep(0);
    setDraft(EMPTY);
    setSelected([]);
    setExtra([]);
    setQ("");
    setRemovedRoles(new Set());
    setNewRole(null);
  };

  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  const stepValid = [
    draft.siteopsId !== "" &&
      draft.entityId !== "" &&
      (draft.stage === "operational" || !!draft.codDate), // under construction needs a planned COD
    draft.siteTypeId !== "",
    teamRolesOf(state).every((r) => !r.required || !!draft.team[r.key]),
    true, // any selection is fine — even none; items can be added later
  ];

  const [saving, setSaving] = useState(false);

  const create = async () => {
    if (saving) return;
    setSaving(true);
    let site;
    try {
      site = await sites.onboardSite(
        { ...draft, name: draft.name.trim() },
        {
          naReasons: {},
          extraItemIds: extra,
          selectedItemIds: applicable.filter((a) => selected.includes(a.id)).map((a) => a.id),
        },
      );
    } catch {
      return; // the hook already showed the error; keep the wizard open
    } finally {
      setSaving(false);
    }
    const picked = applicable.filter((a) => selected.includes(a.id)).length;
    const count = picked + extra.length;
    const left = applicable.length - picked;
    toast.success(`${site.name} added to ESG`, {
      description: `${count} legal item${count === 1 ? "" : "s"} added to its checklist${
        left ? `; ${left} left out, which you can add later from the site page` : ""
      }.`,
    });
    onCreated(site.id);
    close(false);
  };

  // group applicable items for the review step
  const grouped = useMemo(() => {
    const out: { cat: string; sub: string; items: typeof applicable }[] = [];
    for (const it of applicable) {
      const sub = state.subcategories.find((s) => s.id === it.subcategoryId);
      const cat = state.categories.find((c) => c.id === sub?.categoryId);
      const key = `${cat?.name ?? "—"} › ${sub?.name ?? "—"}`;
      let g = out.find((x) => `${x.cat} › ${x.sub}` === key);
      if (!g) out.push((g = { cat: cat?.name ?? "—", sub: sub?.name ?? "—", items: [] }));
      g.items.push(it);
    }
    return out;
  }, [applicable, state.categories, state.subcategories]);

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Add site to ESG</DialogTitle>
          <DialogDescription>
            Pick a site from SiteOps and set its type. The type decides which legal items go on the
            site's checklist.
          </DialogDescription>
        </DialogHeader>

        <ol className="flex flex-wrap items-center gap-1.5 text-[12px]" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-1.5">
              <span
                className={cn(
                  "grid h-5 w-5 place-items-center rounded-full text-[10.5px] font-semibold",
                  i < step
                    ? "bg-primary text-primary-foreground"
                    : i === step
                      ? "border border-primary text-primary"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {i < step ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              <span className={cn(i === step ? "font-semibold" : "text-muted-foreground")}>
                {s}
              </span>
              {i < STEPS.length - 1 && <span className="mx-1 text-muted-foreground">›</span>}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="space-y-3">
            {siteops.error && !siteops.loading && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12px]">
                <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
                <span>
                  SiteOps sites could not be loaded ({siteops.error}).{" "}
                  <button
                    type="button"
                    className="font-medium text-primary underline-offset-2 hover:underline"
                    onClick={() => void siteops.reload()}
                  >
                    Try again
                  </button>
                </span>
              </div>
            )}
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search SiteOps sites by name, code, location or project"
                className="pl-8"
                aria-label="Search SiteOps sites"
              />
            </div>
            <div
              className="max-h-[34vh] space-y-1 overflow-y-auto pr-1"
              role="radiogroup"
              aria-label="SiteOps site"
            >
              {siteops.loading ? (
                <div className="flex items-center gap-2 px-1 py-6 text-[12.5px] text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading sites from
                  SiteOps…
                </div>
              ) : matches.length === 0 ? (
                <div className="px-1 py-6 text-[12.5px] text-muted-foreground">
                  No SiteOps site matches “{q}”.
                </div>
              ) : (
                matches.map((x) => {
                  const added = inEsg.has(x.id);
                  const on = draft.siteopsId === x.id;
                  const disabled = added || !x.active;
                  return (
                    <button
                      key={x.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={disabled}
                      onClick={() => pickSite(x)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                        on ? "border-primary bg-primary/5" : "border-border/50 hover:bg-muted/30",
                        disabled && "cursor-not-allowed opacity-55 hover:bg-transparent",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{x.name}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">
                          {[x.code, x.location, x.companyName, x.projectName]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {added
                          ? "Already in ESG"
                          : !x.active
                            ? "Inactive in SiteOps"
                            : on
                              ? "Selected"
                              : ""}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            {/* Read-only: SiteOps owns the hierarchy (Organisation → Company → Project → Site). */}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Company (from SiteOps)" id="s-entity">
                <ReadOnlyValue
                  id="s-entity"
                  empty={!draft.siteopsId}
                  value={draft.entityId ? (draft.companyName ?? draft.entityId) : undefined}
                  missing="Not linked to a company in SiteOps"
                  title={draft.organisationName}
                />
              </Field>
              <Field label="Project (from SiteOps)" id="s-project">
                <ReadOnlyValue
                  id="s-project"
                  empty={!draft.siteopsId}
                  value={draft.projectName}
                  missing="No project in SiteOps"
                />
              </Field>
            </div>

            {/* ESG's own details — SiteOps doesn't hold these. */}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Is the site running yet?" id="s-stage">
                <Select value={draft.stage} onValueChange={(x) => set("stage", x as SiteStage)}>
                  <SelectTrigger id="s-stage">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="construction">Not yet — under construction</SelectItem>
                    <SelectItem value="operational">Yes — operational</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field
                label={
                  draft.stage === "construction"
                    ? "Planned go-live date (COD)"
                    : "Go-live date (COD) — optional"
                }
                id="s-cod"
              >
                <Input
                  id="s-cod"
                  type="date"
                  value={draft.codDate ?? ""}
                  onChange={(e) => set("codDate", e.target.value || undefined)}
                />
              </Field>
            </div>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              COD = Commercial Operation Date, the day the site starts operating. Permits needed
              only for a running site (e.g. Consent to Operate, Fire NOC) show as{" "}
              <span className="font-medium text-foreground">Upcoming</span> until then instead of{" "}
              <span className="font-medium text-foreground">Missing</span>.
            </p>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-3">
            <div
              className={cn(
                "grid gap-3",
                activeTypes.length > 1 ? "sm:grid-cols-3" : "sm:grid-cols-2",
              )}
              role="radiogroup"
              aria-label="Site type"
            >
              {activeTypes.map((t) => {
                const n = sites.previewChecklist(t.id).length;
                const on = draft.siteTypeId === t.id && !isCombined;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => pickTypes(t.id, false)}
                    className={cn(
                      "rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                      on ? "border-primary bg-primary/5" : "border-border/60 hover:bg-muted/30",
                    )}
                  >
                    <div className="text-[14px] font-semibold">{t.label}</div>
                    <div className="mt-1 text-[12px] text-muted-foreground">{t.description}</div>
                    <div className="num mt-3 text-[12px] font-medium text-primary">
                      {n} legal items apply
                    </div>
                  </button>
                );
              })}
              {activeTypes.length > 1 && (
                <button
                  type="button"
                  role="radio"
                  aria-checked={isCombined}
                  onClick={() =>
                    pickTypes(
                      activeTypes.some((t) => t.id === draft.siteTypeId)
                        ? draft.siteTypeId
                        : activeTypes[0].id,
                      true,
                    )
                  }
                  className={cn(
                    "rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                    isCombined
                      ? "border-primary bg-primary/5"
                      : "border-border/60 hover:bg-muted/30",
                  )}
                >
                  <div className="text-[14px] font-semibold">
                    {activeTypes.map((t) => t.label).join(" + ")}
                  </div>
                  <div className="mt-1 text-[12px] text-muted-foreground">
                    Both apply — e.g. an existing site being expanded. Gets the legal items of every
                    type.
                  </div>
                  <div className="num mt-3 text-[12px] font-medium text-primary">
                    {
                      sites.previewChecklist(
                        activeTypes[0].id,
                        activeTypes.slice(1).map((t) => t.id),
                      ).length
                    }{" "}
                    legal items apply
                  </div>
                </button>
              )}
            </div>
            {isCombined && (
              <div className="rounded-xl border border-border/60 bg-muted/20 p-3">
                <p className="text-[12.5px] font-medium">Main assessment path</p>
                <p className="mb-2 text-[11.5px] text-muted-foreground">
                  The lifecycle follows one path. Pick the one that leads for this site.
                </p>
                <div
                  className="flex flex-wrap gap-2"
                  role="radiogroup"
                  aria-label="Main assessment path"
                >
                  {activeTypes.map((t) => {
                    const on = draft.siteTypeId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => pickTypes(t.id, true)}
                        className={cn(
                          "rounded-lg border px-3 py-1.5 text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                          on
                            ? "border-primary bg-primary/10 font-medium text-foreground"
                            : "border-border/60 text-muted-foreground hover:bg-muted/40",
                        )}
                      >
                        {t.assessmentPath || t.label}{" "}
                        <span className="text-muted-foreground">({t.label})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <p className="text-[12px] text-muted-foreground">
              Each legal item is owned by one of these people; anything without a person here goes
              to the ESG owner. Roles marked * are required. Remove roles this site does not have
              (×), or add the ones it needs.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {siteRoles.map((r) => (
                <Field
                  key={r.key}
                  label={r.required ? `${r.label} *` : r.label}
                  id={`t-${r.key}`}
                  action={
                    r.required ? undefined : (
                      <button
                        type="button"
                        onClick={() => removeRole(r.key)}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Remove ${r.label} from this site's team`}
                        title="Not needed at this site"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )
                  }
                >
                  <PersonPicker
                    id={`t-${r.key}`}
                    siteopsSiteId={draft.siteopsId}
                    value={draft.team[r.key]}
                    valueName={draft.teamNames?.[r.key]}
                    onChange={(p) =>
                      setDraft((d) => ({
                        ...d,
                        team: { ...d.team, [r.key]: p.id } as Partial<Record<TeamRole, string>>,
                        teamNames: { ...d.teamNames, [r.key]: p.name } as Partial<
                          Record<TeamRole, string>
                        >,
                      }))
                    }
                  />
                </Field>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border/70 px-3 py-2.5">
              {newRole === null ? (
                <>
                  <span className="text-[12px] text-muted-foreground">Add a role:</span>
                  {addableRoles.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => addRole(r.key)}
                      className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-1 text-[12px] hover:border-primary/40 hover:bg-primary/5"
                    >
                      <Plus className="h-3 w-3" /> {r.label}
                    </button>
                  ))}
                  {access.can("master.compliance.edit") && (
                    <button
                      type="button"
                      onClick={() => setNewRole("")}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-primary hover:bg-primary/10"
                    >
                      <Plus className="h-3 w-3" /> New role…
                    </button>
                  )}
                  {addableRoles.length === 0 && !access.can("master.compliance.edit") && (
                    <span className="text-[12px] text-muted-foreground">
                      every role is already on this site
                    </span>
                  )}
                </>
              ) : (
                <>
                  <Input
                    autoFocus
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void createRole();
                      if (e.key === "Escape") setNewRole(null);
                    }}
                    placeholder="e.g. OHS trainer, Finance officer"
                    className="h-8 min-w-[220px] flex-1 text-[12.5px]"
                    aria-label="New role name"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8"
                    onClick={() => setNewRole(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={savingRole || !newRole.trim()}
                    onClick={() => void createRole()}
                  >
                    {savingRole ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Add role"}
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12px] text-muted-foreground">
                {selected.length} of {applicable.length} selected. Tick the legal items that apply
                to this site. The rest can be added later from the site page.
              </p>
              <div className="flex shrink-0 gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11.5px]"
                  onClick={() => setSelected(applicable.map((a) => a.id))}
                  disabled={applicable.length === 0 || selected.length === applicable.length}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11.5px]"
                  onClick={() => setSelected([])}
                  disabled={selected.length === 0}
                >
                  Clear
                </Button>
              </div>
            </div>
            <div className="max-h-[42vh] space-y-3 overflow-y-auto pr-1">
              {grouped.map((g) => (
                <div key={`${g.cat}-${g.sub}`}>
                  {(() => {
                    const ids = g.items.map((it) => it.id);
                    const all = ids.every((id) => selected.includes(id));
                    return (
                      <div className="flex items-center justify-between">
                        <div className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          {g.cat} › {g.sub}
                        </div>
                        <button
                          type="button"
                          className="text-[11px] text-primary hover:underline"
                          onClick={() =>
                            setSelected((x) =>
                              all
                                ? x.filter((y) => !ids.includes(y))
                                : [...x, ...ids.filter((y) => !x.includes(y))],
                            )
                          }
                        >
                          {all ? "Clear group" : "Select group"}
                        </button>
                      </div>
                    );
                  })()}
                  <ul className="mt-1 space-y-1">
                    {g.items.map((it) => {
                      const on = selected.includes(it.id);
                      return (
                        <li key={it.id} className="rounded-lg border border-border/50 px-3 py-2">
                          <label className="flex items-center gap-2.5 text-[12.5px]">
                            <Checkbox
                              checked={on}
                              onCheckedChange={(c) =>
                                setSelected((x) =>
                                  c
                                    ? [...x.filter((y) => y !== it.id), it.id]
                                    : x.filter((y) => y !== it.id),
                                )
                              }
                            />
                            <span className={cn("flex-1", !on && "text-muted-foreground")}>
                              {it.name}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
            {extraCandidates.length > 0 && (
              <div className="rounded-lg border border-dashed border-border/70 p-3">
                <div className="text-[12px] font-medium">
                  Add legal items outside this site type
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {extraCandidates.map((it) => {
                    const on = extra.includes(it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setExtra((x) => (on ? x.filter((y) => y !== it.id) : [...x, it.id]))
                        }
                        className={cn(
                          "rounded-md border px-2 py-1 text-[11.5px]",
                          on
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border/60 text-muted-foreground hover:bg-muted/40",
                        )}
                      >
                        {on ? "✓ " : "+ "}
                        {it.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" onClick={() => (step === 0 ? close(false) : setStep(step - 1))}>
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep(step + 1)} disabled={!stepValid[step]}>
              Next
            </Button>
          ) : (
            <Button onClick={create} disabled={!stepValid[3] || saving}>
              {saving ? "Adding…" : "Add site to ESG"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReadOnlyValue({
  id,
  empty,
  value,
  missing,
  title,
}: {
  id: string;
  empty: boolean;
  value?: string;
  missing: string;
  title?: string;
}) {
  return (
    <div
      id={id}
      aria-live="polite"
      title={title}
      className="flex h-9 items-center rounded-md border border-border/60 bg-muted/40 px-3 text-[12.5px]"
    >
      {empty ? (
        <span className="text-muted-foreground">Pick a site</span>
      ) : value ? (
        <span className="truncate">{value}</span>
      ) : (
        <span className="text-destructive">{missing}</span>
      )}
    </div>
  );
}

function Field({
  label,
  id,
  className,
  action,
  children,
}: {
  label: string;
  id: string;
  className?: string;
  /** e.g. a remove button, at the right of the label */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-1", className)}>
      {action ? (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={id} className="text-[12px]">
            {label}
          </Label>
          {action}
        </div>
      ) : null}
      <Label htmlFor={id} className={cn("text-[12px]", action && "hidden")}>
        {label}
      </Label>
      {children}
    </div>
  );
}
