-- 0020: the site EHS inspection checklist as a master (Setup), with
-- site-wise changes. A new inspection asks the master items for the site type,
-- minus the items switched off for that site, plus the site's own items.
-- Saved inspections keep their own copy of the questions, so editing the
-- master never changes a past inspection.

CREATE TABLE esg_inspection_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key           text NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9_]+$'),
  label         text NOT NULL CHECK (length(btrim(label)) > 0),
  category      text NOT NULL CHECK (length(btrim(category)) > 0),
  ps_area       text CHECK (ps_area IN ('PS1','PS2','PS3','PS4','PS5','PS6','PS7','PS8')),
  -- empty = every site type
  site_type_ids uuid[] NOT NULL DEFAULT '{}',
  sort          integer NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- a master item switched off for one site, with the reason
CREATE TABLE esg_site_inspection_off (
  site_id       uuid NOT NULL REFERENCES esg_sites (id) ON DELETE CASCADE,
  item_id       uuid NOT NULL REFERENCES esg_inspection_items (id) ON DELETE CASCADE,
  reason        text NOT NULL CHECK (length(btrim(reason)) >= 3),
  by_name       text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (site_id, item_id)
);

-- items only one site asks
CREATE TABLE esg_site_inspection_extra (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id       uuid NOT NULL REFERENCES esg_sites (id) ON DELETE CASCADE,
  label         text NOT NULL CHECK (length(btrim(label)) > 0),
  category      text NOT NULL CHECK (length(btrim(category)) > 0),
  ps_area       text CHECK (ps_area IN ('PS1','PS2','PS3','PS4','PS5','PS6','PS7','PS8')),
  sort          integer NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX esg_site_inspection_extra_site_idx ON esg_site_inspection_extra (site_id);

-- the checklist every site used until now
INSERT INTO esg_inspection_items (key, category, label, sort) VALUES
  ('housekeeping', 'OHS', 'Workshop and yard housekeeping (clear walkways, no oil on floor)', 10),
  ('ppe_use', 'OHS', 'PPE worn by all staff in work areas', 20),
  ('ppe_stock', 'OHS', 'PPE stock available and PPE register up to date', 30),
  ('first_aid', 'OHS', 'First-aid box stocked; trained first-aider on each shift', 40),
  ('hv_safety', 'OHS', 'Charging / HV area: insulated tools, LOTO, signage, access control', 50),
  ('electrical', 'OHS', 'Electrical panels closed, earthing and cabling in good condition', 60),
  ('fire_ext', 'Fire', 'Fire extinguishers in place, pin & seal OK, within refill date', 70),
  ('fire_exit', 'Fire', 'Emergency exits and assembly point marked and unobstructed', 80),
  ('fire_drill', 'Fire', 'Emergency / fire drill done in the last 6 months', 90),
  ('haz_storage', 'Waste', 'Hazardous waste stored in labelled, bunded area; manifest kept', 100),
  ('spill_kit', 'Environment', 'Spill kit available at workshop and charging bay', 110),
  ('solid_waste', 'Waste', 'Dry / wet waste segregated and handed to authorised vendor', 120),
  ('water', 'Environment', 'No leakages; wash water recycled / drained as permitted', 130),
  ('welfare', 'OHS', 'Drinking water, toilets and rest area clean and adequate', 140),
  ('grievance', 'Community', 'Grievance box / number displayed; open grievances followed up', 150),
  ('traffic', 'Community', 'Depot entry / exit traffic managed safely (marshals, signage)', 160);
