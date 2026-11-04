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
    S3_BUCKET: str
    S3_ACCESS_KEY_ID: str | None = None
    S3_SECRET_ACCESS_KEY: str | None = None
    S3_REGION: str = "us-east-1"
    S3_PRESIGN_EXPIRES_SECONDS: int = 3600
    S3_MAX_UPLOAD_BYTES: int = 200 * 1024 * 1024  # 200 MiB

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
