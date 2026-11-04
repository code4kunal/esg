"""Shared SQLAlchemy Core metadata registry.

This backend's canonical DDL is `.claude/work/SCHEMA.sql`, applied verbatim by
the single Alembic migration (`alembic/versions/0001_init.py`). All query
logic uses raw parameterized `sqlalchemy.text()` against that schema (see
docs/06-implementation.md §3's judgment call #1) rather than Core `Table`
objects; `metadata` exists only so `alembic/env.py` has a `target_metadata`
to bind to — it is never used to *generate* schema (no
`metadata.create_all()` anywhere), which would create a second, parallel DDL
source that could drift from SCHEMA.sql.
"""

from __future__ import annotations

from sqlalchemy import MetaData

metadata = MetaData()
