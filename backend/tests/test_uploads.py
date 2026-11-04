"""SPEC.md §5.8a — presigned file uploads (S3-compatible). AC-15 through
AC-18. Real object storage (LocalStack's S3 service), not a mocked S3
client — see conftest.py's `s3_container` fixture docstring for why.

Environment note (verified this session, not assumed): MinIO's Docker images
are no longer freely pullable (licensing change). LocalStack's S3 service is
used instead, but its Community Edition does NOT enforce the
`content-length-range` condition on presigned POST uploads — a live
oversized-upload attempt against it returns 204 (accepted), where real AWS S3
and MinIO would return 400 (rejected). This was confirmed directly: an
earlier version of `test_ac16` asserted the live rejection and failed with
exactly that 204. AC-16 below tests the thing the backend actually controls —
that the signed policy carries the correct condition — rather than a
third-party test substitute's incomplete conformance to the S3 POST policy
spec. The live-rejection behavior is accurate for the real deployment targets
(AWS S3, MinIO); it's specifically LocalStack CE's mock that's permissive.
"""

from __future__ import annotations

import base64
import json
import os

import boto3
import pytest
from conftest import S3_BUCKET, S3_MAX_UPLOAD_BYTES, auth_headers, seed_role, seed_user
from httpx import AsyncClient


async def _login(async_client, username: str, password: str) -> str:
    resp = await async_client.post(
        "/api/v1/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200
    return resp.json()["token"]


async def _admin_token(async_client, db_conn, username: str) -> str:
    user_id = seed_user(db_conn, username, password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "admin")
    return await _login(async_client, username, "Str0ngPassw0rd!")


def _s3_client():
    return boto3.client(
        "s3",
        endpoint_url=os.environ["S3_ENDPOINT_URL"],
        aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
        region_name=os.environ["S3_REGION"],
    )


@pytest.mark.asyncio
async def test_ac15_presign_then_direct_upload_lands_object_in_bucket(
    async_client, db_conn
):
    token = await _admin_token(async_client, db_conn, "upload.presigner")

    presign_resp = await async_client.post(
        "/api/v1/uploads/presign",
        headers=auth_headers(token),
        json={"filename": "vendor-agreement.pdf", "content_type": "application/pdf"},
    )
    assert presign_resp.status_code == 200
    body = presign_resp.json()
    assert "upload_url" in body
    assert "fields" in body
    assert "file_key" in body
    file_key = body["file_key"]

    # Step 2 of the flow (SPEC.md §5.8a): client uploads DIRECTLY to the
    # presigned URL over a real network connection, never through the ASGI
    # backend — this is the "backend never touched these bytes" proof.
    file_bytes = b"%PDF-1.4 fake pdf bytes"
    async with AsyncClient() as direct:
        upload_resp = await direct.post(
            body["upload_url"],
            data=body["fields"],
            files={"file": ("vendor-agreement.pdf", file_bytes)},
        )
    assert upload_resp.status_code in (200, 201, 204), upload_resp.text

    s3 = _s3_client()
    head = s3.head_object(Bucket=S3_BUCKET, Key=file_key)
    assert head["ContentLength"] == len(file_bytes)


@pytest.mark.asyncio
async def test_presign_upload_writes_one_audit_trail_row(async_client, db_conn):
    """Round-2 review LOW finding: POST /uploads/presign minted an upload
    capability (a presigned POST good for S3_PRESIGN_EXPIRES_SECONDS) with
    zero audit_trail row — silent per SPEC.md §6's audit coverage binding."""
    token = await _admin_token(async_client, db_conn, "upload.audited")

    with db_conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM audit_trail WHERE record_type = 'uploads'")
        (count_before,) = cur.fetchone()

    presign_resp = await async_client.post(
        "/api/v1/uploads/presign",
        headers=auth_headers(token),
        json={"filename": "agreement.pdf", "content_type": "application/pdf"},
    )
    assert presign_resp.status_code == 200
    file_key = presign_resp.json()["file_key"]
    record_id = file_key.split("/", 1)[0]

    with db_conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM audit_trail WHERE record_type = 'uploads'")
        (count_after,) = cur.fetchone()
        cur.execute(
            "SELECT action FROM audit_trail WHERE record_type = 'uploads' "
            "AND record_id = %s",
            (record_id,),
        )
        row = cur.fetchone()
    assert count_after == count_before + 1
    assert row is not None
    assert row[0] == "create"


@pytest.mark.asyncio
async def test_ac16_presigned_policy_carries_content_length_range_condition(
    async_client, db_conn
):
    """AC-16 (revised scope — see module docstring): the backend's
    responsibility is to correctly SIGN a content-length-range condition into
    the presigned POST policy. This decodes the actual policy document
    (base64 JSON, per boto3's generate_presigned_post contract — verified
    directly this session, not assumed) and asserts the exact condition is
    present with the configured bounds. Whether a given object-store
    implementation then enforces that signed condition is a property of that
    store, not of this backend — AWS S3 and MinIO do; LocalStack CE's S3 mock
    does not (confirmed above)."""
    token = await _admin_token(async_client, db_conn, "upload.sizecap")

    presign_resp = await async_client.post(
        "/api/v1/uploads/presign",
        headers=auth_headers(token),
        json={"filename": "huge.pdf", "content_type": "application/pdf"},
    )
    body = presign_resp.json()
    assert body["max_bytes"] == S3_MAX_UPLOAD_BYTES

    policy = json.loads(base64.b64decode(body["fields"]["policy"]))
    conditions = policy["conditions"]
    assert ["content-length-range", 1, S3_MAX_UPLOAD_BYTES] in conditions, (
        f"expected a content-length-range condition capping at {S3_MAX_UPLOAD_BYTES} "
        f"bytes in the signed policy, got conditions={conditions!r}"
    )


@pytest.mark.asyncio
async def test_ac17_presign_download_retrieves_previously_uploaded_bytes(
    async_client, db_conn
):
    token = await _admin_token(async_client, db_conn, "upload.downloader")

    presign_resp = await async_client.post(
        "/api/v1/uploads/presign",
        headers=auth_headers(token),
        json={"filename": "policy.pdf", "content_type": "application/pdf"},
    )
    body = presign_resp.json()
    file_key = body["file_key"]

    original_bytes = b"%PDF-1.4 policy document contents"
    async with AsyncClient() as direct:
        await direct.post(
            body["upload_url"],
            data=body["fields"],
            files={"file": ("policy.pdf", original_bytes)},
        )

    download_resp = await async_client.get(
        f"/api/v1/uploads/{file_key}/presign-download",
        headers=auth_headers(token),
    )
    assert download_resp.status_code == 200
    download_url = download_resp.json()["download_url"]

    async with AsyncClient() as direct:
        fetched = await direct.get(download_url)
    assert fetched.status_code == 200
    assert fetched.content == original_bytes


@pytest.mark.asyncio
async def test_ac18_path_traversal_filename_does_not_escape_the_key_prefix(
    async_client, db_conn
):
    token = await _admin_token(async_client, db_conn, "upload.traversal")

    resp = await async_client.post(
        "/api/v1/uploads/presign",
        headers=auth_headers(token),
        json={
            "filename": "../../../etc/passwd",
            "content_type": "application/octet-stream",
        },
    )
    assert resp.status_code == 200
    file_key = resp.json()["file_key"]
    assert ".." not in file_key
    assert not file_key.startswith("/")
