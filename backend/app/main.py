"""ESG Command Module backend — FastAPI entrypoint (SPEC.md §9)."""

from __future__ import annotations

import asyncio
import logging
import math
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import DataError, DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import get_settings
from app.db.session import get_db
from app.routers import (
    access,
    aggregation,
    alert_settings,
    audits,
    compliance,
    data_portal,
    email_settings,
    escalations,
    esms,
    indicators,
    inspection_checklist,
    investors,
    masters,
    monitoring,
    org,
    policies,
    rbac,
    reports,
    site_actions,
    site_assurance,
    site_findings,
    site_imports,
    site_lifecycle,
    site_monitoring,
    site_monthly,
    site_setup,
    siteops_lookup,
    uploads,
    vendors,
)
from app.routers import auth as auth_router
from app.services import daily_escalations
from app.services.permission_sync import sync_permissions_to_siteops

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("esg_command")

settings = get_settings()

_background: set[asyncio.Task] = set()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Register ESG's permissions with SiteOps in the background, so a slow or
    # unreachable SiteOps never delays start-up (services/permission_sync.py).
    task = asyncio.create_task(sync_permissions_to_siteops())
    _background.add(task)
    task.add_done_callback(_background.discard)
    timer = (
        asyncio.create_task(daily_escalations.run_forever())
        if settings.ESG_ESCALATION_TIMER
        else None
    )
    yield
    if timer:
        timer.cancel()


app = FastAPI(title="ESG Command Module Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # report downloads carry their file name here
    expose_headers=["Content-Disposition"],
)


