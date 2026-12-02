-- ESG Command Module — migration 0018: AMR and BRSR reports (2026-12-01).
--
-- Reports fill the highlighted cells of the user's AMR (IFC, Section 3 PS3)
-- and BRSR (Principle 6) templates from the data book and the waste registers.
-- Three figures those templates ask for were not captured yet, so the data
-- book gets them: diesel used (Scope 1, AMR diesel tons), groundwater drawn
-- (water withdrawal by source) and electricity from renewable sources.
-- Every report download is logged with who made it, for which FY and sites,
-- the figures written and any figure a person changed (with the reason).

ALTER TABLE esg_site_monitoring
  ADD COLUMN diesel_litres numeric CHECK (diesel_litres >= 0),
  ADD COLUMN groundwater_litres numeric CHECK (groundwater_litres >= 0),
  ADD COLUMN renewable_kwh numeric CHECK (renewable_kwh >= 0);

INSERT INTO indicator_definitions
  (code, name, unit, scope, maps_to, definition, applies_to, sort_order,
   branch, owner_role, department, source, source_key, required, vehicle_types) VALUES
  ('IND-2026-036', 'Diesel consumed', 'L', 'Scope 1', '{amr,brsr,ghg}', 'Diesel used at the site in the month (DG set, support vehicles). Feeds Scope 1 and the AMR diesel tons.', 'site', 20, 'environment', 'site_manager', 'Depot Operations', 'data_book', 'diesel_litres', false, NULL),
  ('IND-2026-037', 'Groundwater drawn', 'L', 'N/A', '{amr,brsr}', 'Water drawn from borewell / groundwater in the month.', 'site', 20, 'environment', 'site_manager', 'Depot Operations', 'data_book', 'groundwater_litres', false, NULL),
  ('IND-2026-038', 'Electricity from renewable sources', 'kWh', 'N/A', '{brsr,ghg}', 'Part of the electricity consumed that came from solar / green power.', 'site', 20, 'environment', 'site_manager', 'Energy Operations', 'data_book', 'renewable_kwh', false, NULL)
ON CONFLICT (code) DO NOTHING;

-- Conversions the reports use, editable in Setup like the other factors.
INSERT INTO esg_monitoring_factors (key, label, unit, value, note, sort_order) VALUES
  ('diesel_density',       'Diesel density',                    'kg / litre',  0.84, 'AMR diesel tons = litres x this / 1000', 11),
  ('diesel_kwh_per_litre', 'Diesel energy content',             'kWh / litre', 10.7, 'BRSR fuel consumption in kWh (38.6 MJ per litre)', 12),
  ('waste_kg_per_litre',   'Liquid waste weight (used oil etc)', 'kg / litre',  0.9,  'Waste logged in litres is turned into tonnes with this', 13)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE esg_report_runs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind               text NOT NULL CHECK (kind IN ('amr', 'brsr')),
  fy                 integer NOT NULL CHECK (fy BETWEEN 2000 AND 2100),
  site_ids           uuid[] NOT NULL DEFAULT '{}',
  figures            jsonb NOT NULL DEFAULT '{}'::jsonb,
  overrides          jsonb NOT NULL DEFAULT '{}'::jsonb,
  file_name          text NOT NULL,
  generated_by_ref   text NOT NULL,
  generated_by_name  text NOT NULL DEFAULT '',
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_esg_report_runs_kind ON esg_report_runs (kind, created_at DESC);
