-- ESG Command Module — migration 0011: data book history import & project
-- details (2026-11-26), from the user's TMPL-ESG workbook (Inception → Oct-26,
-- 9 projects: TMBPL, TUPL, TEOPL, UCL, SCL, NTSPL, JM BAXI, GTI, JBM).
--
--   esg_site_monitoring        + tonnage_mt, teu_count (E-Truck sheets),
--                                energy_estimated (pre-metering months),
--                                source ('entry' typed in · 'import' from Excel)
--   esg_site_monitoring_profile per site: the workbook's "Emission Factors →
--                                Project mapping" row (sheet code, B2B/B2G,
--                                E-Bus/E-Truck, state, city tier, grid region)
--                                + assumed kWh per vehicle per month (used when
--                                a month has no metered energy)
--   esg_monitoring_settings    grid_method: 'all_india' (CEA, official,
--                                default) or 'regional' (third-party proxies)
--   esg_monitoring_factors     + regional grid factors (Western, North-Eastern)

ALTER TABLE esg_site_monitoring
  ADD COLUMN tonnage_mt numeric CHECK (tonnage_mt >= 0),
  ADD COLUMN teu_count numeric CHECK (teu_count >= 0),
  ADD COLUMN energy_estimated boolean NOT NULL DEFAULT false,
  ADD COLUMN source text NOT NULL DEFAULT 'entry' CHECK (source IN ('entry', 'import'));

CREATE TABLE esg_site_monitoring_profile (
  site_id         uuid PRIMARY KEY REFERENCES esg_sites(id),
  data_book_code  text,
  segment         text CHECK (segment IS NULL OR segment IN ('B2B', 'B2G')),
  vehicle_type    text CHECK (vehicle_type IS NULL OR vehicle_type IN ('e_bus', 'e_truck')),
  state           text,
  city_tier       text CHECK (city_tier IS NULL OR city_tier IN ('tier_1', 'tier_2', 'tier_3')),
  grid_region     text CHECK (grid_region IS NULL OR grid_region IN ('western', 'north_eastern', 'other')),
  assumed_kwh_per_vehicle numeric CHECK (assumed_kwh_per_vehicle > 0),
  location_note   text,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_esg_monitoring_profile_code
  ON esg_site_monitoring_profile (lower(data_book_code)) WHERE data_book_code IS NOT NULL;

CREATE TABLE esg_monitoring_settings (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO esg_monitoring_settings (key, value) VALUES ('grid_method', 'all_india');

INSERT INTO esg_monitoring_factors (key, label, unit, value, note, sort_order) VALUES
  ('grid_ef_western',       'Grid factor — Western region (proxy)',       't CO2 / MWh', 0.89,   'Used only when the grid method is regional', 9),
  ('grid_ef_north_eastern', 'Grid factor — North-Eastern region (proxy)', 't CO2 / MWh', 0.4285, 'Used only when the grid method is regional', 10);
