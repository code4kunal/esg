"""SPEC.md §5.8a — presigned S3-compatible file uploads. Presigned POST (not
PUT) deliberately: S3's `content-length-range` condition is enforced by the
object store itself, so an oversized upload is rejected before the backend
would ever see it either way — the backend process never touches the file's
bytes in any upload scenario, this just makes the size cap real instead of
documentation.
"""

from __future__ import annotations

import re
import uuid

import boto3

from app.core.config import get_settings

_UNSAFE_FILENAME_CHARS = re.compile(r"[^A-Za-z0-9._-]")


def _s3_client(internal: bool = False):
    """internal=True: for the backend's own calls (head_object), which may need
    a different address than the browser-facing presigned URLs."""
    settings = get_settings()
    endpoint = (
        settings.S3_INTERNAL_ENDPOINT_URL or settings.S3_ENDPOINT_URL
        if internal
        else settings.S3_ENDPOINT_URL
    )
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=settings.S3_ACCESS_KEY_ID,
        aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
        region_name=settings.S3_REGION,
    )


def _safe_filename(filename: str) -> str:
    """Keep only the basename (strip any directory components the client
    sent, e.g. `../../etc/passwd` -> `passwd`) and replace anything that
    isn't alphanumeric/dot/dash/underscore. This is defense in depth — the
    object key itself is always prefixed with a server-generated uuid4 below,
    so even an adversarial filename can't collide with or escape into another
    upload's key."""
    basename = filename.replace("\\", "/").rsplit("/", 1)[-1]
    cleaned = _UNSAFE_FILENAME_CHARS.sub("_", basename).lstrip(".")
    return cleaned or "file"


def build_file_key(filename: str) -> str:
    return f"{uuid.uuid4()}/{_safe_filename(filename)}"


def presign_upload(filename: str, content_type: str) -> dict:
    settings = get_settings()
    file_key = build_file_key(filename)
    client = _s3_client()
    presigned = client.generate_presigned_post(
        Bucket=settings.S3_BUCKET,
        Key=file_key,
        Fields={"Content-Type": content_type},
        Conditions=[
            {"Content-Type": content_type},
            ["content-length-range", 1, settings.S3_MAX_UPLOAD_BYTES],
        ],
        ExpiresIn=settings.S3_PRESIGN_EXPIRES_SECONDS,
    )
    return {
        "upload_url": presigned["url"],
        "fields": presigned["fields"],
        "file_key": file_key,
        "expires_in": settings.S3_PRESIGN_EXPIRES_SECONDS,
        "max_bytes": settings.S3_MAX_UPLOAD_BYTES,
    }


def presign_download(file_key: str) -> dict:
    settings = get_settings()
    client = _s3_client()
    url = client.generate_presigned_url(
        "get_object",
        Params={"Bucket": settings.S3_BUCKET, "Key": file_key},
        ExpiresIn=settings.S3_PRESIGN_EXPIRES_SECONDS,
    )
    return {"download_url": url, "expires_in": settings.S3_PRESIGN_EXPIRES_SECONDS}


# A key minted by build_file_key: "<uuid4>/<safe filename>".
_FILE_KEY = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/[A-Za-z0-9._-]+$"
)


def is_file_key(file_key: str) -> bool:
    return bool(_FILE_KEY.match(file_key))


def object_exists(file_key: str) -> bool:
    """True once the browser has finished the presigned POST for this key."""
    from botocore.exceptions import BotoCoreError, ClientError
    from fastapi import HTTPException, status

    try:
        _s3_client(internal=True).head_object(Bucket=get_settings().S3_BUCKET, Key=file_key)
        return True
    except ClientError:
        return False
    except BotoCoreError as e:  # storage unreachable: a clear 503, not a bare 500
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "file storage is not reachable — try again later"
        ) from e


def require_uploaded(file_key: str | None) -> str | None:
    """For record writes that attach a file: the key must be one we minted and
    the file must be in the bucket. Raises 422 otherwise. None passes through."""
    from fastapi import HTTPException, status

    if file_key is None:
        return None
    if not is_file_key(file_key):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid file key")
    if not object_exists(file_key):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "the file was not uploaded — try again",
        )
    return file_key
