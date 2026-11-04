-- ESG Command Module — Phase 1 schema
-- Conventions: see SPEC.md §6. snake_case, plural tables, uuid PKs, every FK indexed,
-- soft-delete (deleted_at) on evidentiary tables, active flag on lookup/master tables,
-- numeric(12,4) for anything that becomes a lender-facing figure, audit_trail immutable.
--
-- Identity (per SPEC.md §4/D9): ESG owns its own accounts (esg_users), NOT a view over
-- ea-platform. Every "who did this" FK points at esg_users(id), never a raw email string.

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_uuid()

-- ============================================================================
-- Fixed-vocabulary enums (business-logic-fixed; changing these is a code deploy)
-- ============================================================================
CREATE TYPE compliance_category   AS ENUM ('permit', 'site');
CREATE TYPE audit_kind            AS ENUM ('internal', 'external');
CREATE TYPE audit_status          AS ENUM ('planned', 'in_progress', 'closed');
CREATE TYPE finding_result        AS ENUM ('compliant', 'nc', 'observation');
CREATE TYPE finding_severity      AS ENUM ('major', 'minor');
CREATE TYPE esap_status           AS ENUM ('open', 'in_progress', 'closed');
CREATE TYPE esap_source_kind      AS ENUM ('assessment', 'internal_audit', 'external_audit', 'policy');
CREATE TYPE indicator_value_status AS ENUM ('draft', 'submitted', 'reviewed', 'approved', 'returned');
CREATE TYPE policy_version_status AS ENUM ('draft', 'submitted', 'approved', 'rejected');
CREATE TYPE vendor_doc_status     AS ENUM ('pending', 'submitted', 'verified', 'rejected');
CREATE TYPE action_status         AS ENUM ('open', 'in_progress', 'closed', 'overdue');
CREATE TYPE esg_role              AS ENUM (
  'esg_team', 'site_manager', 'project_manager', 'hse', 'hr',
  'operations', 'finance', 'legal', 'reviewer', 'approver', 'admin'
);

