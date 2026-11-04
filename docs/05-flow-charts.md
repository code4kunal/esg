# ESG Command Module — Flow Charts

Process and state diagrams. Companion to `docs/04-data-flow-diagrams.md` (what moves where) and `docs/03-database-schema.md` (what's stored).

---

## 1. Authentication — two paths, one session (SPEC §4 / decision D9)

ESG owns identity end-to-end. `ea-platform` (the existing Entra SSO backend) is consulted **at most once per login**, never on the request hot path — this is the design that replaced an earlier draft where every API call re-validated against `ea-platform`.

```mermaid
sequenceDiagram
    participant User
    participant ESG as ESG Backend
    participant EA as ea-platform (Entra SSO)
    participant DB as Postgres (esg_users)

    rect rgb(30,50,40)
    note over User,DB: Path A — Native login (no external dependency)
    User->>ESG: POST /auth/login {username, password}
    ESG->>DB: SELECT password_hash WHERE username=?
    DB-->>ESG: hash
    ESG->>ESG: argon2.verify(hash, password)
    ESG-->>User: 200 {token}  — ESG-signed JWT
    end

    rect rgb(30,40,55)
    note over User,DB: Path B — Microsoft SSO bridge (convenience, optional, one-shot)
    User->>ESG: POST /auth/microsoft/exchange {ea_platform_token}
    ESG->>EA: GET /auth/me  (Bearer ea_platform_token)
    EA-->>ESG: {email: "priya.nair@transvolt.in"}
    ESG->>ESG: username = email.split("@")[0].lower()
    ESG->>DB: SELECT * FROM esg_users WHERE username=? AND active
    alt match found
        DB-->>ESG: user row
        ESG-->>User: 200 {token} — ESG-signed JWT
    else no match
        DB-->>ESG: (none)
        ESG-->>User: 404 — no ESG account provisioned\n(NO auto-create)
    end
    end

    rect rgb(50,30,30)
    note over User,DB: Every subsequent call — local verification only
    User->>ESG: GET /api/v1/... (Bearer esg_jwt)
    ESG->>ESG: jwt.decode(token, JWT_SECRET_KEY, algorithms=["HS256"])
    note right of ESG: ea-platform is NEVER called here.\nThis is what eliminates the\nper-request availability coupling.
    end
```

---

## 2. Authorization — role resolution on every protected call

```mermaid
flowchart TD
    Start(["Request with Bearer token"]) --> Decode{"JWT valid?"}
    Decode -->|no| R401["401 Unauthorized"]
    Decode -->|yes| Lookup["SELECT role FROM user_roles\nWHERE user_id = token.sub"]
    Lookup --> HasRow{"Row exists?"}
    HasRow -->|"no (deliberate — no default role)"| R403a["403 Forbidden"]
    HasRow -->|yes| CheckRole{"role in endpoint's\nallowed-roles list?"}
    CheckRole -->|no| R403b["403 Forbidden"]
    CheckRole -->|yes| CheckScope{"entity_scope set\nAND request targets\na different entity?"}
    CheckScope -->|yes| R403c["403 Forbidden"]
    CheckScope -->|no| Allow(["Request proceeds"])

    style R401 fill:#3a1a1a,color:#fff
    style R403a fill:#3a1a1a,color:#fff
    style R403b fill:#3a1a1a,color:#fff
    style R403c fill:#3a1a1a,color:#fff
    style Allow fill:#1a3a1a,color:#fff
```

This replaces the original frontend prototype's `getRoleFromEmail()`, which assigned a role by substring-matching the user's email (`includes("admin")` → admin) with no server-side check at all — anyone who could get a token could rename their way into Approver. The flow above has no code path that grants a role without a `user_roles` row an admin explicitly created.

---

## 3. Indicator value workflow — state machine (SPEC §5.7, D8-b)

```mermaid
stateDiagram-v2
    [*] --> Draft: POST /indicator-values\n(upsert on project+site+period)
    Draft --> Submitted: PATCH .../submit
    Submitted --> Reviewed: PATCH .../review\n(role: reviewer/esg_team/admin)
    Reviewed --> Approved: PATCH .../approve\n(role: approver/esg_team/admin)
    Approved --> [*]: locked for reporting

    Submitted --> Returned: PATCH .../return\n(reason REQUIRED, 400 if blank)
    Reviewed --> Returned: PATCH .../return
    Returned --> Draft: contributor re-submits
    Returned --> Submitted: PATCH .../submit

    note right of Approved
        Every transition on this diagram
        writes exactly one audit_trail row,
        in the same DB transaction as the
        status change — not best-effort.
    end note
```

### 3a. The concurrency guard underneath every arrow above

Every transition is also gated by an optimistic-concurrency check that isn't visible in the state diagram — two reviewers racing to act on the same record must not silently last-write-win:

```mermaid
sequenceDiagram
    participant R1 as Reviewer A
    participant R2 as Reviewer B
    participant DB as indicator_values

    R1->>DB: GET record (updated_at = T0)
    R2->>DB: GET record (updated_at = T0)
    R1->>DB: PATCH .../review {expected_updated_at: T0}
    DB-->>R1: 200 — status=reviewed, updated_at=T1
    R2->>DB: PATCH .../review {expected_updated_at: T0}
    note right of DB: UPDATE ... WHERE updated_at = T0\naffects 0 rows (now T1, not T0)
    DB-->>R2: 409 Conflict — no audit_trail row written
```

---

## 4. SLA escalation levels (SPEC §7.1 of the BRD, ported server-side)

```mermaid
flowchart LR
    Start(["Daily computation,\nper open compliance item\n/ indicator value / policy"]) --> Diff["days_overdue = today - due_date"]
    Diff --> L0{"days < 1?"}
    L0 -->|yes| Lvl0["Level 0 — normal\nowner: responsible user"]
    L0 -->|no| L1{"days < 3?"}
    L1 -->|yes| Lvl1["Level 1 — overdue\nescalated_to: Project Manager"]
    L1 -->|no| L2{"days < 7?"}
    L2 -->|yes| Lvl2["Level 2 — escalated\nescalated_to: ESG Team"]
    L2 -->|no| L3{"days < 10?"}
    L3 -->|yes| Lvl3["Level 3 — critical\nescalated_to: ESG Head / Approver"]
    L3 -->|no| Lvl4["Level 4 — critical\nescalated_to: Management Board"]

    Lvl0 & Lvl1 & Lvl2 & Lvl3 & Lvl4 --> Upsert[("escalations table\nUPSERT by (source_type, source_id)")]

    style Lvl0 fill:#1a3a1a,color:#fff
    style Lvl1 fill:#3a3a1a,color:#fff
    style Lvl2 fill:#3a2a1a,color:#fff
    style Lvl3 fill:#3a1a1a,color:#fff
    style Lvl4 fill:#5a1a1a,color:#fff
```

Thresholds (`+1 / +3 / +7 / +10` days) and role targets are ported directly from the already-working client-side logic (`src/lib/esg-escalations.ts`) — that logic was correct date-diff math, not a bug; the backend's job is to make it authoritative (server-computed, not recomputed differently by every browser tab) and to give it a durable row to drive future notification delivery from (out of scope this ticket, but the schema supports it — see `escalations.computed_at`).

---

## 5. Vendor document quarantine (SPEC §5.8, D8-c — lowest priority, CRUD only)

```mermaid
stateDiagram-v2
    [*] --> Pending: vendor record created
    Pending --> Submitted: vendor uploads document\n(metadata only — file storage is a later ticket)
    Submitted --> Verified: admin approves
    Submitted --> Rejected: admin rejects (note required)
    Rejected --> Submitted: vendor re-submits
```

No corrective-action or escalation logic attaches to this flow in Phase 1 — it's the simplest state machine in the system, intentionally, since vendor onboarding isn't gating any Acceptance Criterion in this ticket.
