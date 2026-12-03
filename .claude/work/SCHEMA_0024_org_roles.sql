-- ESG Command Module — migration 0024: ESG roles named after the ESG team's
-- organisation (2026-12-03). The same roles are created in SiteOps from the
-- same permission sets (scripts/siteops_create_esg_roles.py).
--
-- Kept: admin, project_manager (Project Manager now also views Setup).
-- Replaced (switched off only while nobody holds them): esg_team, approver,
-- reviewer, site_manager, hse, data_contributor, legal.

INSERT INTO access_roles (key, name, description) VALUES
  ('esg_lead',         'ESG Lead',                     'Runs the ESG programme: everything except managing access.'),
  ('esg_champion',     'ESG Champion',                 'Drives ESG at their sites: lifecycle, monitoring, monthly data, documents.'),
  ('safety_head',      'Safety Head',                  'Oversees OH&S: monitoring, lifecycle, reviews data, verifies documents.'),
  ('ohs_officer',      'OHS Officer',                  'Their sites: inspections, safety data and documents.'),
  ('ohs_trainer',      'OHS Trainer',                  'Their sites: training records and documents.'),
  ('hr_compliance',    'HR Compliance',                'Reviews HR / labour data and verifies documents.'),
  ('site_hr_officer',  'Site HR Officer',              'Their sites: enters monthly HR data, uploads documents.'),
  ('legal_head',       'Legal Head',                   'Compliance library, and verifies / withdraws documents.'),
  ('finance_manager',  'Finance Manager',              'Enters, reviews and approves monthly data.'),
  ('finance_officer',  'Finance Officer',              'Enters monthly finance data, uploads documents.'),
  ('mis_head',         'MIS Head',                     'Reviews monthly data; reports.'),
  ('engg_maintenance', 'Engg & Maintenance Executive', 'Their sites: monthly data, monitoring and documents.'),
  ('it_support',       'IT Support',                   'Read-only access for support.');

INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM access_roles r
  JOIN access_permissions p ON p.key <> 'access.manage'
 WHERE r.key = 'esg_lead';

INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, k.key
  FROM access_roles r
  JOIN (VALUES
    ('esg_champion', 'site.view'), ('esg_champion', 'master.view'),
    ('esg_champion', 'lifecycle.edit'), ('esg_champion', 'monitoring.record'),
    ('esg_champion', 'data.enter'), ('esg_champion', 'document.upload'),

    ('safety_head', 'site.view'), ('safety_head', 'master.view'),
    ('safety_head', 'monitoring.record'), ('safety_head', 'lifecycle.edit'),
    ('safety_head', 'data.review'), ('safety_head', 'document.upload'),
    ('safety_head', 'document.review'),

    ('ohs_officer', 'site.view'), ('ohs_officer', 'master.view'),
    ('ohs_officer', 'monitoring.record'), ('ohs_officer', 'data.enter'),
    ('ohs_officer', 'document.upload'),

    ('ohs_trainer', 'site.view'), ('ohs_trainer', 'master.view'),
    ('ohs_trainer', 'monitoring.record'), ('ohs_trainer', 'document.upload'),

    ('hr_compliance', 'site.view'), ('hr_compliance', 'master.view'),
    ('hr_compliance', 'data.review'), ('hr_compliance', 'document.upload'),
    ('hr_compliance', 'document.review'),

    ('site_hr_officer', 'site.view'), ('site_hr_officer', 'master.view'),
    ('site_hr_officer', 'data.enter'), ('site_hr_officer', 'document.upload'),

    ('legal_head', 'site.view'), ('legal_head', 'master.view'),
    ('legal_head', 'master.compliance.edit'), ('legal_head', 'master.sitetype.edit'),
    ('legal_head', 'master.alerts.edit'), ('legal_head', 'document.upload'),
    ('legal_head', 'document.review'), ('legal_head', 'document.withdraw'),

    ('finance_manager', 'site.view'), ('finance_manager', 'master.view'),
    ('finance_manager', 'data.enter'), ('finance_manager', 'data.review'),
    ('finance_manager', 'data.approve'), ('finance_manager', 'document.upload'),

    ('finance_officer', 'site.view'), ('finance_officer', 'master.view'),
    ('finance_officer', 'data.enter'), ('finance_officer', 'document.upload'),

    ('mis_head', 'site.view'), ('mis_head', 'master.view'), ('mis_head', 'data.review'),

    ('engg_maintenance', 'site.view'), ('engg_maintenance', 'master.view'),
    ('engg_maintenance', 'data.enter'), ('engg_maintenance', 'monitoring.record'),
    ('engg_maintenance', 'document.upload'),

    ('it_support', 'site.view'), ('it_support', 'master.view')
  ) AS k(role_key, key) ON k.role_key = r.key;

-- Project Manager also views Setup (same as "Esg Sites: read" in SiteOps).
INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, 'master.view' FROM access_roles r WHERE r.key = 'project_manager'
ON CONFLICT DO NOTHING;

-- Earlier roles replaced by the ones above: off unless someone still holds one.
UPDATE access_roles r SET active = false, updated_at = now()
 WHERE r.key IN ('esg_team', 'approver', 'reviewer', 'site_manager', 'hse',
                 'data_contributor', 'legal')
   AND NOT EXISTS (SELECT 1 FROM user_access_roles g WHERE g.role_id = r.id);
