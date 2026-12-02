-- ESG Command Module — migration 0007: ESAP / ESMP action items per site
-- (lifecycle steps "action plan" and "implement", built 2026-11-26).
--
-- The action plan (Brownfield ESAP · Greenfield ESMP) is a list of actions,
-- each with an owner, a due date and evidence of closure:
--   open --close(evidence)--> done      open --drop(reason)--> dropped
--   done / dropped --reopen--> open
-- Rules (enforced in app/routers/site_actions.py and site_lifecycle.py):
--   * actions can be added once the risk category is set;
--   * the action-plan step needs at least one action to be done;
--   * the implement step needs every action done or dropped.
-- "Overdue" is derived (due_date < today and still open), never stored.
-- plan_revision records which plan revision added the action (rev 2+ after a
-- "risk not reduced" review).

CREATE TABLE esg_site_actions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id           uuid NOT NULL REFERENCES esg_sites(id),
  plan_revision     integer NOT NULL DEFAULT 1 CHECK (plan_revision > 0),
  title             text NOT NULL CHECK (btrim(title) <> ''),
  description       text,
  category          text NOT NULL DEFAULT 'environment'
                    CHECK (category IN ('environment', 'social', 'health_safety', 'governance')),
  owner_ref         text NOT NULL,                 -- SiteOps user id
  owner_name        text NOT NULL DEFAULT '',      -- display snapshot
  due_date          date NOT NULL,
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dropped')),
  evidence_name     text,                          -- file name; S3 upload comes later
  closure_note      text,                          -- what was done / why dropped
  closed_at         timestamptz,
  closed_by_ref     text,
  closed_by_name    text,
  created_by_ref    text NOT NULL,
  created_by_name   text NOT NULL DEFAULT '',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'open' OR closed_at IS NOT NULL),
  CHECK (status <> 'dropped' OR coalesce(btrim(closure_note), '') <> ''),
  CHECK (status <> 'done' OR coalesce(btrim(evidence_name), '') <> ''
                          OR coalesce(btrim(closure_note), '') <> '')
);
CREATE INDEX idx_esg_site_actions_site ON esg_site_actions (site_id);
CREATE INDEX idx_esg_site_actions_open_due ON esg_site_actions (due_date) WHERE status = 'open';
