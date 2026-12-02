-- ESG Command Module — migration 0009: findings & risk register per site
-- (2026-11-26). Closes the gap in the flow between the assessment and the risk
-- category: flow points 3 (screening red flags), 4A-1/4B-1 (ESDD gap analysis
-- / ESIA findings), 4A-2/4B-2 (risk identification & analysis) and 4B-3
-- (potential impact analysis).
--
-- One row per thing checked or found. result 'adequate' = checked, no issue;
-- 'gap' = a risk / impact / gap that must be managed, scored
-- likelihood × severity (1–5 each, score 1–25). The risk category is SUGGESTED
-- from the highest open score (derived, not stored); overriding it needs a
-- reason (in the lifecycle step notes). Each gap must be answered by at least
-- one ESAP/ESMP action (esg_site_actions.finding_id) before the plan is done.
-- Residual likelihood/severity are filled at the "risk reduced?" review.

CREATE TABLE esg_site_findings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id             uuid NOT NULL REFERENCES esg_sites(id),
  source              text NOT NULL CHECK (source IN ('screening', 'assessment', 'monitoring', 'review')),
  ps_area             text NOT NULL CHECK (ps_area IN ('PS1', 'PS2', 'PS3', 'PS4', 'PS5', 'PS6', 'PS7', 'PS8')),
  title               text NOT NULL CHECK (btrim(title) <> ''),
  description         text,
  result              text NOT NULL CHECK (result IN ('adequate', 'gap')),
  kind                text CHECK (kind IS NULL OR kind IN ('risk', 'impact', 'gap', 'red_flag')),
  likelihood          smallint CHECK (likelihood BETWEEN 1 AND 5),
  severity            smallint CHECK (severity BETWEEN 1 AND 5),
  mitigation          text,
  residual_likelihood smallint CHECK (residual_likelihood BETWEEN 1 AND 5),
  residual_severity   smallint CHECK (residual_severity BETWEEN 1 AND 5),
  status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_note         text,
  closed_at           timestamptz,
  created_by_ref      text NOT NULL,
  created_by_name     text NOT NULL DEFAULT '',
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- A gap is always scored and typed; an "adequate" check is not.
  CHECK (result = 'adequate' OR (kind IS NOT NULL AND likelihood IS NOT NULL AND severity IS NOT NULL)),
  CHECK (status = 'open' OR closed_at IS NOT NULL)
);
CREATE INDEX idx_esg_site_findings_site ON esg_site_findings (site_id);

-- ESAP / ESMP actions answer a finding.
ALTER TABLE esg_site_actions ADD COLUMN finding_id uuid REFERENCES esg_site_findings(id);
CREATE INDEX idx_esg_site_actions_finding ON esg_site_actions (finding_id);

-- Screening ends with a decision.
ALTER TABLE esg_site_lifecycle_steps ADD COLUMN decision text
  CHECK (decision IS NULL OR decision IN ('go', 'go_with_conditions', 'no_go'));
