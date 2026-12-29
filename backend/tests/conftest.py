"""
Shared pytest fixtures for the ESG backend Phase 1 test suite.

Design notes (binding for every test file in this directory):

- Real Postgres only. We spin up a throwaway `postgres:16-alpine` container via
  `testcontainers` at session scope and apply `.claude/work/SCHEMA.sql` verbatim —
  the same DDL already verified (SPEC.md §12) to apply cleanly. This schema leans
  on real constraints/triggers/upserts (UNIQUE, CHECK, the audit_trail immutability
  trigger) that a mock/sqlite substitute would not exercise honestly.

- `app/` does not exist yet (Phase 1 of this ticket is test-authoring only; Phase 3
  implements `app/`). Every fixture/test that needs `app.main:app` (or any other
  `app.*` symbol) imports it *lazily, inside the fixture/test body* — never at
  module import time. This means a missing `app` package surfaces as a clean,
  per-test `ModuleNotFoundError` (an "error", shown individually per test), rather
  than a single blanket collection failure that would hide which ACs are covered.

- Env var names the (not-yet-written) `app/core/config.py` is expected to read
  (`DATABASE_URL`, `JWT_SECRET_KEY`, `JWT_ALGORITHM`, `EA_PLATFORM_BASE_URL`) are an
  ASSUMPTION — SPEC.md does not name them explicitly. Flagged here once; Phase 3
  must either match these names or this fixture file needs a one-line update.
"""

from __future__ import annotations

import os
import uuid
from datetime import date
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import boto3
import httpx
import psycopg
import pytest
import pytest_asyncio
from argon2 import PasswordHasher
from testcontainers.localstack import LocalStackContainer
from testcontainers.postgres import PostgresContainer

# ---------------------------------------------------------------------------
# Constants / ASSUMPTIONs
# ---------------------------------------------------------------------------

SCHEMA_SQL_PATH = (
    Path(__file__).resolve().parents[2] / ".claude" / "work" / "SCHEMA.sql"
)
assert SCHEMA_SQL_PATH.is_file(), f"expected SCHEMA.sql at {SCHEMA_SQL_PATH}"

