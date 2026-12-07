-- ESG Command Module — migration 0016: compliance checklists per branch
-- (2026-11-30) — the "Compliance" box of each branch in the earlier ESMS
-- lifecycle: Environment "statutory verification", Labour "wage & hour
-- verification", OH&S "audit protocols".
--
-- They are recurring statutory returns / verifications, so they are compliance
-- library items with a validity (1 / 6 / 12 months): each period's document is
-- uploaded and verified like any compliance, with reminders and Tasks.
-- The library is the user's master data, so the items are added SWITCHED OFF
-- under a new "Statutory returns & verification" sub-category of the existing
-- Environmental / Labour / Fire & Safety categories (matched by name; nothing
-- is added where a category does not exist). Switching an item on in Setup
-- puts it on every matching site's checklist.

INSERT INTO compliance_subcategories (category_id, name, sort_order)
SELECT c.id, 'Statutory returns & verification', 90
FROM compliance_categories c
WHERE lower(c.name) IN ('environmental', 'labour', 'fire & safety')
ON CONFLICT (category_id, name) DO NOTHING;

WITH items (cat, name, authority, validity, lead, owner, ctype, req) AS (
  VALUES
  -- Labour — wage & hour verification
  ('labour', 'Wage & hour register (Payment of Wages / Minimum Wages)', 'Labour Department', 1, 5, 'site_manager', 'compliance', 'onboarding'),
  ('labour', 'PF & ESIC monthly returns (ECR / challan)', 'EPFO / ESIC', 1, 5, 'legal', 'monitoring', 'onboarding'),
  ('labour', 'Contract labour registers & half-yearly return (CLRA Form XXIV)', 'Labour Department', 6, 15, 'site_manager', 'monitoring', 'onboarding'),
  ('labour', 'Annual return — Shops & Establishment / Factories / Bonus', 'Labour Department', 12, 30, 'legal', 'monitoring', 'onboarding'),
  -- Environment — statutory verification
  ('environmental', 'CTO half-yearly compliance report to SPCB', 'State Pollution Control Board', 6, 15, 'esg', 'monitoring', 'cod'),
  ('environmental', 'Environmental statement (Form V)', 'State Pollution Control Board', 12, 30, 'esg', 'monitoring', 'cod'),
  ('environmental', 'Hazardous waste annual return (Form 4)', 'State Pollution Control Board', 12, 30, 'esg', 'monitoring', 'cod'),
  ('environmental', 'Ambient air, noise & water monitoring report (NABL lab)', 'NABL accredited laboratory', 6, 15, 'esg', 'compliance', 'cod'),
  -- OH&S — audit protocols
  ('fire & safety', 'Internal EHS audit', 'Internal / ESG team', 12, 30, 'hse', 'compliance', 'cod'),
  ('fire & safety', 'Fire safety audit', 'Fire & Emergency Services / third party', 12, 30, 'hse', 'compliance', 'cod'),
  ('fire & safety', 'Electrical safety inspection (charging infrastructure)', 'Electrical Inspector (CEA Regulations)', 12, 30, 'hse', 'compliance', 'cod'),
  ('fire & safety', 'Accident reports & half-yearly safety return', 'Directorate of Industrial Safety & Health', 6, 15, 'hse', 'monitoring', 'cod')
),
inserted AS (
  INSERT INTO compliance_items (subcategory_id, name, authority, scope, required_from,
    has_expiry, validity_months, lead_days, owner_role, doc_required, mandatory, active,
    compliance_type)
  SELECT s.id, i.name, i.authority, 'site', i.req, true, i.validity, i.lead, i.owner,
         true, true, false, i.ctype
  FROM items i
  JOIN compliance_categories c ON lower(c.name) = i.cat
  JOIN compliance_subcategories s ON s.category_id = c.id AND s.name = 'Statutory returns & verification'
  ON CONFLICT DO NOTHING  -- no target: works with 0026's partial unique index too
  RETURNING id
)
INSERT INTO compliance_item_site_types (item_id, site_type_id)
SELECT ins.id, t.id FROM inserted ins CROSS JOIN site_types t WHERE t.active;