-- ============================================================================
-- Org — entities/depots (TODO-ENTITY-CANON: ESG_GROUP is the default-canonical
-- source for now; PROJECTS_MAPPING's Ulhasnagar/Nagpur are deliberately NOT
-- seeded here until that's confirmed — see SPEC.md §11)
-- ============================================================================
CREATE TABLE org_entities (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref  text NOT NULL UNIQUE,          -- e.g. "mbmt", "silvassa", "corp" — matches current code's string ids
  name         text NOT NULL,
  short_name   text NOT NULL,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE org_depots (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id    uuid NOT NULL REFERENCES org_entities(id),
  display_ref  text NOT NULL,                  -- e.g. "bhayandar", "kashimira"
  name         text NOT NULL,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity_id, display_ref)
);
CREATE INDEX idx_org_depots_entity_id ON org_depots (entity_id);

-- ============================================================================
-- Identity + RBAC — Layer 1. ESG-owned end to end (SPEC.md §4/D9).
-- ============================================================================
CREATE TABLE esg_users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username       text NOT NULL UNIQUE,          -- convention: Entra email local-part, e.g. "priya.nair"
  password_hash  text NOT NULL,                  -- argon2
  display_name   text NOT NULL,
  active         boolean NOT NULL DEFAULT true,  -- revoke = active=false, never DELETE
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_roles (
  user_id       uuid PRIMARY KEY REFERENCES esg_users(id),
  role          esg_role NOT NULL,
  entity_scope  uuid REFERENCES org_entities(id),   -- NULL = all entities
  granted_by_user_id uuid NOT NULL REFERENCES esg_users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_user_roles_entity_scope ON user_roles (entity_scope);
CREATE INDEX idx_user_roles_granted_by ON user_roles (granted_by_user_id);

-- ============================================================================
-- Compliance — permits & site register (D8-a, feeds NC register)
-- ============================================================================
CREATE TABLE compliance_types (                -- Masters-editable lookup, not an enum
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text NOT NULL UNIQUE,            -- "fire-noc", "cto", ... (matches TYPE_MASTER keys)
  label        text NOT NULL,
  category     compliance_category NOT NULL,
  lead_days    integer NOT NULL DEFAULT 60,
  owner_role   esg_role,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref        text UNIQUE,               -- legacy string id for UI continuity, e.g. "r-factory-bhy"
  type_id            uuid NOT NULL REFERENCES compliance_types(id),
  entity_id          uuid NOT NULL REFERENCES org_entities(id),
  depot_id           uuid REFERENCES org_depots(id),
  authority          text NOT NULL,
  ref_no             text NOT NULL,
  issue_date         date NOT NULL,
  expiry_date        date,                       -- NULL = perpetual (Certificate of Incorporation, MOA/AOA)
  owner_user_id      uuid NOT NULL REFERENCES esg_users(id),
  doc_name           text,
  doc_size           text,
  doc_uploaded_at    timestamptz,
  withheld_external  boolean NOT NULL DEFAULT false,
  remarks            text,
  renewal            text NOT NULL DEFAULT 'none' CHECK (renewal IN ('none', 'initiated')),
  deleted_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_compliance_records_type_id   ON compliance_records (type_id);
CREATE INDEX idx_compliance_records_entity_id ON compliance_records (entity_id);
CREATE INDEX idx_compliance_records_depot_id  ON compliance_records (depot_id);
CREATE INDEX idx_compliance_records_owner     ON compliance_records (owner_user_id);
CREATE INDEX idx_compliance_records_expiry
  ON compliance_records (expiry_date) WHERE deleted_at IS NULL;

CREATE TABLE compliance_auto_fields (           -- ComplianceRecord.autoFields[]
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id       uuid NOT NULL REFERENCES compliance_records(id) ON DELETE CASCADE,
  label           text NOT NULL,
  value           text NOT NULL,
  prov_source     text NOT NULL,
  prov_fetched_at timestamptz NOT NULL,
  prov_error      text
);
CREATE INDEX idx_compliance_auto_fields_record_id ON compliance_auto_fields (record_id);

-- ============================================================================
-- Audits & findings (D8-a, feeds NC register)
-- ============================================================================
CREATE TABLE audits (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref     text UNIQUE,
  kind            audit_kind NOT NULL,
  title           text NOT NULL,
  entity_id       uuid NOT NULL REFERENCES org_entities(id),
  depot_id        uuid REFERENCES org_depots(id),
  standard        text,
  auditor_name    text NOT NULL,
  auditor_org     text,                          -- external only
  scheduled_on    date NOT NULL,
  conducted_on    date,
  status          audit_status NOT NULL DEFAULT 'planned',
  record_id       uuid REFERENCES compliance_records(id),  -- certification this audit maintains (ISO etc.)
  report_doc_name text,
  report_doc_size text,
  deleted_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audits_entity_id ON audits (entity_id);
CREATE INDEX idx_audits_depot_id  ON audits (depot_id);
CREATE INDEX idx_audits_record_id ON audits (record_id);

CREATE TABLE audit_findings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_id    uuid NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  clause      text NOT NULL,
  area        text NOT NULL,
  result      finding_result NOT NULL,
  severity    finding_severity,
  remarks     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT remarks_required_when_nc CHECK (result <> 'nc' OR remarks IS NOT NULL)
);
CREATE INDEX idx_audit_findings_audit_id ON audit_findings (audit_id);
CREATE INDEX idx_audit_findings_nc ON audit_findings (result) WHERE result = 'nc';

CREATE TABLE esap_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind     esap_source_kind NOT NULL,
  source_id       uuid NOT NULL,                  -- polymorphic: audit_findings.id or a future assessments.id
  finding         text NOT NULL,
  action          text NOT NULL,
  owner_user_id   uuid NOT NULL REFERENCES esg_users(id),
  due_date        date NOT NULL,
  status          esap_status NOT NULL DEFAULT 'open',
  closed_on       date,
  nc_ref          text UNIQUE,                    -- "NC-2026-014" — UNIQUE so a race between two
                                                    -- concurrent count(*)+1 allocations fails loudly
                                                    -- (23505) instead of silently minting duplicates
  severity        text CHECK (severity IN ('major', 'minor', 'observation')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_esap_actions_owner    ON esap_actions (owner_user_id);
CREATE INDEX idx_esap_actions_due_date ON esap_actions (due_date);
CREATE INDEX idx_esap_actions_source   ON esap_actions (source_kind, source_id);

-- ============================================================================
-- Monitoring — periodic ambient readings (D8-a, feeds NC register)
-- ============================================================================
CREATE TABLE monitoring_params (                 -- Masters-editable lookup
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key        text NOT NULL UNIQUE,                -- "pm10", "pm25", "noise_day", ...
  label      text NOT NULL,
  unit       text NOT NULL,
  limit_value numeric(12,4),                      -- regulatory threshold, nullable = no limit tracked
  category   text NOT NULL CHECK (category IN ('air', 'water', 'noise', 'waste')),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE monitoring_readings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  param_id       uuid NOT NULL REFERENCES monitoring_params(id),
  entity_id      uuid NOT NULL REFERENCES org_entities(id),
  depot_id       uuid NOT NULL REFERENCES org_depots(id),
  period         char(7) NOT NULL,                 -- "YYYY-MM"
  value          numeric(12,4),
  entered_by_user_id uuid NOT NULL REFERENCES esg_users(id),
  source         text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'excel')),
  prov_source     text,
  prov_fetched_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (param_id, entity_id, depot_id, period)    -- upsert key — matches readingFor()/setReading()
);
CREATE INDEX idx_monitoring_readings_lookup
  ON monitoring_readings (entity_id, depot_id, period);
CREATE INDEX idx_monitoring_readings_entered_by ON monitoring_readings (entered_by_user_id);

-- ============================================================================
-- ESMS continuous capture — D7: separate from the gated workflow, no status field
-- (beyond the optional embedded corrective_action). Five tables, same access pattern.
-- ============================================================================
CREATE TABLE site_observations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref       text UNIQUE,
  entity_id         uuid NOT NULL REFERENCES org_entities(id),
  depot_id          uuid NOT NULL REFERENCES org_depots(id),
  monitoring_date   date NOT NULL,
  period            char(7) NOT NULL,
  monitor_user_id   uuid NOT NULL REFERENCES esg_users(id),
  monitoring_area   text NOT NULL,
  observation       text NOT NULL,
  compliance        text NOT NULL CHECK (compliance IN ('compliant','partially_compliant','non_compliant','not_applicable')),
  severity          text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  metadata_snapshot jsonb,
  -- embedded corrective action (1:1 — matches SiteObservation.correctiveAction? in esg-monitoring.ts)
  ca_description    text,
  ca_owner_user_id  uuid REFERENCES esg_users(id),
  ca_target_date    date,
  ca_status         action_status,
  ca_closure_date   date,
  ca_closure_remarks text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_site_observations_lookup ON site_observations (entity_id, depot_id, period);
CREATE INDEX idx_site_observations_monitor ON site_observations (monitor_user_id);
CREATE INDEX idx_site_observations_ca_owner ON site_observations (ca_owner_user_id);

CREATE TABLE site_observation_evidence (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  observation_id  uuid NOT NULL REFERENCES site_observations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  doc_type        text NOT NULL CHECK (doc_type IN ('photo','document','manifest','lab_report')),
  size            text,
  file_url        text,                            -- nullable; real storage is a later ticket
  uploaded_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_site_observation_evidence_observation_id ON site_observation_evidence (observation_id);

CREATE TABLE lab_tests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref        text UNIQUE,
  entity_id          uuid NOT NULL REFERENCES org_entities(id),
  depot_id           uuid NOT NULL REFERENCES org_depots(id),
  test_type          text NOT NULL,                -- "vehicle_data" | "dry_waste" | "wet_waste" | "hazardous_waste" | "drinking_water" | "waste_water"
  test_date          date NOT NULL,
  period             char(7) NOT NULL,
  monitor_name       text NOT NULL,
  results            jsonb NOT NULL,                -- heterogeneous per test_type, matches LabTestRecord.results
  overall_compliance text NOT NULL CHECK (overall_compliance IN ('within_limits','attention_required')),
  tested_count       integer NOT NULL DEFAULT 0,
  within_count       integer NOT NULL DEFAULT 0,
  exceed_count       integer NOT NULL DEFAULT 0,
  remarks            text,
  ca_description     text,
  ca_owner_user_id   uuid REFERENCES esg_users(id),
  ca_target_date     date,
  ca_status          action_status,
  ca_closure_date    date,
  ca_closure_remarks text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_lab_tests_lookup ON lab_tests (entity_id, depot_id, period);
CREATE INDEX idx_lab_tests_ca_owner ON lab_tests (ca_owner_user_id);

CREATE TABLE vehicle_data_records (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id   uuid NOT NULL REFERENCES org_entities(id),
  depot_id    uuid NOT NULL REFERENCES org_depots(id),
  period      char(7) NOT NULL,
  payload     jsonb NOT NULL,                       -- vehicle_count, run_km, energy_kwh, ...
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_vehicle_data_records_lookup ON vehicle_data_records (entity_id, depot_id, period);

CREATE TABLE drinking_water_records (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id   uuid NOT NULL REFERENCES org_entities(id),
  depot_id    uuid NOT NULL REFERENCES org_depots(id),
  period      char(7) NOT NULL,
  payload     jsonb NOT NULL,                       -- people_count, qty_litres, ...
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_drinking_water_records_lookup ON drinking_water_records (entity_id, depot_id, period);

CREATE TABLE waste_water_records (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id   uuid NOT NULL REFERENCES org_entities(id),
  depot_id    uuid NOT NULL REFERENCES org_depots(id),
  period      char(7) NOT NULL,
  payload     jsonb NOT NULL,                       -- qty_litres, sludge_qty, ...
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_waste_water_records_lookup ON waste_water_records (entity_id, depot_id, period);

-- ============================================================================
-- Masters — GHG emission factors (bug fix #1: this is the ONLY factor source).
-- Created BEFORE indicator_definitions so the latter's ghg_factor_key FK can
-- reference it directly — order matters in a straight-through DDL script.
-- ============================================================================
CREATE TABLE ghg_emission_factors (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key            text NOT NULL UNIQUE,              -- "grid", "diesel-dg", "commute", ...
  scope          smallint NOT NULL CHECK (scope IN (1,2,3)),
  label          text NOT NULL,
  unit           text NOT NULL,
  factor         numeric(12,6) NOT NULL,
  factor_source  text NOT NULL,                      -- "CEA Baseline v19", "DEFRA 2025", ...
  active         boolean NOT NULL DEFAULT true,
  note           text,                                -- required on every change, enforced app-layer (AC-11)
  updated_by_user_id uuid REFERENCES esg_users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ghg_emission_factor_history (         -- append-only audit of factor changes (not just note field)
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factor_id       uuid NOT NULL REFERENCES ghg_emission_factors(id),
  old_factor      numeric(12,6),
  new_factor      numeric(12,6) NOT NULL,
  note            text NOT NULL,
  changed_by_user_id uuid NOT NULL REFERENCES esg_users(id),
  changed_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_ghg_emission_factor_history_factor_id ON ghg_emission_factor_history (factor_id);

-- ============================================================================
-- AMR/GHG indicators — periodic, GATED (D8-b). Separate world from the five
-- continuous-capture tables above (D7).
-- ============================================================================
CREATE TABLE indicator_definitions (             -- the 6 INDICATORS rows
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,              -- "IND-2026-001"
  name           text NOT NULL,
  unit           text NOT NULL,
  scope          text,                              -- "Scope 1" | "Scope 2" | "Scope 3" | "N/A"
  maps_to        text[] NOT NULL DEFAULT '{}',       -- subset of {amr, ghg, brsr, carbon, impact}
  ghg_factor_key text REFERENCES ghg_emission_factors(key),  -- explicit join to the factor this
                                                      -- indicator's quantity is multiplied by in the
                                                      -- GHG calc (e.g. IND-2026-001 -> "grid"); NULL
                                                      -- for indicators with no GHG formula (scope='N/A').
                                                      -- Resolves the join ambiguity flagged in Phase 2/
                                                      -- GROUND — this is the ONLY indicator<->factor
                                                      -- link, never inferred by name/scope-matching.
  definition     text,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE indicator_values (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        uuid NOT NULL REFERENCES org_entities(id),   -- "project" maps to an org_entities row (TODO-ENTITY-CANON)
  site_id           uuid NOT NULL REFERENCES org_depots(id),
  period            char(7) NOT NULL,
  status            indicator_value_status NOT NULL DEFAULT 'draft',
  responsible_user_id uuid NOT NULL REFERENCES esg_users(id),
  reviewer_user_id  uuid REFERENCES esg_users(id),
  return_reason     text,                           -- required (app-layer) when status='returned'
  notes             text,
  deleted_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, site_id, period)
);
CREATE INDEX idx_indicator_values_status ON indicator_values (status);
CREATE INDEX idx_indicator_values_responsible ON indicator_values (responsible_user_id);
CREATE INDEX idx_indicator_values_reviewer ON indicator_values (reviewer_user_id);

CREATE TABLE indicator_value_entries (            -- one row per indicator per indicator_values record
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  indicator_value_id uuid NOT NULL REFERENCES indicator_values(id) ON DELETE CASCADE,
  indicator_id      uuid NOT NULL REFERENCES indicator_definitions(id),
  actual            numeric(14,4),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (indicator_value_id, indicator_id)
);
CREATE INDEX idx_indicator_value_entries_indicator_id ON indicator_value_entries (indicator_id);

-- ============================================================================
-- Policies / Training (D8-c)
-- ============================================================================
CREATE TABLE policies (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref     text UNIQUE,
  name            text NOT NULL,
  entity_id       uuid NOT NULL REFERENCES org_entities(id),
  current_version text NOT NULL,
  owner_user_id   uuid NOT NULL REFERENCES esg_users(id),
  review_due      date NOT NULL,
  deleted_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_policies_entity_id ON policies (entity_id);
CREATE INDEX idx_policies_owner ON policies (owner_user_id);
CREATE INDEX idx_policies_review_due ON policies (review_due) WHERE deleted_at IS NULL;

CREATE TABLE policy_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id       uuid NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  version         text NOT NULL,
  status          policy_version_status NOT NULL DEFAULT 'draft',
  uploaded_by_user_id uuid NOT NULL REFERENCES esg_users(id),
  uploaded_at     timestamptz NOT NULL DEFAULT now(),
  approved_by_user_id uuid REFERENCES esg_users(id),
  approved_on     timestamptz,
  doc_name        text,
  doc_size        text,
  file_url        text,                              -- nullable; real storage later ticket
  UNIQUE (policy_id, version)
);
CREATE INDEX idx_policy_versions_policy_id ON policy_versions (policy_id);
CREATE INDEX idx_policy_versions_uploaded_by ON policy_versions (uploaded_by_user_id);
CREATE INDEX idx_policy_versions_approved_by ON policy_versions (approved_by_user_id);

CREATE TABLE trainings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id   uuid NOT NULL REFERENCES org_entities(id),
  depot_id    uuid REFERENCES org_depots(id),
  subject     text NOT NULL,
  trainer     text NOT NULL,
  session_date date NOT NULL,
  hours       numeric(6,2) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_trainings_entity_id ON trainings (entity_id);
CREATE INDEX idx_trainings_depot_id ON trainings (depot_id);
CREATE INDEX idx_trainings_session_date ON trainings (session_date);

CREATE TABLE training_attendees (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  training_id uuid NOT NULL REFERENCES trainings(id) ON DELETE CASCADE,
  name        text NOT NULL,
  role        text,
  present     boolean NOT NULL DEFAULT true
);
CREATE INDEX idx_training_attendees_training_id ON training_attendees (training_id);

-- ============================================================================
-- Vendors (D8-c; document CUSTODY table shape only — upload mechanism later)
-- ============================================================================
CREATE TABLE vendors (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_ref    text UNIQUE,
  name           text NOT NULL,
  category       text NOT NULL CHECK (category IN ('battery-recycler','civil-contractor','o-and-m','scrap-dealer')),
  contract_end   date,
  deleted_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE vendor_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id   uuid NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  name        text NOT NULL,
  section     text NOT NULL,
  status      vendor_doc_status NOT NULL DEFAULT 'pending',
  note        text,
  file_url    text,                                  -- nullable; S3/presigned-URL ticket lands this
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_vendor_documents_vendor_id ON vendor_documents (vendor_id);
CREATE INDEX idx_vendor_documents_status ON vendor_documents (status);

-- ============================================================================
-- Audit trail — immutable (BRD §7.4). No deleted_at/updated_at; trigger blocks
-- UPDATE/DELETE outright, closing the "devtools can edit the trail" gap.
-- Carries both the FK (actor_user_id) and a point-in-time snapshot (actor_username,
-- actor_role) so the log stays meaningful even if the account is later renamed,
-- re-roled, or deactivated — the log must never change retroactively just because
-- the live esg_users/user_roles rows did.
-- ============================================================================
CREATE TABLE audit_trail (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id     uuid NOT NULL REFERENCES esg_users(id),
  actor_username    text NOT NULL,                   -- snapshot at time of action
  actor_role        esg_role NOT NULL,                -- snapshot at time of action
  entity_id         uuid REFERENCES org_entities(id),
  depot_id          uuid REFERENCES org_depots(id),
  record_type       text NOT NULL,                    -- "indicator_values" | "compliance_records" | ...
  record_id         uuid NOT NULL,
  action            text NOT NULL,                     -- "submit" | "review" | "approve" | "return" | ...
  previous_status   text,
  new_status        text,
  reason            text,
  occurred_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_trail_record ON audit_trail (record_type, record_id);
CREATE INDEX idx_audit_trail_actor ON audit_trail (actor_user_id);
CREATE INDEX idx_audit_trail_occurred_at ON audit_trail (occurred_at DESC);

CREATE OR REPLACE FUNCTION audit_trail_is_immutable() RETURNS trigger AS $$
BEGIN
  -- TRUNCATE requires a FOR EACH STATEMENT trigger, which has no OLD/NEW row
  -- to reference — branch before touching OLD so the same function serves
  -- both the row-level (UPDATE/DELETE) and statement-level (TRUNCATE) cases.
  -- Phase 4 adversarial review finding: the row-level triggers alone left
  -- TRUNCATE as an unblocked way to erase the entire trail with no error —
  -- exactly the "devtools can edit the trail" gap this table exists to close.
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'audit_trail rows are immutable: TRUNCATE is not permitted';
  END IF;
  RAISE EXCEPTION 'audit_trail rows are immutable: % is not permitted on id=%', TG_OP, OLD.id;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_trail_no_update
  BEFORE UPDATE ON audit_trail
  FOR EACH ROW EXECUTE FUNCTION audit_trail_is_immutable();

CREATE TRIGGER trg_audit_trail_no_delete
  BEFORE DELETE ON audit_trail
  FOR EACH ROW EXECUTE FUNCTION audit_trail_is_immutable();

CREATE TRIGGER trg_audit_trail_no_truncate
  BEFORE TRUNCATE ON audit_trail
  FOR EACH STATEMENT EXECUTE FUNCTION audit_trail_is_immutable();

-- ============================================================================
-- Escalations — materialized by a daily job re-running the L0-L4 date-diff
-- logic server-side (esg-escalations.ts ported). Upserted, not append-only.
-- ============================================================================
CREATE TABLE escalations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type     text NOT NULL,                      -- "compliance_records" | "indicator_values" | "policies"
  source_id       uuid NOT NULL,
  level           smallint NOT NULL CHECK (level BETWEEN 0 AND 4),
  severity        text NOT NULL CHECK (severity IN ('normal','reminder','overdue','escalated','critical')),
  owner_user_id   uuid NOT NULL REFERENCES esg_users(id),
  escalated_to_role esg_role NOT NULL,
  days_overdue    integer NOT NULL,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id)
);
CREATE INDEX idx_escalations_level_computed ON escalations (level, computed_at DESC);
CREATE INDEX idx_escalations_owner ON escalations (owner_user_id);
