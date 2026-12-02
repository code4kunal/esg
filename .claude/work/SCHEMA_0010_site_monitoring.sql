-- ESG Command Module — migration 0010: monitoring per site / depot
-- (2026-11-26). Closes the gap in the flow between implementation and the
-- "risk category reduced?" gate:
--   6A  monitor & review implementation → esg_site_inspections (monthly EHS
--       inspection: checklist + observations; a failed item can raise a
--       monitoring finding in the risk register)
--   6B  E&S monitoring framework (the user's META DATA Environment / Social
--       Excel files and the TMPL-ESG data book) →
--       esg_site_monitoring  one row per site per month (vehicles, km, kWh,
--                            passengers, water) — diesel saved, CO2 avoided,
--                            NOx/SO2/PM, trees and Scope-2 CO2 are DERIVED on
--                            read from esg_monitoring_factors (never stored)
--       esg_site_events      the registers (hazardous / solid waste, hazardous
--                            material, grievance, accident & incident, PPE,
--                            first aid, fire extinguisher, stakeholder
--                            engagement)
-- Project totals are rolled up from sites on read.

CREATE TABLE esg_monitoring_factors (
  key         text PRIMARY KEY,
  label       text NOT NULL,
  unit        text NOT NULL,
  value       numeric NOT NULL CHECK (value > 0),
  note        text NOT NULL DEFAULT '',
  sort_order  smallint NOT NULL DEFAULT 0,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Values from the TMPL-ESG data book formulas (sheet TMBPL row 6) and its
-- "Emission Factors" sheet (CEA All-India grid EF FY2024-25).
INSERT INTO esg_monitoring_factors (key, label, unit, value, note, sort_order) VALUES
  ('km_per_litre',   'Diesel bus mileage replaced',      'km / litre',        3,        'Diesel saved = km ÷ this', 1),
  ('co2_per_litre',  'CO2 per litre of diesel',          'kg CO2 / litre',    2.64,     't CO2 avoided = litres × this ÷ 1000', 2),
  ('nox_per_litre',  'NOx per litre of diesel',          'kg / litre',        0.0048,   '', 3),
  ('so2_per_litre',  'SO2 per litre of diesel',          'kg / litre',        0.04,     '', 4),
  ('pm25_per_km',    'PM2.5 per km',                     'kg / km',           0.000004, '', 5),
  ('pm25_share',     'PM2.5 share of PM10',              'ratio',             0.15,     'PM10 = PM2.5 ÷ this', 6),
  ('trees_per_tco2', 'Trees equivalent per t CO2',       'trees / t CO2',     42,       '', 7),
  ('grid_ef',        'Grid emission factor (Scope 2)',   't CO2 / MWh',       0.71,     'CEA All-India weighted average FY2024-25', 8);

CREATE TABLE esg_site_monitoring (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id            uuid NOT NULL REFERENCES esg_sites(id),
  period             date NOT NULL CHECK (extract(day FROM period) = 1),
  vehicle_count      integer CHECK (vehicle_count >= 0),
  run_km             numeric CHECK (run_km >= 0),
  energy_kwh         numeric CHECK (energy_kwh >= 0),
  passenger_count    integer CHECK (passenger_count >= 0),
  water_litres       numeric CHECK (water_litres >= 0),
  drinking_water_litres numeric CHECK (drinking_water_litres >= 0),
  wash_water_litres  numeric CHECK (wash_water_litres >= 0),
  recycled_water_litres numeric CHECK (recycled_water_litres >= 0),
  notes              text,
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  submitted_by_name  text,
  submitted_at       timestamptz,
  created_by_ref     text NOT NULL,
  created_by_name    text NOT NULL DEFAULT '',
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_by_name    text NOT NULL DEFAULT '',
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, period),
  CHECK (status = 'draft' OR submitted_at IS NOT NULL)
);

CREATE TABLE esg_site_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         uuid NOT NULL REFERENCES esg_sites(id),
  register        text NOT NULL CHECK (register IN (
                    'hazardous_waste', 'solid_waste', 'hazardous_material',
                    'grievance', 'incident', 'ppe', 'first_aid',
                    'fire_extinguisher', 'stakeholder')),
  event_date      date NOT NULL,
  category        text NOT NULL CHECK (btrim(category) <> ''),
  description     text,
  quantity        numeric CHECK (quantity >= 0),
  unit            text,
  person          text,
  action_taken    text,
  -- grievances and incidents are tracked to closure; other registers are logs
  status          text NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'open', 'closed')),
  closed_on       date,
  finding_id      uuid REFERENCES esg_site_findings(id),
  created_by_ref  text NOT NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'closed' OR closed_on IS NOT NULL)
);
CREATE INDEX idx_esg_site_events_site ON esg_site_events (site_id, register, event_date);

CREATE TABLE esg_site_inspections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         uuid NOT NULL REFERENCES esg_sites(id),
  inspected_on    date NOT NULL,
  inspector_name  text NOT NULL CHECK (btrim(inspector_name) <> ''),
  -- [{key, label, category, result: yes|no|na, remark, risk: low|medium|high, findingId}]
  checklist       jsonb NOT NULL DEFAULT '[]'::jsonb,
  observations    text,
  document_name   text,
  document_key    text,
  created_by_ref  text NOT NULL,
  created_by_name text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_esg_site_inspections_site ON esg_site_inspections (site_id, inspected_on);