# Migration 0002 (permissions, masters, site onboarding) — applied after SCHEMA.sql,
# exactly as alembic 0002_sites does.
SCHEMA_0002_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0002_sites.sql")
assert SCHEMA_0002_SQL_PATH.is_file(), f"expected {SCHEMA_0002_SQL_PATH}"
# Migration 0003 (monthly data entry per ESG site).
SCHEMA_0003_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0003_site_monthly.sql")
assert SCHEMA_0003_SQL_PATH.is_file(), f"expected {SCHEMA_0003_SQL_PATH}"
# Migration 0004 (alerts & escalation settings).
SCHEMA_0004_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0004_alert_settings.sql")
assert SCHEMA_0004_SQL_PATH.is_file(), f"expected {SCHEMA_0004_SQL_PATH}"
# Migration 0005 (approve monthly data).
SCHEMA_0005_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0005_monthly_approval.sql")
assert SCHEMA_0005_SQL_PATH.is_file(), f"expected {SCHEMA_0005_SQL_PATH}"
# Migration 0006 (E&S lifecycle per site).
SCHEMA_0006_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0006_site_lifecycle.sql")
assert SCHEMA_0006_SQL_PATH.is_file(), f"expected {SCHEMA_0006_SQL_PATH}"
# Migration 0007 (ESAP / ESMP action items).
SCHEMA_0007_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0007_site_actions.sql")
assert SCHEMA_0007_SQL_PATH.is_file(), f"expected {SCHEMA_0007_SQL_PATH}"
# Migration 0008 (files on lifecycle steps and actions).
SCHEMA_0008_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0008_attachments.sql")
assert SCHEMA_0008_SQL_PATH.is_file(), f"expected {SCHEMA_0008_SQL_PATH}"
# Migration 0009 (findings & risk register).
SCHEMA_0009_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0009_site_findings.sql")
assert SCHEMA_0009_SQL_PATH.is_file(), f"expected {SCHEMA_0009_SQL_PATH}"
# Migration 0010 (monitoring: inspections, data book, registers).
SCHEMA_0010_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0010_site_monitoring.sql")
assert SCHEMA_0010_SQL_PATH.is_file(), f"expected {SCHEMA_0010_SQL_PATH}"
# Migration 0011 (data book import & project details).
SCHEMA_0011_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0011_monitoring_import.sql")
assert SCHEMA_0011_SQL_PATH.is_file(), f"expected {SCHEMA_0011_SQL_PATH}"
# Migration 0012 (compliance branches & types).
SCHEMA_0012_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0012_compliance_branches.sql")
assert SCHEMA_0012_SQL_PATH.is_file(), f"expected {SCHEMA_0012_SQL_PATH}"
# Migration 0013 (ESG Data Portal).
SCHEMA_0013_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0013_data_portal.sql")
assert SCHEMA_0013_SQL_PATH.is_file(), f"expected {SCHEMA_0013_SQL_PATH}"
# Migration 0014 (monitoring & data portal parity with the earlier module).
SCHEMA_0014_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0014_monitoring_parity.sql")
assert SCHEMA_0014_SQL_PATH.is_file(), f"expected {SCHEMA_0014_SQL_PATH}"
# Migration 0015 (training and biannual monitoring per branch).
SCHEMA_0015_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0015_training_biannual.sql")
assert SCHEMA_0015_SQL_PATH.is_file(), f"expected {SCHEMA_0015_SQL_PATH}"
# Migration 0016 (compliance checklists per branch — seeded switched off).
SCHEMA_0016_SQL_PATH = SCHEMA_SQL_PATH.with_name(
    "SCHEMA_0016_compliance_checklists.sql"
)
assert SCHEMA_0016_SQL_PATH.is_file(), f"expected {SCHEMA_0016_SQL_PATH}"
# Migration 0017 (import log for the site meta data).
SCHEMA_0017_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0017_import_log.sql")
assert SCHEMA_0017_SQL_PATH.is_file(), f"expected {SCHEMA_0017_SQL_PATH}"
# Migration 0018 (AMR / BRSR reports).
SCHEMA_0018_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0018_reports.sql")
assert SCHEMA_0018_SQL_PATH.is_file(), f"expected {SCHEMA_0018_SQL_PATH}"
# Migration 0019 (investors and their sites).
SCHEMA_0019_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0019_investors.sql")
assert SCHEMA_0019_SQL_PATH.is_file(), f"expected {SCHEMA_0019_SQL_PATH}"
# Migration 0020 (inspection checklist master + site-wise changes).
SCHEMA_0020_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0020_inspection_checklist.sql")
assert SCHEMA_0020_SQL_PATH.is_file(), f"expected {SCHEMA_0020_SQL_PATH}"
# Migration 0021 (ESG access roles + monitoring.record).
SCHEMA_0021_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0021_access_roles.sql")
assert SCHEMA_0021_SQL_PATH.is_file(), f"expected {SCHEMA_0021_SQL_PATH}"
# Migration 0022 (SiteOps access snapshot on esg_users).
SCHEMA_0022_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0022_siteops_access.sql")
assert SCHEMA_0022_SQL_PATH.is_file(), f"expected {SCHEMA_0022_SQL_PATH}"
# Migration 0023 (a site can have more than one site type).
SCHEMA_0023_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0023_site_both_types.sql")
assert SCHEMA_0023_SQL_PATH.is_file(), f"expected {SCHEMA_0023_SQL_PATH}"
# Migration 0024 (ESG roles after the ESG team's organisation).
SCHEMA_0024_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0024_org_roles.sql")
assert SCHEMA_0024_SQL_PATH.is_file(), f"expected {SCHEMA_0024_SQL_PATH}"
# Migration 0025 (site team roles master).
SCHEMA_0025_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0025_team_roles.sql")
assert SCHEMA_0025_SQL_PATH.is_file(), f"expected {SCHEMA_0025_SQL_PATH}"
# Migration 0026 (company types, reference and custom documents).
SCHEMA_0026_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0026_company_docs.sql")
assert SCHEMA_0026_SQL_PATH.is_file(), f"expected {SCHEMA_0026_SQL_PATH}"
# Migration 0027 (escalation email logs).
SCHEMA_0027_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0027_email_alerts.sql")
assert SCHEMA_0027_SQL_PATH.is_file(), f"expected {SCHEMA_0027_SQL_PATH}"
# Migration 0028 (site.delete permission).
SCHEMA_0028_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0028_site_delete.sql")
assert SCHEMA_0028_SQL_PATH.is_file(), f"expected {SCHEMA_0028_SQL_PATH}"
# Migration 0029 (mark a document reviewed before accept / reject).
SCHEMA_0029_SQL_PATH = SCHEMA_SQL_PATH.with_name("SCHEMA_0029_document_checked.sql")
assert SCHEMA_0029_SQL_PATH.is_file(), f"expected {SCHEMA_0029_SQL_PATH}"

