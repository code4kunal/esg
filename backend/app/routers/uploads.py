"""SPEC.md §5.8a — presigned file uploads. AC-15 through AC-18.

Role check is deliberately loose here (any authenticated caller, via
`require_roles()` with no args) — this endpoint doesn't know which domain
(vendor document, policy version, ...) the upload is for, so it can't apply
a domain-specific role gate. The actual access control happens where the
resulting `file_key` gets attached to a real record: `POST
/vendors/{id}/documents` and `POST /policies/{id}/versions` already require
their own contributor roles."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Principal, require_roles
from app.db.session import get_db
from app.schemas.uploads import (
    PresignDownloadResponse,
    PresignUploadRequest,
    PresignUploadResponse,
)
from app.services.audit_log import write_audit_trail
from app.services.storage import presign_download, presign_upload

router = APIRouter(prefix="/uploads", tags=["uploads"])


@router.post("/presign", response_model=PresignUploadResponse)
async def presign_upload_endpoint(
    body: PresignUploadRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
    principal: Annotated[Principal, Depends(require_roles())],
):
    result = presign_upload(body.filename, body.content_type)
    # Phase 4 LOW finding: minting an upload capability (a presigned POST
    # good for S3_PRESIGN_EXPIRES_SECONDS, scoped to a server-generated key)
    # is itself a security-relevant action per SPEC.md §6's audit coverage
    # binding — previously silent. The file_key's uuid4 prefix (build_file_key
    # in app/services/storage.py) doubles as the audit_trail record_id; no
    # separate uploads table exists in this phase.
    await write_audit_trail(
        session,
        principal=principal,
        record_type="uploads",
        record_id=uuid.UUID(result["file_key"].split("/", 1)[0]),
        action="create",
    )
    await session.commit()
    return result


@router.get("/{file_key:path}/presign-download", response_model=PresignDownloadResponse)
async def presign_download_endpoint(
    file_key: str,
    principal: Annotated[Principal, Depends(require_roles())],
):
    return presign_download(file_key)
