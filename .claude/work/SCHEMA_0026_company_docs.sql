-- ESG Command Module — migration 0026: company documents managed like site
-- documents (rules + exceptions).
--
-- 1. Company types (Setup → Company types). A company-level item applies to
--    all companies, or only to the company types it is mapped to — the same
--    rule as site items ↔ site types. Nothing changes for existing items:
--    an item with no company-type mapping still goes to every company.
-- 2. A company's type (esg_company_profiles). A holder with no profile row
--    takes the default: a SiteOps organisation ('org:…', the Group parent)
--    is 'group', every other company is 'operating'.
-- 3. Reference documents ("Relevant documents"): items with no expiry and no
--    renewal, e.g. Certificate of Incorporation, MoA / AoA, PAN, GST.
-- 4. Custom documents: a one-off item that exists for one site or one
--    company only, without being added to the Setup library.

CREATE TABLE esg_company_types (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key         text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  label       text NOT NULL CHECK (length(btrim(label)) > 0),
  description text NOT NULL DEFAULT '',
  sort        integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_esg_company_types_label ON esg_company_types (lower(btrim(label)));

INSERT INTO esg_company_types (key, label, description, sort) VALUES
  ('operating', 'Operating company / SPV', 'Runs projects and sites (default for every company)', 10),
  ('group',     'Holding / Group',         'The parent organisation above the operating companies', 20);

-- A company's type. entity_ref = the SiteOps company id, or 'org:<id>' for
-- the organisation (same refs as site_compliances.entity_ref).
CREATE TABLE esg_company_profiles (
  entity_ref       text PRIMARY KEY,
  company_type_id  uuid NOT NULL REFERENCES esg_company_types(id),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- The mapping rule for company items. No row = all companies.
CREATE TABLE compliance_item_company_types (
  item_id          uuid NOT NULL REFERENCES compliance_items(id),
  company_type_id  uuid NOT NULL REFERENCES esg_company_types(id),
  PRIMARY KEY (item_id, company_type_id)
);

ALTER TABLE compliance_items
  ADD COLUMN is_reference boolean NOT NULL DEFAULT false,
  -- set on a custom (one-off) item: the one site, or the one company, it is for
  ADD COLUMN custom_site_id uuid REFERENCES esg_sites(id),
  ADD COLUMN custom_entity_ref text,
  ADD CONSTRAINT compliance_items_custom_one_holder
    CHECK (custom_site_id IS NULL OR custom_entity_ref IS NULL),
  ADD CONSTRAINT compliance_items_reference_no_expiry
    CHECK (NOT is_reference OR NOT has_expiry);

-- Library names stay unique per sub-category; a custom item only has to be
-- unique for its own holder (it may share a library item's name).
ALTER TABLE compliance_items DROP CONSTRAINT compliance_items_subcategory_id_name_key;
CREATE UNIQUE INDEX uq_compliance_items_library_name
  ON compliance_items (subcategory_id, name)
  WHERE custom_site_id IS NULL AND custom_entity_ref IS NULL;
CREATE UNIQUE INDEX uq_compliance_items_custom_site_name
  ON compliance_items (custom_site_id, lower(btrim(name)))
  WHERE custom_site_id IS NOT NULL;
CREATE UNIQUE INDEX uq_compliance_items_custom_company_name
  ON compliance_items (custom_entity_ref, lower(btrim(name)))
  WHERE custom_entity_ref IS NOT NULL;
