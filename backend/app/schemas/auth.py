from __future__ import annotations

from pydantic import BaseModel


class LoginRequest(BaseModel):
    username: str
    password: str


class MicrosoftExchangeRequest(BaseModel):
    ea_platform_token: str


class TokenResponse(BaseModel):
    token: str


class WhoamiResponse(BaseModel):
    username: str
    display_name: str
    role: str
    permissions: list[str] = []
