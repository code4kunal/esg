# ESG Command Module — Database Schema

**Source of truth**: `.claude/work/SCHEMA.sql` (27 tables, Postgres 16). This document is a diagrammed reference derived from it — if the two ever disagree, `SCHEMA.sql` wins; update this doc, don't patch around it.

**Conventions** (binding for every table): `snake_case`, plural table names, `uuid` primary keys (`gen_random_uuid()`), every foreign key indexed, `created_at`/`updated_at` timestamps, soft-delete (`deleted_at`) on evidentiary tables vs. `active` flag on Masters-editable lookup tables, `numeric` (never `float`) for anything that becomes a lender-facing figure.

---

## 1. Domain map

The schema splits into two layers that never share a status lifecycle, plus a governance layer that reads both. This is the single most important structural fact about the data model — the rest of this document is detail underneath it.

```mermaid
flowchart TB
    subgraph identity["Identity & RBAC"]
        USERS[esg_users]
        ROLES[user_roles]
        ORG[org_entities / org_depots]
    end

    subgraph continuous["Layer 1 — Continuous capture (ungated, D7)"]
        OBS[site_observations]
        LAB[lab_tests]
        VEH[vehicle_data_records]
        DW[drinking_water_records]
        WW[waste_water_records]
        MON[monitoring_readings]
    end

    subgraph gated["Layer 2 — Periodic gated workflow (D8-b)"]
        IV[indicator_values]
        IVE[indicator_value_entries]
        IND[indicator_definitions]
    end

    subgraph compliance["Compliance & Assurance (D8-a)"]
        CR[compliance_records]
        AUD[audits]
        AF[audit_findings]
        ESAP[esap_actions]
    end

    subgraph masters["Masters (admin-editable lookups)"]
        CT[compliance_types]
        MP[monitoring_params]
        GHG[ghg_emission_factors]
    end

    subgraph governance["Governance (reads everything, writes nothing back)"]
        TRAIL[audit_trail — immutable]
        ESC[escalations]
    end

    USERS -->|owns| ROLES
    ORG --> CR
    ORG --> AUD
    ORG --> MON
    ORG --> OBS

    CT -->|lead_days governs expiry state| CR
    MP -->|limit_value governs breach| MON
    GHG -->|factor, via ghg_factor_key| IND
    IND --> IVE
    IV --> IVE

    CR -->|overdue| NC{{"NC Register\n(aggregation, no table)"}}
    AF -->|result = nc| NC
    MON -->|value > limit| NC

    IVE -->|quantity x factor| GHGCALC{{"GHG Calc\n(aggregation, no table)"}}
    GHG --> GHGCALC

    IV -.writes.-> TRAIL
    CR -.writes.-> TRAIL
    GHG -.writes.-> TRAIL
    CR -.feeds.-> ESC
    IV -.feeds.-> ESC

    AF -->|nc finding| ESAP

    style gated fill:#1a3a4a,color:#fff
    style continuous fill:#2a2a1a,color:#fff
    style governance fill:#3a1a1a,color:#fff
```

**Reading this diagram**: solid arrows are foreign keys (structural). Dashed arrows are "feeds into" relationships that exist only in application logic — `audit_trail` and `escalations` have no FK back to the tables they describe; they're populated by the API layer at request time, never by a database trigger (except `audit_trail`'s own immutability enforcement, which is the one trigger in this schema — see §4). The two hexagon nodes (NC Register, GHG Calc) are **not tables** — they're read-only aggregation endpoints computed live from the tables feeding them. This is deliberate: a wrong number in either of those endpoints must be fixable by fixing a query, never by finding and correcting a stale materialized row.

---

## 2. Identity & RBAC

