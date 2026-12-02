-- ESG Command Module — migration 0002: permission-based access, ESG masters
-- (site types + compliance library), and site onboarding.
-- Plan: "ESG Module — Masters, Onboarding & User Flow Plan" (2026-11-18),
-- Phase 1 (Setup) + Phase 2 (Site onboarding).
--
-- Applied AFTER SCHEMA.sql, by alembic 0002_sites and by tests/conftest.py.
-- Conventions follow SCHEMA.sql: snake_case, uuid PKs, every FK indexed,
-- `active` flags on masters (deactivate, never delete).
--
-- Identity note: users, projects and sites are owned by SiteOps. ESG stores a
-- SiteOps id plus a display snapshot (name/code) and never edits SiteOps data.
-- Owners on checklist rows are SiteOps users (id + name snapshot), so a site
-- manager does NOT need an ESG login just to be named an owner.

-- ============================================================================
-- Access — roles are named sets of permission keys, stored as data.
-- Code checks permission keys, never role names, so new roles are config.
-- Runs alongside the legacy user_roles.role enum (SCHEMA.sql) during the move.
-- ============================================================================
CREATE TABLE access_permissions (
  key          text PRIMARY KEY,                -- e.g. "site.add", "master.compliance.edit"
  description  text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE access_roles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text NOT NULL UNIQUE,             -- e.g. "admin", later "site_manager"
  name         text NOT NULL,
  description  text,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE access_role_permissions (
  role_id         uuid NOT NULL REFERENCES access_roles(id),
  permission_key  text NOT NULL REFERENCES access_permissions(key),
  PRIMARY KEY (role_id, permission_key)
);
CREATE INDEX idx_access_role_permissions_key ON access_role_permissions (permission_key);

-- A user's ESG role(s). project/site scope columns exist from day one so
-- "a site manager sees only their sites" is configuration later; NULL = all.
CREATE TABLE user_access_roles (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES esg_users(id),
  role_id            uuid NOT NULL REFERENCES access_roles(id),
  scope_project_ref  text,                       -- SiteOps project id, NULL = all
  scope_site_ref     text,                       -- SiteOps site id, NULL = all
  granted_by_user_id uuid REFERENCES esg_users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (user_id, role_id, scope_project_ref, scope_site_ref)
);
CREATE INDEX idx_user_access_roles_user ON user_access_roles (user_id);
CREATE INDEX idx_user_access_roles_role ON user_access_roles (role_id);
CREATE INDEX idx_user_access_roles_granted_by ON user_access_roles (granted_by_user_id);

-- SiteOps link for accounts that sign in through SiteOps.
ALTER TABLE esg_users ADD COLUMN siteops_user_id text UNIQUE;
ALTER TABLE esg_users ADD COLUMN email text;

INSERT INTO access_permissions (key, description) VALUES
  ('master.view',            'View ESG setup / masters'),
  ('master.sitetype.edit',   'Add or edit site types'),
  ('master.compliance.edit', 'Add or edit compliance categories, sub-categories and items, and their site-type mapping'),
  ('site.view',              'View sites added to ESG and their checklists'),
  ('site.add',               'Add a SiteOps site to ESG'),
  ('site.edit',              'Change a site''s stage, owners and checklist (N/A, extra items)'),
  ('document.upload',        'Upload a compliance document'),
  ('document.review',        'Verify or reject an uploaded document'),
  ('document.withdraw',      'Withdraw or delete an uploaded document'),
  ('access.manage',          'Manage ESG roles and who has them');

INSERT INTO access_roles (key, name, description)
VALUES ('admin', 'Admin', 'Every operation. Phase 1 default for anyone with ESG access in SiteOps.');

INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, p.key FROM access_roles r CROSS JOIN access_permissions p WHERE r.key = 'admin';

-- ============================================================================
-- Masters — site types and the compliance library
-- ============================================================================
CREATE TABLE site_types (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key              text NOT NULL UNIQUE,         -- "greenfield", "brownfield"
  label            text NOT NULL,
  description      text NOT NULL DEFAULT '',
  assessment_path  text NOT NULL DEFAULT '',     -- "ESIA → ESMP", "ESDD → ESAP"
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_categories (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL UNIQUE,
  sort_order   integer NOT NULL DEFAULT 0,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_subcategories (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id  uuid NOT NULL REFERENCES compliance_categories(id),
  name         text NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, name)
);
CREATE INDEX idx_compliance_subcategories_category ON compliance_subcategories (category_id);

-- owner_role is a site TEAM role ("site_manager", "hse", "esg", ...), i.e. who on
-- the site's team owns the row by default — not an ESG access role.
CREATE TABLE compliance_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subcategory_id   uuid NOT NULL REFERENCES compliance_subcategories(id),
  name             text NOT NULL,
  authority        text NOT NULL DEFAULT '',
  scope            text NOT NULL DEFAULT 'site'        CHECK (scope IN ('site', 'company')),
  required_from    text NOT NULL DEFAULT 'onboarding'  CHECK (required_from IN ('onboarding', 'cod')),
  has_expiry       boolean NOT NULL DEFAULT true,
  validity_months  integer CHECK (validity_months IS NULL OR validity_months > 0),
  lead_days        integer NOT NULL DEFAULT 90 CHECK (lead_days >= 0),
  owner_role       text NOT NULL DEFAULT 'site_manager'
                   CHECK (owner_role IN ('site_manager', 'project_manager', 'hse', 'esg', 'legal')),
  doc_required     boolean NOT NULL DEFAULT true,
  mandatory        boolean NOT NULL DEFAULT true,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subcategory_id, name)
);
CREATE INDEX idx_compliance_items_subcategory ON compliance_items (subcategory_id);

