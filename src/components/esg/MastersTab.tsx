import { useMemo, useState } from "react";
import { BookMarked, CircleHelp, Settings2, UserCog } from "lucide-react";
import { Input } from "@/components/ui/input";
import { GLOSSARY } from "@/lib/esg-data";
import { ROLES, type Role } from "@/lib/esg-policy";
import { A, PanelCard, EmptyState, useEsg } from "./primitives";
import { Segmented } from "./Segmented";
import { GhgMastersPanel } from "./GhgMastersPanel";
import { ComplianceLibraryPanel, SiteTypesPanel } from "./sites/ComplianceLibraryPanel";
import { SHOW_LEGACY_ESG } from "@/lib/esg-modules";
import { SetupTab } from "./setup/SetupTab";

/**
 * Dev-only role switcher. Presents the permission model that gates policy
 * approval, monitoring entry, etc. — this is UI presentation, not enforcement.
 */
function RoleSwitcher() {
  const { role, setRole } = useEsg();
  return (
    <PanelCard>
      <div className="border-b border-border/60 px-5 py-3.5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <UserCog className="h-4 w-4 text-primary" aria-hidden /> Acting role
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            dev
          </span>
        </h3>
        <p className="text-[12px] text-muted-foreground">
          Simulates who is signed in. Gates who may upload, submit, and approve across the module —
          a preview of the permission model, not enforcement.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <Segmented<Role>
          ariaLabel="Acting role"
          size="md"
          value={role}
          onChange={setRole}
          options={ROLES.map((r) => ({ key: r.key, label: r.label }))}
        />
        <span className="text-[11.5px] text-muted-foreground">
          {ROLES.find((r) => r.key === role)?.blurb}
        </span>
      </div>
    </PanelCard>
  );
}

/** Masters: the configurable substrate — compliance library, site types, GHG factors, glossary. */
export function MastersTab() {
  const [q, setQ] = useState("");
  const terms = useMemo(
    () =>
      Object.entries(GLOSSARY)
        .filter(([k, v]) => (k + v.full + (v.note ?? "")).toLowerCase().includes(q.toLowerCase()))
        .sort(([a], [b]) => a.localeCompare(b)),
    [q],
  );

  const glossary = (
    <PanelCard>
      <div className="border-b border-border/60 px-5 py-3.5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
          <BookMarked className="h-4 w-4 text-primary" aria-hidden /> Acronym glossary
        </h3>
        <p className="text-[12px] text-muted-foreground">
          One definition source feeds every dotted-underline popover across the module — defined
          once, reused everywhere.
        </p>
      </div>
      <div className="border-b border-border/40 px-5 py-3">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search terms…"
          className="h-9 bg-muted/40 text-[12.5px]"
          aria-label="Search glossary"
        />
      </div>
      {terms.length === 0 ? (
        <EmptyState title="No matching terms" />
      ) : (
        <div className="max-h-[360px] divide-y divide-border/30 overflow-auto">
          {terms.map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-3 px-5 py-2.5">
              <span className="num w-[74px] shrink-0 text-[12px] font-bold text-primary">{k}</span>
              <span>
                <span className="text-[12.5px] font-medium">{v.full}</span>
                {v.note && (
                  <span className="block text-[11px] leading-snug text-muted-foreground">
                    {v.note}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </PanelCard>
  );

  // New approach (Phase 1 Setup): site types + compliance library run on the ESG
  // backend. GHG factors and glossary are still the earlier sample screens until
  // they are rebuilt as Setup masters (plan: Setup steps 5–6).
  if (!SHOW_LEGACY_ESG) return <SetupTab />;

  return (
    <div className="space-y-6">
      <RoleSwitcher />
      <ComplianceLibraryPanel />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <SiteTypesPanel />

        <div className="xl:col-span-2">
          <GhgMastersPanel />
        </div>

        <div className="space-y-6">
          {glossary}

          <PanelCard>
            <div className="border-b border-border/60 px-5 py-3.5">
              <h3 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
                <CircleHelp className="h-4 w-4 text-warning" aria-hidden /> Open scope questions
              </h3>
              <p className="text-[12px] text-muted-foreground">
                Carried from the BRD, on the record rather than silently resolved.
              </p>
            </div>
            <ul className="space-y-2 px-5 py-4 text-[12.5px] leading-relaxed">
              {[
                <>
                  Entity list & hierarchy to be confirmed — it shapes every roll-up on the
                  dashboard.
                </>,
                <>
                  Vendor bulk documents: keep in-module or defer to a separate <A t="DMS" />? Phase
                  1 captures the compliance sheet either way.
                </>,
                <>
                  Asset-master integration for the adequacy assessments <A t="ESAP" /> references.
                </>,
                <>
                  <A t="ISO" /> 9001 certification is in progress — third certificate joins the
                  register on award.
                </>,
              ].map((item, i) => (
                <li key={i} className="flex gap-2.5">
                  <Settings2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="text-muted-foreground">{item}</span>
                </li>
              ))}
            </ul>
          </PanelCard>
        </div>
      </div>
    </div>
  );
}
