import { useEffect, useState } from "react";
import { ChevronRight, FileText } from "lucide-react";
import { ESG_DATA_SOURCE, esgApi } from "@/lib/esg-api";
import { fmtDate } from "@/lib/esg-data";
import { RISK_META, stepMeta, type SiteLifecycle, type StepKey } from "@/lib/esg-lifecycle";
import type { Site } from "@/lib/esg-sites";
import { FileLink } from "../FileField";
import { PanelCard, useEsg } from "../primitives";

/** Lifecycle steps that produce a report the site page links to. */
const REPORT_STEPS: StepKey[] = ["screening", "assessment", "action_plan"];

/**
 * The ESDD / ESIA (and screening, ESAP / ESMP) reports live in the Lifecycle,
 * not in the compliance checklist (agreed 2026-11-30). This card shows them on
 * the site page with a View link, so they are found where people look.
 */
export function LifecycleReportsCard({ site }: { site: Site }) {
  const { goto } = useEsg();
  const [data, setData] = useState<SiteLifecycle | null>(null);

  useEffect(() => {
    if (ESG_DATA_SOURCE !== "api") return;
    let live = true;
    esgApi
      .get<SiteLifecycle>(`/sites/${site.id}/lifecycle`)
      .then((d) => live && setData(d))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [site.id]);

  if (!data) return null;
  const type = data.siteTypeKey ?? "brownfield";

  return (
    <PanelCard className="p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">E&amp;S lifecycle reports</h3>
          <p className="text-[11.5px] text-muted-foreground">
            Uploaded in the Lifecycle steps — not part of the compliance checklist.
            {data.riskCategory && (
              <>
                {" "}
                Risk category{" "}
                <b style={{ color: RISK_META[data.riskCategory].color }}>
                  {RISK_META[data.riskCategory].label}
                </b>
                .
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => goto("lifecycle", { sub: `site:${site.id}` })}
          className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
        >
          Open in Lifecycle <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
      <ul className="divide-y divide-border/50 text-[12.5px]">
        {REPORT_STEPS.map((k) => {
          const s = data.steps[k];
          const meta = stepMeta(k, type);
          return (
            <li key={k} className="flex flex-wrap items-center gap-2 py-2">
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{meta.title}</span>
                <span className="block text-[11.5px] text-muted-foreground">
                  {!s
                    ? "Not started"
                    : s.status === "done"
                      ? `Done${s.completedAt ? ` ${fmtDate(s.completedAt.slice(0, 10))}` : ""}${
                          s.completedByName ? ` · ${s.completedByName}` : ""
                        }`
                      : "In progress"}
                  {s?.documentName ? ` · ${s.documentName}` : ""}
                </span>
              </span>
              {s?.hasDocument ? (
                <FileLink path={`/sites/${site.id}/lifecycle/${k}/download`} name="View" />
              ) : (
                <span className="text-[11.5px] text-muted-foreground">No file yet</span>
              )}
            </li>
          );
        })}
      </ul>
    </PanelCard>
  );
}
