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


async def _person(client, db_conn, username: str, role_key: str) -> dict[str, str]:
    """Someone who is not an Admin, holding the access role `role_key`."""
    user_id = seed_user(db_conn, username, password=PW)
    seed_role(db_conn, user_id, "reviewer")
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_access_roles (user_id, role_id) "
            "SELECT %s, id FROM access_roles WHERE key = %s",
            (str(user_id), role_key),
        )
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
            f"{API}/masters/compliance-categories",
            headers=h,
            json={"name": "Environmental"},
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
async def test_access_role_grants_permissions_without_legacy_admin(
    async_client, db_conn
):
    user_id = seed_user(db_conn, "mapped.user", password=PW)
    seed_role(db_conn, user_id, "hse")
    with db_conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_access_roles (user_id, role_id) "
            "SELECT %s, id FROM access_roles WHERE key = 'admin'",
            (str(user_id),),
        )
    h = await _login(async_client, "mapped.user")
    assert (
        await async_client.get(f"{API}/site-setup/state", headers=h)
    ).status_code == 200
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
async def test_disable_site_type_blocks_onboarding_not_existing_sites(
    async_client, db_conn
):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    green, brown = _type_id(state, "greenfield"), _type_id(state, "brownfield")
    assert (
        await _onboard(async_client, h, state)
    ).status_code == 201  # greenfield site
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
        blocked = await _onboard(
            async_client, h, state, siteopsId="so-102", siteopsCode="X"
        )
        assert blocked.status_code == 404

        # the last active type cannot be disabled
        last = await async_client.patch(
            f"{API}/masters/site-types/{brown}", headers=h, json={"active": False}
        )
        assert last.status_code == 409
        still = {
            t["id"]: t["active"] for t in (await _state(async_client, h))["siteTypes"]
        }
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
    assert (site["companyName"], site["organisationName"]) == (
        "MBMT Pvt Ltd",
        "Transvolt",
    )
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
        r
        for r in after["siteCompliances"]
        if r["siteId"] is None and r["entityId"] == "mbmt"
    ]
    assert [r["itemId"] for r in company] == [lib["roc"]]
    assert company[0]["ownerId"] == "u-sunil"

    # The SiteOps organisation (parent company) gets its own company checklist too.
    group = [
        r
        for r in after["siteCompliances"]
        if r["siteId"] is None and r["entityId"] == "org:1"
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
        async_client,
        h,
        state,
        siteopsId="so-3",
        stage="construction",
        codDate="2027-04-01",
    )
    assert ok.status_code == 201


@pytest.mark.asyncio
async def test_new_item_is_pushed_to_existing_sites(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    await _onboard(async_client, h, state)  # greenfield
    await _onboard(
        async_client,
        h,
        state,
        siteopsId="so-202",
        siteTypeId=_type_id(state, "brownfield"),
    )

    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={
            "subcategoryId": lib["subcategory"],
            "name": "Fire NOC",
            "siteTypeIds": [
                _type_id(state, "greenfield"),
                _type_id(state, "brownfield"),
            ],
        },
    )
    assert resp.json()["pushed"] == 2

    # deactivating stops nothing on existing rows; re-activating does not duplicate
    item_id = resp.json()["id"]
    off = await async_client.patch(
        f"{API}/masters/compliance-items/{item_id}/active",
        headers=h,
        json={"active": False},
    )
    assert off.json()["pushed"] == 0
    on = await async_client.patch(
        f"{API}/masters/compliance-items/{item_id}/active",
        headers=h,
        json={"active": True},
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
        f"{API}/site-compliances/{sc}/not-applicable",
        headers=h,
        json={"reason": "No ETP"},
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


@pytest.mark.asyncio
async def test_onboard_only_selected_items_and_add_rest_later(async_client, db_conn):
    """Nothing is ticked by default: only the selected type items are added,
    the rest are left off (audited) and can be added later as normal rows."""
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)

    resp = await _onboard(async_client, h, state, selectedItemIds=[lib["cto"]])
    assert resp.status_code == 201, resp.text
    assert resp.json()["skipped"] == 1
    site_id = resp.json()["id"]

    after = await _state(async_client, h)
    rows = {r["itemId"]: r for r in after["siteCompliances"] if r["siteId"] == site_id}
    assert set(rows) == {lib["cto"]}
    assert rows[lib["cto"]]["applicability"] == "applicable"

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT reason FROM audit_trail WHERE record_type = 'esg_sites' "
            "AND record_id = %s AND action = 'skip_items'",
            (site_id,),
        )
        (audit,) = cur.fetchall()
    assert "Consent to Establish" in audit[0]

    # Later: the skipped type item is added as a normal (applicable) row, an
    # item outside the type still shows as added manually.
    for item in (lib["cte"], lib["esdd"]):
        r = await async_client.post(
            f"{API}/sites/{site_id}/manual-items", headers=h, json={"itemId": item}
        )
        assert r.status_code == 201, r.text
    after = await _state(async_client, h)
    rows = {r["itemId"]: r for r in after["siteCompliances"] if r["siteId"] == site_id}
    assert rows[lib["cte"]]["applicability"] == "applicable"
    assert rows[lib["esdd"]]["applicability"] == "added_manually"


