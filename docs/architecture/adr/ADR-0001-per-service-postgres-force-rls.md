---
title: "ADR-0001: Per-service PostgreSQL database with FORCE row-level security"
doc_type: explanation
status: "Accepted (implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/architecture/SYSTEM-ARCHITECTURE.md
  - docs/design/DATA-ARCH.md
  - docs/design/SECURITY-ARCH.md
  - services/admin-service/migrations/0005_rls_tenant_isolation.sql
  - packages/db/src/tenant-scope.ts
  - packages/db/src/tenant-tx.ts
---

# ADR-0001: Per-service PostgreSQL database with FORCE row-level security

- **Status:** Accepted (implemented)
- **Related:** [ADR-0002](ADR-0002-three-axis-tenancy-pool-silo-shard.md), [ADR-0003](ADR-0003-transactional-outbox-over-sqs.md)

## Context

CivitasOne is a multi-tenant ERP for Indian Government, PSU and MSME tenants with 66 DB-backed services. Two isolation questions had to be settled together: how services are separated from each other, and how tenants are separated inside a service.

A shared schema across services would couple release trains and allow cross-service joins. Tenant isolation done only in application `WHERE tenant_id = ?` clauses fails open on a single forgotten predicate.

## Decision

1. **One database and pg schema per service.** Migrations live in `services/<svc>/migrations/`. There is no cross-service SQL; services exchange data through HTTP reads and bus events (see ADR-0003).
2. **Pool tenants are isolated by `tenant_id` plus `FORCE ROW LEVEL SECURITY`.** Policies use `tenant_id = current_tenant_id()`, where `current_tenant_id()` reads the `app.tenant_id` GUC (for example `services/admin-service/migrations/0005_rls_tenant_isolation.sql`). `FORCE` makes the policy bind the table owner as well.
3. **The tenant GUC is transaction-local.** `set_config('app.tenant_id', <tid>, true)` is issued inside each transaction (`packages/db/src/tenant-scope.ts`, `tenant-tx.ts`, `tenant-db.ts`, `raw-tenant-guc.ts`). The `true` (local) flag makes this safe under PgBouncer transaction pooling. The request path stores the verified tenant in `AsyncLocalStorage`; consumers set scope from the message envelope's `tenantId`.
4. **Service login roles are `NOSUPERUSER NOBYPASSRLS`** on a fresh cluster (`services/admin-service/migrations/0018_nobypassrls_service_roles.sql`), so the engine, not the app, enforces isolation.

## Consequences

Positive:

- Independent deployability and schema evolution per service; a forgotten `WHERE` clause still cannot cross tenants.
- RLS stays on in every deployment tier as defence in depth (including silo; see ADR-0002).

Costs and known debt (stated honestly):

- **Coverage is a migration count, not a proof.** 691 migration files contain `FORCE ROW LEVEL SECURITY` at the audited baseline; table-level coverage across the fleet is unproven (SAD assumption 8).
- **Isolation depends on role setup.** Eleven scanner pools are deliberately `BYPASSRLS`, and there is no fleet startup assertion on `rolbypassrls` (SECURITY-ARCH A2, A16).
- **`_outbox.messages` is deliberately exempt** from RLS (`services/audit-service/migrations/0024_outbox_messages_drop_rls.sql`): the relay polls with no tenant GUC and would see zero rows under FORCE RLS. RLS has re-appeared on that table before and stalled a relay on a pilot database; this is a known drift hazard.
- Operating 66 databases multiplies migrations, backups and connections. Backup script covers 33 of 66 databases and excludes Keycloak; WAL archiving is not configured (SAD Data architecture).
- Older docs (`RLS-ENGAGEMENT-RUNBOOK.md`, `PLATFORM-REVIEW-2026-06.md`) still say RLS is dormant; they are stale.
