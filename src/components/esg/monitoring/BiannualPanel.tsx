import { useState } from "react";
import { CalendarCheck, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/esg-data";
import type { Site } from "@/lib/esg-sites";
import type { UploadedFile } from "@/lib/esg-files";
import type { CheckResult, ChecklistItem, RiskLevel } from "@/lib/esg-site-monitoring";
import {
  ASSURANCE_BRANCHES,
  BIANNUAL_CHECKLISTS,
  RATING_META,
  REVIEW_TYPES,
  branchName,
  halfEnd,
  halfLabel,
  lastClosedHalf,
  useBiannualReviews,
  type AssuranceBranch,
  type BiannualReview,
  type Rating,
} from "@/lib/esg-assurance";
import { FileField, FileLink } from "../FileField";
import { PanelCard } from "../primitives";
import { LoadError } from "./LoadError";

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Biannual monitoring per branch — the six-monthly E&S review of each branch
 * at each site (H1 Apr–Sep, H2 Oct–Mar). The grid shows which half-years are
 * reviewed; a failed check raises a monitoring finding in the risk register.
 */
export function BiannualPanel({
  site,
  sites,
  initialBranch,
}: {
  site: Site | null;
  sites: Site[];
  initialBranch?: string;
}) {
  const api = useBiannualReviews();
  const last = lastClosedHalf();
  const [form, setForm] = useState<{ site: Site; branch: AssuranceBranch } | null>(
    site && ASSURANCE_BRANCHES.some((b) => b.key === initialBranch)
      ? { site, branch: initialBranch as AssuranceBranch }
      : null,
  );
  if (api.error) return <LoadError what="biannual reviews" error={api.error} retry={api.reload} />;
  const shown = site ? [site] : sites;
  const of = (s: string, b: AssuranceBranch) =>
    api.reviews
      .filter((r) => r.siteId === s && r.branch === b)
      .sort((a, b2) => b2.fy - a.fy || b2.half - a.half);

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-muted-foreground">
        Review each branch every six months. Last closed half-year:{" "}
        <b>{halfLabel(last.fy, last.half)}</b> — due by{" "}
        {fmtDate(
          new Date(new Date(halfEnd(last.fy, last.half)).getTime() + 30 * 864e5)
            .toISOString()
            .slice(0, 10),
        )}
        .
      </p>
      <PanelCard>
        <table className="w-full text-[12.5px]">
          <thead className="bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Site</th>
              {ASSURANCE_BRANCHES.map((b) => (
                <th key={b.key} className="px-2 py-2" style={{ color: b.color }}>
                  {b.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id} className="border-t border-border/50 align-top">
                <td className="px-3 py-2 font-medium">{s.name}</td>
                {ASSURANCE_BRANCHES.map((b) => {
                  const rs = of(s.id, b.key);
                  const done = rs.find((r) => r.fy === last.fy && r.half === last.half);
                  const latest = rs[0];
                  return (
                    <td key={b.key} className="px-2 py-2">
                      {latest ? (
                        <span className="block text-[12px]">
                          <b style={{ color: RATING_META[latest.rating].color }}>
                            {RATING_META[latest.rating].label}
                          </b>
                          <span className="block text-[11px] text-muted-foreground">
                            {halfLabel(latest.fy, latest.half).split(" (")[0]} ·{" "}
                            {fmtDate(latest.reviewDate)}
                            {latest.failed ? ` · ${latest.failed} failed` : ""}
                          </span>
                        </span>
                      ) : (
                        <span className="block text-[11.5px] text-muted-foreground">
                          Never reviewed
                        </span>
                      )}
                      {!done && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-1 h-7 text-[11.5px]"
                          onClick={() => setForm({ site: s, branch: b.key })}
                        >
                          Review {halfLabel(last.fy, last.half).split(" (")[0].replace("FY ", "")}
                        </Button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </PanelCard>

      {form && (
        <ReviewForm
          key={`${form.site.id}:${form.branch}`}
          site={form.site}
          branch={form.branch}
          defaultHalf={last}
          api={api}
          onDone={() => setForm(null)}
        />
      )}

      {api.loading && api.reviews.length === 0 ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <ul className="space-y-1.5">
          {api.reviews
            .filter((r) => (site ? r.siteId === site.id : sites.some((s) => s.id === r.siteId)))
            .map((r) => (
              <ReviewRow key={r.id} r={r} siteName={sites.find((s) => s.id === r.siteId)?.name} />
            ))}
        </ul>
      )}
    </div>
  );
}

function ReviewForm({
  site,
  branch,
  defaultHalf,
  api,
  onDone,
}: {
  site: Site;
  branch: AssuranceBranch;
  defaultHalf: { fy: number; half: 1 | 2 };
  api: ReturnType<typeof useBiannualReviews>;
  onDone: () => void;
}) {
  const [half, setHalf] = useState(`${defaultHalf.fy}:${defaultHalf.half}`);
  const [date, setDate] = useState(today());
  const [reviewer, setReviewer] = useState("");
  const [type, setType] = useState<BiannualReview["reviewType"]>("internal");
  const [items, setItems] = useState<(Omit<ChecklistItem, "result"> & { result?: CheckResult })[]>(
    () => BIANNUAL_CHECKLISTS[branch].map((x) => ({ ...x })),
  );
  const [rating, setRating] = useState<Rating | "">("");
  const [summary, setSummary] = useState("");
  const [nextDue, setNextDue] = useState("");
  const [report, setReport] = useState<UploadedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, p: Partial<ChecklistItem>) =>
    setItems((xs) => xs.map((x) => (x.key === k ? { ...x, ...p } : x)));
  const unanswered = items.filter((x) => !x.result).length;
  const incomplete = items.filter(
    (x) => x.result === "no" && (!x.risk || !x.remark?.trim()),
  ).length;
  // everything still needed before the review can be recorded, said plainly
  const missing = [
    !reviewer.trim() && "enter the reviewer",
    !rating && "choose the overall rating",
    unanswered > 0 && `answer ${unanswered} check(s)`,
    incomplete > 0 && `add an observation and risk level to ${incomplete} failed check(s)`,
  ].filter(Boolean) as string[];
  const [fy, h] = half.split(":").map(Number) as [number, 1 | 2];
  const halves = [
    { fy: defaultHalf.fy, half: defaultHalf.half },
    defaultHalf.half === 2
      ? { fy: defaultHalf.fy + 1, half: 1 as const }
      : { fy: defaultHalf.fy, half: 2 as const },
    defaultHalf.half === 1
      ? { fy: defaultHalf.fy - 1, half: 2 as const }
      : { fy: defaultHalf.fy, half: 1 as const },
  ];
  const sel = "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]";

  return (
    <PanelCard className="space-y-3 p-4">
      <h3 className="text-[13.5px] font-semibold">
        Biannual review · {branchName(branch)} · {site.name}
      </h3>
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label className="text-[12px]">Half-year</Label>
          <select className={sel} value={half} onChange={(e) => setHalf(e.target.value)}>
            {halves.map((x) => (
              <option key={`${x.fy}:${x.half}`} value={`${x.fy}:${x.half}`}>
                {halfLabel(x.fy, x.half)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-[12px]">Review date</Label>
          <Input
            type="date"
            max={today()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px]">Reviewer</Label>
          <Input
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
            placeholder="Name & designation"
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[12px]">Type</Label>
          <select
            className={sel}
            value={type}
            onChange={(e) => setType(e.target.value as BiannualReview["reviewType"])}
          >
            {REVIEW_TYPES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-[12px]"
          onClick={() => setItems((xs) => xs.map((x) => (x.result ? x : { ...x, result: "yes" })))}
        >
          Mark unanswered as Yes
        </Button>
      </div>
      <ul className="divide-y divide-border/50 rounded-lg border border-border/60">
        {items.map((x) => (
          <li key={x.key} className="px-3 py-2 text-[12.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1">{x.label}</span>
              <span className="inline-flex overflow-hidden rounded-md border border-border/70">
                {(["yes", "no", "na"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => set(x.key, { result: r })}
                    aria-pressed={x.result === r}
                    className={cn(
                      "px-2.5 py-1 text-[11.5px] font-medium",
                      x.result === r
                        ? r === "no"
                          ? "bg-destructive/15 text-destructive"
                          : r === "yes"
                            ? "bg-success/15 text-success"
                            : "bg-muted"
                        : "text-muted-foreground hover:bg-muted/40",
                    )}
                  >
                    {r === "na" ? "N/A" : r === "yes" ? "Yes" : "No"}
                  </button>
                ))}
              </span>
            </div>
            {x.result === "no" && (
              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_130px]">
                <Input
                  value={x.remark ?? ""}
                  onChange={(e) => set(x.key, { remark: e.target.value })}
                  placeholder="Observation"
                  aria-label={`Observation for ${x.label}`}
                  className="h-8 text-[12.5px]"
                />
                <select
                  value={x.risk ?? ""}
                  onChange={(e) => set(x.key, { risk: (e.target.value || undefined) as RiskLevel })}
                  aria-label={`Risk level for ${x.label}`}
                  className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
                >
                  <option value="">Risk level…</option>
                  <option value="low">Low (score 4)</option>
                  <option value="medium">Medium (score 9)</option>
                  <option value="high">High (score 16)</option>
                </select>
                <Input
                  value={x.correctiveAction ?? ""}
                  onChange={(e) => set(x.key, { correctiveAction: e.target.value })}
                  placeholder="Corrective action required"
                  aria-label={`Corrective action for ${x.label}`}
                  className="h-8 text-[12.5px] sm:col-span-2"
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label className="text-[12px]">Overall rating</Label>
          <select
            className={sel}
            value={rating}
            onChange={(e) => setRating(e.target.value as Rating)}
          >
            <option value="">Choose…</option>
            {(Object.keys(RATING_META) as Rating[]).map((k) => (
              <option key={k} value={k}>
                {RATING_META[k].label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-[12px]">Next review due</Label>
          <Input
            type="date"
            value={nextDue}
            onChange={(e) => setNextDue(e.target.value)}
            className="h-8 text-[12.5px]"
          />
        </div>
        <div className="flex items-end">
          <FileField value={report} onChange={setReport} label="Attach review report" />
        </div>
      </div>
      <Textarea
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        rows={2}
        placeholder="Summary of the review"
        aria-label="Summary"
        className="text-[12.5px]"
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-[11.5px] text-muted-foreground">
          {missing.length > 0 ? (
            <span className="text-warning">To record: {missing.join(" · ")}</span>
          ) : (
            `${items.filter((x) => x.result === "no").length} failed — each goes to the risk register`
          )}
        </span>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || missing.length > 0}
          onClick={async () => {
            setBusy(true);
            try {
              await api.add(site.id, {
                branch,
                fy,
                half: h,
                reviewDate: date,
                reviewer: reviewer.trim(),
                reviewType: type,
                checklist: items.map((x) => ({ ...x, result: x.result! })),
                rating: rating as Rating,
                summary: summary.trim() || undefined,
                nextDue: nextDue || undefined,
                report,
              });
              toast.success("Biannual review recorded");
              onDone();
            } catch (e) {
              toast.error("Could not save", {
                description: e instanceof Error ? e.message : String(e),
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Record review
        </Button>
      </div>
    </PanelCard>
  );
}

function ReviewRow({ r, siteName }: { r: BiannualReview; siteName?: string }) {
  const [open, setOpen] = useState(false);
  const failed = r.checklist.filter((x) => x.result === "no");
  return (
    <li className="rounded-lg border border-border/60 bg-card text-[12.5px]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-muted/20"
      >
        <span className="flex items-center gap-1.5 font-medium">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <CalendarCheck className="h-3.5 w-3.5 text-muted-foreground" />
          {branchName(r.branch)} · {halfLabel(r.fy, r.half)}
          {siteName ? ` · ${siteName}` : ""}
        </span>
        <span className="flex gap-3 text-[12px]">
          <span style={{ color: RATING_META[r.rating].color }} className="font-semibold">
            {RATING_META[r.rating].label}
          </span>
          <span className="text-muted-foreground">
            {r.passRate != null ? `${r.passRate}% passed` : ""} · {fmtDate(r.reviewDate)} ·{" "}
            {r.reviewer}
          </span>
        </span>
      </button>
      {open && (
        <div className="space-y-1.5 border-t border-border/50 px-3 py-2">
          {failed.length ? (
            failed.map((x) => (
              <p key={x.key}>
                <b>{x.label}</b>{" "}
                <span className="text-[11px] uppercase text-destructive">{x.risk}</span>
                <span className="block text-muted-foreground">
                  {x.remark}
                  {x.correctiveAction ? ` → ${x.correctiveAction}` : ""}
                </span>
              </p>
            ))
          ) : (
            <p className="text-muted-foreground">Every check passed or not applicable.</p>
          )}
          {r.summary && <p>{r.summary}</p>}
          {r.nextDue && (
            <p className="text-muted-foreground">Next review due {fmtDate(r.nextDue)}</p>
          )}
          {r.hasReport && (
            <FileLink path={`/biannual-reviews/${r.id}/report`} name={r.reportName} />
          )}
        </div>
      )}
    </li>
  );
}
