from __future__ import annotations

import uuid

from pydantic import BaseModel

from app.core.enums import EsgRole


class CreateUserRequest(BaseModel):
    username: str
    password: str
    display_name: str
    role: EsgRole
    entity_scope: uuid.UUID | None = None


class UpdateUserRequest(BaseModel):
    role: EsgRole | None = None
    entity_scope: uuid.UUID | None = None
    active: bool | None = None
    password: str | None = None
