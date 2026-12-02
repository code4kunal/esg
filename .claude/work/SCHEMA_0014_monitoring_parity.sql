-- ESG Command Module — migration 0014: monitoring & data portal parity with
-- the earlier module (vercel ESMS → Site Monitoring "Meta Data" / "Meta Data
-- Social" and Project Regulatory Compliance → ESG Data Portal), 2026-11-30.
--
-- Registers
--   details jsonb      the extra fields of each register form in the user's
--                      META DATA Social Excel (grievance: department, channel,
--                      employee status · incident: location, injury, reported
--                      by · fire extinguisher: capacity, ID, pin & seal,
--                      condition, hose, mounting, last refill · MOM: facility,
--                      purpose, place, participants, decisions, action items)
--   next_due date      fire extinguisher refill / next inspection — shown as
--                      due and overdue
--   register 'mom'     minutes of a stakeholder consultation (MOM sheet)
-- Annual stakeholder engagement (SE) tracker — planned vs completed per month
-- for each activity, per site and financial year (Annual SE Tracker sheet).
-- Data book: people served by drinking water, sludge from wash-water treatment.
-- Project details: the client / authority (MBMT, UMC, Ultratech…).
-- Data portal: department per indicator; an assigned reviewer per site-month.

ALTER TABLE esg_site_events DROP CONSTRAINT esg_site_events_register_check;
ALTER TABLE esg_site_events ADD CONSTRAINT esg_site_events_register_check
  CHECK (register IN ('hazardous_waste', 'solid_waste', 'hazardous_material',
                      'grievance', 'incident', 'ppe', 'first_aid',
                      'fire_extinguisher', 'stakeholder', 'mom'));
ALTER TABLE esg_site_events
  ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN next_due date;

CREATE TABLE esg_se_plan (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         uuid NOT NULL REFERENCES esg_sites(id),
  fy              smallint NOT NULL CHECK (fy BETWEEN 2000 AND 2100),
  activity        text NOT NULL CHECK (btrim(activity) <> ''),
  planned_months  smallint[] NOT NULL DEFAULT '{}',   -- 1..12 (calendar month)
  done_months     smallint[] NOT NULL DEFAULT '{}',
  notes           text,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, fy, activity)
);

ALTER TABLE esg_site_monitoring
  ADD COLUMN drinking_people integer CHECK (drinking_people >= 0),
  ADD COLUMN sludge_kg numeric CHECK (sludge_kg >= 0);

ALTER TABLE esg_site_monitoring_profile ADD COLUMN client text;

ALTER TABLE indicator_definitions ADD COLUMN department text;
UPDATE indicator_definitions SET department = CASE owner_role
  WHEN 'operations' THEN 'Energy Operations'
  WHEN 'hr' THEN 'HR & People'
  WHEN 'finance' THEN 'Finance & Accounts'
  WHEN 'hse' THEN 'EHS'
  WHEN 'legal' THEN 'Compliance & Legal'
  WHEN 'site_manager' THEN 'Depot Operations'
  ELSE 'ESG' END;

ALTER TABLE esg_site_monthly
  ADD COLUMN reviewer_ref text,
  ADD COLUMN reviewer_name text;

INSERT INTO indicator_definitions
  (code, name, unit, scope, maps_to, definition, applies_to, sort_order,
   branch, owner_role, department, source, source_key, required, vehicle_types) VALUES
  ('IND-2026-032', 'People using drinking water', 'nos', 'N/A', '{brsr,impact}', 'Staff and drivers served by the depot drinking water (Drinking Water sheet).', 'site', 18, 'environment', 'site_manager', 'Depot Operations', 'data_book', 'drinking_people', false, NULL),
  ('IND-2026-033', 'Drinking water consumed', 'L', 'N/A', '{brsr}', 'Drinking water dispensed in the month.', 'site', 18, 'environment', 'site_manager', 'Depot Operations', 'data_book', 'drinking_water_litres', false, NULL),
  ('IND-2026-034', 'Fresh water for washing', 'L', 'N/A', '{brsr,impact}', 'Fresh water used in the wash bay (Waste water sheet).', 'site', 19, 'environment', 'site_manager', 'Depot Operations', 'data_book', 'wash_water_litres', false, NULL),
  ('IND-2026-035', 'Sludge from wash-water treatment', 'kg', 'N/A', '{amr,brsr}', 'Sludge removed from the wash-water / ETP system.', 'site', 19, 'environment', 'site_manager', 'Depot Operations', 'data_book', 'sludge_kg', false, NULL)
ON CONFLICT (code) DO NOTHING;