```mermaid
erDiagram
    ORG_ENTITIES ||--o{ ORG_DEPOTS : "has"
    ORG_ENTITIES ||--o{ USER_ROLES : "scopes (nullable = all)"
    ESG_USERS ||--|| USER_ROLES : "has exactly one role row"
    ESG_USERS ||--o{ USER_ROLES : "grants (granted_by_user_id)"

    ORG_ENTITIES {
        uuid id PK
        text display_ref UK "mbmt, silvassa, corp"
        text name
        text short_name
        boolean active
    }
    ORG_DEPOTS {
        uuid id PK
        uuid entity_id FK
        text display_ref UK "per entity"
        text name
        boolean active
    }
    ESG_USERS {
        uuid id PK
        text username UK "Entra email local-part convention"
        text password_hash "argon2"
        text display_name
        boolean active
    }
    USER_ROLES {
        uuid user_id PK_FK
        esg_role role "11 values, enum"
        uuid entity_scope FK "nullable"
        uuid granted_by_user_id FK
    }
```
```

No row in `user_roles` for a given `esg_users.id` ⇒ that user is authenticated but **not authorized** for anything — `403` on every protected endpoint, by design (`AC-1`). There is deliberately no default role.

---

## 3. Compliance & Assurance

```mermaid
erDiagram
    COMPLIANCE_TYPES ||--o{ COMPLIANCE_RECORDS : "typed by"
    ORG_ENTITIES ||--o{ COMPLIANCE_RECORDS : "belongs to"
    ORG_DEPOTS ||--o{ COMPLIANCE_RECORDS : "optionally scoped to"
    ESG_USERS ||--o{ COMPLIANCE_RECORDS : "owned by"
    COMPLIANCE_RECORDS ||--o{ COMPLIANCE_AUTO_FIELDS : "has"

    ORG_ENTITIES ||--o{ AUDITS : "belongs to"
    AUDITS ||--o{ AUDIT_FINDINGS : "has"
    AUDITS }o--o| COMPLIANCE_RECORDS : "maintains cert (record_id)"
    AUDIT_FINDINGS ||--o| ESAP_ACTIONS : "spawns (source_kind=internal/external_audit)"
    ESG_USERS ||--o{ ESAP_ACTIONS : "owns"

    COMPLIANCE_TYPES {
        uuid id PK
        text key UK "fire-noc, cto, ..."
        compliance_category category "permit | site"
        integer lead_days "renewal alert window"
        esg_role owner_role
        boolean active
    }
    COMPLIANCE_RECORDS {
        uuid id PK
        uuid type_id FK
        uuid entity_id FK
        uuid depot_id FK "nullable"
        date expiry_date "NULL = perpetual"
        uuid owner_user_id FK
        boolean withheld_external "NC-register redaction flag"
        text renewal "none | initiated"
        timestamptz deleted_at
    }
    AUDITS {
        uuid id PK
        audit_kind kind "internal | external"
        uuid entity_id FK
        audit_status status "planned | in_progress | closed"
        uuid record_id FK "nullable, cert this audit maintains"
    }
    AUDIT_FINDINGS {
        uuid id PK
        uuid audit_id FK
        finding_result result "compliant | nc | observation"
        text remarks "CHECK: required when result = nc"
    }
    ESAP_ACTIONS {
        uuid id PK
        esap_source_kind source_kind
        uuid source_id "polymorphic — not a real FK"
        uuid owner_user_id FK
        esap_status status "open | in_progress | closed"
        text nc_ref "human-readable, e.g. NC-2026-014"
    }
```
```

`audit_findings.remarks` carries a DB-level `CHECK (result <> 'nc' OR remarks IS NOT NULL)` — a non-conformance can never be recorded without an explanation, enforced below the application layer, not just in a form validator (`AC-4`).

---

## 4. Monitoring (periodic) vs. ESMS continuous capture

These look similar (both are environmental readings) but are deliberately unconnected — see the brainstorm decision **D7**: continuous capture is logged as it happens with no approval gate, periodic monitoring readings feed the NC-register breach check.

```mermaid
erDiagram
    MONITORING_PARAMS ||--o{ MONITORING_READINGS : "limit governs breach"
    ORG_ENTITIES ||--o{ MONITORING_READINGS : "scoped to"
    ORG_DEPOTS ||--o{ MONITORING_READINGS : "scoped to"

    MONITORING_PARAMS {
        uuid id PK
        text key UK "pm10, pm25, noise_day, ..."
        numeric limit_value "regulatory threshold"
        text category "air | water | noise | waste"
    }
    MONITORING_READINGS {
        uuid id PK
        uuid param_id FK
        uuid entity_id FK
        uuid depot_id FK
        char_7 period "YYYY-MM"
        numeric value
        text source "manual | excel"
    }
```

```mermaid
erDiagram
    ORG_ENTITIES ||--o{ SITE_OBSERVATIONS : "scoped to"
    SITE_OBSERVATIONS ||--o{ SITE_OBSERVATION_EVIDENCE : "has"
    ORG_ENTITIES ||--o{ LAB_TESTS : "scoped to"
    ORG_ENTITIES ||--o{ VEHICLE_DATA_RECORDS : "scoped to"
    ORG_ENTITIES ||--o{ DRINKING_WATER_RECORDS : "scoped to"
    ORG_ENTITIES ||--o{ WASTE_WATER_RECORDS : "scoped to"

    SITE_OBSERVATIONS {
        uuid id PK
        uuid entity_id FK
        uuid depot_id FK
        char_7 period
        text compliance "compliant | partially_compliant | non_compliant | not_applicable"
        text severity "low | medium | high | critical"
        text ca_description "embedded corrective action, 1:1"
        action_status ca_status
    }
    SITE_OBSERVATION_EVIDENCE {
        uuid id PK
        uuid observation_id FK
        text doc_type "photo | document | manifest | lab_report"
        text file_url "nullable — real storage is a later ticket"
    }
    LAB_TESTS {
        uuid id PK
        text test_type "vehicle_data | dry_waste | wet_waste | hazardous_waste | drinking_water | waste_water"
        jsonb results "heterogeneous per test_type"
        text overall_compliance "within_limits | attention_required"
    }
    VEHICLE_DATA_RECORDS { uuid id PK; jsonb payload }
    DRINKING_WATER_RECORDS { uuid id PK; jsonb payload }
    WASTE_WATER_RECORDS { uuid id PK; jsonb payload }
```

None of the five continuous-capture tables has a `status` column beyond the optional embedded corrective action on `site_observations`/`lab_tests` — there is no submit/review/approve cycle here, by design.

---

## 5. Indicators & GHG (periodic, gated)

```mermaid
erDiagram
    GHG_EMISSION_FACTORS ||--o{ GHG_EMISSION_FACTOR_HISTORY : "every change logged"
    GHG_EMISSION_FACTORS ||--o{ INDICATOR_DEFINITIONS : "ghg_factor_key join"
    INDICATOR_DEFINITIONS ||--o{ INDICATOR_VALUE_ENTRIES : "defines"
    INDICATOR_VALUES ||--o{ INDICATOR_VALUE_ENTRIES : "has"
    ORG_ENTITIES ||--o{ INDICATOR_VALUES : "project_id"
    ORG_DEPOTS ||--o{ INDICATOR_VALUES : "site_id"
    ESG_USERS ||--o{ INDICATOR_VALUES : "responsible / reviewer"

    GHG_EMISSION_FACTORS {
        uuid id PK
        text key UK "grid, diesel-dg, commute, ..."
        smallint scope "1 | 2 | 3"
        numeric factor "numeric(12,6) — never float"
        text factor_source "CEA Baseline v19, DEFRA 2025, ..."
        text note "required on every change"
    }
    GHG_EMISSION_FACTOR_HISTORY {
        uuid id PK
        uuid factor_id FK
        numeric old_factor
        numeric new_factor
        text note "NOT NULL"
        uuid changed_by_user_id FK
    }
    INDICATOR_DEFINITIONS {
        uuid id PK
        text code UK "IND-2026-001"
        text scope "Scope 1 | Scope 2 | Scope 3 | N/A"
        text_array maps_to "subset of amr, ghg, brsr, carbon, impact"
        text ghg_factor_key FK "nullable — explicit join, never inferred"
    }
    INDICATOR_VALUES {
        uuid id PK
        uuid project_id FK
        uuid site_id FK
        char_7 period
        indicator_value_status status "draft|submitted|reviewed|approved|returned"
        text return_reason "required app-layer when returned"
        timestamptz updated_at "optimistic concurrency token"
    }
    INDICATOR_VALUE_ENTRIES {
        uuid id PK
        uuid indicator_value_id FK
        uuid indicator_id FK
        numeric actual "numeric(14,4)"
    }
```

`indicator_definitions.ghg_factor_key` is the single mechanism that decides which emission factor multiplies a given indicator's quantity — **this is the fix for the historical bug** (Masters UI showed one factor, the calculation hardcoded a different one; see `docs/01-specification.md` §2). There is no other matching mechanism (no by-name, no by-scope inference) anywhere in the GHG calc.

---

## 6. Policies, Training, Vendors

```mermaid
erDiagram
    ORG_ENTITIES ||--o{ POLICIES : "belongs to"
    POLICIES ||--o{ POLICY_VERSIONS : "has"
    ORG_ENTITIES ||--o{ TRAININGS : "belongs to"
    TRAININGS ||--o{ TRAINING_ATTENDEES : "has"
    VENDORS ||--o{ VENDOR_DOCUMENTS : "has"

    POLICIES {
        uuid id PK
        text current_version
        uuid owner_user_id FK
        date review_due
    }
    POLICY_VERSIONS {
        uuid id PK
        uuid policy_id FK
        policy_version_status status "draft|submitted|approved|rejected"
        text file_url "nullable — custody is a later ticket"
    }
    TRAININGS { uuid id PK; text subject; date session_date; numeric hours }
    TRAINING_ATTENDEES { uuid id PK; uuid training_id FK; boolean present }
    VENDORS {
        uuid id PK
        text category "battery-recycler | civil-contractor | o-and-m | scrap-dealer"
        date contract_end
    }
    VENDOR_DOCUMENTS {
        uuid id PK
        uuid vendor_id FK
        vendor_doc_status status "pending|submitted|verified|rejected"
        text file_url "nullable — custody is a later ticket"
    }
```

---

## 7. Governance — `audit_trail` and `escalations`

```mermaid
erDiagram
    ESG_USERS ||--o{ AUDIT_TRAIL : "actor_user_id"
    ESG_USERS ||--o{ ESCALATIONS : "owner_user_id"

    AUDIT_TRAIL {
        uuid id PK
        uuid actor_user_id FK
        text actor_username "point-in-time snapshot"
        esg_role actor_role "point-in-time snapshot"
        text record_type "indicator_values | compliance_records | ..."
        uuid record_id "polymorphic — not a real FK"
        text action "submit | review | approve | return | ..."
        text reason
        timestamptz occurred_at
    }
    ESCALATIONS {
        uuid id PK
        text source_type
        uuid source_id "polymorphic — not a real FK"
        smallint level "0-4"
        text severity "normal|reminder|overdue|escalated|critical"
        uuid owner_user_id FK
        esg_role escalated_to_role
        integer days_overdue
        timestamptz computed_at
    }
```

`audit_trail` carries both the live FK (`actor_user_id`) and a point-in-time snapshot (`actor_username`, `actor_role`) so the log reads correctly even after an account is renamed, re-roled, or deactivated — the log must never change retroactively because the live `esg_users`/`user_roles` rows did.

**Immutability**: `audit_trail` has no `updated_at`/`deleted_at` columns, and a `BEFORE UPDATE OR DELETE` trigger (`trg_audit_trail_no_update`, `trg_audit_trail_no_delete`) raises an exception on any attempt to mutate a row — enforced at the database layer, functionally verified against a live Postgres instance (not just asserted in code):

```mermaid
sequenceDiagram
    participant App as Application / DevTools
    participant PG as Postgres
    App->>PG: UPDATE audit_trail SET reason='tampered' WHERE id=...
    PG-->>App: ERROR — audit_trail rows are immutable
    App->>PG: DELETE FROM audit_trail WHERE id=...
    PG-->>App: ERROR — audit_trail rows are immutable
```

---

## 8. Index inventory (beyond standard FK indexes)

| Table | Index | Why |
|---|---|---|
| `compliance_records` | `(expiry_date) WHERE deleted_at IS NULL` | NC-register aging, Masters lead-day alerts |
| `policies` | `(review_due) WHERE deleted_at IS NULL` | policy review SLA |
| `monitoring_readings` | `UNIQUE (param_id, entity_id, depot_id, period)` | the upsert key |
| `indicator_values` | `UNIQUE (project_id, site_id, period)` | the upsert key; also `status` indexed for workflow queues |
| `audit_findings` | `(result) WHERE result = 'nc'` partial | NC-register feed |
| `site_observations`, `lab_tests`, `vehicle_data_records`, `drinking_water_records`, `waste_water_records` | `(entity_id, depot_id, period)` | shared continuous-capture access pattern |
| `escalations` | `(level, computed_at DESC)` | "worst first" dashboard sort |
