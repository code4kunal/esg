from __future__ import annotations

from datetime import date

from pydantic import BaseModel

from app.core.enums import VendorCategory, VendorDocStatus


class VendorCreate(BaseModel):
    display_ref: str | None = None
    name: str
    category: VendorCategory
    contract_end: date | None = None


class VendorDocumentCreate(BaseModel):
    name: str
    section: str
    file_url: str | None = None


class VendorDocumentUpdate(BaseModel):
    status: VendorDocStatus | None = None
    note: str | None = None
    file_url: str | None = None
