-- ESG Command Module — migration 0008: real files on lifecycle steps and plan
-- actions (2026-11-26). Files are uploaded by the browser to S3 with a
-- presigned POST (/uploads/presign); the record keeps the object key. The
-- *_name columns stay as the display name. Downloads go through record
-- endpoints that mint a short-lived presigned GET (no key is guessable or
-- downloadable without its record). compliance_documents.storage_key already
-- exists (migration 0002).

ALTER TABLE esg_site_lifecycle_steps ADD COLUMN document_key text;
ALTER TABLE esg_site_actions ADD COLUMN evidence_key text;
