-- ESG Command Module — migration 0006: the E&S lifecycle per ESG site
-- (the flow after onboarding & compliance, agreed with the user 2026-11-26):
--
--   E&S screening → assessment (Brownfield: ESDD · Greenfield: ESIA)
--   → risk category A–D → action plan (Brownfield: ESAP · Greenfield: ESMP)
--   → implement → monitor & collect data → "risk category reduced?"
--        NO  → update the action plan and implement again
--        YES → reporting
--
-- Steps are fixed in code (app/routers/site_lifecycle.py) and labelled per
-- site type. One row per site and step, created when a step is first touched;
-- a step with no row is "not started". The current step is derived on read.
-- Risk reviews are the "risk reduced?" loop, kept as a history.

ALTER TABLE esg_sites ADD COLUMN risk_category char(1)
  CHECK (risk_category IS NULL OR risk_category IN ('A', 'B', 'C', 'D'));

CREATE TABLE esg_site_lifecycle_steps (
  site_id            uuid NOT NULL REFERENCES esg_sites(id),
  step_key           text NOT NULL CHECK (step_key IN
                       ('screening', 'assessment', 'risk_category', 'action_plan', 'implementation')),
  status             text NOT NULL CHECK (status IN ('in_progress', 'done')),
  notes              text,
  document_name      text,                 -- report file name; S3 upload comes later
  started_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  completed_by_ref   text,
  completed_by_name  text,
  revision           integer NOT NULL DEFAULT 1 CHECK (revision > 0),  -- +1 each time the plan is reopened
  updated_by_ref     text NOT NULL,
  updated_by_name    text NOT NULL DEFAULT '',
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, step_key),
  CHECK (status <> 'done' OR completed_at IS NOT NULL)
);

-- "Risk category reduced?" — each periodic review of a monitored site.
CREATE TABLE esg_site_risk_reviews (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id            uuid NOT NULL REFERENCES esg_sites(id),
  previous_category  char(1) NOT NULL CHECK (previous_category IN ('A', 'B', 'C', 'D')),
  new_category       char(1) NOT NULL CHECK (new_category IN ('A', 'B', 'C', 'D')),
  reduced            boolean NOT NULL,
  notes              text NOT NULL CHECK (btrim(notes) <> ''),
  reviewed_by_ref    text NOT NULL,
  reviewed_by_name   text NOT NULL DEFAULT '',
  reviewed_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_esg_site_risk_reviews_site ON esg_site_risk_reviews (site_id, reviewed_at);

INSERT INTO access_permissions (key, description) VALUES
  ('lifecycle.edit', 'Move a site through the E&S lifecycle and record risk reviews');

-- Phase 1: Admin has every permission.
INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, 'lifecycle.edit' FROM access_roles r WHERE r.key = 'admin';
