---
title: "CivitasOne System Architecture (Consolidated SAD)"
doc_type: architecture
status: approved
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/design/SAD.md
  - docs/design/HLD.md
  - docs/design/CLOUD-ARCH.md
  - docs/design/DATA-ARCH.md
  - docs/design/SECURITY-ARCH.md
  - docs/design/INTEGRATION-ARCH.md
  - docs/design/INFRA-NETWORK.md
  - docs/architecture/ERP-HIGH-LEVEL-ARCHITECTURE.md
  - docs/architecture/MULTI-TENANCY.md
  - docs/DEPLOYMENT.md
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/product/SEGMENT-CATALOGUE.md
  - docs/specs/gateway/FRS.md
  - docs/specs/identity/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/ORPHAN-EVENTS-FOLLOWUP.md
  - services/gateway-service/src/registry.ts
  - ecosystem.config.js
---

# CivitasOne System Architecture (Consolidated SAD)

## Purpose

This is the single, current architecture reference for CivitasOne. It states how the system is built today (68 service directories, one pilot host), how it is meant to run on AWS (a target that is not built), and where the two diverge. It consolidates the architecture picture scattered across `docs/design/*` and `docs/architecture/*` and points to them for detail rather than repeating it. It is written for architects, platform and security engineers, and reviewers who need one place to start.

## Scope

In scope: logical architecture, tenancy and isolation, data, integration and events, security, deployment (pilot and AWS target), and known architectural debts. Out of scope: per-module business behaviour (see `docs/specs/<module>/FRS.md`), per-service internals (see `docs/design/LLD.md`), install procedure (see `docs/DEPLOYMENT.md` and `docs/INSTALLATION-OPERATIONS-GUIDE.md`). All segments are covered; segment differences are data-keyed, not code forks (`docs/product/SEGMENT-CATALOGUE.md`).

Convention: code wins over documents. "Built" means present in the repository; it does not mean enabled on the pilot (several controls are env-flagged and the live values were not checked here). The AWS platform is marked **TARGET** throughout.

## Context

CivitasOne is a multi-tenant ERP for Indian Government departments, PSUs, Section 8 companies, MSMEs and education bodies. It is a pnpm/Turborepo monorepo of Fastify microservices behind one gateway, a Next.js web console (`apps/web`) and a Flutter mobile app (`apps/mobile`), on PostgreSQL 16, Redis 7, an SQS-style queue and Keycloak 24 (`docs/design/SAD.md` section 1.2, `docs/DEPLOYMENT.md`).

The forces that shape it:

