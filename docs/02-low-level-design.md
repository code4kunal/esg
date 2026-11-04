# ESG Command Module — Low-Level Design

Companion to `docs/01-specification.md` (what/why), `docs/03-database-schema.md` (data model), `docs/04-data-flow-diagrams.md` and `docs/05-flow-charts.md` (behavior). This document is the "how" for an engineer about to open the codebase: module boundaries, request lifecycle, and the algorithms behind the four trickiest endpoints.

---

## 1. Module layout

```
backend/
├── app/
│   ├── main.py                 # FastAPI app instance, router registration, CORS, /healthz
│   ├── core/
│   │   ├── config.py            # pydantic-settings — DATABASE_URL, JWT_SECRET_KEY,
│   │   │                        # JWT_ALGORITHM, EA_PLATFORM_BASE_URL, CORS_ORIGINS
│   │   └── security.py          # password hashing (argon2), JWT issue/verify (pyjwt),
│   │                            # get_current_principal() dependency, ea-platform exchange bridge
│   ├── db/
│   │   ├── session.py           # async_sessionmaker, get_db() dependency
│   │   └── base.py              # SQLAlchemy declarative base
│   ├── models/                  # SQLAlchemy ORM — one file per schema domain, column names
│   │   │                        # MUST match .claude/work/SCHEMA.sql exactly (that file is
│   │   │                        # the source of truth, not these models)
│   │   ├── org.py                 # org_entities, org_depots
│   │   ├── users.py               # esg_users
│   │   ├── rbac.py                # user_roles
│   │   ├── compliance.py          # compliance_types, compliance_records, compliance_auto_fields
│   │   ├── audit.py               # audits, audit_findings, esap_actions
│   │   ├── monitoring.py          # monitoring_params, monitoring_readings
│   │   ├── esms.py                # site_observations(+evidence), lab_tests, vehicle/water records
│   │   ├── indicators.py          # indicator_definitions, indicator_values, indicator_value_entries
│   │   ├── masters.py             # ghg_emission_factors(+history)
│   │   ├── vendors.py             # vendors, vendor_documents (+ policies/trainings)
│   │   ├── audit_trail.py         # audit_trail (immutability enforced by DB trigger, not ORM)
│   │   └── escalations.py         # escalations
│   ├── schemas/                 # Pydantic request/response models, mirrors models/ 1:1
│   ├── routers/                 # one file per SPEC.md §5 section — thin, delegate to services/
│   └── services/
│       ├── nc_register.py       # the 3-source union query (§4 below)
│       ├── ghg_calc.py          # the live-factor calculation (§5 below)
│       └── escalations.py       # SLA level computation, ported from esg-escalations.ts
├── alembic/
│   └── versions/0001_init.py    # executes .claude/work/SCHEMA.sql verbatim — ONE source
│                                 # of truth, not a second hand-maintained copy of the DDL
└── tests/                       # locked (.claude/tests.lock) — see docs/01-specification.md §6
```

**Rule enforced across this layout**: routers never touch SQLAlchemy directly for anything beyond trivial single-row CRUD — any query that joins across the aggregation boundaries (NC register, GHG calc, escalations) lives in `services/`, so the "where does this number come from" question always has exactly one file to answer it in.

---

## 2. Request lifecycle

```mermaid
flowchart LR
    Req(["Incoming request"]) --> CORS["CORS middleware"]
    CORS --> AuthDep["get_current_principal()\n(app/core/security.py)"]
    AuthDep -->|"decodes ESG JWT locally\n— no network call"| RoleDep["role-check dependency\n(per-router allow-list)"]
    RoleDep --> Router["app/routers/*.py"]
    Router -->|"simple CRUD"| ORM["SQLAlchemy model"]
    Router -->|"aggregation / multi-table"| Service["app/services/*.py"]
    ORM --> DB[("Postgres")]
    Service --> DB
    DB --> Router
    Router --> Resp(["JSON response"])
```

Every dependency in the chain is a plain FastAPI `Depends()` — no custom middleware stack beyond CORS, so the auth/role check is visible in each router's function signature, not hidden in a framework-level hook a reader has to go find separately.

