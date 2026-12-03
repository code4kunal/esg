-- ESG Command Module — migration 0022: ESG access maintained in SiteOps.
--
-- Like ea-logistics-ops and cleaning-service, people's roles, permissions and
-- site assignments are maintained in SiteOps. At each sign-in ESG stores the
-- person's latest SiteOps snapshot here; core/security.py turns it into ESG
-- permission keys (core/siteops_permissions.py) and site limits. Local grants
-- (Setup -> Users & access) still apply on top, as a fallback.

ALTER TABLE esg_users ADD COLUMN siteops_permissions text[] NOT NULL DEFAULT '{}';
ALTER TABLE esg_users ADD COLUMN siteops_roles       text[] NOT NULL DEFAULT '{}';
ALTER TABLE esg_users ADD COLUMN siteops_site_ids    text[] NOT NULL DEFAULT '{}';
ALTER TABLE esg_users ADD COLUMN siteops_project_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE esg_users ADD COLUMN siteops_synced_at   timestamptz;
