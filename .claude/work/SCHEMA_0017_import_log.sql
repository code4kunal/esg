-- ESG Command Module — migration 0017: import log for the site meta data
-- (2026-11-30).
--
-- Monitoring → Import reads the site Excel templates (META DATA Environment,
-- META DATA Social, and the TMPL-ESG data book) into the data book, the site
-- registers, the OH&S inspection and the annual SE tracker. Every import is one
-- row here, recording who imported which file, when, for which site, and what
-- was added. An import can be undone: rows it created carry its id, and the
-- months / SE tracker rows it replaced are kept in "previous" so they can be
-- put back.

CREATE TABLE esg_monitoring_imports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id          uuid NOT NULL REFERENCES esg_sites(id),
  kind             text NOT NULL CHECK (kind IN ('environment', 'social', 'databook')),
  file_name        text NOT NULL CHECK (btrim(file_name) <> ''),
  file_key         text,
  counts           jsonb NOT NULL DEFAULT '{}'::jsonb,
  previous         jsonb NOT NULL DEFAULT '{}'::jsonb,
  finding_ids      uuid[] NOT NULL DEFAULT '{}',
  imported_by_ref  text NOT NULL,
  imported_by_name text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  undone_at        timestamptz,
  undone_by_name   text,
  undo_note        text
);
CREATE INDEX ix_esg_monitoring_imports_site ON esg_monitoring_imports (site_id, created_at DESC);

ALTER TABLE esg_site_monitoring
  ADD COLUMN import_id uuid REFERENCES esg_monitoring_imports(id);
ALTER TABLE esg_site_events
  ADD COLUMN import_id uuid REFERENCES esg_monitoring_imports(id);
ALTER TABLE esg_site_inspections
  ADD COLUMN import_id uuid REFERENCES esg_monitoring_imports(id);
ALTER TABLE esg_se_plan
  ADD COLUMN import_id uuid REFERENCES esg_monitoring_imports(id);
