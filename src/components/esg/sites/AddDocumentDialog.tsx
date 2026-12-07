import { useMemo, useState } from "react";
import { Search } from "lucide-react";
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
  allTeamRoles,
  libraryItems,
  type ComplianceItem,
  type CustomItemDraft,
} from "@/lib/esg-sites";
import { useEsg } from "../primitives";
import { Segmented } from "../Segmented";

type Holder = { siteId: string; entityId?: undefined } | { entityId: string; siteId?: undefined };

/**
 * Add a document to ONE site or ONE company — the exceptions to the Setup
 * rules. Either a library item this holder does not get by its rules, or a
 * custom one-off document that exists only here (not added to the library).
 * Removing is done per row: open it and mark it not applicable, with a reason.
 */
export function AddDocumentDialog({
  open,
  onOpenChange,
  holder,
  holderName,
  have,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  holder: Holder;
  holderName: string;
  /** Item ids already on this holder's checklist. */
  have: Set<string>;
}) {
  const { sites } = useEsg();
  const { state } = sites;
  const isSite = !!holder.siteId;
  const [mode, setMode] = useState<"library" | "custom">("library");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const addable = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return libraryItems(state.items)
      .filter((i) => i.active && i.scope === (isSite ? "site" : "company") && !have.has(i.id))
      .filter(
        (i) =>
          !needle ||
          i.name.toLowerCase().includes(needle) ||
          i.authority.toLowerCase().includes(needle),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [state.items, isSite, have, q]);

  const blank = (): CustomItemDraft => ({
    subcategoryId: "",
    name: "",
    authority: "",
    hasExpiry: true,
    validityMonths: 12,
    leadDays: 90,
    ownerRole: isSite ? "site_manager" : "esg",
    reference: false,
  });
  const [d, setD] = useState<CustomItemDraft>(blank);
  const categoryId = state.subcategories.find((s) => s.id === d.subcategoryId)?.categoryId ?? "";
  const subsOf = (catId: string) =>
    state.subcategories
      .filter((s) => s.categoryId === catId && s.active)
      .sort((a, b) => a.order - b.order);
  const validCustom =
    d.subcategoryId !== "" &&
    d.name.trim() !== "" &&
    (d.reference || !d.hasExpiry || (d.validityMonths ?? 0) > 0);

  const close = () => {
    onOpenChange(false);
    setMode("library");
    setQ("");
    setD(blank());
  };

  const addLibrary = async (it: ComplianceItem) => {
    setBusy(true);
    try {
      if (holder.siteId) await sites.addManualItem(holder.siteId, it.id);
      else await sites.addCompanyItem(holder.entityId!, it.id);
      toast.success(`${it.name} added to ${holderName}`);
      close();
    } catch {
      /* the workflow already showed the error */
    } finally {
      setBusy(false);
    }
  };

  const addCustom = async () => {
    if (!validCustom) return;
    setBusy(true);
    try {
      await sites.addCustomItem(holder, {
        ...d,
        name: d.name.trim(),
        authority: d.authority?.trim(),
      });
      toast.success(`${d.name.trim()} added to ${holderName}`, {
        description: "Only here — it is not added to the Setup list.",
      });
      close();
    } catch {
      /* the workflow already showed the error */
    } finally {
      setBusy(false);
    }
  };

  const field = "h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]";

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[540px]">
        <DialogHeader>
          <DialogTitle>Add a document to {holderName}</DialogTitle>
          <DialogDescription>
            For something only this {isSite ? "site" : "company"} needs. To give it to every{" "}
            {isSite ? "site of a type" : "company of a type"}, edit the legal list in Setup instead.
            To remove one, open its row and mark it not applicable.
          </DialogDescription>
        </DialogHeader>

        <Segmented<"library" | "custom">
          ariaLabel="Where the document comes from"
          value={mode}
          onChange={setMode}
          options={[
            { key: "library", label: "From the legal list" },
            { key: "custom", label: "New document, only here" },
          ]}
        />

        {mode === "library" ? (
          <div className="space-y-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name or issuer"
                className="h-9 pl-8 text-[13px]"
                aria-label="Search the legal list"
              />
            </div>
            {addable.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-4 text-center text-[12.5px] text-muted-foreground">
                {q
                  ? "Nothing matches."
                  : `Every ${isSite ? "site" : "company"} item in the list is already here — add a new document instead.`}
              </p>
            ) : (
              <ul className="max-h-[46vh] divide-y divide-border/40 overflow-y-auto rounded-lg border border-border/60">
                {addable.map((it) => (
                  <li
                    key={it.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-[12.5px]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">
                        {it.name}
                        {it.reference && (
                          <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                            Reference
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[11.5px] text-muted-foreground">
                        {it.authority || "—"}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 shrink-0"
                      disabled={busy}
                      onClick={() => void addLibrary(it)}
                    >
                      Add
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="cd-cat" className="text-[12px]">
                Category
              </Label>
              <select
                id="cd-cat"
                className={field}
                value={categoryId}
                onChange={(e) => setD({ ...d, subcategoryId: subsOf(e.target.value)[0]?.id ?? "" })}
              >
                <option value="">Choose category</option>
                {[...state.categories]
                  .filter((c) => c.active)
                  .sort((a, b) => a.order - b.order)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cd-sub" className="text-[12px]">
                Sub-category
              </Label>
              <select
                id="cd-sub"
                className={field}
                value={d.subcategoryId}
                disabled={!categoryId}
                onChange={(e) => setD({ ...d, subcategoryId: e.target.value })}
              >
                {!categoryId && <option value="">Choose category first</option>}
                {subsOf(categoryId).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="cd-name" className="text-[12px]">
                Name
              </Label>
              <Input
                id="cd-name"
                value={d.name}
                onChange={(e) => setD({ ...d, name: e.target.value })}
                placeholder={isSite ? "e.g. Land lease deed" : "e.g. Shareholders' agreement"}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cd-auth" className="text-[12px]">
                Issued by <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="cd-auth"
                value={d.authority ?? ""}
                onChange={(e) => setD({ ...d, authority: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cd-owner" className="text-[12px]">
                Responsible person
              </Label>
              <select
                id="cd-owner"
                className={field}
                value={d.ownerRole}
                onChange={(e) => setD({ ...d, ownerRole: e.target.value })}
              >
                {allTeamRoles(state)
                  .filter((r) => r.active)
                  .map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label}
                    </option>
                  ))}
              </select>
            </div>
            <label className="flex items-start gap-2.5 text-[12.5px] sm:col-span-2">
              <Checkbox
                className="mt-0.5"
                checked={d.reference}
                onCheckedChange={(c) => setD({ ...d, reference: c === true })}
              />
              <span>
                <span className="font-medium">Reference document — kept on file, no expiry</span>
                <span className="block text-[11.5px] text-muted-foreground">
                  Listed under Relevant documents (e.g. MoA / AoA, PAN, lease deed).
                </span>
              </span>
            </label>
            {!d.reference && (
              <>
                <label className="flex items-center gap-2.5 text-[12.5px] sm:col-span-2">
                  <Checkbox
                    checked={d.hasExpiry}
                    onCheckedChange={(c) => setD({ ...d, hasExpiry: c === true })}
                  />
                  Expires and must be renewed
                </label>
                {d.hasExpiry && (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="cd-val" className="text-[12px]">
                        Valid for (months)
                      </Label>
                      <Input
                        id="cd-val"
                        type="number"
                        min={1}
                        value={d.validityMonths ?? ""}
                        onChange={(e) =>
                          setD({
                            ...d,
                            validityMonths: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cd-lead" className="text-[12px]">
                        Remind before expiry (days)
                      </Label>
                      <Input
                        id="cd-lead"
                        type="number"
                        min={0}
                        value={d.leadDays ?? 90}
                        onChange={(e) => setD({ ...d, leadDays: Number(e.target.value) || 0 })}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {mode === "custom" && (
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button disabled={!validCustom || busy} onClick={() => void addCustom()}>
              Add document
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
