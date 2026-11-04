# ESG Command Module — Data Flow Diagrams

Companion to `docs/03-database-schema.md` (structure) and `docs/05-flow-charts.md` (process/state). This document shows **how data moves** between external actors, the two capture layers, and the reporting surfaces — the question a reader asks when they want to know "where did this number on the dashboard actually come from."

---

## DFD 0 — System context

```mermaid
flowchart LR
    SiteStaff["Site / Depot Staff\n(Site Manager, HSE, Ops, Finance)"]
    ESGTeam["ESG Team / Lead / Admin"]
    ReviewApprove["Reviewer / Approver"]
    EaPlatform["ea-platform\n(Entra SSO identity)"]
    Lender["Lenders / DFIs\n(External Portal — separate ticket)"]

    SiteStaff -->|"logs continuous readings\n+ submits periodic indicators"| Backend
    ESGTeam -->|"configures Masters,\nmanages permits/audits/policies"| Backend
    ReviewApprove -->|"review / approve / return"| Backend
    Backend -->|"one-time identity check\n(login only, never per-request)"| EaPlatform
    Backend -->|"exports (xlsx) — out of band,\nnot a live connection"| Lender

    Backend["ESG Backend\n(FastAPI + Postgres)"]
```

---

## DFD 1 — The two capture layers (the structural fact everything else depends on)

```mermaid
flowchart TB
    subgraph L1["Layer 1 — Continuous capture (D7, no approval gate)"]
        direction LR
        Field["Field staff: ambient readings,\nlab tests, vehicle/water logs"]
        C1[(site_observations\nlab_tests\nvehicle/water records)]
        Field -->|"POST, logged as-is"| C1
        C1 -->|"read-only"| ESMSDash["ESMS Site Monitoring\nDashboard"]
    end

    subgraph L2["Layer 2 — Periodic gated workflow (D8-b)"]
        direction LR
        Contributor["Site/Finance/Ops staff:\nmonthly AMR/GHG indicator entry"]
        IV[(indicator_values\nindicator_value_entries)]
        Contributor -->|"POST (draft)"| IV
        IV -->|"submit"| Reviewer["Reviewer"]
        Reviewer -->|"review"| Approver["Approver"]
        Approver -->|"approve"| Final["Approved — locked\nfor reporting"]
        Reviewer -.->|"return + reason"| Contributor
        Approver -.->|"return + reason"| Contributor
    end

    C1 -->|"breach check\n(value > monitoring_params.limit)"| NCReg{{"NC Register\naggregation"}}
    Final -->|"quantity x live factor"| GHGCalc{{"GHG Calc\naggregation"}}

    style L1 fill:#2a2a1a,color:#fff
    style L2 fill:#1a3a4a,color:#fff
```

**The load-bearing distinction**: Layer 1 has no status field beyond an optional embedded corrective action — a reading is true the moment it's logged. Layer 2 has a real state machine and nothing is "official" until `Approved`. A number can appear on the Site Monitoring dashboard the instant someone types it in; the same person's AMR entry does not appear on a lender-facing report until two other people have signed off on it. This was a deliberate decision in scoping this backend (see `docs/01-specification.md` §3, decision D7), not an accident of the original frontend prototype.

---

## DFD 2 — NC (Non-Compliance) Register: a 3-source union, not a table

```mermaid
flowchart LR
    CR[("compliance_records\nWHERE expiry_date < today")] -->|overdue permits| Union
    AF[("audit_findings\nWHERE result = 'nc'")] -->|audit non-conformities| Union
    MON[("monitoring_readings\nJOIN monitoring_params\nWHERE value > limit_value")] -->|ambient breaches| Union

    Union{{"UNION, sorted by age_days DESC\n(open before closed)"}}

    Union --> Internal["Internal view\n— complete, nothing withheld"]
    Union -->|"DROP rows WHERE\nwithheld_external = true"| External["External view\n— redacted server-side"]

    style Union fill:#1a3a4a,color:#fff
```

Three independent tables feed one logical register. There is no `nc_register` table — this is computed at request time by `GET /aggregation/nc-register`, specifically so that fixing a wrong NC item is always "fix the query or fix the source row," never "find and correct a stale materialized snapshot that's drifted from its sources." The `audience=external` redaction happens **in this query**, server-side — not as a client-side filter that a browser devtools session could bypass (`AC-12`).

---

## DFD 3 — GHG calculation: the bug this backend exists to fix

```mermaid
flowchart LR
    subgraph before["Before this backend (the bug)"]
        direction TB
        MastersUI["Masters UI shows\nfactor = 0.716"] -.->|"displayed only,\nnever actually read"| Nowhere["(dead end)"]
        HardcodedCalc["Calculation code\nhardcodes factor = 0.82"] --> WrongNumber["Number shown to lenders"]
    end

    subgraph after["This backend (the fix)"]
        direction TB
        GHGTable[("ghg_emission_factors\n.factor")] -->|"the ONLY source,\nread live at request time"| CalcEndpoint["GET /aggregation/ghg"]
        IndDef[("indicator_definitions\n.ghg_factor_key")] -->|"explicit join,\nnever inferred by name"| CalcEndpoint
        IVE[("indicator_value_entries\n.actual")] -->|"quantity"| CalcEndpoint
        CalcEndpoint --> CorrectNumber["Number shown to lenders\n= quantity x live factor"]
    end

    style before fill:#3a1a1a,color:#fff
    style after fill:#1a3a1a,color:#fff
```

Editing a factor in Masters today (left) has **zero effect** on the number a lender sees — two independent, disagreeing sources for the same physical quantity. The fix (right) isn't "pick the right hardcoded number" — it's removing hardcoding from the calculation path entirely, with an explicit, unambiguous join (`ghg_factor_key`) so there's exactly one place the mapping is defined. See `backend/tests/test_aggregation.py::test_ac10_scope2_uses_live_grid_factor_not_hardcoded_082` for the regression test — it asserts the exact number (`716.0`) and explicitly asserts it is **not** `820.0`.

---

## DFD 4 — Audit finding → corrective action → NC register (the loop closes)

```mermaid
flowchart LR
    Auditor["Auditor"] -->|"POST finding,\nresult=nc, remarks required"| AF[("audit_findings")]
    AF -->|"triggers"| ESAP[("esap_actions\nsource_kind=internal/external_audit")]
    ESAP -->|"owner_user_id,\ndue_date, status"| Owner["Action owner"]
    Owner -->|"closes"| ESAP
    AF -->|"still feeds until closed"| NCReg{{"NC Register"}}

    style NCReg fill:#1a3a4a,color:#fff
```

An NC finding doesn't leave the register because someone closed the corrective action in a different table — the finding's `result` column is what the NC-register query reads. The ESAP action is the tracked *response* to the finding, not a replacement for it; both exist simultaneously until the underlying audit/compliance state actually changes.