@pytest.mark.asyncio
async def test_onboard_with_nothing_selected(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    await _library(async_client, h, state)
    resp = await _onboard(async_client, h, state, selectedItemIds=[])
    assert resp.status_code == 201, resp.text
    assert resp.json()["checklistRows"] == 0
    site_id = resp.json()["id"]
    after = await _state(async_client, h)
    assert not [r for r in after["siteCompliances"] if r["siteId"] == site_id]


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
    v1 = await async_client.post(
        f"{API}/site-compliances/{sc}/documents", headers=h, json=doc
    )
    v2 = await async_client.post(
        f"{API}/site-compliances/{sc}/documents", headers=h, json=doc
    )
    assert (v1.json()["version"], v2.json()["version"]) == (1, 2)

    bad_dates = await async_client.post(
        f"{API}/site-compliances/{sc}/documents",
        headers=h,
        json={**doc, "expiryDate": "2025-01-01"},
    )
    assert bad_dates.status_code == 422

    d1, d2 = v1.json()["id"], v2.json()["id"]
    checker = await _admin(async_client, db_conn, "esg.checker")
    assert (
        await async_client.post(
            f"{API}/compliance-documents/{d1}/mark-reviewed", headers=checker
        )
    ).status_code == 200
    assert (
        await async_client.post(
            f"{API}/compliance-documents/{d1}/verify", headers=checker
        )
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
            f"{API}/compliance-documents/{d1}/withdraw",
            headers=h,
            json={"reason": "Wrong file"},
        )
    ).status_code == 200
    # pending → can delete
    assert (
        await async_client.delete(f"{API}/compliance-documents/{d2}", headers=h)
    ).status_code == 200

    docs = (await _state(async_client, h))["documents"]
    assert len(docs) == 1
    assert docs[0]["reviewStatus"] == "verified"
    assert docs[0]["reviewedBy"] == "esg.checker"
    assert docs[0]["withdrawn"]["reason"] == "Wrong file"

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT action FROM audit_trail WHERE record_type = 'compliance_documents' "
            "ORDER BY occurred_at"
        )
        actions = [r[0] for r in cur.fetchall()]
    assert actions == ["upload", "upload", "review", "verify", "withdraw", "delete"]


# ------------------------------ SiteOps sign-in ---------------------------


