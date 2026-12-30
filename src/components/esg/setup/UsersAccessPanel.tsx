import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, KeyRound, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { EsgApiError } from "@/lib/esg-api";
import type { SiteOpsPerson } from "@/lib/esg-siteops";
import {
  addAccessUser,
  addGrant,
  deleteAccessUser,
  getAccessOptions,
  grantScope,
  listAccessUsers,
  removeGrant,
  setUserActive,
  type AccessOptions,
  type AccessUser,
  type GrantInput,
} from "@/lib/esg-access";
import { PersonPicker } from "../sites/PersonPicker";
import { PanelCard } from "../primitives";
import { SectionHeader } from "./SectionHeader";

const sel = "h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]";

/**
 * Setup → Users & access. Pick a SiteOps person and give them an ESG role,
 * for all sites or limited to one project or site. They can sign in with
 * SiteOps straight away; nobody gets ESG access without a role here.
 */
export function UsersAccessPanel() {
  const [opts, setOpts] = useState<AccessOptions | null>(null);
  const [users, setUsers] = useState<AccessUser[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [grantFor, setGrantFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<AccessUser | null>(null);
  const [showRoles, setShowRoles] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, u] = await Promise.all([getAccessOptions(), listAccessUsers()]);
      setOpts(o);
      setUsers(u.users);
      setMe(u.me);
      setError(null);
    } catch (e) {
      setError(
        e instanceof EsgApiError && e.status === 403
          ? "Only an ESG Admin can see and change who has access."
          : e instanceof Error
            ? e.message
            : String(e),
      );
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast.success(ok);
      await load();
      return true;
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const active = (users ?? []).filter((u) => u.active);
  const off = (users ?? []).filter((u) => !u.active);

  return (
    <PanelCard className="p-0">
      <SectionHeader
        icon={KeyRound}
        title="Users & access"
        description="Who can use ESG and what they can do. People sign in with their SiteOps (Microsoft) account; pick them here and give them a role. A role can cover all sites, one project or one site. Without a role here, a SiteOps user cannot open ESG."
        action={
          opts && (
            <Button size="sm" className="h-8 gap-1.5" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" /> Give access
            </Button>
          )
        }
      />

      {error ? (
        <p className="px-5 py-6 text-[12.5px] text-muted-foreground">{error}</p>
      ) : !opts || !users ? (
        <p className="flex items-center gap-2 px-5 py-6 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : (
        <>
          {adding && (
            <GrantForm
              opts={opts}
              withPerson
              busy={busy}
              onCancel={() => setAdding(false)}
              onSave={async (g, person) => {
                if (!person) return;
                if (!person.email) {
                  toast.error("This SiteOps user has no email", {
                    description: "ESG matches the sign-in by email. Add one in SiteOps first.",
                  });
                  return;
                }
                const done = await run(
                  () =>
                    addAccessUser({
                      ...g,
                      email: person.email!,
                      name: person.name,
                      siteopsUserId: person.id,
                    }),
                  `${person.name} can now sign in to ESG`,
                );
                if (done) setAdding(false);
              }}
            />
          )}

          <p className="border-b px-5 py-2 text-[11.5px] text-muted-foreground">
            {active.length} with access · {off.length} switched off
          </p>
          <ul className="divide-y">
            {[...active, ...off].map((u) => (
              <li key={u.id} className={cn("px-5 py-3 text-[12.5px]", !u.active && "opacity-60")}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-[200px] flex-1">
                    <p className="font-medium">
                      {u.name}
                      {u.id === me && (
                        <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                          (you)
                        </span>
                      )}
                    </p>
                    <p className="text-[11.5px] text-muted-foreground">{u.email ?? u.username}</p>
                  </div>
                  <div className="flex flex-[2] flex-wrap items-center gap-1.5">
                    {u.grants.length === 0 && (
                      <span className="text-[11.5px] text-warning">No role — cannot open ESG</span>
                    )}
                    {u.grants.map((g) => (
                      <span
                        key={g.id}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 py-0.5 pl-2.5 pr-1 text-[11.5px]"
                      >
                        <span className="font-medium">{g.roleName}</span>
                        <span className="text-muted-foreground">· {grantScope(g)}</span>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Remove ${g.roleName} (${grantScope(g)}) from ${u.name}`}
                          onClick={() =>
                            void run(() => removeGrant(u.id, g.id), `${g.roleName} removed`)
                          }
                          className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {u.active && (
                      <button
                        type="button"
                        onClick={() => setGrantFor(grantFor === u.id ? null : u.id)}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium text-primary hover:bg-primary/10"
                      >
                        <Plus className="h-3 w-3" /> Add role
                      </button>
                    )}
                  </div>
                  <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                    {u.active ? "Access on" : "Switched off"}
                    <Switch
                      checked={u.active}
                      disabled={busy || u.id === me}
                      aria-label={`${u.active ? "Switch off" : "Switch on"} ESG access for ${u.name}`}
                      onCheckedChange={(v) =>
                        void run(
                          () => setUserActive(u.id, v),
                          v ? `${u.name} can sign in again` : `${u.name} can no longer sign in`,
                        )
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || u.id === me}
                    title={u.id === me ? "You cannot delete yourself" : "Delete from ESG"}
                    aria-label={`Delete ${u.name} from ESG`}
                    onClick={() => setDeleting(u)}
                    className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {grantFor === u.id && (
                  <div className="mt-3 rounded-lg border">
                    <GrantForm
                      opts={opts}
                      busy={busy}
                      onCancel={() => setGrantFor(null)}
                      onSave={async (g) => {
                        const done = await run(() => addGrant(u.id, g), "Role added");
                        if (done) setGrantFor(null);
                      }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>

          <button
            type="button"
            onClick={() => setShowRoles((v) => !v)}
            className="flex w-full items-center gap-1.5 border-t px-5 py-2.5 text-left text-[12px] font-medium text-muted-foreground hover:text-foreground"
          >
            {showRoles ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            What each role can do
          </button>
          {showRoles && <RolesTable opts={opts} />}

          <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {deleting?.name} from ESG?</AlertDialogTitle>
                <AlertDialogDescription>
                  All their ESG roles are removed and they can no longer sign in. What they uploaded
                  or approved stays on record. To bring them back, use Give access again. Their
                  SiteOps account is not touched.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  onClick={() => {
                    const u = deleting;
                    if (u) void run(() => deleteAccessUser(u.id), `${u.name} deleted from ESG`);
                  }}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </PanelCard>
  );
}

function GrantForm({
  opts,
  withPerson = false,
  busy,
  onSave,
  onCancel,
}: {
  opts: AccessOptions;
  withPerson?: boolean;
  busy: boolean;
  onSave: (g: GrantInput, person: SiteOpsPerson | null) => void;
  onCancel: () => void;
}) {
  const [person, setPerson] = useState<SiteOpsPerson | null>(null);
  const [roleKey, setRoleKey] = useState(
    () => opts.roles.find((r) => r.key !== "admin")?.key ?? opts.roles[0]?.key ?? "",
  );
  const [limit, setLimit] = useState<"all" | "project" | "site">("all");
  const [projectRef, setProjectRef] = useState("");
  const [siteRef, setSiteRef] = useState("");
  const role = opts.roles.find((r) => r.key === roleKey);
  const isAdmin = roleKey === "admin";
  const ready =
    (!withPerson || !!person) &&
    !!role &&
    (isAdmin ||
      limit === "all" ||
      (limit === "project" && !!projectRef) ||
      (limit === "site" && !!siteRef));

  return (
    <div className="space-y-3 border-b bg-muted/20 px-5 py-4 text-[12.5px]">
      <div
        className={cn(
          "grid gap-3",
          withPerson
            ? "sm:grid-cols-[minmax(0,1fr)_200px_minmax(0,1fr)]"
            : "sm:grid-cols-[200px_minmax(0,1fr)]",
        )}
      >
        {withPerson && (
          <div className="space-y-1">
            <span className="font-medium">SiteOps person</span>
            <PersonPicker
              value={person?.id}
              valueName={
                person ? `${person.name}${person.email ? ` · ${person.email}` : ""}` : undefined
              }
              onChange={setPerson}
              placeholder="Search name, code or email"
              esgOnly={false}
            />
          </div>
        )}
        <label className="space-y-1">
          <span className="font-medium">Role</span>
          <select value={roleKey} onChange={(e) => setRoleKey(e.target.value)} className={sel}>
            {opts.roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-1">
          <span className="font-medium">Sites</span>
          {isAdmin ? (
            <p className="flex h-9 items-center text-muted-foreground">All sites (Admin)</p>
          ) : (
            <div className="flex gap-2">
              <select
                value={limit}
                onChange={(e) => setLimit(e.target.value as typeof limit)}
                className={cn(sel, "w-[130px] shrink-0")}
                aria-label="Limit the role to"
              >
                <option value="all">All sites</option>
                <option value="project" disabled={opts.projects.length === 0}>
                  One project
                </option>
                <option value="site" disabled={opts.sites.length === 0}>
                  One site
                </option>
              </select>
              {limit === "project" && (
                <select
                  value={projectRef}
                  onChange={(e) => setProjectRef(e.target.value)}
                  className={sel}
                  aria-label="Project"
                >
                  <option value="">Choose project…</option>
                  {opts.projects.map((p) => (
                    <option key={p.ref} value={p.ref}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              {limit === "site" && (
                <select
                  value={siteRef}
                  onChange={(e) => setSiteRef(e.target.value)}
                  className={sel}
                  aria-label="Site"
                >
                  <option value="">Choose site…</option>
                  {opts.sites.map((s) => (
                    <option key={s.ref} value={s.ref}>
                      {s.name}
                      {s.projectName ? ` · ${s.projectName}` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      </div>
      {role?.description && <p className="text-muted-foreground">{role.description}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-8 gap-1" onClick={onCancel}>
          <X className="h-3.5 w-3.5" /> Cancel
        </Button>
        <Button
          size="sm"
          className="h-8"
          disabled={busy || !ready}
          onClick={() =>
            onSave(
              {
                roleKey,
                projectRef: !isAdmin && limit === "project" ? projectRef : null,
                siteRef: !isAdmin && limit === "site" ? siteRef : null,
              },
              person,
            )
          }
        >
          {withPerson ? "Give access" : "Add role"}
        </Button>
      </div>
    </div>
  );
}

/** Roles × permissions, in plain words. */
function RolesTable({ opts }: { opts: AccessOptions }) {
  const keys = useMemo(() => Object.keys(opts.permissions).sort(), [opts.permissions]);
  return (
    <div className="overflow-x-auto border-t">
      <table className="w-full min-w-[760px] text-[11.5px]">
        <thead>
          <tr className="border-b bg-muted/30 text-left text-muted-foreground">
            <th className="px-5 py-2 font-medium">Can…</th>
            {opts.roles.map((r) => (
              <th key={r.key} className="px-2 py-2 text-center font-medium">
                {r.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {keys.map((k) => (
            <tr key={k}>
              <td className="px-5 py-1.5">{opts.permissions[k]}</td>
              {opts.roles.map((r) => (
                <td key={r.key} className="px-2 py-1.5 text-center">
                  {r.permissions.includes(k) ? (
                    <span className="text-success" aria-label="yes">
                      ●
                    </span>
                  ) : (
                    <span className="text-muted-foreground/40" aria-label="no">
                      ·
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-5 py-2 text-[11px] text-muted-foreground">
        A role limited to a project or site is meant to apply only there. The limit is saved now but
        not yet enforced: for the moment everyone with a role sees all sites.
      </p>
    </div>
  );
}