---

## 3. Auth internals (`app/core/security.py`)

| Function | Responsibility |
|---|---|
| `hash_password(password: str) -> str` | `argon2.PasswordHasher().hash(...)` |
| `verify_password(hash: str, password: str) -> bool` | wraps `PasswordHasher().verify(...)`, catches `VerifyMismatchError` → `False` (never raises past this boundary) |
| `issue_token(user_id: UUID) -> str` | `jwt.encode({"sub": str(user_id), "exp": ...}, JWT_SECRET_KEY, algorithm="HS256")` — `algorithm` passed explicitly always, per the Phase 1/GROUND finding that `pyjwt` has no safe default |
| `exchange_ea_platform_token(token: str) -> str \| None` | `httpx.AsyncClient().get(f"{EA_PLATFORM_BASE_URL}/auth/me", headers={"Authorization": f"Bearer {token}"})`, called exactly once per `/auth/microsoft/exchange` request, never cached/retried into a per-request hot path |
| `get_current_principal(token: str = Depends(HTTPBearer()))` | decodes locally (`jwt.decode(token, JWT_SECRET_KEY, algorithms=["HS256"])`, `algorithms` passed explicitly — same grounding finding), loads `user_roles` by `sub`, raises `403` if no row |

---

## 4. NC Register algorithm (`app/services/nc_register.py`)

```
function get_nc_register(entity_id, depot_id, audience):
    overdue_permits = SELECT * FROM compliance_records
                       WHERE expiry_date < today()
                         AND deleted_at IS NULL
                         AND (entity_id filter) AND (depot_id filter)

    nc_findings = SELECT * FROM audit_findings
                  JOIN audits ON audit_findings.audit_id = audits.id
                  WHERE result = 'nc'
                    AND (entity_id filter via audits.entity_id)

    breaches = SELECT monitoring_readings.*, monitoring_params.limit_value
               FROM monitoring_readings
               JOIN monitoring_params ON monitoring_readings.param_id = monitoring_params.id
               WHERE monitoring_readings.value > monitoring_params.limit_value
                 AND (entity_id filter) AND (depot_id filter)

    items = normalize(overdue_permits) + normalize(nc_findings) + normalize(breaches)
    # normalize() maps each source's native shape to a common
    # {source_type, source_id, title, age_days, withheld_external, ...} shape

    if audience == "external":
        items = [i for i in items if not i.withheld_external]   # drop, don't flag

    return sorted(items, key=lambda i: i.age_days, reverse=True)  # oldest-open first
```

`age_days` for a permit is `today - expiry_date`; for an audit finding, `today - audit.conducted_on` (or `scheduled_on` if not yet conducted); for a breach, `today - end_of(period)`. None of these are stored columns — computed at read time, so the register is never stale relative to its sources.

---

## 5. GHG Calculation algorithm (`app/services/ghg_calc.py`)

```
function get_ghg(entity_id, period):
    rows = SELECT indicator_definitions.scope,
                  indicator_value_entries.actual,
                  ghg_emission_factors.factor
           FROM indicator_value_entries
           JOIN indicator_definitions
             ON indicator_value_entries.indicator_id = indicator_definitions.id
           JOIN indicator_values
             ON indicator_value_entries.indicator_value_id = indicator_values.id
           JOIN ghg_emission_factors
             ON indicator_definitions.ghg_factor_key = ghg_emission_factors.key   # <- the ONLY join
           WHERE indicator_values.project_id = entity_id
             AND indicator_values.period = period
             AND indicator_values.status = 'approved'       # unapproved numbers never enter a GHG ledger
             AND indicator_definitions.ghg_factor_key IS NOT NULL

    scope1 = sum(r.actual * r.factor for r in rows if r.scope == 'Scope 1')
    scope2_gross = sum(r.actual * r.factor for r in rows if r.scope == 'Scope 2' and not is_solar(r))
    solar_offset = sum(r.actual * r.factor for r in rows if is_solar(r))
    scope2 = scope2_gross - solar_offset
    scope3 = sum(r.actual * r.factor for r in rows if r.scope == 'Scope 3')

    return {
        "scope1": scope1, "scope2": scope2, "scope3": scope3,
        "net": scope1 + scope2 + scope3 - solar_offset,
    }
```

