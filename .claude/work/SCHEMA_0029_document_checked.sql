-- ESG Command Module — migration 0029: "Mark reviewed" on legal documents.
--
-- A pending document is first marked reviewed (someone other than the uploader
-- has looked at it); only then can it be accepted (verified) or rejected. The
-- same person may do both. review_status stays 'pending' until the decision,
-- so statuses, reminders and escalation are unchanged. (reviewed_by_* already
-- holds who made the decision, hence the name checked_*.)

ALTER TABLE compliance_documents
  ADD COLUMN checked_by_ref  text,
  ADD COLUMN checked_by_name text,
  ADD COLUMN checked_at      timestamptz;
