# ESG Command backend. Phase 3 (SPEC.md §9): app/ now exists, built via uv —
# pyproject.toml is PEP 621/uv-native (not Poetry; poetry isn't part of this
# project's toolchain, see SPEC.md §12/Verified APIs).
#
# Build context is the REPO ROOT, not ./backend (see docker-compose.yml) —
# alembic/versions/0001_init.py reads .claude/work/SCHEMA.sql as the single
# source of truth for the schema (never a second hand-copied DDL); that file
# lives outside backend/, so the image needs repo-root context to reach it
# without duplicating it.

FROM python:3.12-slim AS base

COPY --from=ghcr.io/astral-sh/uv:0.11.25 /uv /uvx /usr/local/bin/

WORKDIR /app

COPY backend/pyproject.toml backend/uv.lock ./backend/
RUN cd backend && uv sync --no-dev --no-install-project --locked

COPY backend/ ./backend/
COPY .claude/work/SCHEMA.sql ./.claude/work/SCHEMA.sql
RUN cd backend && uv sync --no-dev --locked

WORKDIR /app/backend

EXPOSE 8000

CMD ["sh", "-c", "uv run --no-sync alembic upgrade head && uv run --no-sync uvicorn app.main:app --host 0.0.0.0 --port 8000"]
