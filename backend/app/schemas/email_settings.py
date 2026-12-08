"""Escalation email settings (Setup → Alerts & escalation → Email).
JSON is camelCase. There is no mailbox here: email is sent by the SiteOps
email engine (services/mailer.py), so ESG holds no SMTP password."""

from __future__ import annotations

from typing import Annotated

from pydantic import StringConstraints, field_validator, model_validator

from app.schemas.site_setup import CamelModel

# A plain address check (no extra dependency): one @, a dot in the domain, no spaces.
EmailStr = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        max_length=254,
        pattern=r"^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$",
    ),
]


class EmailSettingsBase(CamelModel):
    # Master switch: off → the daily job computes but sends nothing.
    enabled: bool = False
    # Test mode: every email goes to test_address only (subject says who it
    # was for). Nothing is marked as sent, so going live later sends for real.
    test_mode: bool = True
    test_address: EmailStr | None = None

    # Copy the task's owner when their task escalates to someone else.
    copy_owner: bool = True

    @field_validator("test_address", mode="before")
    @classmethod
    def _blank_is_none(cls, v):
        return None if isinstance(v, str) and not v.strip() else v


class EmailSettingsIn(EmailSettingsBase):
    @model_validator(mode="after")
    def _complete_when_on(self) -> EmailSettingsIn:
        if self.enabled and self.test_mode and not self.test_address:
            raise ValueError(
                "to switch email on in test mode, fill in the test address"
            )
        return self


class TestEmailIn(CamelModel):
    to: EmailStr
