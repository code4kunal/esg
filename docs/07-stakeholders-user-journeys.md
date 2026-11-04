# ESG Command Module — Stakeholders & User Journeys

Companion to `01-specification.md` §4 (role table) and `05-flow-charts.md` (process mechanics). This document answers a different question than either: *who actually touches this system, and what does a day with it look like for them.*

---

## 1. Stakeholder map

```mermaid
flowchart TB
    subgraph internal["Internal — Transvolt staff, ESG-owned accounts (D9)"]
        direction LR
        SM["Site / Depot Manager"]
        PM["Project Manager"]
        HSE["HSE / EHS Officer"]
        HR["HR"]
        OPS["Energy / Operations"]
        FIN["Finance"]
        LEGAL["Compliance / Legal"]
        REV["ESG Reviewer"]
        APP["ESG Approver"]
        LEAD["ESG Team / Lead"]
        ADMIN["ESG Administrator"]
    end

    subgraph external["External — not Transvolt employees, separate concerns"]
        direction LR
        AUDITOR["Internal/External\nAuditors"]
        VENDOR["Vendors / Contractors"]
        LENDER["Lenders / DFIs\n(External Portal, future ticket)"]
        REG["Regulators\n(read exported reports,\nno system access)"]
    end

    SM & PM & HSE & HR & OPS & FIN & LEGAL -->|"contribute data"| System[("ESG Command\nbackend")]
    REV --> System
    APP --> System
    LEAD --> System
    ADMIN -->|"configures Masters,\nmanages accounts"| System
    AUDITOR -->|"findings, via an ESG staff member\n— no direct auditor login in Phase 1"| System
    VENDOR -->|"self-attested docs, via an ESG staff member\n— no direct vendor login in Phase 1"| System
    System -->|"xlsx export, out of band"| LENDER
    System -->|"xlsx export, out of band"| REG

    style external fill:#2a2a1a,color:#fff
```

