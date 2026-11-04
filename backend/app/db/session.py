from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import get_settings

settings = get_settings()

# NullPool: each connection is opened fresh and closed on release, never
# reused across calls. Required here because the test suite runs each async
# test in its own event loop (pytest-asyncio, function-scoped loops per
# pyproject.toml) — a pooled asyncpg connection is bound to the loop it was
# created on, so a connection pool shared across tests/loops raises
# "Future attached to a different loop". NullPool sidesteps that entirely.
# hide_parameters=True: round-3 review HIGH finding — without it, any
# unhandled DBAPIError's string representation (which app/main.py's
# exception handlers log via logger.exception) includes the full bound
# parameter dict, e.g. esg_users.password_hash (argon2 hash material) and
# arbitrary user-entered PII (remarks, observation text, usernames).
engine = create_async_engine(
    settings.DATABASE_URL, poolclass=NullPool, hide_parameters=True
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine, class_=AsyncSession, expire_on_commit=False
)


async def get_db() -> AsyncGenerator[AsyncSession]:
    async with AsyncSessionLocal() as session:
        yield session
