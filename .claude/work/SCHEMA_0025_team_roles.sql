-- ESG Command Module — migration 0025: site team roles as a master
-- (Setup → Team roles). The roles a site's team is made of — who owns each
-- compliance item at the site — were a fixed list of five; the ESG admin can
-- now add, rename, reorder, make required / optional and switch off roles.
--
-- 'esg' (ESG owner) is a system role: always active and required, because
-- every item whose role has nobody at a site falls back to the ESG owner.

CREATE TABLE esg_team_roles (
  key         text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  label       text NOT NULL CHECK (length(btrim(label)) > 0),
  required    boolean NOT NULL DEFAULT false,
  sort        integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  system      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_esg_team_roles_label ON esg_team_roles (lower(btrim(label)));

INSERT INTO esg_team_roles (key, label, required, sort, system) VALUES
  ('site_manager',    'Site manager',              true,  10, false),
  ('project_manager', 'Project manager',           false, 20, false),
  ('hse',             'HSE officer',               false, 30, false),
  ('esg',             'ESG owner',                 true,  40, true),
  ('legal',           'Legal / company secretary', false, 50, false);

-- The fixed lists give way to the master.
ALTER TABLE esg_site_team DROP CONSTRAINT esg_site_team_team_role_check;
ALTER TABLE compliance_items DROP CONSTRAINT compliance_items_owner_role_check;

ALTER TABLE esg_site_team
  ADD CONSTRAINT esg_site_team_team_role_fkey
  FOREIGN KEY (team_role) REFERENCES esg_team_roles (key);
ALTER TABLE compliance_items
  ADD CONSTRAINT compliance_items_owner_role_fkey
  FOREIGN KEY (owner_role) REFERENCES esg_team_roles (key);
