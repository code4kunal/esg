"""Alembic environment. Reads DATABASE_URL via app.core.config.get_settings()
(the single pinned source of env var names, SPEC.md §4) rather than
duplicating the URL in alembic.ini. Async because the app's driver is
asyncpg — asyncpg has no sync DBAPI, so migrations run through an
AsyncEngine + `connection.run_sync(...)`, the standard Alembic async
pattern."""

from __future__ import annotations

import asyncio

from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine, async_engine_from_config

from alembic import context
from app.core.config import get_settings
from app.db.base import metadata

config = context.config
settings = get_settings()
config.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

# No autogenerate support needed/used: the single migration in
# alembic/versions/ applies .claude/work/SCHEMA.sql verbatim, not
# metadata.create_all() — see that migration's own docstring for why.
target_metadata = metadata


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable: AsyncEngine = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
