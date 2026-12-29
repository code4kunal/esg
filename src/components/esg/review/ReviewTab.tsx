import { useMemo, useState } from "react";
import { Can } from "../primitives";
import { CheckCircle2, Loader2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import { Textarea } from "@/components/ui/textarea";
import { daysSince } from "@/lib/esg-sites";
import { isFiltered } from "@/lib/esg-filter";
import { periodLabel, useMonthlyReviewQueue, type MonthlyEntry } from "@/lib/esg-monthly";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { Segmented } from "../Segmented";
import { SHOW_MONTHLY_DATA } from "@/lib/esg-modules";
import { ComplianceDrawer } from "../sites/ComplianceDrawer";
import { ReviewQueue, useReviewQueue } from "../sites/ReviewQueue";

/**
 * Review (plan Phase 4.1): one place to check what others submitted.
 * Documents: mark reviewed, then accept / reject (same person may do both,
 * the uploader only if Admin; 2026-12-29). Monthly data, one step by default:
 * approve / return. Maker-checker (always on): the person who submitted a
 * month cannot approve it — a second person must.
 */
type ReviewView = "documents" | "monthly";

export function ReviewTab() {
  const { sites, filter, scopedSites } = useEsg();
  // The queue follows the ESG filter bar: only sites in scope; company-level
  // documents (no site) only when no project / site is chosen.
  const inScope = useMemo(() => new Set(scopedSites.map((s) => s.id)), [scopedSites]);
  const narrowed = isFiltered(filter);
  const allDocs = useReviewQueue();
  const docs = useMemo(
    () => allDocs.filter((r) => (r.siteId ? inScope.has(r.siteId) : !narrowed)),
    [allDocs, inScope, narrowed],
  );
  // Monthly data comes from the ESG Data Portal (always on now).
  const allMonthly = useMonthlyReviewQueue(true);
  const monthly = {
    ...allMonthly,
    entries: allMonthly.entries.filter((e) => inScope.has(e.siteId)),
  };
  const noSites = !sites.loading && scopedSites.length === 0;
  const [view, setView] = useState<ReviewView>("documents");
  const [openSc, setOpenSc] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">Review</h2>
          <p className="text-[12px] text-muted-foreground">
            {view === "documents"
              ? "Uploaded legal documents, longest waiting first. Mark each one reviewed, then accept or reject it."
              : "Monthly data submitted in the ESG Data Portal, waiting for review / approval. Only approved months count in reports."}
          </p>
        </div>
        {
          <Segmented<ReviewView>
            ariaLabel="What to review"
            value={view}
            onChange={setView}
            options={[
              {
                key: "documents",
                label: docs.length ? `Documents (${docs.length})` : "Documents",
              },
              {
                key: "monthly",
                label: monthly.entries.length
                  ? `Monthly data (${monthly.entries.length})`
                  : "Monthly data",
              },
            ]}
          />
        }
      </div>

      {noSites && narrowed ? (
        <p className="text-[12.5px] text-muted-foreground">
          No active sites in the chosen project / sites. Change the filter above.
        </p>
      ) : view === "documents" ? (
        <ReviewQueue onOpen={setOpenSc} rows={docs} />
      ) : (
        <MonthlyReview queue={monthly} />
      )}
      <ComplianceDrawer siteComplianceId={openSc} onClose={() => setOpenSc(null)} />
    </div>
  );
}

