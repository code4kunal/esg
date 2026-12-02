import { useMemo, useState } from "react";
import { Loader2, Search, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import { PS_AREAS, useFindings, type PsArea } from "@/lib/esg-findings";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { FindingRow } from "./FindingsList";

type Filter = "open" | "unanswered" | "closed" | "adequate";

/**
 * Risk register — every red flag, risk, impact and gap across sites, highest
 * score first (flow points 3, 4A-2/4B-2, 4B-3). Findings are added in each
 * site's screening / assessment step; here they are reviewed and closed.
 */
export function RiskRegisterPanel({ onChanged }: { onChanged?: () => void }) {
  const { sites } = useEsg();
  const api = useFindings(null);
  const [filter, setFilter] = useState<Filter>("open");
  const [ps, setPs] = useState<PsArea | "all">("all");
  const [q, setQ] = useState("");
  const siteName = useMemo(
    () => new Map(sites.state.sites.map((s) => [s.id, s.name])),
    [sites.state.sites],
  );

  const isOpenGap = (f: (typeof api.findings)[number]) => f.result === "gap" && f.status === "open";
  const counts = {
    open: api.findings.filter(isOpenGap).length,
    unanswered: api.findings.filter((f) => isOpenGap(f) && f.actions.total === 0).length,
    closed: api.findings.filter((f) => f.result === "gap" && f.status === "closed").length,
    adequate: api.findings.filter((f) => f.result === "adequate").length,
  };
  const needle = q.trim().toLowerCase();
  const shown = api.findings
    .filter((f) =>
      filter === "open"
        ? isOpenGap(f)
        : filter === "unanswered"
          ? isOpenGap(f) && f.actions.total === 0
          : filter === "closed"
            ? f.result === "gap" && f.status === "closed"
            : f.result === "adequate",
    )
    .filter((f) => ps === "all" || f.psArea === ps)
    .filter(
      (f) =>
        !needle ||
        f.title.toLowerCase().includes(needle) ||
        (siteName.get(f.siteId) ?? "").toLowerCase().includes(needle),
    );

  if (api.error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
      >
        <p className="font-medium">The risk register could not be loaded</p>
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
            ["open", "Open gaps"],
            ["unanswered", "No action yet"],
            ["closed", "Closed"],
            ["adequate", "Checked — adequate"],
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
              k === "unanswered" && counts.unanswered > 0 && filter !== k && "text-destructive",
            )}
          >
            {label} <span className="num">{counts[k]}</span>
          </button>
        ))}
        <select
          value={ps}
          onChange={(e) => setPs(e.target.value as PsArea | "all")}
          aria-label="IFC Performance Standard"
          className="h-8 rounded-md border border-input bg-background px-2 text-[12.5px]"
        >
          <option value="all">All IFC PS areas</option>
          {PS_AREAS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
        <div className="relative ml-auto w-full sm:w-[220px]">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search finding or site"
            aria-label="Search findings"
            className="h-8 pl-7 text-[12.5px]"
          />
        </div>
      </div>

      {api.loading && api.findings.length === 0 ? (
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : shown.length === 0 ? (
        <PanelCard>
          <EmptyState
            icon={ShieldAlert}
            title={api.findings.length ? "Nothing here" : "No findings recorded yet"}
            hint={
              api.findings.length
                ? undefined
                : "Findings are recorded in each site's screening and ESDD / ESIA step (Flow & sites → a site)."
            }
          />
        </PanelCard>
      ) : (
        <ul className="space-y-1.5">
          {shown.map((f) => (
            <FindingRow
              key={f.id}
              f={f}
              api={api}
              siteName={siteName.get(f.siteId) ?? "Unknown site"}
              onChanged={onChanged}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
