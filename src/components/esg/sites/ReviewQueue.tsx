import { useMemo } from "react";
import { ChevronRight, FileText, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import {
  daysSince,
  docTypeLabel,
  entityName,
  personName,
  type ComplianceDocument,
} from "@/lib/esg-sites";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { useActor } from "./ComplianceDrawer";

export type ReviewRow = {
  doc: ComplianceDocument;
  scId: string;
  /** The site, or null for a company-level compliance. */
  siteId: string | null;
  itemName: string;
  where: string;
  waitingDays: number;
};

/** Every live document version waiting for verification, oldest first. */
export function useReviewQueue(): ReviewRow[] {
  const { sites } = useEsg();
  const { state } = sites;
  return useMemo(() => {
    const rows: ReviewRow[] = [];
    for (const doc of state.documents) {
      if (doc.reviewStatus !== "pending" || doc.withdrawn) continue;
      const sc = state.siteCompliances.find((x) => x.id === doc.siteComplianceId);
      if (!sc) continue;
      const item = state.items.find((i) => i.id === sc.itemId);
      const site = sc.siteId ? state.sites.find((s) => s.id === sc.siteId) : undefined;
      rows.push({
        doc,
        scId: sc.id,
        siteId: sc.siteId ?? null,
        itemName: item?.name ?? "Unknown legal item",
        where: site ? site.name : `${entityName(sc.entityId)} (company)`,
        waitingDays: Math.max(0, daysSince(doc.uploadedAt)),
      });
    }
    return rows.sort((a, b) => b.waitingDays - a.waitingDays);
  }, [state]);
}

export function ReviewQueue({
  onOpen,
  rows: given,
}: {
  onOpen: (scId: string) => void;
  /** Rows to show (e.g. narrowed by the ESG filter); defaults to the whole queue. */
  rows?: ReviewRow[];
}) {
  const all = useReviewQueue();
  const rows = given ?? all;
  const actor = useActor();

  return (
    <div className="space-y-4">
      {!actor.canVerify && rows.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-[12px]">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
          <span>
            You can see the queue, but only an approver can verify or reject. For testing, set{" "}
            <strong>Masters → Acting role → Approver</strong>, then come back here.
          </span>
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState
          title="Nothing waiting for review"
          hint="Documents uploaded on any site or company legal item appear here until they are verified or rejected."
        />
      ) : (
        <PanelCard>
          <ul className="divide-y divide-border/40">
            {rows.map((r) => (
              <li key={r.doc.id}>
                <button
                  type="button"
                  onClick={() => onOpen(r.scId)}
                  className="flex w-full items-center gap-4 px-5 py-3 text-left transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60"
                >
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">
                      {r.itemName}{" "}
                      <span className="font-normal text-muted-foreground">· {r.where}</span>
                    </span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      v{r.doc.version} · {docTypeLabel(r.doc.docType)} · {r.doc.fileName}
                      {r.doc.refNo && ` · Ref ${r.doc.refNo}`}
                    </span>
                  </span>
                  <span className="hidden shrink-0 text-right text-[11.5px] text-muted-foreground sm:block">
                    {r.doc.uploadedBy === actor.id && !actor.canReviewOwn
                      ? "You — someone else reviews"
                      : r.doc.uploadedByName || personName(r.doc.uploadedBy)}
                    <span className="block">{fmtDate(r.doc.uploadedAt.slice(0, 10))}</span>
                  </span>
                  <span
                    className={cn(
                      "num w-[72px] shrink-0 text-right text-[11.5px] font-medium",
                      r.waitingDays > 7 ? "text-warning" : "text-muted-foreground",
                    )}
                  >
                    {r.waitingDays === 0 ? "today" : `${r.waitingDays}d waiting`}
                  </span>
                  <span className="flex shrink-0 items-center text-[12px] font-medium text-primary">
                    {actor.canVerify && (r.doc.uploadedBy !== actor.id || actor.canReviewOwn)
                      ? r.doc.checkedAt
                        ? "Accept / reject"
                        : "Review"
                      : "Open"}
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </PanelCard>
      )}
    </div>
  );
}
