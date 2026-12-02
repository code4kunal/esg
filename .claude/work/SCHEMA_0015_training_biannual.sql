-- ESG Command Module — migration 0015: Training and Biannual monitoring per
-- branch (2026-11-30). The last two boxes of each branch (Environment, Labour,
-- OH&S) in the earlier ESMS per-project lifecycle (LifecyclePanel).
--
-- esg_trainings           one session: branch, topic, date, trainer, mode,
--                         duration × participants = person-hours, women,
--                         attendees, evidence (attendance sheet / photos).
--                         Person-hours feed the Data portal (source 'training').
-- esg_biannual_reviews    the six-monthly E&S review of one branch at a site
--                         (H1 Apr–Sep, H2 Oct–Mar of a financial year):
--                         checklist (yes / no / n.a. + remark + risk), overall
--                         rating, summary, next due, report file. A failed
--                         check becomes a monitoring finding in the risk
--                         register (like the monthly 6A inspection).

CREATE TABLE esg_trainings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         uuid NOT NULL REFERENCES esg_sites(id),
  branch          text NOT NULL CHECK (branch IN ('environment', 'labour', 'ohs')),
  topic           text NOT NULL CHECK (btrim(topic) <> ''),
  training_date   date NOT NULL,
  trainer         text,
  mode            text NOT NULL DEFAULT 'classroom'
                  CHECK (mode IN ('classroom', 'toolbox', 'on_the_job', 'online', 'drill')),
  duration_hours  numeric NOT NULL CHECK (duration_hours > 0),
  participants    integer NOT NULL CHECK (participants > 0),
  women           integer CHECK (women >= 0),
  attendees       text,
  evidence_name   text,
  evidence_key    text,
  notes           text,
  created_by_ref  text NOT NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (women IS NULL OR women <= participants)
);
CREATE INDEX idx_esg_trainings_site ON esg_trainings (site_id, training_date);

CREATE TABLE esg_biannual_reviews (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         uuid NOT NULL REFERENCES esg_sites(id),
  branch          text NOT NULL CHECK (branch IN ('environment', 'labour', 'ohs')),
  fy              smallint NOT NULL CHECK (fy BETWEEN 2000 AND 2100),
  half            smallint NOT NULL CHECK (half IN (1, 2)),
  review_date     date NOT NULL,
  reviewer        text NOT NULL CHECK (btrim(reviewer) <> ''),
  review_type     text NOT NULL DEFAULT 'internal'
                  CHECK (review_type IN ('internal', 'external', 'lender')),
  checklist       jsonb NOT NULL DEFAULT '[]'::jsonb,
  rating          text NOT NULL CHECK (rating IN ('satisfactory', 'needs_improvement', 'unsatisfactory')),
  summary         text,
  next_due        date,
  report_name     text,
  report_key      text,
  created_by_ref  text NOT NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, branch, fy, half)
);

-- Data portal: training indicators are counted from the sessions.
ALTER TABLE indicator_definitions DROP CONSTRAINT indicator_definitions_source_check;
ALTER TABLE indicator_definitions ADD CONSTRAINT indicator_definitions_source_check
  CHECK (source IN ('manual', 'data_book', 'register', 'inspection', 'training'));

UPDATE indicator_definitions
   SET source = 'training', source_key = 'ohs', required = false,
       definition = 'Person-hours of OH&S training in the month (sessions × participants), from Training.'
 WHERE code = 'IND-2026-005';

INSERT INTO indicator_definitions
  (code, name, unit, scope, maps_to, definition, applies_to, sort_order,
   branch, owner_role, department, source, source_key, required, vehicle_types) VALUES
  ('IND-2026-036', 'E&S training person-hours (all branches)', 'hours', 'N/A', '{amr,brsr,impact}', 'Person-hours of Environment, Labour and OH&S training in the month, from Training.', 'site', 39, 'labour', 'hr', 'HR & People', 'training', 'all', false, NULL),
  ('IND-2026-037', 'Employees trained', 'nos', 'N/A', '{brsr}', 'Participants across all training sessions in the month.', 'site', 39, 'labour', 'hr', 'HR & People', 'training', 'participants', false, NULL)
ON CONFLICT (code) DO NOTHING;
