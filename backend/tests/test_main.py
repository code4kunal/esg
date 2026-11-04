"""app/main.py — DB exception classification + healthz liveness.

Round-2 adversarial review HIGH finding: the original fix for "an invalid
enum string reaching Postgres 500s instead of 400" caught the broad
`sqlalchemy.exc.DBAPIError` base class, which also covers `OperationalError`
(a real DB outage) — misreporting an outage as a 400 bad-input error, with
no traceback logged and no way for health-check-based alerting to see it
(`healthz` never touched the DB). `test_data_error_maps_to_400_not_500` and
`test_operational_error_maps_to_503_not_400` prove, through the real FastAPI
exception-handler dispatch (not a direct unit call on the handler function),
that a `DataError` 400s and an `OperationalError` 503s — distinctly.

Round-3 adversarial review HIGH finding: this file's original
`test_healthz_returns_503_when_db_is_down` synthesized an `OperationalError`
from an overridden `get_db` dependency rather than inducing a real
connection failure — it could pass even though `healthz` never actually
touched a real unreachable database, because `sqlalchemy.exc.DBAPIError`
(what `OperationalError` is) is only raised for a failure during `execute()`
on an ALREADY-OPEN connection. A failure during the initial `connect()`
itself — the actual "Postgres is down" case — propagates as the raw
underlying `OSError` subclass (verified directly: pointing a real
`DATABASE_URL` at a closed port raises `ConnectionRefusedError`, which is
NOT a `DBAPIError`). `test_real_unreachable_database_returns_503_not_500`
below replaces that test, driving an actual TCP connection attempt against
a closed port through the real SQLAlchemy/asyncpg stack instead of
synthesizing the exception.
"""

from __future__ import annotations

import pytest
from conftest import auth_headers, seed_role, seed_user
from sqlalchemy import text
from sqlalchemy.exc import DataError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool


async def _login(async_client, username: str, password: str) -> str:
    resp = await async_client.post(
        "/api/v1/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200
    return resp.json()["token"]


def _override_get_db(exc: Exception):
    from app.db.session import get_db
    from app.main import app

    async def _broken_get_db():
        raise exc

    app.dependency_overrides[get_db] = _broken_get_db
    return get_db


@pytest.mark.asyncio
async def test_data_error_maps_to_400_not_500(async_client, db_conn):
    """A malformed value that reaches Postgres (DataError, e.g. an invalid
    enum literal) must 400, not 500."""
    from app.main import app

    user_id = seed_user(db_conn, "dataerror.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "admin")
    token = await _login(async_client, "dataerror.admin", "Str0ngPassw0rd!")

    key = _override_get_db(
        DataError(
            "SELECT ...", None, Exception('invalid input value for enum: "bogus"')
        )
    )
    try:
        resp = await async_client.get(
            "/api/v1/org/entities", headers=auth_headers(token)
        )
    finally:
        del app.dependency_overrides[key]

    assert resp.status_code == 400
    assert resp.json()["detail"] == "invalid request data"


@pytest.mark.asyncio
async def test_operational_error_maps_to_503_not_400(async_client, db_conn):
    """Round-2 regression this test guards against: a genuine DB outage
    (OperationalError, a DBAPIError subclass but NOT a DataError) must 503,
    never fall into the same 400 bucket as a bad-input DataError — a 400
    here would tell monitoring "client sent bad data" for what is actually
    "the database is down". This proves the handler-dispatch classification
    itself (DataError -> data_error_handler, OperationalError ->
    dbapi_error_handler, by exact-type-then-MRO per Starlette's exception
    middleware) is correct; it is deliberately a unit-level proof of
    dispatch logic, not an end-to-end outage simulation — see
    test_real_unreachable_database_returns_503_not_500 below for that."""
    from app.main import app

    user_id = seed_user(db_conn, "opserror.admin", password="Str0ngPassw0rd!")
    seed_role(db_conn, user_id, "admin")
    token = await _login(async_client, "opserror.admin", "Str0ngPassw0rd!")

    key = _override_get_db(
        OperationalError("SELECT ...", None, Exception("connection refused"))
    )
    try:
        resp = await async_client.get(
            "/api/v1/org/entities", headers=auth_headers(token)
        )
    finally:
        del app.dependency_overrides[key]

    assert resp.status_code == 503
    assert resp.json()["detail"] == "database temporarily unavailable"


@pytest.mark.asyncio
async def test_healthz_returns_200_when_db_is_up(async_client):
    resp = await async_client.get("/api/v1/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


@pytest.mark.asyncio
async def test_real_unreachable_database_returns_503_not_500(async_client):
    """Round-3 adversarial review HIGH finding, verified directly this
    session: a real connection failure (not a synthesized exception) raises
    `ConnectionRefusedError` — an `OSError`, not a `sqlalchemy.exc.DBAPIError`
    — and previously propagated as an unhandled 500. This points a REAL
    engine at a closed local port and lets the actual asyncpg/SQLAlchemy
    connect() failure happen; `os_error_handler` in app/main.py must catch
    it and 503."""
    from app.db.session import get_db
    from app.main import app

    bad_engine = create_async_engine(
        "postgresql+asyncpg://esg:test@127.0.0.1:59999/esg", poolclass=NullPool
    )
    bad_session_local = async_sessionmaker(
        bind=bad_engine, class_=AsyncSession, expire_on_commit=False
    )

    async def _unreachable_get_db():
        async with bad_session_local() as session:
            yield session

    app.dependency_overrides[get_db] = _unreachable_get_db
    try:
        resp = await async_client.get("/api/v1/healthz")
    finally:
        del app.dependency_overrides[get_db]
        await bad_engine.dispose()

    assert resp.status_code == 503
    assert resp.json()["detail"] == "database temporarily unavailable"


class _FakeRequestUrl:
    path = "/api/v1/fake"


class _FakeRequest:
    method = "POST"
    url = _FakeRequestUrl()


@pytest.mark.asyncio
async def test_db_error_logging_does_not_leak_bound_parameter_values(
    caplog, apply_schema
):
    """Round-3 adversarial review HIGH finding, verified directly this
    session: `logger.exception()` in the DB error handlers logs the active
    exception's traceback via `exc_info=True`, and a `sqlalchemy.exc.
    StatementError`'s own `str()` includes the full bound-parameter dict —
    e.g. `esg_users.password_hash` (argon2 hash material) — unless the
    engine is created with `hide_parameters=True`. This drives a REAL
    `DataError` through the app's real engine (not a crafted exception
    object) with a parameter containing an unmistakable secret marker, and
    asserts that marker never appears in anything logged."""
    import logging

    from sqlalchemy.exc import DBAPIError

    from app.db.session import engine
    from app.main import dbapi_error_handler

    secret_marker = "SECRET_PASSWORD_HASH_MARKER_zx91q"
    session_local = async_sessionmaker(
        bind=engine, class_=AsyncSession, expire_on_commit=False
    )

    caplog.set_level(logging.DEBUG, logger="esg_command")
    async with session_local() as session:
        try:
            # Deliberately malformed: casting an arbitrary string to uuid
            # fails as a real DBAPIError, with the secret-bearing value as
            # a genuinely bound statement parameter (not string-interpolated).
            await session.execute(
                text("SELECT CAST(:password_hash AS uuid)"),
                {"password_hash": secret_marker},
            )
            pytest.fail("expected a DBAPIError, but the statement succeeded")
        except DBAPIError as exc:
            await dbapi_error_handler(_FakeRequest(), exc)

    assert secret_marker not in caplog.text
