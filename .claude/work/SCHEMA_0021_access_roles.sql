-- ESG Command Module — migration 0021: the ESG access roles.
--
-- Roles are named sets of permission keys (SCHEMA_0002_sites.sql); code only
-- checks keys. This seeds the roles agreed with the ESG team (2026-12-02),
-- adapted from the BRD's 11 roles to the current screens. HR, Operations and
-- Finance share one "Data contributor" role. Project / site limits live on
-- user_access_roles.scope_project_ref / scope_site_ref.
--
-- New key monitoring.record: recording inspections, site events, training,
-- biannual reviews and the monthly data book. It was lifecycle.edit, which
-- would also let site staff move a site through its lifecycle.

INSERT INTO access_permissions (key, description) VALUES
  ('monitoring.record', 'Record inspections, site events, training, biannual reviews and the monthly data book');

-- Admin keeps every key.
INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, 'monitoring.record' FROM access_roles r WHERE r.key = 'admin';

UPDATE access_roles
   SET description = 'Every operation, including who has ESG access.', updated_at = now()
 WHERE key = 'admin';

INSERT INTO access_roles (key, name, description) VALUES
  ('esg_team',         'ESG Team',          'Runs the ESG programme: everything except managing access.'),
  ('approver',         'ESG Approver',      'Final sign-off of monthly data; verifies documents.'),
  ('reviewer',         'ESG Reviewer',      'First check: returns data for correction, verifies or rejects documents.'),
  ('project_manager',  'Project Manager',   'Their project''s sites: lifecycle, monitoring, data entry and documents.'),
  ('site_manager',     'Site Manager',      'Their sites: monthly data, inspections and documents.'),
  ('hse',              'HSE',               'Their sites: inspections, safety data and documents.'),
  ('data_contributor', 'Data contributor',  'HR, Operations or Finance: enters their monthly data and uploads documents.'),
  ('legal',            'Compliance / Legal','The compliance library and its documents.');

INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, p.key
  FROM access_roles r
  JOIN access_permissions p ON p.key <> 'access.manage'
 WHERE r.key = 'esg_team';

INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, k.key
  FROM access_roles r
  JOIN (VALUES
    ('approver', 'site.view'), ('approver', 'master.view'), ('approver', 'data.review'),
    ('approver', 'data.approve'), ('approver', 'document.review'),

    ('reviewer', 'site.view'), ('reviewer', 'master.view'), ('reviewer', 'data.review'),
    ('reviewer', 'document.review'),

    ('project_manager', 'site.view'), ('project_manager', 'site.edit'),
    ('project_manager', 'lifecycle.edit'), ('project_manager', 'monitoring.record'),
    ('project_manager', 'data.enter'), ('project_manager', 'document.upload'),
    ('project_manager', 'document.withdraw'),

    ('site_manager', 'site.view'), ('site_manager', 'monitoring.record'),
    ('site_manager', 'data.enter'), ('site_manager', 'document.upload'),

    ('hse', 'site.view'), ('hse', 'monitoring.record'), ('hse', 'data.enter'),
    ('hse', 'document.upload'),

    ('data_contributor', 'site.view'), ('data_contributor', 'data.enter'),
    ('data_contributor', 'document.upload'),

    ('legal', 'site.view'), ('legal', 'master.view'), ('legal', 'master.compliance.edit'),
    ('legal', 'document.upload')
  ) AS k(role_key, key) ON k.role_key = r.key;
