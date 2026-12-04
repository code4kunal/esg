import React, { useEffect, useRef, useState } from "react";
import {
  GitBranch,
  Building2,
  CheckCircle2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  X,
  Printer,
  AlertTriangle,
  ArrowRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PROJECT_LIFECYCLES,
  lifecycleDaysInStage,
  entityById,
  type ProjectLifecycle,
} from "@/lib/esg-data";

/**
 * Node Detail Interface for click-to-expand details
 */
interface NodeDetailInfo {
  stepNumber: string;
  title: string;
  subtitle?: string;
  category: string;
  plainEnglishExplanation: string;
  description: string;
  keyOutputs: string[];
  ownerRole: string;
  governingStandard: string;
}

const NODE_DETAILS: Record<string, NodeDetailInfo> = {
  obligations: {
    stepNumber: "Step 1",
    title: "Obligations & Compliance",
    subtitle: "National Permits, IFCPS, Contractual Scope",
    category: "Governance Baseline",
    plainEnglishExplanation:
      "Review legal requirements, government permits, and investor rules before initiating work.",
    description:
      "Establishes baseline statutory and lender expectations, including Indian legal acts, IFC Performance Standards 1-8, and project concession agreements.",
    keyOutputs: [
      "Legal & Regulatory Register",
      "IFC PS Applicability Matrix",
      "Contractual E&S Covenants",
    ],
    ownerRole: "Head of ESG & Regulatory Compliance",
    governingStandard: "Companies Act 2013, IFC Performance Standards",
  },
  opportunity: {
    stepNumber: "Step 2",
    title: "New Project Opportunity",
    subtitle: "Initiation & Deal Pipeline Entry",
    category: "Pipeline Entry",
    plainEnglishExplanation:
      "Formal entry of a new depot or infrastructure site into the project pipeline.",
    description:
      "Formal entry of a new depot or infrastructure site into the project pipeline, triggering initial E&S risk preliminary evaluation.",
    keyOutputs: ["Project Charter", "Site Location Dossier", "Initial Scope Profile"],
    ownerRole: "Business Development & ESG Lead",
    governingStandard: "Transvolt Project Governance Framework",
  },
  screening: {
    stepNumber: "Step 3",
    title: "Preliminary E & S Screening",
    subtitle: "(Before Bidding)",
    category: "Pre-Bid Screening",
    plainEnglishExplanation:
      "Desktop and field check prior to bidding to flag major land or environmental risks.",
    description:
      "Rapid desktop and field appraisal conducted prior to commercial bidding to flag high-level environmental, social, and land issues.",
    keyOutputs: [
      "Preliminary E&S Screening Checklist",
      "Red Flag Assessment",
      "Go/No-Go Decision Note",
    ],
    ownerRole: "E&S Screening Specialist",
    governingStandard: "IFC Guidance Note 1: E&S Assessment",
  },
  classification: {
    stepNumber: "Step 4",
    title: "Project Type Classification",
    subtitle: "Site Nature & Scope Split",
    category: "Path Classification",
    plainEnglishExplanation:
      "Classify the site as either Brownfield (existing facility) or Greenfield (new build).",
    description:
      "Evaluates site characteristics to determine whether the development is a Brownfield (existing facility retrofitting) or Greenfield (new ground-up construction).",
    keyOutputs: ["Classification Certificate", "Scoped Study Terms of Reference"],
    ownerRole: "ESG Technical Director",
    governingStandard: "World Bank Group EHS Guidelines",
  },
  brownfield: {
    stepNumber: "Path 4A",
    title: "Brownfield",
    subtitle: "Existing Asset Retrofit",
    category: "Brownfield Branch",
    plainEnglishExplanation:
      "Existing depot/facility requiring electrical retrofits and equipment upgrades.",
    description:
      "Applies to existing bus depots or leased property requiring electrical upgrade and equipment installation.",
    keyOutputs: ["Baseline Contamination Log", "Existing Facility Audit"],
    ownerRole: "Depot Infrastructure Lead",
    governingStandard: "State Pollution Control Board Guidelines",
  },
  esdd: {
    stepNumber: "Path 4A-1",
    title: "Comprehensive ESDD",
    subtitle: "Environmental & Social Due Diligence",
    category: "Brownfield Audit",
    plainEnglishExplanation:
      "ESDD = Deep audit of existing site conditions, old pollution, and structural safety.",
    description:
      "Deep-dive audit of historical liabilities, structural integrity, soil/water baseline, safety compliance, and labour practices of the existing site.",
    keyOutputs: ["ESDD Audit Report", "Gap Analysis Matrix", "Historical Liability Register"],
    ownerRole: "External ESDD Lead Auditor",
    governingStandard: "IFC ESDD Protocols",
  },
  risk_analysis_b: {
    stepNumber: "Path 4A-2",
    title: "Risk Identification & Analysis",
    subtitle: "Brownfield Risk Quantification",
    category: "Risk Assessment",
    plainEnglishExplanation:
      "Identify residual operational, hazardous waste, and transformer safety risks.",
    description:
      "Evaluates residual operational risks, hazardous waste potential, transformer safety, and noise impacts for the brownfield site.",
    keyOutputs: ["Brownfield Risk Matrix", "Hazmat Inventory"],
    ownerRole: "Risk & Safety Officer",
    governingStandard: "ISO 31000 Risk Management",
  },
  assign_risk_b: {
    stepNumber: "Path 4A-3",
    title: "Assign Risk Category",
    subtitle: "(A / B / C / D)",
    category: "Risk Grading",
    plainEnglishExplanation:
      "Grade project risk level from Category A (High Risk) down to Category D (Low Risk).",
    description:
      "Assigns institutional E&S risk category (Category A - High, B - Medium, C - Low, D - Minimal) governing approval depth.",
    keyOutputs: ["Category Assignment Letter", "Lender Risk Profile"],
    ownerRole: "ESG Governance Committee",
    governingStandard: "IFC Environmental & Social Categorization",
  },
  formulate_esap: {
    stepNumber: "Path 4A-4",
    title: "Formulate ESAP",
    subtitle: "Environmental & Social Action Plan",
    category: "Action Plan",
    plainEnglishExplanation:
      "ESAP = Specific Action Plan detailing corrective tasks to fix brownfield gaps.",
    description:
      "Establishes targeted time-bound corrective action items, budgets, and responsible personnel to cure identified brownfield gaps.",
    keyOutputs: ["ESAP Action Register", "CAPEX Allocation Plan", "CAP Timelines"],
    ownerRole: "ESMS Implementation Manager",
    governingStandard: "IFC PS1 Action Plan Standards",
  },
  greenfield: {
    stepNumber: "Path 4B",
    title: "GreenField",
    subtitle: "New Ground-Up Site",
    category: "Greenfield Branch",
    plainEnglishExplanation: "New land acquired or leased for ground-up depot development.",
    description:
      "Applies to new land parcels acquired or leased for ground-up depot construction and high-voltage grid connections.",
    keyOutputs: ["Land Acquisition Deed", "Site Survey Plan"],
    ownerRole: "Project Development Director",
    governingStandard: "National Land Acquisition Regulations",
  },
  esia: {
    stepNumber: "Path 4B-1",
    title: "Comprehensive ESIA",
    subtitle: "Environmental & Social Impact Assessment",
    category: "Greenfield Study",
    plainEnglishExplanation:
      "ESIA = Full environmental baseline (air, water, noise) and community impact study.",
    description:
      "Full environmental baseline study (air, water, noise, biodiversity) and social impact assessment for new greenfield development.",
    keyOutputs: ["ESIA Final Report", "Public Consultation Minutes", "Biodiversity Baseline"],
    ownerRole: "Certified ESIA Agency / E&S Lead",
    governingStandard: "EIA Notification 2006 & IFC PS1-PS8",
  },
  risk_analysis_g: {
    stepNumber: "Path 4B-2",
    title: "Risk Identification & Analysis",
    subtitle: "Greenfield Risk Matrix",
    category: "Risk Assessment",
    plainEnglishExplanation:
      "Identify construction safety, drainage, and community health hazards.",
    description:
      "Comprehensive hazard identification covering construction phase safety, community health, drainage, and grid tie-in risks.",
    keyOutputs: ["Greenfield Hazard Register", "Erosion Control Plan"],
    ownerRole: "Site EHS Manager",
    governingStandard: "ISO 14001 / ISO 45001",
  },
  impact_analysis: {
    stepNumber: "Path 4B-3",
    title: "Potential Impact Analysis",
    subtitle: "Severity & Scale Quantification",
    category: "Impact Evaluation",
    plainEnglishExplanation:
      "Model cumulative impact on local traffic, water runoff, and power grid tie-in.",
    description:
      "Models cumulative impacts of site clearing, stormwater runoff, traffic surge, and power sub-station installation.",
    keyOutputs: ["Impact Significance Rating", "Mitigation Hierarchy Table"],
    ownerRole: "E&S Technical Specialist",
    governingStandard: "MoEFCC Impact Assessment Guidelines",
  },
  assign_risk_g: {
    stepNumber: "Path 4B-4",
    title: "Assign Risk Category",
    subtitle: "(A / B / C / D)",
    category: "Risk Grading",
    plainEnglishExplanation:
      "Grade greenfield risk level (Category A - High Risk to D - Minimal Risk).",
    description:
      "Assigns greenfield E&S risk category based on severity of potential habitat, community, and operational impacts.",
    keyOutputs: ["Greenfield Category Stamp", "Board Notification Document"],
    ownerRole: "ESG Governance Board",
    governingStandard: "IFC E&S Categorization",
  },
  formulate_esmp: {
    stepNumber: "Path 4B-5",
    title: "Formulate ESMP",
    subtitle: "Environmental & Social Management Plan",
    category: "Management Plan",
    plainEnglishExplanation:
      "ESMP = Master Management Plan defining operating rules, safety clauses, and protocols.",
    description:
      "Drafts comprehensive operational protocols, monitoring metrics, contractor safety clauses, and emergency response procedures.",
    keyOutputs: ["ESMP Master Document", "Contractor EHS Guidelines", "Waste Management Plan"],
    ownerRole: "ESMS Program Director",
    governingStandard: "IFC PS1 Management System",
  },
  implement_esap: {
    stepNumber: "Step 5 · Brownfield",
    title: "Implement ESAP",
    subtitle: "Corrective actions at the existing site",
    category: "Execution",
    plainEnglishExplanation: "Carry out each ESAP action that closes a gap found in the ESDD.",
    description:
      "Owners close the ESAP corrective actions (permits, waste storage, labour, community) by their due dates, with evidence of closure. Implementation also starts the ES monitoring & data collection.",
    keyOutputs: ["Closed ESAP actions with evidence", "Updated permits & registers"],
    ownerRole: "Site manager & action owners",
    governingStandard: "IFC PS1 (ESAP), lender covenants",
  },
  implement_esmp: {
    stepNumber: "Step 5 · Greenfield",
    title: "Implement ESMP",
    subtitle: "Management measures for the new site",
    category: "Execution",
    plainEnglishExplanation: "Put each ESMP mitigation in place during construction and operation.",
    description:
      "Contractors and site teams apply the ESMP measures for each impact found in the ESIA (dust, noise, traffic, labour camps, community). Implementation also starts the ES monitoring & data collection.",
    keyOutputs: ["ESMP measures in place", "Contractor EHS compliance"],
    ownerRole: "Project manager & contractors",
    governingStandard: "IFC PS1 (ESMP), EPC contract E&S clauses",
  },
  monitor_review: {
    stepNumber: "Step 6A",
    title: "Monitor & Review Implementation",
    subtitle: "Audit & Field Oversight",
    category: "Oversight & Audit",
    plainEnglishExplanation:
      "Conduct field inspections, audits, and contractor EHS compliance reviews.",
    description:
      "Continuous site inspections, EHS audits, water/noise testing, and contractor compliance tracking during active operations.",
    keyOutputs: ["Monthly EHS Inspection Log", "Internal Audit Findings", "CAP Progress Tracker"],
    ownerRole: "Lead ESMS Auditor",
    governingStandard: "ISO 19011 Audit Standard",
  },
  es_framework: {
    stepNumber: "Step 6B",
    title: "ES Monitoring & Reporting Framework",
    subtitle: "Data Collection Via Metadata Format",
    category: "Data Collection",
    plainEnglishExplanation:
      "Collect monthly energy, water, GHG Scope 1-3, and safety data via structured forms.",
    description:
      "Standardized data ingestion pipeline gathering energy, water, GHG Scope 1-3, safety incidents, and social indicators via structured metadata.",
    keyOutputs: ["Monthly ESG Data Book", "Telemetry Data Logs", "KPI Verification Sheets"],
    ownerRole: "ESG Data & Analytics Lead",
    governingStandard: "GRI Standards & BRSR Reporting Framework",
  },
  reporting_obligations: {
    stepNumber: "Step 6B-1",
    title: "Reporting Obligations",
    subtitle: "Statutory & Financial Disclosures",
    category: "Disclosure Hub",
    plainEnglishExplanation:
      "Consolidate verified metrics into regulatory annual reports and investor disclosures.",
    description:
      "Consolidates verified metrics into regulatory annual reports, sustainability returns, and investor disclosure packages.",
    keyOutputs: ["Annual Disclosure Register", "Filing Schedule"],
    ownerRole: "Head of Corporate Governance",
    governingStandard: "SEBI LODR & Lender Covenants",
  },
  brsr_report: {
    stepNumber: "Step 6B-2 National",
    title: "BRSR / AMR / Impact Report",
    subtitle: "National",
    category: "National Filings",
    plainEnglishExplanation:
      "File Indian statutory returns: SEBI BRSR Core and SPCB Form-V returns.",
    description:
      "Prepares Business Responsibility and Sustainability Report (BRSR) for SEBI compliance and Annual Monitoring Report (AMR) for national authorities.",
    keyOutputs: ["SEBI BRSR Core Filing", "Form-V Environmental Return", "Annual Impact Summary"],
    ownerRole: "ESG Regulatory Officer",
    governingStandard: "SEBI BRSR Core Mandate 2023",
  },
  ifc_report: {
    stepNumber: "Step 6B-2 DFI",
    title: "IFC Lender Reports / CDP",
    subtitle: "DFI",
    category: "Investor Filings",
    plainEnglishExplanation:
      "File international lender returns (IFC/ADB) and CDP climate disclosure scores.",
    description:
      "Prepares specialized disclosure returns for international Development Finance Institutions (IFC, ADB) and CDP Carbon Disclosure.",
    keyOutputs: ["IFC AMR Compliance Return", "CDP Climate Response", "DFI Impact Scorecard"],
    ownerRole: "DFI & Investor Relations Lead",
    governingStandard: "IFC Disclosure Policy & CDP Guidelines",
  },
  decision_diamond: {
    stepNumber: "Step 7 Gate",
    title: "Risk Category Reduced ?",
    subtitle: "Evaluation Gateway",
    category: "Decision Gate",
    plainEnglishExplanation:
      "Evaluate if mitigations successfully reduced site risk category to baseline.",
    description:
      "Evaluates whether implemented ESAP/ESMP mitigations have successfully reduced operational and site risk category to baseline acceptable levels.",
    keyOutputs: ["Risk Re-assessment Certification", "Gate Review Minutes"],
    ownerRole: "ESG Steering Committee",
    governingStandard: "Transvolt Enterprise Risk Framework",
  },
  yes_branch: {
    stepNumber: "Decision YES",
    title: "YES",
    subtitle: "Low Risk Profile Achieved",
    category: "Gate Passed",
    plainEnglishExplanation: "Mitigation measures successfully reduced operational E&S risks.",
    description:
      "Confirmed that E&S risks have been mitigated down to acceptable baseline thresholds.",
    keyOutputs: ["Risk Reduction Certificate", "Operational Transition Sign-off"],
    ownerRole: "E&S Lead Auditor",
    governingStandard: "Transvolt E&S Risk Policy",
  },
  no_branch: {
    stepNumber: "Decision NO",
    title: "NO",
    subtitle: "High Risk Remains",
    category: "Gate Action Required",
    plainEnglishExplanation:
      "Residual risks remain high. Immediate corrective action and re-implementation mandated.",
    description:
      "E&S risks remain above target thresholds, requiring revised ESAP/ESMP formulation and mandatory re-implementation.",
    keyOutputs: ["Corrective Action Mandate", "Risk Escalation Notice"],
    ownerRole: "Head of ESG & Steering Committee",
    governingStandard: "CAPA Corrective Action Protocol",
  },
  update_esap: {
    stepNumber: "Step 7-NO Action",
    title: "Update ESAP / ESMP & Re - Implement",
    subtitle: "Corrective Action & Return Path",
    category: "Corrective Loop",
    plainEnglishExplanation:
      "NO: Risks are still high. Revise ESAP/ESMP actions & loop back to re-implement!",
    description:
      "Triggered when risks remain un-mitigated. Mandates revision of ESAP/ESMP corrective measures and re-implementation under elevated oversight.",
    keyOutputs: ["Revised ESAP Version", "Corrective Action Directive", "Re-Implementation Plan"],
    ownerRole: "Head of ESG & Site General Manager",
    governingStandard: "Corrective & Preventive Action (CAPA) Protocol",
  },
  maintain_ops: {
    stepNumber: "Step 7-YES",
    title: "Maintain Operations",
    subtitle: "Lower Risk Profile",
    category: "Stable Operations",
    plainEnglishExplanation:
      "YES: Risks are low & safe. Maintain normal, low-risk depot operations.",
    description:
      "Sustained operational phase operating under low-risk steady state with standard ESMP procedures in force.",
    keyOutputs: ["Operational Clearance Certificate", "Steady-State EHS Log"],
    ownerRole: "Depot Operations Manager",
    governingStandard: "ISO 14001 / 45001 Maintenance",
  },
  periodic_review: {
    stepNumber: "Step 7-YES Final",
    title: "Ongoing Monitoring & Periodic Review",
    subtitle: "Continuous Assurance",
    category: "Continuous Assurance",
    plainEnglishExplanation: "Routine periodic E&S reviews and annual management audits.",
    description:
      "Routine periodic E&S reviews, annual management reviews, and continuous baseline verification.",
    keyOutputs: ["Annual Management Review Notes", "Continuous Improvement Log"],
    ownerRole: "Chief Sustainability Officer",
    governingStandard: "PDCA (Plan-Do-Check-Act) Cycle",
  },
};

