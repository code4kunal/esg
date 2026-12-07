"""Load the DRAFT compliance library into the database (local/dev).

    cd backend && .venv/Scripts/python -m app.seed_library

Same draft list the frontend's local mode uses (src/lib/esg-sites.ts SEED_*).
Applicability still has to be confirmed against the compliance team's register
before this is used for real data — the plan keeps the real library import
(Excel) as an open item. Idempotent: existing categories/sub-categories/items
(matched by name) are left untouched.
"""

from __future__ import annotations

import asyncio

from sqlalchemy import text

from app.db.session import engine

BOTH = ("brownfield", "greenfield")

# category -> [sub-category, ...]
CATEGORIES: dict[str, list[str]] = {
    "Corporate & Statutory": ["Incorporation", "Annual filings"],
    "Environmental": ["Consents", "Water", "Waste", "Assessment"],
    "Fire & Safety": ["Fire", "Factory"],
    "Land & Building": ["Approvals", "Title"],
    "Labour": ["Construction", "Establishment"],
    "Certifications": ["ISO"],
}

_DEFAULT = {
    "scope": "site",
    "site_types": BOTH,
    "required_from": "onboarding",
    "has_expiry": True,
    "validity_months": 12,
    "lead_days": 90,
    "owner_role": "site_manager",
    "mandatory": True,
}
_NO_EXPIRY = {"has_expiry": False, "validity_months": None, "lead_days": 0}
_COMPANY = {"scope": "company", "site_types": (), "owner_role": "legal"}

# (sub-category, name, authority, overrides)
ITEMS = [
    ("Incorporation", "Certificate of Incorporation", "Registrar of Companies", {**_COMPANY, **_NO_EXPIRY}),
    ("Incorporation", "MOA / AOA", "Registrar of Companies", {**_COMPANY, **_NO_EXPIRY}),
    ("Annual filings", "ROC Annual Filing", "Registrar of Companies", _COMPANY),
    ("Consents", "Consent to Establish (CTE)", "State Pollution Control Board",
     {"site_types": ("greenfield",), "validity_months": 60, "owner_role": "esg"}),
    ("Consents", "Consent to Operate (CTO)", "State Pollution Control Board",
     {"required_from": "cod", "validity_months": 60, "lead_days": 180, "owner_role": "esg"}),
    ("Consents", "PCC Consent", "Pollution Control Committee",
     {"required_from": "cod", "lead_days": 60, "owner_role": "esg"}),
    ("Water", "STP Compliance Certificate", "State Pollution Control Board",
     {"required_from": "cod", "lead_days": 45}),
    ("Water", "ETP Consent", "State Pollution Control Board", {"required_from": "cod", "lead_days": 45}),
    ("Waste", "SWM Authorisation", "Municipal Corporation",
     {"required_from": "cod", "lead_days": 60, "owner_role": "esg"}),
    ("Waste", "Battery Disposal Authorisation", "State Pollution Control Board",
     {"required_from": "cod", "lead_days": 60, "owner_role": "esg"}),
    ("Assessment", "ESDD report", "Internal / lender",
     dict(site_types=("brownfield",), owner_role="esg", **_NO_EXPIRY)),
    ("Assessment", "ESIA report", "Internal / lender",
     dict(site_types=("greenfield",), owner_role="esg", **_NO_EXPIRY)),
    ("Fire", "Fire NOC", "Fire & Emergency Services",
     {"required_from": "cod", "lead_days": 180, "owner_role": "hse"}),
    ("Factory", "Factory Licence", "Directorate of Industrial Safety & Health",
     {"required_from": "cod", "owner_role": "hse"}),
    ("Approvals", "Building plan approval", "Municipal Corporation",
     dict(site_types=("greenfield",), owner_role="project_manager", **_NO_EXPIRY)),
    ("Approvals", "Occupancy certificate", "Municipal Corporation",
     dict(site_types=("greenfield",), required_from="cod", owner_role="project_manager", **_NO_EXPIRY)),
    ("Title", "Lease / title deed", "Sub-registrar", dict(owner_role="legal", **_NO_EXPIRY)),
    ("Construction", "BOCW registration", "Labour Department",
     {"site_types": ("greenfield",), "owner_role": "project_manager"}),
    ("Establishment", "COE — Certificate of Establishment", "Labour Department", {}),
    ("Establishment", "Trade Licence", "Municipal Corporation", {}),
    ("Establishment", "MTWA Registration", "Labour Department",
     {"required_from": "cod", "lead_days": 180, "owner_role": "esg"}),
    ("ISO", "ISO 14001 (Environment)", "Certification body",
     {"required_from": "cod", "validity_months": 36, "owner_role": "esg"}),
    ("ISO", "ISO 45001 (Health & Safety)", "Certification body",
     {"required_from": "cod", "validity_months": 36, "owner_role": "esg"}),
    ("ISO", "ISO 9001 (Quality)", "Certification body",
     {"required_from": "cod", "validity_months": 36, "owner_role": "esg", "mandatory": False}),
]


async def main() -> None:
    added = 0
    async with engine.begin() as conn:
        sub_ids: dict[str, object] = {}
        for c_order, (cat, subs) in enumerate(CATEGORIES.items(), start=1):
            cat_id = (
                await conn.execute(
                    text(
                        "INSERT INTO compliance_categories (name, sort_order) VALUES (:n, :o) "
                        "ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id"
                    ),
                    {"n": cat, "o": c_order},
                )
            ).scalar_one()
            for s_order, sub in enumerate(subs, start=1):
                sub_ids[sub] = (
                    await conn.execute(
                        text(
                            "INSERT INTO compliance_subcategories (category_id, name, sort_order) "
                            "VALUES (:c, :n, :o) ON CONFLICT (category_id, name) "
                            "DO UPDATE SET name = EXCLUDED.name RETURNING id"
                        ),
                        {"c": cat_id, "n": sub, "o": s_order},
                    )
                ).scalar_one()

        for sub, name, authority, overrides in ITEMS:
            f = {**_DEFAULT, **overrides}
            item_id = (
                await conn.execute(
                    text(
                        "INSERT INTO compliance_items (subcategory_id, name, authority, scope, "
                        " required_from, has_expiry, validity_months, lead_days, owner_role, mandatory) "
                        "VALUES (:sub, :name, :authority, :scope, :required_from, :has_expiry, "
                        " :validity_months, :lead_days, :owner_role, :mandatory) "
                        # library names are unique per sub-category (0026: custom
                        # one-off items are excluded from that index)
                        "ON CONFLICT (subcategory_id, name) "
                        "WHERE custom_site_id IS NULL AND custom_entity_ref IS NULL "
                        "DO NOTHING RETURNING id"
                    ),
                    {
                        "sub": sub_ids[sub],
                        "name": name,
                        "authority": authority,
                        **{k: v for k, v in f.items() if k != "site_types"},
                    },
                )
            ).scalar_one_or_none()
            if item_id is None:
                continue  # already present — leave admin edits alone
            added += 1
            await conn.execute(
                text(
                    "INSERT INTO compliance_item_site_types (item_id, site_type_id) "
                    "SELECT :item, id FROM site_types WHERE key = ANY(:keys)"
                ),
                {"item": item_id, "keys": list(f["site_types"])},
            )
    await engine.dispose()
    print(f"Draft compliance library loaded: {added} new item(s), {len(ITEMS) - added} already present.")


if __name__ == "__main__":
    asyncio.run(main())
