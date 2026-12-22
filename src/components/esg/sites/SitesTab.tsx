import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronRight,
  HardHat,
  MapPin,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { needsSignIn, signInAgain } from "@/lib/esg-api";
import { fmtDate } from "@/lib/esg-data";
import {
  ACTION_STATUSES,
  STATUS_META,
  allTeamRoles,
  applicableItems,
  countStatuses,
  companiesInEsg,
  companyLabel,
  companyTypeOf,
  companyTypesOf,
  personName,
  type ComplianceStatus,
  type ComplianceView,
  type Site,
  type SiteStage,
  type TeamRoleDef,
} from "@/lib/esg-sites";
import { EmptyState, PanelCard, useEsg } from "../primitives";
import { Segmented } from "../Segmented";
import { ChecklistView, ProgressBar } from "./ChecklistView";
import { ComplianceDrawer, useActor } from "./ComplianceDrawer";
import { OnboardSiteWizard } from "./OnboardSiteWizard";
import { LifecycleReportsCard } from "./LifecycleReportsCard";
import { AddDocumentDialog } from "./AddDocumentDialog";
import { PersonPicker } from "./PersonPicker";

type View = "sites" | "company";

const ATTENTION: ComplianceStatus[] = ["expired", "missing", "rejected", "expiring", "review"];

/** `initialSiteId` (?sub=<site id>) opens that site's checklist — used by the
 * Lifecycle site view's Permits / Compliance boxes. */
export function SitesTab({ initialSiteId }: { initialSiteId?: string } = {}) {
  const { sites } = useEsg();
  const actor = useActor();
  const [view, setView] = useState<View>("sites");
  const [selected, setSelected] = useState<string | null>(initialSiteId ?? null);
  const [onboarding, setOnboarding] = useState(false);
  const [openSc, setOpenSc] = useState<string | null>(null);

  const site = selected ? sites.state.sites.find((s) => s.id === selected) : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented<View>
          ariaLabel="Sites and legal view"
          value={view}
          onChange={(v) => {
            setView(v);
            setSelected(null);
          }}
          options={[
            { key: "sites", label: "Sites" },
            { key: "company", label: "Company legal items" },
          ]}
        />
        {view === "sites" && actor.canAddSite && (
          <Button onClick={() => setOnboarding(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> Add site
          </Button>
        )}
      </div>

      <DataSourceNotice />

      {view === "sites" &&
        (site ? (
          <SiteDetail site={site} onBack={() => setSelected(null)} onOpen={setOpenSc} />
        ) : (
          <SiteList
            onSelect={setSelected}
            onAdd={actor.canAddSite ? () => setOnboarding(true) : undefined}
          />
        ))}
      {view === "company" && <CompanyCompliances onOpen={setOpenSc} />}

      <OnboardSiteWizard
        open={onboarding}
        onOpenChange={setOnboarding}
        onCreated={(id) => setSelected(id)}
      />
      <ComplianceDrawer siteComplianceId={openSc} onClose={() => setOpenSc(null)} />
    </div>
  );
}

/** Tells the user when they are NOT looking at ESG backend data. */
export function DataSourceNotice() {
  const { sites } = useEsg();
  if (sites.source === "api" && sites.loading) {
    return <p className="text-[12px] text-muted-foreground">Loading sites from the ESG backend…</p>;
  }
  if (!sites.error) return null;
  return (
    <div
      role="status"
      className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px]"
    >
      <p className="font-medium text-foreground">ESG could not load your sites</p>
      <p className="mt-0.5 text-muted-foreground">
        {needsSignIn(sites.error)
          ? "Your sign-in has expired, so ESG could not load your sites."
          : sites.error}
      </p>
      {needsSignIn(sites.error) && (
        <Button size="sm" className="mt-2 h-7" onClick={signInAgain}>
          Sign in again
        </Button>
      )}
    </div>
  );
}

type Health = "action" | "soon" | "good";

