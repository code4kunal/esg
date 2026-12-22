-- ESG Command Module — migration 0028: deleting an onboarded site.
--
-- New key site.delete: permanently remove a site from ESG with everything
-- recorded under it (checklist, documents, monthly data, lifecycle,
-- findings, monitoring), so the same SiteOps site can be onboarded again from
-- scratch — e.g. a site onboarded with test data. Admin only by default; the
-- audit_trail keeps one "delete" row naming the site.

INSERT INTO access_permissions (key, description) VALUES
  ('site.delete', 'Delete an onboarded site and all its ESG data (it can then be onboarded again)');

-- Admin keeps every key.
INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, 'site.delete' FROM access_roles r WHERE r.key = 'admin';