# Reference rows seeded by the migration itself (permission keys, the Admin role,
# Greenfield/Brownfield). Kept across tests instead of truncated, so every test
# sees what a freshly migrated database has. Tests must not mutate these rows.
SEEDED_REFERENCE_TABLES = (
    "access_permissions",
    "access_roles",
    "access_role_permissions",
    "site_types",
    "esg_monitoring_factors",
    "esg_monitoring_settings",
    # seeded by 0020; tests that change it put it back
    "esg_inspection_items",
    # seeded by 0025; tests that change it put it back
    "esg_team_roles",
    # seeded by 0026; tests that add types delete them again
    "esg_company_types",
)

# ASSUMPTION: these are the env var names app/core/config.py (Phase 3, doesn't
# exist yet) will read via pydantic-settings. Grounded in SPEC.md §4/§12 naming
# conventions but not spelled out verbatim anywhere in SPEC.md.
EA_PLATFORM_BASE_URL = "https://ea-platform.test/api/v1"
JWT_SECRET_KEY = "test-only-secret-do-not-reuse"
# ASSUMPTION-1b (SPEC.md §4): HS256 is the stated default absent a reason for RS256.
JWT_ALGORITHM = "HS256"

# SPEC.md §5.8a file-upload config — test-only values.
S3_BUCKET = "esg-test-bucket"
S3_MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MiB in tests, not the 200 MiB prod default
S3_PRESIGN_EXPIRES_SECONDS = "3600"

ph = PasswordHasher()


# ---------------------------------------------------------------------------
# Postgres container + schema
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def postgres_container():
    with PostgresContainer("postgres:16-alpine", driver=None) as pg:
        yield pg


@pytest.fixture(scope="session")
def db_url(postgres_container: PostgresContainer) -> str:
    """Plain `postgresql://` DSN, suitable for psycopg (sync, test-only)."""
    return postgres_container.get_connection_url()


# ---------------------------------------------------------------------------
# Object storage container — real S3-compatible storage for SPEC.md §5.8a.
# Mocking this away would test nothing real about the presigned-POST contract
# (content-length-range enforcement, actual bucket round-trip), same reasoning
# as using real Postgres instead of sqlite above. MinIO was tried first but
# its Docker images are no longer freely pullable without a login (confirmed
# via a direct `docker pull minio/minio` 404 and `docker pull quay.io/minio/minio`
# 401 this session — a real licensing-distribution change, not a mistake on
# this machine). LocalStack (S3 service only, for a fast, focused container)
# is the fallback — also freely pullable, confirmed the same session.
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def s3_container():
    with LocalStackContainer().with_services("s3") as ls:
        yield ls


