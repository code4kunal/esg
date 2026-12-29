"""App configuration (SPEC.md §4, §5.8a) — pydantic-settings reads these env vars.

Exact names are pinned by SPEC.md and mirrored by backend/tests/conftest.py:
DATABASE_URL, JWT_SECRET_KEY, JWT_ALGORITHM, EA_PLATFORM_BASE_URL, CORS_ORIGINS,
S3_ENDPOINT_URL, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION,
S3_PRESIGN_EXPIRES_SECONDS, S3_MAX_UPLOAD_BYTES.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    DATABASE_URL: str
    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    EA_PLATFORM_BASE_URL: str
    CORS_ORIGINS: str = "http://localhost:3000"

    # Plan decision (2026-11-18): anyone given ESG access in SiteOps is an ESG
    # Admin in Phase 1. When true, /auth/microsoft/exchange creates the ESG
    # account (Admin) on first sign-in instead of returning 404. Off by default:
    # SiteOps does not yet expose an "ESG access" flag, so turning this on lets
    # ANY SiteOps user in — keep it for local/dev until that flag exists.
    ESG_AUTO_PROVISION_ADMIN: bool = False

    # SiteOps service-to-service key (same as cleaning-service). Used to push
    # ESG's permission list to SiteOps on startup
    # (POST /access-control/permissions/sync). Unset = no sync (local/tests).
    SERVICE_API_KEY: str | None = None
    SERVICE_API_KEY_HEADER: str = "X-Service-Key"

    # SPEC.md §5.8a — presigned S3-compatible uploads. S3_ENDPOINT_URL unset
    # means real AWS; set it to point at LocalStack/MinIO otherwise.
    # S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY are OPTIONAL and default to None —
    # when unset, boto3 falls back to its standard credential chain (shared
    # ~/.aws/credentials, environment variables, or an IAM role), which is the
    # correct behavior for real AWS (never store/pass a long-lived secret
    # through this app's own config when the ambient environment already has
    # one). Tests and LocalStack set these explicitly since there's no
    # "ambient AWS CLI" inside a CI/test container.
    S3_ENDPOINT_URL: str | None = None
    # Address the BACKEND uses for its own S3 calls (checking an upload landed).
    # Presigned URLs keep S3_ENDPOINT_URL because the browser must reach them;
    # in Docker the backend reaches LocalStack at http://localstack:4566.
    # Unset = same as S3_ENDPOINT_URL (tests, production S3).
    S3_INTERNAL_ENDPOINT_URL: str | None = None
    S3_BUCKET: str
    S3_ACCESS_KEY_ID: str | None = None
    S3_SECRET_ACCESS_KEY: str | None = None
    S3_REGION: str = "us-east-1"
    S3_PRESIGN_EXPIRES_SECONDS: int = 3600
    S3_MAX_UPLOAD_BYTES: int = 200 * 1024 * 1024  # 200 MiB

    # Escalation email is sent by the SiteOps email engine with the service
    # key above (EA_PLATFORM_BASE_URL + /notifications/internal/events), so
    # ESG keeps no mailbox password.
    # Links in the emails point here.
    ESG_APP_URL: str = "https://esg.transvolt.in"
    # Send the escalation emails every day at 09:00 IST from inside the backend
    # (services/daily_escalations.py). On in production only.
    ESG_ESCALATION_TIMER: bool = False

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
