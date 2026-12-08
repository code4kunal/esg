import { useState } from "react";
import { cn } from "@/lib/utils";
import { useEsg } from "../primitives";
import { SiteTypesPanel } from "../sites/ComplianceLibraryPanel";
import { DataSourceNotice } from "../sites/SitesTab";
import { CategoriesPanel } from "./CategoriesPanel";
import { ComplianceListPanel } from "./ComplianceListPanel";
import { AlertsPanel } from "./AlertsPanel";
import { EmailAlertsPanel } from "./EmailAlertsPanel";
import { ESG_DATA_SOURCE } from "@/lib/esg-api";
import { InvestorsPanel } from "./InvestorsPanel";
import { InspectionChecklistPanel } from "./InspectionChecklistPanel";
import { UsersAccessPanel } from "./UsersAccessPanel";
import { TeamRolesPanel } from "./TeamRolesPanel";
import { CompanyTypesPanel } from "./CompanyTypesPanel";
import { companyTypesOf, libraryItems, teamRolesOf } from "@/lib/esg-sites";

type Step =
  | "types"
  | "companyTypes"
  | "team"
  | "categories"
  | "compliances"
  | "alerts"
  | "inspection"
  | "investors"
  | "access";

/**
 * Setup (the masters), as three steps in the order an admin fills them.
 * Plan: "Setup … split into guided screens with progress". GHG factors,
 * alerts and the glossary join as further steps when they are rebuilt.
 */
export function SetupTab() {
  const { sites, investors, access } = useEsg();
  const { state } = sites;
  const [step, setStep] = useState<Step>("compliances");

  const activeTypes = state.siteTypes.filter((t) => t.active).length;
  const allSteps: { key: Step; n: number; title: string; summary: string; done: boolean }[] = [
    {
      key: "types",
      n: 1,
      title: "Site types",
      summary: `${activeTypes} types · decides which legal items a site gets`,
      done: activeTypes > 0,
    },
    {
      key: "companyTypes",
      n: 0,
      title: "Company types",
      summary: `${companyTypesOf(state).filter((t) => t.active).length} types · which company documents a company gets`,
      done: true, // seeded with Operating / SPV and Holding / Group
    },
    {
      key: "team",
      n: 0,
      title: "Team roles",
      summary: `${teamRolesOf(state).length} roles · who owns each legal item at a site`,
      done: true, // seeded with the standard roles
    },
    {
      key: "categories",
      n: 2,
      title: "Categories",
      summary: `${state.categories.length} categories · ${state.subcategories.length} sub-categories`,
      done: state.subcategories.length > 0,
    },
    {
      key: "compliances",
      n: 3,
      title: "Legal list",
      summary: `${libraryItems(state.items).filter((i) => i.active).length} active legal items`,
      done: libraryItems(state.items).some((i) => i.active),
    },
    {
      key: "alerts",
      n: 4,
      title: "Alerts & escalation",
      summary: "When tasks are due · who overdue tasks go to",
      done: true, // built-in defaults apply until changed
    },
    {
      key: "inspection",
      n: 5,
      title: "Inspection checklist",
      summary: "Questions each site inspection asks · site-wise changes",
      done: true, // seeded with the standard EHS checklist
    },
    {
      key: "investors",
      n: 6,
      title: "Investors",
      summary: `${investors.investors?.filter((i) => i.active).length ?? 0} investors · which sites each one sees`,
      done: (investors.investors?.length ?? 0) > 0,
    },
    {
      key: "access",
      n: 7,
      title: "Users & access",
      summary: "Who can use ESG · their role and sites",
      done: true,
    },
  ];
  // Users & access is for Admins only
  const steps = allSteps
    .filter((s) => s.key !== "access" || access.can("access.manage"))
    .map((s, i) => ({ ...s, n: i + 1 }));

  return (
    <div className="space-y-4">
      <DataSourceNotice />

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[17px] font-semibold tracking-tight">Setup</h2>
        <p className="text-[12.5px] text-muted-foreground">
          Set these up once — when a site is added in <span className="font-medium">Sites</span>,
          its checklist is built from them automatically.
        </p>
      </div>

      {/* steps across the top; scrolls sideways on narrow screens */}
      <nav aria-label="Setup steps" className="-mx-1 overflow-x-auto px-1 pb-1">
        <ol
          className="flex min-w-max gap-2 lg:grid lg:min-w-0 lg:[grid-template-columns:var(--setup-cols)]"
          style={
            { "--setup-cols": `repeat(${steps.length}, minmax(0, 1fr))` } as React.CSSProperties
          }
        >
          {steps.map((s) => {
            const on = s.key === step;
            return (
              <li key={s.key} className="w-[190px] lg:w-auto">
                <button
                  type="button"
                  onClick={() => setStep(s.key)}
                  aria-current={on ? "step" : undefined}
                  title={`${s.title} — ${s.summary}`}
                  className={cn(
                    "group relative flex h-full w-full items-start gap-2.5 overflow-hidden rounded-xl border px-3 py-2.5 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                    on
                      ? "border-primary/50 bg-primary/[0.06] shadow-sm"
                      : "border-border/60 bg-card/60 hover:border-primary/30 hover:bg-card",
                  )}
                >
                  {on && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] bg-primary" aria-hidden />
                  )}
                  <span
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11.5px] font-semibold transition-colors",
                      on
                        ? "bg-primary text-primary-foreground"
                        : s.done
                          ? "bg-success/15 text-success"
                          : "bg-muted text-muted-foreground",
                    )}
                    aria-hidden
                  >
                    {s.n}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block text-[12.5px] leading-tight",
                        on ? "font-semibold text-foreground" : "font-medium",
                      )}
                    >
                      {s.title}
                    </span>
                    <span className="mt-0.5 line-clamp-1 text-[11px] leading-snug text-muted-foreground">
                      {s.summary}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div>
        {step === "types" && <SiteTypesPanel />}
        {step === "companyTypes" && <CompanyTypesPanel />}
        {step === "team" && <TeamRolesPanel />}
        {step === "categories" && <CategoriesPanel />}
        {step === "compliances" && <ComplianceListPanel />}
        {step === "alerts" && (
          <div className="space-y-4">
            <AlertsPanel />
            {/* Email needs the backend and an ESG Admin (it holds the mailbox). */}
            {ESG_DATA_SOURCE === "api" && access.can("master.alerts.edit") && <EmailAlertsPanel />}
          </div>
        )}
        {step === "inspection" && <InspectionChecklistPanel />}
        {step === "investors" && <InvestorsPanel />}
        {step === "access" && <UsersAccessPanel />}
      </div>
    </div>
  );
}
