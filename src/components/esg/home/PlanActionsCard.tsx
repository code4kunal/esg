import { useMemo } from "react";
import { ArrowRight, ListChecks } from "lucide-react";
import { daysOverdue, type PlanAction } from "@/lib/esg-actions";
import { PanelCard } from "../primitives";
import { CardHead, Muted } from "./chart-kit";

const BUCKETS = [
  { key: "overdue", label: "Overdue", color: "var(--color-destructive)" },
  { key: "soon", label: "Due within 30 days", color: "var(--color-warning)" },
  { key: "later", label: "Open, due later", color: "var(--color-primary)" },
  { key: "done", label: "Closed", color: "var(--color-success)" },
  {
    key: "dropped",
    label: "Dropped",
    color: "color-mix(in oklab, var(--color-muted-foreground) 35%, var(--color-card))",
  },
] as const;
type BucketKey = (typeof BUCKETS)[number]["key"];

const fmtDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** ESAP / ESMP plan actions of the scoped sites: status split and the most overdue. */
export function PlanActionsCard({
  actions,
  siteName,
  loading,
  error,
  goto,
}: {
  actions: PlanAction[];
  siteName: (id: string) => string;
  loading: boolean;
  error: string | null;
  goto: (area: string, opts?: { sub?: string }) => void;
}) {
  const { counts, overdue } = useMemo(() => {
    const counts: Record<BucketKey, number> = {
      overdue: 0,
      soon: 0,
      later: 0,
      done: 0,
      dropped: 0,
    };
    const overdue: (PlanAction & { days: number })[] = [];
    for (const a of actions) {
      if (a.status !== "open") {
        counts[a.status]++;
        continue;
      }
      const d = daysOverdue(a) ?? 0;
      if (d > 0) {
        counts.overdue++;
        overdue.push({ ...a, days: d });
      } else if (d >= -30) counts.soon++;
      else counts.later++;
    }
    overdue.sort((x, y) => y.days - x.days);
    return { counts, overdue };
  }, [actions]);
  const total = actions.length;
  const open = counts.overdue + counts.soon + counts.later;

  return (
    <PanelCard>
      <CardHead
        icon={ListChecks}
        title="Plan actions (ESAP / ESMP)"
        right={total ? `${open} open` : undefined}
        onOpen={() => goto("tasks", { sub: "actions" })}
      />
      {error ? (
        <Muted>Plan actions could not be loaded: {error}</Muted>
      ) : loading && !total ? (
        <Muted spin>Loading plan actions…</Muted>
      ) : total === 0 ? (
        <Muted>No plan actions for these sites yet.</Muted>
      ) : (
        <>
          <div className="px-4 py-3">
            <div
              className="flex h-3 gap-[2px] overflow-hidden rounded-full"
              role="img"
              aria-label={BUCKETS.map((b) => `${b.label} ${counts[b.key]}`).join(", ")}
            >
              {BUCKETS.filter((b) => counts[b.key] > 0).map((b) => (
                <span
                  key={b.key}
                  title={`${b.label}: ${counts[b.key]}`}
                  className="h-full"
                  style={{ width: `${(counts[b.key] / total) * 100}%`, background: b.color }}
                />
              ))}
            </div>
            <dl className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
              {BUCKETS.map((b) => (
                <div key={b.key} className="flex items-center gap-1.5 text-[12px]">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-sm"
                    style={{ background: b.color }}
                  />
                  <dt className="text-muted-foreground">{b.label}</dt>
                  <dd className="num ml-auto font-medium">{counts[b.key]}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="border-t border-border/50">
            <p className="px-4 pt-2.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Most overdue
            </p>
            {overdue.length === 0 ? (
              <p className="px-4 pb-3 pt-1 text-[12.5px] text-muted-foreground">Nothing overdue.</p>
            ) : (
              <ul className="divide-y divide-border/40 pb-1">
                {overdue.slice(0, 5).map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => goto("tasks", { sub: "actions" })}
                      className="group flex w-full items-center gap-2.5 px-4 py-1.5 text-left hover:bg-muted/40"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-medium">{a.title}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">
                          {siteName(a.siteId)} · due {fmtDate(a.dueDate)} ·{" "}
                          {a.ownerName || "no owner"}
                        </span>
                      </span>
                      <span className="num shrink-0 text-[12px] font-medium text-destructive">
                        {a.days} day{a.days === 1 ? "" : "s"} late
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </PanelCard>
  );
}