**A structural note this diagram makes visible**: in this phase, auditors and vendors do not have their own logins — their findings and documents are entered by an ESG staff member on their behalf (matching the BRD's existing workflow, where the system is an internal command center, not a multi-tenant portal). Lenders and regulators never touch the system directly; they receive an exported file. If any of these three groups needs direct system access later, that's a new authentication boundary (like the already-tracked External Portal), not a role added to the existing table.

---

## 2. Role-by-role summary

| Role | Primary concern | Touches which endpoints most |
|---|---|---|
| **Site / Depot Manager** | Keep their depot's permits current, log monthly telemetry | `compliance/records`, `monitoring/readings`, `esms/*` |
| **Project Manager** | Depot construction lifecycle, local ESAP tasks | `compliance/records`, `audits`, `esap-action` |
| **HSE / EHS Officer** | Safety incidents, training | `esms/observations`, `policies/training` |
| **HR** | Workforce stats feeding BRSR | `indicator-values` (social indicators) |
| **Energy / Operations** | Grid draw, solar, battery data | `monitoring/readings`, `indicator-values` (energy indicators) |
| **Finance** | Electricity spend, CSR spend | `indicator-values` (financial indicators) |
| **Compliance / Legal** | Corporate licenses, policies | `compliance/records` (corporate), `policies` |
| **ESG Reviewer** | Validate submitted indicator values | `indicator-values/.../review` |
| **ESG Approver** | Final sign-off, return-for-correction | `indicator-values/.../approve`, `.../return` |
| **ESG Team / Lead** | Everything — full visibility, final escalation point | all of the above, plus `aggregation/*` |
| **ESG Administrator** | Masters configuration, account provisioning | `rbac/users`, `masters/*` |

---

## 3. Journey — Site Manager: monthly telemetry, start to approved

The most frequent path through the system, and the one the gated workflow (`05-flow-charts.md` §3) exists to protect.

```mermaid
sequenceDiagram
    actor SM as Site Manager
    participant API as ESG Backend
    actor REV as Reviewer
    actor APP as Approver

    SM->>API: POST /indicator-values (draft) — enters this month's grid kWh, diesel L, water kL
    Note over SM,API: Status: Draft. Visible only to SM and ESG Team.
    SM->>API: PATCH .../submit
    Note over API: Status: Submitted. Appears in Reviewer's queue.
    REV->>API: GET /indicator-values?status=submitted
    REV->>API: PATCH .../review
    Note over API: Status: Reviewed. Appears in Approver's queue.
    APP->>API: PATCH .../approve
    Note over API: Status: Approved. Locked. Now feeds GET /aggregation/ghg and lender reports.

    alt Reviewer finds a problem instead
        REV->>API: PATCH .../return {reason: "diesel figure looks 10x too high"}
        Note over API: Status: Returned. Back in SM's queue with the reason attached.
        SM->>API: PATCH .../submit (corrected)
    end
```

**What the Site Manager actually experiences**: a form with a handful of numeric fields, a Save Draft button, and a Submit button. They don't see — and don't need to see — the reviewer/approver queue mechanics; the system routes the record to the right people automatically based on status.

---

## 4. Journey — Auditor finding to corrective action (via Project Manager)

```mermaid
sequenceDiagram
    actor PM as Project Manager\n(entering on the auditor's behalf)
    participant API as ESG Backend
    actor Owner as Action Owner\n(e.g. Depot Manager)

    PM->>API: POST /audits (schedule, e.g. "Q2 EHS audit")
    Note over PM,API: later, after the audit is conducted:
    PM->>API: POST /audits/{id}/findings {result: "nc", remarks: "spill containment cracked"}
    Note over API: AC-4: a "nc" result with no remarks is rejected 400 —\nthe finding cannot exist without an explanation.
    PM->>API: POST /audit-findings/{id}/esap-action {owner, due_date}
    Note over API: nc_ref auto-generated (e.g. NC-2026-014).\nThis finding now appears in GET /aggregation/nc-register\nuntil the finding's result changes or it's superseded.
    Owner->>Owner: fixes the containment issue
    Owner->>PM: reports it closed (no direct Owner login in Phase 1)
    PM->>API: PATCH esap action status -> closed
```

**Why this matters to the NC register specifically**: the finding stays visible in `GET /aggregation/nc-register` for as long as `audit_findings.result = 'nc'` — closing the ESAP action tracks the *response*, it doesn't retroactively change what the auditor found. An external lender reading the register sees the finding until someone with the authority to do so re-audits and changes the finding's own result.

---

## 5. Journey — ESG Administrator: onboarding a new user

```mermaid
sequenceDiagram
    actor Admin as ESG Administrator
    participant API as ESG Backend

    Admin->>API: POST /rbac/users {username: "priya.nair", password, display_name, role: "site_manager", entity_scope: <MBMT>}
    Note over API: Writes audit_trail — every account creation is itself an audited action.
    Note over Admin: Priya can now either:
    alt Native login
        Admin->>Admin: shares the password with Priya directly (admin-provisioned, no self-registration)
    else Microsoft SSO bridge
        Note over Admin: No action needed — if Priya's Transvolt email is\npriya.nair@transvolt.in, the username already matches;\nshe can sign in via the existing Microsoft login button.
    end
```

**The one hard edge case this surfaces**: if an admin creates a username that does *not* match the person's email prefix (e.g. a contractor with a non-standard email), that person can only use native login — the Microsoft SSO bridge will never find a match, by design (no auto-provisioning, see `05-flow-charts.md` §1).

---

## 6. Journey — ESG Lead: the monthly "is anything overdue" check

```mermaid
sequenceDiagram
    actor Lead as ESG Lead
    participant API as ESG Backend

    Lead->>API: GET /aggregation/nc-register?audience=internal
    Note over API: Complete view — permits, audit NCs, monitoring breaches,\nnothing withheld, sorted oldest-open-first.
    Lead->>API: GET /aggregation/escalations
    Note over API: Who's overdue, at what SLA level, escalated to whom.
    Lead->>API: GET /aggregation/ghg?period=2026-06
    Note over API: This month's Scope 1/2/3 — the number that, before this\nbackend, could silently disagree with what Masters showed.
    Lead->>Lead: follows up directly with whoever's named as the owner
```

This is the "pump against compliance decay" promise made concrete: one person, three read-only calls, a complete picture — no spreadsheet reconciliation, no browser-tab-dependent state.

---

## 7. Journey — Lender / DFI (out of scope this phase, shown for context)

```mermaid
sequenceDiagram
    actor Lead as ESG Lead
    participant API as ESG Backend
    actor Lender as Lender / DFI

    Lead->>API: GET /aggregation/nc-register?audience=external
    Note over API: withheld_external=true rows dropped server-side (AC-12) —\nnot just hidden in a UI, genuinely absent from the response.
    Lead->>Lead: compiles into the lender's required report format
    Lead->>Lender: emails the export (out of band — no lender login exists yet)
```

This journey has a deliberately thin backend footprint right now — the `audience=external` redaction is real and already enforced, but the delivery mechanism to the lender is still a human exporting and emailing a file, not a portal. See `01-specification.md` §3/D5 for why that's tracked as separate, future work rather than built speculatively here.
