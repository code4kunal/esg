-- ESG Command Module — migration 0012: compliance branches & types
-- (2026-11-27). Groups the compliance library the way the earlier ESMS
-- lifecycle drew it (src/components/esg/esms/LifecyclePanel.tsx): after
-- ESAP / ESMP the work splits into three branches — Environment, Labour,
-- OH&S — each with Permits / Compliance / Monitoring. Company & site documents
-- (corporate, land) stay in "General" at onboarding. Agreed with the user
-- 2026-11-27: no data moves; categories and items only gain two tags.
--
--   compliance_categories.branch        default branch of its items
--   compliance_items.branch             optional override (e.g. ISO 14001 →
--                                       Environment while Certifications is General)
--   compliance_items.compliance_type    permit · compliance · monitoring

ALTER TABLE compliance_categories
  ADD COLUMN branch text NOT NULL DEFAULT 'general'
    CHECK (branch IN ('environment', 'labour', 'ohs', 'general'));

ALTER TABLE compliance_items
  ADD COLUMN branch text CHECK (branch IS NULL OR branch IN ('environment', 'labour', 'ohs', 'general')),
  ADD COLUMN compliance_type text NOT NULL DEFAULT 'permit'
    CHECK (compliance_type IN ('permit', 'compliance', 'monitoring'));

-- Default mapping of the current library (by name; harmless where absent).
UPDATE compliance_categories SET branch = 'environment' WHERE lower(name) IN ('environmental', 'environment');
UPDATE compliance_categories SET branch = 'labour'      WHERE lower(name) = 'labour';
UPDATE compliance_categories SET branch = 'ohs'         WHERE lower(name) IN ('fire & safety', 'oh&s', 'health & safety');

UPDATE compliance_items SET branch = 'environment', compliance_type = 'compliance'
  WHERE name ILIKE 'ISO 14001%';
UPDATE compliance_items SET branch = 'ohs', compliance_type = 'compliance'
  WHERE name ILIKE 'ISO 45001%';
UPDATE compliance_items SET compliance_type = 'compliance'
  WHERE name ILIKE 'ISO 9001%';
-- The ESDD / ESIA reports are lifecycle steps, not branch permits.
UPDATE compliance_items SET branch = 'general', compliance_type = 'compliance'
  WHERE name IN ('ESDD report', 'ESIA report');
