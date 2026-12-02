import { useMemo, useState } from "react";
import { ListChecks, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import { daysOverdue, type useActions } from "@/lib/esg-actions";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { ActionRow } from "../lifecycle/ActionList";

type Filter = "open" | "overdue" | "closed";

/**
 * Tasks → Plan actions: every ESAP / ESMP action across sites, most overdue
 * first. Actions are added in Lifecycle (site → action plan step); here they
 * are closed (with evidence) or dropped (with a reason).
 */
export function PlanActionsPanel({ api }: { api: ReturnType<typeof useActions> }) {
  const { sites } = useEsg();
  const [filter, setFilter] = useState<Filter>("open");
  const [q, setQ] = useState("");
  const siteName = useMemo(
    () => new Map(sites.state.sites.map((s) => [s.id, s.name])),
    [sites.state.sites],
  );

  const counts = useMemo(
    () => ({
      open: api.actions.filter((a) => a.status === "open").length,
      overdue: api.actions.filter((a) => (daysOverdue(a) ?? 0) > 0).length,
      closed: api.actions.filter((a) => a.status !== "open").length,
    }),
    [api.actions],
  );

  const needle = q.trim().toLowerCase();
  const shown = api.actions
    .filter((a) =>
      filter === "open"
        ? a.status === "open"
        : filter === "overdue"
          ? (daysOverdue(a) ?? 0) > 0
          : a.status !== "open",
    )
    .filter(
      (a) =>
        !needle ||
        a.title.toLowerCase().includes(needle) ||
        a.ownerName.toLowerCase().includes(needle) ||
        (siteName.get(a.siteId) ?? "").toLowerCase().includes(needle),
    )
    .sort((a, b) =>
      filter === "closed"
        ? (b.closedAt ?? "").localeCompare(a.closedAt ?? "")
        : a.dueDate.localeCompare(b.dueDate),
    );

  if (api.error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
      >
        <p className="font-medium">Plan actions could not be loaded</p>
        <p className="mt-0.5 text-muted-foreground">{api.error}</p>
        {needsSignIn(api.error) ? (
          <Button size="sm" className="mt-2 h-7" onClick={signInAgain}>
            Sign in again
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="mt-2 h-7" onClick={api.reload}>
            Try again
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            ["open", "Open"],
            ["overdue", "Overdue"],
            ["closed", "Closed"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            aria-pressed={filter === k}
            className={cn(
              "rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors",
              filter === k
                ? "border-primary bg-primary/10 text-primary"
                : "border-border/70 text-muted-foreground hover:bg-muted/40",
              k === "overdue" && counts.overdue > 0 && filter !== k && "text-destructive",
            )}
          >
            {label} <span className="num">{counts[k]}</span>
          </button>
        ))}
        <div className="relative ml-auto w-full sm:w-[240px]">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search action, owner, site"
            aria-label="Search actions"
            className="h-8 pl-7 text-[12.5px]"
          />
        </div>
      </div>

      {api.loading && api.actions.length === 0 ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : shown.length === 0 ? (
        <PanelCard>
          <EmptyState
            icon={ListChecks}
            title={
              api.actions.length === 0
                ? "No plan actions yet"
                : filter === "overdue"
                  ? "Nothing overdue"
                  : "Nothing here"
            }
            hint={
              api.actions.length === 0
                ? "Actions are added in Lifecycle → a site → the ESAP / ESMP step."
                : undefined
            }
          />
        </PanelCard>
      ) : (
        <ul className="space-y-1.5">
          {shown.map((a) => (
            <ActionRow
              key={a.id}
              a={a}
              api={api}
              canReopen={false}
              siteName={siteName.get(a.siteId) ?? "Unknown site"}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
