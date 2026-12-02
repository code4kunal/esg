"""Plan Phase 1 (Setup: site types, compliance library, mapping) and Phase 2
(site onboarding) — app/routers/site_setup.py, SCHEMA_0002_sites.sql.

Also covers the permission-key layer (require_permission) and SiteOps
auto-provisioning on /auth/microsoft/exchange."""

from __future__ import annotations

import httpx
import pytest
from conftest import auth_headers, seed_role, seed_user

API = "/api/v1"
PW = "Str0ngPassw0rd!"

TEAM = {
    "esg": {"id": "u-priya", "name": "Priya Nair"},
    "site_manager": {"id": "u-rohan", "name": "Rohan Desai"},
    "legal": {"id": "u-sunil", "name": "Sunil Patil"},
}


async def _login(client, username: str) -> dict[str, str]:
    resp = await client.post(
        f"{API}/auth/login", json={"username": username, "password": PW}
    )
    assert resp.status_code == 200, resp.text
    return auth_headers(resp.json()["token"])


async def _admin(client, db_conn, username: str = "esg.admin") -> dict[str, str]:
    user_id = seed_user(db_conn, username, password=PW)
    seed_role(db_conn, user_id, "admin")
    return await _login(client, username)


async def _state(client, headers) -> dict:
    resp = await client.get(f"{API}/site-setup/state", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _type_id(state: dict, key: str) -> str:
    return next(t["id"] for t in state["siteTypes"] if t["key"] == key)


async def _library(client, h, state) -> dict[str, str]:
    """Category → sub-category → three items: greenfield-only, both types, company."""
    green, brown = _type_id(state, "greenfield"), _type_id(state, "brownfield")
    cat = (
        await client.post(
            f"{API}/masters/compliance-categories", headers=h, json={"name": "Environmental"}
        )
    ).json()["id"]
    sub = (
        await client.post(
            f"{API}/masters/compliance-subcategories",
            headers=h,
            json={"categoryId": cat, "name": "Consents"},
        )
    ).json()["id"]

    async def item(name, **kw):
        resp = await client.post(
            f"{API}/masters/compliance-items",
            headers=h,
            json={"subcategoryId": sub, "name": name, "authority": "SPCB", **kw},
        )
        assert resp.status_code == 201, resp.text
        return resp.json()["id"]

    return {
        "cte": await item("Consent to Establish", siteTypeIds=[green], ownerRole="esg"),
        "cto": await item(
            "Consent to Operate",
            siteTypeIds=[green, brown],
            requiredFrom="cod",
            ownerRole="site_manager",
        ),
        "roc": await item("ROC Annual Filing", scope="company", ownerRole="legal"),
        "esdd": await item("ESDD report", siteTypeIds=[brown], hasExpiry=False),
        "category": cat,
        "subcategory": sub,
    }


async def _onboard(client, h, state, **overrides):
    body = {
        "siteopsId": "so-101",
        "siteopsCode": "BHY-01",
        "name": "Bhayandar Depot",
        "entityId": "mbmt",
        "companyName": "MBMT Pvt Ltd",
        "organisationRef": "org:1",
        "organisationName": "Transvolt",
        "siteTypeId": _type_id(state, "greenfield"),
        "stage": "operational",
        "team": TEAM,
        **overrides,
    }
    return await client.post(f"{API}/sites", headers=h, json=body)


# ------------------------------- permissions ------------------------------


@pytest.mark.asyncio
async def test_state_requires_auth(async_client):
    resp = await async_client.get(f"{API}/site-setup/state")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_user_without_permission_gets_403(async_client, db_conn):
    user_id = seed_user(db_conn, "plain.hse", password=PW)
    seed_role(db_conn, user_id, "hse")  # legacy role, no access role -> no keys
    h = await _login(async_client, "plain.hse")
    resp = await async_client.get(f"{API}/site-setup/state", headers=h)
    assert resp.status_code == 403
    assert "site.view" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_access_role_grants_permissions_without_legacy_admin(async_client, db_conn):
    user_id = seed_user(db_conn, "mapped.user", password=PW)
    seed_role(db_conn, user_id, "hse")
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_access_roles (user_id, role_id) "
            "SELECT %s, id FROM access_roles WHERE key = 'admin'",
            (str(user_id),),
        )
    h = await _login(async_client, "mapped.user")
    assert (await async_client.get(f"{API}/site-setup/state", headers=h)).status_code == 200
    who = (await async_client.get(f"{API}/auth/whoami", headers=h)).json()
    assert "site.add" in who["permissions"]


