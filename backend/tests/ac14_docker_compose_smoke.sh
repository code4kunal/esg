#!/usr/bin/env bash
# AC-14 (SPEC.md §7) smoke check — NOT a pytest case.
#
# "Given a clean checkout of this worktree, when `docker compose up` is run,
# then `postgres` reaches healthy, `backend` starts and `GET /api/v1/healthz`
# returns 200, and `frontend` serves on its configured port — all from one
# command, no manual steps."
#
# This cannot be expressed as a pytest test today: it requires a repo-root
# `docker-compose.yml` and `backend/app/main.py`, neither of which exist yet
# (SPEC.md §7 flags this explicitly: "this AC cannot pass until Phase 3 adds
# the FastAPI app itself — tracked, not claimed done in this spec"). Rather
# than silently drop AC-14 from this test suite's coverage, it is captured
# here as a standalone, runnable script for whoever lands the Phase 3/4
# docker-compose.yml.
#
# Usage (once docker-compose.yml + app/main.py exist):
#   ./backend/tests/ac14_docker_compose_smoke.sh
#
# Expected failure mode *today*: `docker compose up` will fail outright
# (no docker-compose.yml at the repo root) — that is the correct RED state
# for this ticket, same reasoning as every pytest test in this directory.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

if [[ ! -f docker-compose.yml ]]; then
  echo "AC-14 FAIL: docker-compose.yml not found at repo root ($REPO_ROOT)." >&2
  echo "Expected until Phase 3/4 lands it — see SPEC.md §7, §9." >&2
  exit 1
fi

cleanup() {
  docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker compose up -d --wait

postgres_status="$(docker compose ps --format '{{.Service}} {{.Health}}' | awk '$1=="postgres"{print $2}')"
if [[ "$postgres_status" != "healthy" ]]; then
  echo "AC-14 FAIL: postgres service health is '$postgres_status', expected 'healthy'." >&2
  exit 1
fi

backend_port="${ESG_BACKEND_PORT:-8000}"
if ! curl -fsS "http://localhost:${backend_port}/api/v1/healthz" >/dev/null; then
  echo "AC-14 FAIL: GET /api/v1/healthz on backend did not return 200." >&2
  exit 1
fi

frontend_port="${ESG_FRONTEND_PORT:-3000}"
if ! curl -fsS "http://localhost:${frontend_port}/" >/dev/null; then
  echo "AC-14 FAIL: frontend did not respond on its configured port." >&2
  exit 1
fi

echo "AC-14 PASS: postgres healthy, backend /api/v1/healthz 200, frontend serving."
