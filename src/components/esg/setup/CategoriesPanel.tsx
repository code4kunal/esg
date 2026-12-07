import { useState } from "react";
import { Can } from "../primitives";
import { FolderTree, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { BRANCHES, libraryItems, type Branch } from "@/lib/esg-sites";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { SectionHeader } from "./SectionHeader";

type NameEdit = {
  kind: "category" | "subcategory";
  id?: string;
  categoryId?: string;
  name: string;
  active: boolean;
  branch?: Branch;
};

/** Step 2: the folders compliances are filed under — category › sub-category. */
export function CategoriesPanel() {
  const { sites } = useEsg();
  const { state } = sites;
  const [edit, setEdit] = useState<NameEdit | null>(null);

  const bOrder = (b?: Branch) => BRANCHES.findIndex((x) => x.key === (b ?? "general"));
  const categories = [...state.categories].sort(
    (a, b) => bOrder(a.branch) - bOrder(b.branch) || a.order - b.order,
  );
  const itemCount = (subId: string) =>
    libraryItems(state.items).filter((i) => i.subcategoryId === subId && i.active).length;

  const save = () => {
    if (!edit?.name.trim()) return;
    const saving =
      edit.kind === "category"
        ? sites.saveCategory({
            id: edit.id,
            name: edit.name.trim(),
            active: edit.active,
            branch: edit.branch ?? "general",
          })
        : sites.saveSubcategory({
            id: edit.id,
            categoryId: edit.categoryId!,
            name: edit.name.trim(),
            active: edit.active,
          });
    saving
      .then(() => {
        toast.success("Saved");
        setEdit(null);
      })
      .catch(() => {});
  };

  return (
    <PanelCard>
      <SectionHeader
        icon={FolderTree}
        title="Categories"
        description="Folders for the legal list — e.g. Environmental › Consents — each under a branch of the lifecycle: Environment, Labour, OH&S, or General (company & site documents). They only group legal items; they don't change any checklist."
        action={
          <Can perm="master.compliance.edit">
            <Button
              size="sm"
              onClick={() =>
                setEdit({ kind: "category", name: "", active: true, branch: "general" })
              }
            >
              <Plus className="mr-1 h-3.5 w-3.5" /> Add category
            </Button>
          </Can>
        }
      />

      {categories.length === 0 ? (
        <EmptyState
          title="No categories yet"
          hint="Add a category such as Environmental, then sub-categories under it."
        />
      ) : (
        <div className="grid gap-3 p-4 md:grid-cols-2">
          {categories.map((c) => {
            const subs = state.subcategories
              .filter((s) => s.categoryId === c.id)
              .sort((a, b) => a.order - b.order);
            const total = subs.reduce((n, s) => n + itemCount(s.id), 0);
            return (
              <div
                key={c.id}
                className={cn(
                  "rounded-xl border border-border/60 bg-background/40",
                  !c.active && "opacity-60",
                )}
              >
                <div className="flex items-center gap-2 border-b border-border/50 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-semibold">{c.name}</span>
                      <BranchChip branch={c.branch ?? "general"} />
                    </div>
                    <div className="text-[11.5px] text-muted-foreground">
                      {subs.length} sub-categories · {total} legal items
                      {!c.active && " · inactive"}
                    </div>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    aria-label={`Edit ${c.name}`}
                    onClick={() =>
                      setEdit({
                        kind: "category",
                        id: c.id,
                        name: c.name,
                        active: c.active,
                        branch: c.branch ?? "general",
                      })
                    }
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <ul className="divide-y divide-border/30">
                  {subs.map((s) => (
                    <li
                      key={s.id}
                      className={cn("flex items-center gap-2 px-4 py-2", !s.active && "opacity-60")}
                    >
                      <span className="min-w-0 flex-1 truncate text-[12.5px]">{s.name}</span>
                      <span className="shrink-0 text-[11.5px] text-muted-foreground">
                        {itemCount(s.id) === 0 ? (
                          "No legal items yet"
                        ) : (
                          <>
                            <span className="num">{itemCount(s.id)}</span>{" "}
                            {itemCount(s.id) === 1 ? "compliance" : "compliances"}
                          </>
                        )}
                      </span>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        aria-label={`Edit ${s.name}`}
                        onClick={() =>
                          setEdit({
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
                    </li>
                  ))}
                </ul>
                <div className="px-3 py-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-[12px]"
                    onClick={() =>
                      setEdit({ kind: "subcategory", categoryId: c.id, name: "", active: true })
                    }
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add sub-category
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>
              {edit?.id ? "Edit" : "Add"} {edit?.kind === "category" ? "category" : "sub-category"}
            </DialogTitle>
            {edit?.kind === "subcategory" && (
              <DialogDescription>
                Under {state.categories.find((c) => c.id === edit.categoryId)?.name}
              </DialogDescription>
            )}
          </DialogHeader>
          {edit && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="ne-name" className="text-[12px]">
                  Name
                </Label>
                <Input
                  id="ne-name"
                  autoFocus
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && save()}
                  placeholder={edit.kind === "category" ? "e.g. Environmental" : "e.g. Consents"}
                />
              </div>
              {edit.kind === "category" && (
                <div className="space-y-1">
                  <Label htmlFor="ne-branch" className="text-[12px]">
                    Branch
                  </Label>
                  <select
                    id="ne-branch"
                    value={edit.branch ?? "general"}
                    onChange={(e) => setEdit({ ...edit, branch: e.target.value as Branch })}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"
                  >
                    {BRANCHES.map((b) => (
                      <option key={b.key} value={b.key}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11.5px] text-muted-foreground">
                    Its legal items show under this branch in the lifecycle, the site checklist and
                    reports. A single legal item can override it.
                  </p>
                </div>
              )}
              {edit.id && (
                <label className="flex items-center gap-2 text-[12.5px]">
                  <Switch
                    checked={edit.active}
                    onCheckedChange={(a) => setEdit({ ...edit, active: a })}
                  />
                  Active
                </label>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button disabled={!edit?.name.trim()} onClick={save}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelCard>
  );
}

export function BranchChip({ branch, className }: { branch: Branch; className?: string }) {
  const b = BRANCHES.find((x) => x.key === branch) ?? BRANCHES[3];
  return (
    <span
      className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold", className)}
      style={{ color: b.color, background: `color-mix(in oklab, ${b.color} 14%, transparent)` }}
    >
      {b.short}
    </span>
  );
}
