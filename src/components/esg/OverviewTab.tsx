import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CircleCheck,
  ClipboardList,
  FileText,
  Grid3X3,
  ShieldAlert,
  Waypoints,
  X,
  ListTodo,
  Undo,
  CheckCircle,
  AlertCircle,
  Eye,
  RefreshCw,
  Search,
  MapPin,
  HelpCircle,
  ClipboardCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Segmented } from "./Segmented";
import { getCurrentUser } from "@/lib/auth";
import { getRoleFromEmail, ESG_ROLES_CONFIG, type EsgRole, type EsgRoleConfig } from "@/lib/esg-roles";
import { INDICATORS, type ReportType, ReportDataEntryForm } from "./projects/ReportDataEntryForm";
import { PERIODS } from "@/lib/esg-data";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { EscalationStatusIndicator } from "./EscalationStatusIndicator";
import { getActiveEscalationForSource } from "@/lib/esg-escalations";
import {
  DOMAINS,
  ESAP_ACTIONS,
  ESG_GROUP,
  POLICIES,
  entityById,
  ESG_TODAY,
  esapState,
  personById,
  STATE_META,
  typeByKey,
  lifecycleStageByKey,
  esapActionEntityId,
  type ComplianceRecord,
  type DomainKey,
  type EsgState,
} from "@/lib/esg-data";
import { fmtDate, inScope } from "@/lib/esg-data";
import {
  CriticalBeam,
  EmptyState,
  Gloss,
  LoadingRows,
  PanelCard,
  StatePill,
  useEsg,
  useStubLoad,
} from "./primitives";
import { buildNcRegister, ncItemPlace, NC_SOURCE_LABEL, type NcItem } from "@/lib/esg-nc";
import { LifecyclePanel } from "./esms/LifecyclePanel";
import { useNcRegisterApi, useIndicatorWorkflowApi } from "@/lib/esg-overview-api";
import {
  deriveView,
  countStatuses,
  STATUS_META,
  ACTION_STATUSES,
  type ComplianceView,
  type Site,
  type ComplianceStatus,
  type StatusCounts,
  type ComplianceCategory,
} from "@/lib/esg-sites";

/* --------------------------------- tiles ---------------------------------- */

type PanelSel =
  | { kind: "status"; status: ComplianceStatus }
  | { kind: "all" }
  | { kind: "actions" }
  | { kind: "openNc" }
  | { kind: "breaches" }
  | null;

function RiskTile({
  label,
  value,
  hint,
  accent,
  active,
  onClick,
  curated,
  className,
}: {
  label: React.ReactNode;
  value: string;
  hint: React.ReactNode;
  accent: string;
  active?: boolean;
  onClick?: () => void;
  curated?: boolean;
  className?: string;
}) {
  if (curated) {
    return (
      <div
        className={cn(
          "rounded-2xl border border-dashed border-border/70 bg-card/50 p-5",
          className,
        )}
        style={{
          backgroundImage:
            "repeating-linear-gradient(45deg, transparent, transparent 5px, color-mix(in oklab, var(--muted-foreground) 5%, transparent) 5px, color-mix(in oklab, var(--muted-foreground) 5%, transparent) 6px)",
        }}
      >
        <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
          {label}
        </div>
        <div className="mt-1.5 text-[15px] font-semibold text-muted-foreground">Withheld</div>
        <div className="mt-1 text-[11.5px] text-muted-foreground">
          Curated out of the external view
        </div>
      </div>
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
      className={cn(
        "cursor-pointer rounded-2xl border bg-card p-5 shadow-elevated transition-[transform,border-color,box-shadow] duration-150 ease-out hover:-translate-y-0.5 hover:border-primary/40 active:scale-[0.98]",
        active ? "" : "border-border/60",
        className,
      )}
      style={
        active
          ? {
              borderColor: accent,
              boxShadow: `0 0 0 1px ${accent}, 0 12px 32px -12px color-mix(in oklab, ${accent} 30%, transparent)`,
            }
          : undefined
      }
    >
      <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="num text-[26px] font-semibold tracking-tight" style={{ color: accent }}>
          {value}
        </span>
      </div>
      <div className="mt-1 text-[11.5px] text-muted-foreground">{hint}</div>
    </div>
  );
}

/** Compact drill list for the Open NCs / Monitoring breaches tiles — same NcItem shape as the NC register. */
function NcItemList({ items, onOpen }: { items: NcItem[]; onOpen: (sub: string) => void }) {
  if (items.length === 0)
    return <EmptyState title="Nothing here" hint="No items match in this scope." />;
  return (
    <div className="max-h-[380px] overflow-auto">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onOpen(item.backlink.kind === "esms" ? item.backlink.sub : "esap")}
          className="flex w-full items-center justify-between gap-4 border-b border-border/40 px-5 py-3 text-left transition-colors last:border-0 hover:bg-muted/40"
        >
          <div className="min-w-0">
            <div className="truncate text-[12.5px] font-medium">{item.title}</div>
            <div className="truncate text-[11px] text-muted-foreground">
              {NC_SOURCE_LABEL[item.source]} · {ncItemPlace(item)}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <span
              className={cn(
                "num text-[12px] font-semibold",
                item.ageDays > 30 ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {item.ageDays}d
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground/60" aria-hidden />
          </div>
        </button>
      ))}
    </div>
  );
}

/* --------------------------- site checklist drill list --------------------- */

