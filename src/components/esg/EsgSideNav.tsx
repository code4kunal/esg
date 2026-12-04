import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Building2,
  Database,
  FileBarChart2,
  LayoutDashboard,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { TransvoltLogo } from "@/components/brand/TransvoltLogo";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { canOpenArea } from "@/lib/esg-access";
import { NEW_ESG_AREAS } from "@/lib/esg-modules";
import { useEsg } from "./primitives";

const ICONS: Record<string, LucideIcon> = {
  overview: LayoutDashboard,
  sites: Building2,
  lifecycle: Workflow,
  monitoring: ShieldCheck,
  portal: Database,
  tasks: ListChecks,
  review: BadgeCheck,
  reports: FileBarChart2,
  masters: Settings,
};

/**
 * Each area's colour: a soft tinted tile at rest, solid when open, with a
 * matching active bar and row tint. Full class names so Tailwind keeps them.
 */
type Tone = { tile: string; on: string; row: string; bar: string };
const TONES: Record<string, Tone> = {
  overview: {
    tile: "bg-gradient-to-br from-sky-400/20 to-sky-500/5 text-sky-600 ring-1 ring-inset ring-sky-500/20 dark:text-sky-300",
    on: "bg-gradient-to-br from-sky-400 to-sky-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-sky-500/30",
    row: "bg-sky-500/10",
    bar: "bg-sky-500",
  },
  sites: {
    tile: "bg-gradient-to-br from-emerald-400/20 to-emerald-500/5 text-emerald-600 ring-1 ring-inset ring-emerald-500/20 dark:text-emerald-300",
    on: "bg-gradient-to-br from-emerald-400 to-emerald-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-emerald-500/30",
    row: "bg-emerald-500/10",
    bar: "bg-emerald-500",
  },
  lifecycle: {
    tile: "bg-gradient-to-br from-violet-400/20 to-violet-500/5 text-violet-600 ring-1 ring-inset ring-violet-500/20 dark:text-violet-300",
    on: "bg-gradient-to-br from-violet-400 to-violet-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-violet-500/30",
    row: "bg-violet-500/10",
    bar: "bg-violet-500",
  },
  monitoring: {
    tile: "bg-gradient-to-br from-amber-400/20 to-amber-500/5 text-amber-600 ring-1 ring-inset ring-amber-500/20 dark:text-amber-300",
    on: "bg-gradient-to-br from-amber-400 to-amber-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-amber-500/30",
    row: "bg-amber-500/10",
    bar: "bg-amber-500",
  },
  portal: {
    tile: "bg-gradient-to-br from-cyan-400/20 to-cyan-500/5 text-cyan-600 ring-1 ring-inset ring-cyan-500/20 dark:text-cyan-300",
    on: "bg-gradient-to-br from-cyan-400 to-cyan-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-cyan-500/30",
    row: "bg-cyan-500/10",
    bar: "bg-cyan-500",
  },
  tasks: {
    tile: "bg-gradient-to-br from-rose-400/20 to-rose-500/5 text-rose-600 ring-1 ring-inset ring-rose-500/20 dark:text-rose-300",
    on: "bg-gradient-to-br from-rose-400 to-rose-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-rose-500/30",
    row: "bg-rose-500/10",
    bar: "bg-rose-500",
  },
  review: {
    tile: "bg-gradient-to-br from-indigo-400/20 to-indigo-500/5 text-indigo-600 ring-1 ring-inset ring-indigo-500/20 dark:text-indigo-300",
    on: "bg-gradient-to-br from-indigo-400 to-indigo-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-indigo-500/30",
    row: "bg-indigo-500/10",
    bar: "bg-indigo-500",
  },
  reports: {
    tile: "bg-gradient-to-br from-teal-400/20 to-teal-500/5 text-teal-600 ring-1 ring-inset ring-teal-500/20 dark:text-teal-300",
    on: "bg-gradient-to-br from-teal-400 to-teal-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-teal-500/30",
    row: "bg-teal-500/10",
    bar: "bg-teal-500",
  },
  masters: {
    tile: "bg-gradient-to-br from-slate-400/20 to-slate-500/5 text-slate-600 ring-1 ring-inset ring-slate-500/20 dark:text-slate-300",
    on: "bg-gradient-to-br from-slate-400 to-slate-600 text-white ring-1 ring-inset ring-white/20 shadow-lg shadow-slate-500/30",
    row: "bg-slate-500/10",
    bar: "bg-slate-500",
  },
};
const DEFAULT_TONE = TONES.masters;

