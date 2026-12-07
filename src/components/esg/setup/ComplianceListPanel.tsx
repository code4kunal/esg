import { useMemo, useState } from "react";
import { ListChecks, Pencil, Plus, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  complianceTypeLabel,
  itemBranch,
  allTeamRoles,
  teamRoleLabel,
  type ComplianceItem,
  libraryItems,
} from "@/lib/esg-sites";
import { BranchChip } from "./CategoriesPanel";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { ComplianceDialog, blankCompliance, type ItemEdit } from "./ComplianceDialog";
import { SectionHeader } from "./SectionHeader";

type HeldBy = "all" | "site" | "company";

/** Step 3: every compliance in one table — search, filter, add, edit. */
export function ComplianceListPanel() {
  const { sites } = useEsg();
  const { state } = sites;
  const [q, setQ] = useState("");
  const [heldBy, setHeldBy] = useState<HeldBy>("all");
  const [categoryId, setCategoryId] = useState("all");
  const [showInactive, setShowInactive] = useState(false);
  const [edit, setEdit] = useState<ItemEdit | null>(null);

  const subById = useMemo(
    () => new Map(state.subcategories.map((s) => [s.id, s])),
    [state.subcategories],
  );
  const catById = useMemo(
    () => new Map(state.categories.map((c) => [c.id, c])),
    [state.categories],
  );
  const typeById = useMemo(() => new Map(state.siteTypes.map((t) => [t.id, t])), [state.siteTypes]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return libraryItems(state.items)
      .filter((i) => showInactive || i.active)
      .filter((i) => heldBy === "all" || i.scope === heldBy)
      .filter(
        (i) => categoryId === "all" || subById.get(i.subcategoryId)?.categoryId === categoryId,
      )
      .filter(
        (i) =>
          !needle ||
          [i.name, i.authority, subById.get(i.subcategoryId)?.name].some((v) =>
            v?.toLowerCase().includes(needle),
          ),
      )
      .map((i) => {
        const sub = subById.get(i.subcategoryId);
        const cat = sub ? catById.get(sub.categoryId) : undefined;
        return { item: i, sub, cat };
      })
      .sort(
        (a, b) =>
          (a.cat?.order ?? 99) - (b.cat?.order ?? 99) ||
          (a.sub?.order ?? 99) - (b.sub?.order ?? 99) ||
          a.item.name.localeCompare(b.item.name),
      );
  }, [state.items, q, heldBy, categoryId, showInactive, subById, catById]);

  /** How many sites (or companies) currently carry it; "not applicable" rows counted apart. */
  const usage = (itemId: string) => {
    const rows = state.siteCompliances.filter((sc) => sc.itemId === itemId);
    const na = rows.filter((sc) => sc.applicability === "not_applicable").length;
    return { inUse: rows.length - na, na };
  };

  const toggle = (i: ComplianceItem, active: boolean) =>
    void sites
      .setItemActive(i.id, active)
      .then(() =>
        toast(active ? "Legal item turned on" : "Legal item turned off", {
          description: active
            ? undefined
            : "New sites won't get it. Existing checklists and documents are kept.",
        }),
      )
      .catch(() => {});

  const noCategories = state.subcategories.length === 0;

  return (
    <PanelCard>
      <SectionHeader
        icon={ListChecks}
        title="Legal list"
        description="Every permit, licence and filing. When a site is added, it gets the ones that match its site type; company ones are tracked once per company."
        action={
          <Button
            size="sm"
            disabled={noCategories}
            title={noCategories ? "Add a category and sub-category first" : undefined}
            onClick={() => setEdit(blankCompliance(state))}
          >
            <Plus className="mr-1 h-3.5 w-3.5" /> Add legal item
          </Button>
        }
      />

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border/50 px-5 py-3">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, issuer or sub-category"
            className="h-9 pl-8 text-[12.5px]"
            aria-label="Search legal items"
          />
        </div>
        <Select value={categoryId} onValueChange={setCategoryId}>
          <SelectTrigger className="h-9 w-[180px] text-[12.5px]" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {[...state.categories]
              .sort((a, b) => a.order - b.order)
              .map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select value={heldBy} onValueChange={(x) => setHeldBy(x as HeldBy)}>
          <SelectTrigger className="h-9 w-[160px] text-[12.5px]" aria-label="Held by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Site & company</SelectItem>
            <SelectItem value="site">Held by each site</SelectItem>
            <SelectItem value="company">Held by the company</SelectItem>
          </SelectContent>
        </Select>
        <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
          <Switch checked={showInactive} onCheckedChange={setShowInactive} /> Show turned-off
        </label>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title={libraryItems(state.items).length === 0 ? "No legal items yet" : "Nothing matches"}
          hint={
            libraryItems(state.items).length === 0
              ? noCategories
                ? "Start with step 2: add a category and a sub-category."
                : "Add your first legal item, e.g. Consent to Operate (CTO)."
              : "Try a different search or filter."
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-[12.5px]">
            <thead>
              <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-2.5 font-semibold">Legal</th>
                <th className="px-3 py-2.5 font-semibold">Category</th>
                <th className="px-3 py-2.5 font-semibold">Applies to</th>
                <th className="px-3 py-2.5 font-semibold">Needed from</th>
                <th className="px-3 py-2.5 font-semibold">Renewal</th>
                <th className="px-3 py-2.5 font-semibold">Responsible</th>
                <th className="px-3 py-2.5 text-right font-semibold">Used by</th>
                <th className="px-5 py-2.5 text-right font-semibold">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item: i, sub, cat }) => (
                <tr
                  key={i.id}
                  className={cn(
                    "border-b border-border/30 last:border-0 hover:bg-muted/20",
                    !i.active && "opacity-55",
                  )}
                >
                  <td className="px-5 py-2.5">
                    <div className="font-medium">{i.name}</div>
                    <div className="text-[11.5px] text-muted-foreground">{i.authority}</div>
                  </td>
                  <td className="px-3 py-2.5 text-[12px]">
                    <div className="flex items-center gap-1.5">
                      {cat?.name ?? "—"}
                      <BranchChip branch={itemBranch(state, i)} />
                    </div>
                    <div className="text-[11.5px] text-muted-foreground">
                      {sub?.name} · {complianceTypeLabel(i.complianceType).split(" /")[0]}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    {i.scope === "company" ? (
                      <Chip tone="muted">Company</Chip>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        {i.siteTypeIds.map((t) => {
                          const type = typeById.get(t);
                          const key = type?.key ?? t;
                          return (
                            <Chip
                              key={t}
                              tone={
                                key === "greenfield"
                                  ? "green"
                                  : key === "brownfield"
                                    ? "amber"
                                    : "muted"
                              }
                            >
                              {type?.label ?? t}
                            </Chip>
                          );
                        })}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] text-muted-foreground">
                    {i.scope === "site" && i.requiredFrom === "cod" ? "Go-live (COD)" : "Day one"}
                  </td>
                  <td className="num px-3 py-2.5 text-[12px]">
                    {i.hasExpiry ? (
                      <>
                        Every {i.validityMonths ?? "—"} mo
                        <span className="block text-[11.5px] text-muted-foreground">
                          remind {i.leadDays}d before
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">One-time</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] text-muted-foreground">
                    {teamRoleLabel(i.ownerRole, allTeamRoles(sites.state))}
                  </td>
                  <td className="num px-3 py-2.5 text-right text-[12px] text-muted-foreground">
                    {(() => {
                      const u = usage(i.id);
                      const unit =
                        i.scope === "company"
                          ? u.inUse === 1
                            ? "company"
                            : "companies"
                          : u.inUse === 1
                            ? "site"
                            : "sites";
                      return (
                        <>
                          <span className={cn(u.inUse > 0 && "text-foreground")}>
                            {u.inUse} {unit}
                          </span>
                          {u.na > 0 && (
                            <span className="block text-[11px]">{u.na} not applicable</span>
                          )}
                        </>
                      );
                    })()}
                  </td>
                  <td className="px-5 py-2.5">
                    <span className="flex items-center justify-end gap-1.5">
                      <Switch
                        checked={i.active}
                        onCheckedChange={(a) => toggle(i, a)}
                        aria-label={`${i.name} on`}
                      />
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        onClick={() => setEdit({ ...i })}
                        aria-label={`Edit ${i.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 px-5 py-3 text-[11.5px] text-muted-foreground">
        <span>
          {rows.length} of {libraryItems(state.items).length} shown · Draft list — confirm with the
          legal team's register.
        </span>
        {sites.source === "local" && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-[11.5px]"
            onClick={() => {
              void sites.resetDemo();
              toast("Sample data reset");
            }}
          >
            <RotateCcw className="mr-1 h-3 w-3" /> Reset sample data
          </Button>
        )}
      </div>

      <ComplianceDialog value={edit} onChange={setEdit} onClose={() => setEdit(null)} />
    </PanelCard>
  );
}

function Chip({
  tone,
  children,
}: {
  tone: "green" | "amber" | "muted";
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold",
        tone === "green" && "bg-success/12 text-success",
        tone === "amber" && "bg-warning/12 text-warning",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}
