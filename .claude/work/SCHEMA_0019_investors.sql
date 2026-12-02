-- 0019: investors and the sites each one invested in. The ESG team shows an
-- investor the Home dashboard limited to that investor's sites (investor
-- view, approved monthly data only).

CREATE TABLE esg_investors (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  note        text,
  active      boolean NOT NULL DEFAULT true,
  created_by_ref  text,
  created_by_name text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX esg_investors_name_uq ON esg_investors (lower(btrim(name)));

CREATE TABLE esg_investor_sites (
  investor_id uuid NOT NULL REFERENCES esg_investors (id) ON DELETE CASCADE,
  site_id     uuid NOT NULL REFERENCES esg_sites (id) ON DELETE CASCADE,
  PRIMARY KEY (investor_id, site_id)
);

CREATE INDEX esg_investor_sites_site_idx ON esg_investor_sites (site_id);
