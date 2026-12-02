import { useState } from "react";
import { cn } from "@/lib/utils";
import { useEsg } from "../primitives";
import { Segmented } from "../Segmented";
import { SiteTypesPanel } from "../sites/ComplianceLibraryPanel";
import { DataSourceNotice } from "../sites/SitesTab";
import { CategoriesPanel } from "./CategoriesPanel";
import { ComplianceListPanel } from "./ComplianceListPanel";
import { AlertsPanel } from "./AlertsPanel";
import { InvestorsPanel } from "./InvestorsPanel";
import { InspectionChecklistPanel } from "./InspectionChecklistPanel";
import { UsersAccessPanel } from "./UsersAccessPanel";

type Step =
  "types" | "categories" | "compliances" | "alerts" | "inspection" | "investors" | "access";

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
      summary: `${activeTypes} types · decides which compliances a site gets`,
      done: activeTypes > 0,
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
      title: "Compliance list",
      summary: `${state.items.filter((i) => i.active).length} active compliances`,
      done: state.items.some((i) => i.active),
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
  const steps = allSteps.filter((s) => s.key !== "access" || access.can("access.manage"));

  return (
    <div className="space-y-4">
      <DataSourceNotice />

      <div>
        <h2 className="text-[17px] font-semibold tracking-tight">Setup</h2>
        <p className="text-[12.5px] text-muted-foreground">
          Set these up once. When a site is added in <span className="font-medium">Sites</span>, its
          checklist is built from them automatically.
        </p>
      </div>

      {/* phone / tablet: compact step switcher */}
      <div className="lg:hidden">
        <Segmented<Step>
          ariaLabel="Setup step"
          value={step}
          onChange={setStep}
          className="w-full [&>button]:flex-1"
          options={steps.map((s) => ({ key: s.key, label: `${s.n}. ${s.title}` }))}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* desktop: step menu */}
        <nav aria-label="Setup steps" className="hidden lg:block">
          <ol className="space-y-1.5">
            {steps.map((s) => {
              const on = s.key === step;
              return (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => setStep(s.key)}
                    aria-current={on ? "step" : undefined}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                      on
                        ? "border-primary/50 bg-primary/5"
                        : "border-transparent hover:bg-muted/40",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-semibold",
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
                      <span className="block text-[13px] font-medium">{s.title}</span>
                      <span className="block text-[11.5px] leading-snug text-muted-foreground">
                        {s.summary}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-4 px-3 text-[11.5px] leading-relaxed text-muted-foreground">
            Coming next in Setup: GHG factors, glossary.
          </p>
        </nav>

        <div className="min-w-0">
          {step === "types" && <SiteTypesPanel />}
          {step === "categories" && <CategoriesPanel />}
          {step === "compliances" && <ComplianceListPanel />}
          {step === "alerts" && <AlertsPanel />}
          {step === "inspection" && <InspectionChecklistPanel />}
          {step === "investors" && <InvestorsPanel />}
          {step === "access" && <UsersAccessPanel />}
        </div>
      </div>
    </div>
  );
}
