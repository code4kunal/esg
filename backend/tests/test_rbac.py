"""SPEC.md §5.1 — admin-only user + role provisioning.

Round-2 adversarial review MED finding: `PATCH /rbac/users/{id}` used
`entity_scope = COALESCE(:entity_scope, entity_scope)`, which made an
explicit `{"entity_scope": null}` indistinguishable from omitting the key
entirely — an admin had no way to un-scope a user once scoped, now that
entity_scope is actually enforced everywhere."""

from __future__ import annotations

import pytest
from conftest import auth_headers, seed_org_entity, seed_role, seed_user


async def _login(async_client, username: str, password: str) -> str:
    resp = await async_client.post(
        "/api/v1/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200
    return resp.json()["token"]


@pytest.mark.asyncio
async def test_patch_entity_scope_to_null_actually_unscopes_the_user(
    async_client, db_conn
):
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    admin_id = seed_user(db_conn, "rbac.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, admin_id, "admin")
    admin_token = await _login(async_client, "rbac.admin", "Str0ngPassw0rd!")

    target_id = seed_user(db_conn, "rbac.target", password="Str0ngPassw0rd!")
    seed_role(db_conn, target_id, "site_manager", entity_scope=entity_id)

    patch_resp = await async_client.patch(
        f"/api/v1/rbac/users/{target_id}",
        headers=auth_headers(admin_token),
        json={"entity_scope": None},
    )
    assert patch_resp.status_code == 200

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT entity_scope FROM user_roles WHERE user_id = %s", (str(target_id),)
        )
        (entity_scope_after,) = cur.fetchone()
    assert entity_scope_after is None


@pytest.mark.asyncio
async def test_patch_without_entity_scope_key_leaves_existing_scope_untouched(
    async_client, db_conn
):
    """Omitting the key entirely must behave differently from sending an
    explicit null — this is the distinction the fix is actually about."""
    entity_id = seed_org_entity(db_conn, "mbmt", "MBMT")
    admin_id = seed_user(db_conn, "rbac.admin2", password="Str0ngPassw0rd!")
    seed_role(db_conn, admin_id, "admin")
    admin_token = await _login(async_client, "rbac.admin2", "Str0ngPassw0rd!")

    target_id = seed_user(db_conn, "rbac.target2", password="Str0ngPassw0rd!")
    seed_role(db_conn, target_id, "site_manager", entity_scope=entity_id)

    patch_resp = await async_client.patch(
        f"/api/v1/rbac/users/{target_id}",
        headers=auth_headers(admin_token),
        json={"active": True},
    )
    assert patch_resp.status_code == 200

    with db_conn.cursor() as cur:
        cur.execute(
            "SELECT entity_scope FROM user_roles WHERE user_id = %s", (str(target_id),)
        )
        (entity_scope_after,) = cur.fetchone()
    assert str(entity_scope_after) == str(entity_id)