function MonthlyReview({ queue }: { queue: ReturnType<typeof useMonthlyReviewQueue> }) {
  const { sites, goto } = useEsg();
  const siteName = useMemo(
    () => new Map(sites.state.sites.map((s) => [s.id, s.name])),
    [sites.state.sites],
  );

  if (queue.error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
      >
        <p className="font-medium">The approval queue could not be loaded</p>
        <p className="mt-0.5 text-muted-foreground">{queue.error}</p>
        {needsSignIn(queue.error) ? (
          <Button size="sm" className="mt-2 h-7" onClick={signInAgain}>
            Sign in again
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="mt-2 h-7" onClick={queue.reload}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  if (queue.loading && queue.entries.length === 0) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (queue.entries.length === 0) {
    return (
      <PanelCard>
        <EmptyState
          icon={CheckCircle2}
          title="Nothing waiting for approval"
          hint="Months submitted in the Data portal appear here."
        />
      </PanelCard>
    );
  }
  return (
    <PanelCard>
      <ul className="divide-y divide-border/50">
        {queue.entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[12.5px]">
            <span className="min-w-0 flex-1">
              <b>{siteName.get(e.siteId) ?? "Unknown site"}</b> · {periodLabel(e.period)}
              <span className="block text-[11.5px] text-muted-foreground">
                {(e.status as string) === "reviewed"
                  ? `Reviewed${e.reviewedByName ? ` by ${e.reviewedByName}` : ""} — waiting for the approver`
                  : `Submitted${e.submittedByName ? ` by ${e.submittedByName}` : ""}${
                      e.submittedAt ? ` · ${daysSince(e.submittedAt.slice(0, 10))} days ago` : ""
                    }`}
              </span>
            </span>
            <Button
              size="sm"
              className="h-7"
              onClick={() => goto("portal", { sub: `${e.period}:${e.siteId}` })}
            >
              Review in Data portal
            </Button>
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}

function MonthlyReviewCard({
  entry,
  site,
  indicators,
  onApprove,
  onReturn,
}: {
  entry: MonthlyEntry;
  site: string;
  indicators: { id: string; name: string; unit: string }[];
  onApprove: () => Promise<MonthlyEntry>;
  onReturn: (reason: string) => Promise<MonthlyEntry>;
}) {
  const [busy, setBusy] = useState<null | "approve" | "return">(null);
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const waiting = entry.submittedAt ? Math.max(0, daysSince(entry.submittedAt)) : 0;
  const { access } = useEsg();
  // maker-checker: the submitter cannot approve their own month (an Admin may)
  const mine = !!access.me && access.role !== "admin" && entry.submittedBy === access.me;

  const run = async (kind: "approve" | "return") => {
    setBusy(kind);
    try {
      const r = kind === "approve" ? await onApprove() : await onReturn(reason.trim());
      toast.success(
        kind === "approve"
          ? `${site} · ${periodLabel(entry.period)} approved`
          : `${site} · ${periodLabel(entry.period)} returned`,
        { description: r.selfApproved ? "Recorded as self-approved." : undefined },
      );
    } catch (err) {
      toast.error(kind === "approve" ? "Could not approve" : "Could not return", {
        description: err instanceof Error ? err.message : String(err),
      });
      setBusy(null);
    }
  };

  return (
    <PanelCard>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 px-4 py-3">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold">
            {site} · {periodLabel(entry.period)}
          </div>
          <div className="text-[12px] text-muted-foreground">
            Submitted
            {mine
              ? " by you — someone else must approve it"
              : entry.submittedByName
                ? ` by ${entry.submittedByName}`
                : ""}
            {entry.submittedAt
              ? ` · waiting ${waiting === 0 ? "since today" : `${waiting} day${waiting === 1 ? "" : "s"}`}`
              : ""}
          </div>
        </div>
        {!returning && (
          <div className="flex gap-2">
            <Can perm="data.review">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReturning(true)}
                disabled={!!busy}
              >
                <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Return
              </Button>
            </Can>
            <Can perm="data.approve">
              <Button
                size="sm"
                onClick={() => run("approve")}
                disabled={!!busy || mine}
                title={mine ? "You submitted this month — someone else must approve it" : undefined}
              >
                {busy === "approve" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                )}
                Approve
              </Button>
            </Can>
          </div>
        )}
      </div>
      <dl className="grid gap-x-6 gap-y-2 px-4 py-3 sm:grid-cols-2 lg:grid-cols-3">
        {indicators.map((i) => (
          <div key={i.id} className="flex items-baseline justify-between gap-3 text-[12.5px]">
            <dt className="truncate text-muted-foreground">{i.name}</dt>
            <dd className="num shrink-0 font-medium">
              {entry.values[i.id] != null
                ? `${entry.values[i.id]!.toLocaleString("en-IN")} ${i.unit}`
                : "—"}
            </dd>
          </div>
        ))}
      </dl>
      {entry.notes && (
        <p className="border-t border-border/40 px-4 py-2 text-[12px] text-muted-foreground">
          Note: {entry.notes}
        </p>
      )}
      {returning && (
        <div className="space-y-2 border-t border-border/50 px-4 py-3">
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            autoFocus
            aria-label="Why does it need correcting?"
            placeholder="Why does it need correcting? e.g. Diesel looks too high — check the DG log"
            className="text-[12.5px]"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setReturning(false)} disabled={!!busy}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => run("return")}
              disabled={!reason.trim() || !!busy}
            >
              {busy === "return" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Return for correction
            </Button>
          </div>
        </div>
      )}
    </PanelCard>
  );
}