@pytest.fixture(scope="session", autouse=True)
def apply_schema(db_url: str, s3_container: LocalStackContainer):
    """Apply SCHEMA.sql once per test session, create the test bucket, and
    export the env vars the app config layer reads."""
    with psycopg.connect(db_url, autocommit=True) as conn, conn.cursor() as cur:
        cur.execute(SCHEMA_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0002_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0003_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0004_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0005_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0006_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0007_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0008_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0009_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0010_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0011_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0012_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0013_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0014_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0015_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0016_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0017_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0018_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0019_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0020_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0021_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0022_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0023_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0024_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0025_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0026_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0027_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0028_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0029_SQL_PATH.read_text(encoding="utf-8"))

    os.environ["DATABASE_URL"] = db_url.replace(
        "postgresql://", "postgresql+asyncpg://"
    )
    os.environ["JWT_SECRET_KEY"] = JWT_SECRET_KEY
    os.environ["JWT_ALGORITHM"] = JWT_ALGORITHM
    os.environ["EA_PLATFORM_BASE_URL"] = EA_PLATFORM_BASE_URL
    # Env vars beat backend/.env in pydantic-settings: pin the shipped default so
    # a developer's local .env (auto-provision on) can't change test results.
    os.environ["ESG_AUTO_PROVISION_ADMIN"] = "false"

    s3_endpoint = s3_container.get_url()
    os.environ["S3_ENDPOINT_URL"] = s3_endpoint
    os.environ["S3_ACCESS_KEY_ID"] = "test"
    os.environ["S3_SECRET_ACCESS_KEY"] = "test"
    os.environ["S3_BUCKET"] = S3_BUCKET
    os.environ["S3_REGION"] = "us-east-1"
    os.environ["S3_PRESIGN_EXPIRES_SECONDS"] = S3_PRESIGN_EXPIRES_SECONDS
    os.environ["S3_MAX_UPLOAD_BYTES"] = str(S3_MAX_UPLOAD_BYTES)

    s3 = boto3.client(
        "s3",
        endpoint_url=s3_endpoint,
        aws_access_key_id="test",
        aws_secret_access_key="test",
        region_name="us-east-1",
    )
    s3.create_bucket(Bucket=S3_BUCKET)

    yield


@pytest.fixture(autouse=True)
def truncate_between_tests(apply_schema, db_url: str):
    """Guarantee each test starts against an empty-but-schema-applied database.
    Runs only as teardown so the *first* test sees the pristine, freshly-applied
    schema, and every test after it sees a wiped one.

    `session_replication_role = replica` brackets the TRUNCATE: Phase 4
    adversarial review found plain TRUNCATE could erase the entire
    `audit_trail` with no error (the row-level immutability triggers don't
    fire on TRUNCATE), so SCHEMA.sql now has a statement-level trigger
    blocking it. But excluding `audit_trail` from the truncate LIST alone
    isn't enough — CASCADE still tries to truncate it anyway, because it has
    FKs pointing at esg_users/org_entities/org_depots, which ARE in the list,
    and the (now-blocked) cascade broke cleanup for every other table too.
    `session_replication_role = replica` is the standard Postgres mechanism
    for trusted maintenance connections to bypass trigger firing (including
    cascade-induced ones) for exactly this kind of bulk reset — the `esg`
    role is the Postgres bootstrap superuser in this throwaway test
    container, so it may set this; the app's own runtime connection never
    does, so production immutability is unaffected. Scoped to one statement
    via a transaction, reset immediately after."""
    yield
    with psycopg.connect(db_url, autocommit=False) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT string_agg(quote_ident(tablename), ', ') "
            "FROM pg_tables WHERE schemaname = 'public' "
            "AND NOT (tablename = ANY(%s))",
            (list(SEEDED_REFERENCE_TABLES),),
        )
        (tables,) = cur.fetchone()
        if tables:
            cur.execute("SET session_replication_role = replica")
            cur.execute(f"TRUNCATE TABLE {tables} RESTART IDENTITY CASCADE")
            cur.execute("SET session_replication_role = origin")
        conn.commit()


@pytest.fixture
def db_conn(apply_schema, db_url: str):
    """Fresh synchronous connection per test, autocommit (so what a seeded test
    writes is immediately visible to the ASGI app's own asyncpg connections)."""
    conn = psycopg.connect(db_url, autocommit=True)
    yield conn
    conn.close()


# ---------------------------------------------------------------------------
# Seed helpers (raw SQL — deliberately bypass any `app.*` code; these exist to
# put fixture data in the DB *before* exercising the API under test, not to
# exercise app logic themselves)
# ---------------------------------------------------------------------------


def seed_org_entity(db_conn, display_ref: str, name: str | None = None) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO org_entities (display_ref, name, short_name) "
            "VALUES (%s, %s, %s) RETURNING id",
            (display_ref, name or display_ref, (name or display_ref)[:10]),
        )
        return cur.fetchone()[0]