/** One line under each area name in the expanded sidebar. */
const HINTS: Record<string, string> = {
  overview: "Dashboard",
  sites: "Sites & checklists",
  lifecycle: "ESDD · risk · ESAP",
  monitoring: "Inspections · training",
  portal: "Monthly ESG data",
  tasks: "Open work",
  review: "Approvals",
  reports: "AMR · BRSR",
  masters: "Library · access",
};

/** Sidebar groups, top to bottom. Areas not listed here go under "More". */
const GROUPS: { title: string; keys: string[] }[] = [
  { title: "Overview", keys: ["overview"] },
  { title: "Sites", keys: ["lifecycle", "sites", "monitoring", "portal"] },
  { title: "Work", keys: ["tasks", "review"] },
  { title: "Outputs", keys: ["reports"] },
  { title: "Admin", keys: ["masters"] },
];

const ROLE_NAMES: Record<string, string> = {
  admin: "Admin",
  esg_team: "ESG Team",
  approver: "ESG Approver",
  reviewer: "ESG Reviewer",
  project_manager: "Project Manager",
  site_manager: "Site Manager",
  hse: "HSE",
  operations: "Data contributor",
  hr: "Data contributor",
  finance: "Data contributor",
  legal: "Compliance / Legal",
};

const STORE_KEY = "esg.sidenav.collapsed";

