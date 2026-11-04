# SPEC — ESG Command Module: Backend Foundation (Phase 1)

Ticket: `esg-backend-phase1`
Branch/worktree: `worktree-esg-backend-phase1`

## 1. Goal

Stand up a new `/backend` service (Python/FastAPI + Postgres) inside this monorepo that gives the existing ESG frontend (`src/`) a real data layer: server-enforced RBAC, persistent domain tables for every intake surface, and three read-only aggregation endpoints (NC register, GHG calc, SLA escalation) — replacing `localStorage` and the client-side `getRoleFromEmail()` string-match. Ship a `docker-compose.yml` that brings the whole stack (Postgres + backend + frontend) up locally in one command.

**Non-goals (explicitly out of scope for this ticket):**
- Wiring the frontend to consume the new API (frontend stays on localStorage/mocks this phase — that's Phase 2 of the roadmap agreed with the user).
- ~~Vendor document file upload storage~~ **In scope as of this revision** — see §5.8a. Originally deferred; brought forward on explicit request.
- Notification delivery (email/Slack) for SLA escalations — schema supports it (`escalations` table), delivery is out of scope.
- External Portal (separate lender/DFI auth boundary) — not touched here.
- Standing up a new Entra app registration for ESG — not needed; ESG issues/verifies its own JWTs locally and only calls the existing `ea-platform /auth/me` endpoint once, as an optional convenience bridge at login (see §4/D9).
- Training/Policy/Vendor domain UI parity — tables exist, but this ticket does not need every BRD field reproduced if the current live app doesn't already capture it (ground truth is the code, not blind BRD transcription — see Verified APIs, to be filled in Phase 1/GROUND).

## 2. Context this spec is grounded against

Live code inspected (ground truth, not the BRD prose, whenever they disagree):
- `src/lib/esg-data.ts` — `ComplianceRecord`, `ComplianceType`/`TYPE_MASTER`, `Audit`, `AuditFinding`, `EsapAction`, `MonitoringReading`, `MonitoringParam`/`MONITORING_PARAMS`, `Policy`/`PolicyVersion`, `Vendor`/`VendorDoc`, `GhgParam`/`GHG_PARAMS`, `ESG_GROUP` (entities/depots), `PERIODS`.
- `src/lib/esg-monitoring.ts` — `useMonitoringWorkflow`: `SiteObservation`, `LabTestRecord`, `VehicleDataRecord`, `DrinkingWaterRecord`, `WasteWaterRecord` — the **continuous-capture layer**, ungated (no status field beyond an optional `correctiveAction.status`), persisted to five separate `localStorage` keys.
- `src/lib/esg-roles.ts` — `EsgRole` (11 values incl. default), `ESG_ROLES_CONFIG`, `getRoleFromEmail()` (substring match — the thing being replaced).
- `src/lib/esg-escalations.ts` — `getSlaLevel()`, `getRoleLabelForLevel()`, `getActiveEscalations()` — real date-diff logic, L0–L4, thresholds at +1/+3/+7/+10 days.
- `src/lib/esg-masters.ts` — `useMastersWorkflow`: lead-day overrides and GHG factor overrides, currently plain `useState` (lost on refresh).
- `src/lib/auth.ts` — confirms auth already runs through `ea-platform` (`https://dev-siteops-platform.transvolt.org/api/v1`): `GET /auth/microsoft/login`, `GET /auth/me` returning `{email, full_name|name|username}` — **no role claim in the response**.
- `src/components/esg/projects/ReportDataEntryForm.tsx` — `INDICATORS` (6 rows, `IND-2026-001..006`, each tagged with which reports it feeds via `maps: ["amr","ghg","brsr","carbon","impact"]`), `PROJECTS_MAPPING` (project→sites→indicators), and the record shape persisted to `localStorage['voltline-report-records']` — replaced by the `indicator_values`/`indicator_value_entries` tables in `SCHEMA.sql` — this is the **periodic gated layer**.
- `src/components/esg/OverviewTab.tsx` — `addAuditTrailEntry()` writing to `localStorage['voltline-audit-trail']`; `returnReason` enforcement on the Return-for-correction dialog.

**Two confirmed data-model bugs this spec fixes by construction:**
1. **GHG factor drift.** `GHG_PARAMS` (Masters-tab source, `id:"grid"`, `factor: 0.716`, `factorSource:"CEA Baseline v19"`) and `INDICATORS` in `ReportDataEntryForm.tsx` (`IND-2026-001`, hardcoded `factor: 0.82`) are two independent numbers for the same physical quantity (grid electricity emission factor). The actual Scope-2 number shown to lenders (`ReportDataEntryForm.tsx:1515`, `Number(val) * ind.factor`) uses the hardcoded `0.82`, never the Masters-editable `0.716`. Editing Masters today has zero effect on the exported number. **Fix:** one `ghg_emission_factors` table is the only source; the calc endpoint reads it live, no hardcoded factors anywhere server-side.
2. **Entity/depot list drift.** `ESG_GROUP.entities` = `mbmt` (Bhayandar, Kashimira), `silvassa` (Silvassa Depot), `corp` (Andheri HQ). `PROJECTS_MAPPING` (a *different* list, used only by the Data Portal) = "MBMT Project", "Ulhasnagar Project", "Nagpur Project", "Corporate HQ Project" — Ulhasnagar and Nagpur don't exist in `ESG_GROUP` at all, and Silvassa is missing from `PROJECTS_MAPPING`. **Fix:** one `org_entities`/`org_depots` table; see `ASSUMPTION-4` below — this needs a product-owner call, not a silent pick.

## 3. Architecture decisions already made (binding for this spec)

| # | Decision | Source |
|---|---|---|
| D1 | ESG backend is a **separate service** from the Site Readiness FastAPI backend, sharing only the Entra identity provider via `ea-platform`. | User, this thread |
| D2 | ESG backend **owns its own authorization** (`user_roles` table keyed to email), since `ea-platform`'s `/auth/me` carries no role claim. | User + grounding in `auth.ts` |
| D3 | Stack: **Python/FastAPI**, Postgres. | User, this thread |
| D4 | Repo layout: **npm workspaces monorepo**, `/frontend` + `/backend` siblings; `/backend` is NOT an npm workspace member (own `pyproject.toml`/venv); a `/packages/shared-types` package holds **generated** (not hand-authored) TS types from the backend's OpenAPI spec. | User, this thread |
| D5 | External Portal (lenders/DFIs) is a **separate auth boundary**, out of scope this ticket. | User, this thread |
| D6 | Document custody (vendor certs, policy PDFs) is built **fresh** — no existing DMS. Table shape included, upload mechanism deferred. | User, this thread |
| D7 | ESMS continuous-capture records (`SiteObservation`, `LabTestRecord`, `VehicleDataRecord`, `DrinkingWaterRecord`, `WasteWaterRecord`) stay **schema-separate** from the periodic gated AMR/GHG indicator-value workflow — no shared status lifecycle. | User, this thread |
| D8 | Priority order within intake: (a) `ComplianceRecord`+`Audit`+`AuditFinding`+`MonitoringReading` (NC-register feeders) → (b) AMR/GHG `IndicatorValue` workflow → (c) Policies/Training/Vendor docs. | User, this thread |
| D9 | ESG owns **identity**, not just authorization: native username/password accounts (`esg_users`), admin-provisioned. Microsoft SSO via `ea-platform` is an optional convenience bridge consulted once at login (username-prefix match), never per-request. No auto-provisioning from Microsoft identity. | User, this thread — supersedes the original `ASSUMPTION-1` |

## 4. Auth + RBAC design (Layer 1) — RESOLVED (supersedes the original `ASSUMPTION-1`)

**ESG owns identity end-to-end — no per-request dependency on `ea-platform`.**

**Accounts.** `esg_users`: `username` (unique, convention = the Entra email's local-part, e.g. `priya.nair`), `password_hash` (argon2), `display_name`, `active`. Admin-provisioned only (no self-registration) — created via `POST /rbac/users` by an `admin`, same place the role is assigned (§5.1), matching the user's "create user id and password and their access levels" in one step.

**Two ways to prove you're that username, same session either way:**
1. **Native login** — `POST /auth/login {username, password}` → ESG verifies `password_hash` locally, issues ESG's own JWT (self-signed, `HS256`/`RS256` — exact choice confirmed in Phase 1/GROUND). No external call.
2. **Microsoft SSO bridge (convenience, optional)** — `POST /auth/microsoft/exchange {ea_platform_token}`. The frontend keeps using the Microsoft login button exactly as today (`buildMicrosoftLoginUrl()` in `src/lib/auth.ts`, which is `ea-platform`'s existing, already-deployed Entra flow — not a new app registration). ESG backend calls `ea-platform`'s `GET /auth/me` **once, at exchange time only** (not per request) to resolve the Microsoft email, derives `username = email.split("@")[0].lower()`, looks up `esg_users WHERE username = :username AND active`. Match → ESG issues its own JWT, same as path 1. No match → `404` ("no ESG account provisioned for this user — contact your admin"); **no auto-provisioning** from Microsoft identity, by design — avoids silently creating accounts for anyone with a Transvolt email.

**Every subsequent `/api/v1/*` call authenticates against ESG's own JWT, verified locally** — this is what actually eliminates the `ea-platform` availability coupling my original `ASSUMPTION-1` raised: `ea-platform` is consulted at most once per login session (path 2 only), never on the hot path.

**Authorization**: FastAPI dependency `get_current_principal()` verifies the ESG JWT locally, loads `user_roles` by `user_id` → `EsgRole`. No row → `403` (no default-role fallback — the current client-side `getRoleFromEmail()` silently defaulting to `esg_team` is the privilege-escalation bug being fixed, not ported). Every router dependency declares the roles it accepts.

**Roles** (11, from `esg-roles.ts`, unchanged): `esg_team`, `site_manager`, `project_manager`, `hse`, `hr`, `operations`, `finance`, `legal`, `reviewer`, `approver`, `admin`.

**New `ASSUMPTION-1b` (UNVERIFIED, lower-stakes than the original)**: JWT signing — self-signed `HS256` with a service-held secret (simplest, fine for a single backend service) vs `RS256` with a keypair (no benefit here since nothing else needs to verify ESG's tokens independently). Defaulting to `HS256` unless you want `RS256` for a specific reason.

**Config (`app/core/config.py`, pydantic-settings) — exact env var names, pinned here so Phase 3 and `backend/tests/conftest.py` can't drift apart** (these were an assumption in `conftest.py` during Phase 2/RED TESTS; fixing that loose end now rather than leaving two independent guesses):
- `DATABASE_URL` — `postgresql+asyncpg://...`
- `JWT_SECRET_KEY` — signing secret for ESG's own tokens (§4/D9)
- `JWT_ALGORITHM` — default `HS256` per `ASSUMPTION-1b`
- `EA_PLATFORM_BASE_URL` — base URL for the one-time Microsoft-exchange bridge call (§4)
- `CORS_ORIGINS` — comma-separated, matches `docker-compose.yml`'s existing env var

## 5. Interfaces — REST endpoints

All paths prefixed `/api/v1`. Request/response bodies are Pydantic models mirroring the DB schema (§6); exact field lists match the table definitions, not restated per-endpoint here except where they diverge (e.g. nested read shapes).

### 5.1 Auth + RBAC
- `POST   /auth/login` — `{username, password}` → `{token}`. Public.
- `POST   /auth/microsoft/exchange` — `{ea_platform_token}` → `{token}`. Public. See §4 for the username-match rule and the explicit no-auto-provision behavior.
- `GET    /auth/whoami` — resolves the caller's own `{username, display_name, role}`. Any authenticated caller.
- `POST   /rbac/users` — create `{username, password, display_name, role, entity_scope?}` in one call. Role: `admin`. Writes `audit_trail`.
- `GET    /rbac/users` — list `(username, display_name, role, entity_scope, active, created_at)`. Role: `admin`.
- `PATCH  /rbac/users/{user_id}` — update `{role?, entity_scope?, active?, password?}`. Role: `admin`. Writes `audit_trail`.
- `DELETE /rbac/users/{user_id}` — revoke (`active=false`, never a hard delete — audit history must survive). Role: `admin`. Writes `audit_trail`.

### 5.2 Org (reference data)
- `GET /org/entities` — `org_entities` + nested `org_depots`. Any authenticated caller.
- Entities/depots are **not** editable via this API in Phase 1 (seed-only via migration) — resolving `ASSUMPTION-4` is a precondition to allowing writes.

### 5.3 Compliance intake (D8-a)
- `GET    /compliance/types` — `compliance_types` master. Any authenticated.
- `POST   /compliance/records` — create. Roles: `esg_team`, `project_manager`, `site_manager`, `admin`.
- `GET    /compliance/records?entity_id&depot_id&state=valid|expiring|overdue` — list, `state` computed server-side from `expiry_date` vs `compliance_types.lead_days`.
- `GET    /compliance/records/{id}` — detail.
- `PATCH  /compliance/records/{id}` — update (`remarks`, `renewal`, `withheld_external`, doc pointer). Writes `audit_trail`.

### 5.4 Audits (D8-a)
- `POST  /audits` — schedule. Roles: `esg_team`, `admin`.
- `GET   /audits?kind=internal|external&entity_id` — list.
- `PATCH /audits/{id}` — update status/conducted_on/report_doc.
- `POST  /audits/{id}/findings` — add finding. `remarks` **required** (DB `CHECK`) when `result='nc'` — matches `AuditFinding` comment in `esg-data.ts:1407`. Roles: `esg_team`, `admin` (same as audit scheduling — not separately specified elsewhere in the BRD, so scoped to whoever can create the parent audit).
- `POST  /audit-findings/{id}/esap-action` — create linked `EsapAction`, auto-generates `nc_ref` (`NC-{year}-{seq}`), mirrors `createCorrectiveAction()` in `esg-audit.ts`.

### 5.5 Monitoring — periodic readings (D8-a)
- `GET  /monitoring/params` — `monitoring_params` master (incl. `limit`, for breach detection).
- `POST /monitoring/readings` — upsert `(param_key, entity_id, depot_id, period)` → value. Role: contributor roles + `esg_team`/`admin`.
- `GET  /monitoring/readings?entity_id&depot_id&period`

### 5.6 ESMS continuous capture (D7 — separate, ungated)
- `POST /esms/observations`, `GET /esms/observations?entity_id&depot_id&period`, `PATCH /esms/observations/{id}` (incl. `corrective_action` sub-object close/update).
- `POST /esms/lab-tests`, `GET /esms/lab-tests?...`, `PATCH /esms/lab-tests/{id}`.
- `POST /esms/vehicle-data`, `GET /esms/vehicle-data?...`.
- `POST /esms/drinking-water`, `GET /esms/drinking-water?...`.
- `POST /esms/waste-water`, `GET /esms/waste-water?...`.
- None of these accept or expose a `status` workflow field beyond the optional embedded `corrective_action.status` — by design (D7).

### 5.7 AMR/GHG indicator values — periodic, gated (D8-b)
- `GET   /indicators` — `indicator_definitions` master (the 6 `INDICATORS` rows + `maps` array).
- `POST  /indicator-values` — create/save as `Draft`. Body: `{project_id, site_id, period, values: {indicator_id: number}}`.
- `PATCH /indicator-values/{id}/submit` — `Draft`/`Returned` → `Submitted`. Role: entry owner.
- `PATCH /indicator-values/{id}/review` — `Submitted` → `Reviewed`. Role: `reviewer`, `esg_team`, `admin`.
- `PATCH /indicator-values/{id}/approve` — `Reviewed` → `Approved`. Role: `approver`, `esg_team`, `admin`.
- `PATCH /indicator-values/{id}/return` — any gated state → `Returned`. Body: `{reason: string}` — **`reason` required, `400` if blank**, matches the UI's `handleReturnTask` guard (`OverviewTab.tsx:394`). Role: `reviewer`, `approver`, `esg_team`, `admin`.
- Every status-changing call above writes one `audit_trail` row (schema in `SCHEMA.sql`) inside the same DB transaction as the status update — not best-effort, not fire-and-forget.

### 5.8 Policies / Training / Vendors (D8-c)
- `POST /policies`, `GET /policies?entity_id`, `POST /policies/{id}/versions` (new `PolicyVersion`, draft→submitted→approved/rejected).
- `POST /training`, `GET /training?entity_id&period`.
- `POST /vendors`, `GET /vendors?category`, `POST /vendors/{id}/documents` (metadata row — `file_url` populated via §5.8a's upload flow), `PATCH /vendor-documents/{id}` (`status`: `pending→submitted→verified|rejected`).

### 5.8a File uploads — presigned, S3-compatible (added on explicit request; "agreements can be lengthy")

**Mechanism**: presigned **POST** (not presigned PUT). A plain presigned PUT URL has no way to cap the upload size — S3/MinIO will accept whatever the client sends. A presigned POST carries signed *conditions*, including `content-length-range`, which S3/MinIO enforces itself before accepting a single byte past the limit. For a feature whose whole point is "don't trust the size of an inbound legal PDF," that server-enforced cap is the actual optimization — not a bigger buffer, a smaller attack surface. The backend process **never touches the file's bytes** either way: the client uploads directly to object storage, so request size, backend memory, and backend bandwidth are all structurally unaffected by document size. This is what "optimized for large PDFs" means here — not that large files are handled fast, but that the backend is completely out of their path.

**Flow**:
1. `POST /uploads/presign` — body `{filename: string, content_type: string}`. Any authenticated caller (the narrower role check happens at the domain endpoint — `POST /vendors/{id}/documents`, `POST /policies/{id}/versions` — not here, since this endpoint doesn't know which domain the upload is for yet). Response: `{upload_url, fields, file_key, expires_in, max_bytes}`. `file_key` is server-generated (`{uuid4}/{sanitized filename}` — sanitization strips path separators and `..`, preventing path traversal into another object's key), never client-supplied, so a caller cannot overwrite or guess another upload's key.
2. Client `POST`s the file as `multipart/form-data` directly to `upload_url`, with `fields` as the other form fields, per S3's presigned-POST contract. The backend is not in this request's path at all.
3. Client then calls the existing `POST /vendors/{id}/documents` or `POST /policies/{id}/versions` with `file_url: file_key` from step 1 — this is the point where role-based access control and domain validation (vendor/policy exists, caller has a contributor role) actually apply.
4. `GET /uploads/{file_key}/presign-download` — the direct complement to upload; without it, a stored document could never be retrieved. Any authenticated caller (same reasoning as step 1 — fine-grained "who can see *this* vendor's documents" is a future enhancement, not built here; this matches the existing `require_roles()` i.e.-any-authenticated-caller pattern already used for every other `GET` in this API). Response: `{download_url, expires_in}`.

**Config** (new env vars, `app/core/config.py`): `S3_ENDPOINT_URL` (unset = real AWS; set to MinIO's URL in local/dev), `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` (default `us-east-1`), `S3_PRESIGN_EXPIRES_SECONDS` (default `3600`), `S3_MAX_UPLOAD_BYTES` (default `209715200` = 200 MB — generous for any realistic legal-agreement PDF; text+vector PDFs are compact even at hundreds of pages, this is not a thin margin).

**Local dev**: `docker-compose.yml` gains a `minio` service (S3-compatible, same `boto3` client code path as production — no conditional logic for dev vs. prod beyond the env vars above) plus a one-shot init step that creates the bucket if it doesn't exist.

**Non-goal within this addition**: multipart upload (splitting one file across multiple presigned part-URLs with a separate completion call) is NOT implemented. A single presigned POST handles up to 5 GB per S3's own limit — orders of magnitude beyond any realistic contract PDF — and multipart coordination is meaningfully more complex (client-side retry/resume logic, a completion endpoint, partial-upload cleanup) for a case this ticket's actual documents don't need. If a future document type genuinely needs multi-GB uploads, that's a deliberate follow-up, not an oversight here.

### 5.9 Masters (admin-only; the editable source of truth AC-10/AC-11 depend on)
- `GET   /masters/compliance-types`, `PATCH /masters/compliance-types/{id}` — `lead_days`/`owner_role`. Role: `admin`.
- `GET   /masters/monitoring-params`, `PATCH /masters/monitoring-params/{id}` — `limit_value`. Role: `admin`.
- `GET   /masters/ghg-factors` — `ghg_emission_factors` list.
- `PATCH /masters/ghg-factors/{id}` — `{factor, factor_source, note}`. **`note` required, `400` if blank** (mirrors `setGhgFactor()`'s existing contract in `esg-masters.ts:73-90`). Writes one `ghg_emission_factor_history` row in the same transaction — this is the row `AC-11` checks, and it's what makes a factor change auditable instead of just a Masters-table edit nobody can trace later. Role: `admin`.

### 5.10 Aggregation (Layer 3 — read-only, no new tables)
- `GET /aggregation/nc-register?entity_id&depot_id&audience=internal|external` → unions (a) overdue `compliance_records`, (b) `audit_findings WHERE result='nc'`, (c) `monitoring_readings` where `value > monitoring_params.limit` for the same `(param_key, entity_id, depot_id, period)`. Sorted by `age_days DESC`, open before closed. When `audience=external`, rows with `withheld_external=true` are dropped server-side (not just hidden client-side) — closes the redaction gap that mattered for the "audit defense shield" pitch.
- `GET /aggregation/ghg?entity_id&period` → `{scope1, scope2, scope3, net}`. For each `indicator_definitions` row with a non-null `ghg_factor_key` (the explicit FK to `ghg_emission_factors.key` — added to `SCHEMA.sql` specifically to remove any by-name/by-scope inference ambiguity), look up that period's `indicator_value_entries.actual` and multiply by the live `ghg_emission_factors.factor`. `scope1 = Σ(quantity × factor)` over scope-1 indicators (e.g. diesel), `scope2 = Σ(grid quantity × factor) − Σ(solar quantity × factor)`, `scope3 = Σ(quantity × factor)` over scope-3 indicators (e.g. water). `net = scope1 + scope2 + scope3 − (solar quantity × factor)`. No hardcoded factors anywhere in this code path — every multiplication reads `ghg_emission_factors.factor` at request time.
- `GET /aggregation/escalations?role=<caller's role>` → reads the `escalations` table, refreshed by a scheduled job (`POST /internal/escalations/recompute`, cron-triggered, not user-facing) that re-runs the L0–L4 date-diff logic from `esg-escalations.ts` server-side once a day, upserting rows keyed `(source_type, source_id)`.

## 6. Database schema — conventions + DDL

Full DDL lives in `.claude/work/SCHEMA.sql` (this ticket). Summary conventions (binding for every table in this and future ESG migrations):

- **Naming**: tables and columns `snake_case`, plural table names (`compliance_records`, not `compliance_record`). Every table name is domain-first, no `esg_` prefix (the whole database is ESG's — a redundant prefix on every table is noise, not signal).
- **Primary keys**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()` (requires `pgcrypto`), everywhere. No natural keys as PKs, even where the frontend currently uses human-readable string ids (`"r-factory-bhy"`) — those become a separate indexed `display_ref` column where the UI needs a human-readable code.
- **Foreign keys**: named `<singular_referenced_noun>_id`, e.g. `entity_id → org_entities(id)`, `depot_id → org_depots(id)`, `owner_user_id → esg_users(id)` (never a raw email string — see §4/D9). **Every FK column is indexed** (Postgres does not do this automatically).
- **Timestamps**: `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()` (app-layer sets `updated_at` on every `UPDATE`; no trigger — keeps the write path explicit and testable).
- **Soft delete**: evidentiary/domain tables (`compliance_records`, `audits`, `audit_findings`, `policies`, `vendors`, `indicator_values`) carry `deleted_at timestamptz NULL`; all reads filter `WHERE deleted_at IS NULL` by default. Pure lookup/master tables (`compliance_types`, `monitoring_params`, `ghg_emission_factors`) use an `active boolean NOT NULL DEFAULT true` flag instead (matches the live Masters UI's own `active` toggle — not reinventing a second deletion concept there).
- **Enum vs lookup table**: Postgres native `ENUM` type only for vocabularies fixed by business logic that a code deploy should gate (`audit_kind`, `finding_result`, `compliance_category`, workflow `indicator_value_status`). **Lookup table** (plain rows, editable via the Masters API) for anything the live Masters UI already lets an admin add/edit: `compliance_types`, `ghg_emission_factors`, `monitoring_params`.
- **Money/factor precision**: `numeric(12,4)` for emission factors and computed emissions, never `float`/`double precision` — avoids float-rounding drift in a number that ends up in a lender-facing ledger.
- **Audit trail immutability**: `audit_trail` has no `updated_at`/`deleted_at`. A `BEFORE UPDATE OR DELETE` trigger raises an exception — enforced at the DB layer, not just by omitting UPDATE/DELETE endpoints, so `devtools`-style tampering (the exact gap the current localStorage version has) is structurally impossible, not just discouraged.
- **Audit logging coverage — binding for every router, not just the ones with a review workflow**: every mutating endpoint across every domain (compliance, audits/findings/ESAP, monitoring readings, ESMS continuous-capture records, indicator values, masters lookups, policies/versions, training, vendors/vendor-documents, RBAC) writes exactly one `audit_trail` row in the same transaction as the write it documents — `action="create"` for `POST`, `action="update"` for `PATCH`/`PUT`, `action="delete"` for any soft-delete, or the specific workflow verb (`submit`/`review`/`approve`/`return`) where §5.7's state machine applies. This closes a real gap found during Phase 3 verification: only RBAC and the indicator-value workflow had this wired; `audits.py`, `esms.py`, `monitoring.py`, `masters.py` (beyond GHG factors), `vendors.py`, `policies.py`, and compliance record *creation* (only its `PATCH` was covered) did not. GET endpoints never write `audit_trail`. This is in addition to, not instead of, `ghg_emission_factor_history` — that table stays the detailed domain record for factor changes specifically; `audit_trail` is the one place that answers "show me everything this user touched" across every domain at once, and every mutating endpoint must be findable there.
- **Indexes beyond FKs** (explicit list, also in SCHEMA.sql):
  - `compliance_records (expiry_date) WHERE deleted_at IS NULL` — partial index, feeds NC-register aging + Masters lead-day alerts.
  - `policies (review_due) WHERE deleted_at IS NULL` — same reason, policy review SLA.
  - `monitoring_readings (param_key, entity_id, depot_id, period)` UNIQUE — this is the upsert key (`readingFor`/`setReading` in `esg-monitoring.ts` use exactly this 4-tuple).
  - `indicator_values (project_id, site_id, period)` UNIQUE — mirrors `voltline-report-records`' de-dup key (`r.project === projName && r.site === siteMeta.id && r.reportingPeriod === periodMeta.id`).
  - `indicator_values (status)` — workflow-queue filtering (Reviewer/Approver dashboards).
  - `audit_findings (result) WHERE result = 'nc'` partial — NC-register feed.
  - `site_observations (entity_id, depot_id, period)`, same composite on `lab_tests`, `vehicle_data_records`, `drinking_water_records`, `waste_water_records` — all five continuous-capture tables share this access pattern.
  - `escalations (level, computed_at DESC)` — dashboard "worst first" sort.

## 7. Acceptance Criteria

**Auth + RBAC**
- `AC-1`: Given a caller whose ESG JWT is valid but has no row in `user_roles`, when they call any `/api/v1/*` endpoint, then the response is `403` (not a silent default role).
- `AC-2`: Given a caller with role `site_manager`, when they call `POST /rbac/users` (admin-only), then the response is `403`.
- `AC-3`: Given an `esg_users` row with `username="priya.nair"` and `active=true`, when `POST /auth/microsoft/exchange` is called with a (mocked) `ea_platform_token` that resolves to email `priya.nair@transvolt.in`, then the response is `200` with a valid ESG JWT, and the mocked `ea-platform /auth/me` call happened **exactly once** for that request — never again on subsequent `/api/v1/*` calls using the issued token (verified via a mocked `httpx` client call-count assertion across a 3-request sequence: exchange, then two authenticated API calls).
- `AC-3b`: Given `POST /auth/microsoft/exchange` resolves an email whose prefix has **no** matching `esg_users` row, when called, then the response is `404` and no `esg_users` row is created (no auto-provisioning).
- `AC-3c`: Given `POST /auth/login` with a correct `username`/`password`, when called, then the response is `200` with a valid ESG JWT and **zero** calls to `ea-platform` are made (native login path never touches the external service).

**Compliance / Audit / Monitoring intake**
- `AC-4`: Given an `AuditFinding` POST with `result="nc"` and `remarks` omitted, when submitted, then the response is `400` (DB `CHECK` constraint violation surfaced as a validation error, not a 500).
- `AC-5`: Given a `compliance_records` row with `expiry_date` 10 days in the past and `compliance_types.lead_days=90` for its type, when `GET /compliance/records?state=overdue` is called, then that row is included; when `state=valid` is called, it is excluded.
- `AC-6`: Given a `monitoring_readings` row with `value=118` and its `monitoring_params.limit=100`, when `GET /aggregation/nc-register` is called, then that reading appears in the result as a breach-sourced NC item.

**AMR/GHG indicator workflow**
- `AC-7`: Given an `indicator_values` row in status `Draft`, when `PATCH /indicator-values/{id}/return` is called with an empty `reason`, then the response is `400` and the row's status is unchanged.
- `AC-8`: Given an `indicator_values` row in status `Submitted`, when `PATCH .../review` then `PATCH .../approve` are called in order, then the final status is `Approved` and exactly 2 new `audit_trail` rows exist for that record (one per transition).
- `AC-9`: Given two `POST /indicator-values` calls with the same `(project_id, site_id, period)`, when the second call is made, then it updates the existing row (upsert), not a duplicate — enforced by the `UNIQUE` constraint + `ON CONFLICT`.

**GHG calc correctness (the bug this spec fixes)**
- `AC-10`: Given `ghg_emission_factors` has `grid.factor = 0.716` and an `indicator_values` row with a grid-electricity quantity of `1000`, when `GET /aggregation/ghg` is called, then `scope2` reflects `1000 × 0.716`, not any hardcoded `0.82`.
- `AC-11`: Given an admin updates `ghg_emission_factors.grid.factor` via `PATCH /masters/ghg-factors/{id}` (with required `note`/`source` per the existing `setGhgFactor()` contract), when `GET /aggregation/ghg` is called again for the same period, then the new factor is reflected immediately (no cache, no stale read) — and a `note`-less `PATCH` is rejected `400`.

**NC register redaction**
- `AC-12`: Given a `compliance_records` row with `withheld_external=true` feeding an overdue NC, when `GET /aggregation/nc-register?audience=external` is called, then that row is absent from the response body entirely (not merely flagged) — server-side redaction, not client-side.

**Audit trail immutability**
- `AC-13`: Given an existing `audit_trail` row, when an `UPDATE` or `DELETE` is attempted directly against the table (simulating a compromised/careless app-layer bug, not going through any endpoint — no endpoint exposes this), then Postgres raises and the statement fails.

**Docker Compose**
- `AC-14`: Given a clean checkout of this worktree, when `docker compose up postgres backend` is run, then `postgres` reaches healthy, `backend` runs its migration and starts, and `GET /api/v1/healthz` returns `200`. **Verified** (§12/implementation): both containers reach `healthy`; `alembic upgrade head` runs automatically on container start (confirmed via `\dt` — all 31 tables + `alembic_version` present); `POST /auth/login` with bogus credentials returns a clean `401`, not `500`, proving a real end-to-end DB-backed request path. The `frontend` service is excluded from this AC — its `npm ci` build step fails for reasons predating and unrelated to this ticket (frontend is an explicit Non-goal).

**File uploads (§5.8a)**
- `AC-15`: Given `POST /uploads/presign` is called with `{filename, content_type}`, when the response is used to `POST` a file as `multipart/form-data` directly to `upload_url` with `fields`, then the object lands in the bucket at `file_key` and the backend process made zero calls carrying the file's bytes (verified by asserting the presign response and the subsequent domain-record creation call are the only two backend-side HTTP exchanges in the test).
- `AC-16`: Given `S3_MAX_UPLOAD_BYTES` is configured, when `POST /uploads/presign` is called, then the returned presigned POST policy (`fields.policy`, base64-decoded) contains a `["content-length-range", 1, S3_MAX_UPLOAD_BYTES]` condition — this is what the backend is responsible for and what AWS S3/MinIO enforce from it. **Revised during implementation** (test-suite verification session): the original wording also asserted a *live* oversized upload is rejected by the object store; that behavior was confirmed correct against real S3/MinIO semantics but is NOT enforced by LocalStack Community Edition (the freely-pullable test substitute used after MinIO's images became licensing-gated) — a live oversized upload against LocalStack returns `204`, not `400`. The signed-condition assertion above is the part within this backend's actual control and is what's tested; the live-rejection gap is a documented limitation of the test environment's object-store substitute, not of the shipped code.
- `AC-17`: Given a `file_key` returned from a prior presign+upload, when `GET /uploads/{file_key}/presign-download` is called, then the response's `download_url` successfully retrieves the previously-uploaded bytes.
- `AC-18`: Given a `filename` containing path-traversal characters (e.g. `../../etc/passwd`), when `POST /uploads/presign` is called, then the resulting `file_key` contains no `..` segments and no leading `/` — the server-generated key, not the client-supplied filename, determines the storage path.

## 8. Edge cases & failure modes

- `ea-platform` unreachable → only affects `POST /auth/microsoft/exchange` (returns `503`, not `500` or a silent anonymous fallback); native `/auth/login` and every other endpoint are unaffected since they never call it.
- Clock/period boundary: `indicator_values.period` is a `YYYY-MM` string column (not a `date`), matching `PERIODS` in `esg-data.ts` — validated by regex at the Pydantic layer, not left as a free string.
- Concurrent `PATCH .../review` (and `.../approve`, `.../return`) by two reviewers on the same record: optimistic concurrency, not last-write-wins. **Wire contract**: every `GET` of an `indicator_values` row includes its `updated_at`; every status-changing `PATCH` on it requires the body field `expected_updated_at` (ISO 8601, matching what the caller last read). If the row's current `updated_at` no longer matches, the `UPDATE` affects 0 rows and the endpoint returns `409 Conflict` without writing an `audit_trail` row for the rejected attempt. This directly closes the "DevTools can edit the trail" class of bug by making the transition itself race-safe, not just logged after the fact. (Matches `backend/tests/test_indicator_workflow.py::test_ac8_adjacent_...` exactly — written during Phase 2 against this same contract.)
- `compliance_records.expiry_date` is nullable (perpetual instruments — Certificate of Incorporation, MOA/AOA per `esg-data.ts:279` comment) — NC-register aging query must handle `NULL` without crashing (`NULL` expiry = never overdue, excluded from aging sort).
- Entity/depot drift (`ASSUMPTION-4`): until resolved, `/org/entities` serves only `ESG_GROUP`'s three entities; `PROJECTS_MAPPING`'s Ulhasnagar/Nagpur are **not** migrated — any indicator-value write referencing them will `404` on `project_id`/`site_id` FK lookup, by design, not silently accepted into orphan rows.

## 9. Files to touch (expected blast radius)

New, nothing existing modified:
```
backend/
  pyproject.toml
  alembic.ini
  alembic/env.py, alembic/versions/0001_init.py
  app/main.py
  app/core/config.py, app/core/security.py
  app/db/session.py, app/db/base.py
  app/models/{org,users,rbac,compliance,audit,monitoring,esms,indicators,masters,vendors,audit_trail,escalations}.py
  app/schemas/  (Pydantic, mirrors models/)
  app/routers/  (one per §5 section)
  app/services/{nc_register,ghg_calc,escalations}.py
  tests/  (test-author subagent fills this in Phase 2)
  Dockerfile
docker-compose.yml          # repo root
.claude/work/SCHEMA.sql
.env.example additions documented in SPEC (not written to a real .env)
```
Frontend `src/**` — **untouched this ticket** (D-confirmed Non-goal).

## 10. Assumptions (UNVERIFIED until Phase 1/GROUND or your approval)

- ~~`ASSUMPTION-1`~~ **RESOLVED** by D9 (§4) — ESG owns identity natively; see §4 for the full design and `ASSUMPTION-1b` (JWT signing algorithm, low-stakes).
- `ASSUMPTION-2`: FastAPI + SQLAlchemy 2.0 (async) + asyncpg + Alembic + Pydantic v2 + `argon2-cffi` (password hashing) + `pyjwt` (ESG's own JWT issue/verify) is the stack, already reflected in `backend/pyproject.toml`; exact pinned versions get verified against what's installable in Phase 1/GROUND, not assumed here.
- `ASSUMPTION-3`: Postgres (not MySQL/SQLite) — matches "clean database structure" ask and is the de facto default for FastAPI services; no contrary signal from the repo.

## 11. TODO (explicitly deferred, not resolved — per your instruction)

- `TODO-ENTITY-CANON`: Which entity/depot list is canonical — `ESG_GROUP` (3 entities: MBMT, Silvassa, Corporate) or `PROJECTS_MAPPING` (4 projects incl. the not-in-`ESG_GROUP` Ulhasnagar/Nagpur)? **Default for now: `ESG_GROUP`.** Ulhasnagar/Nagpur are **not** migrated into `org_entities` in Phase 3 until this is confirmed — any reference to them in existing mock data is left behind, not silently dropped-and-forgotten (flagging here is the tracking mechanism). Revisit before Phase 3's seed migration runs.

## 12. Verified APIs (Phase 1 — GROUND)

Method: ran `pip install` for every dependency inside a real `python:3.12-slim` Docker container (not recalled from training data), captured resolved versions, then used `inspect.signature()` against the installed packages for every symbol the spec's interfaces (§4, §5) rely on. Separately, applied the full `SCHEMA.sql` against a live `postgres:16-alpine` container and functionally exercised the `audit_trail` immutability trigger. All commands and raw output are in this session's transcript; summarized below.

| Symbol | Verified signature / behavior | Source |
|---|---|---|
| `argon2.PasswordHasher.hash` | `(self, password: str \| bytes, *, salt: bytes \| None = None) -> str` | `argon2-cffi` 25.1.0, installed package |
| `argon2.PasswordHasher.verify` | `(self, hash: str \| bytes, password: str \| bytes) -> Literal[True]` (raises `VerifyMismatchError` on failure, does not return `False`) | `argon2-cffi` 25.1.0, installed package |
| `jwt.encode` | `(payload: dict, key, algorithm: str \| None = <no-default-sentinel>, ...) -> str` — **`algorithm` has no safe default; must always pass `algorithm="HS256"` explicitly** or PyJWT raises | `pyjwt` 2.15.1, installed package |
| `jwt.decode` | `(jwt: str \| bytes, key='', algorithms: Sequence[str] \| None = None, ...) -> dict` — **`algorithms` must be passed explicitly as a list even for single-algorithm verification**, else PyJWT raises `InvalidAlgorithmError` by design (prevents algorithm-confusion attacks) | `pyjwt` 2.15.1, installed package |
| `sqlalchemy.ext.asyncio.create_async_engine` | `(url: str \| URL, **kw) -> AsyncEngine` | `sqlalchemy` 2.1.6, installed package |
| `sqlalchemy.ext.asyncio.async_sessionmaker.__init__` | `(self, bind=None, *, class_=AsyncSession, autoflush=True, expire_on_commit=True, ...)` | `sqlalchemy` 2.1.6, installed package |
| **Finding**: `from sqlalchemy.ext.asyncio import ...` raises `ImportError: ... requires that the Python 'greenlet' library is installed` unless installed via the `sqlalchemy[asyncio]` extra | Confirmed by reproducing the failure with plain `pip install sqlalchemy`, then fixing it with `pip install sqlalchemy[asyncio]`. **`pyproject.toml` corrected** to `sqlalchemy = {extras = ["asyncio"], version = "^2.0"}`. | `sqlalchemy` 2.1.6 |
| `fastapi.security.HTTPBearer.__init__` | `(self, *, bearerFormat=None, scheme_name=None, description=None, auto_error=True)` — confirms the manual-bearer-token dependency pattern in §4 is a supported, documented FastAPI primitive, not a workaround | `fastapi` 0.162.0, installed package |
| `fastapi.HTTPException.__init__` | `(self, status_code: int, detail=None, headers=None)` | `fastapi` 0.162.0, installed package |
| `pydantic_settings.BaseSettings` | Importable from the separate `pydantic-settings` package (not `pydantic` core, as it was pre-v2) — confirms `app/core/config.py`'s intended base class exists where expected | `pydantic-settings` 2.16.2, installed package |
| `pydantic.field_validator` | `(field: str, /, *fields: str, mode='after', check_fields=None, ...) -> Callable` — v2 decorator API (not v1's `@validator`) | `pydantic` 2.14.2, installed package |
| `alembic.config.Config.__init__` | `(self, file_=None, toml_file=None, ini_section='alembic', ...)` | `alembic` 1.20.1, installed package |
| `httpx.AsyncClient.get` | `(self, url, *, params=None, headers=None, cookies=None, auth=..., follow_redirects=..., timeout=..., extensions=None) -> Response` — confirms the `ea-platform /auth/me` exchange-time call in §4 has the needed signature | `httpx` 0.28.1, installed package |
| `postgres:16-alpine` image | Pulls and runs correctly from this environment (network egress confirmed) | Docker Hub, pulled and run this session |
| `SCHEMA.sql` (all 27 tables, 12 enums, 1 trigger function, 2 triggers) | **Applies cleanly, zero errors**, against a live `postgres:16-alpine` 16.x instance via `psql -v ON_ERROR_STOP=1` | Executed this session against a throwaway container |
| `trg_audit_trail_no_update` / `trg_audit_trail_no_delete` | **Functionally verified**: inserted one `audit_trail` row, then confirmed both `UPDATE ... SET reason=...` and `DELETE FROM audit_trail` fail with `ERROR: audit_trail rows are immutable: <OP> is not permitted on id=...` — the exact mechanism `AC-13` depends on | Executed this session against a throwaway container |

**Version corrections made to `backend/pyproject.toml` as a direct result of this grounding pass** (all now reflect verified-installable reality, not recalled guesses):
- `fastapi`, `httpx`, `asyncpg`: changed from narrow `^0.x` ranges (which, per Poetry's caret semantics for 0.x packages, would have locked installs to a single stale minor version and rejected the actual current releases) to explicit `>=0.x,<1.0.0` ranges.
- `argon2-cffi`: `^23.1` → `^25.1` (major version had moved).
- `pytest`: `^8.3` → `^9.2` (major version had moved).
- `pytest-asyncio`: `^0.24` → `^1.4` (crossed 1.0 since originally written — **flagging for Phase 2/test-author**: the 1.x config API differs from 0.x's `asyncio_mode` pattern; confirm the correct 1.x setup when tests are authored, don't assume the 0.x pattern from memory).
- `ruff`: `^0.7` → `^0.17` (stale).
- `sqlalchemy`: added the `[asyncio]` extra (was missing entirely; see the `greenlet` finding above — this would have been a first-run `ImportError` in Phase 3 otherwise).

No `UNVERIFIED` tags remain unresolved from Phase 0 except `ASSUMPTION-1b` (JWT signing algorithm, `HS256` vs `RS256` — a design preference, not a groundable fact; `HS256` is fully supported by the verified `pyjwt` 2.15.1 either way) and `TODO-ENTITY-CANON` (§11), which is explicitly deferred per your instruction, not a grounding gap.

---
**Phase 1 (GROUND) complete.** `.claude/tests.lock` not yet created — that happens after Phase 2 (RED TESTS, delegated to `test-author`). Ready to proceed to Phase 2, or stop here if you want to review the grounding findings first.
