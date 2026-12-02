-- ESG Command Module — migration 0003: monthly data entry per ESG site
-- (plan Phase 3.3, "Monthly data entry").
--
-- The earlier indicator_values table is keyed to the old org_entities /
-- org_depots masters. Sites now live in esg_sites (linked to SiteOps), so the
-- monthly entry gets its own small table keyed to esg_sites. Indicator
-- definitions (the master) are reused as they are.
--
-- Workflow for now: draft -> submitted, and returned -> (edit) -> submitted to
-- fix a mistake. Review / approve come with Phase 4.

-- Which indicators are entered per site each month, and which once for the
-- company (e.g. board diversity). Site form shows applies_to = 'site'.
ALTER TABLE indicator_definitions
  ADD COLUMN applies_to text NOT NULL DEFAULT 'site'
  CHECK (applies_to IN ('site', 'company'));
ALTER TABLE indicator_definitions ADD COLUMN sort_order integer NOT NULL DEFAULT 0;

CREATE TABLE esg_site_monthly (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id           uuid NOT NULL REFERENCES esg_sites(id),
  period            char(7) NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])'),  -- char(7): YYYY-MM
  status            text NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'submitted', 'returned')),
  notes             text,
  return_reason     text,
  updated_by_ref    text NOT NULL,               -- who last saved (username)
  updated_by_name   text NOT NULL DEFAULT '',
  submitted_by_ref  text,
  submitted_by_name text,
  submitted_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, period),
  CHECK (status <> 'returned' OR coalesce(btrim(return_reason), '') <> '')
);
CREATE INDEX idx_esg_site_monthly_period ON esg_site_monthly (period);

CREATE TABLE esg_site_monthly_values (
  monthly_id    uuid NOT NULL REFERENCES esg_site_monthly(id) ON DELETE CASCADE,
  indicator_id  uuid NOT NULL REFERENCES indicator_definitions(id),
  actual        numeric(14,4),
  PRIMARY KEY (monthly_id, indicator_id)
);
CREATE INDEX idx_esg_site_monthly_values_indicator ON esg_site_monthly_values (indicator_id);

INSERT INTO access_permissions (key, description) VALUES
  ('data.enter',  'Enter and submit a site''s monthly data'),
  ('data.review', 'Return submitted monthly data for correction');

-- Phase 1: Admin has every permission.
INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, p.key FROM access_roles r CROSS JOIN access_permissions p
WHERE r.key = 'admin' AND p.key IN ('data.enter', 'data.review');