- **Many tenants, different assurance needs.** Small tenants need low cost; central government and strategic PSUs need physical separation and data residency.
- **Consequential, auditable decisions.** Approvals, money movement and notings must be maker-checker, immutable and traceable.
- **Packaging without forks.** Editions and segments are expressed as entitlement data, not branches (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`).
- **Indian data residency and DPDP.** PII must be encrypted, erasable and region-placed.

Fleet size, re-derived from the repository: `ls services/` returns 68 directories. Of these, 66 carry SQL migrations (all but `adapters` and `queue-service`), `queue-service` has no DB, and `adapters/` is a container directory (`docs/design/DATA-ARCH.md` section 1; `docs/design/SECURITY-ARCH.md` A8). The pilot runs about 134 PM2 processes: a web process and one HTTP process plus one `*-worker` per service (`ecosystem.config.js`; `docs/DEPLOYMENT.md` A.1). Older docs that say "33 services" or "32 databases" are stale.

## Concept / design

### Logical architecture

Requests flow from clients through edge authentication, the gateway (route resolution, module guard, optional policy check, header re-derivation) to domain services. Writes are commands that travel over the bus; reads are HTTP. Each service owns its own database; cross-service state moves by events published through a transactional outbox.

```mermaid
flowchart TB
  subgraph Clients
    WEB["Next.js web<br/>apps/web (BFF /api/proxy)"]
    MOB["Flutter mobile<br/>apps/mobile"]
  end
  subgraph Edge
    KC["Keycloak 24<br/>OIDC + PKCE, RS256 JWT, claim tid"]
    GW["gateway-service<br/>canonicalise, edge JWT verify,<br/>module guard, ABAC (optional),<br/>strip and re-derive identity headers"]
  end
  subgraph Platform["Platform services (always entitled)"]
    ID["identity / admin / tenant<br/>policy / audit / notification<br/>workflow / document / install"]
  end
  subgraph Domain["Domain services (entitled per tenant)"]
    FIN["finance, billing, procurement,<br/>inventory, stock, assets, works"]
    HR["hrms, payroll, smarttransfer"]
    GOV["estab (eOffice), legal, contract,<br/>grant, project, meeting, visitor"]
    MUN["municipal services:<br/>market, parking, trade, shop, roadcut,<br/>sewerage, swm, ... (16)"]
    ENG["crm, citizen, cdp, loyalty,<br/>recommendation, ai-agent, analytics"]
  end
  BUS{{"Event backbone<br/>packages/outbox + queue-service<br/>SQS per-service queue + DLQ"}}
  subgraph Data["Data tier"]
    PGB["PgBouncer (transaction mode)"]
    PG[("PostgreSQL: one DB per service,<br/>FORCE RLS on tenant_id")]
    RD[("Redis: cache, rate limit, denylist")]
  end
  WEB --> GW
  MOB --> GW
  WEB -. "OIDC" .-> KC
  GW -. "JWKS verify" .-> KC
  GW --> ID
  GW --> Domain
  Platform --> PGB
  Domain --> PGB
  PGB --> PG
  Domain --> RD
  Platform --> BUS
  Domain --> BUS
  BUS --> Platform
  BUS --> Domain
```

Key structural facts:

- **Gateway is the only public entry.** It resolves roughly 103 route entries by longest prefix (`services/gateway-service/src/registry.ts`, FR-GW-004), blocks any `/internal` path segment (FR-GW-005), and forwards only an allow-list of headers (FR-GW-009, `docs/specs/gateway/FRS.md`).
- **Every service re-verifies the token** with `@civitasone/auth` rather than trusting the gateway (`docs/specs/identity/FRS.md` FR-IDN-002; `packages/auth/src/plugin.ts`).
- **HTTP for reads, bus for writes.** Commands are `{service}.{aggregate}.{action}` with one consuming owner; events are past-tense facts with zero or more subscribers (`docs/design/INTEGRATION-ARCH.md` 2.2.2).
- **`estab-service` (eOffice) and `workflow-service`** are the decision backbone: consequential module actions route through approvals and execute back in the originating module (`docs/architecture/ERP-HIGH-LEVEL-ARCHITECTURE.md`, `docs/design/SAD.md` 1.2).
- **Shared libraries** carry the cross-cutting plumbing: `packages/auth`, `db` (tenant GUC wrappers, `TenantRouter`), `outbox`, `queue`, `cache`, `module-licence`, `tenant-profile`, `kms`, `observability`, `rate-limit`, and others (`ls packages/`).

### Service inventory by layer

The 68 directories under `services/` group as follows. Grouping is editorial; the authoritative list is `ls services/` and `scripts/ops/lib/fleet-topology.mjs` (`docs/DEPLOYMENT.md` A.1).

| Layer | Services |
|---|---|
| Edge and identity | `gateway-service`, `identity-service` |
| Platform and tenancy | `admin-service`, `tenant-service`, `install-service`, `policy-service`, `audit-service`, `notification-service`, `workflow-service`, `document-service`, `plugin-service`, `theme-service`, `metadata-service`, `catalogue-service`, `queue-service` |
| Finance and procurement | `finance-service`, `billing-service`, `revenue-service`, `refund-service`, `procurement-service`, `vendor-service`, `inventory-service`, `stock-service`, `asset-service`, `contract-service`, `grant-service` |
| People | `hrms-service`, `payroll-service`, `smarttransfer-service`, `meeting-service`, `visitor-service` |
| Government workflow | `estab-service`, `legal-service`, `court-service`, `project-service`, `works-service`, `inspection-service`, `field-service`, `report-service` |
| Citizen and municipal | `citizen-service`, `crm-service`, `helpdesk-service`, `market-service`, `parking-service`, `trade-service`, `shop-service`, `roadcut-service`, `sewerage-service`, `drainage-service`, `swm-service`, `fire-service`, `building-service`, `animal-service`, `crematorium-service`, `parks-service`, `advertisement-service`, `event-service`, `location-service`, `telephony-service` |
| Engagement and AI | `cdp-service`, `loyalty-service`, `recommendation-service`, `journey-service`, `knowledge-service`, `analytics-service`, `ai-agent-service`, `ml-service` |
| Containers | `adapters/` (not a service; holds integration adapters such as india-post) |

## Components

| Component | Responsibility | Source (path) |
|---|---|---|
| Web BFF and console | OIDC login with PKCE, httpOnly token cookies, `/api/proxy` to the gateway, `ModuleGate` UX gate | `apps/web/src/app/api/auth/`, `apps/web/src/lib/moduleMatch.ts` |
| Keycloak | Identity provider; RS256 tokens with `tid`, `roles`, `sid` | `infra/keycloak/civitasone-realm.json` |
| gateway-service | Route resolution, edge JWT verify, module guard, ABAC hook, rate limit, circuit breakers | `services/gateway-service/src/` |
| identity-service | Users, sessions and denylist, MFA (TOTP), device registration, SCIM, API keys, break-glass | `services/identity-service/src/modules/` |
| admin-service | Composition (module registry, org profiles, bundles, tenant entitlement), enforcement mode, projection for gateway and web | `services/admin-service/src/modules/composition/` |
| tenant-service | Tenant registry, plans, isolation tier fields and lifecycle events | `services/tenant-service/` |
| workflow-service, estab-service | Approval routing; eOffice noting, DFA dispatch, hash-chained notings | `services/workflow-service/`, `services/estab-service/` |
| audit-service | Append-only, hash-chained audit trail | `services/audit-service/src/` |
| packages/outbox, packages/queue | Transactional outbox and relay, inbox, queue facade (`MemoryQueue`, `SqsQueue`) | `packages/outbox/src/`, `packages/queue/` |
| queue-service | Bus implementation and adapters (RabbitMQ, Kafka stub) | `services/queue-service/src/bus.ts`, `src/adapters/` |
| packages/db | Tenant transaction hook, `set_config('app.tenant_id')`, `TenantRouter` | `packages/db/src/` |

## Data flow

### Request path

1. The browser signs in through Keycloak (auth code with PKCE); tokens stay in httpOnly cookies (FR-IDN-001).
2. The web BFF calls `/api/proxy` on the gateway with the bearer token.
3. The gateway canonicalises the path, applies the content-type allow-list, verifies the JWT in `GATEWAY_JWT_EDGE_VERIFY` mode (`true` default, `audit`, `off`), resolves the route, blocks internal paths and runs the authentication gate (FR-GW-001 to FR-GW-006).
4. The module guard consults the entitlement projection and returns 403 `MODULE_DISABLED` or 503 `MODULE_GUARD_UNAVAILABLE` per tenant mode (FR-GW-007). An optional ABAC check calls `policy-service` when `POLICY_ENFORCE` is on (FR-GW-008, default `off`).
5. The proxy strips internal headers, re-derives `x-tenant-id` from `tid` and `x-actor-id` from `sub`, and forwards to the service (FR-GW-009).
6. The service's `authPlugin` verifies the token again, builds `req.ctx`, and enters tenant scope so `app.tenant_id` is set for the transaction.

### Event flow

See "Integration and event architecture" below for the diagram.

## Cross-cutting concerns

### Tenancy and isolation model

A tenant's tier is a data flag, not a fork. The same codebase serves every tier (`docs/architecture/MULTI-TENANCY.md`).

**What exists today (built):**

- **Pool (default).** Tenants share each service's database, isolated by a `tenant_id` column plus `FORCE ROW LEVEL SECURITY` with `tenant_id = current_tenant_id()` where the function reads `app.tenant_id` (`docs/design/DATA-ARCH.md` section on RLS; `docs/design/SECURITY-ARCH.md` 5).
- **Silo (premium).** One dedicated database per tenant hosting every service schema. `TenantRouter` in `packages/db` selects the shared pool client or the tenant's silo client; the default resolver is env-driven and with no config every tenant is pool (`MULTI-TENANCY.md` sections 2 and 8). Registry columns (`isolation_tier`, `db_dsn_ref`, `kms_key_ref`), the `isolation_changed` event and an `install.silo_provisions` state machine exist; `scripts/dev/provision-silo-tenant.mjs` creates a silo DB with all migrations.
- **Shard.** The shard axis is coded but dark. `packages/db/src/tenant-router.ts` defines `TenantTier = "pool" | "silo" | "shard"` (line 23), a `shardId` field (line 30) and an env-driven `envShardResolver()` that reads `TENANT_SHARD_MAP` (lines 77 to 103); `createTenantDb` handles silo and shard clients (`packages/db/src/create-tenant-db.ts`), and `create-tenant-db.basic.test.ts` accepts the `shard` tier. With no map every tenant is pool. No shard provisioning and no call-site wiring were found, and the default resolver is `envTenantResolver()` (`tenant-router.ts:143`), so shard is not in use. Planned scale-out use is described in `docs/SCALE-TO-1-LAKH-ANALYSIS.md` and `docs/product/SEGMENT-CATALOGUE.md` section 4.
- **Router API exposed everywhere; call-site conversion incomplete.** 65 of 66 services expose the tenant-router API (`dbFor`, `sqlClientFor`, `tierOf`, `dbForRead`) through a codemod-generated `src/shared/db.ts` that calls `createTenantDb` (for example `services/admin-service/src/shared/db.ts:78`); `estab-service` carries its own implementation (`services/estab-service/src/shared/db.ts:53-69`). What is unproven is call-site conversion to tenant-scoped clients: a grep of `services/*/src` found `dbFor(`/`sqlClientFor(`/`dbForRead(` calls outside `shared/db.ts` only in `estab-service` (`modules/notifications/queries.ts:22`, the notifications read path), so estab is the only confirmed converted service. Remaining call sites, outbox relay and consumer routing are not converted (`MULTI-TENANCY.md` section 8). The Redis-backed resolver, KMS/BYOK and residency wiring are open.

**The three AWS target tiers (TARGET, not built; `docs/DEPLOYMENT.md` B.2):**

```mermaid
flowchart LR
  IMG["One immutable image<br/>(ECR, SHA-tagged) - TARGET"]
  IMG --> T1
  IMG --> T2
  IMG --> T3
  subgraph T1["Tier 1 - Shared pool (MSME, Section 8)"]
    N1["Shared EKS namespace"] --> D1[("Shared RDS + RLS")]
  end
  subgraph T2["Tier 2 - Dedicated (PSU, Govt dept, University)"]
    N2["Namespace per tenant"] --> D2[("RDS per tenant + RLS")]
  end
  subgraph T3["Tier 3 - Sovereign (Central govt, strategic PSU)"]
    N3["Separate cluster and AWS account,<br/>or GI Cloud / MeghRaj"] --> D3[("Isolated data tier")]
  end
```

How today's code maps to the target: Tier 1 is today's pool model. Tier 2's "RDS per tenant" corresponds to the silo database concept, but namespace-per-tenant provisioning is not built. Tier 3 reuses the shipped Helm chart (`infra/onprem/helm/civitasone`). RLS stays on in every tier as defence in depth. ⚠ ASSUMPTION — verify: the mapping of silo (code) to Tier 2 (deployment) is inferred from the two documents, not stated in either.

### Data architecture

- **Per-service database and schema.** 66 DB-backed services, each with its own database and pg schema; migrations live in `services/<svc>/migrations/` (`DATA-ARCH.md`). No cross-service SQL; services exchange data via HTTP reads and events.
- **RLS.** Request path: `createTenantTxHook` stores the verified tenant in `AsyncLocalStorage`, and `wrapWithTenantGuc` makes each `db.transaction()` issue a transaction-local `set_config('app.tenant_id', ...)`, which is safe under PgBouncer transaction mode. Consumers set the scope from the envelope's `tenantId`. At the baseline, 691 migration files contain `FORCE ROW LEVEL SECURITY`; this is a migration count, not proof of table-level coverage (`docs/design/SECURITY-ARCH.md` A1, `DATA-ARCH.md`).
- **Role posture.** Service login roles are `NOSUPERUSER NOBYPASSRLS` on a fresh cluster (`services/admin-service/migrations/0018_nobypassrls_service_roles.sql`). Eleven scanner pools are deliberately `BYPASSRLS`. There is no fleet startup assertion on `rolbypassrls`, so engine-level isolation depends on correct role setup (SECURITY-ARCH A2, A16). `_outbox.messages` has RLS dropped by design, and it has regressed before (the relay stalled on a pilot DB); this is a known drift hazard.
- **PII.** Field-level AES-256-GCM plus a blind index, masked by default, is the documented standard for sensitive personal data (`DATA-ARCH.md` data classification C3). It is applied unevenly; see debts.
- **Money.** Integer minor units (paise); on the wire, strings ending `Minor` with `currency` (ADR-0019, `INTEGRATION-ARCH.md` 2.2.3).
- **Connections.** Every DB process goes through PgBouncer on `localhost:6432` in transaction mode with `DB_POOL_MAX=5`; direct Postgres is `:5435` (`docs/DEPLOYMENT.md` A.1, `docs/architecture/CONNECTION-BUDGET.md`).
- **Backup.** Nightly `pg_dump` via `scripts/ops/backup-databases.sh`; per `DATA-ARCH.md` and `CLOUD-ARCH.md` the script hard-codes 33 of 66 databases and excludes Keycloak. WAL archiving is not configured.

### Integration and event architecture

Producers write the business change and an outbox row (`_outbox.messages`) in one transaction. A relay (`startRelay`) publishes to the bus with bounded concurrency and marks `published_at` only on success. Consumers run in each service's `*-worker`, deduplicate through an inbox (`markProcessed`), and report command outcomes in `_inbox.command_results`. On SQS each subscribing service gets its own queue per topic (fan-out without SNS), with a `-dlq` companion and redrive after 5 receives (`docs/design/INTEGRATION-ARCH.md` 2.2 and resilience table; `packages/outbox/src/`).

```mermaid
flowchart LR
  subgraph P["Producer service"]
    CMD["Command handler"] --> TX[("Business tables +<br/>_outbox.messages<br/>(one transaction)")]
    TX --> RLY["Outbox relay<br/>(worker)"]
  end
  RLY --> BUS{{"queue bus<br/>topic -> per-subscriber SQS queue"}}
  BUS --> Q1["Consumer queue A"]
  BUS --> Q2["Consumer queue B"]
  BUS -. "5 receives or NonRetryableError" .-> DLQ[("-dlq")]
  Q1 --> C1["Consumer worker<br/>inbox dedupe + tenant scope"]
  Q2 --> C2["Consumer worker"]
  BUS -- "audit.event.record<br/>(requireSubscribers)" --> AUD["audit-service<br/>hash chain"]
  C1 --> OUT["_inbox.command_results<br/>(202 resolved to outcome)"]
```

Properties: no ordering across topics (FIFO only on `.fifo` topics); tolerant readers; envelopes carry `tenantId` and a malformed envelope is dead-lettered before any handler runs. At the audit snapshot there were 616 unique topics (389 commands, 208 events); the count has grown and was not re-derived here (INTEGRATION-ARCH 2.3). Typed `defineContract` schemas exist for SmartTransfer, `ap-intake` and `tenant-lifecycle`; all other topics follow naming convention only (ADR-0019 baseline). `tests/contract/known-defects.json` ratchets the orphan-event count downward.

External integrations (Keycloak, PFMS, payment gateways, GSTN, and others) are catalogued in `INTEGRATION-ARCH.md` section 5; adapters default to mock mode (`*_MODE`), so "built" does not mean "live".

### Security architecture

- **Authentication.** Keycloak OIDC (auth code with PKCE for web and mobile, client credentials for services). `verifyJwt` accepts RS256 only in production, checks issuer against the realm JWKS and the audience, and fails closed if audience is unset. The tenant claim is `tid`; roles are in `roles` (not `realm_access.roles`); session in `sid` (`docs/specs/identity/FRS.md` FR-IDN-002; SECURITY-ARCH A3). Dev or test is an allow-list on `NODE_ENV`; unset or any other value is treated as production.
- **Tenant resolution.** Signed `tid`, else signed legacy `tenantId`, else `x-tenant-id` in dev or test only (`packages/auth/src/index.ts`). In gateway `true` mode the gateway overwrites `x-tenant-id` and `x-actor-id` from the verified token.
- **Authorisation layers.** Gateway module guard (entitlement), optional ABAC, service-level role checks, record scope and eOffice classification clearance, then RLS (SECURITY-ARCH section 3, layers L1 to L5).
- **Maker-checker.** A pattern, not a single library, applied across about 30 services and enforced in the consumer (write path) so a bypassed API cannot approve; violations surface as `NonRetryableError` `MAKER_CHECKER_VIOLATION` and a `rejected` outcome (SECURITY-ARCH 6.2).
- **Audit.** `audit-service` keeps an append-only SHA-256 hash chain (`eventHash` over id, tenant, type, `prevHash`, time, content hash); eOffice notings are separately hash-chained with a DB trigger blocking UPDATE/DELETE of frozen notings (`services/estab-service/migrations/0007_module_linkage_immutability.sql`). Audit topics use `requireSubscribers`.
- **Edge controls.** Path canonicalisation, content-type allow-list, 1 MiB default body cap, per-IP and per-tenant rate limits, per-service circuit breakers, internal-path block.

Gaps the audit found are listed under Gaps below (DEF-05, DEF-06, DEF-14, DEF-17, DEF-23, MFA, step-up).

### Entitlement architecture

Which modules a tenant may use flows plan or profile, to bundle, to `composition.tenant_entitlement`, to an admin projection read by the gateway guard and the web (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md` sections 3 and 5). The guard has three per-tenant modes (`off`, `shadow`, `enforce`) and process switches `COMPOSITION_ENFORCEMENT`, `GATEWAY_TENANT_MODULE_MODE`, `MODULE_SOURCE`. Both gateway switches default unset, meaning the legacy fail-open list; live values were not checked (ASSUMPTION — verify). `@civitasone/module-licence` applies the same check to service-to-service calls when `MODULE_LICENCE_CHECK=on` (default off).

### Deployment architecture

**Pilot (built, running).** One EC2 host runs about 134 PM2 processes (web, plus HTTP and worker per service) with PostgreSQL, PgBouncer, Redis, Keycloak and LocalStack as Docker containers on the same host. Secrets are injected from host env and `ecosystem.config.js` fails closed when one is missing. Deploys are manual (`git pull`, build, `pm2 restart`). The failure domain is single: host, disk, Docker or PM2 loss takes down every tenant. Suitable for UAT and pilot only (`docs/DEPLOYMENT.md` A.1; `CLOUD-ARCH.md` 2.3).

**AWS (TARGET, not built).** `ap-south-1` multi-AZ VPC, Amazon EKS for roughly 68 deployments, RDS PostgreSQL Multi-AZ with RLS, ElastiCache, MSK (Kafka) or an SQS-first interim, S3, Secrets Manager, ECR, CloudWatch; edge is Route 53, CloudFront, WAF, ALB, then the gateway. CI/CD target is GitHub Actions, immutable SHA-tagged ECR images, Argo CD GitOps, blue-green with expand-migrate-contract migrations and health gates (`docs/DEPLOYMENT.md` B.1 to B.3).

```mermaid
flowchart TB
  subgraph PILOT["Pilot - BUILT (single host)"]
    direction TB
    H["One EC2 host"]
    H --> PM2["PM2: ~134 processes<br/>(HTTP + worker per service, web)"]
    H --> DK["Docker: Postgres, PgBouncer,<br/>Redis, Keycloak, LocalStack SQS"]
  end
  subgraph AWS["AWS ap-south-1 - TARGET (not built)"]
    direction TB
    EDGE["Route 53 / CloudFront / WAF / ALB"] --> EKS["EKS: gateway + ~68 services + workers"]
    EKS --> RDS[("RDS PostgreSQL Multi-AZ + RLS")]
    EKS --> EC[("ElastiCache")]
    EKS --> MSK[["MSK or SQS"]]
  end
  PILOT == "Migration phases 0 to 5<br/>docs/DEPLOYMENT.md Part C" ==> AWS
```

What the repository ships toward the target: a container build, the Helm chart `infra/onprem/helm/civitasone`, an SQS/SNS/RDS-replica Terraform subset and observability config. It does not ship Terraform for VPC, EKS, primary RDS, ElastiCache, MSK, S3, KMS or IAM, and `infra/aws/envs` has only `production` (`docs/DEPLOYMENT.md` B). The Kafka adapter in `services/queue-service/src/adapters/kafka.ts` is a stub. The Helm chart's service counts in `CLOUD-ARCH.md` (32 plus workers) lag the real fleet.

## Decisions & trade-offs

Records here reflect decisions stated in the source documents; behaviour is cited separately above.

### Decision 1: Tiered tenancy (pool plus silo), not all-silo

- **Status:** accepted (`docs/architecture/MULTI-TENANCY.md`)
- **Context:** Small tenants need density; large Government and PSU tenants need physical separation.
- **Decision:** One codebase; pool by default with RLS, silo as a data flag.
- **Alternatives considered:** All-silo (10 to 50 times overhead for small tenants); all-pool (no physical guarantee).
- **Consequences:** Cheap density and a premium path, at the cost of N services times silo tenants in migrations and a router that must be threaded through every call site (call-site conversion confirmed in one service so far).

### Decision 2: HTTP for reads, bus for writes, with outbox and inbox

- **Status:** accepted (`docs/design/INTEGRATION-ARCH.md` I3)
- **Context:** 66 independently deployable databases cannot share transactions.
- **Decision:** Transactional outbox on the producer, idempotent inbox and DLQ on the consumer.
- **Alternatives considered:** Distributed transactions or direct synchronous writes (not recorded in source; ⚠ ASSUMPTION — verify).
- **Consequences:** Reliable delivery and outcome visibility, but eventual consistency and no cross-topic ordering; correctness depends on every emitted topic having a real consumer (see debts).

### Decision 3: Gateway enforces entitlement; web is a UX gate only

- **Status:** accepted (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`)
- **Decision:** Single enforcement point at the gateway guard, with shadow mode for safe rollout.
- **Consequences:** Rollout is safe but, with defaults unset, enforcement is off (see debts).

### Decision 4: One image, three target isolation tiers

- **Status:** proposed (TARGET, `docs/DEPLOYMENT.md` B.2)
- **Decision:** Tier is configuration of the deployment target, not a code branch.
- **Consequences:** No tier forks, but Tier 2 and 3 provisioning is unbuilt.

## Gaps

These are the architectural debts. Each cites its evidence; severities and IDs are from `docs/DEFECT-REMEDIATION-REPORT.md` (93 confirmed defects: 3 Critical, 33 High, 57 Medium).

**1. Disconnected entitlement and enablement stores.** There is no single per-segment default store. A tenant's effective modules depend on four disconnected sources: composition org profiles and bundles (code in `packages/tenant-profile/src/index.ts` plus admin migrations), the MSME sector manifest in `services/gateway-service/src/msme-modules.ts` (read only by `screen-manifest.ts`, conflicts with the `small_office` bundle), subscription plans in tenant-service (edition enum lacks section8 and education), and the legacy `config.admin_module_configs` list. Which one wins depends on `MODULE_SOURCE`, `COMPOSITION_ENFORCEMENT`, `GATEWAY_TENANT_MODULE_MODE` and `TENANT_PROFILES_ENABLED`. Three module vocabularies (composition, gateway, web) are reconciled by parity tests. Thirteen gateway routes are uncatalogued (`works`, `ai`, `cdp`, `loyalty`, `catalogue`, `journeys`, `recommendations`, `revenue`, `meetings`, `metadata`, `careers`, `identity-v1`, `admin-operators`): ungated in `off` and `shadow`, and 403 for every `enforce` tenant (BRL-GW-010). DEF-20: a tenant admin can change own `modules` and `featureFlags`. Evidence: `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md` section 4, `docs/specs/gateway/FRS.md` Gaps.

**2. Dead and orphaned event wiring.** 35 topics are emitted but never consumed and look like missing integrations (payments, ledger, notification, dispatch), baselined at an orphan-event ratchet of 946 (`docs/ORPHAN-EVENTS-FOLLOWUP.md`). Examples with consequence: refund disbursement events never reach the finance ledger (DEF-24); municipal demand, write-off and waiver have no finance posting (DEF-25); `court.case.created` is listened to while `court-service` emits `court.case.registered` (DEF-16); `legal.contract_review.cleared` has no consumer, so the legal clearance gate is dead (DEF-32); workflow case-registry topics have no emitter (DEF-33); reject of `payroll_run` and `asset_disposal` tasks dispatches no command (DEF-31); identity events have no consumers. Only workflow-service has an application-level DLQ admin and requeue API.

**3. Financial integrity trusts caller input.** Payments are accepted on client-supplied references with no confirmation across 16 municipal services (DEF-02, Critical) and in vendor licensing (DEF-03, Critical); refund has no separation of duties and no validation against the original payment (DEF-08, DEF-15); project fund release is created already approved (DEF-28); billing dunning never runs (DEF-29); plan upgrade fabricates a gateway order id (DEF-07). The architecture's "maker-checker everywhere" claim is therefore not uniformly true.

**4. Mock and stub adapters that report success.** Government adapters return fixed "verified" data when a key env var is set (DEF-17); e-invoice defaults to mock and returns a fake IRN (DEF-19); the email stub marks messages delivered (DEF-18); SAML ACS returns 501; ePramaan and DigiLocker sign-in federation are missing or stubbed (`docs/specs/identity/FRS.md` Gaps).

**5. Security-boundary gaps.**
- Module guard reads `x-tenant-id` from the inbound header before identity is re-derived, so with edge verify `off` or `audit` the tenant is client-controlled at decision time (DEF-05).
- One fleet-wide `INTERNAL_SERVICE_SECRET` via `x-internal` grants seven roles including `super_admin` (DEF-14).
- The step-up token is a random UUID, never stored or validated (DEF-23); only TOTP MFA exists and no source ties `mfa_enabled` to the Keycloak browser flow.
- The audit hash chain is never verified: `verifyTenantChain` has no caller (DEF-06).
- Document and knowledge share records are never consulted (DEF-34); the web `ModuleGate` fails open when enablement is unknown.
- `apps/web/src/app/api/auth/dev-login` mints HS256 demo tokens and must be off in production.
- Gateway runtime-config fields for rate limits and body limits are accepted but not applied; invalidation of the per-process module cache across replicas relies on a 60 s TTL.
- TLS version is policy only; no shipped config enforces it.

**6. Privacy and PII.** The documented standard (field encryption, blind index, masked reads) is applied unevenly: Aadhaar and contact data are stored in plaintext in vendor and at least seven municipal services and in refund (DEF-10, DEF-11, DEF-12); visitor erasure by phone is a no-op while reporting acceptance (DEF-01, Critical); cdp erasure leaves the profile and events and does not notify downstream (DEF-04); biometric purge after check-out is unimplemented (DEF-22). Crypto-shredding for pool tenants is not shipped.

**7. Tenancy and isolation gaps.** The tenant-router API is exposed in every service, but tenant-scoped call-site conversion is incomplete (estab is the only confirmed example). There is no `rolbypassrls` startup assertion; `_outbox.messages` RLS has re-appeared after being dropped; the shard axis is coded (router and `TENANT_SHARD_MAP` resolver) but dark, with no shard provisioning or call-site wiring, and Tier 2 and 3 provisioning is unbuilt; per-tenant KMS/BYOK and residency are not wired.

**8. Operational and deployment gaps.** Single failure domain on the pilot; manual deploys; backup script covers 33 of 66 databases and excludes Keycloak; no WAL archiving; the AWS platform (VPC, EKS, RDS, MSK, KMS, IAM Terraform; ECR; Argo CD; staging environment) does not exist; Kafka adapter is a stub; `ecosystem.config.js` ports are kept in sync with the gateway registry by hand; PgBouncer sizing in `CLOUD-ARCH.md` and `CONNECTION-BUDGET.md` pre-dates the 67-service fleet.

**9. Documentation drift (consolidation findings).**

| Document | State | Note |
|---|---|---|
| `docs/design/{HLD,SAD,LLD,CLOUD-ARCH,DATA-ARCH,SECURITY-ARCH,INTEGRATION-ARCH,INFRA-NETWORK}.md` | Current, code-grounded at baseline `0a5843762` (2026-11-21); detailed reference | Cross-referenced, not superseded. Counts of `33 services` inside `CLOUD-ARCH.md` (Helm chart and budget sections) are stale |
| `docs/architecture/ERP-HIGH-LEVEL-ARCHITECTURE.md` | Stale on scale | Diagram says "33 Fastify microservices"; layered idea is still valid. Superseded for the layered view by this document |
| `docs/architecture/MULTI-TENANCY.md` | Current | Authoritative for the silo design and status |
| `docs/DEPLOYMENT.md` | Current | Authoritative for pilot vs AWS target; this document defers to it |
| `docs/architecture/RLS-ENGAGEMENT-RUNBOOK.md`, `PLATFORM-REVIEW-2026-06.md` | Stale | State that RLS is dormant; code now wires it (SECURITY-ARCH A1) |
| `docs/ARCHITECTURE.md`, `docs/PLATFORM-ARCHITECTURE.md` | Stale (per `docs/DOC-REGISTER.md`) | `docs/design/README.md` says the design set supersedes them; ⚠ ASSUMPTION — verify PR #2607 status |
| `docs/API-GUIDE.md` | Drift | Uses `tenant_id` claim and 5 minute token life; code uses `tid` and 1800 s |

## Further reading

- Structural detail: `docs/design/HLD.md`, `docs/design/LLD.md`, `docs/design/SAD.md`.
- Cloud and network: `docs/design/CLOUD-ARCH.md`, `docs/design/INFRA-NETWORK.md`, `docs/DEPLOYMENT.md`.
- Data and tenancy: `docs/design/DATA-ARCH.md`, `docs/architecture/MULTI-TENANCY.md`, `docs/architecture/CONNECTION-BUDGET.md`, `docs/DATABASE-SCHEMA.md`.
- Security and edge: `docs/design/SECURITY-ARCH.md`, `docs/specs/gateway/FRS.md`, `docs/specs/identity/FRS.md`.
- Integration: `docs/design/INTEGRATION-ARCH.md`, `docs/ORPHAN-EVENTS-FOLLOWUP.md`.
- Entitlements and segments: `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`, `docs/product/SEGMENT-CATALOGUE.md`.
- Defects: `docs/DEFECT-REMEDIATION-REPORT.md`, `docs/gap-ledger/INDEX.md`.

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | "Shard" tier: router and `TENANT_SHARD_MAP` resolver exist in `packages/db` (verified), but no shard provisioning or call-site wiring found; treated as coded-but-dark, not in use | Architecture | open |
| 2 | Silo (code) maps to target Tier 2 (RDS per tenant); inferred, not stated | Architecture | open |
| 3 | Live values of `COMPOSITION_ENFORCEMENT`, `GATEWAY_TENANT_MODULE_MODE`, `MODULE_SOURCE`, `POLICY_ENFORCE`, `GATEWAY_JWT_EDGE_VERIFY` on the pilot were not checked | Platform | open |
| 4 | Topic and orphan counts (616 topics, 35 orphans, ratchet 946) are from the audit snapshot, not re-derived | Architecture | open |
| 5 | Service grouping by layer is editorial; re-derive counts from `scripts/ops/lib/fleet-topology.mjs` | Platform | open |
| 6 | Status of PR #2607 (refresh of `docs/ARCHITECTURE.md`) | Platform Docs | open |
| 7 | Alternatives to the outbox pattern were not recorded in source | Architecture | open |
| 8 | Table-level RLS coverage across the fleet is unproven (migration counts only) | Security | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | Documentation writer | Initial consolidated SAD from design set, MULTI-TENANCY, DEPLOYMENT, gateway and identity FRS, defect report |
