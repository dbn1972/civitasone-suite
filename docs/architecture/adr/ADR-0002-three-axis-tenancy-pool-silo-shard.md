---
title: "ADR-0002: Three-axis tenancy (pool, silo, shard) behind one tenant router"
doc_type: explanation
status: "Accepted (partially implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/architecture/MULTI-TENANCY.md
  - docs/architecture/SYSTEM-ARCHITECTURE.md
  - packages/db/src/tenant-router.ts
  - packages/db/src/create-tenant-db.ts
  - services/estab-service/src/shared/db.ts
---

# ADR-0002: Three-axis tenancy (pool, silo, shard) behind one tenant router

- **Status:** Accepted (partially implemented)
- **Related:** [ADR-0001](ADR-0001-per-service-postgres-force-rls.md); `docs/architecture/MULTI-TENANCY.md` (authoritative for silo design and status)

## Context

Small tenants need density; large Government and PSU tenants need physical separation. All-silo costs 10 to 50 times the overhead for small tenants; all-pool gives no physical guarantee. A forked codebase per tier was rejected.

## Decision

A tenant's tier is a data flag, not a fork. One codebase serves every tier through a tenant-aware connection router in `packages/db`:

- `TenantTier = "pool" | "silo" | "shard"` (`packages/db/src/tenant-router.ts:23`).
- **Pool (default):** shared per-service database isolated by RLS (ADR-0001).
- **Silo (premium):** one dedicated database per tenant hosting every service schema. The default resolver is env-driven; with no configuration every tenant is pool.
- **Shard:** a pool database shared by a subset of tenants, selected by `TENANT_SHARD_MAP` (JSON of tenantId to DSN, `envShardResolver()`, `tenant-router.ts:77-103`). Tenants absent from the map fall back to pool.
- Services reach the router through `dbFor`, `sqlClientFor`, `tierOf` and `dbForRead` (`createTenantDb`, `packages/db/src/create-tenant-db.ts`).

## Consequences

Implemented:

- The router, both resolvers and the `createTenantDb` factory. 65 of 66 services expose the router API through a codemod-generated `src/shared/db.ts`; `estab-service` carries its own (`services/estab-service/src/shared/db.ts:53-69`).
- Registry columns (`isolation_tier`, `db_dsn_ref`, `kms_key_ref`), the `isolation_changed` event, an `install.silo_provisions` state machine and `scripts/dev/provision-silo-tenant.mjs`.

Known gaps (why this is "partially implemented"):

- **Silo call-site conversion is confirmed in `estab-service` only.** A grep of `services/*/src` found `dbFor(`, `sqlClientFor(` or `dbForRead(` calls outside `shared/db.ts` solely there (the notifications read path). Elsewhere services still use the pool client, so a silo flag would not yet move their traffic. Outbox relay and consumer routing are not converted (`MULTI-TENANCY.md` section 8).
- **Shard is coded but dark.** There is no shard provisioning and no call-site wiring; with no map every tenant is pool. Planned use is scale-out (`docs/SCALE-TO-1-LAKH-ANALYSIS.md`).
- The Redis-backed resolver, KMS/BYOK and residency wiring are open.
- Cost: migrations multiply by services times silo tenants, and the router must be threaded through every call site.
- Mapping of silo to deployment Tier 2 (RDS per tenant) is inferred, not stated in source (SAD assumption 2). See [ADR-0012](ADR-0012-one-image-three-isolation-tiers.md).
