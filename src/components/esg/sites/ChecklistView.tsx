import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, FileText, RefreshCcw, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import {
  STATUS_META,
  BRANCHES,
  branchLabel,
  complianceTypeLabel,
  groupChecklist,
  isCustomItem,
  outsideRules,
  personName,
  type ComplianceStatus,
  type ComplianceView,
  type SitesState,
} from "@/lib/esg-sites";
import { EmptyState } from "../primitives";

export function StatusPill({
  status,
  className,
}: {
  status: ComplianceStatus;
  className?: string;
}) {
  const meta = STATUS_META[status];
  return (
    <span
      title={meta.hint}
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold",
        className,
      )}
      style={{
        background: `color-mix(in oklab, ${meta.color} 13%, transparent)`,
        color: meta.color,
      }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} aria-hidden />
      {meta.label}
    </span>
  );
}

/** Progress bar coloured by health: red if anything needs action, amber if expiring, else green. */
export function ProgressBar({
  done,
  total,
  tone = "primary",
  className,
}: {
  done: number;
  total: number;
  tone?: "primary" | "danger" | "warning" | "success";
  className?: string;
}) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${pct}% compliant`}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width]",
          tone === "primary" && "bg-primary",
          tone === "danger" && "bg-destructive",
          tone === "warning" && "bg-warning",
          tone === "success" && "bg-success",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** The proof column, in words. */
function proofText(v: ComplianceView): { main: string; sub?: string } {
  if (v.status === "na") return { main: `Not needed: ${v.sc.naReason ?? "—"}` };
  if (v.effective) {
    const ref = v.effective.refNo || v.effective.fileName;
    if (!v.item.hasExpiry || !v.effective.expiryDate) return { main: ref, sub: "Does not expire" };
    const d = v.daysLeft ?? 0;
    const when = fmtDate(v.effective.expiryDate);
    return {
      main: ref,
      sub:
        d < 0
          ? `Expired ${when} · ${Math.abs(d)} days ago`
          : `Expires ${when} · in ${d} day${d === 1 ? "" : "s"}`,
    };
  }
  if (v.latest?.reviewStatus === "pending")
    return { main: `Version ${v.latest.version} uploaded`, sub: "Waiting for the ESG team" };
  if (v.latest?.reviewStatus === "rejected")
    return { main: "Last upload rejected", sub: v.latest.reviewNote };
  if (v.status === "upcoming") return { main: "Not needed until go-live" };
  return { main: "Nothing uploaded yet" };
}

/** A site's (or company's) checklist grouped by branch (Environment / Labour / OH&S /
 * General) › category › sub-category, with progress per category. */
export function ChecklistView({
  views,
  state,
  onOpen,
  emptyTitle = "Nothing to show",
  emptyHint = "Try another filter.",
  showProgress = true,
}: {
  views: ComplianceView[];
  state: SitesState;
  onOpen: (siteComplianceId: string) => void;
  emptyTitle?: string;
  emptyHint?: string;
  /** Off while a status filter is on — per-category counts would only cover the filtered rows. */
  showProgress?: boolean;
}) {
  const groups = groupChecklist(views, state);
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  if (groups.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/70">
        <EmptyState title={emptyTitle} hint={emptyHint} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {groups.map((g, gi) => {
        const isClosed = closed[g.key];
        const newBranch = gi === 0 || groups[gi - 1].branch !== g.branch;
        const hasAction = g.subgroups.some((sg) =>
          sg.rows.some((r) => ["expired", "missing", "rejected"].includes(r.status)),
        );
        return (
          <Fragment key={g.key}>
            {newBranch && (
              <h3 className="flex items-center gap-2 pt-1 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: BRANCHES.find((b) => b.key === g.branch)?.color }}
                />
                {branchLabel(g.branch)}
              </h3>
            )}
            <section className="overflow-hidden rounded-xl border border-border/60 bg-card">
              <button
                type="button"
                onClick={() => setClosed((c) => ({ ...c, [g.key]: !c[g.key] }))}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                aria-expanded={!isClosed}
              >
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                    isClosed && "-rotate-90",
                  )}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">
                  {g.category.name}
                </span>
                {showProgress ? (
                  <>
                    <span className="shrink-0 text-[12px] text-muted-foreground">
                      <span className="num font-medium text-foreground">{g.done}</span> of{" "}
                      <span className="num">{g.total}</span> done
                    </span>
                    <ProgressBar
                      done={g.done}
                      total={g.total}
                      tone={hasAction ? "danger" : g.done === g.total ? "success" : "primary"}
                      className="hidden w-32 shrink-0 sm:block"
                    />
                  </>
                ) : (
                  <span className="num shrink-0 text-[12px] text-muted-foreground">
                    {g.subgroups.reduce((n, sg) => n + sg.rows.length, 0)} shown
                  </span>
                )}
              </button>
              {!isClosed && (
                <div className="border-t border-border/50">
                  {g.subgroups.map((sg) => (
                    <div key={sg.subcategory.id}>
                      <div className="bg-muted/30 px-4 py-1.5 text-[11px] font-semibold text-muted-foreground">
                        {sg.subcategory.name}
                      </div>
                      <ul className="divide-y divide-border/40">
                        {sg.rows.map((v) => {
                          const proof = proofText(v);
                          return (
                            <li key={v.sc.id}>
                              <button
                                type="button"
                                onClick={() => onOpen(v.sc.id)}
                                className={cn(
                                  "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 text-left hover:bg-muted/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 md:grid-cols-[150px_minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_auto]",
                                  v.status === "na" && "opacity-60",
                                )}
                              >
                                {/* status first — what the user scans for */}
                                <span className="order-2 flex flex-col items-end gap-1 md:order-none md:items-start">
                                  <StatusPill status={v.status} />
                                  {v.renewalPending && (
                                    <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-primary">
                                      <RefreshCcw className="h-3 w-3" aria-hidden /> Renewal in
                                      review
                                    </span>
                                  )}
                                </span>
                                <span className="order-1 min-w-0 md:order-none">
                                  <span className="block truncate text-[13px] font-medium">
                                    {v.item.name}
                                    {isCustomItem(v.item) ? (
                                      <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                        Custom · only here
                                      </span>
                                    ) : (
                                      v.sc.applicability === "added_manually" && (
                                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                          Added {v.sc.siteId ? "for this site" : "for this company"}
                                        </span>
                                      )
                                    )}
                                    {v.item.reference && (
                                      <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                        Reference · no expiry
                                      </span>
                                    )}
                                    {outsideRules(v.sc, v.item, state) && (
                                      <span
                                        className="ml-2 rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                                        title="The Setup rules no longer give this item here (it was narrowed, or the type changed). Keep it, or open it and mark it not applicable."
                                      >
                                        Check: no longer in the rules
                                      </span>
                                    )}
                                  </span>
                                  <span className="block truncate text-[11.5px] text-muted-foreground">
                                    {complianceTypeLabel(v.item.complianceType).split(" /")[0]} ·
                                    Issued by {v.item.authority || "—"}
                                  </span>
                                </span>
                                <span className="order-3 col-span-2 min-w-0 text-[12px] md:order-none md:col-span-1">
                                  <span className="flex items-center gap-1.5 truncate">
                                    {v.effective && (
                                      <FileText
                                        className="h-3.5 w-3.5 shrink-0 text-primary"
                                        aria-hidden
                                      />
                                    )}
                                    <span
                                      className={cn(
                                        "truncate",
                                        !v.effective && "text-muted-foreground",
                                      )}
                                    >
                                      {proof.main}
                                    </span>
                                  </span>
                                  {proof.sub && (
                                    <span className="block truncate text-[11.5px] text-muted-foreground">
                                      {proof.sub}
                                    </span>
                                  )}
                                </span>
                                <span className="order-4 hidden min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground md:order-none md:flex">
                                  <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
                                  <span className="truncate">
                                    {v.sc.ownerName || personName(v.sc.ownerId)}
                                  </span>
                                </span>
                                <ChevronRight
                                  className="order-5 hidden h-4 w-4 text-muted-foreground md:order-none md:block"
                                  aria-hidden
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </Fragment>
        );
      })}
    </div>
  );
}