/** One word for a checklist's state — drives colours everywhere. */
function healthOf(c: ReturnType<typeof countStatuses>): Health {
  if (c.expired + c.missing + c.rejected > 0) return "action";
  if (c.expiring > 0) return "soon";
  return "good";
}
const HEALTH_TONE = { action: "danger", soon: "warning", good: "success" } as const;
const pct = (c: ReturnType<typeof countStatuses>) =>
  c.total ? Math.round((c.done / c.total) * 100) : 0;

/** Plain-words status line: "● 1 expired · ● 11 not uploaded" or "All in order". */
function StatusCounts({ counts }: { counts: ReturnType<typeof countStatuses> }) {
  const shown = ATTENTION.filter((s) => counts[s] > 0);
  if (shown.length === 0) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-success">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> All in order
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
      {shown.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5" title={STATUS_META[s].hint}>
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: STATUS_META[s].color }}
            aria-hidden
          />
          <span className="num font-semibold">{counts[s]}</span>
          <span className="text-muted-foreground">{STATUS_META[s].label.toLowerCase()}</span>
        </span>
      ))}
    </span>
  );
}

function TypeChip({ siteTypeId, also = [] }: { siteTypeId: string; also?: string[] }) {
  const { sites } = useEsg();
  const t = sites.state.siteTypes.find((x) => x.id === siteTypeId);
  if (also.length > 0) {
    const labels = [siteTypeId, ...also].map(
      (id) => sites.state.siteTypes.find((x) => x.id === id)?.label ?? id,
    );
    return (
      <span
        title={`Main path: ${t?.assessmentPath || t?.label || ""}`}
        className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary"
      >
        {labels.join(" + ")}
      </span>
    );
  }
  const key = t?.key ?? siteTypeId; // API ids are uuids; the key says which type it is
  return (
    <span
      title={t?.assessmentPath || t?.description}
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-semibold",
        key === "greenfield"
          ? "bg-success/12 text-success"
          : key === "brownfield"
            ? "bg-warning/12 text-warning"
            : "bg-muted text-muted-foreground",
      )}
    >
      {t?.label ?? siteTypeId}
    </span>
  );
}

function StageBadge({ site }: { site: Site }) {
  return site.stage === "operational" ? (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
      <span className="h-2 w-2 rounded-full bg-success" aria-hidden /> Running
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
      <HardHat className="h-3.5 w-3.5 text-warning" aria-hidden />
      Under construction
      {site.codDate && <> · go-live {fmtDate(site.codDate)}</>}
    </span>
  );
}

/** "Company › Project", without repeating a name that is the same at both levels. */
function companyProject(state: Parameters<typeof companyLabel>[0], s: Site) {
  const company = companyLabel(state, s.entityId);
  return [company, s.projectName && s.projectName !== company ? s.projectName : undefined]
    .filter(Boolean)
    .join(" › ");
}

/** Totals across every active site — the first thing on the Sites screen. */
function SitesSummary() {
  const { sites } = useEsg();
  const active = sites.state.sites.filter((s) => s.active);
  const all = countStatuses(active.flatMap((s) => sites.siteViews(s.id)));
  const needAction = all.expired + all.missing + all.rejected;
  const tiles = [
    {
      label: "Sites in ESG",
      value: String(active.length),
      hint: `${active.filter((s) => s.stage === "operational").length} running`,
      tone: "text-foreground",
    },
    {
      label: "Compliant",
      value: `${pct(all)}%`,
      hint: `${all.done} of ${all.total} in order`,
      tone: "text-foreground",
    },
    {
      label: "Need action",
      value: String(needAction),
      hint: "expired, not uploaded or rejected",
      tone: needAction ? "text-destructive" : "text-success",
    },
    {
      label: "Expiring soon",
      value: String(all.expiring),
      hint: "inside the reminder window",
      tone: all.expiring ? "text-warning" : "text-foreground",
    },
    {
      label: "Waiting for review",
      value: String(all.review),
      hint: "uploaded, not yet verified",
      tone: all.review ? "text-primary" : "text-foreground",
    },
  ];
  // One compact strip instead of five tall cards: same numbers, a third of the height.
  return (
    <div className="grid grid-cols-2 divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-card sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
      {tiles.map((t) => (
        <div key={t.label} className="min-w-0 px-4 py-2.5" title={t.hint}>
          <div className="flex items-baseline gap-2">
            <span className={cn("num text-[18px] font-semibold leading-tight", t.tone)}>
              {t.value}
            </span>
            <span className="truncate text-[12px] text-muted-foreground">{t.label}</span>
          </div>
          <div className="truncate text-[11px] text-muted-foreground/80">{t.hint}</div>
        </div>
      ))}
    </div>
  );
}

