# ESG Command Module — Backend Technical Specification

**Status**: Approved, implementation in progress
**Scope**: Phase 1 — backend foundation (RBAC, data intake, aggregation)
**Related documents**: `02-low-level-design.md`, `03-database-schema.md`, `04-data-flow-diagrams.md`, `05-flow-charts.md`, `06-implementation.md`

---

## 1. Background

The ESG Command Module is a UI for Transvolt Mobility's EV fleet ESG (Environmental, Social, Governance) compliance operations — permit tracking, audit management, environmental monitoring, GHG accounting, and lender-facing reporting (BRSR, AMR, GHG ledgers). The existing frontend (`src/`) is feature-complete against its BRD — every tab, workflow, and calculation the business requirements describe is actually built and working in the UI.

What it does not have is a real backend. All data lives in the browser's `localStorage`. Role-based access control is decided client-side by pattern-matching the signed-in user's email address, with no server-side enforcement at all. This document specifies the backend that replaces both.

## 2. Problem statement

Two concrete, confirmed defects motivate this work, found by comparing the BRD against the actual running application rather than trusting either in isolation:

**Authorization is not enforced.** The current `getRoleFromEmail()` function assigns a role by checking whether the signed-in user's email contains a substring like `"admin"` or `"approver"`. Authentication (via the existing `ea-platform` Entra SSO) is real; authorization is not. For a module whose stated purpose is an "audit defense shield," this is the gap that matters most — anyone with a valid login token can effectively choose their own permission level.

**The GHG emission factor used in lender-facing calculations does not match the one shown in the admin configuration screen.** The Masters tab displays an editable Grid Electricity emission factor of `0.716` (sourced to "CEA Baseline v19"). The actual Scope 2 calculation code has a second, independent, hardcoded factor of `0.82`. Editing the Masters-tab value has no effect on the number that appears in exported reports. This is a silent, structural data-integrity defect in a number that external lenders rely on.

Both defects are fixed **by construction** in this backend's design — see §5 and §7.

## 3. Goals and non-goals

**Goal**: stand up a FastAPI + Postgres backend giving the existing frontend a real data layer — server-enforced RBAC, persistent tables for every data-intake surface, and three read-only aggregation endpoints (NC register, GHG calculation, SLA escalation) — while leaving the historically-correct parts of the existing design (the workflow state machine, the SLA math, the GHG formulas themselves) untouched, since they were already right.

**Explicitly out of scope for this phase**:
- Wiring the existing frontend to actually call this API (frontend continues on its current mocks until a follow-up phase).
- Real file storage for vendor documents and policy PDFs (the table shape exists; the upload mechanism is a separate ticket).
- Notification delivery (email/Slack) for SLA escalations (the schema supports it; delivery is not built).
- A separate authentication boundary for external stakeholders (lenders/DFIs) — tracked as a distinct future initiative.

## 4. Stakeholders and roles

Eleven roles, unchanged from the existing frontend's role model (carried forward, not redesigned, since the role taxonomy itself was never in question — only its enforcement):

| Role | Who | Primary surface |
|---|---|---|
| `esg_team` | ESG Lead / Team | Full access — all tabs, final sign-off |
| `site_manager` | Site / Depot Manager | Monthly telemetry entry, local permit applications |
| `project_manager` | Project / Depot construction lead | Permits, site compliance, ESAP tasks |
| `hse` | HSE / EHS officer | Safety statistics, incident reports |
| `hr` | HR / People | Workforce statistics, diversity records |
| `operations` | Energy / Operations | Grid draw, solar generation, battery data |
| `finance` | Finance / Accounts | Electricity spend, CSR spend |
| `legal` | Compliance / Legal | Corporate licenses, policies |
| `reviewer` | ESG Reviewer | Intermediate validation queue |
| `approver` | ESG Approver | Final sign-off, return-for-correction authority |
| `admin` | ESG Administrator | Masters configuration, full override |