No literal emission factor appears anywhere in this function or anywhere else in the codebase — every multiplication reads `ghg_emission_factors.factor` from the query above. This is the direct fix for the historical bug (see `docs/04-data-flow-diagrams.md` DFD 3).

---

## 6. Optimistic concurrency (indicator workflow transitions)

```
function transition(indicator_value_id, new_status, expected_updated_at, actor):
    result = UPDATE indicator_values
             SET status = new_status, updated_at = now()
             WHERE id = indicator_value_id
               AND updated_at = expected_updated_at      # the guard
             RETURNING id

    if result.rowcount == 0:
        raise HTTPException(409)   # either not found, or someone else moved it first —
                                    # caller must GET again and retry with the fresh updated_at

    INSERT INTO audit_trail (actor_user_id, actor_username, actor_role,
                              record_type='indicator_values', record_id=indicator_value_id,
                              action=new_status, previous_status=..., new_status=new_status)
    # same DB transaction as the UPDATE above — both commit or both roll back
    COMMIT
```

---

## 7. Error-handling conventions

| Condition | HTTP status | Mechanism |
|---|---|---|
| Malformed / missing / expired JWT | `401` | `get_current_principal()` dependency |
| No `user_roles` row, or role not in endpoint's allow-list | `403` | role-check dependency |
| `audit_findings.result='nc'` with blank `remarks` | `400` | DB `CHECK` constraint caught and translated, OR validated in Pydantic before INSERT (implementation's choice per SPEC — either way, never a raw `500`) |
| `indicator_values/.../return` with blank `reason` | `400` | Pydantic field validation before the DB call |
| `PATCH .../ghg-factors/{id}` with blank `note` | `400` | Pydantic field validation |
| Stale `expected_updated_at` on a workflow transition | `409` | zero-rowcount `UPDATE ... WHERE updated_at = ...` (§6 above) |
| Unknown `project_id`/`site_id`/record id | `404` | FK lookup failure caught explicitly, not a generic DB error passthrough |
| `ea-platform` unreachable during `/auth/microsoft/exchange` | `503` | `httpx` connection error caught explicitly — native `/auth/login` is entirely unaffected since it never calls out |

---

## 8. Deployment view

```mermaid
flowchart TB
    subgraph compose["docker-compose.yml"]
        PG[("postgres:16-alpine\nport 5433->5432")]
        BE["backend\n(python:3.12-slim,\nuvicorn app.main:app)\nport 8000"]
        FE["frontend\n(existing root Dockerfile,\nvite preview)\nport 4173"]
    end
    BE -->|"DATABASE_URL"| PG
    FE -->|"VITE_API_URL\n(not yet wired — Phase 2 of the roadmap)"| BE
    BE -.->|"EA_PLATFORM_BASE_URL\n(login-time only)"| EA["ea-platform\n(external)"]
```

Migrations run via `alembic upgrade head` against the `backend` container's `DATABASE_URL` before `uvicorn` starts (entrypoint responsibility, not covered by the test suite — the test suite applies `SCHEMA.sql` directly for speed/determinism, bypassing Alembic; both read the same file, so they can't drift).

---

## 9. Testing strategy (already executed in Phase 2 of this ticket — see `docs/01-specification.md` §6)

- Real Postgres only (`testcontainers`, `postgres:16-alpine`), `SCHEMA.sql` applied verbatim — no sqlite/mock substitution, since this schema leans on real constraints/triggers/upserts that a lighter substitute wouldn't exercise honestly.
- `httpx.AsyncClient` over `ASGITransport` — no real network socket for in-process API calls.
- `ea-platform`'s `/auth/me` is the only network dependency and is narrowly mocked (scoped to its base URL only, so it doesn't also intercept in-process ASGI test traffic).
- Truncate-between-tests via `conftest.py`'s autouse fixture — each test starts from a clean, schema-applied database, not a full container respin (keeps the suite fast).
