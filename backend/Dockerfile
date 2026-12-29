# ESG Command backend. Phase 3 (SPEC.md §9): app/ now exists, built via uv —
# pyproject.toml is PEP 621/uv-native (not Poetry; poetry isn't part of this
# project's toolchain, see SPEC.md §12/Verified APIs).
#
# Build context is the REPO ROOT, not ./backend (see docker-compose.yml) —
# alembic/versions/0001_init.py reads .claude/work/SCHEMA.sql as the single
# source of truth for the schema (never a second hand-copied DDL); that file
# lives outside backend/, so the image needs repo-root context to reach it
# without duplicating it.

FROM python:3.12-slim AS base

COPY --from=ghcr.io/astral-sh/uv:0.11.25 /uv /uvx /usr/local/bin/

WORKDIR /app

COPY backend/pyproject.toml backend/uv.lock ./backend/
RUN cd backend && uv sync --no-dev --no-install-project --locked

COPY backend/ ./backend/
COPY .claude/work/SCHEMA.sql ./.claude/work/SCHEMA.sql
COPY .claude/work/SCHEMA_0002_sites.sql ./.claude/work/SCHEMA_0002_sites.sql
COPY .claude/work/SCHEMA_0003_site_monthly.sql ./.claude/work/SCHEMA_0003_site_monthly.sql
COPY .claude/work/SCHEMA_0004_alert_settings.sql ./.claude/work/SCHEMA_0004_alert_settings.sql
COPY .claude/work/SCHEMA_0005_monthly_approval.sql ./.claude/work/SCHEMA_0005_monthly_approval.sql
COPY .claude/work/SCHEMA_0006_site_lifecycle.sql ./.claude/work/SCHEMA_0006_site_lifecycle.sql
COPY .claude/work/SCHEMA_0007_site_actions.sql ./.claude/work/SCHEMA_0007_site_actions.sql
COPY .claude/work/SCHEMA_0008_attachments.sql ./.claude/work/SCHEMA_0008_attachments.sql
COPY .claude/work/SCHEMA_0009_site_findings.sql ./.claude/work/SCHEMA_0009_site_findings.sql
COPY .claude/work/SCHEMA_0010_site_monitoring.sql ./.claude/work/SCHEMA_0010_site_monitoring.sql
COPY .claude/work/SCHEMA_0011_monitoring_import.sql ./.claude/work/SCHEMA_0011_monitoring_import.sql
COPY .claude/work/SCHEMA_0012_compliance_branches.sql ./.claude/work/SCHEMA_0012_compliance_branches.sql
COPY .claude/work/SCHEMA_0013_data_portal.sql ./.claude/work/SCHEMA_0013_data_portal.sql
COPY .claude/work/SCHEMA_0014_monitoring_parity.sql ./.claude/work/SCHEMA_0014_monitoring_parity.sql
COPY .claude/work/SCHEMA_0015_training_biannual.sql ./.claude/work/SCHEMA_0015_training_biannual.sql
COPY .claude/work/SCHEMA_0016_compliance_checklists.sql ./.claude/work/SCHEMA_0016_compliance_checklists.sql
COPY .claude/work/SCHEMA_0017_import_log.sql ./.claude/work/SCHEMA_0017_import_log.sql
COPY .claude/work/SCHEMA_0018_reports.sql ./.claude/work/SCHEMA_0018_reports.sql
COPY .claude/work/SCHEMA_0019_investors.sql ./.claude/work/SCHEMA_0019_investors.sql
COPY .claude/work/SCHEMA_0020_inspection_checklist.sql ./.claude/work/SCHEMA_0020_inspection_checklist.sql
COPY .claude/work/SCHEMA_0021_access_roles.sql ./.claude/work/SCHEMA_0021_access_roles.sql
COPY .claude/work/SCHEMA_0022_siteops_access.sql ./.claude/work/SCHEMA_0022_siteops_access.sql
COPY .claude/work/SCHEMA_0023_site_both_types.sql ./.claude/work/SCHEMA_0023_site_both_types.sql
COPY .claude/work/SCHEMA_0024_org_roles.sql ./.claude/work/SCHEMA_0024_org_roles.sql
COPY .claude/work/SCHEMA_0025_team_roles.sql ./.claude/work/SCHEMA_0025_team_roles.sql
COPY .claude/work/SCHEMA_0026_company_docs.sql ./.claude/work/SCHEMA_0026_company_docs.sql
COPY .claude/work/SCHEMA_0027_email_alerts.sql ./.claude/work/SCHEMA_0027_email_alerts.sql
COPY .claude/work/SCHEMA_0028_site_delete.sql ./.claude/work/SCHEMA_0028_site_delete.sql
COPY .claude/work/SCHEMA_0029_document_checked.sql ./.claude/work/SCHEMA_0029_document_checked.sql
RUN cd backend && uv sync --no-dev --locked

WORKDIR /app/backend

EXPOSE 8000

CMD ["sh", "-c", "uv run --no-sync alembic upgrade head && uv run --no-sync uvicorn app.main:app --host 0.0.0.0 --port 8000"]