function readCollapsed() {
  try {
    return window.localStorage.getItem(STORE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * ESG areas as a left sidebar (desktop), collapsible to an icon rail; the
 * choice is remembered in this browser. Shows only the areas the signed-in
 * person may open. Phones and tablets keep the tab strip in EsgHeader.
 */
export function EsgSideNav({ area }: { area: string }) {
  const { goto, access } = useEsg();
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => setCollapsed(readCollapsed()), []);
  const toggle = () =>
    setCollapsed((v) => {
      try {
        window.localStorage.setItem(STORE_KEY, v ? "0" : "1");
      } catch {
        /* storage blocked: the choice just isn't remembered */
      }
      return !v;
    });

  const areas = NEW_ESG_AREAS.filter((a) => access.loading || canOpenArea(access, a.key));
  const byKey = new Map(areas.map((a) => [a.key, a]));
  const listed = new Set(GROUPS.flatMap((g) => g.keys));
  const groups = [
    ...GROUPS,
    { title: "More", keys: areas.map((a) => a.key).filter((k) => !listed.has(k)) },
  ]
    .map((g) => ({ ...g, items: g.keys.map((k) => byKey.get(k)).filter((a) => !!a) }))
    .filter((g) => g.items.length > 0);

  const roleName = access.role ? (ROLE_NAMES[access.role] ?? access.role) : null;

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        aria-label="ESG areas"
        className={cn(
          // "dark": the menu always uses the dark theme tokens, in light mode too —
          // a dark navigation beside a light work area, and the icons stand out.
          "dark flex h-full flex-col border-r border-white/10 bg-[#0B2E33] text-foreground transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          collapsed ? "w-[72px]" : "w-[248px]",
        )}
      >
        {/* brand — same height as the top bar so their borders line up */}
        <div
          className={cn(
            "flex h-14 shrink-0 items-center border-b border-border/60",
            collapsed ? "justify-center px-2" : "px-5",
          )}
        >
          {collapsed ? (
            <NavTip show label="Expand menu">
              <button
                type="button"
                onClick={toggle}
                aria-label="Expand menu"
                aria-expanded={false}
                className="group/brand relative flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <img
                  src="/favicon.png"
                  alt="Transvolt"
                  className="h-[18px] w-auto transition-opacity group-hover/brand:opacity-0"
                />
                <PanelLeftOpen
                  className="absolute h-4 w-4 text-muted-foreground opacity-0 transition-opacity group-hover/brand:opacity-100"
                  aria-hidden
                />
              </button>
            </NavTip>
          ) : (
            <>
              <span className="flex min-w-0 flex-1 items-center gap-2.5">
                <TransvoltLogo className="h-[14px]" />
                <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.14em] text-primary">
                  ESG
                </span>
              </span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggle}
                    aria-label="Collapse menu"
                    aria-expanded
                    className="-mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    <PanelLeftClose className="h-4 w-4" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={10}>
                  Collapse menu
                </TooltipContent>
              </Tooltip>
            </>
          )}
        </div>

        {/* areas — scroll inside the menu when it is taller than the window */}
        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            collapsed ? "px-3" : "px-3",
          )}
        >
          {groups.map((g, gi) => (
            <div key={g.title} className={cn(gi > 0 && "mt-4")}>
              {collapsed ? (
                gi > 0 && <div className="mx-1.5 mb-4 h-px bg-border/70" aria-hidden />
              ) : (
                <p className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70">
                  {g.title}
                </p>
              )}
              <ul className="space-y-0.5">
                {g.items.map((a) => {
                  const Icon = ICONS[a.key] ?? Settings;
                  const on = a.key === area;
                  const tone = TONES[a.key] ?? DEFAULT_TONE;
                  return (
                    <li key={a.key}>
                      <NavTip show={collapsed} label={a.label}>
                        <button
                          type="button"
                          onClick={() => goto(a.key)}
                          aria-current={on ? "page" : undefined}
                          aria-label={collapsed ? a.label : undefined}
                          className={cn(
                            "group relative flex w-full items-center rounded-xl text-left transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                            collapsed ? "justify-center p-1.5" : "gap-3 px-2 py-1.5",
                            on
                              ? cn(tone.row, "text-foreground")
                              : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                          )}
                        >
                          {on && (
                            <span
                              className={cn(
                                "absolute inset-y-2 -left-3 w-[3px] rounded-r-full",
                                tone.bar,
                              )}
                              aria-hidden
                            />
                          )}
                          <span
                            className={cn(
                              "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-all duration-200",
                              on
                                ? cn(tone.on, "shadow-md")
                                : cn(tone.tile, "group-hover:scale-105"),
                            )}
                          >
                            <Icon className="h-4 w-4" aria-hidden />
                          </span>
                          {!collapsed && (
                            <span className="min-w-0 leading-tight">
                              <span
                                className={cn(
                                  "block truncate text-[13px]",
                                  on ? "font-semibold" : "font-medium",
                                )}
                              >
                                {a.label}
                              </span>
                              {HINTS[a.key] && (
                                <span className="block truncate text-[11px] font-normal text-muted-foreground">
                                  {HINTS[a.key]}
                                </span>
                              )}
                            </span>
                          )}
                        </button>
                      </NavTip>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        {/* footer — the person's role */}
        <div
          className={cn(
            "shrink-0 space-y-1 border-t border-border/60 p-3",
            collapsed && "flex flex-col items-center",
          )}
        >
          {roleName && (
            <NavTip show={collapsed} label={`Your role: ${roleName}`}>
              <div
                className={cn(
                  "flex items-center rounded-xl text-[12px]",
                  collapsed
                    ? "h-9 w-9 justify-center bg-muted/60"
                    : "gap-2.5 bg-muted/50 px-3 py-2",
                )}
              >
                <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                {!collapsed && (
                  <span className="min-w-0 leading-tight">
                    <span className="block text-[10.5px] text-muted-foreground">Signed in as</span>
                    <span className="block truncate font-medium">{roleName}</span>
                  </span>
                )}
              </div>
            </NavTip>
          )}
        </div>
      </nav>
    </TooltipProvider>
  );
}

/** Tooltip to the right, only while the rail is collapsed. */
function NavTip({
  show,
  label,
  children,
}: {
  show: boolean;
  label: string;
  children: React.ReactElement;
}) {
  if (!show) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