const STAGE_TO_NODE_ID: Record<string, string> = {
  classification: "classification",
  esdd: "esdd",
  "esap-implement": "implement_esap",
  "monitor-review": "monitor_review",
  screening: "screening",
  opportunity: "opportunity",
  brownfield: "brownfield",
  greenfield: "greenfield",
  esia: "esia",
  "formulate-esap": "formulate_esap",
  "formulate-esmp": "formulate_esmp",
  "maintain-ops": "maintain_ops",
  "periodic-review": "periodic_review",
};

/** A real site placed on the chart (new ESG flow). `node` is a node id above. */
export type DiagramProject = {
  projectId: string;
  project: string;
  /** e.g. "TLPL · greenfield · 12 days in step" */
  subtitle: string;
  node: string;
  blocked?: { reason: string };
};

type AtNode = ProjectLifecycle | (DiagramProject & { currentStage?: undefined });

export interface EsmsLifecycleDiagramProps {
  onSelectProject?: (projectId: string) => void;
  /** Real sites; when omitted the chart shows the sample PROJECT_LIFECYCLES. */
  projects?: DiagramProject[];
  /** Label for the "open" button, e.g. "site" (default "Lifecycle"). */
  openLabel?: string;
}

export function EsmsLifecycleDiagram({
  onSelectProject,
  projects,
  openLabel = "Lifecycle",
}: EsmsLifecycleDiagramProps) {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  // Open at a size that fits the page width (the chart is drawn 1260px wide).
  const stageRef = useRef<HTMLDivElement>(null);
  const fitZoom = () => {
    const w = stageRef.current?.clientWidth;
    return w ? Math.min(1, Math.max(0.5, Math.floor(((w - 24) / 1260) * 100) / 100)) : 1;
  };
  useEffect(() => {
    setZoomLevel(fitZoom());
  }, []);

  const detail = selectedNode ? NODE_DETAILS[selectedNode] : null;

  const handleZoom = (delta: number) => {
    setZoomLevel((prev) => Math.round(Math.min(Math.max(0.5, prev + delta), 1.25) * 100) / 100);
  };

  const getProjectsAtNode = (nodeId: string): AtNode[] => {
    if (projects) return projects.filter((p) => p.node === nodeId);
    return PROJECT_LIFECYCLES.filter((p) => {
      if (STAGE_TO_NODE_ID[p.currentStage] === nodeId) return true;
      if (p.currentStage === nodeId) return true;
      return false;
    });
  };

  const renderNode = (
    id: string,
    title: string,
    subtext?: string,
    style?: React.CSSProperties,
    extraClassName?: string,
    dataPurpose?: string,
  ) => {
    const activeProjects = getProjectsAtNode(id);
    const isSelected = selectedNode === id;
    const hasBlocked = activeProjects.some((p) => p.blocked);

    return (
      <div
        key={id}
        tabIndex={0}
        role="button"
        aria-label={`${title} ${subtext || ""}`}
        data-purpose={dataPurpose}
        onClick={() => setSelectedNode(id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setSelectedNode(id);
          }
        }}
        className={cn("flow-node", extraClassName, isSelected && "node-selected")}
        style={style}
      >
        <span>{title}</span>
        {subtext && <span className="subtext">{subtext}</span>}
        {activeProjects.length > 0 && (
          <span
            className={cn(
              "absolute -top-2.5 -right-2 px-1.5 py-0.5 rounded-full text-[9.5px] font-extrabold tracking-tight shadow-md flex items-center gap-1 border border-white dark:border-slate-900 pointer-events-none z-20",
              hasBlocked ? "bg-rose-500 text-white animate-pulse" : "bg-sky-600 text-white",
            )}
            title={`${activeProjects.length} project(s) at this stage`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white inline-block" />
            {activeProjects.length}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="w-full space-y-4 font-sans text-foreground">
      {/* Scoped styles: the In-Depth ESMS flow (process / data-doc / decision / start) */}
      <style>{`
        .flow-canvas {
          --fc-line: #64748b;
          --fc-process: #1f8a96;
          --fc-process-border: #17707a;
          --fc-doc: #eaf1f8;
          --fc-doc-border: #8fa9c4;
          --fc-doc-ink: #1e293b;
          --fc-start: #1e3a5f;
          --fc-decision: #e39a2e;
          --fc-update: #d9892b;
          --fc-band: #eaf2f8;
          --fc-band-border: #9db7cf;
          --fc-band-ink: #0f4c5c;
          --fc-ring: rgba(14, 116, 144, 0.35);
          position: relative;
          width: 1260px;
          flex: none; /* keep the drawn size; the stage scrolls */
          height: 660px;
          margin: 0 auto;
        }
        .dark .flow-canvas {
          --fc-line: #94a3b8;
          --fc-doc: #1e293b;
          --fc-doc-border: #475569;
          --fc-doc-ink: #e2e8f0;
          --fc-band: #0f2a33;
          --fc-band-border: #1f5561;
          --fc-band-ink: #a5dbe3;
          --fc-ring: rgba(56, 189, 248, 0.45);
        }
        .flow-node {
          position: absolute;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          text-align: center;
          padding: 0 10px;
          border-radius: 4px;
          border: 1.5px solid transparent;
          font-size: 12.5px;
          line-height: 1.25;
          font-weight: 700;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
          transition: transform 0.15s ease, box-shadow 0.15s ease;
          user-select: none;
          z-index: 10;
          cursor: pointer;
        }
        .flow-node .subtext {
          font-size: 10.5px;
          font-weight: 500;
          margin-top: 2px;
          opacity: 0.85;
        }
        .flow-node:hover, .flow-node:focus-visible, .flow-node.node-selected {
          transform: translateY(-1px);
          box-shadow: 0 0 0 3px var(--fc-ring), 0 4px 12px rgba(15, 23, 42, 0.15);
          outline: none;
        }
        .node-process { background: var(--fc-process); border-color: var(--fc-process-border); color: #fff; }
        .node-doc { background: var(--fc-doc); border-color: var(--fc-doc-border); color: var(--fc-doc-ink); font-weight: 600; }
        .node-start { background: var(--fc-start); color: #fff; border-radius: 999px; }
        .node-update { background: var(--fc-update); border-color: #b8701f; color: #fff; }
        .node-band {
          flex-direction: row;
          gap: 8px;
          background: var(--fc-band);
          border-color: var(--fc-band-border);
          border-radius: 10px;
          color: var(--fc-band-ink);
          text-transform: uppercase;
          letter-spacing: 0.04em;
          font-size: 12px;
        }
        .node-band .subtext { margin-top: 0; text-transform: none; letter-spacing: 0; font-size: 12px; }
        .diamond-box {
          position: absolute;
          width: 190px;
          height: 62px;
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 10;
          cursor: pointer;
          transition: filter 0.15s ease;
        }
        .diamond-shape {
          position: absolute;
          inset: 0;
          background: var(--fc-decision);
          clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
        }
        .diamond-box:hover, .diamond-box:focus-visible, .diamond-box.active-selected {
          filter: drop-shadow(0 0 3px var(--fc-ring)) drop-shadow(0 3px 6px rgba(15, 23, 42, 0.2));
          outline: none;
        }
        .diamond-content {
          position: relative;
          z-index: 11;
          font-weight: 700;
          font-size: 12px;
          color: #1e293b;
          text-align: center;
          line-height: 1.2;
        }
        .edge-label {
          position: absolute;
          z-index: 6;
          font-size: 11.5px;
          font-weight: 600;
          color: var(--fc-line);
          white-space: nowrap;
          pointer-events: none;
        }
        .svg-connectors {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          pointer-events: none;
          z-index: 5;
        }
      `}</style>

      {/* Header: title + legend (as in the shared In-Depth ESMS diagram) */}
      <div className="sticky top-0 z-40 overflow-hidden rounded-xl border border-border/70 bg-[#13294b] text-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-l-4 border-[#1f8a96] px-4 py-3">
          <div>
            <h1 className="font-serif text-[17px] font-bold leading-tight">
              In-Depth ESMS — Project Lifecycle, Risk &amp; Reporting
            </h1>
            <p className="text-[12px] text-white/75">
              End-to-end Environmental &amp; Social Management System flow · numbers show the sites
              at each step
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <span className="hidden items-center gap-3 lg:flex">
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm border border-white/40 bg-[#1f8a96]" /> Process
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm border border-white/40 bg-[#eaf1f8]" /> Data /
                Doc
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm border border-white/40 bg-[#e39a2e]" /> Decision
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm border border-white/60 bg-[#1e3a5f]" /> Start /
                End
              </span>
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 p-1">
              <button
                type="button"
                onClick={() => handleZoom(-0.1)}
                className="grid h-6 w-6 place-items-center rounded text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 font-mono text-[10.5px] font-bold">
                {Math.round(zoomLevel * 100)}%
              </span>
              <button
                type="button"
                onClick={() => handleZoom(0.1)}
                className="grid h-6 w-6 place-items-center rounded text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoomLevel(fitZoom())}
                className="grid h-6 w-6 place-items-center rounded text-white/80 transition-colors hover:bg-white/15 hover:text-white"
                title="Fit to width"
                aria-label="Fit to width"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold transition hover:bg-white/20"
              onClick={() => window.print()}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Export</span>
            </button>
          </div>
        </div>
      </div>

      {/* Flowchart: canvas left, detail panel right */}
      <div className="flex items-start gap-0">
        <div
          ref={stageRef}
          className="flex min-w-0 flex-1 items-start justify-start overflow-x-auto rounded-xl border border-border/60 bg-slate-100/70 px-2 py-4 dark:bg-slate-950/40"
        >
          <div
            className="flow-canvas rounded-xl border border-slate-200/80 bg-[#f4f6f9] shadow-sm dark:border-slate-800 dark:bg-slate-900"
            id="canvasContainer"
            style={{ zoom: zoomLevel }}
          >
            <svg
              className="svg-connectors"
              viewBox="0 0 1260 660"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden
            >
              <defs>
                <marker
                  id="esms-fc-arrow"
                  markerHeight={7}
                  markerWidth={7}
                  orient="auto-start-reverse"
                  refX={8}
                  refY={5}
                  viewBox="0 0 10 10"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--fc-line)" />
                </marker>
              </defs>
              <path
                d="M310 92 L348 92"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M660 92 L718 92"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M875 114 L875 128 L50 128 L50 253 L68 253"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M50 179 L88 179"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M330 179 L353 179"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M595 179 L618 179"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M860 179 L883 179"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M275 253 L296 253"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M503 253 L524 253"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M731 253 L752 253"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M959 253 L980 253"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M1130 179 L1215 179 L1215 300 L991 300 L991 316"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M1084 274 L1084 290 L745 290 L745 316"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M632 339 L591 339"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M940 360 L940 374 L560 374 L560 362"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M480 388 L480 362"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M1040 360 L1040 470 L760 470"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
              />
              <path
                d="M760 360 L760 470 L600 470 L600 492"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M352 339 L292 339"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M100 339 L40 339 L40 435 L70 435"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M195 370 L195 382 L350 382 L350 409 L460 409"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M195 458 L195 492"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M338 518 L380 518 L380 362"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M780 518 L878 518"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M1022 542 L1022 566 L870 566 L870 592"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
              <path
                d="M1022 566 L1126 566 L1126 592"
                fill="none"
                stroke="var(--fc-line)"
                strokeWidth={1.75}
                markerEnd="url(#esms-fc-arrow)"
              />
            </svg>

            <span className="edge-label" style={{ left: 60, top: 134 }}>
              Brownfield
            </span>
            <span className="edge-label" style={{ left: 60, top: 208 }}>
              Greenfield / Vacant Land
            </span>
            <span className="edge-label" style={{ left: 46, top: 318 }}>
              Yes
            </span>
            <span className="edge-label" style={{ left: 203, top: 386 }}>
              No
            </span>
            {renderNode(
              "obligations",
              "Obligations & Compliance:",
              "National Permits & Licenses · IFC Performance Standards · Contractual Scope of Work",
              { top: 12, left: 10, width: 1240, height: 36 },
              "node-band",
            )}
            {renderNode(
              "opportunity",
              "Start: New Project Opportunity",
              undefined,
              { top: 70, left: 30, width: 280, height: 44 },
              "node-start",
            )}
            {renderNode(
              "screening",
              "Preliminary E&S Screening",
              "Before Bidding",
              { top: 70, left: 350, width: 310, height: 44 },
              "node-process",
            )}
            {renderNode(
              "classification",
              "Project Type Classification",
              undefined,
              { top: 70, left: 720, width: 310, height: 44 },
              "node-process",
            )}
            {renderNode(
              "esdd",
              "Comprehensive ESDD",
              "Env. & Social Due Diligence",
              { top: 158, left: 90, width: 240, height: 42 },
              "node-process",
            )}
            {renderNode(
              "risk_analysis_b",
              "Risk Identification & Analysis",
              undefined,
              { top: 158, left: 355, width: 240, height: 42 },
              "node-process",
            )}
            {renderNode(
              "assign_risk_b",
              "Assign Risk Category",
              "A / B / C / D",
              { top: 158, left: 620, width: 240, height: 42 },
              "node-process",
            )}
            {renderNode(
              "formulate_esap",
              "Formulate ESAP",
              "Env. & Social Action Plan",
              { top: 158, left: 885, width: 245, height: 42 },
              "node-doc",
            )}
            {renderNode(
              "esia",
              "Comprehensive ESIA",
              "Env. & Social Impact Assmt.",
              { top: 232, left: 70, width: 205, height: 42 },
              "node-process",
            )}
            {renderNode(
              "risk_analysis_g",
              "Risk Identification & Analysis",
              undefined,
              { top: 232, left: 298, width: 205, height: 42 },
              "node-process",
            )}
            {renderNode(
              "impact_analysis",
              "Potential Impact Analysis",
              undefined,
              { top: 232, left: 526, width: 205, height: 42 },
              "node-process",
            )}
            {renderNode(
              "assign_risk_g",
              "Assign Risk Category",
              "A / B / C / D",
              { top: 232, left: 754, width: 205, height: 42 },
              "node-process",
            )}
            {renderNode(
              "formulate_esmp",
              "Formulate ESMP",
              "Env. & Social Mgmt Plan",
              { top: 232, left: 982, width: 205, height: 42 },
              "node-doc",
            )}
            {renderNode(
              "monitor_review",
              "Monitor & Review Implementation",
              undefined,
              { top: 318, left: 352, width: 237, height: 42 },
              "node-process",
            )}
            {renderNode(
              "implement_esmp",
              "Implement ESMP",
              undefined,
              { top: 318, left: 632, width: 227, height: 42 },
              "node-process",
            )}
            {renderNode(
              "implement_esap",
              "Implement ESAP",
              undefined,
              { top: 318, left: 878, width: 227, height: 42 },
              "node-process",
            )}
            {renderNode(
              "update_esap",
              "Update ESAP / ESMP & Re-implement",
              undefined,
              { top: 388, left: 462, width: 260, height: 42 },
              "node-update",
            )}
            {renderNode(
              "maintain_ops",
              "Maintain Operations",
              "Lower Risk Profile",
              { top: 412, left: 72, width: 246, height: 46 },
              "node-process",
            )}
            {renderNode(
              "periodic_review",
              "Ongoing Monitoring & Periodic Review",
              undefined,
              { top: 494, left: 54, width: 284, height: 48 },
              "node-process",
            )}
            {renderNode(
              "es_framework",
              "ES Monitoring & Reporting Framework",
              "Data Collection via Metadata Format",
              { top: 494, left: 400, width: 380, height: 48 },
              "node-doc",
            )}
            {renderNode(
              "reporting_obligations",
              "Reporting Obligations",
              undefined,
              { top: 494, left: 880, width: 284, height: 48 },
              "node-process",
            )}
            {renderNode(
              "brsr_report",
              "BRSR / AMR / Impact Report",
              "National",
              { top: 594, left: 752, width: 237, height: 46 },
              "node-doc",
            )}
            {renderNode(
              "ifc_report",
              "IFC Lender Reports / CDP",
              "DFI",
              { top: 594, left: 1008, width: 237, height: 46 },
              "node-doc",
            )}

            {/* Decision: Risk category reduced? */}
            <div
              className={cn(
                "diamond-box",
                selectedNode === "decision_diamond" && "active-selected",
              )}
              data-purpose="decision-diamond"
              style={{ top: 308, left: 100 }}
              tabIndex={0}
              role="button"
              aria-label="Risk category reduced?"
              onClick={() => setSelectedNode("decision_diamond")}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedNode("decision_diamond");
                }
              }}
            >
              <div className="diamond-shape" />
              <div className="diamond-content">Risk Category Reduced?</div>
            </div>
          </div>
        </div>
        {/* END: FlowchartStage canvas */}

        {/* BEGIN: INLINE DETAIL PANEL — matches LifecyclePanel right-side style */}
        {detail && (
          <div className="w-[420px] shrink-0 p-6 space-y-5 bg-card/25 backdrop-blur-xs border-l border-border/60 overflow-y-auto max-h-[calc(1550px+48px)] animate-in slide-in-from-right duration-250">
            {/* Header — mirrors LifecyclePanel header exactly */}
            <div className="flex justify-between items-start">
              <div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest block">
                  {detail.category}
                </span>
                <h2 className="text-[18px] font-bold text-foreground leading-snug tracking-tight mt-1">
                  {detail.title}
                </h2>
                {detail.subtitle && (
                  <p className="text-[11.5px] text-muted-foreground leading-relaxed mt-2 pr-4">
                    {detail.subtitle}
                  </p>
                )}
                <p className="text-[11.5px] text-muted-foreground leading-relaxed mt-1.5 pr-4">
                  {detail.plainEnglishExplanation}
                </p>
              </div>
              <div className="flex flex-col items-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedNode(null)}
                  className="h-8 w-8 rounded-full border border-border flex items-center justify-center text-muted-foreground hover:bg-muted transition-colors cursor-pointer"
                  aria-label="Close panel"
                >
                  <X className="h-4 w-4" />
                </button>
                <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary border border-primary/20">
                  {detail.stepNumber}
                </span>
              </div>
            </div>

            {/* STAGE INFORMATION card — mirrors LifecyclePanel exactly */}
            <div className="rounded-xl border border-border/60 bg-card p-4 space-y-3.5 shadow-xs">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block border-b border-border/40 pb-1.5">
                STAGE INFORMATION
              </span>
              <div className="grid grid-cols-2 gap-y-3.5 gap-x-4 text-[12px]">
                <div>
                  <span className="text-muted-foreground text-[10.5px] block font-medium">
                    Stage
                  </span>
                  <span className="text-foreground font-semibold mt-0.5 block">{detail.title}</span>
                </div>
                <div>
                  <span className="text-muted-foreground text-[10.5px] block font-medium">
                    Category
                  </span>
                  <span className="text-foreground font-semibold mt-0.5 block">
                    {detail.category}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-muted-foreground text-[10.5px] block font-medium">
                    Process Description
                  </span>
                  <span className="text-foreground font-medium mt-0.5 block leading-normal">
                    {detail.description}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground text-[10.5px] block font-medium">
                    Responsible Role
                  </span>
                  <span className="text-foreground font-semibold mt-0.5 block">
                    {detail.ownerRole}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground text-[10.5px] block font-medium">
                    Governing Standard
                  </span>
                  <span className="text-foreground font-semibold mt-0.5 block leading-snug">
                    {detail.governingStandard}
                  </span>
                </div>
              </div>
            </div>

            {/* Key Deliverables — same section label pattern as LifecyclePanel */}
            <div className="space-y-2">
              <div className="flex justify-between items-center border-b border-border/60 pb-2">
                <h4 className="text-[12px] font-bold text-foreground uppercase tracking-wider">
                  KEY DELIVERABLES
                </h4>
              </div>
              <ul className="space-y-2 pt-0.5">
                {detail.keyOutputs.map((item, idx) => (
                  <li key={idx} className="flex items-center gap-2 text-[12px] text-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Active Projects at this node */}
            {selectedNode && getProjectsAtNode(selectedNode).length > 0 && (
              <div className="space-y-2">
                <div className="flex justify-between items-center border-b border-border/60 pb-2">
                  <h4 className="text-[12px] font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <Building2 className="h-3.5 w-3.5" />
                    ACTIVE PROJECTS ({getProjectsAtNode(selectedNode).length})
                  </h4>
                  <span className="text-[10px] text-muted-foreground font-mono">Live Pipeline</span>
                </div>
                <div className="space-y-2">
                  {getProjectsAtNode(selectedNode).map((proj) => (
                    <div
                      key={proj.projectId}
                      className="rounded-lg border border-border/60 bg-card p-3 space-y-2 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-foreground">
                            {proj.project}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            {"subtitle" in proj
                              ? proj.subtitle
                              : `${entityById(proj.entityId)?.short || proj.entityId} · ${proj.branch} · ${lifecycleDaysInStage(proj)} days in stage`}
                          </div>
                        </div>
                        {proj.blocked ? (
                          <span className="rounded-md bg-destructive/12 px-2 py-0.5 text-[9.5px] font-bold text-destructive uppercase tracking-wider">
                            Blocked
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-warning/12 px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-warning border border-warning/20">
                            <span className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse" />
                            In Progress
                          </span>
                        )}
                      </div>
                      {proj.blocked && (
                        <div className="text-[11px] text-destructive bg-destructive/8 p-2 rounded-md border border-destructive/20 flex items-start gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{proj.blocked.reason}</span>
                        </div>
                      )}
                      {onSelectProject && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectProject(proj.projectId);
                            setSelectedNode(null);
                          }}
                          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary px-3 py-1.5 text-[11.5px] font-semibold transition-colors cursor-pointer"
                        >
                          <span>
                            Open {proj.project} {openLabel}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {/* END: INLINE DETAIL PANEL */}
      </div>
      {/* END: FlowchartStage flex row */}
    </div>
  );
}