function SiteChecklistDrillList({
  views,
  categories,
  subcategories,
  onOpenSite,
}: {
  views: ComplianceView[];
  categories: ComplianceCategory[];
  subcategories: any[];
  onOpenSite: () => void;
}) {
  if (views.length === 0) {
    return <EmptyState title="Nothing here" hint="No compliance items match this filter." />;
  }
  return (
    <div className="max-h-[420px] overflow-auto divide-y divide-border/40">
      {views.map((v) => {
        const subcat = subcategories.find((sc) => sc.id === v.item.subcategoryId);
        const cat = subcat ? categories.find((c) => c.id === subcat.categoryId) : undefined;
        const meta = STATUS_META[v.status];
        return (
          <div
            key={v.sc.id}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 hover:bg-muted/30 transition-colors"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-foreground">{v.item.name}</span>
                <span
                  className="rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider"
                  style={{
                    backgroundColor: `color-mix(in oklab, ${meta.color} 12%, transparent)`,
                    color: meta.color,
                  }}
                >
                  {meta.label}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                <span>{cat?.name || "General"} · {subcat?.name || "Requirement"}</span>
                <span>•</span>
                <span>Authority: <strong className="text-foreground/80 font-medium">{v.item.authority || "N/A"}</strong></span>
                {v.effective?.expiryDate && (
                  <>
                    <span>•</span>
                    <span>Expires: <strong className="font-mono text-foreground/80">{v.effective.expiryDate}</strong></span>
                  </>
                )}
                {v.daysLeft !== undefined && (
                  <>
                    <span>•</span>
                    <span className={v.daysLeft < 0 ? "text-destructive font-semibold font-mono" : "text-muted-foreground font-mono"}>
                      {v.daysLeft < 0 ? `${Math.abs(v.daysLeft)}d overdue` : `${v.daysLeft}d left`}
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={onOpenSite}
                className="h-7 text-[11px] gap-1 rounded-lg cursor-pointer"
              >
                <span>Open in Sites</span>
                <ArrowRight className="h-3 w-3" />
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------- contributor workspace ------------------------- */

interface ContributorWorkspaceProps {
  esgRole: EsgRole;
  roleConfig: EsgRoleConfig;
  activePeriod: string;
  scope: any;
  onOpenForm: (
    reportType: any,
    recordId: string | null,
    project: string,
    siteId: string,
    period: string
  ) => void;
}

function ContributorWorkspace({
  esgRole,
  roleConfig,
  activePeriod,
  scope,
  onOpenForm,
}: ContributorWorkspaceProps) {
  const { sites, goto } = useEsg();
  const [selectedProject, setSelectedProject] = useState("all");
  const [selectedSite, setSelectedSite] = useState("all");
  const [selectedPeriod, setSelectedPeriod] = useState(activePeriod || "all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [returnTask, setReturnTask] = useState<any>(null);
  const [returnReason, setReturnReason] = useState("");

  const isReviewerOrApprover = esgRole === "reviewer" || esgRole === "approver";
  const indicatorApi = useIndicatorWorkflowApi(selectedPeriod, selectedProject, selectedSite);

  const savedRecords = useMemo(() => {
    let local: any[] = [];
    try {
      local = JSON.parse(localStorage.getItem("voltline-report-records") || "[]");
    } catch {
      local = [];
    }

    if (indicatorApi.records && indicatorApi.records.length > 0) {
      const serverMapped = indicatorApi.records.map((r) => {
        const indicatorValues: Record<string, any> = {};
        for (const [k, v] of Object.entries(r.values || {})) {
          indicatorValues[k] = { actual: v };
        }
        return {
          id: r.id,
          project: r.project_id,
          site: r.site_id,
          reportingPeriod: r.period,
          status: r.status.charAt(0).toUpperCase() + r.status.slice(1),
          returnReason: r.return_reason || "",
          indicatorValues,
          fromServer: true,
        };
      });
      return [...serverMapped, ...local.filter((l: any) => !serverMapped.some((s) => s.id === l.id))];
    }
    return local;
  }, [indicatorApi.records, refreshTrigger]);

  const updateRecordStatus = async (task: any, newStatus: string, reason?: string) => {
    if (task.recordId && task.fromServer) {
      try {
        if (newStatus === "Submitted") await indicatorApi.submit(task.recordId);
        else if (newStatus === "Reviewed") await indicatorApi.review(task.recordId);
        else if (newStatus === "Approved") await indicatorApi.approve(task.recordId);
        else if (newStatus === "Returned") await indicatorApi.returnRecord(task.recordId, reason || "");
        setRefreshTrigger((prev) => prev + 1);
        return;
      } catch {
        return;
      }
    }

    try {
      const records = JSON.parse(localStorage.getItem("voltline-report-records") || "[]");
      const recordId = task.recordId;
      
      let updated;
      if (recordId) {
        updated = records.map((r: any) => {
          if (r.id === recordId) {
            return { 
              ...r, 
              status: newStatus,
              returnReason: reason || r.returnReason || ""
            };
          }
          return r;
        });
      } else {
        const newRecord = {
          id: `rec_${Date.now()}`,
          project: task.project,
          site: task.siteId,
          reportingPeriod: task.period,
          reportType: task.reportType,
          status: newStatus,
          returnReason: reason || "",
          indicatorValues: {
            [task.indicator.id]: { actual: null, unit: task.indicator.unit }
          }
        };
        updated = [newRecord, ...records];
      }
      
      localStorage.setItem("voltline-report-records", JSON.stringify(updated));
      setRefreshTrigger(prev => prev + 1);
      toast.success(`Entry marked as ${newStatus}`);
    } catch {
      toast.error("Failed to update status");
    }
  };

  const handleApprove = (task: any) => {
    updateRecordStatus(task, "Approved");
  };

  const handleReview = (task: any) => {
    updateRecordStatus(task, "Reviewed");
  };

  const handleReturn = (task: any) => {
    setReturnTask(task);
    setReturnReason("");
  };

  const submitReturn = () => {
    if (!returnReason.trim()) {
      toast.error("Please enter a reason for returning the record");
      return;
    }
    updateRecordStatus(returnTask, "Returned", returnReason);
    setReturnTask(null);
    setReturnReason("");
  };

  const allTasks = useMemo(() => {
    const tasks: any[] = [];
    const onboardedSites = sites.state.sites;

    onboardedSites.forEach((site) => {
      const projName = site.projectName || site.companyName || "Transvolt Depot";
      const siteOwner = site.teamNames?.site_manager || site.teamNames?.esg || "Site Team";

      INDICATORS.forEach((indMeta) => {
        if (!isReviewerOrApprover && !roleConfig.indicators.includes(indMeta.id)) return;

        PERIODS.forEach((periodMeta) => {
          const matchingRecord = savedRecords.find((r: any) =>
            (r.site === site.id || r.site === site.name || r.site === site.siteopsCode) &&
            r.reportingPeriod === periodMeta.id &&
            r.indicatorValues?.[indMeta.id]?.actual !== undefined
          );

          let status = "Pending Entry";
          let value = null;
          let recordId = null;
          let reportType = indMeta.maps[0];
          let reasonText = "";

          if (matchingRecord) {
            status = matchingRecord.status || "Draft";
            value = matchingRecord.indicatorValues[indMeta.id].actual;
            recordId = matchingRecord.id;
            reportType = matchingRecord.reportType || reportType;
            reasonText = matchingRecord.returnReason || "";
          }

          if (isReviewerOrApprover && status === "Pending Entry") return;

          if (scope?.entityId && site.entityId !== scope.entityId) {
            return;
          }

          tasks.push({
            project: projName,
            siteId: site.id,
            siteName: site.name,
            indicator: indMeta,
            period: periodMeta.id,
            periodLabel: periodMeta.label,
            responsible: siteOwner,
            dept: "Operations",
            status,
            value,
            recordId,
            reportType,
            returnReason: reasonText,
            fromServer: matchingRecord?.fromServer
          });
        });
      });
    });
    return tasks;
  }, [savedRecords, esgRole, roleConfig.indicators, scope, sites.state.sites, isReviewerOrApprover]);

  const projectOptions = useMemo(() => {
    const projs = new Set<string>();
    sites.state.sites.forEach((s) => {
      if (s.projectName) projs.add(s.projectName);
      else if (s.companyName) projs.add(s.companyName);
      else projs.add("Transvolt Depot");
    });
    return Array.from(projs);
  }, [sites.state.sites]);

  const siteOptions = useMemo(() => {
    if (selectedProject === "all") return sites.state.sites;
    return sites.state.sites.filter(
      (s) => (s.projectName || s.companyName || "Transvolt Depot") === selectedProject
    );
  }, [selectedProject, sites.state.sites]);

  const filteredTasks = useMemo(() => {
    return allTasks.filter((t) => {
      const matchesProj = selectedProject === "all" || t.project === selectedProject;
      const matchesSite = selectedSite === "all" || t.siteId === selectedSite;
      const matchesPeriod = selectedPeriod === "all" || t.period === selectedPeriod;
      const matchesStatus = selectedStatus === "all" || t.status === selectedStatus;
      
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        t.indicator.name.toLowerCase().includes(q) ||
        t.indicator.id.toLowerCase().includes(q) ||
        t.project.toLowerCase().includes(q) ||
        t.siteName.toLowerCase().includes(q);

      return matchesProj && matchesSite && matchesPeriod && matchesStatus && matchesSearch;
    });
  }, [allTasks, selectedProject, selectedSite, selectedPeriod, selectedStatus, searchQuery]);

  const metrics = useMemo(() => {
    const total = filteredTasks.length;
    const pending = filteredTasks.filter(t => t.status === "Pending Entry").length;
    const draft = filteredTasks.filter(t => t.status === "Draft").length;
    const submitted = filteredTasks.filter(t => t.status === "Submitted").length;
    const reviewed = filteredTasks.filter(t => t.status === "Reviewed").length;
    const returned = filteredTasks.filter(t => t.status === "Returned").length;
    const approved = filteredTasks.filter(t => t.status === "Approved").length;

    const actioned = total - pending - draft - returned;
    
    return {
      total,
      pending,
      draft,
      submitted,
      reviewed,
      returned,
      approved,
      completionRate: total > 0 ? Math.round((actioned / total) * 100) : 0,
    };
  }, [filteredTasks]);

  if (sites.state.sites.length === 0) {
    return (
      <PanelCard className="p-12 text-center">
        <EmptyState
          title="No sites onboarded yet"
          hint="Onboard your charging sites in the Sites module to begin reporting environmental & operational indicators."
          actionLabel="Go to Sites Onboarding"
          onAction={() => goto("sites")}
        />
      </PanelCard>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-card border border-border/60 rounded-2xl p-4 shadow-sm relative overflow-hidden">
        <div>
          <h2 className="text-[16px] font-bold text-foreground flex items-center gap-2">
            <ClipboardCheck className="h-4.5 w-4.5 text-primary" /> 
            {esgRole === "approver" ? "Approvals Command Center" : esgRole === "reviewer" ? "Validation Queue" : "Departmental Workspace"} 
            <span className="text-[11px] font-semibold text-primary px-2 py-0.5 rounded-full bg-primary/10 border border-primary/20">
              {roleConfig.label}
            </span>
          </h2>
          <p className="text-[11.5px] text-muted-foreground mt-0.5">
            {esgRole === "approver" 
              ? "Pending approvals for environmental, social and governance operational disclosures."
              : esgRole === "reviewer"
                ? "Validate, review, and query indicators entered by facility managers."
                : "Submit operational metrics and track approval status."
            }
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
          <span className="text-[11px] font-medium text-muted-foreground">
            Role Scoped Access
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <PanelCard className="p-4 flex flex-col justify-between">
          <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
            Workspace Progress
          </span>
          <div className="flex items-baseline gap-1.5 mt-2">
            <span className="text-2xl font-extrabold text-foreground num">
              {metrics.completionRate}%
            </span>
            <span className="text-[11.5px] text-muted-foreground font-mono">
              ({metrics.total - metrics.pending - metrics.draft} / {metrics.total} items)
            </span>
          </div>
          <div className="w-full bg-muted/60 h-1.5 rounded-full mt-3 overflow-hidden">
            <div
              className="bg-primary h-full rounded-full transition-all duration-500"
              style={{ width: `${metrics.completionRate}%` }}
            />
          </div>
        </PanelCard>

        {esgRole === "approver" || esgRole === "reviewer" ? (
          <>
            <PanelCard className="p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                Pending Decisions
              </span>
              <div className="flex items-baseline gap-1.5 mt-2">
                <span className={cn("text-2xl font-extrabold num", (esgRole === "approver" ? metrics.reviewed : metrics.submitted) > 0 ? "text-primary" : "text-success")}>
                  {esgRole === "approver" ? metrics.reviewed : metrics.submitted}
                </span>
                <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">
                  Needs Action
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground mt-3 block">
                {esgRole === "approver" ? "Awaiting your final approval signature" : "Awaiting validation checks"}
              </span>
            </PanelCard>

            <PanelCard className="p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                Returned to Contributor
              </span>
              <div className="flex items-baseline gap-1.5 mt-2">
                <span className={cn("text-2xl font-extrabold num", metrics.returned > 0 ? "text-warning" : "text-muted-foreground")}>
                  {metrics.returned}
                </span>
                <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">
                  Discrepancies
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground mt-3 block">
                Returned for correction notes
              </span>
            </PanelCard>
          </>
        ) : (
          <>
            <PanelCard className="p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                Awaiting Data Entry
              </span>
              <div className="flex items-baseline gap-1.5 mt-2">
                <span className={cn("text-2xl font-extrabold num", metrics.pending > 0 ? "text-warning" : "text-success")}>
                  {metrics.pending}
                </span>
                <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">
                  Tasks
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground mt-3 block">
                Please enter actuals for the current period
              </span>
            </PanelCard>

            <PanelCard className="p-4 flex flex-col justify-between">
              <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                Returned / Rejected
              </span>
              <div className="flex items-baseline gap-1.5 mt-2">
                <span className={cn("text-2xl font-extrabold num", metrics.returned > 0 ? "text-destructive" : "text-muted-foreground")}>
                  {metrics.returned}
                </span>
                <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">
                  Needs Correction
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground mt-3 block">
                Entries returned with auditor remarks
              </span>
            </PanelCard>
          </>
        )}

        <PanelCard className="p-4 flex flex-col justify-between">
          <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
            Approved Entries
          </span>
          <div className="flex items-baseline gap-1.5 mt-2">
            <span className="text-2xl font-extrabold text-success num">
              {metrics.approved}
            </span>
            <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">
              Signed Off
            </span>
          </div>
          <span className="text-[10px] text-muted-foreground mt-3 block">
            Locked from editing
          </span>
        </PanelCard>
      </div>

      <PanelCard className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
          <div className="space-y-1">
            <Label className="text-[11.5px] font-semibold text-muted-foreground">Project</Label>
            <Select value={selectedProject} onValueChange={(val) => { setSelectedProject(val); setSelectedSite("all"); }}>
              <SelectTrigger className="h-8 text-[12px] bg-background">
                <SelectValue placeholder="All Projects" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Projects</SelectItem>
                {projectOptions.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="text-[11.5px] font-semibold text-muted-foreground">Site / Facility</Label>
            <Select value={selectedSite} onValueChange={setSelectedSite} disabled={siteOptions.length === 0}>
              <SelectTrigger className="h-8 text-[12px] bg-background">
                <SelectValue placeholder="All Sites" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sites</SelectItem>
                {siteOptions.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.name} ({s.siteopsCode})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="text-[11.5px] font-semibold text-muted-foreground">Reporting Period</Label>
            <Select value={selectedPeriod} onValueChange={setSelectedPeriod}>
              <SelectTrigger className="h-8 text-[12px] bg-background">
                <SelectValue placeholder="All Periods" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Periods</SelectItem>
                {PERIODS.map(p => (
                  <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="text-[11.5px] font-semibold text-muted-foreground">Status</Label>
            <Select value={selectedStatus} onValueChange={setSelectedStatus}>
              <SelectTrigger className="h-8 text-[12px] bg-background">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="Pending Entry">Pending Entry</SelectItem>
                <SelectItem value="Draft">Draft</SelectItem>
                <SelectItem value="Submitted">Submitted</SelectItem>
                <SelectItem value="Reviewed">Reviewed</SelectItem>
                <SelectItem value="Returned">Returned</SelectItem>
                <SelectItem value="Approved">Approved</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="text-[11.5px] font-semibold text-muted-foreground">Search</Label>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground/60" />
              <Input
                type="text"
                placeholder="Search indicator..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 pl-8 text-[12px] bg-background"
              />
            </div>
          </div>
        </div>
      </PanelCard>

      <PanelCard className="p-0 overflow-hidden">
        {filteredTasks.length === 0 ? (
          <EmptyState
            title="No items found"
            hint="Your filters returned no records or there are no indicators assigned to this category."
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/20">
                <TableRow className="border-b border-border/60 text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:bg-transparent">
                  <TableHead className="px-5 py-3.5 h-auto text-muted-foreground">Indicator Code & Description</TableHead>
                  <TableHead className="px-3 py-3.5 h-auto text-muted-foreground">Project / Site</TableHead>
                  <TableHead className="px-3 py-3.5 h-auto text-muted-foreground">Period</TableHead>
                  <TableHead className="px-3 py-3.5 h-auto text-muted-foreground">Entered Value</TableHead>
                  <TableHead className="px-3 py-3.5 h-auto text-muted-foreground">Status</TableHead>
                  <TableHead className="px-5 py-3.5 h-auto text-right text-muted-foreground">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="divide-y divide-border/40">
                {filteredTasks.map((t, idx) => {
                  const isPending = t.status === "Pending Entry";
                  const isDraft = t.status === "Draft";
                  const isSubmitted = t.status === "Submitted";
                  const isReviewed = t.status === "Reviewed";
                  const isReturned = t.status === "Returned";
                  const isApproved = t.status === "Approved";

                  return (
                    <TableRow
                      key={`${t.project}-${t.siteId}-${t.indicator.id}-${t.period}-${idx}`}
                      className="hover:bg-muted/30 transition-colors"
                    >
                      <TableCell className="px-5 py-3 max-w-[280px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-primary text-[10.5px] font-mono bg-primary/8 border border-primary/15 rounded px-1 py-0.5">
                              {t.indicator.id}
                            </span>
                            <span className="text-[12px] font-bold text-muted-foreground font-mono">
                              {t.indicator.scope}
                            </span>
                          </div>
                          <div className="font-semibold text-foreground text-[12.5px] truncate mt-1" title={t.indicator.name}>
                            {t.indicator.name}
                          </div>
                          {isReturned && t.returnReason && (
                            <div className="mt-1 text-[11px] text-warning bg-warning/5 border border-warning/15 rounded-lg p-2 leading-relaxed">
                              <span className="font-bold">Auditor remark:</span> {t.returnReason}
                            </div>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="px-3 py-3">
                        <div className="font-semibold text-foreground text-[12.5px]">{t.project}</div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span>{t.siteName}</span>
                        </div>
                      </TableCell>

                      <TableCell className="px-3 py-3 font-medium text-foreground num">
                        {t.periodLabel}
                      </TableCell>

                      <TableCell className="px-3 py-3 font-semibold num text-[13px]">
                        {t.value !== null && t.value !== undefined ? (
                          <div className="flex items-baseline gap-1">
                            <span className="text-foreground">{t.value}</span>
                            <span className="text-[10px] text-muted-foreground font-normal">{t.indicator.unit}</span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground/60 italic">—</span>
                        )}
                      </TableCell>

                      <TableCell className="px-3 py-3">
                        <span className={cn(
                          "inline-flex h-5 items-center rounded-md border px-1.5 text-[10px] font-bold",
                          isPending && "bg-muted/80 text-muted-foreground border-border/60",
                          isDraft && "bg-warning/10 text-warning border-warning/20",
                          isSubmitted && "bg-primary/10 text-primary border-primary/20",
                          isReviewed && "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
                          isReturned && "bg-destructive/10 text-destructive border-destructive/20",
                          isApproved && "bg-success/10 text-success border-success/20"
                        )}>
                          {t.status}
                        </span>
                      </TableCell>

                      <TableCell className="px-5 py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          {esgRole === "reviewer" && isSubmitted && (
                            <>
                              <Button
                                size="sm"
                                onClick={() => handleReview(t)}
                                className="h-7 text-[11px] font-bold bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg"
                              >
                                Mark Reviewed
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleReturn(t)}
                                className="h-7 text-[11px] font-bold text-warning border-warning/30 hover:bg-warning/5 rounded-lg"
                              >
                                Return
                              </Button>
                            </>
                          )}

                          {esgRole === "approver" && (isSubmitted || isReviewed) && (
                            <>
                              <Button
                                size="sm"
                                onClick={() => handleApprove(t)}
                                className="h-7 text-[11px] font-bold bg-success hover:bg-success/90 text-success-foreground rounded-lg"
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleReturn(t)}
                                className="h-7 text-[11px] font-bold text-warning border-warning/30 hover:bg-warning/5 rounded-lg"
                              >
                                Return
                              </Button>
                            </>
                          )}

                          {!isReviewerOrApprover && (isPending || isDraft || isReturned) && (
                            <Button
                              size="sm"
                              variant={isPending ? "default" : "outline"}
                              className={cn(
                                "h-7 text-[11px] font-semibold gap-1 rounded-lg cursor-pointer px-2.5",
                                isPending && "bg-primary hover:bg-primary/90 text-primary-foreground"
                              )}
                              onClick={() => {
                                onOpenForm(t.reportType, t.recordId, t.project, t.siteId, t.period);
                              }}
                            >
                              {isPending ? "Enter Data" : "Edit"}
                              <ArrowRight className="h-3 w-3" />
                            </Button>
                          )}

                          {(isApproved || (esgRole === "reviewer" && (isReviewed || isApproved))) && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-[11px] gap-1 rounded-lg px-2.5"
                              onClick={() => {
                                onOpenForm(t.reportType, t.recordId, t.project, t.siteId, t.period);
                              }}
                            >
                              <Eye className="h-3.5 w-3.5" /> View
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </PanelCard>

      {returnTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-[4px]">
          <PanelCard className="w-full max-w-md p-6 border-warning/30 bg-card shadow-elevated">
            <div className="flex items-center gap-2 text-warning mb-3">
              <AlertCircle className="h-5 w-5" />
              <h4 className="text-[15px] font-extrabold text-foreground">Return for Correction</h4>
            </div>
            <p className="text-[12px] text-muted-foreground mb-4">
              Specify why the submitted value for <span className="font-semibold text-foreground">{returnTask.indicator.name}</span> at <span className="font-semibold text-foreground">{returnTask.siteName}</span> ({returnTask.periodLabel}) is being returned.
            </p>
            <div className="space-y-3">
              <Label htmlFor="reason" className="text-[11.5px] font-bold text-muted-foreground font-semibold">Correction Notes / Reason</Label>
              <textarea
                id="reason"
                rows={3}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="E.g., Please cross-reference with the attached utility bill; consumption seems unusually high."
                className="w-full rounded-xl border border-border bg-card/85 p-2.5 text-[12px] focus:outline-none focus:border-primary/60 placeholder:text-muted-foreground/45"
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setReturnTask(null);
                    setReturnReason("");
                  }}
                  className="text-[11.5px] font-bold cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={submitReturn}
                  className="text-[11.5px] font-bold bg-warning hover:bg-warning/95 text-warning-foreground cursor-pointer"
                >
                  Confirm Return
                </Button>
              </div>
            </div>
          </PanelCard>
        </div>
      )}
    </div>
  );
}

/* --------------------------------- overview -------------------------------- */

export function OverviewTab({ deepLinkRecordId }: { deepLinkRecordId?: string }) {
  const {
    scope,
    setScope,
    audience,
    goto,
    period,
    audit,
    monitoring,
    policy,
    projectId: selectedProjectId,
    setProjectId: setSelectedProjectId,
    sites,
  } = useEsg();
  const [panel, setPanel] = useState<PanelSel>(null);
  const [view, setView] = useState<"matrix" | "graph">("matrix");
  const loading = useStubLoad(JSON.stringify(scope) + audience + selectedProjectId);
  const reduce = useReducedMotion();

  const [activeForm, setActiveForm] = useState<any>(null);
  const [editRecordId, setEditRecordId] = useState<string | null>(null);
  const [initialProject, setInitialProject] = useState<string | undefined>(undefined);
  const [initialSite, setInitialSite] = useState<string | undefined>(undefined);
  const [initialPeriod, setInitialPeriod] = useState<string | undefined>(undefined);

  const currentUser = getCurrentUser();
  const esgRole = currentUser ? getRoleFromEmail(currentUser.email) : "esg_team";
  const roleConfig = ESG_ROLES_CONFIG[esgRole] || ESG_ROLES_CONFIG.esg_team;

  // New sub-tab state for managers/teams
  const [subTab, setSubTab] = useState<"dashboard" | "approvals" | "escalations">("dashboard");
  const [reviewItem, setReviewItem] = useState<any>(null);
  const [approvalFilter, setApprovalFilter] = useState<"all" | "pending" | "today" | "overdue" | "escalated">("all");
  const [returnTask, setReturnTask] = useState<any>(null);
  const [returnReason, setReturnReason] = useState("");
  const [refreshApprovalTrigger, setRefreshApprovalTrigger] = useState(0);

  // Load audit trail from localStorage
  const auditTrails = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem("voltline-audit-trail") || "[]");
    } catch {
      return [];
    }
  }, [refreshApprovalTrigger]);

  const addAuditTrailEntry = (task: any, action: string, previousStatus: string, newStatus: string, reason = "") => {
    try {
      const logs = JSON.parse(localStorage.getItem("voltline-audit-trail") || "[]");
      const newLog = {
        id: `audit-${Date.now()}`,
        user: currentUser?.name || currentUser?.email || "ESG Team User",
        role: roleConfig.label,
        project: task.projectSite ? task.projectSite.split(" / ")[0] : "General",
        site: task.projectSite ? task.projectSite.split(" / ")[1] : "N/A",
        record: task.recordName,
        action,
        timestamp: new Date().toISOString(),
        previousStatus,
        newStatus,
        reason,
        escalationLevel: task.escalation,
        resolvedByMaster: task.type === "indicator" ? "Indicator Master / Sites Integration" : task.type === "policy" ? "Policy Master" : "Compliance Checklist"
      };
      localStorage.setItem("voltline-audit-trail", JSON.stringify([newLog, ...logs]));
    } catch {
      // ignore
    }
  };

  const approvalTasks = useMemo(() => {
    const list: any[] = [];
    let savedRecords: any[] = [];
    try {
      savedRecords = JSON.parse(localStorage.getItem("voltline-report-records") || "[]");
    } catch {
      savedRecords = [];
    }

    // A. Mapped Indicator submissions
    savedRecords.forEach((r: any) => {
      if (r.reportType !== "nc" && (r.status === "Submitted" || r.status === "Reviewed")) {
        const firstIndId = Object.keys(r.indicatorValues || {})[0];
        const ind = INDICATORS.find(i => i.id === firstIndId);
        if (!ind) return;

        const site = sites.state.sites.find((s) => s.id === r.site || s.name === r.site || s.siteopsCode === r.site);
        const siteName = site?.name || r.site || "Charging Site";
        const projName = site?.projectName || site?.companyName || r.project || "Transvolt Depot";
        const ownerName = site?.teamNames?.site_manager || site?.teamNames?.esg || "Site Manager";

        // Role-based visibility and scope filters
        if (esgRole !== "esg_team" && esgRole !== "admin") {
          if (esgRole === "reviewer" && r.status !== "Submitted") return;
          if (esgRole === "approver" && r.status !== "Reviewed" && r.status !== "Submitted") return;
        }

        const daysOverdue = r.dueDate ? Math.floor((ESG_TODAY.getTime() - new Date(r.dueDate).getTime()) / (1000 * 60 * 60 * 24)) : 0;
        const esc = getActiveEscalationForSource(r.id);

        list.push({
          id: r.id,
          recordName: ind.name,
          module: "ESG Data Portal",
          projectSite: `${projName} / ${siteName}`,
          period: r.reportingPeriod,
          submittedBy: `${ownerName} (Operations)`,
          dueDate: r.dueDate || "10 Aug 2026",
          priority: daysOverdue > 5 ? "High" : "Medium",
          status: r.status,
          escalation: esc ? `Level ${esc.level}` : "Level 0",
          rawRecord: r,
          type: "indicator",
          indicator: ind,
          value: r.indicatorValues[firstIndId]?.actual,
          unit: ind.unit,
          ghgContext: ind.scope && ind.scope !== "N/A" ? {
            parameter: ind.name,
            scope: ind.scope,
            unit: ind.unit,
            factor: ind.factor,
            formula: ind.formula,
            source: "IPCC Emission Guidelines / Central Electricity Authority",
          } : null,
          acts: ["Electricity Act 2003"],
        });
      }
    });

    // B. Mapped Policies
    POLICIES.forEach((p) => {
      const pVersions = policy.policyVersions(p.id);
      const latest = pVersions[0];

      if (latest && latest.status === "submitted") {
        const ownerName = personById(p.ownerId)?.name || "Compliance Owner";
        list.push({
          id: p.id,
          recordName: `Policy Review: ${p.name}`,
          module: "ESMS",
          projectSite: `Corporate / ${entityById(p.entityId)?.short || "HQ"}`,
          period: p.reviewDue,
          submittedBy: ownerName,
          dueDate: p.reviewDue,
          priority: "Medium",
          status: "Submitted",
          escalation: "Level 0",
          type: "policy",
          policy: p,
          version: latest.version,
          acts: ["Companies Act 2013", "SEBI Listing Obligations"],
        });
      }
    });

    // C. Mapped Site Compliances & Licences
    sites.state.siteCompliances.forEach((sc) => {
      const view = deriveView(sc, sites.state);
      if (!view) return;
      if (view.status === "expired" || view.status === "missing" || view.status === "rejected") {
        const site = sites.state.sites.find((s) => s.id === sc.siteId);
        const subcat = sites.state.subcategories.find((c) => c.id === view.item.subcategoryId);
        const cat = subcat ? sites.state.categories.find((c) => c.id === subcat.categoryId) : undefined;
        const ownerName = sc.ownerName || site?.teamNames?.site_manager || "Site Manager";
        const esc = getActiveEscalationForSource(sc.id);

        list.push({
          id: sc.id,
          recordName: view.item.name,
          module: "Site Compliance",
          projectSite: `${site?.name || "Site"} / ${cat?.name || "General"}`,
          period: view.item.hasExpiry ? "Renewable" : "One-Time Approval",
          submittedBy: ownerName,
          dueDate: view.effective?.expiryDate || "Pending Upload",
          priority: view.status === "expired" ? "High" : "Medium",
          status: view.status === "expired" ? "Expired" : view.status === "rejected" ? "Rejected" : "Missing",
          escalation: esc ? `Level ${esc.level}` : view.status === "expired" ? "Level 1" : "Level 0",
          type: "permit",
          permit: view,
          acts: [view.item.authority || "Regulatory Body"],
        });
      }
    });

    return list;
  }, [esgRole, policy, refreshApprovalTrigger, sites.state.sites, sites.state.siteCompliances, sites.state]);

  const filteredApprovalTasks = useMemo(() => {
    return approvalTasks.filter((t) => {
      if (approvalFilter === "pending") return t.status === "Submitted" || t.status === "Pending";
      if (approvalFilter === "today") return t.dueDate === "2026-07-15" || t.dueDate === "2026-07-16"; // mock due today
      if (approvalFilter === "overdue") return t.escalation !== "Level 0";
      if (approvalFilter === "escalated") return t.escalation.startsWith("Level 2") || t.escalation.startsWith("Level 3");
      return true;
    });
  }, [approvalTasks, approvalFilter]);

  const approvalMetrics = useMemo(() => {
    return {
      pending: approvalTasks.filter(t => t.status === "Submitted" || t.status === "Pending").length,
      today: approvalTasks.filter(t => t.dueDate === "2026-07-15" || t.dueDate === "2026-07-16").length,
      overdue: approvalTasks.filter(t => t.escalation !== "Level 0").length,
      escalated: approvalTasks.filter(t => t.escalation.startsWith("Level 2") || t.escalation.startsWith("Level 3")).length,
    };
  }, [approvalTasks]);

  // SLA Action Handlers
  const handleApproveTask = (task: any) => {
    if (task.type === "indicator") {
      try {
        const records = JSON.parse(localStorage.getItem("voltline-report-records") || "[]");
        const nextStatus = esgRole === "reviewer" ? "Reviewed" : "Approved";
        const updated = records.map((r: any) => {
          if (r.id === task.id) {
            return { ...r, status: nextStatus };
          }
          return r;
        });
        localStorage.setItem("voltline-report-records", JSON.stringify(updated));
        addAuditTrailEntry(task, "Approve", task.status, nextStatus);
        setRefreshApprovalTrigger(prev => prev + 1);
        setReviewItem(null);
        toast.success(`Record marked as ${nextStatus}`);
      } catch {
        toast.error("Failed to approve");
      }
    } else if (task.type === "policy") {
      policy.decidePolicyVersion(task.id, "approved");
      addAuditTrailEntry(task, "Approve", "Submitted", "Approved");
      setRefreshApprovalTrigger(prev => prev + 1);
      setReviewItem(null);
      toast.success("Policy approved");
    } else if (task.type === "permit") {
      // Simulate permit renew approved
      toast.success("Compliance licence marked resolved");
      addAuditTrailEntry(task, "Resolve", "Overdue", "Valid");
      setRefreshApprovalTrigger(prev => prev + 1);
      setReviewItem(null);
    }
  };

  const handleReturnTask = (task: any, reason: string) => {
    if (!reason.trim()) {
      toast.error("Correction comment is required");
      return;
    }

    if (task.type === "indicator") {
      try {
        const records = JSON.parse(localStorage.getItem("voltline-report-records") || "[]");
        const updated = records.map((r: any) => {
          if (r.id === task.id) {
            return { ...r, status: "Returned", returnReason: reason };
          }
          return r;
        });
        localStorage.setItem("voltline-report-records", JSON.stringify(updated));
        addAuditTrailEntry(task, "Return for Correction", task.status, "Returned", reason);
        setRefreshApprovalTrigger(prev => prev + 1);
        setReviewItem(null);
        setReturnTask(null);
        setReturnReason("");
        toast.info("Record returned to contributor");
      } catch {
        toast.error("Failed to return record");
      }
    } else if (task.type === "policy") {
      policy.decidePolicyVersion(task.id, "rejected");
      addAuditTrailEntry(task, "Reject/Return", "Submitted", "Draft", reason);
      setRefreshApprovalTrigger(prev => prev + 1);
      setReviewItem(null);
      setReturnTask(null);
      setReturnReason("");
      toast.info("Policy rejected & returned to contributor");
    } else if (task.type === "permit") {
      toast.info("Compliance item queried");
      addAuditTrailEntry(task, "Return", "Overdue", "Overdue", reason);
      setRefreshApprovalTrigger(prev => prev + 1);
      setReviewItem(null);
      setReturnTask(null);
      setReturnReason("");
    }
  };

  const handleRejectTask = (task: any) => {
    if (task.type === "indicator") {
      try {
        const records = JSON.parse(localStorage.getItem("voltline-report-records") || "[]");
        const updated = records.map((r: any) => {
          if (r.id === task.id) {
            return { ...r, status: "Rejected" };
          }
          return r;
        });
        localStorage.setItem("voltline-report-records", JSON.stringify(updated));
        addAuditTrailEntry(task, "Reject", task.status, "Rejected");
        setRefreshApprovalTrigger(prev => prev + 1);
        setReviewItem(null);
        toast.error("Record rejected");
      } catch {
        toast.error("Failed to reject");
      }
    } else {
      toast.error("Record rejected");
      addAuditTrailEntry(task, "Reject", "Pending", "Rejected");
      setRefreshApprovalTrigger(prev => prev + 1);
      setReviewItem(null);
    }
  };

  // Sync bell deep link
  useEffect(() => {
    if (deepLinkRecordId) {
      setSubTab("approvals");
      const matched = approvalTasks.find(t => t.id === deepLinkRecordId);
      if (matched) {
        setReviewItem(matched);
      }
    }
  }, [deepLinkRecordId, approvalTasks]);

  if (activeForm) {
    return (
      <ReportDataEntryForm
        reportType={activeForm}
        editRecordId={editRecordId}
        initialProject={initialProject}
        initialSite={initialSite}
        initialPeriod={initialPeriod}
        onCancel={() => {
          setActiveForm(null);
          setEditRecordId(null);
          setInitialProject(undefined);
          setInitialSite(undefined);
          setInitialPeriod(undefined);
        }}
      />
    );
  }

  if (roleConfig.isContributorOnly) {
    return (
      <ContributorWorkspace
        esgRole={esgRole}
        roleConfig={roleConfig}
        activePeriod={period}
        scope={scope}
        onOpenForm={(reportType, recordId, project, siteId, periodId) => {
          setActiveForm(reportType);
          setEditRecordId(recordId);
          setInitialProject(project);
          setInitialSite(siteId);
          setInitialPeriod(periodId);
        }}
      />
    );
  }

  function SeverityDot({ level }: { level: "critical" | "warning" | "healthy" }) {
    const bg =
      level === "critical"
        ? "bg-destructive animate-pulse"
        : level === "warning"
          ? "bg-warning"
          : "bg-success";
    return <span className={cn("inline-block h-2 w-2 rounded-full", bg)} />;
  }

  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(selectedProjectId || null);

  const activeSite = useMemo(() => {
    return selectedSiteId
      ? sites.state.sites.find((s) => s.id === selectedSiteId) || null
      : null;
  }, [selectedSiteId, sites.state.sites]);

  const handleSelectSite = (site: Site) => {
    setScope({ entityId: site.entityId });
    setSelectedSiteId(site.id);
    setSelectedProjectId(site.id);
    setPanel(null);
  };

  const handleClearSite = () => {
    setScope({});
    setSelectedSiteId(null);
    setSelectedProjectId(null);
    setPanel(null);
  };

  const external = audience === "external";

  // Calculate compliance views & counts for active site or all sites
  const siteComplianceViews = useMemo(() => {
    if (activeSite) {
      return sites.state.siteCompliances
        .filter((sc) => sc.siteId === activeSite.id)
        .map((sc) => deriveView(sc, sites.state))
        .filter(Boolean) as ComplianceView[];
    }
    return sites.state.siteCompliances
      .map((sc) => deriveView(sc, sites.state))
      .filter(Boolean) as ComplianceView[];
  }, [activeSite, sites.state.siteCompliances, sites.state]);

  const siteCounts = useMemo(() => countStatuses(siteComplianceViews), [siteComplianceViews]);

  // NC/monitoring calculations for detail tiles
  const ncRegisterApi = useNcRegisterApi(
    audience,
    activeSite ? { entityId: activeSite.entityId } : scope,
    period,
    audit,
    monitoring,
  );
  const ncRegister = ncRegisterApi.data;
  const openNcItems = ncRegister.filter(
    (r) =>
      (r.source === "internal-audit" || r.source === "external-audit") &&
      r.actionStatus !== "closed",
  );
  const breachItems = ncRegister.filter((r) => r.source === "monitoring");

  const openActions = useMemo(() => {
    return ESAP_ACTIONS.filter((a) => a.status !== "closed").filter((a) => {
      const entityId = esapActionEntityId(a);
      if (activeSite) return entityId === activeSite.entityId;
      return entityId ? inScope({ entityId }, { entityId: scope.entityId }) : true;
    });
  }, [activeSite, scope.entityId]);

  // Deep-links
  useEffect(() => {
    if (!deepLinkRecordId) return;
    const sc = sites.state.siteCompliances.find((c) => c.id === deepLinkRecordId);
    if (sc) {
      if (sc.siteId) {
        setSelectedSiteId(sc.siteId);
        setSelectedProjectId(sc.siteId);
      }
      const view = deriveView(sc, sites.state);
      if (view) {
        setPanel({ kind: "status", status: view.status });
      }
    }
  }, [deepLinkRecordId, sites.state]);

  const panelViews = useMemo(() => {
    if (!panel) return [];
    if (panel.kind === "status") {
      return siteComplianceViews.filter((v) => v.status === panel.status);
    }
    if (panel.kind === "all") {
      return siteComplianceViews.filter((v) => v.status !== "na");
    }
    return [];
  }, [panel, siteComplianceViews]);

  const panelMeta = useMemo(() => {
    if (!panel) return null;
    if (panel.kind === "status") {
      const meta = STATUS_META[panel.status];
      return {
        accent: meta.color,
        title: meta.label,
        blurb: meta.hint,
        count: panelViews.length,
      };
    }
    if (panel.kind === "all") {
      return {
        accent: "var(--color-primary)",
        title: "All Tracked Compliances",
        blurb: "Complete list of statutory and operational items tracked for this site.",
        count: panelViews.length,
      };
    }
    if (panel.kind === "actions") {
      return {
        accent: "var(--color-chart-2)",
        title: "Open ESAP Actions",
        blurb: "Corrective actions from site assessment & audit findings.",
        count: openActions.length,
      };
    }
    if (panel.kind === "openNc") {
      return {
        accent: "var(--color-destructive)",
        title: "Open Non-Conformities",
        blurb: "Internal & external audit findings awaiting resolution.",
        count: openNcItems.length,
      };
    }
    if (panel.kind === "breaches") {
      return {
        accent: "var(--color-warning)",
        title: "Monitoring Breaches",
        blurb: "Site environmental telemetry exceeding operational thresholds.",
        count: breachItems.length,
      };
    }
    return null;
  }, [panel, panelViews.length, openActions.length, openNcItems.length, breachItems.length]);

  return (
    <div className="space-y-6">
      {!roleConfig.isContributorOnly && (
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-card border border-border/60 rounded-xl p-3 shadow-sm">
          <div className="flex gap-2">
            {(["dashboard", "approvals", "escalations"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setSubTab(tab)}
                className={cn(
                  "text-[12px] px-4 py-1.5 rounded-lg font-bold capitalize transition-all cursor-pointer",
                  subTab === tab
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "bg-transparent text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                )}
              >
                {tab === "approvals" ? "Approval Center" : tab === "escalations" ? "Escalation Matrix" : "Governance Dashboard"}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
            <span className="text-[11px] text-muted-foreground font-semibold uppercase tracking-wider">
              {esgRole === "esg_team" ? "ESG Sustainability Lead" : esgRole === "reviewer" ? "ESG Compliance Reviewer" : esgRole === "approver" ? "ESG Approver" : "Administrator"}
            </span>
          </div>
        </div>
      )}

      {subTab === "approvals" && (
        <ApprovalCenterUI
          filteredApprovalTasks={filteredApprovalTasks}
          approvalMetrics={approvalMetrics}
          approvalFilter={approvalFilter}
          setApprovalFilter={setApprovalFilter}
          reviewItem={reviewItem}
          setReviewItem={setReviewItem}
          returnTask={returnTask}
          setReturnTask={setReturnTask}
          returnReason={returnReason}
          setReturnReason={setReturnReason}
          handleApproveTask={handleApproveTask}
          handleReturnTask={handleReturnTask}
          handleRejectTask={handleRejectTask}
        />
      )}

      {subTab === "escalations" && (
        <EscalationMatrixUI
          auditTrails={auditTrails}
        />
      )}

      {subTab === "dashboard" && (
        <>
          {activeSite ? (
            // Selected Site Overview Dashboard
            <div className="space-y-6">
              {/* Back button and breadcrumb */}
              <div className="flex items-center gap-3 border-b border-border/40 pb-3">
                <button
                  onClick={handleClearSite}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border/60 bg-card/60 text-muted-foreground transition-all hover:bg-muted/80 hover:text-foreground hover:-translate-x-0.5 active:scale-95 cursor-pointer outline-none shadow-sm"
                  aria-label="Back to all sites"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <span className="h-4 w-[1px] bg-border/60" />
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-bold text-foreground tracking-tight select-none">
                    All Sites
                  </span>
                  <span className="text-muted-foreground/60 text-[12px]">/</span>
                  <span className="text-[13px] font-bold text-primary tracking-tight select-none">
                    {activeSite.name}
                  </span>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => goto("sites")}
                    className="h-8 text-[11px] gap-1.5 rounded-lg cursor-pointer"
                  >
                    <span>Open in Sites Module</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              {/* Selected Site Header Card */}
              <PanelCard className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-primary font-mono">
                      {activeSite.siteopsCode}
                    </span>
                    <span className="text-muted-foreground/40">•</span>
                    <span className="text-[11px] text-muted-foreground">
                      {activeSite.companyName || activeSite.projectName || "Transvolt Mobility"}
                    </span>
                  </div>
                  <h2 className="text-[20px] font-bold tracking-tight mt-0.5 text-foreground leading-snug">
                    {activeSite.name}
                  </h2>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-2.5 text-[11.5px] text-muted-foreground">
                    <span>
                      Location: <strong className="text-foreground font-medium">{activeSite.location || "N/A"}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Type:{" "}
                      <strong className="text-foreground font-medium">
                        {sites.state.siteTypes.find((t) => t.id === activeSite.siteTypeId)?.label || activeSite.siteTypeId}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Stage:{" "}
                      <strong className="text-foreground font-medium capitalize">
                        {activeSite.stage === "operational" ? "Operational" : "Under Construction"}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      COD Date:{" "}
                      <strong className="text-foreground font-medium">
                        {activeSite.codDate ? fmtDate(activeSite.codDate) : "Pending"}
                      </strong>
                    </span>
                    <span>·</span>
                    <span>
                      Manager:{" "}
                      <strong className="text-foreground font-medium">
                        {activeSite.teamNames?.site_manager || activeSite.teamNames?.esg || "Site Team"}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-right">
                    <div className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">
                      Compliance Health
                    </div>
                    <span
                      className={cn(
                        "inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase mt-1 tracking-wider border",
                        siteCounts.expired > 0 || siteCounts.missing > 0
                          ? "bg-destructive/12 text-destructive border-destructive/25 animate-pulse"
                          : siteCounts.expiring > 0
                            ? "bg-warning/12 text-warning border-warning/25"
                            : "bg-success/12 text-success border-success/25"
                      )}
                    >
                      {siteCounts.expired > 0
                        ? `${siteCounts.expired} Expired`
                        : siteCounts.missing > 0
                          ? `${siteCounts.missing} Missing`
                          : siteCounts.expiring > 0
                            ? `${siteCounts.expiring} Expiring`
                            : "Fully Compliant"}
                    </span>
                  </div>
                  <div className="h-10 w-[1px] bg-border/40" />
                  <div className="text-right">
                    <div className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">
                      Completion
                    </div>
                    <div className="flex items-baseline justify-end gap-1 mt-0.5">
                      <span className="text-[18px] font-extrabold text-foreground num">
                        {siteCounts.total > 0 ? Math.round((siteCounts.done / siteCounts.total) * 100) : 0}%
                      </span>
                      <span className="text-[10.5px] text-muted-foreground font-mono">
                        ({siteCounts.done}/{siteCounts.total})
                      </span>
                    </div>
                  </div>
                </div>
              </PanelCard>

              {/* 6 Real KPI Tiles */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                <RiskTile
                  className="h-full"
                  label="Total Tracked"
                  value={String(siteCounts.total)}
                  hint="Applicable checklist items"
                  accent="var(--color-primary)"
                  active={panel?.kind === "all"}
                  onClick={() => setPanel(panel?.kind === "all" ? null : { kind: "all" })}
                />
                <RiskTile
                  className="h-full"
                  label="In Force (Valid)"
                  value={String(siteCounts.valid)}
                  hint="Verified & active licences"
                  accent="var(--color-success)"
                  active={panel?.kind === "status" && panel.status === "valid"}
                  onClick={() =>
                    setPanel(
                      panel?.kind === "status" && panel.status === "valid"
                        ? null
                        : { kind: "status", status: "valid" }
                    )
                  }
                />
                <RiskTile
                  className="h-full"
                  label="Expiring Soon"
                  value={String(siteCounts.expiring)}
                  hint="Inside renewal reminder window"
                  accent="var(--color-warning)"
                  active={panel?.kind === "status" && panel.status === "expiring"}
                  onClick={() =>
                    setPanel(
                      panel?.kind === "status" && panel.status === "expiring"
                        ? null
                        : { kind: "status", status: "expiring" }
                    )
                  }
                />
                <CriticalBeam
                  active={siteCounts.expired > 0}
                  size="pulse-inner"
                  className="h-full [&>div:not([data-beam-bloom])]:h-full"
                >
                  <RiskTile
                    className="h-full"
                    label="Expired"
                    value={String(siteCounts.expired)}
                    hint="Passed expiry date"
                    accent="var(--color-destructive)"
                    active={panel?.kind === "status" && panel.status === "expired"}
                    onClick={() =>
                      setPanel(
                        panel?.kind === "status" && panel.status === "expired"
                          ? null
                          : { kind: "status", status: "expired" }
                      )
                    }
                  />
                </CriticalBeam>
                <RiskTile
                  className="h-full"
                  label="Not Uploaded"
                  value={String(siteCounts.missing)}
                  hint="Awaiting initial document upload"
                  accent="var(--color-destructive)"
                  active={panel?.kind === "status" && panel.status === "missing"}
                  onClick={() =>
                    setPanel(
                      panel?.kind === "status" && panel.status === "missing"
                        ? null
                        : { kind: "status", status: "missing" }
                    )
                  }
                />
                <RiskTile
                  className="h-full"
                  label="In Review"
                  value={String(siteCounts.review)}
                  hint="Uploaded, awaiting audit signoff"
                  accent="var(--color-primary)"
                  active={panel?.kind === "status" && panel.status === "review"}
                  onClick={() =>
                    setPanel(
                      panel?.kind === "status" && panel.status === "review"
                        ? null
                        : { kind: "status", status: "review" }
                    )
                  }
                />
              </div>

              {/* Drilldown panel below site KPIs */}
              <AnimatePresence initial={false}>
                {panel && panelMeta && (
                  <motion.div
                    key={panel.kind === "status" ? panel.status : panel.kind}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, height: 0 }}
                    animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, height: "auto" }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, height: 0 }}
                    transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
                    style={{ overflow: "hidden" }}
                  >
                    <PanelCard accent={panelMeta.accent}>
                      <div
                        className="flex items-center justify-between gap-3 border-b px-5 py-3.5"
                        style={{
                          borderColor: `color-mix(in oklab, ${panelMeta.accent} 20%, transparent)`,
                          background: `color-mix(in oklab, ${panelMeta.accent} 7%, transparent)`,
                        }}
                      >
                        <div className="flex items-center gap-3">
                          <span
                            className="grid h-9 w-9 place-items-center rounded-xl"
                            style={{
                              background: `color-mix(in oklab, ${panelMeta.accent} 14%, transparent)`,
                              color: panelMeta.accent,
                            }}
                          >
                            <ClipboardList className="h-[18px] w-[18px]" aria-hidden />
                          </span>
                          <div>
                            <div className="flex items-center gap-2">
                              <h3 className="text-[15px] font-semibold tracking-tight">
                                {panelMeta.title}
                              </h3>
                              <span
                                className="num rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  background: `color-mix(in oklab, ${panelMeta.accent} 14%, transparent)`,
                                  color: panelMeta.accent,
                                }}
                              >
                                {panelMeta.count}
                              </span>
                            </div>
                            <p className="text-[12px] text-muted-foreground">{panelMeta.blurb}</p>
                          </div>
                        </div>
                        <button
                          onClick={() => setPanel(null)}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-border/60 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                          aria-label="Close details"
                        >
                          <X className="h-4 w-4" aria-hidden />
                        </button>
                      </div>

                      {panel.kind === "actions" ? (
                        <div className="max-h-[380px] overflow-auto">
                          {openActions.map((a) => {
                            const st = esapState(a);
                            const owner = personById(a.ownerId);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => goto("esms", { sub: "esap" })}
                                className="flex w-full items-center justify-between gap-4 border-b border-border/40 px-5 py-3 text-left transition-colors last:border-0 hover:bg-muted/40"
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-[12.5px] font-medium">{a.action}</div>
                                  <div className="truncate text-[11px] text-muted-foreground">
                                    {a.finding} · {owner?.name}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-3">
                                  <span
                                    className={cn(
                                      "num text-[12px] font-semibold",
                                      st === "overdue" ? "text-destructive" : "text-muted-foreground",
                                    )}
                                  >
                                    due {fmtDate(a.due)}
                                  </span>
                                  <ArrowRight
                                    className="h-3.5 w-3.5 text-muted-foreground/60"
                                    aria-hidden
                                  />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : panel.kind === "openNc" || panel.kind === "breaches" ? (
                        <NcItemList
                          items={panel.kind === "openNc" ? openNcItems : breachItems}
                          onOpen={(sub) => goto("esms", { sub })}
                        />
                      ) : (
                        <SiteChecklistDrillList
                          views={panelViews}
                          categories={sites.state.categories}
                          subcategories={sites.state.subcategories}
                          onOpenSite={() => goto("sites")}
                        />
                      )}
                    </PanelCard>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Quick Actions section */}
              <PanelCard className="p-5">
                <h3 className="text-[13.5px] font-bold uppercase tracking-wider text-muted-foreground mb-4">
                  Quick Actions & Operations
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <button
                    onClick={() => goto("sites")}
                    className="flex flex-col items-center justify-center p-4 rounded-xl border border-border/60 bg-card/40 hover:bg-muted/40 transition-colors text-center cursor-pointer active:scale-[0.98]"
                  >
                    <ClipboardCheck className="h-5 w-5 text-primary mb-1.5 opacity-80" />
                    <span className="text-[11.5px] font-semibold text-foreground">Site Checklist</span>
                    <span className="text-[9.5px] text-muted-foreground mt-0.5 font-mono">
                      Compliance documents
                    </span>
                  </button>
                  <button
                    onClick={() => goto("masters")}
                    className="flex flex-col items-center justify-center p-4 rounded-xl border border-border/60 bg-card/40 hover:bg-muted/40 transition-colors text-center cursor-pointer active:scale-[0.98]"
                  >
                    <Waypoints className="h-5 w-5 text-primary mb-1.5 opacity-80" />
                    <span className="text-[11.5px] font-semibold text-foreground">Setup Masters</span>
                    <span className="text-[9.5px] text-muted-foreground mt-0.5 font-mono">
                      Categories & rules
                    </span>
                  </button>
                  <button
                    onClick={() => goto("reports")}
                    className="flex flex-col items-center justify-center p-4 rounded-xl border border-border/60 bg-card/40 hover:bg-muted/40 transition-colors text-center cursor-pointer active:scale-[0.98]"
                  >
                    <BarChart3 className="h-5 w-5 text-primary mb-1.5 opacity-80" />
                    <span className="text-[11.5px] font-semibold text-foreground">Reports</span>
                    <span className="text-[9.5px] text-muted-foreground mt-0.5 font-mono">
                      Compliance summaries
                    </span>
                  </button>
                  <button
                    onClick={() => goto("esms")}
                    className="flex flex-col items-center justify-center p-4 rounded-xl border border-border/60 bg-card/40 hover:bg-muted/40 transition-colors text-center cursor-pointer active:scale-[0.98]"
                  >
                    <Activity className="h-5 w-5 text-primary mb-1.5 opacity-80" />
                    <span className="text-[11.5px] font-semibold text-foreground">ESMS & Telemetry</span>
                    <span className="text-[9.5px] text-muted-foreground mt-0.5 font-mono">
                      Policies & monitoring
                    </span>
                  </button>
                </div>
              </PanelCard>
            </div>
          ) : (
            // Initial Sites Workspace (Overview Landing Page)
            <div className="space-y-6">
              {/* Headline introduction */}
              <div className="flex items-center justify-between border-b border-border/30 pb-2.5">
                <span className="text-[12px] font-semibold text-foreground">
                  Select an onboarded charging site below to open its compliance dashboard.
                </span>
                <span className="text-[11px] text-muted-foreground font-mono">
                  {sites.state.sites.length} site{sites.state.sites.length !== 1 ? "s" : ""} active
                </span>
              </div>

              {sites.state.sites.length === 0 ? (
                <PanelCard className="p-12 text-center">
                  <EmptyState
                    title="No sites onboarded yet"
                    hint="Onboard charging depots in the Sites module to generate compliance checklists, track permits, and monitor operations."
                    actionLabel="Onboard First Site"
                    onAction={() => goto("sites")}
                  />
                </PanelCard>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {sites.state.sites.map((s) => {
                    const sViews = sites.state.siteCompliances
                      .filter((sc) => sc.siteId === s.id)
                      .map((sc) => deriveView(sc, sites.state))
                      .filter(Boolean) as ComplianceView[];
                    const counts = countStatuses(sViews);
                    const completionRate = counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : 0;
                    const siteType = sites.state.siteTypes.find((st) => st.id === s.siteTypeId);

                    const healthLevel: "critical" | "warning" | "healthy" =
                      counts.expired > 0 || counts.missing > 0
                        ? "critical"
                        : counts.expiring > 0
                          ? "warning"
                          : "healthy";

                    const healthLabel =
                      counts.expired > 0
                        ? `${counts.expired} Expired`
                        : counts.missing > 0
                          ? `${counts.missing} Missing`
                          : counts.expiring > 0
                            ? `${counts.expiring} Expiring`
                            : "Compliant";

                    return (
                      <div
                        key={s.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectSite(s)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleSelectSite(s);
                          }
                        }}
                        className="cursor-pointer rounded-2xl border border-border/60 bg-card p-5 shadow-elevated transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-primary/40 active:scale-[0.98] flex flex-col justify-between"
                      >
                        <div className="space-y-3.5 w-full">
                          {/* Top Row: Code & Health Dot */}
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-primary font-mono">
                                {s.siteopsCode}
                              </span>
                              <h4 className="font-semibold text-[14px] leading-snug text-foreground mt-0.5">
                                {s.name}
                              </h4>
                            </div>
                            <SeverityDot level={healthLevel} />
                          </div>

                          {/* Location & Stage info */}
                          <div className="text-[11.5px] space-y-1.5 pt-2 border-t border-border/30">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Location</span>
                              <span className="font-semibold text-foreground font-mono text-[11px]">
                                {s.location || "TBD"}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Type</span>
                              <span className="font-medium text-foreground">
                                {siteType?.label || s.siteTypeId}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Stage</span>
                              <span className="font-semibold text-foreground capitalize">
                                {s.stage === "operational" ? "Operational" : "Construction"}
                              </span>
                            </div>
                          </div>

                          {/* Progress Bar */}
                          <div className="pt-2 border-t border-border/30">
                            <div className="flex justify-between text-[11px] mb-1">
                              <span className="text-muted-foreground font-medium">Compliance Rate</span>
                              <span className="font-bold text-foreground num">{completionRate}%</span>
                            </div>
                            <div className="h-1.5 w-full bg-muted/60 rounded-full overflow-hidden">
                              <div
                                className={cn(
                                  "h-full rounded-full transition-all duration-500",
                                  healthLevel === "critical"
                                    ? "bg-destructive"
                                    : healthLevel === "warning"
                                      ? "bg-warning"
                                      : "bg-success"
                                )}
                                style={{ width: `${completionRate}%` }}
                              />
                            </div>
                          </div>

                          {/* Status Pills */}
                          <div className="mt-3 flex items-center justify-between border-t border-border/30 pt-3">
                            <span
                              className={cn(
                                "inline-block rounded px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider border",
                                healthLevel === "critical"
                                  ? "bg-destructive/12 text-destructive border-destructive/25"
                                  : healthLevel === "warning"
                                    ? "bg-warning/12 text-warning border-warning/25"
                                    : "bg-success/12 text-success border-success/25"
                              )}
                            >
                              {healthLabel}
                            </span>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              {counts.done}/{counts.total} items
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Site Compliance by Category Matrix & Graph */}
              <PanelCard>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-3.5">
                  <div>
                    <h3 className="text-[15px] font-semibold tracking-tight">
                      Site Compliance by Category
                    </h3>
                    <p className="text-[12px] text-muted-foreground">
                      {external
                        ? "Curated view — aggregate compliance status across all active sites."
                        : "Click any cell to drill into the compliance records and certificates for that site."}
                    </p>
                  </div>
                  <Segmented
                    ariaLabel="View"
                    size="sm"
                    value={view}
                    onChange={setView}
                    options={[
                      { key: "matrix", label: "Cards", Icon: Grid3X3 },
                      { key: "graph", label: "Graph", Icon: BarChart3 },
                    ]}
                  />
                </div>

                {loading ? (
                  <LoadingRows rows={4} />
                ) : sites.state.sites.length === 0 ? (
                  <EmptyState
                    title="No sites onboarded yet"
                    hint="Onboard a site to view its compliance matrix across regulatory categories."
                    actionLabel="Onboard Site"
                    onAction={() => goto("sites")}
                  />
                ) : view === "matrix" ? (
                  <div className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
                    {sites.state.sites.map((s) => {
                      const siteCompliances = sites.state.siteCompliances.filter((sc) => sc.siteId === s.id);
                      return (
                        <div
                          key={s.id}
                          className="rounded-2xl border border-border/60 bg-background/60 p-4 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <button
                                type="button"
                                onClick={() => handleSelectSite(s)}
                                className="text-left text-[13.5px] font-semibold text-foreground underline-offset-2 hover:text-primary hover:underline cursor-pointer"
                              >
                                {s.name}
                              </button>
                              <div className="text-[11px] text-muted-foreground font-mono">
                                {s.siteopsCode} · {s.location || "Location TBD"}
                              </div>
                            </div>
                            <span
                              className={cn(
                                "rounded px-1.5 py-0.5 text-[9px] font-bold uppercase",
                                s.stage === "operational" ? "bg-success/10 text-success" : "bg-warning/10 text-warning"
                              )}
                            >
                              {s.stage}
                            </span>
                          </div>

                          <ul className="space-y-2 border-t border-border/50 pt-3">
                            {sites.state.categories.map((cat) => {
                              const catItemIds = new Set(
                                sites.state.items
                                  .filter((i) => {
                                    const sub = sites.state.subcategories.find((sc) => sc.id === i.subcategoryId);
                                    return sub?.categoryId === cat.id;
                                  })
                                  .map((i) => i.id)
                              );
                              const cellViews = siteCompliances
                                .filter((sc) => catItemIds.has(sc.itemId))
                                .map((sc) => deriveView(sc, sites.state))
                                .filter(Boolean) as ComplianceView[];
                              const c = countStatuses(cellViews);

                              return (
                                <li key={cat.id} className="flex items-center justify-between gap-3 text-[11.5px]">
                                  <span className="text-muted-foreground">{cat.name}</span>
                                  {c.total === 0 ? (
                                    <span className="text-[11px] text-muted-foreground/50 font-mono">—</span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectSite(s)}
                                      className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-transform hover:scale-105 cursor-pointer"
                                      style={{
                                        background:
                                          c.expired > 0 || c.missing > 0
                                            ? "color-mix(in oklab, var(--color-destructive) 12%, transparent)"
                                            : c.expiring > 0
                                              ? "color-mix(in oklab, var(--color-warning) 12%, transparent)"
                                              : "color-mix(in oklab, var(--color-success) 12%, transparent)",
                                        color:
                                          c.expired > 0 || c.missing > 0
                                            ? "var(--color-destructive)"
                                            : c.expiring > 0
                                              ? "var(--color-warning)"
                                              : "var(--color-success)",
                                      }}
                                    >
                                      {c.expired > 0 || c.missing > 0 ? (
                                        <>
                                          <ShieldAlert className="h-3 w-3" />
                                          <span>{c.expired + c.missing}</span>
                                        </>
                                      ) : c.expiring > 0 ? (
                                        <>
                                          <CalendarClock className="h-3 w-3" />
                                          <span>{c.expiring}</span>
                                        </>
                                      ) : (
                                        <>
                                          <CircleCheck className="h-3 w-3" />
                                          <span>{c.valid}</span>
                                        </>
                                      )}
                                    </button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-4 p-5">
                    {sites.state.sites.map((s) => {
                      const siteCompliances = sites.state.siteCompliances.filter((sc) => sc.siteId === s.id);
                      const views = siteCompliances
                        .map((sc) => deriveView(sc, sites.state))
                        .filter(Boolean) as ComplianceView[];
                      const c = countStatuses(views);
                      const pct = c.total > 0 ? Math.round((c.done / c.total) * 100) : 0;

                      return (
                        <div key={s.id} className="grid grid-cols-[160px_1fr_60px] items-center gap-4">
                          <div className="truncate text-[12.5px] font-medium text-foreground">
                            {s.name}
                          </div>
                          <div className="flex h-5 w-full gap-[2px] overflow-hidden rounded-md bg-muted/40 p-[1px]">
                            {c.valid > 0 && (
                              <div
                                className="h-full rounded-[3px] bg-success flex items-center justify-center text-[10px] font-bold text-white"
                                style={{ width: `${(c.valid / Math.max(1, c.total)) * 100}%` }}
                                title={`Valid: ${c.valid}`}
                              >
                                {c.valid}
                              </div>
                            )}
                            {c.expiring > 0 && (
                              <div
                                className="h-full rounded-[3px] bg-warning flex items-center justify-center text-[10px] font-bold text-white"
                                style={{ width: `${(c.expiring / Math.max(1, c.total)) * 100}%` }}
                                title={`Expiring: ${c.expiring}`}
                              >
                                {c.expiring}
                              </div>
                            )}
                            {(c.expired + c.missing) > 0 && (
                              <div
                                className="h-full rounded-[3px] bg-destructive flex items-center justify-center text-[10px] font-bold text-white"
                                style={{ width: `${((c.expired + c.missing) / Math.max(1, c.total)) * 100}%` }}
                                title={`Action Needed: ${c.expired + c.missing}`}
                              >
                                {c.expired + c.missing}
                              </div>
                            )}
                          </div>
                          <div className="num text-right text-[13px] font-semibold text-foreground">
                            {pct}%
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </PanelCard>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* --------------------------------- Approval Center & Escalation UI -------------------------------- */

interface ApprovalCenterUIProps {
  filteredApprovalTasks: any[];
  approvalMetrics: any;
  approvalFilter: string;
  setApprovalFilter: (f: any) => void;
  reviewItem: any;
  setReviewItem: (t: any) => void;
  returnTask: any;
  setReturnTask: (t: any) => void;
  returnReason: string;
  setReturnReason: (r: string) => void;
  handleApproveTask: (t: any) => void;
  handleReturnTask: (t: any, reason: string) => void;
  handleRejectTask: (t: any) => void;
}

function ApprovalCenterUI({
  filteredApprovalTasks,
  approvalMetrics,
  approvalFilter,
  setApprovalFilter,
  reviewItem,
  setReviewItem,
  returnTask,
  setReturnTask,
  returnReason,
  setReturnReason,
  handleApproveTask,
  handleReturnTask,
  handleRejectTask,
}: ApprovalCenterUIProps) {
  return (
    <div className="space-y-6">
      {/* Functional Filters Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { key: "pending", label: "Pending Reviews", count: approvalMetrics.pending, color: "text-warning", bg: "bg-warning/10" },
          { key: "today", label: "Due Today", count: approvalMetrics.today, color: "text-foreground", bg: "bg-muted" },
          { key: "overdue", label: "Overdue", count: approvalMetrics.overdue, color: "text-destructive", bg: "bg-destructive/10" },
          { key: "escalated", label: "Escalated", count: approvalMetrics.escalated, color: "text-destructive animate-pulse", bg: "bg-destructive/5" },
        ].map((f) => (
          <button
            key={f.key}
            onClick={() => setApprovalFilter(f.key as any)}
            className={cn(
              "p-4 rounded-xl border text-left transition-all hover:shadow-md cursor-pointer outline-none",
              approvalFilter === f.key
                ? "border-primary bg-primary/5 shadow-sm"
                : "border-border/60 bg-card/60"
            )}
          >
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
              {f.label}
            </span>
            <div className="flex items-baseline gap-1.5 mt-2">
              <span className={cn("text-2xl font-extrabold num", f.color)}>
                {f.count}
              </span>
              <span className="text-[10px] text-muted-foreground font-semibold">items</span>
            </div>
          </button>
        ))}
      </div>

      {/* Filter Stats bar */}
      <div className="flex justify-between items-center bg-card border border-border/40 rounded-xl px-4 py-3 shadow-sm">
        <span className="text-[12.5px] text-muted-foreground">
          Showing <span className="font-semibold text-foreground">{filteredApprovalTasks.length}</span> pending tasks
        </span>
        {approvalFilter !== "all" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setApprovalFilter("all")}
            className="h-8 text-[11px] rounded-lg"
          >
            Clear Filters
          </Button>
        )}
      </div>

      {/* Main Table */}
      <PanelCard>
        <div className="overflow-x-auto">
          <Table className="min-w-[800px]">
            <TableHeader className="bg-muted/30">
              <TableRow className="border-b border-border/60 text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:bg-transparent">
                <TableHead className="px-5 py-3 text-left font-medium h-auto text-muted-foreground">Record</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Module</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Project / Site</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Reporting Period</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Submitted By</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Due Date</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Escalation</TableHead>
                <TableHead className="px-5 py-3 text-right font-medium h-auto text-muted-foreground">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredApprovalTasks.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="px-5 py-8 text-center text-muted-foreground">
                    No pending records found matching this filter. All clean!
                  </TableCell>
                </TableRow>
              ) : (
                filteredApprovalTasks.map((task) => (
                  <TableRow key={task.id} className="border-b border-border/40 hover:bg-muted/15 last:border-0">
                    <TableCell className="px-5 py-3.5 font-bold text-foreground">
                      {task.recordName}
                    </TableCell>
                    <TableCell className="px-3 py-3.5 text-muted-foreground">
                      {task.module}
                    </TableCell>
                    <TableCell className="px-3 py-3.5 text-foreground font-semibold">
                      {task.projectSite}
                    </TableCell>
                    <TableCell className="px-3 py-3.5 text-muted-foreground">
                      {task.period}
                    </TableCell>
                    <TableCell className="px-3 py-3.5 text-foreground font-medium">
                      {task.submittedBy}
                    </TableCell>
                    <TableCell className="px-3 py-3.5 text-muted-foreground font-mono">
                      {task.dueDate}
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <span className={cn(
                        "rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase",
                        task.escalation !== "Level 0" ? "bg-destructive/10 text-destructive animate-pulse" : "bg-muted text-muted-foreground"
                      )}>
                        {task.escalation}
                      </span>
                    </TableCell>
                    <TableCell className="px-5 py-3.5 text-right">
                      <Button
                        size="sm"
                        className="h-8 text-[11.5px] rounded-lg"
                        onClick={() => setReviewItem(task)}
                      >
                        Review
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </PanelCard>

      {/* Review Drawer Card overlay */}
      {reviewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-background/40 backdrop-blur-[2px]">
          <div className="w-full max-w-[580px] h-full bg-card border-l border-border shadow-elevated flex flex-col justify-between p-6 space-y-6 animate-in slide-in-from-right duration-250">
            {/* Header */}
            <div className="flex justify-between items-start border-b border-border/40 pb-4">
              <div>
                <span className="text-[10px] font-bold text-primary uppercase tracking-widest">
                  {reviewItem.module} / Verification Queue
                </span>
                <h3 className="text-[17px] font-extrabold text-foreground tracking-tight mt-0.5">
                  {reviewItem.recordName}
                </h3>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setReviewItem(null)} className="h-8 w-8 rounded-lg p-0">
                ✕
              </Button>
            </div>

            {/* Scrollable details */}
            <div className="flex-1 space-y-5 overflow-y-auto pr-1">
              {/* Submitted Value highlight */}
              <div className="p-4 bg-muted/40 rounded-xl border border-border/60">
                <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider block">
                  Submitted Actual Value
                </span>
                <div className="flex items-baseline gap-1.5 mt-1.5">
                  <span className="text-3xl font-extrabold text-primary num">
                    {reviewItem.value || "Not Entered"}
                  </span>
                  <span className="text-[14px] font-bold text-muted-foreground">
                    {reviewItem.unit || ""}
                  </span>
                </div>
              </div>

              {/* Master Context mappings */}
              <div className="space-y-3">
                <h4 className="text-[12px] font-bold text-foreground uppercase tracking-wider">
                  Resolved Master Context
                </h4>
                
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 bg-card border border-border/40 rounded-lg">
                    <span className="text-[10px] font-semibold text-muted-foreground block">Reporting Scope</span>
                    <span className="text-[12px] font-bold text-foreground mt-0.5 block">Project-Level Site Specific</span>
                  </div>
                  <div className="p-3 bg-card border border-border/40 rounded-lg">
                    <span className="text-[10px] font-semibold text-muted-foreground block">Submission Frequency</span>
                    <span className="text-[12px] font-bold text-foreground mt-0.5 block capitalize">{reviewItem.indicator?.maps?.[0] || "Monthly"}</span>
                  </div>
                </div>

                <div className="p-3 bg-card border border-border/40 rounded-lg flex justify-between items-center">
                  <div>
                    <span className="text-[10px] font-semibold text-muted-foreground block">Assigned Owner (Master)</span>
                    <span className="text-[12px] font-bold text-foreground mt-0.5 block">{reviewItem.submittedBy}</span>
                  </div>
                  <span className="rounded-md bg-primary/10 border border-primary/20 px-2 py-0.5 text-[10px] font-bold text-primary uppercase">
                    Origin Owner
                  </span>
                </div>

                {/* Applicable Acts dropdown (with helper text) */}
                <div className="p-3 bg-card border border-border/40 rounded-lg">
                  <span className="text-[10px] font-semibold text-muted-foreground block mb-1">Applicable Legal / Regulatory Act</span>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    {reviewItem.acts?.map((act: string) => (
                      <span key={act} className="inline-flex items-center gap-1.5 px-2 py-1 bg-muted border border-border/50 text-[11.5px] font-semibold text-foreground rounded-lg">
                        {act}
                      </span>
                    ))}
                  </div>
                  <div className="mt-2 text-[10.5px] text-muted-foreground">
                    Why are they applicable? <span className="font-semibold text-primary hover:underline cursor-pointer" onClick={() => toast.info(`This regulatory requirement applies because the facility performs energy storage operations at ${reviewItem.projectSite.split(" / ")[1]} as registered in the Projects Master.`)}>Explain Applicability</span>
                  </div>
                </div>

                {/* GHG Emissions calculations from Master */}
                {reviewItem.ghgContext && (
                  <div className="p-3 bg-card border border-border/40 rounded-lg space-y-2">
                    <span className="text-[10px] font-semibold text-muted-foreground block font-bold">GHG Emissions Master Parameters</span>
                    <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                      <div>Scope: <span className="font-bold text-foreground">Scope 2</span></div>
                      <div>Factor: <span className="font-mono font-bold text-foreground">{reviewItem.ghgContext.factor}</span></div>
                      <div>Formula: <span className="font-mono font-bold text-foreground">{reviewItem.ghgContext.formula}</span></div>
                      <div>Source: <span className="font-bold text-foreground">Central Electricity Authority</span></div>
                    </div>
                    <div className="pt-2 border-t border-border/40 flex justify-between items-center text-[11px]">
                      <span className="font-semibold text-muted-foreground">Calculated carbon footprint:</span>
                      <span className="font-extrabold text-foreground">
                        {Math.round(Number(reviewItem.value || 0) * 0.82).toLocaleString()} kg CO₂e
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Evidence attachments */}
              <div className="p-3 bg-card border border-border/40 rounded-lg">
                <span className="text-[10px] font-semibold text-muted-foreground block mb-2">Submitted Evidence</span>
                <div className="flex items-center gap-2 p-2 bg-muted/30 border border-border/40 rounded-lg text-[12px] font-medium text-foreground">
                  <span>📄 energy_utility_bill_july2026.pdf</span>
                  <span className="ml-auto text-[10.5px] text-primary hover:underline cursor-pointer" onClick={() => toast.success("Downloading invoice evidence file...")}>
                    Download
                  </span>
                </div>
              </div>

              {/* Timeline Logs */}
              <div className="p-3 bg-card border border-border/40 rounded-lg">
                <span className="text-[10px] font-semibold text-muted-foreground block mb-2">Audit History</span>
                <div className="space-y-2 text-[11px] text-muted-foreground font-mono">
                  <div className="flex justify-between">
                    <span>● Draft created by Depot Manager</span>
                    <span>2026-07-08</span>
                  </div>
                  <div className="flex justify-between text-foreground">
                    <span>● Submitted to validation queue</span>
                    <span>2026-07-10</span>
                  </div>
                  {reviewItem.escalation !== "Level 0" && (
                    <div className="flex justify-between text-destructive">
                      <span>● Escalation triggered due to SLA breach</span>
                      <span>{reviewItem.escalation}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Actions bottom bar */}
            <div className="flex gap-3 border-t border-border/40 pt-4 bg-card">
              <Button variant="outline" className="flex-1 h-10 text-[12px] font-bold border-destructive text-destructive hover:bg-destructive/5" onClick={() => handleRejectTask(reviewItem)}>
                Reject Record
              </Button>
              <Button variant="outline" className="flex-1 h-10 text-[12px] font-bold border-warning text-warning hover:bg-warning/5" onClick={() => setReturnTask(reviewItem)}>
                Return for Correction
              </Button>
              <Button className="flex-1 h-10 text-[12px] font-bold bg-success hover:bg-success/90 text-white" onClick={() => handleApproveTask(reviewItem)}>
                Approve & Lock
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Return Correction Modal */}
      {returnTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/50 backdrop-blur-[1px]">
          <div className="bg-card border border-border/60 shadow-elevated rounded-xl p-5 w-full max-w-[420px] space-y-4">
            <div>
              <h4 className="text-[14px] font-extrabold text-foreground tracking-tight">Return for Correction</h4>
              <p className="text-[11.5px] text-muted-foreground mt-0.5 font-medium">Please provide a mandatory audit comment explaining what needs correction.</p>
            </div>
            <textarea
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="E.g., The utility consumption figure is 15% higher than the sub-meter log. Please re-verify."
              className="w-full h-24 p-2.5 rounded-lg border border-border bg-muted/30 text-[12.5px] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary/60 resize-none"
            />
            <div className="flex gap-2 justify-end">
              <Button variant="ghost" size="sm" onClick={() => { setReturnTask(null); setReturnReason(""); }}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-warning text-warning-foreground hover:bg-warning/90 font-bold"
                onClick={() => handleReturnTask(returnTask, returnReason)}
              >
                Return to Contributor
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface EscalationMatrixUIProps {
  auditTrails: any[];
}

function EscalationMatrixUI({ auditTrails }: EscalationMatrixUIProps) {
  return (
    <div className="space-y-6">
      {/* Overview Card */}
      <div className="p-4 bg-muted/40 rounded-xl border border-border/40">
        <h4 className="text-[13px] font-bold text-foreground">SLA Governance & Role Assignments Matrix</h4>
        <p className="text-[11.5px] text-muted-foreground mt-0.5 leading-normal">
          Rather than hardcoding individuals, the system dynamically resolves owners and escalation pathways from the Role Master, Project Master, and Site assignments mapping configurations.
        </p>
      </div>

      {/* Escalation Configurations */}
      <PanelCard>
        <div className="border-b border-border/60 px-5 py-3.5">
          <h4 className="text-[13px] font-bold text-foreground">Escalation Workflows & SLA Thresholds</h4>
        </div>
        <div className="overflow-x-auto">
          <Table className="min-w-[700px]">
            <TableHeader className="bg-muted/40">
              <TableRow className="border-b border-border/60 text-[11px] uppercase tracking-[0.1em] text-muted-foreground hover:bg-transparent">
                <TableHead className="px-5 py-3 text-left font-medium h-auto text-muted-foreground">Workflow</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Trigger</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Priority</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Initial Owner</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">SLA Limit</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">Reminder</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">L1 Esc</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">L2 Esc</TableHead>
                <TableHead className="px-3 py-3 text-left font-medium h-auto text-muted-foreground">L3 Esc</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[
                { workflow: "Data Approval", trigger: "Approval Pending", priority: "Medium", owner: "Approver", sla: "2 Days", reminder: "1 Day", l1: "ESG Lead", l2: "Management", l3: "—" },
                { workflow: "NC Remediation", trigger: "Overdue Closure", priority: "High", owner: "NC Owner", sla: "3 Days", reminder: "1 Day", l1: "Project Manager", l2: "ESG Lead", l3: "Management" },
                { workflow: "ESAP Actions", trigger: "Overdue Closure", priority: "High", owner: "Action Owner", sla: "3 Days", reminder: "1 Day", l1: "Project Manager", l2: "ESG Lead", l3: "Management" },
                { workflow: "Regulatory Compliance", trigger: "Expiry / Breach", priority: "Critical", owner: "Compliance Owner", sla: "2 Days", reminder: "Immediate", l1: "ESG Lead", l2: "Management", l3: "Executive Mgmt" },
              ].map((row, idx) => (
                <TableRow key={idx} className="border-b border-border/40 hover:bg-muted/10 last:border-0">
                  <TableCell className="px-5 py-3 font-bold text-foreground">{row.workflow}</TableCell>
                  <TableCell className="px-3 py-3 text-muted-foreground">{row.trigger}</TableCell>
                  <TableCell className="px-3 py-3">
                    <span className={cn(
                      "px-2 py-0.5 rounded-md text-[10px] font-bold uppercase",
                      row.priority === "Critical" ? "bg-destructive/10 text-destructive" : row.priority === "High" ? "bg-warning/10 text-warning" : "bg-primary/10 text-primary"
                    )}>
                      {row.priority}
                    </span>
                  </TableCell>
                  <TableCell className="px-3 py-3 text-foreground font-semibold">{row.owner}</TableCell>
                  <TableCell className="px-3 py-3 text-muted-foreground font-mono">{row.sla}</TableCell>
                  <TableCell className="px-3 py-3 text-muted-foreground font-mono">{row.reminder}</TableCell>
                  <TableCell className="px-3 py-3 text-foreground font-semibold">{row.l1}</TableCell>
                  <TableCell className="px-3 py-3 text-foreground font-semibold">{row.l2}</TableCell>
                  <TableCell className="px-3 py-3 text-foreground font-semibold">{row.l3}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PanelCard>

      {/* Dynamic Traceable Logs */}
      <PanelCard>
        <div className="border-b border-border/60 px-5 py-3.5 flex justify-between items-center">
          <h4 className="text-[13px] font-bold text-foreground">Traceable Governance Audit Trail</h4>
          <span className="text-[11px] text-muted-foreground font-medium">Dynamically resolved via Master definitions</span>
        </div>
        <div className="overflow-x-auto">
          <Table className="min-w-[800px]">
            <TableHeader className="bg-muted/40">
              <TableRow className="border-b border-border/60 text-[10px] uppercase tracking-[0.1em] text-muted-foreground hover:bg-transparent">
                <TableHead className="px-5 py-2.5 text-left font-medium h-auto text-muted-foreground">User</TableHead>
                <TableHead className="px-3 py-2.5 text-left font-medium h-auto text-muted-foreground">Role</TableHead>
                <TableHead className="px-3 py-2.5 text-left font-medium h-auto text-muted-foreground">Project / Site</TableHead>
                <TableHead className="px-3 py-2.5 text-left font-medium h-auto text-muted-foreground">Record Action</TableHead>
                <TableHead className="px-3 py-2.5 text-left font-medium h-auto text-muted-foreground">SLA Status Delta</TableHead>
                <TableHead className="px-3 py-2.5 text-left font-medium h-auto text-muted-foreground">Master Config Source</TableHead>
                <TableHead className="px-5 py-2.5 text-right font-medium h-auto text-muted-foreground">Timestamp</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {auditTrails.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="px-5 py-6 text-center text-muted-foreground font-semibold">
                    No validation events logged yet. Audit trails are recorded dynamically.
                  </TableCell>
                </TableRow>
              ) : (
                auditTrails.map((log: any) => (
                  <TableRow key={log.id} className="border-b border-border/40 hover:bg-muted/10 last:border-0 font-mono text-[11.5px]">
                    <TableCell className="px-5 py-2.5 font-bold text-foreground">{log.user}</TableCell>
                    <TableCell className="px-3 py-2.5 text-muted-foreground">{log.role}</TableCell>
                    <TableCell className="px-3 py-2.5 text-foreground">{log.project} / {log.site}</TableCell>
                    <TableCell className="px-3 py-2.5 text-foreground font-semibold">
                      {log.record}
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <span className="font-bold text-primary">{log.action}</span>
                      <span className="text-[10px] text-muted-foreground ml-1">({log.previousStatus} → {log.newStatus})</span>
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-muted-foreground">{log.resolvedByMaster}</TableCell>
                    <TableCell className="px-5 py-2.5 text-right text-muted-foreground">{new Date(log.timestamp).toLocaleTimeString()}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </PanelCard>
    </div>
  );
}
