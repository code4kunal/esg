from __future__ import annotations

from pydantic import BaseModel


class PresignUploadRequest(BaseModel):
    filename: str
    content_type: str


class PresignUploadResponse(BaseModel):
    upload_url: str
    fields: dict[str, str]
    file_key: str
    expires_in: int
    max_bytes: int


class PresignDownloadResponse(BaseModel):
    download_url: str
    expires_in: int
