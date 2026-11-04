"""SPEC.md §5.10 / §2 bug #1 — GHG calc. The ONLY numbers this reads are a
live `ghg_emission_factors.factor` join at request time; there is no
hardcoded factor anywhere in this file (that hardcoded-0.82 bug is exactly
what AC-10/AC-11 guard against).

Join: strictly `indicator_definitions.ghg_factor_key -> ghg_emission_factors.key`
— the explicit FK SCHEMA.sql added specifically to remove by-name/by-scope
inference ambiguity (SPEC.md §5.10). An indicator with `ghg_factor_key IS
NULL` (SCHEMA.sql: "NULL for indicators with no GHG formula") contributes
nothing — never inferred by scope. Phase 4 adversarial review found an
earlier by-scope fallback here: with the realistic configuration SPEC.md's
own formula requires (both a grid AND a solar scope-2 factor present), a
grid indicator with no explicit key matched nothing (scope2 silently 0), and
a scope-2 indicator legitimately marked "no GHG formula" could get a factor
invented for it if it happened to be the only scope-2 factor active. Both
are fixed by removing the fallback outright, not by bounding it tighter —
a fallback only the test suite's seed gap could reach meant the shipped path
was untested and the tested path was forbidden by the spec and this file's
own module docstring.

Only `approved` indicator_values feed this calculation — an unapproved
number (still in Draft/Submitted/Reviewed/Returned) has not cleared the
review workflow SPEC.md §5.7 exists to enforce and must never enter a
lender-facing GHG ledger (docs/02-low-level-design.md §5 already documented
this; the join below was missing the status filter, fixed here).

Formula (SPEC.md §5.10, applied literally):
  scope1 = Σ(qty * factor) over scope-1 indicators
  scope2 = Σ(grid qty * factor) - Σ(solar qty * factor)
  scope3 = Σ(qty * factor) over scope-3 indicators
  net    = scope1 + scope2 + scope3   (scope2 already nets out solar once —
           the previous version subtracted it a second time here, a bug
           Phase 4 review also caught)

"solar" is identified by `ghg_emission_factors.key == 'solar'` — a judgment
call, since SPEC.md never pins the exact key string; untested by the suite
(no test seeds a solar factor), flagged in the implementation report.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def compute_ghg(
    session: AsyncSession, *, entity_id: uuid.UUID | None, period: str
) -> dict:
    factor_rows = (
        (
            await session.execute(
                text("SELECT key, scope, factor FROM ghg_emission_factors WHERE active")
            )
        )
        .mappings()
        .all()
    )
    factor_by_key = {r["key"]: r for r in factor_rows}

    indicator_rows = (
        (
            await session.execute(
                text(
                    "SELECT id, ghg_factor_key FROM indicator_definitions "
                    "WHERE active AND ghg_factor_key IS NOT NULL"
                )
            )
        )
        .mappings()
        .all()
    )

    # Strict join only — an indicator whose ghg_factor_key doesn't match any
    # active factor contributes nothing, same as one with no key at all.
    indicator_factor: dict[uuid.UUID, dict] = {
        ind["id"]: factor_by_key[ind["ghg_factor_key"]]
        for ind in indicator_rows
        if ind["ghg_factor_key"] in factor_by_key
    }

    scope1 = Decimal(0)
    scope2_gross = Decimal(0)
    scope3 = Decimal(0)
    solar = Decimal(0)

    if indicator_factor:
        query = (
            "SELECT ive.indicator_id, ive.actual FROM indicator_value_entries ive "
            "JOIN indicator_values iv ON iv.id = ive.indicator_value_id "
            "WHERE iv.period = :period AND iv.deleted_at IS NULL "
            "AND iv.status = 'approved' "
            "AND ive.indicator_id = ANY(:indicator_ids)"
        )
        params: dict = {
            "period": period,
            "indicator_ids": list(indicator_factor.keys()),
        }
        if entity_id is not None:
            query += " AND iv.project_id = :entity_id"
            params["entity_id"] = entity_id

        entry_rows = (await session.execute(text(query), params)).mappings().all()

        for entry in entry_rows:
            factor_row = indicator_factor[entry["indicator_id"]]
            actual = entry["actual"] if entry["actual"] is not None else Decimal(0)
            emission = actual * factor_row["factor"]
            if factor_row["key"] == "solar":
                solar += emission
                continue
            if factor_row["scope"] == 1:
                scope1 += emission
            elif factor_row["scope"] == 2:
                scope2_gross += emission
            elif factor_row["scope"] == 3:
                scope3 += emission

    scope2 = scope2_gross - solar
    net = scope1 + scope2 + scope3

    return {
        "scope1": float(scope1),
        "scope2": float(scope2),
        "scope3": float(scope3),
        "net": float(net),
    }
