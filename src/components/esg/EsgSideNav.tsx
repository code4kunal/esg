import { useEffect, useState } from "react";
import {
  Activity,
  ClipboardCheck,
  Database,
  FileBarChart2,
  GitBranch,
  LayoutDashboard,
  ListTodo,
  MapPinned,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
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
  sites: MapPinned,
  lifecycle: GitBranch,
  monitoring: Activity,
  portal: Database,
  tasks: ListTodo,
  review: ClipboardCheck,
  reports: FileBarChart2,
  masters: Settings2,
};

/**
 * Each area's colour: a soft tinted tile at rest, solid when open, with a
 * matching active bar and row tint. Full class names so Tailwind keeps them.
 */
type Tone = { tile: string; on: string; row: string; bar: string };
const TONES: Record<string, Tone> = {
  overview: {
    tile: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
    on: "bg-sky-500 text-white shadow-sky-500/30",
    row: "bg-sky-500/10",
    bar: "bg-sky-500",
  },
  sites: {
    tile: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
    on: "bg-emerald-500 text-white shadow-emerald-500/30",
    row: "bg-emerald-500/10",
    bar: "bg-emerald-500",
  },
  lifecycle: {
    tile: "bg-violet-500/12 text-violet-600 dark:text-violet-400",
    on: "bg-violet-500 text-white shadow-violet-500/30",
    row: "bg-violet-500/10",
    bar: "bg-violet-500",
  },
  monitoring: {
    tile: "bg-amber-500/14 text-amber-600 dark:text-amber-400",
    on: "bg-amber-500 text-white shadow-amber-500/30",
    row: "bg-amber-500/10",
    bar: "bg-amber-500",
  },
  portal: {
    tile: "bg-cyan-500/12 text-cyan-600 dark:text-cyan-400",
    on: "bg-cyan-500 text-white shadow-cyan-500/30",
    row: "bg-cyan-500/10",
    bar: "bg-cyan-500",
  },
  tasks: {
    tile: "bg-rose-500/12 text-rose-600 dark:text-rose-400",
    on: "bg-rose-500 text-white shadow-rose-500/30",
    row: "bg-rose-500/10",
    bar: "bg-rose-500",
  },
  review: {
    tile: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-400",
    on: "bg-indigo-500 text-white shadow-indigo-500/30",
    row: "bg-indigo-500/10",
    bar: "bg-indigo-500",
  },
  reports: {
    tile: "bg-teal-500/12 text-teal-600 dark:text-teal-400",
    on: "bg-teal-500 text-white shadow-teal-500/30",
    row: "bg-teal-500/10",
    bar: "bg-teal-500",
  },
  masters: {
    tile: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
    on: "bg-slate-600 text-white shadow-slate-500/30",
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
  { title: "Sites", keys: ["sites", "lifecycle", "monitoring", "portal"] },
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
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <TooltipProvider delayDuration={150}>
      <nav
        aria-label="ESG areas"
        className={cn(
          "sticky top-[4.5rem] hidden max-h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-2xl border border-border/60 bg-card/70 shadow-sm backdrop-blur-sm transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:flex",
          collapsed ? "w-[68px]" : "w-[232px]",
        )}
      >
        {/* header: Transvolt brand + open / close */}
        <div
          className={cn(
            "flex items-center border-b border-border/50",
            collapsed ? "flex-col gap-2 px-2 py-3" : "gap-2 py-4 pl-4 pr-2.5",
          )}
        >
          {collapsed ? (
            <img src="/favicon.png" alt="Transvolt" className="h-6 w-auto" />
          ) : (
            <span className="min-w-0 flex-1">
              <TransvoltLogo className="h-[15px]" />
              <span className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
                ESG Command
              </span>
            </span>
          )}
          <NavTip show={collapsed} label="Expand menu">
            <button
              type="button"
              onClick={toggle}
              aria-label={collapsed ? "Expand menu" : "Collapse menu"}
              aria-expanded={!collapsed}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <ToggleIcon className="h-4 w-4" aria-hidden />
            </button>
          </NavTip>
        </div>

        {/* areas */}
        <div
          className={cn(
            "flex-1 overflow-y-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            collapsed ? "px-2" : "px-2.5",
          )}
        >
          {groups.map((g, gi) => (
            <div key={g.title} className={cn(gi > 0 && "mt-3")}>
              {collapsed ? (
                gi > 0 && <div className="mx-2 mb-3 h-px bg-border/60" aria-hidden />
              ) : (
                <p className="px-2.5 pb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground/80">
                  {g.title}
                </p>
              )}
              <ul className="space-y-1">
                {g.items.map((a) => {
                  const Icon = ICONS[a.key] ?? Settings2;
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
                            "group relative flex w-full items-center rounded-xl text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                            collapsed ? "justify-center p-1.5" : "gap-3 px-2 py-1.5",
                            on
                              ? cn(tone.row, "text-foreground")
                              : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                          )}
                        >
                          {on && !collapsed && (
                            <span
                              className={cn(
                                "absolute inset-y-2 -left-2.5 w-[3px] rounded-r-full",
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

        {/* footer: the person's ESG role */}
        {roleName && (
          <div className={cn("border-t border-border/50 py-2.5", collapsed ? "px-2" : "px-3")}>
            <NavTip show={collapsed} label={`Your role: ${roleName}`}>
              <div
                className={cn(
                  "flex items-center rounded-xl bg-muted/50 text-[11.5px]",
                  collapsed ? "justify-center p-2" : "gap-2 px-2.5 py-2",
                )}
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                {!collapsed && (
                  <span className="min-w-0 truncate">
                    <span className="text-muted-foreground">Role · </span>
                    <span className="font-medium">{roleName}</span>
                  </span>
                )}
              </div>
            </NavTip>
          </div>
        )}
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
