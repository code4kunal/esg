-- ESG Command Module — migration 0027: escalation emails.
--
-- The email settings (on/off, test mode) live in esg_settings under key
-- 'email'; email is sent by the SiteOps email engine, so ESG stores no mailbox
-- password. This adds the two logs the daily job writes:
--
-- esg_notification_log — one row per notification per recipient. A row with
--   status 'sent' (or 'baseline': marked as already known at go-live) stops the
--   same notification going to the same address again. 'failed' / 'test' rows
--   do not block a later real send.
-- esg_escalation_runs — one row per job run, for "Last run" in Setup.

CREATE TABLE esg_escalation_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date      date NOT NULL,                 -- the IST day the job looked at
  mode          text NOT NULL CHECK (mode IN ('live', 'test', 'baseline')),
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  emails_sent   integer NOT NULL DEFAULT 0,
  emails_failed integer NOT NULL DEFAULT 0,
  items_new     integer NOT NULL DEFAULT 0,    -- notifications in this run's emails
  skipped       jsonb NOT NULL DEFAULT '[]',   -- [{who, reason}] people left out
  error         text                           -- the run itself failed
);
CREATE INDEX idx_esg_escalation_runs_started ON esg_escalation_runs (started_at DESC);

CREATE TABLE esg_notification_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id           uuid REFERENCES esg_escalation_runs(id),
  notification_key text NOT NULL,              -- e.g. sc:<id>:expired:L2:2026-12-04
  task_key         text NOT NULL,
  type             text NOT NULL CHECK (type IN ('reminder', 'escalation')),
  level            integer NOT NULL DEFAULT 0,
  recipient_ref    text,                       -- SiteOps user id
  recipient_email  text NOT NULL,
  recipient_name   text,
  as_copy          boolean NOT NULL DEFAULT false,
  status           text NOT NULL CHECK (status IN ('sent', 'failed', 'test', 'baseline')),
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- A notification reaches an address once (sent or baselined).
CREATE UNIQUE INDEX uq_esg_notification_once
  ON esg_notification_log (notification_key, lower(recipient_email))
  WHERE status IN ('sent', 'baseline');
CREATE INDEX idx_esg_notification_log_run ON esg_notification_log (run_id);
CREATE INDEX idx_esg_notification_log_task ON esg_notification_log (task_key);
