---
title: "ADR-0011: PgBouncer transaction pooling with a per-process connection budget"
doc_type: explanation
status: "Accepted (implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/architecture/CONNECTION-BUDGET.md
  - docs/DEPLOYMENT.md
  - packages/db/src/tenant-scope.ts
---

# ADR-0011: PgBouncer transaction pooling with a per-process connection budget

- **Status:** Accepted (implemented)
- **Related:** [ADR-0001](ADR-0001-per-service-postgres-force-rls.md); `docs/architecture/CONNECTION-BUDGET.md`

## Context

About 134 PM2 processes (an HTTP and a worker process per service, plus web) each held pools of up to 10 direct connections, against a PostgreSQL server with a hard `max_connections`. Nineteen services also open a second, BYPASSRLS "scanner" pool for the outbox relay (cross-tenant scan).

## Decision

- Every DB process connects through PgBouncer on `localhost:6432` in **transaction** mode, with `DB_POOL_MAX=5` per process. Direct Postgres is `:5435` and is reserved for migrations and admin tasks.
- Tenant context must therefore be transaction-local: `set_config('app.tenant_id', ..., true)` inside each transaction (ADR-0001), since session state does not survive pooling.
- Budget numbers are derived from `ecosystem.config.js` itself rather than hand-maintained.

## Consequences

Known debt:

- The earlier fix regressed when the fleet grew from 33 to 65 DB-backed services; the budget document records two container-level bugs that would have rejected every service connection. PgBouncer sizing in `CLOUD-ARCH.md` still pre-dates the 67-service fleet.
- Pilot capacity: total connections are bounded by PostgreSQL `max_connections`; the budget must be re-derived whenever the process count changes.
- Anything relying on session-level state (advisory session locks, `SET` without `LOCAL`, prepared-statement assumptions) is unsafe; `pg_advisory_xact_lock` in the audit writer is deliberately the transaction-scoped form.
- Direct `:5435` DSNs remain defaults in several bootstrap and scanner paths and must be overridden in isolated environments.
