-- ESG Command Module — migration 0023: a site can be Greenfield AND Brownfield.
--
-- esg_sites.site_type_id stays the site's MAIN type: it decides the lifecycle
-- path (ESIA -> ESMP or ESDD -> ESAP). also_site_type_ids holds any further
-- types; the site's compliance checklist and inspection questions cover the
-- main type and these together (e.g. an existing depot being expanded).

ALTER TABLE esg_sites ADD COLUMN also_site_type_ids uuid[] NOT NULL DEFAULT '{}';
