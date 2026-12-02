-- ESG Command Module — migration 0004: alerts & escalation settings
-- (plan Setup master 7 "Alerts & escalation", Phase 3.4 "Reminders and
-- escalation").
--
-- One settings document per key (only 'alerts' for now), edited in Setup.
-- The API returns built-in defaults until an admin saves. Statuses, due dates
-- and escalation levels are NOT stored: the client derives them from these
-- settings plus document dates, so they are never stale (same rule as the
-- checklist status).

CREATE TABLE esg_settings (
  key              text PRIMARY KEY,
  value            jsonb NOT NULL,
  updated_by_ref   text NOT NULL,
  updated_by_name  text NOT NULL DEFAULT '',
  updated_at       timestamptz NOT NULL DEFAULT now()
);

INSERT INTO access_permissions (key, description) VALUES
  ('master.alerts.edit', 'Edit reminder and escalation settings');

-- Phase 1: Admin has every permission.
INSERT INTO access_role_permissions (role_id, permission_key)
SELECT r.id, 'master.alerts.edit' FROM access_roles r WHERE r.key = 'admin';