def seed_org_depot(
    db_conn, entity_id: uuid.UUID, display_ref: str, name: str | None = None
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO org_depots (entity_id, display_ref, name) "
            "VALUES (%s, %s, %s) RETURNING id",
            (str(entity_id), display_ref, name or display_ref),
        )
        return cur.fetchone()[0]


def seed_user(
    db_conn,
    username: str,
    password: str = "Str0ngPassw0rd!",
    display_name: str | None = None,
    active: bool = True,
) -> uuid.UUID:
    pw_hash = ph.hash(password)
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO esg_users (username, password_hash, display_name, active) "
            "VALUES (%s, %s, %s, %s) RETURNING id",
            (username, pw_hash, display_name or username, active),
        )
        return cur.fetchone()[0]


def seed_role(
    db_conn,
    user_id: uuid.UUID,
    role: str,
    granted_by_user_id: uuid.UUID | None = None,
    entity_scope: uuid.UUID | None = None,
) -> None:
    granted_by = (
        granted_by_user_id or user_id
    )  # self-grant is a valid FK target (bootstrap)
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_roles (user_id, role, entity_scope, granted_by_user_id) "
            "VALUES (%s, %s, %s, %s)",
            (
                str(user_id),
                role,
                str(entity_scope) if entity_scope else None,
                str(granted_by),
            ),
        )


def seed_compliance_type(
    db_conn,
    key: str,
    lead_days: int = 60,
    category: str = "permit",
    label: str | None = None,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO compliance_types (key, label, category, lead_days) "
            "VALUES (%s, %s, %s, %s) RETURNING id",
            (key, label or key, category, lead_days),
        )
        return cur.fetchone()[0]


def seed_compliance_record(
    db_conn,
    type_id: uuid.UUID,
    entity_id: uuid.UUID,
    owner_user_id: uuid.UUID,
    expiry_date: date | None,
    display_ref: str | None = None,
    withheld_external: bool = False,
    depot_id: uuid.UUID | None = None,
    issue_date: date | None = None,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO compliance_records "
            "(display_ref, type_id, entity_id, depot_id, authority, ref_no, issue_date, "
            " expiry_date, owner_user_id, withheld_external) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (
                display_ref,
                str(type_id),
                str(entity_id),
                str(depot_id) if depot_id else None,
                "Test Authority",
                "REF-" + uuid.uuid4().hex[:8],
                issue_date or date(2020, 1, 1),
                expiry_date,
                str(owner_user_id),
                withheld_external,
            ),
        )
        return cur.fetchone()[0]


def seed_audit(
    db_conn, entity_id: uuid.UUID, kind: str = "internal", title: str = "Test Audit"
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO audits (kind, title, entity_id, auditor_name, scheduled_on) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING id",
            (kind, title, str(entity_id), "Test Auditor", date(2026, 1, 1)),
        )
        return cur.fetchone()[0]


def seed_audit_finding(
    db_conn,
    audit_id: uuid.UUID,
    result: str = "nc",
    remarks: str | None = "non-conformance detail",
    clause: str = "4.1",
    area: str = "General",
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO audit_findings (audit_id, clause, area, result, remarks) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING id",
            (str(audit_id), clause, area, result, remarks),
        )
        return cur.fetchone()[0]


def seed_monitoring_param(
    db_conn,
    key: str,
    limit_value: float | None,
    category: str = "air",
    unit: str = "ug/m3",
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO monitoring_params (key, label, unit, limit_value, category) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING id",
            (key, key.upper(), unit, limit_value, category),
        )
        return cur.fetchone()[0]


def seed_monitoring_reading(
    db_conn,
    param_id: uuid.UUID,
    entity_id: uuid.UUID,
    depot_id: uuid.UUID,
    entered_by_user_id: uuid.UUID,
    period: str,
    value: float,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO monitoring_readings "
            "(param_id, entity_id, depot_id, period, value, entered_by_user_id) "
            "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
            (
                str(param_id),
                str(entity_id),
                str(depot_id),
                period,
                value,
                str(entered_by_user_id),
            ),
        )
        return cur.fetchone()[0]