@pytest.mark.asyncio
async def test_seeded_site_types_are_greenfield_and_brownfield(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    keys = {t["key"]: t["assessmentPath"] for t in state["siteTypes"]}
    assert keys == {"greenfield": "ESIA → ESMP", "brownfield": "ESDD → ESAP"}


# --------------------------------- masters --------------------------------


@pytest.mark.asyncio
async def test_create_site_type_and_duplicate_conflicts(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    resp = await async_client.post(
        f"{API}/masters/site-types",
        headers=h,
        json={"label": "Leased Yard", "assessmentPath": "ESDD → ESAP"},
    )
    assert resp.status_code == 201
    dup = await async_client.post(
        f"{API}/masters/site-types", headers=h, json={"label": "leased  yard"}
    )
    assert dup.status_code == 409
    with db_conn.cursor() as cur:  # don't leak into other tests (seeded table)
        cur.execute("DELETE FROM site_types WHERE key = 'leased-yard'")


@pytest.mark.asyncio
async def test_disable_site_type_blocks_onboarding_not_existing_sites(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    green, brown = _type_id(state, "greenfield"), _type_id(state, "brownfield")
    assert (await _onboard(async_client, h, state)).status_code == 201  # greenfield site
    try:
        resp = await async_client.patch(
            f"{API}/masters/site-types/{green}", headers=h, json={"active": False}
        )
        assert resp.status_code == 200, resp.text
        after = await _state(async_client, h)
        types = {t["id"]: t for t in after["siteTypes"]}
        assert types[green]["active"] is False  # still listed, so it can be re-enabled
        # the existing greenfield site keeps its type
        assert [s["siteTypeId"] for s in after["sites"]] == [green]
        # a new site cannot pick the disabled type
        blocked = await _onboard(async_client, h, state, siteopsId="so-102", siteopsCode="X")
        assert blocked.status_code == 404

        # the last active type cannot be disabled
        last = await async_client.patch(
            f"{API}/masters/site-types/{brown}", headers=h, json={"active": False}
        )
        assert last.status_code == 409
        still = {t["id"]: t["active"] for t in (await _state(async_client, h))["siteTypes"]}
        assert still[brown] is True

        on = await async_client.patch(
            f"{API}/masters/site-types/{green}", headers=h, json={"active": True}
        )
        assert on.status_code == 200
        with db_conn.cursor() as cur:
            cur.execute(
                "SELECT action FROM audit_trail WHERE record_type = 'site_types' "
                "AND record_id = %s ORDER BY occurred_at",
                (green,),
            )
            assert [r[0] for r in cur.fetchall()] == ["disable", "enable"]
    finally:
        with db_conn.cursor() as cur:  # seeded table: restore for other tests
            cur.execute("UPDATE site_types SET active = true")


@pytest.mark.asyncio
async def test_item_mapping_and_company_items_have_no_site_types(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    items = {i["id"]: i for i in (await _state(async_client, h))["items"]}
    assert items[lib["cte"]]["siteTypeIds"] == [_type_id(state, "greenfield")]
    assert len(items[lib["cto"]]["siteTypeIds"]) == 2
    assert items[lib["roc"]]["siteTypeIds"] == []
    assert items[lib["esdd"]]["validityMonths"] is None


@pytest.mark.asyncio
async def test_item_with_unknown_subcategory_is_404(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={"subcategoryId": "00000000-0000-0000-0000-000000000000", "name": "X"},
    )
    assert resp.status_code == 404


# --------------------------------- onboarding -----------------------------


@pytest.mark.asyncio
async def test_onboard_greenfield_generates_checklist(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)

    resp = await _onboard(
        async_client,
        h,
        state,
        naReasons={lib["cte"]: "Already established before takeover"},
        extraItemIds=[lib["esdd"]],
    )
    assert resp.status_code == 201, resp.text
    site_id = resp.json()["id"]

    after = await _state(async_client, h)
    site = next(s for s in after["sites"] if s["id"] == site_id)
    assert site["siteopsId"] == "so-101"
    assert (site["companyName"], site["organisationName"]) == ("MBMT Pvt Ltd", "Transvolt")
    assert site["team"]["esg"] == "u-priya"
    assert site["teamNames"]["esg"] == "Priya Nair"

    rows = {r["itemId"]: r for r in after["siteCompliances"] if r["siteId"] == site_id}
    # greenfield → CTE + CTO mapped, ESDD only as a manual extra
    assert set(rows) == {lib["cte"], lib["cto"], lib["esdd"]}
    assert rows[lib["cte"]]["applicability"] == "not_applicable"
    assert rows[lib["cte"]]["naReason"] == "Already established before takeover"
    assert rows[lib["esdd"]]["applicability"] == "added_manually"
    # owner = team member for the item's owner role
    assert rows[lib["cto"]]["ownerId"] == "u-rohan"
    assert rows[lib["cte"]]["ownerId"] == "u-priya"

    company = [
        r for r in after["siteCompliances"] if r["siteId"] is None and r["entityId"] == "mbmt"
    ]
    assert [r["itemId"] for r in company] == [lib["roc"]]
    assert company[0]["ownerId"] == "u-sunil"

    # The SiteOps organisation (parent company) gets its own company checklist too.
    group = [
        r for r in after["siteCompliances"] if r["siteId"] is None and r["entityId"] == "org:1"
    ]
    assert [r["itemId"] for r in group] == [lib["roc"]]


@pytest.mark.asyncio
async def test_siteops_site_can_be_added_only_once(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    assert (await _onboard(async_client, h, state)).status_code == 201
    again = await _onboard(async_client, h, state, name="Other name")
    assert again.status_code == 409


@pytest.mark.asyncio
async def test_construction_requires_cod_and_esg_owner(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    no_cod = await _onboard(async_client, h, state, stage="construction")
    assert no_cod.status_code == 422
    no_esg = await _onboard(
        async_client, h, state, siteopsId="so-2", team={"hse": TEAM["esg"]}
    )
    assert no_esg.status_code == 422
    ok = await _onboard(
        async_client, h, state, siteopsId="so-3", stage="construction", codDate="2027-04-01"
    )
    assert ok.status_code == 201


@pytest.mark.asyncio
async def test_new_item_is_pushed_to_existing_sites(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    await _onboard(async_client, h, state)  # greenfield
    await _onboard(
        async_client, h, state, siteopsId="so-202", siteTypeId=_type_id(state, "brownfield")
    )

    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={
            "subcategoryId": lib["subcategory"],
            "name": "Fire NOC",
            "siteTypeIds": [_type_id(state, "greenfield"), _type_id(state, "brownfield")],
        },
    )
    assert resp.json()["pushed"] == 2

    # deactivating stops nothing on existing rows; re-activating does not duplicate
    item_id = resp.json()["id"]
    off = await async_client.patch(
        f"{API}/masters/compliance-items/{item_id}/active", headers=h, json={"active": False}
    )
    assert off.json()["pushed"] == 0
    on = await async_client.patch(
        f"{API}/masters/compliance-items/{item_id}/active", headers=h, json={"active": True}
    )
    assert on.json()["pushed"] == 0


@pytest.mark.asyncio
async def test_na_requires_reason_and_can_be_reverted(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site_id = (await _onboard(async_client, h, state)).json()["id"]
    sc = next(
        r["id"]
        for r in (await _state(async_client, h))["siteCompliances"]
        if r["siteId"] == site_id and r["itemId"] == lib["cto"]
    )
    blank = await async_client.post(
        f"{API}/site-compliances/{sc}/not-applicable", headers=h, json={"reason": "  "}
    )
    assert blank.status_code == 422
    ok = await async_client.post(
        f"{API}/site-compliances/{sc}/not-applicable", headers=h, json={"reason": "No ETP"}
    )
    assert ok.status_code == 200
    back = await async_client.post(f"{API}/site-compliances/{sc}/applicable", headers=h)
    assert back.status_code == 200
    row = next(
        r for r in (await _state(async_client, h))["siteCompliances"] if r["id"] == sc
    )
    assert row["applicability"] == "applicable" and row["naReason"] is None


@pytest.mark.asyncio
async def test_manual_item_twice_conflicts(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site_id = (await _onboard(async_client, h, state)).json()["id"]
    first = await async_client.post(
        f"{API}/sites/{site_id}/manual-items", headers=h, json={"itemId": lib["esdd"]}
    )
    assert first.status_code == 201
    second = await async_client.post(
        f"{API}/sites/{site_id}/manual-items", headers=h, json={"itemId": lib["esdd"]}
    )
    assert second.status_code == 409


# --------------------------------- documents ------------------------------


@pytest.mark.asyncio
async def test_document_versions_review_delete_and_withdraw(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site_id = (await _onboard(async_client, h, state)).json()["id"]
    sc = next(
        r["id"]
        for r in (await _state(async_client, h))["siteCompliances"]
        if r["siteId"] == site_id and r["itemId"] == lib["cto"]
    )
    doc = {
        "docType": "certificate",
        "fileName": "cto.pdf",
        "issueDate": "2026-01-01",
        "expiryDate": "2030-12-31",
    }
    v1 = await async_client.post(f"{API}/site-compliances/{sc}/documents", headers=h, json=doc)
    v2 = await async_client.post(f"{API}/site-compliances/{sc}/documents", headers=h, json=doc)
    assert (v1.json()["version"], v2.json()["version"]) == (1, 2)

    bad_dates = await async_client.post(
        f"{API}/site-compliances/{sc}/documents",
        headers=h,
        json={**doc, "expiryDate": "2025-01-01"},
    )
    assert bad_dates.status_code == 422

    d1, d2 = v1.json()["id"], v2.json()["id"]
    assert (
        await async_client.post(f"{API}/compliance-documents/{d1}/verify", headers=h)
    ).status_code == 200
    # a reviewed document can't be reviewed again
    assert (
        await async_client.post(
            f"{API}/compliance-documents/{d1}/reject", headers=h, json={"reason": "x"}
        )
    ).status_code == 409
    # verified → cannot delete, must withdraw
    assert (
        await async_client.delete(f"{API}/compliance-documents/{d1}", headers=h)
    ).status_code == 409
    assert (
        await async_client.post(
            f"{API}/compliance-documents/{d1}/withdraw", headers=h, json={"reason": "Wrong file"}
        )
    ).status_code == 200
    # pending → can delete
    assert (
        await async_client.delete(f"{API}/compliance-documents/{d2}", headers=h)
    ).status_code == 200

    docs = (await _state(async_client, h))["documents"]
    assert len(docs) == 1
    assert docs[0]["reviewStatus"] == "verified"
    assert docs[0]["reviewedBy"] == "esg.admin"
    assert docs[0]["withdrawn"]["reason"] == "Wrong file"

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT action FROM audit_trail WHERE record_type = 'compliance_documents' "
            "ORDER BY occurred_at"
        )
        actions = [r[0] for r in cur.fetchall()]
    assert actions == ["upload", "upload", "verify", "withdraw", "delete"]


# ------------------------------ SiteOps sign-in ---------------------------


@pytest.mark.asyncio
async def test_exchange_auto_provisions_admin_when_enabled(
    async_client, db_conn, ea_platform_spy, monkeypatch
):
    from app.routers import auth as auth_router

    monkeypatch.setattr(auth_router.settings, "ESG_AUTO_PROVISION_ADMIN", True)
    ea_platform_spy.return_value = httpx.Response(
        200,
        json={"data": {"id": 42, "email": "new.person@transvolt.in", "full_name": "New Person"}},
    )
    resp = await async_client.post(
        f"{API}/auth/microsoft/exchange", json={"ea_platform_token": "siteops-token"}
    )
    assert resp.status_code == 200, resp.text
    h = auth_headers(resp.json()["token"])
    who = (await async_client.get(f"{API}/auth/whoami", headers=h)).json()
    assert who["username"] == "new.person"
    assert who["display_name"] == "New Person"
    assert "site.add" in who["permissions"]

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT siteops_user_id, email FROM esg_users WHERE username = 'new.person'"
        )
        assert cur.fetchone() == ("42", "new.person@transvolt.in")

    # second sign-in reuses the account
    again = await async_client.post(
        f"{API}/auth/microsoft/exchange", json={"ea_platform_token": "siteops-token"}
    )
    assert again.status_code == 200


@pytest.mark.asyncio
async def test_exchange_does_not_provision_by_default(
    async_client, ea_platform_spy, monkeypatch
):
    from app.routers import auth as auth_router

    # Pin the shipped default — a developer's backend/.env may turn it on locally.
    monkeypatch.setattr(auth_router.settings, "ESG_AUTO_PROVISION_ADMIN", False)
    resp = await async_client.post(
        f"{API}/auth/microsoft/exchange", json={"ea_platform_token": "siteops-token"}
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_new_company_item_reaches_each_company_and_the_group(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    await _onboard(async_client, h, state)  # company mbmt, organisation org:1
    await _onboard(
        async_client, h, state, siteopsId="so-202", entityId="tlpl", companyName="TLPL"
    )  # second company, same organisation

    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={
            "subcategoryId": lib["subcategory"],
            "name": "MOA / AOA",
            "scope": "company",
            "hasExpiry": False,
        },
    )
    # mbmt + tlpl + the organisation (Group) — the organisation only once
    assert resp.json()["pushed"] == 3


@pytest.mark.asyncio
async def test_compliance_branches_and_types(async_client, db_conn):
    """Earlier ESMS lifecycle grouping: Environment / Labour / OH&S / General
    on the category, an optional override and a type on the item."""
    h = await _admin(async_client, db_conn)
    resp = await async_client.post(
        f"{API}/masters/compliance-categories", headers=h, json={"name": "Certifications"}
    )
    cat = resp.json()["id"]
    sub = (
        await async_client.post(
            f"{API}/masters/compliance-subcategories",
            headers=h,
            json={"categoryId": cat, "name": "ISO"},
        )
    ).json()["id"]
    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={"subcategoryId": sub, "name": "ISO 45001", "branch": "ohs",
              "complianceType": "compliance"},
    )
    assert resp.status_code == 201, resp.text
    item = resp.json()["id"]
    resp = await async_client.patch(
        f"{API}/masters/compliance-categories/{cat}", headers=h, json={"branch": "labour"}
    )
    assert resp.status_code == 200
    resp = await async_client.patch(
        f"{API}/masters/compliance-categories/{cat}", headers=h, json={"branch": "finance"}
    )
    assert resp.status_code == 422
    state = await _state(async_client, h)
    c = next(x for x in state["categories"] if x["id"] == cat)
    i = next(x for x in state["items"] if x["id"] == item)
    assert c["branch"] == "labour"
    assert i["branch"] == "ohs" and i["complianceType"] == "compliance"


@pytest.mark.asyncio
async def test_statutory_checklists_seeded_off(async_client, db_conn):
    """Migration 0016 adds the branch compliance checklists switched off;
    switching one on puts it on matching sites."""
    from conftest import SCHEMA_0016_SQL_PATH

    h = await _admin(async_client, db_conn)
    for name in ("Labour", "Environmental", "Fire & Safety"):
        await async_client.post(
            f"{API}/masters/compliance-categories", headers=h, json={"name": name}
        )
    with db_conn.cursor() as cur:
        cur.execute(SCHEMA_0016_SQL_PATH.read_text(encoding="utf-8"))
        cur.execute(SCHEMA_0016_SQL_PATH.read_text(encoding="utf-8"))  # idempotent
    state = await _state(async_client, h)
    seeded = [i for i in state["items"] if "Statutory" in next(
        s["name"] for s in state["subcategories"] if s["id"] == i["subcategoryId"])]
    assert len(seeded) == 12 and not any(i["active"] for i in seeded)
    wage = next(i for i in seeded if i["name"].startswith("Wage & hour"))
    assert wage["validityMonths"] == 1 and wage["complianceType"] == "compliance"

    resp = await _onboard(async_client, h, state)
    assert resp.status_code == 201, resp.text
    site = resp.json()["id"]
    resp = await async_client.patch(
        f"{API}/masters/compliance-items/{wage['id']}/active", headers=h, json={"active": True}
    )
    assert resp.status_code == 200 and resp.json()["pushed"] >= 1
    state = await _state(async_client, h)
    assert any(
        sc["itemId"] == wage["id"] and sc["siteId"] == site for sc in state["siteCompliances"]
    )
