"""Load the compliance library (Setup → Categories → Compliance list) from
app/data/compliance_library.json into the database.

    uv run --no-sync python -m app.import_library

The JSON is the library the ESG team built locally (exported 2026-12-02).
Only adds what is missing — categories, sub-categories and items are matched
by name, and anything already present is left exactly as it is. Site types
are matched by key (greenfield / brownfield); unknown keys are skipped.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from sqlalchemy import text

from app.db.session import engine

DATA = Path(__file__).with_name("data") / "compliance_library.json"

ITEM_COLS = (
    "name",
    "authority",
    "scope",
    "required_from",
    "has_expiry",
    "validity_months",
    "lead_days",
    "owner_role",
    "doc_required",
    "mandatory",
    "active",
    "branch",
    "compliance_type",
)


async def main() -> None:
    lib = json.loads(DATA.read_text(encoding="utf-8"))
    added = {"categories": 0, "subcategories": 0, "items": 0, "mappings": 0}
    async with engine.begin() as conn:

        async def one(sql: str, params: dict):
            return (await conn.execute(text(sql), params)).scalar_one_or_none()

        types = {
            r.key: r.id
            for r in (await conn.execute(text("SELECT key, id FROM site_types"))).all()
        }
        for cat in lib["categories"]:
            cat_id = await one(
                "SELECT id FROM compliance_categories WHERE name = :n",
                {"n": cat["name"]},
            )
            if cat_id is None:
                cat_id = await one(
                    "INSERT INTO compliance_categories (name, sort_order, active, branch) "
                    "VALUES (:n, :o, :a, :b) RETURNING id",
                    {
                        "n": cat["name"],
                        "o": cat["sort"],
                        "a": cat["active"],
                        "b": cat["branch"],
                    },
                )
                added["categories"] += 1
            for sub in cat["subcategories"]:
                sub_id = await one(
                    "SELECT id FROM compliance_subcategories "
                    "WHERE category_id = :c AND name = :n",
                    {"c": cat_id, "n": sub["name"]},
                )
                if sub_id is None:
                    sub_id = await one(
                        "INSERT INTO compliance_subcategories "
                        "(category_id, name, sort_order, active) "
                        "VALUES (:c, :n, :o, :a) RETURNING id",
                        {
                            "c": cat_id,
                            "n": sub["name"],
                            "o": sub["sort"],
                            "a": sub["active"],
                        },
                    )
                    added["subcategories"] += 1
                for item in sub["items"]:
                    item_id = await one(
                        "SELECT id FROM compliance_items "
                        "WHERE subcategory_id = :s AND name = :n",
                        {"s": sub_id, "n": item["name"]},
                    )
                    if item_id is not None:
                        continue
                    cols = ", ".join(ITEM_COLS)
                    vals = ", ".join(f":{c}" for c in ITEM_COLS)
                    item_id = await one(
                        f"INSERT INTO compliance_items (subcategory_id, {cols}) "
                        f"VALUES (:subcategory_id, {vals}) RETURNING id",
                        {"subcategory_id": sub_id, **{c: item[c] for c in ITEM_COLS}},
                    )
                    added["items"] += 1
                    for key in item["site_types"]:
                        if key in types:
                            await conn.execute(
                                text(
                                    "INSERT INTO compliance_item_site_types "
                                    "(item_id, site_type_id) VALUES (:i, :t) "
                                    "ON CONFLICT DO NOTHING"
                                ),
                                {"i": item_id, "t": types[key]},
                            )
                            added["mappings"] += 1
    print(f"compliance library import: added {added}")


if __name__ == "__main__":
    asyncio.run(main())