def seed_indicator_definition(
    db_conn,
    code: str,
    name: str,
    scope: str | None,
    maps_to: list[str] | None = None,
    ghg_factor_key: str | None = None,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO indicator_definitions (code, name, unit, scope, maps_to, ghg_factor_key) "
            "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
            (code, name, "unit", scope, maps_to or [], ghg_factor_key),
        )
        return cur.fetchone()[0]


def seed_indicator_value(
    db_conn,
    project_id: uuid.UUID,
    site_id: uuid.UUID,
    period: str,
    responsible_user_id: uuid.UUID,
    status: str = "draft",
    reviewer_user_id: uuid.UUID | None = None,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO indicator_values "
            "(project_id, site_id, period, status, responsible_user_id, reviewer_user_id) "
            "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
            (
                str(project_id),
                str(site_id),
                period,
                status,
                str(responsible_user_id),
                str(reviewer_user_id) if reviewer_user_id else None,
            ),
        )
        return cur.fetchone()[0]


def seed_indicator_value_entry(
    db_conn, indicator_value_id: uuid.UUID, indicator_id: uuid.UUID, actual: float
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO indicator_value_entries (indicator_value_id, indicator_id, actual) "
            "VALUES (%s, %s, %s) RETURNING id",
            (str(indicator_value_id), str(indicator_id), actual),
        )
        return cur.fetchone()[0]


def seed_ghg_factor(
    db_conn,
    key: str,
    scope: int,
    factor: float,
    factor_source: str = "CEA Baseline v19",
    label: str | None = None,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO ghg_emission_factors (key, scope, label, unit, factor, factor_source) "
            "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
            (key, scope, label or key, "kgCO2e/unit", factor, factor_source),
        )
        return cur.fetchone()[0]


def seed_audit_trail_row(
    db_conn,
    actor_user_id: uuid.UUID,
    actor_username: str,
    actor_role: str,
    record_type: str,
    record_id: uuid.UUID,
    action: str = "submit",
    reason: str | None = None,
) -> uuid.UUID:
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO audit_trail "
            "(actor_user_id, actor_username, actor_role, record_type, record_id, action, reason) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
            (
                str(actor_user_id),
                actor_username,
                actor_role,
                record_type,
                str(record_id),
                action,
                reason,
            ),
        )
        return cur.fetchone()[0]


# ---------------------------------------------------------------------------
# App client — lazy import so a missing `app` package errors per-test, not at
# collection time for the whole module.
# ---------------------------------------------------------------------------


@pytest_asyncio.fixture
async def async_client(apply_schema):
    """httpx AsyncClient wired directly to the ASGI app via ASGITransport — no
    real network socket, matches rule 5's "use httpx ASGITransport" convention.
    `from app.main import app` is expected to raise ModuleNotFoundError until
    Phase 3 writes app/main.py; that failure surfaces as this fixture's own
    setup error on every test that requests it, rather than a collection-time
    failure for the whole file (the import happens here, not at module scope)."""
    from app.main import app

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        yield client


# ---------------------------------------------------------------------------
# ea-platform spy — patches httpx.AsyncClient.get narrowly (only for URLs under
# EA_PLATFORM_BASE_URL), passing everything else through untouched so the same
# patch doesn't also intercept our own in-process ASGI test traffic.
# ---------------------------------------------------------------------------


@pytest.fixture
def ea_platform_spy(monkeypatch):
    spy = AsyncMock(
        return_value=httpx.Response(
            200, json={"email": "priya.nair@transvolt.in", "full_name": "Priya Nair"}
        )
    )
    original_get = httpx.AsyncClient.get

    async def patched_get(self, url, *args: Any, **kwargs: Any):
        if EA_PLATFORM_BASE_URL in str(url):
            return await spy(url, *args, **kwargs)
        return await original_get(self, url, *args, **kwargs)

    monkeypatch.setattr(httpx.AsyncClient, "get", patched_get)
    return spy


# ---------------------------------------------------------------------------
# Misc test helpers
# ---------------------------------------------------------------------------


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def iso_period(dt: date) -> str:
    return dt.strftime("%Y-%m")