type ListFilter = "all" | "action" | "good";

function SiteList({ onSelect, onAdd }: { onSelect: (id: string) => void; onAdd?: () => void }) {
  const { sites } = useEsg();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<ListFilter>("all");

  const all = useMemo(
    () =>
      sites.state.sites
        .filter((s) => s.active)
        .map((s) => ({ site: s, counts: countStatuses(sites.siteViews(s.id)) })),
    [sites],
  );
  const attentionCount = all.filter(({ counts }) => healthOf(counts) !== "good").length;

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all
      .filter(({ site }) =>
        !needle
          ? true
          : [
              site.name,
              site.siteopsCode,
              site.location,
              site.projectName,
              companyLabel(sites.state, site.entityId),
            ].some((v) => v?.toLowerCase().includes(needle)),
      )
      .filter(({ counts }) =>
        filter === "all"
          ? true
          : filter === "action"
            ? healthOf(counts) !== "good"
            : healthOf(counts) === "good",
      )
      .sort((a, b) => pct(a.counts) - pct(b.counts) || a.site.name.localeCompare(b.site.name));
  }, [q, filter, all, sites.state]);

  if (!sites.state.sites.some((s) => s.active)) {
    return (
      <PanelCard>
        <EmptyState
          icon={Building2}
          title="No sites in ESG yet"
          hint="Add a site from SiteOps — its legal checklist is created automatically from Setup."
        />
        {onAdd && (
          <div className="flex justify-center pb-8">
            <Button onClick={onAdd}>
              <Plus className="mr-1.5 h-4 w-4" /> Add your first site
            </Button>
          </div>
        )}
      </PanelCard>
    );
  }

  return (
    <div className="space-y-3">
      <SitesSummary />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] max-w-md flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search site, code, company, project or place"
            className="h-9 pl-8 text-[12.5px]"
            aria-label="Search sites"
          />
        </div>
        <Segmented<ListFilter>
          ariaLabel="Filter sites"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { key: "all", label: `All ${all.length}` },
            { key: "action", label: `Needs attention ${attentionCount}` },
            { key: "good", label: `All good ${all.length - attentionCount}` },
          ]}
        />
        <span className="ml-auto text-[12px] text-muted-foreground">
          {rows.length === all.length
            ? `${all.length} site${all.length === 1 ? "" : "s"}`
            : `${rows.length} of ${all.length} sites`}{" "}
          · worst first
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70">
          <EmptyState title="No sites match" hint="Try another search or filter." />
        </div>
      ) : (
        // A dense table: one ~48px row per site instead of a ~170px card,
        // so a whole portfolio fits on one screen and columns can be scanned.
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          <div
            className={cn(
              SITE_GRID,
              "border-b border-border/50 bg-muted/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground",
            )}
          >
            <span>Site</span>
            <span className="hidden md:block">Type · stage</span>
            <span className="hidden lg:block">Location</span>
            <span>Compliant</span>
            <span className="hidden sm:block">Open items</span>
            <span aria-hidden />
          </div>
          <ul className="divide-y divide-border/40">
            {rows.map(({ site: s, counts }) => {
              const health = healthOf(counts);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(s.id)}
                    className={cn(
                      SITE_GRID,
                      "group w-full px-4 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          health === "action"
                            ? "bg-destructive"
                            : health === "soon"
                              ? "bg-warning"
                              : "bg-success",
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold">
                          {s.name}
                          {s.siteopsCode && (
                            <span className="num ml-1.5 text-[11px] font-normal text-muted-foreground">
                              {s.siteopsCode}
                            </span>
                          )}
                        </span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">
                          {companyProject(sites.state, s)}
                        </span>
                      </span>
                    </span>
                    <span className="hidden min-w-0 flex-col items-start gap-1 md:flex">
                      <TypeChip siteTypeId={s.siteTypeId} also={s.alsoSiteTypeIds} />
                      <StageBadge site={s} />
                    </span>
                    <span className="hidden min-w-0 items-center gap-1 text-[12px] text-muted-foreground lg:flex">
                      {s.location ? (
                        <>
                          <MapPin className="h-3 w-3 shrink-0" aria-hidden />
                          <span className="truncate">{s.location}</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-baseline justify-between gap-2 text-[12px]">
                        <span className="num font-semibold">{pct(counts)}%</span>
                        <span className="num text-[11px] text-muted-foreground">
                          {counts.done}/{counts.total}
                        </span>
                      </span>
                      <ProgressBar
                        done={counts.done}
                        total={counts.total}
                        tone={HEALTH_TONE[health]}
                        className="mt-1"
                      />
                    </span>
                    <span className="hidden min-w-0 sm:block">
                      <StatusCounts counts={counts} />
                    </span>
                    <ChevronRight
                      className="h-4 w-4 shrink-0 justify-self-end text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Column template shared by the header and every row so they line up. */
const SITE_GRID =
  "grid items-center gap-x-4 grid-cols-[minmax(0,1fr)_110px_16px] sm:grid-cols-[minmax(0,1fr)_120px_minmax(0,1fr)_16px] md:grid-cols-[minmax(0,1.4fr)_150px_120px_minmax(0,1.2fr)_16px] lg:grid-cols-[minmax(0,1.4fr)_150px_minmax(0,1fr)_130px_minmax(0,1.3fr)_16px]";

type RowFilter = "all" | "action" | "expiring" | "review" | "upcoming" | "done";

const ROW_FILTERS: {
  key: Exclude<RowFilter, "all">;
  label: string;
  color: string;
  match: (s: ComplianceStatus) => boolean;
}[] = [
  {
    key: "action",
    label: "Need action",
    color: "var(--color-destructive)",
    match: (s) => ACTION_STATUSES.includes(s),
  },
  {
    key: "expiring",
    label: "Expiring soon",
    color: "var(--color-warning)",
    match: (s) => s === "expiring",
  },
  {
    key: "review",
    label: "Waiting for review",
    color: "var(--color-primary)",
    match: (s) => s === "review",
  },
  {
    key: "upcoming",
    label: "Not due yet",
    color: "var(--color-muted-foreground)",
    match: (s) => s === "upcoming",
  },
  { key: "done", label: "Valid", color: "var(--color-success)", match: (s) => s === "valid" },
];

/** Clickable counts that filter a checklist. */
function StatusTiles({
  views,
  value,
  onChange,
}: {
  views: ComplianceView[];
  value: RowFilter;
  onChange: (f: RowFilter) => void;
}) {
  const tile = (on: boolean, dim: boolean) =>
    cn(
      "rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
      on ? "border-primary/50 bg-primary/5" : "border-border/60 bg-card hover:bg-muted/30",
      dim && !on && "opacity-60",
    );
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <button
        type="button"
        onClick={() => onChange("all")}
        aria-pressed={value === "all"}
        className={tile(value === "all", false)}
      >
        <div className="num text-[18px] font-semibold">
          {views.filter((v) => v.status !== "na").length}
        </div>
        <div className="text-[11.5px] text-muted-foreground">All legal items</div>
      </button>
      {ROW_FILTERS.map((f) => {
        const n = views.filter((v) => f.match(v.status)).length;
        const on = value === f.key;
        return (
          <button
            key={f.key}
            type="button"
            onClick={() => onChange(on ? "all" : f.key)}
            aria-pressed={on}
            className={tile(on, n === 0)}
          >
            <div
              className="num text-[18px] font-semibold"
              style={{ color: n ? f.color : undefined }}
            >
              {n}
            </div>
            <div className="text-[11.5px] text-muted-foreground">{f.label}</div>
          </button>
        );
      })}
    </div>
  );
}

function filterViews(views: ComplianceView[], f: RowFilter) {
  if (f === "all") return views;
  const rule = ROW_FILTERS.find((x) => x.key === f)!;
  return views.filter((v) => rule.match(v.status));
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="truncate text-[12.5px] font-medium">{children}</dd>
    </div>
  );
}

/**
 * The site team under the site header. "Edit team" lets someone with
 * site.edit change who holds each role after onboarding; the checklist rows
 * that person held through the role move to the new person (backend).
 */
function SiteTeam({ site }: { site: Site }) {
  const { sites, access } = useEsg();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const canEdit = access.can("site.edit");
  const roles = allTeamRoles(sites.state).filter((r) => r.active || site.team[r.key]);
  const nameOf = (r: TeamRoleDef) => site.teamNames?.[r.key] || personName(site.team[r.key]);

  const save = (r: TeamRoleDef, person: { id: string; name: string } | null) => {
    setBusy(r.key);
    sites
      .setSiteTeamMember(site.id, r.key, person)
      .catch(() => {})
      .finally(() => setBusy(null));
  };

  return (
    <div className="border-t border-border/50 px-5 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-medium">
          <Users className="h-3.5 w-3.5 text-primary" aria-hidden /> Site team
        </div>
        {canEdit && (
          <Button
            variant={editing ? "secondary" : "ghost"}
            size="sm"
            className="h-7 px-2 text-[12px]"
            onClick={() => setEditing((v) => !v)}
            disabled={busy !== null}
          >
            {editing ? (
              "Done"
            ) : (
              <>
                <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Edit team
              </>
            )}
          </Button>
        )}
      </div>
      {editing && (
        <p className="mb-2.5 text-[11.5px] text-muted-foreground">
          Pick a new person for a role. The legal items the previous person owned through that role
          move to the new person; owners you changed by hand on a legal item stay as they are.
        </p>
      )}
      <dl
        className={cn(
          "grid gap-x-6 gap-y-2",
          editing
            ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
            : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5",
        )}
      >
        {roles.map((r) =>
          editing && r.active ? (
            <div key={r.key} className="min-w-0">
              <dt className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                <label htmlFor={`team-${r.key}`}>
                  {r.label}
                  {(r.required || r.system) && <span className="text-destructive"> *</span>}
                </label>
                {!r.required && !r.system && site.team[r.key] && (
                  <button
                    type="button"
                    onClick={() => save(r, null)}
                    disabled={busy !== null}
                    className="flex h-5 w-5 items-center justify-center rounded hover:bg-destructive/10 hover:text-destructive"
                    aria-label={`Remove ${r.label} from this site's team`}
                    title="Remove from the team"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </dt>
              <dd className={cn(busy === r.key && "pointer-events-none opacity-60")}>
                <PersonPicker
                  id={`team-${r.key}`}
                  siteopsSiteId={site.siteopsId}
                  value={site.team[r.key]}
                  valueName={nameOf(r)}
                  placeholder="Nobody yet — select person"
                  onChange={(p) => save(r, { id: p.id, name: p.name })}
                />
              </dd>
            </div>
          ) : (
            <Fact key={r.key} label={r.label}>
              {nameOf(r) || "—"}
            </Fact>
          ),
        )}
      </dl>
    </div>
  );
}

function SiteDetail({
  site,
  onBack,
  onOpen,
}: {
  site: Site;
  onBack: () => void;
  onOpen: (id: string) => void;
}) {
  const { sites } = useEsg();
  const actor = useActor();
  const views = sites.siteViews(site.id);
  const counts = countStatuses(views);
  const health = healthOf(counts);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const have = useMemo(() => new Set(views.map((v) => v.item.id)), [views]);
  const legal = views.filter((v) => !v.item.reference);
  const reference = views.filter((v) => v.item.reference);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft className="mr-1.5 h-4 w-4" /> All sites
        </Button>
        {actor.canDeleteSite && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDeleting(true)}
            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete site
          </Button>
        )}
      </div>

      <PanelCard>
        <div className="flex flex-wrap items-start justify-between gap-5 px-5 py-4">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[20px] font-semibold tracking-tight">{site.name}</h2>
              <TypeChip siteTypeId={site.siteTypeId} also={site.alsoSiteTypeIds} />
              <StageBadge site={site} />
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <Fact label="Company">{companyLabel(sites.state, site.entityId)}</Fact>
              <Fact label="Project">{site.projectName || "—"}</Fact>
              <Fact label="Location">{site.location || "—"}</Fact>
              <Fact label="SiteOps code">{site.siteopsCode || "—"}</Fact>
              <Fact label="Go-live (COD)">{site.codDate ? fmtDate(site.codDate) : "Not set"}</Fact>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted-foreground">Is it running?</dt>
                <dd>
                  <Select
                    value={site.stage}
                    onValueChange={(x) =>
                      void sites.setSiteStage(site.id, x as SiteStage).catch(() => {})
                    }
                    disabled={!actor.canUpload}
                  >
                    <SelectTrigger className="h-7 w-full text-[12px]" aria-label="Is it running?">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="construction">Not yet — under construction</SelectItem>
                      <SelectItem value="operational">Yes — running</SelectItem>
                    </SelectContent>
                  </Select>
                </dd>
              </div>
            </dl>
          </div>
          <div className="w-full shrink-0 sm:w-[220px]">
            <div className="flex items-baseline justify-between">
              <span className="num text-[28px] font-semibold leading-none">{pct(counts)}%</span>
              <span className="text-[12px] text-muted-foreground">compliant</span>
            </div>
            <ProgressBar
              done={counts.done}
              total={counts.total}
              tone={HEALTH_TONE[health]}
              className="mt-2"
            />
            <div className="mt-1.5 text-[12px] text-muted-foreground">
              {counts.done} of {counts.total} legal items in order
            </div>
          </div>
        </div>
        <SiteTeam site={site} />
      </PanelCard>

      <LifecycleReportsCard site={site} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold tracking-tight">Legal checklist</h3>
          <p className="text-[12px] text-muted-foreground">
            Click a row to upload a document, see its history or mark it not applicable.
          </p>
        </div>
        {actor.canUpload && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add a document to this site
          </Button>
        )}
      </div>

      <StatusTiles views={views} value={filter} onChange={setFilter} />

      <ChecklistView
        views={filterViews(legal, filter)}
        state={sites.state}
        onOpen={onOpen}
        showProgress={filter === "all"}
        emptyTitle={filter === "all" ? "No legal items on this checklist" : "Nothing here"}
        emptyHint={
          filter === "all"
            ? "Add legal items in Setup, or add one to this site."
            : "No legal item has this status right now."
        }
      />

      {actor.canUpload && <SuggestedItems site={site} have={have} />}

      <RelevantDocuments
        views={filterViews(reference, filter)}
        all={reference.length}
        onOpen={onOpen}
        holder="site"
      />

      <AddDocumentDialog
        open={adding}
        onOpenChange={setAdding}
        holder={{ siteId: site.id }}
        holderName={site.name}
        have={have}
      />

      {actor.canDeleteSite && (
        <DeleteSiteDialog
          site={site}
          open={deleting}
          onOpenChange={setDeleting}
          onDeleted={onBack}
        />
      )}
    </div>
  );
}

/** Legal items mapped to the site's type that are not on its checklist yet —
 * left out at onboarding, or added to the library since. One click adds one. */
function SuggestedItems({ site, have }: { site: Site; have: Set<string> }) {
  const { sites } = useEsg();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const missing = useMemo(
    () =>
      applicableItems(sites.state.items, site.siteTypeId, site.alsoSiteTypeIds)
        .filter((i) => !have.has(i.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [sites.state.items, site.siteTypeId, site.alsoSiteTypeIds, have],
  );
  if (missing.length === 0) return null;
  const add = async (id: string, name: string) => {
    setBusy(id);
    try {
      await sites.addManualItem(site.id, id);
      toast.success(`${name} added to the checklist`);
    } catch {
      /* the hook already showed the error */
    } finally {
      setBusy(null);
    }
  };
  return (
    <PanelCard>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left"
        aria-expanded={open}
      >
        <div>
          <div className="text-[13px] font-medium">
            Suggested for this site type, not added yet ({missing.length})
          </div>
          <div className="text-[12px] text-muted-foreground">
            Left out at onboarding or added to the legal list since. Add one when it starts to apply
            to this site.
          </div>
        </div>
        <ChevronRight
          className={cn("h-4 w-4 shrink-0 text-muted-foreground transition", open && "rotate-90")}
        />
      </button>
      {open && (
        <ul className="divide-y divide-border/50 border-t border-border/50">
          {missing.map((it) => (
            <li key={it.id} className="flex items-center justify-between gap-3 px-5 py-2">
              <div className="min-w-0">
                <div className="truncate text-[12.5px]">{it.name}</div>
                {it.authority && (
                  <div className="truncate text-[11px] text-muted-foreground">{it.authority}</div>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="h-7 shrink-0 px-2.5 text-[11.5px]"
                disabled={busy !== null}
                onClick={() => void add(it.id, it.name)}
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> {busy === it.id ? "Adding…" : "Add"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </PanelCard>
  );
}

/** Admin only (site.delete): removes the site and everything recorded under it,
 * so the same SiteOps site can be added again from "Add site". */
function DeleteSiteDialog({
  site,
  open,
  onOpenChange,
  onDeleted,
}: {
  site: Site;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const { sites } = useEsg();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const matches = typed.trim().toLowerCase() === site.name.trim().toLowerCase();

  const close = (o: boolean) => {
    if (busy) return;
    if (!o) setTyped("");
    onOpenChange(o);
  };

  const remove = async () => {
    setBusy(true);
    try {
      await sites.deleteSite(site.id, typed.trim());
      toast.success(`${site.name} deleted`, {
        description: "You can add this SiteOps site again from Add site.",
      });
      setTyped("");
      onOpenChange(false);
      onDeleted();
    } catch {
      // the store already showed the error; keep the dialog open
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Delete {site.name}?</DialogTitle>
          <DialogDescription className="text-[13px]">
            This permanently removes the site from ESG with everything recorded under it: its legal
            checklist and uploaded documents, monthly data, lifecycle, findings, actions, monitoring
            and team. It cannot be undone. Company-level legal items are kept. Afterwards you can
            onboard this SiteOps site again from scratch.
          </DialogDescription>
        </DialogHeader>
        <label className="block space-y-1.5">
          <span className="text-[12px] text-muted-foreground">
            Type <span className="font-semibold text-foreground">{site.name}</span> to confirm
          </span>
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={site.name}
            autoComplete="off"
            aria-label="Site name to confirm"
          />
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void remove()} disabled={!matches || busy}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            {busy ? "Deleting…" : "Delete site"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Relevant documents": reference papers kept on file that never expire
 * (MoA / AoA, incorporation, PAN, GST, lease deed…). Same rows and drawer as
 * the legal checklist, listed on their own so they don't crowd out renewals.
 */
function RelevantDocuments({
  views,
  all,
  onOpen,
  holder,
}: {
  views: ComplianceView[];
  all: number;
  onOpen: (id: string) => void;
  holder: "site" | "company";
}) {
  const { sites } = useEsg();
  if (all === 0) return null;
  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-[15px] font-semibold tracking-tight">Relevant documents</h3>
        <p className="text-[12px] text-muted-foreground">
          Reference papers this {holder} keeps on file — no expiry, no renewal. Upload once; open a
          row to replace it or mark it not applicable.
        </p>
      </div>
      <ChecklistView
        views={views}
        state={sites.state}
        onOpen={onOpen}
        showProgress={false}
        emptyTitle="Nothing here"
        emptyHint="No relevant document has this status right now."
      />
    </div>
  );
}

function CompanyCompliances({ onOpen }: { onOpen: (id: string) => void }) {
  const { sites, access } = useEsg();
  // Holders come from SiteOps: the organisation (Group) and each company with an ESG site.
  const companies = companiesInEsg(sites.state);
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [adding, setAdding] = useState(false);
  const [savingType, setSavingType] = useState(false);
  const entityId = picked && companies.some((c) => c.id === picked) ? picked : companies[0]?.id;
  const views = entityId ? sites.companyViews(entityId) : [];
  const have = new Set(views.map((v) => v.item.id));
  const legal = views.filter((v) => !v.item.reference);
  const reference = views.filter((v) => v.item.reference);
  // Company rows are shared by all its sites: changed only with access to all sites.
  const canEdit = access.can("site.edit");
  const typeId = entityId ? companyTypeOf(sites.state, entityId) : undefined;
  const types = companyTypesOf(sites.state).filter((t) => t.active || t.id === typeId);
  const companyName = companies.find((c) => c.id === entityId)?.name ?? "";

  if (!entityId) {
    return (
      <PanelCard>
        <EmptyState
          icon={Building2}
          title="No companies yet"
          hint="A company's own papers (incorporation, ROC filings…) appear here once one of its sites is added to ESG."
        />
      </PanelCard>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-[15px] font-semibold tracking-tight">Company legal items</h3>
        <p className="text-[12px] text-muted-foreground">
          Papers held once by each legal company rather than by a site — incorporation, MOA/AOA, ROC
          filings. The Group is the parent company in SiteOps.
        </p>
      </div>
      <Segmented<string>
        ariaLabel="Company"
        value={entityId}
        onChange={(id) => {
          setPicked(id);
          setFilter("all");
        }}
        options={companies.map((c) => ({ key: c.id, label: c.name }))}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <label htmlFor="company-type" className="block text-[11px] text-muted-foreground">
            Company type — decides which company documents it gets
          </label>
          <select
            id="company-type"
            value={typeId ?? ""}
            disabled={!canEdit || savingType}
            onChange={(e) => {
              setSavingType(true);
              sites
                .setCompanyType(entityId, e.target.value)
                .then(() =>
                  toast.success(
                    `${companyName} is now ${types.find((t) => t.id === e.target.value)?.label}`,
                  ),
                )
                .catch(() => {})
                .finally(() => setSavingType(false));
            }}
            className="h-8 min-w-[240px] rounded-md border border-input bg-background px-2 text-[12.5px]"
          >
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add a document to this company
          </Button>
        )}
      </div>
      <StatusTiles views={views} value={filter} onChange={setFilter} />
      <ChecklistView
        views={filterViews(legal, filter)}
        state={sites.state}
        onOpen={onOpen}
        showProgress={filter === "all"}
        emptyTitle={filter === "all" ? "No company legal items yet" : "Nothing here"}
        emptyHint={
          filter === "all"
            ? "Add legal items held by the company in Setup → Legal list."
            : "No legal item has this status right now."
        }
      />
      <RelevantDocuments
        views={filterViews(reference, filter)}
        all={reference.length}
        onOpen={onOpen}
        holder="company"
      />
      <AddDocumentDialog
        open={adding}
        onOpenChange={setAdding}
        holder={{ entityId }}
        holderName={companyName}
        have={have}
      />
    </div>
  );
}