## 5. Architecture decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | Separate backend service (not shared with the existing Site Readiness module's backend) | Compliance/legal sensitivity of ESG data warrants its own service boundary |
| D2 | Server-owned authorization (`user_roles` table) | `ea-platform`'s identity response carries no role claim — the only correct place to decide authorization is a system that actually knows the org's role assignments |
| D3 | Python / FastAPI, Postgres 16 | Team stack preference; Postgres chosen for real constraint/trigger enforcement (see §7) |
| D4 | Monorepo — `/frontend` + `/backend`, npm workspaces for the frontend side | Keeps one repository, one PR history, without forcing Python tooling into the Node dependency graph |
| D5 | External stakeholder access (lenders/DFIs) is a separate authentication boundary, future work | External parties are not Transvolt employees and should not share the internal session model |
| D6 | Document custody (file storage) built fresh in a later phase | No existing DMS to integrate against |
| D7 | **Two data-capture layers, never sharing a status lifecycle**: continuous/ungated (environmental field observations, lab tests, vehicle/water logs) vs. periodic/gated (monthly AMR/GHG indicators, with a real Draft→Submitted→Reviewed→Approved workflow) | The existing frontend's own language — *"continuous capture; monthly reporting on the 7th"* — already describes two different data-integrity guarantees; collapsing them into one workflow would either over-gate routine field logging or under-gate lender-facing numbers |
| D8 | Build order within intake: (a) permits/audits/monitoring — the three sources feeding the NC register — first, (b) the AMR/GHG indicator workflow second, (c) policies/training/vendor docs last | The NC register is the module's core value proposition ("a pump against compliance decay"); everything else is secondary to getting that right |
| D9 | **ESG owns identity natively** — its own `username`/`password` accounts, admin-provisioned, with Microsoft SSO as an optional one-time convenience bridge (matched by email-prefix-as-username, never auto-provisioning an account) | Keeps every request's authorization check local to this service — no per-request dependency on another team's identity backend's uptime |

## 6. Delivery process

This backend was specified and built using a spec-first, test-first workflow:

1. **Spec** — this document and its companions, written and reviewed before any code.
2. **Ground** — every third-party library dependency was actually installed and its exact API signatures verified (not recalled from training data) before being relied on in the spec. Two real defects were caught this way before they became runtime bugs: a missing `sqlalchemy[asyncio]` extra that would have produced a first-run `ImportError`, and several dependency version ranges that would have resolved to stale releases under the originally-chosen package manager's version syntax.
3. **Red tests** — the full test suite (26 tests covering all 13 Acceptance Criteria plus edge cases) was written and confirmed failing *for the right reason* (the application didn't exist yet, not a bug in the tests) before implementation began. The suite runs against a real, disposable Postgres container per run — no mocked database, since this schema deliberately leans on real constraints and triggers for correctness.
4. **Implement** — smallest diff that makes the locked tests pass, without weakening any check.
5. **Review** — an independent adversarial pass against the spec and the diff before sign-off.

See `06-implementation.md` for what was actually built and the verification evidence.

## 7. The two bugs, and how this design prevents their recurrence

**Authorization**: see the flow in `05-flow-charts.md` §2. There is no code path in this design that grants a role without a `user_roles` row an administrator explicitly created — no default, no inference from email content.

**GHG factor drift**: see `04-data-flow-diagrams.md` DFD 3. The new schema adds one explicit column (`indicator_definitions.ghg_factor_key`) that is the *only* mechanism linking an indicator to the emission factor that multiplies it. There is exactly one table (`ghg_emission_factors`) that can hold that number, and the calculation endpoint reads it live, every time, with no hardcoded constant anywhere in the code path. The regression test (`test_ac10_scope2_uses_live_grid_factor_not_hardcoded_082`) asserts the exact expected number and explicitly asserts the old wrong number is absent — not just "a response came back."

## 8. Non-functional requirements (carried forward from the existing BRD, still binding)

- Filter/navigation interactions redraw in under 400ms (Doherty threshold).
- WCAG 2.2 AA contrast and keyboard-navigation standards on any UI surface touching this API.
- Standard users are locked out of Masters configuration (enforced server-side now, not just hidden in the UI).
- Supply-chain (vendor) onboarding files are quarantined — `pending` → `submitted` → `verified`/`rejected` — before being treated as valid, once document upload lands in a later phase.

## 9. Open items

- **Entity/depot canonical list**: the existing frontend contains two independent, disagreeing lists of operational entities (one used by the compliance dashboards, a different one — including two sites that don't exist in the first list — used by the data-entry portal). This backend defaults to the richer, dashboard-facing list and does not migrate the two orphan sites until a product decision confirms whether they're real. Tracked explicitly rather than silently resolved either way.
