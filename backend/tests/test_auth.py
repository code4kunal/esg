"""
Auth + RBAC (SPEC.md §4, §5.1) — AC-1, AC-2, AC-3, AC-3b, AC-3c, plus the
§8 edge case "ea-platform unreachable -> 503" and general auth-failure coverage
(rule 5: every FastAPI test suite covers 2xx/4xx/auth-failure/not-found).

All `app.*` imports are deferred into fixtures/test bodies (see conftest.py) so
a missing `app` package shows up as a clean per-test error, not a collection
failure for the whole file.
"""

from __future__ import annotations

import httpx
import jwt
import pytest
from conftest import (
    JWT_ALGORITHM,
    JWT_SECRET_KEY,
    auth_headers,
    seed_role,
    seed_user,
)


@pytest.mark.asyncio
async def test_ac1_no_role_row_gets_403_on_any_protected_endpoint(
    async_client, db_conn
):
    """AC-1: valid JWT, zero rows in user_roles -> 403 on *any* /api/v1/* call,
    never a silent default role. Picks GET /org/entities (an "any authenticated
    caller" endpoint per SPEC §5.2) specifically to prove the 403 is universal,
    not just on admin-gated routes."""
    seed_user(db_conn, "no.role.user", password="Str0ngPassw0rd!")
    # Deliberately NOT calling seed_role for this user.

    login_resp = await async_client.post(
        "/api/v1/auth/login",
        json={"username": "no.role.user", "password": "Str0ngPassw0rd!"},
    )
    assert login_resp.status_code == 200
    token = login_resp.json()["token"]

    resp = await async_client.get("/api/v1/org/entities", headers=auth_headers(token))
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_ac2_wrong_role_gets_403_on_admin_only_endpoint(async_client, db_conn):
    """AC-2: a site_manager calling admin-only POST /rbac/users -> 403."""
    user_id = seed_user(db_conn, "sam.manager", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "site_manager")

    login_resp = await async_client.post(
        "/api/v1/auth/login",
        json={"username": "sam.manager", "password": "Str0ngPassw0rd!"},
    )
    assert login_resp.status_code == 200
    token = login_resp.json()["token"]

    resp = await async_client.post(
        "/api/v1/rbac/users",
        headers=auth_headers(token),
        json={
            "username": "new.hire",
            "password": "AnotherStr0ngPass!",
            "display_name": "New Hire",
            "role": "esg_team",
        },
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_ac3_microsoft_exchange_calls_ea_platform_exactly_once_across_3_requests(
    async_client, db_conn, ea_platform_spy
):
    """AC-3: esg_users row username="priya.nair", active=true. Mocked
    ea-platform /auth/me resolves email "priya.nair@transvolt.in" ->
    POST /auth/microsoft/exchange is 200 with a valid ESG JWT, and the mocked
    ea-platform call happened exactly once across a 3-request sequence
    (exchange + 2 authenticated API calls using the issued token)."""
    user_id = seed_user(db_conn, "priya.nair", password="irrelevant-for-sso-path")
    seed_role(db_conn, user_id, "esg_team")

    ea_platform_spy.return_value = httpx.Response(
        200, json={"email": "priya.nair@transvolt.in", "full_name": "Priya Nair"}
    )

    exchange_resp = await async_client.post(
        "/api/v1/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    assert exchange_resp.status_code == 200
    token = exchange_resp.json()["token"]
    assert isinstance(token, str) and token

    # Cryptographic proof the issued token really is a validly-signed ESG JWT
    # (ASSUMPTION: HS256 + the JWT_SECRET_KEY env var this conftest sets —
    # see conftest.py's ASSUMPTION note; a different secret/algorithm choice
    # in Phase 3 only invalidates this one decode call, not the rest of the test).
    decoded = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
    assert decoded  # non-empty claims payload

    # Two further authenticated calls using the *same* issued token.
    whoami_1 = await async_client.get(
        "/api/v1/auth/whoami", headers=auth_headers(token)
    )
    whoami_2 = await async_client.get(
        "/api/v1/auth/whoami", headers=auth_headers(token)
    )
    assert whoami_1.status_code == 200
    assert whoami_2.status_code == 200
    assert whoami_1.json()["username"] == "priya.nair"

    assert ea_platform_spy.call_count == 1


@pytest.mark.asyncio
async def test_ac3b_microsoft_exchange_no_matching_user_returns_404_and_no_auto_provision(
    async_client, db_conn, ea_platform_spy
):
    """AC-3b: resolved email's username prefix has no matching esg_users row ->
    404, and no esg_users row gets silently created (no auto-provisioning)."""
    ea_platform_spy.return_value = httpx.Response(
        200, json={"email": "ghost.user@transvolt.in", "full_name": "Ghost User"}
    )

    resp = await async_client.post(
        "/api/v1/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    assert resp.status_code == 404

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) FROM esg_users WHERE username = %s", ("ghost.user",)
        )
        (count,) = cur.fetchone()
    assert count == 0


@pytest.mark.asyncio
async def test_ac3c_native_login_never_calls_ea_platform(
    async_client, db_conn, ea_platform_spy
):
    """AC-3c: correct username/password via POST /auth/login -> 200 + valid ESG
    JWT, and *zero* calls to ea-platform (native path never touches it)."""
    seed_user(db_conn, "zara.khan", password="Str0ngPass!23")

    resp = await async_client.post(
        "/api/v1/auth/login",
        json={"username": "zara.khan", "password": "Str0ngPass!23"},
    )
    assert resp.status_code == 200
    token = resp.json()["token"]
    decoded = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
    assert decoded

    assert ea_platform_spy.call_count == 0


@pytest.mark.asyncio
async def test_ac3c_login_wrong_password_returns_401(async_client, db_conn):
    """Complements AC-3c: wrong password on an existing account must not 200."""
    seed_user(db_conn, "zara.khan", password="Str0ngPass!23")

    resp = await async_client.post(
        "/api/v1/auth/login",
        json={"username": "zara.khan", "password": "WrongPassword!"},
    )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_edgecase_ea_platform_unreachable_returns_503_not_500(
    async_client, db_conn, ea_platform_spy
):
    """SPEC §8 edge case: ea-platform unreachable during /auth/microsoft/exchange
    -> 503, never a 500 or a silent anonymous fallback."""
    seed_user(db_conn, "priya.nair", password="irrelevant-for-sso-path")

    ea_platform_spy.side_effect = httpx.ConnectError("connection refused")

    resp = await async_client.post(
        "/api/v1/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    assert resp.status_code == 503


@pytest.mark.asyncio
async def test_edgecase_ea_platform_401_maps_to_401_not_503(
    async_client, db_conn, ea_platform_spy
):
    """Phase 4 LOW finding: ea-platform rejecting the caller's own
    ea_platform_token (401/403 — a client error, retrying won't help) used
    to be folded into the same blanket 503 as a genuine ea-platform outage."""
    seed_user(db_conn, "priya.nair", password="irrelevant-for-sso-path")

    ea_platform_spy.return_value = httpx.Response(401, json={"detail": "bad token"})

    resp = await async_client.post(
        "/api/v1/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_edgecase_ea_platform_malformed_json_body_returns_503_not_500(
    async_client, db_conn, ea_platform_spy
):
    """Phase 4 LOW finding: a 200 response from ea-platform whose body isn't
    valid JSON (or is JSON missing "email") used to raise an unhandled
    exception inside the route -> 500, instead of a clean 503."""
    seed_user(db_conn, "priya.nair", password="irrelevant-for-sso-path")

    ea_platform_spy.return_value = httpx.Response(200, content=b"not json at all")

    resp = await async_client.post(
        "/api/v1/auth/microsoft/exchange", json={"ea_platform_token": "fake-ms-token"}
    )
    assert resp.status_code == 503


@pytest.mark.asyncio
async def test_missing_bearer_token_returns_401(async_client):
    """General auth-failure coverage (rule 5): no Authorization header at all."""
    resp = await async_client.get("/api/v1/org/entities")
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_malformed_bearer_token_returns_401(async_client):
    """General auth-failure coverage (rule 5): garbage/undecodable bearer token."""
    resp = await async_client.get(
        "/api/v1/org/entities", headers=auth_headers("not-a-real-jwt-token")
    )
    assert resp.status_code == 401