def _sanitize_non_finite_floats(obj):
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else str(obj)
    if isinstance(obj, dict):
        return {k: _sanitize_non_finite_floats(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize_non_finite_floats(v) for v in obj]
    return obj


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Round-2 review finding, discovered while testing the Decimal-vs-float
    fix on `IndicatorValueCreate.values`: Python's (and therefore FastAPI's)
    JSON parser accepts the non-standard `NaN`/`Infinity` tokens. A field
    that rejects one of these (e.g. `Decimal`, or `float` with
    `allow_inf_nan=False`) produces a `RequestValidationError` whose
    `errors()` echoes the raw invalid value back — including the actual
    `nan`/`inf` Python float. FastAPI's *default* handler for this exception
    then crashes trying to render that float with Starlette's
    spec-compliant (`allow_nan=False`) JSON encoder, turning a clean 422
    into an unhandled 500. This mirrors FastAPI's own default handler
    (`fastapi.exception_handlers.request_validation_exception_handler`)
    exactly, except the echoed values are sanitized to a string first."""
    return JSONResponse(
        status_code=422,
        content={"detail": _sanitize_non_finite_floats(jsonable_encoder(exc.errors()))},
    )


def _log_db_error(level: int, label: str, request: Request, exc: BaseException) -> None:
    """Round-3 adversarial review HIGH finding: logging `exc.orig` (or the
    exception's own traceback via `exc_info=True`) is NOT safe even with
    `engine.hide_parameters=True` on `app/db/session.py`'s engine.
    `hide_parameters` only redacts SQLAlchemy's OWN `[parameters: ...]`
    annotation — it does nothing for the underlying driver exception's OWN
    message, which for several real asyncpg error classes (confirmed
    directly: "invalid input for query argument $1: 'VALUE'" on a bad UUID
    cast, the exact shape of the enum/type-mismatch case these handlers
    exist for) embeds the raw invalid value verbatim in its own text —
    including, in production, a bad `password_hash` or other PII bound as a
    statement parameter. Logging only the exception's TYPE NAME (never its
    message or a traceback) is the only safe option here, confirmed by
    reproducing the leak with the previous `logger.exception(..., exc.orig)`
    form and verifying this form no longer reproduces it."""
    logger.log(
        level,
        "%s method=%s path=%s exc_type=%s",
        label,
        request.method,
        request.url.path,
        type(getattr(exc, "orig", exc)).__name__,
    )


@app.exception_handler(IntegrityError)
async def integrity_error_handler(
    request: Request, exc: IntegrityError
) -> JSONResponse:
    """Defensive fallback: any DB constraint violation (CHECK/UNIQUE/FK) that
    slipped past app-layer validation surfaces as a clean 400, never a raw
    500 — the same principle AC-4 names explicitly for the audit_findings
    CHECK, applied generically."""
    _log_db_error(logging.WARNING, "integrity_error", request, exc)
    return JSONResponse(status_code=400, content={"detail": "constraint violation"})


@app.exception_handler(DataError)
async def data_error_handler(request: Request, exc: DataError) -> JSONResponse:
    """Phase 4 MED finding: only IntegrityError was caught — an invalid enum
    string or other malformed value that reaches Postgres (e.g. a value that
    passed Pydantic but violates a column's type/enum at the DB layer) raises
    DataError (IntegrityError's sibling, not its subclass) and 500'd with no
    log trail. Caught generically here as a clean 400.

    Round-2 review regression fix: the first version of this handler caught
    the much broader `DBAPIError` base class, which also covers
    `OperationalError`/`InterfaceError` (a real DB outage) — misreporting a
    genuine 503-grade outage as a 400 bad-input error. `DataError` alone is
    Postgres's own classification for "the statement reached me but a value
    was malformed for its column type" (verified via
    `asyncpg.exceptions.InvalidTextRepresentationError.__mro__`, which SQLAlchemy's
    asyncpg dialect translates to `sqlalchemy.exc.DataError`) — it is never
    raised for a connectivity/server problem."""
    _log_db_error(logging.ERROR, "data_error", request, exc)
    return JSONResponse(status_code=400, content={"detail": "invalid request data"})


@app.exception_handler(DBAPIError)
async def dbapi_error_handler(request: Request, exc: DBAPIError) -> JSONResponse:
    """Catch-all for every other DBAPIError subclass not already handled
    above (OperationalError, InterfaceError, ProgrammingError, InternalError,
    ...) — these indicate a real outage or a backend bug, not a client
    mistake, so they 503 (not 400)."""
    _log_db_error(logging.ERROR, "dbapi_error", request, exc)
    return JSONResponse(
        status_code=503, content={"detail": "database temporarily unavailable"}
    )


@app.exception_handler(OSError)
async def os_error_handler(request: Request, exc: OSError) -> JSONResponse:
    """Round-3 review HIGH finding: `dbapi_error_handler` above only ever
    catches `sqlalchemy.exc.DBAPIError`, which SQLAlchemy raises for a
    failure during `execute()` on an ALREADY-OPEN connection. A failure
    during the initial `connect()` itself (Postgres genuinely unreachable —
    refused, DNS failure, timeout) propagates as the raw underlying
    `OSError` subclass (e.g. `ConnectionRefusedError`), which is NOT a
    `DBAPIError` and previously fell through to an unhandled 500. Verified
    directly against a real connection refusal (`DATABASE_URL` pointed at a
    closed port) — this is the actual "database down" case `healthz`
    exists to surface as 503, not the narrower "query failed on an open
    connection" case `dbapi_error_handler` covers."""
    _log_db_error(logging.ERROR, "connection_error", request, exc)
    return JSONResponse(
        status_code=503, content={"detail": "database temporarily unavailable"}
    )


API_PREFIX = "/api/v1"

app.include_router(auth_router.router, prefix=API_PREFIX)
app.include_router(rbac.router, prefix=API_PREFIX)
app.include_router(org.router, prefix=API_PREFIX)
app.include_router(compliance.router, prefix=API_PREFIX)
app.include_router(audits.router, prefix=API_PREFIX)
app.include_router(monitoring.router, prefix=API_PREFIX)
app.include_router(esms.router, prefix=API_PREFIX)
app.include_router(esms.vehicle_data_router, prefix=API_PREFIX)
app.include_router(esms.drinking_water_router, prefix=API_PREFIX)
app.include_router(esms.waste_water_router, prefix=API_PREFIX)
app.include_router(indicators.router, prefix=API_PREFIX)
app.include_router(indicators.definitions_router, prefix=API_PREFIX)
app.include_router(masters.router, prefix=API_PREFIX)
app.include_router(aggregation.router, prefix=API_PREFIX)
app.include_router(policies.router, prefix=API_PREFIX)
app.include_router(uploads.router, prefix=API_PREFIX)
app.include_router(vendors.router, prefix=API_PREFIX)
app.include_router(site_setup.router, prefix=API_PREFIX)
app.include_router(site_monthly.router, prefix=API_PREFIX)
app.include_router(alert_settings.router, prefix=API_PREFIX)
app.include_router(escalations.router, prefix=API_PREFIX)
app.include_router(email_settings.router, prefix=API_PREFIX)
app.include_router(site_lifecycle.router, prefix=API_PREFIX)
app.include_router(site_actions.router, prefix=API_PREFIX)
app.include_router(site_findings.router, prefix=API_PREFIX)
app.include_router(site_monitoring.router, prefix=API_PREFIX)
app.include_router(data_portal.router, prefix=API_PREFIX)
app.include_router(site_assurance.router, prefix=API_PREFIX)
app.include_router(site_imports.router, prefix=API_PREFIX)
app.include_router(reports.router, prefix=API_PREFIX)
app.include_router(investors.router, prefix=API_PREFIX)
app.include_router(inspection_checklist.router, prefix=API_PREFIX)
app.include_router(access.router, prefix=API_PREFIX)
app.include_router(siteops_lookup.router, prefix=API_PREFIX)


@app.get(f"{API_PREFIX}/healthz")
async def healthz(session: Annotated[AsyncSession, Depends(get_db)]) -> dict:
    # Round-2 review HIGH finding: healthz never touched the DB, so a real
    # Postgres outage (now correctly 503'd by dbapi_error_handler above)
    # stayed invisible to any health-check-based alerting.
    await session.execute(text("SELECT 1"))
    return {"status": "ok"}
