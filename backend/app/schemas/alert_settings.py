"""Alerts & escalation settings (plan Setup master 7, Phase 3.4).
JSON is camelCase to match src/lib/esg-alerts.ts."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.site_setup import CamelModel

# Who an escalation level goes to: the task's owner, a role on the site's team,
# or the ESG Admin (Phase 1: the ESG lead is an Admin).
EscalateTo = Literal["owner", "site_manager", "project_manager", "hse", "esg", "legal", "admin"]


class EscalationLevel(CamelModel):
    days_overdue: int = Field(ge=1, le=365)
    escalate_to: EscalateTo


class AlertSettings(CamelModel):
    # A compliance that is needed but never uploaded is overdue this many days
    # after it became needed (site added to ESG, or its COD date).
    missing_grace_days: int = Field(default=30, ge=0, le=365)
    # A rejected upload must be replaced within this many days of the rejection.
    rejected_grace_days: int = Field(default=7, ge=0, le=365)
    # An upload should be verified within this many days.
    review_sla_days: int = Field(default=3, ge=0, le=365)
    # Monthly data for a month is due on this day of the following month.
    monthly_due_day: int = Field(default=10, ge=1, le=28)
    # Remind this many days before the monthly due date.
    monthly_reminder_days: int = Field(default=5, ge=0, le=27)
    # Maker-checker is always enforced since 2026-12-07 (see
    # routers.alert_settings.block_self_approval). Kept, always true, so
    # settings saved earlier and older clients still validate.
    block_self_approval: bool = True

    @field_validator("block_self_approval", mode="after")
    @classmethod
    def _always_block(cls, _v: bool) -> bool:
        return True
    # BRD two-step review (Reviewer → Approver) for monthly data. Off: one
    # step (submitted → approved), as agreed for Phase 1 on 2026-11-25.
    two_step_review: bool = False
    levels: list[EscalationLevel] = Field(
        default_factory=lambda: [
            EscalationLevel(days_overdue=1, escalate_to="owner"),
            EscalationLevel(days_overdue=3, escalate_to="site_manager"),
            EscalationLevel(days_overdue=7, escalate_to="esg"),
            EscalationLevel(days_overdue=10, escalate_to="admin"),
        ],
        min_length=1,
        max_length=6,
    )

    @model_validator(mode="after")
    def _levels_increase(self) -> AlertSettings:
        days = [lv.days_overdue for lv in self.levels]
        if any(b <= a for a, b in zip(days, days[1:])):
            raise ValueError("escalation levels must have increasing days overdue")
        return self