-- The mapping rule ("this item applies to Greenfield"), not a copy per site.
CREATE TABLE compliance_item_site_types (
  item_id       uuid NOT NULL REFERENCES compliance_items(id),
  site_type_id  uuid NOT NULL REFERENCES site_types(id),
  PRIMARY KEY (item_id, site_type_id)
);
CREATE INDEX idx_compliance_item_site_types_type ON compliance_item_site_types (site_type_id);

-- The two site types are decided in the plan; the compliance library itself is
-- NOT seeded here (it is still a draft — see `python -m app.seed_library`).
INSERT INTO site_types (key, label, description, assessment_path) VALUES
  ('brownfield', 'Brownfield', 'Existing site taken over or converted.', 'ESDD → ESAP'),
  ('greenfield', 'Greenfield', 'New site built from scratch.',           'ESIA → ESMP');

-- ============================================================================
-- Sites — a SiteOps site added to ESG, and its checklist
-- ============================================================================
CREATE TABLE esg_sites (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  siteops_site_id    text NOT NULL UNIQUE,         -- the link; a SiteOps site joins ESG once
  siteops_code       text NOT NULL DEFAULT '',     -- display snapshot from SiteOps
  name               text NOT NULL,                -- display snapshot from SiteOps
  location           text,
  project_ref        text,                         -- SiteOps project id
  project_name       text,
  entity_ref         text NOT NULL,                -- SiteOps company id (legal entity)
  company_name       text,                         -- display snapshot from the SiteOps tree
  organisation_ref   text,                         -- SiteOps organisation id, prefixed "org:" (the parent
                                                   -- company, e.g. Transvolt Mobility) — also holds a
                                                   -- company-level checklist ("Group")
  organisation_name  text,                         -- display snapshot from the SiteOps tree
  site_type_id       uuid NOT NULL REFERENCES site_types(id),
  stage              text NOT NULL CHECK (stage IN ('construction', 'operational')),
  cod_date           date,
  active             boolean NOT NULL DEFAULT true,
  added_by_user_id   uuid NOT NULL REFERENCES esg_users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (stage = 'operational' OR cod_date IS NOT NULL)
);
CREATE INDEX idx_esg_sites_site_type ON esg_sites (site_type_id);
CREATE INDEX idx_esg_sites_added_by ON esg_sites (added_by_user_id);
CREATE INDEX idx_esg_sites_entity ON esg_sites (entity_ref);

-- Who fills each team role on a site. Members are SiteOps users.
CREATE TABLE esg_site_team (
  site_id          uuid NOT NULL REFERENCES esg_sites(id),
  team_role        text NOT NULL CHECK (team_role IN ('site_manager', 'project_manager', 'hse', 'esg', 'legal')),
  person_ref       text NOT NULL,                -- SiteOps user id
  person_name      text NOT NULL DEFAULT '',     -- display snapshot
  PRIMARY KEY (site_id, team_role)
);

-- One checklist row. Holder is a site (site_id set) or a company (site_id NULL,
-- entity_ref set) for company-scope items like ROC filings.
CREATE TABLE site_compliances (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         uuid NOT NULL REFERENCES compliance_items(id),
  site_id         uuid REFERENCES esg_sites(id),
  entity_ref      text NOT NULL,
  applicability   text NOT NULL DEFAULT 'applicable'
                  CHECK (applicability IN ('applicable', 'not_applicable', 'added_manually')),
  na_reason       text,
  owner_ref       text NOT NULL,                 -- SiteOps user id
  owner_name      text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (applicability <> 'not_applicable' OR coalesce(btrim(na_reason), '') <> '')
);
CREATE UNIQUE INDEX uq_site_compliances_site_item
  ON site_compliances (site_id, item_id) WHERE site_id IS NOT NULL;
CREATE UNIQUE INDEX uq_site_compliances_company_item
  ON site_compliances (entity_ref, item_id) WHERE site_id IS NULL;
CREATE INDEX idx_site_compliances_item ON site_compliances (item_id);
CREATE INDEX idx_site_compliances_site ON site_compliances (site_id);

-- Versioned proof on a checklist row. Status is derived from these rows,
-- never stored on the checklist row itself.
CREATE TABLE compliance_documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_compliance_id  uuid NOT NULL REFERENCES site_compliances(id),
  version             integer NOT NULL CHECK (version > 0),
  doc_type            text NOT NULL CHECK (doc_type IN
                        ('certificate', 'application', 'acknowledgement', 'fee_receipt', 'inspection_report', 'other')),
  file_name           text NOT NULL,
  file_size           text NOT NULL DEFAULT '',
  storage_key         text,                      -- S3 key once uploads are wired; NULL = metadata only
  ref_no              text NOT NULL DEFAULT '',
  issue_date          date NOT NULL,
  expiry_date         date,
  uploaded_by_ref     text NOT NULL,
  uploaded_by_name    text NOT NULL DEFAULT '',
  uploaded_at         timestamptz NOT NULL DEFAULT now(),
  review_status       text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'verified', 'rejected')),
  review_note         text,
  reviewed_by_ref     text,
  reviewed_by_name    text,
  reviewed_at         timestamptz,
  withdrawn_reason    text,
  withdrawn_by_ref    text,
  withdrawn_at        timestamptz,
  UNIQUE (site_compliance_id, version),
  CHECK (expiry_date IS NULL OR expiry_date >= issue_date),
  CHECK (review_status <> 'rejected' OR coalesce(btrim(review_note), '') <> '')
);
CREATE INDEX idx_compliance_documents_sc ON compliance_documents (site_compliance_id);