@pytest.mark.asyncio
async def test_exchange_auto_provisions_admin_when_enabled(
    async_client, db_conn, ea_platform_spy, monkeypatch
):
    from app.routers import auth as auth_router

    monkeypatch.setattr(auth_router.settings, "ESG_AUTO_PROVISION_ADMIN", True)
    ea_platform_spy.return_value = httpx.Response(
        200,
        json={
            "data": {
                "id": 42,
                "email": "new.person@transvolt.in",
                "full_name": "New Person",
            }
        },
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
async def test_new_company_item_reaches_each_company_and_the_group(
    async_client, db_conn
):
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
        f"{API}/masters/compliance-categories",
        headers=h,
        json={"name": "Certifications"},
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
        json={
            "subcategoryId": sub,
            "name": "ISO 45001",
            "branch": "ohs",
            "complianceType": "compliance",
        },
    )
    assert resp.status_code == 201, resp.text
    item = resp.json()["id"]
    resp = await async_client.patch(
        f"{API}/masters/compliance-categories/{cat}",
        headers=h,
        json={"branch": "labour"},
    )
    assert resp.status_code == 200
    resp = await async_client.patch(
        f"{API}/masters/compliance-categories/{cat}",
        headers=h,
        json={"branch": "finance"},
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
    seeded = [
        i
        for i in state["items"]
        if "Statutory"
        in next(
            s["name"] for s in state["subcategories"] if s["id"] == i["subcategoryId"]
        )
    ]
    assert len(seeded) == 12 and not any(i["active"] for i in seeded)
    wage = next(i for i in seeded if i["name"].startswith("Wage & hour"))
    assert wage["validityMonths"] == 1 and wage["complianceType"] == "compliance"

    resp = await _onboard(async_client, h, state)
    assert resp.status_code == 201, resp.text
    site = resp.json()["id"]
    resp = await async_client.patch(
        f"{API}/masters/compliance-items/{wage['id']}/active",
        headers=h,
        json={"active": True},
    )
    assert resp.status_code == 200 and resp.json()["pushed"] >= 1
    state = await _state(async_client, h)
    assert any(
        sc["itemId"] == wage["id"] and sc["siteId"] == site
        for sc in state["siteCompliances"]
    )


@pytest.mark.asyncio
async def test_change_site_team_member_moves_their_checklist_rows(
    async_client, db_conn
):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    hse_item = (
        await async_client.post(
            f"{API}/masters/compliance-items",
            headers=h,
            json={
                "subcategoryId": lib["subcategory"],
                "name": "Fire NOC",
                "authority": "Fire dept",
                "siteTypeIds": [_type_id(state, "greenfield")],
                "ownerRole": "hse",
            },
        )
    ).json()["id"]
    site_id = (await _onboard(async_client, h, state)).json()["id"]

    async def rows():
        s = await _state(async_client, h)
        return {
            r["itemId"]: r for r in s["siteCompliances"] if r["siteId"] == site_id
        }, next(x for x in s["sites"] if x["id"] == site_id)

    async def patch(role, member):
        return await async_client.patch(
            f"{API}/sites/{site_id}/team",
            headers=h,
            json={"role": role, "member": member},
        )

    before, _ = await rows()
    # no HSE in the team -> the Fire NOC fell back to the ESG owner
    assert before[hse_item]["ownerId"] == "u-priya"

    # New site manager: the CTO moves, the ESG-owned CTE does not.
    resp = await patch("site_manager", {"id": "u-amit", "name": "Amit Shah"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["reassigned"] == 1
    after, site = await rows()
    assert site["team"]["site_manager"] == "u-amit"
    assert site["teamNames"]["site_manager"] == "Amit Shah"
    assert after[lib["cto"]]["ownerId"] == "u-amit"
    assert after[lib["cto"]]["ownerName"] == "Amit Shah"
    assert after[lib["cte"]]["ownerId"] == "u-priya"

    # A row whose owner was changed by hand stays with that person.
    sc = after[lib["cto"]]["id"]
    resp = await async_client.patch(
        f"{API}/site-compliances/{sc}/owner",
        headers=h,
        json={"owner": {"id": "u-zara", "name": "Zara Khan"}},
    )
    assert resp.status_code == 200, resp.text
    await patch("site_manager", {"id": "u-neha", "name": "Neha Rao"})
    after, _ = await rows()
    assert after[lib["cto"]]["ownerId"] == "u-zara"

    # New ESG owner: takes the ESG-owned CTE and the Fire NOC that fell back to ESG.
    resp = await patch("esg", {"id": "u-kiran", "name": "Kiran Joshi"})
    assert resp.json()["reassigned"] == 2
    after, _ = await rows()
    assert after[lib["cte"]]["ownerId"] == "u-kiran"
    assert after[hse_item]["ownerId"] == "u-kiran"

    # Adding an HSE officer later takes the Fire NOC back from the ESG owner.
    resp = await patch("hse", {"id": "u-hari", "name": "Hari Menon"})
    assert resp.json()["reassigned"] == 1
    after, site = await rows()
    assert site["team"]["hse"] == "u-hari"
    assert after[hse_item]["ownerId"] == "u-hari"

    # Removing the HSE officer hands it back to the ESG owner.
    assert (await patch("hse", None)).status_code == 200
    after, _ = await rows()
    assert after[hse_item]["ownerId"] == "u-kiran"

    # Required roles cannot be emptied; optional ones can.
    assert (await patch("site_manager", None)).status_code == 422
    assert (await patch("esg", None)).status_code == 422
    assert (await patch("legal", None)).status_code == 200
    _, site = await rows()
    assert "legal" not in site["team"]

    # Unknown role
    assert (await patch("no_such_role", {"id": "u-x", "name": "X"})).status_code == 422


# ------------------------ company documents (0026) ------------------------


def _company_type(state: dict, key: str) -> str:
    return next(t["id"] for t in state["companyTypes"] if t["key"] == key)


def _rows_of(state: dict, holder: str, item_id: str) -> list[dict]:
    return [
        r
        for r in state["siteCompliances"]
        if r["siteId"] is None and r["entityId"] == holder and r["itemId"] == item_id
    ]


@pytest.mark.asyncio
async def test_company_items_follow_company_type_rules(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    await _onboard(async_client, h, state)
    group = _company_type(state, "group")

    # A Group-only item reaches the organisation, not the operating company.
    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={
            "subcategoryId": lib["subcategory"],
            "name": "Consolidated annual return",
            "scope": "company",
            "companyTypeIds": [group],
            "ownerRole": "legal",
        },
    )
    assert resp.status_code == 201, resp.text
    item = resp.json()["id"]
    assert resp.json()["pushed"] == 1
    after = await _state(async_client, h)
    assert len(_rows_of(after, "org:1", item)) == 1
    assert _rows_of(after, "mbmt", item) == []
    assert next(i for i in after["items"] if i["id"] == item)["companyTypeIds"] == [
        group
    ]
    # an item with no company types still goes to every company (unchanged)
    assert len(_rows_of(after, "mbmt", lib["roc"])) == 1

    # Making MBMT a Group company adds the item to it now.
    resp = await async_client.put(
        f"{API}/companies/type",
        headers=h,
        json={"entityId": "mbmt", "companyTypeId": group},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["pushed"] == 1
    after = await _state(async_client, h)
    assert after["companyProfiles"]["mbmt"] == group
    assert len(_rows_of(after, "mbmt", item)) == 1

    # Back to operating: the row stays (documents are evidence).
    await async_client.put(
        f"{API}/companies/type",
        headers=h,
        json={"entityId": "mbmt", "companyTypeId": _company_type(state, "operating")},
    )
    after = await _state(async_client, h)
    assert len(_rows_of(after, "mbmt", item)) == 1

    # A company that is not in ESG cannot be given a type.
    resp = await async_client.put(
        f"{API}/companies/type",
        headers=h,
        json={"entityId": "nobody", "companyTypeId": group},
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_push_to_existing_can_be_skipped(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    first = (await _onboard(async_client, h, state)).json()["id"]

    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={
            "subcategoryId": lib["subcategory"],
            "name": "Rainwater harvesting approval",
            "siteTypeIds": [_type_id(state, "greenfield")],
            "pushToExisting": False,
        },
    )
    assert resp.status_code == 201, resp.text
    item = resp.json()["id"]
    assert resp.json()["pushed"] == 0
    second = (await _onboard(async_client, h, state, siteopsId="so-102")).json()["id"]

    after = await _state(async_client, h)
    holders = {r["siteId"] for r in after["siteCompliances"] if r["itemId"] == item}
    assert holders == {second}
    assert first not in holders


@pytest.mark.asyncio
async def test_reference_documents_have_no_expiry(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    resp = await async_client.post(
        f"{API}/masters/compliance-items",
        headers=h,
        json={
            "subcategoryId": lib["subcategory"],
            "name": "Certificate of Incorporation",
            "scope": "company",
            "reference": True,
            "hasExpiry": True,
            "validityMonths": 12,
        },
    )
    assert resp.status_code == 201, resp.text
    item = next(
        i
        for i in (await _state(async_client, h))["items"]
        if i["id"] == resp.json()["id"]
    )
    assert item["reference"] is True
    assert item["hasExpiry"] is False
    assert item["validityMonths"] is None


@pytest.mark.asyncio
async def test_add_library_item_to_one_company_and_mark_na(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    await _onboard(async_client, h, state)
    item = (
        await async_client.post(
            f"{API}/masters/compliance-items",
            headers=h,
            json={
                "subcategoryId": lib["subcategory"],
                "name": "Holding board resolution",
                "scope": "company",
                "companyTypeIds": [_company_type(state, "group")],
            },
        )
    ).json()["id"]

    body = {"entityId": "mbmt", "itemId": item}
    resp = await async_client.post(
        f"{API}/company-compliances/manual", headers=h, json=body
    )
    assert resp.status_code == 201, resp.text
    again = await async_client.post(
        f"{API}/company-compliances/manual", headers=h, json=body
    )
    assert again.status_code == 409
    row = _rows_of(await _state(async_client, h), "mbmt", item)[0]
    assert row["applicability"] == "added_manually"

    # Removing a company document = not applicable, with a reason.
    roc = _rows_of(await _state(async_client, h), "mbmt", lib["roc"])[0]
    resp = await async_client.post(
        f"{API}/site-compliances/{roc['id']}/not-applicable",
        headers=h,
        json={"reason": "Filed by the holding company"},
    )
    assert resp.status_code == 200, resp.text
    roc = _rows_of(await _state(async_client, h), "mbmt", lib["roc"])[0]
    assert roc["applicability"] == "not_applicable"

    # A site item cannot be added as a company document.
    resp = await async_client.post(
        f"{API}/company-compliances/manual",
        headers=h,
        json={"entityId": "mbmt", "itemId": lib["cto"]},
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_custom_documents_for_one_site_or_company(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    lib = await _library(async_client, h, state)
    site = (await _onboard(async_client, h, state)).json()["id"]
    other = (await _onboard(async_client, h, state, siteopsId="so-102")).json()["id"]

    resp = await async_client.post(
        f"{API}/custom-items",
        headers=h,
        json={
            "siteId": site,
            "subcategoryId": lib["subcategory"],
            "name": "Land lease deed",
            "reference": True,
            "ownerRole": "site_manager",
        },
    )
    assert resp.status_code == 201, resp.text
    item_id = resp.json()["itemId"]
    after = await _state(async_client, h)
    item = next(i for i in after["items"] if i["id"] == item_id)
    assert item["customSiteId"] == site
    assert item["reference"] is True and item["hasExpiry"] is False
    holders = [r for r in after["siteCompliances"] if r["itemId"] == item_id]
    assert [(r["siteId"], r["applicability"], r["ownerId"]) for r in holders] == [
        (site, "added_manually", "u-rohan")
    ]
    assert other not in {r["siteId"] for r in holders}

    # The same name twice for the same site conflicts; for a company it is fine.
    dup = {
        "siteId": site,
        "subcategoryId": lib["subcategory"],
        "name": "land lease deed",
    }
    assert (
        await async_client.post(f"{API}/custom-items", headers=h, json=dup)
    ).status_code == 409
    resp = await async_client.post(
        f"{API}/custom-items",
        headers=h,
        json={
            "entityId": "mbmt",
            "subcategoryId": lib["subcategory"],
            "name": "Land lease deed",
        },
    )
    assert resp.status_code == 201, resp.text
    company_item = resp.json()["itemId"]

    # Custom items never spread: a later company type change or new site skips them.
    await _onboard(async_client, h, state, siteopsId="so-103")
    after = await _state(async_client, h)
    assert len([r for r in after["siteCompliances"] if r["itemId"] == item_id]) == 1
    assert [
        r["entityId"] for r in after["siteCompliances"] if r["itemId"] == company_item
    ] == ["mbmt"]

    # Exactly one holder.
    both = {
        "siteId": site,
        "entityId": "mbmt",
        "subcategoryId": lib["subcategory"],
        "name": "X",
    }
    assert (
        await async_client.post(f"{API}/custom-items", headers=h, json=both)
    ).status_code == 422


@pytest.mark.asyncio
async def test_company_types_master(async_client, db_conn):
    h = await _admin(async_client, db_conn)
    state = await _state(async_client, h)
    assert {t["key"] for t in state["companyTypes"]} >= {"operating", "group"}
    try:
        resp = await async_client.post(
            f"{API}/masters/company-types", headers=h, json={"label": "Joint venture"}
        )
        assert resp.status_code == 201, resp.text
        jv = resp.json()
        assert jv["key"] == "joint_venture"
        dup = await async_client.post(
            f"{API}/masters/company-types", headers=h, json={"label": "joint  venture"}
        )
        assert dup.status_code == 409
        resp = await async_client.patch(
            f"{API}/masters/company-types/{jv['id']}",
            headers=h,
            json={"label": "JV", "active": False},
        )
        assert resp.status_code == 200, resp.text
        assert (resp.json()["label"], resp.json()["active"]) == ("JV", False)
        # The defaults cannot be switched off.
        resp = await async_client.patch(
            f"{API}/masters/company-types/{_company_type(state, 'operating')}",
            headers=h,
            json={"active": False},
        )
        assert resp.status_code == 422
    finally:
        db_conn.execute(
            "DELETE FROM esg_company_types WHERE key NOT IN ('operating', 'group')"
        )
