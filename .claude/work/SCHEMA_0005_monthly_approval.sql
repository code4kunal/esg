-- ESG Command Module — migration 0005: approve monthly data (plan Phase 4.1,
-- "Review & approve"). One step, decided 2026-11-25: submitted -> approved, or
-- returned with a reason. An approved month can still be returned to correct it.
--
-- Self-approval (approver = submitter) is allowed in Phase 1 and recorded:
-- it is derivable from submitted_by_ref = approved_by_ref, so no flag column.
-- The "block self-approval" switch lives in esg_settings ('alerts' document).

ALTER TABLE esg_site_monthly DROP CONSTRAINT esg_site_monthly_status_check;
ALTER TABLE esg_site_monthly ADD CONSTRAINT esg_site_monthly_status_check
  CHECK (status IN ('draft', 'submitted', 'returned', 'approved'));

ALTER TABLE esg_site_monthly ADD COLUMN approved_by_ref text;
ALTER TABLE esg_site_monthly ADD COLUMN approved_by_name text;
ALTER TABLE esg_site_monthly ADD COLUMN approved_at timestamptz;
CREATE INDEX idx_esg_site_monthly_status ON esg_site_monthly (status);
