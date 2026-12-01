---
title: "SmartTransfer (Employee Transfer Management) - Functional Requirements Specification"
doc_type: frs
status: draft
owner: HR/SmartTransfer
segments: [smarttransfer_standalone, govt_dept]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/smarttransfer-service/src/app.ts
  - services/smarttransfer-service/src/topics.ts
  - services/smarttransfer-service/src/worker.ts
  - services/smarttransfer-service/src/modules/movement/routes.ts
  - services/smarttransfer-service/src/modules/movement/commands.ts
  - services/smarttransfer-service/src/modules/movement/consumer.ts
  - services/smarttransfer-service/src/modules/movement/repo.ts
  - services/smarttransfer-service/src/modules/movement/schema.ts
  - services/smarttransfer-service/src/modules/movement/validators.ts
  - services/smarttransfer-service/src/shared/entitlement.ts
  - services/smarttransfer-service/src/shared/publish.ts
  - services/smarttransfer-service/src/shared/context.ts
  - services/smarttransfer-service/src/shared/audit.ts
  - services/smarttransfer-service/migrations/0001_init.sql
  - services/smarttransfer-service/migrations/0002_smarttransfer_scanner_role.sql
  - services/smarttransfer-service/tests/guards.test.ts
  - packages/events/src/contracts/smarttransfer/smarttransfer-topics.ts
  - packages/events/src/contracts/smarttransfer/hrms-posting-topics.ts
  - services/hrms-service/src/modules/workforce-core/apply-posting/routes.ts
  - services/hrms-service/src/topics.ts
  - services/admin-service/src/modules/composition/repo.ts
  - services/admin-service/src/modules/composition/gateway-map.ts
  - services/gateway-service/src/registry.ts
  - services/gateway-service/src/module-guard.ts
  - services/gateway-service/src/hrms-subroute-map.ts
  - docs/smarttransfer/README.md
  - docs/smarttransfer/open-items.md
  - docs/smarttransfer/state-machines.md
  - docs/smarttransfer/adr/0010-hrms-write-boundary.md
  - docs/design/TENANT-PROFILE-SWITCH.md
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/specs/admin/FRS.md
  - docs/specs/estab/FRS.md
  - docs/specs/hrms/FRS.md
---

# SmartTransfer (Employee Transfer Management) - Functional Requirements Specification

## Purpose

This document specifies what `smarttransfer-service` does on `origin/main` today and what is designed but not built. Product owners, QA and integrators read it to separate the delivered cycle-create path from the planned transfer lifecycle. Every behaviour claim cites code. Planned behaviour comes from the design pack in `docs/smarttransfer/` and is labelled as not built.

**Headline finding:** SmartTransfer is at milestone M01 (skeleton). One write path exists (create a transfer cycle) plus three read routes. Requests, eligibility, approval, order generation, relieving and joining have tables only, with no routes, consumers or emitted events. See Gaps.

## Scope

In scope:

- The delivered surface: create cycle (asynchronous), list and get cycles, poll command result, in-service entitlement guard, tenant and jurisdiction isolation.
- The designed lifecycle (requests, preferences, eligibility, allocation, orders, relieving, joining, appeal), recorded as not built.
- Boundaries with HRMS, estab (eFile) and eOffice.

Out of scope:

- The authoritative transfer policy and rule-pack content (open decision D-ST-15, `docs/smarttransfer/open-items.md`).
- HRMS service-book and posting ledger internals (see `docs/specs/hrms/FRS.md`).
- eFile mechanics (see `docs/specs/estab/FRS.md`).
- Employee self-service. The service comment states it is "a later milestone" (`services/smarttransfer-service/src/modules/movement/routes.ts`).

Segments: `smarttransfer_standalone` (the profile this module is sold under) and any tenant composition that enables the `smarttransfer` module, for example `govt_dept` (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`: `smarttransfer` sits in the `workforce` group beside `workforce_core`). ⚠ ASSUMPTION - verify: no segment other than `smarttransfer_standalone` has the module in its default set. `docs/design/TENANT-PROFILE-SWITCH.md` lists `smarttransfer` among modules excluded from the govt-small-office profile.

## Module overview

`smarttransfer-service` is a Fastify service with its own Postgres schema `smarttransfer`, gateway route `/api/v1/smarttransfer` to upstream port 3086 (`services/gateway-service/src/registry.ts`). It follows the suite write pattern: route, zod validation, command with explicit `messageId`, `202 Accepted`, queue consumer (`services/smarttransfer-service/src/shared/publish.ts`, `services/smarttransfer-service/src/modules/movement/consumer.ts`). A separate worker process runs the command consumer, the outbox relay and the retention purge (`services/smarttransfer-service/src/worker.ts`).

Design intent (not built): an end-to-end transfer cycle engine covering setup, eligibility, preferences, constraint-based allocation, approval, signed orders, relieving and joining, and HRMS and payroll reconciliation (`docs/smarttransfer/README.md`). Only the first step, cycle setup, is implemented.

The governing BRD is `docs/product/CIVITASONE-MASTER-BRD.md`. The module-level master spec `SMARTTRANSFER-MASTER-SPEC-v3` is cited by the code and ADRs, but it is not in the repo paths read here. ⚠ ASSUMPTION - verify: location of that spec.

### Boundaries with other modules

| Concern | Owner | SmartTransfer's relationship | Source (path) |
|---|---|---|---|
| Posts, occupancy, posting ledger, service book | `hrms-service` (Workforce Core) | SmartTransfer must never write HRMS tables. It changes a posting only by publishing command `hrms.posting.apply`, idempotent on order id (design). Not published by any code in `smarttransfer-service` today. | `docs/smarttransfer/adr/0010-hrms-write-boundary.md`, `services/hrms-service/src/topics.ts` |
| Individual employee transfer (paths in HRMS, eFile type `hr_transfer`) | `hrms-service` and `estab` | Separate from SmartTransfer. HRMS receives the eFile decision as `hrms.transfer.file_decided`. | `docs/specs/hrms/FRS.md`, `docs/specs/estab/FRS.md` |
| Bulk transfer order and posting-cycle eFiles | `estab` / eOffice | Estab refuses raise types `hr_transfer_order` and `hr_posting_cycle` because no module consumes their decision. SmartTransfer has no decision consumer. | `docs/specs/estab/FRS.md` (BRL-ESTAB-007, AC-ESTAB-009) |
| Module entitlement and enforcement mode | `admin-service` composition | SmartTransfer reads the composition projection and fails closed. | `services/smarttransfer-service/src/shared/entitlement.ts`, `docs/specs/admin/FRS.md` |
| Audit trail | `audit-service` | Receives `audit.event.record` from the cycle-create consumer. | `services/smarttransfer-service/src/shared/audit.ts` |

Important distinction: HRMS Workforce Core already has an `applyPosting` consumer and route (`services/hrms-service/src/modules/workforce-core/apply-posting/routes.ts`, gated by `WORKFORCE_CORE_LEDGER_ENABLED`). The HRMS side of the posting boundary exists. The SmartTransfer side that would drive it does not.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `smarttransfer_user`, `smarttransfer_admin`, `dept_head`, `officer`, `super_admin` | Create a cycle, list and get cycles, poll command status (all subject to entitlement and jurisdiction scope) | Anything else; no other route exists. `smarttransfer_user` and `smarttransfer_admin` are not differentiated in code. | `services/smarttransfer-service/src/modules/movement/routes.ts` (`ST_ROLES`) |
| `citizen` and any role not listed | Nothing. Receives 403 `FORBIDDEN` | Every route | `services/smarttransfer-service/src/shared/context.ts`, `services/smarttransfer-service/tests/guards.test.ts` |
| Employee (self-service) | Not built | | `services/smarttransfer-service/src/modules/movement/routes.ts` (comment) |
| Worker (system) | Consume the create command, relay outbox, purge retention rows | Cross-tenant business reads. The scanner role "never touches smarttransfer.* business tables" | `services/smarttransfer-service/migrations/0002_smarttransfer_scanner_role.sql` |

⚠ ASSUMPTION - verify: that the roles `smarttransfer_user` and `smarttransfer_admin` are provisioned in the identity realm and mapped to tokens. They are string constants in this service only.

## Functional behaviours

### FR-ST-001: Create transfer cycle (delivered)

- **Trigger / precondition:** `POST /v1/smarttransfer/cycles` by a role in `ST_ROLES`, for a tenant where module `smarttransfer` is enabled.
- **Main flow:**
  1. The route resolves the request context, checks the role, then re-checks entitlement (fails closed).
  2. The body is validated: `name` (1 to 200 characters), `movementTypeId` (UUID), `calendar` with `opensAt`, `freezesAt`, `closesAt` as ISO datetimes ordered `opensAt <= freezesAt <= closesAt`.
  3. The service generates the cycle id, takes `jurisdictionUnitId` from the caller's first jurisdiction claim (never from the body), and publishes command `smarttransfer.cycle.create`.
  4. The route returns `202` with `{ commandId, statusUrl }`.
  5. The worker consumer validates the payload again, calls `markProcessed`, inserts the cycle with status `draft`, writes `audit.event.record` and records a `succeeded` command result, all in one transaction. It then invalidates the cache key for the cycle.
- **Alternate / error flows:**
  - Invalid body returns a schema error (422/400 via the schema error handler; ⚠ ASSUMPTION - verify exact status from `registerSchemaErrorHandler`). Validation tests: `services/smarttransfer-service/tests/validation.test.ts`.
  - Same `x-idempotency-key` from the same tenant and actor yields the same `commandId`, so a double submit is processed once.
  - A redelivered message is a no-op write, and the `succeeded` result is re-recorded.
  - A malformed payload, or a payload whose `tenantId` differs from the envelope, raises `NonRetryableError` and is recorded as `rejected`.
- **Postcondition:** One `smarttransfer.cycles` row in `draft`, one audit command queued, one command result `succeeded`. No `smarttransfer.cycle.created` event is emitted (see Gaps).
- **Source (path):** `services/smarttransfer-service/src/modules/movement/routes.ts`, `.../commands.ts`, `.../validators.ts`, `.../consumer.ts`, `services/smarttransfer-service/src/shared/publish.ts`

### FR-ST-002: List cycles (delivered)

- **Trigger / precondition:** `GET /v1/smarttransfer/cycles?status=&page=&pageSize=` by a role in `ST_ROLES`, entitled tenant.
- **Main flow:** Returns `{ data, meta: { page, pageSize, total } }`, newest first, default page size 20, maximum 100. A caller with jurisdiction claims sees rows in those jurisdictions plus tenant-wide rows (null scope). A caller with no jurisdiction claim sees all rows of the tenant.
- **Alternate / error flows:** 403 `MODULE_NOT_ENTITLED` or `FORBIDDEN`.
- **Postcondition:** Read only.
- **Source (path):** `services/smarttransfer-service/src/modules/movement/routes.ts`, `.../repo.ts`, `.../validators.ts`

### FR-ST-003: Get one cycle (delivered)

- **Trigger / precondition:** `GET /v1/smarttransfer/cycles/:id`.
- **Main flow:** Reads through a tenant-keyed cache, then applies the jurisdiction check after the cache read so a cached row never bypasses scope.
- **Alternate / error flows:** A cycle that is absent or out of scope returns 404 `CYCLE_NOT_FOUND`; the two cases are indistinguishable.
- **Postcondition:** Read only.
- **Source (path):** `services/smarttransfer-service/src/modules/movement/routes.ts`, `.../repo.ts`

### FR-ST-004: Poll command result (delivered)

- **Trigger / precondition:** `GET /v1/smarttransfer/commands/:commandId` using the `statusUrl` from FR-ST-001.
- **Main flow:** Returns the command-result view (status, code, params; not the free-text reason) for the caller's own tenant.
- **Alternate / error flows:** 404 `COMMAND_PENDING` while the command is in flight or unknown; terminal outcomes (`succeeded`, `rejected`, `failed`) return 200.
- **Postcondition:** Read only.
- **Source (path):** `services/smarttransfer-service/src/modules/movement/routes.ts`, `services/smarttransfer-service/migrations/0001_init.sql` (`_inbox.command_results` status check)

### FR-ST-005: Transfer cycle lifecycle beyond create (open, freeze, close, cancel) - NOT BUILT

Design only. Planned states: `draft`, `open`, `frozen`, `allocating`, `reviewed`, `published`, `closed`, `cancelled` (`docs/smarttransfer/state-machines.md`). Only `draft` is ever written by code. Frozen event contracts exist for `smarttransfer.cycle.opened`, `.frozen`, `.closed` (`packages/events/src/contracts/smarttransfer/smarttransfer-topics.ts`). The cancel topic and who may cancel are open (D-ST-08, `docs/smarttransfer/open-items.md`). See Gaps.

### FR-ST-006: Transfer request and preference submission - NOT BUILT

Tables `requests`, `preferences`, `preference_items` exist (rank per post) with no route or consumer (`services/smarttransfer-service/src/modules/movement/schema.ts`). Planned request states: `draft`, `submitted`, `under_review`, `returned`, `eligible`, `ineligible`, `allocated`, `rejected`, `withdrawn` (`docs/smarttransfer/state-machines.md`).

### FR-ST-007: Eligibility evaluation - NOT BUILT

Depends on the policy and rule engine (D-ST-07) and the authoritative transfer policy (D-ST-15, an information request), both open. Hold-registry consumption (D-ST-16) is also open. No eligibility code exists (`docs/smarttransfer/open-items.md`).

### FR-ST-008: Committee and approval - NOT BUILT

The approval path is undecided: eOffice linkage, new workflow reference types, or an own state machine (D-ST-08). No approval code exists in the service. Estab refuses `hr_transfer_order` eFiles on a default deployment (`docs/specs/estab/FRS.md`, BRL-ESTAB-007).

### FR-ST-009: Allocation run - NOT BUILT

Tables `scenarios`, `runs`, `assignments`, `evidence` exist. Solver runtime is undecided (D-ST-05, D-ST-06). Contracts exist for `smarttransfer.run.*`, `solve.*`, `assignment.proposed` (`packages/events/src/contracts/smarttransfer/smarttransfer-topics.ts`). No producer or consumer exists.

### FR-ST-010: Order generation - NOT BUILT

Table `orders` has an `order_number` column and deliberately no signing columns (D-ST-12 open; interim wording in the design is "system generated, not digitally signed") (`services/smarttransfer-service/src/modules/movement/schema.ts`, `docs/smarttransfer/open-items.md`). Contracts exist for `order.drafted`, `order.issued` (consumers listed include `hrms-service`) and `order.cancelled`.

### FR-ST-011: Posting, relieving and joining - NOT BUILT

Tables `relieving_records` and `joining_records` exist. Contracts exist for `smarttransfer.relieving.recorded` and `smarttransfer.joining.recorded`. Posting is meant to occur through `hrms.posting.apply`, consumed by HRMS (`services/hrms-service/src/modules/workforce-core/apply-posting/consumer.ts`). HRMS emits its own posting events only when `HRMS_POSTING_EVENTS_ENABLED` is on, and their consumers are absent on main (`docs/specs/hrms/FRS.md`). Payroll consequence scope (D-ST-13, D-ST-14) is open.

### FR-ST-012: Appeal and representation - NOT BUILT

Table `appeals` (with `ground_code`) exists. Override and dual-approval governance is open (D-ST-18). No code.

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ST-001 | Every route is staff-only. `citizen` is never in the role list. | `services/smarttransfer-service/src/modules/movement/routes.ts`, `services/smarttransfer-service/src/shared/context.ts` |
| BRL-ST-002 | Entitlement is re-checked in the service on every route and fails closed: missing or non-UUID tenant, tenant never onboarded (`configured:false`), projection lacking `smarttransfer`, admin outage, open breaker, timeout, non-2xx all return 403 `MODULE_NOT_ENTITLED`. The decision is cached per tenant for 30 seconds. | `services/smarttransfer-service/src/shared/entitlement.ts` |
| BRL-ST-003 | The service ignores the tenant's enforcement mode and always fails closed. This differs from the gateway, where an explicit enforcement row wins, else `enforce` for `smarttransfer_standalone`, else `off`. | `services/smarttransfer-service/src/shared/entitlement.ts`, `services/admin-service/src/modules/composition/repo.ts`, `docs/specs/admin/FRS.md` (BRL-ADMIN-004) |
| BRL-ST-004 | Tenant, actor and jurisdiction come from the server context, never the request body. | `services/smarttransfer-service/src/modules/movement/commands.ts`, `.../validators.ts` |
| BRL-ST-005 | A cycle calendar must satisfy `opensAt <= freezesAt <= closesAt`, enforced at both the route and the consumer. | `services/smarttransfer-service/src/modules/movement/validators.ts` |
| BRL-ST-006 | A new cycle starts in status `draft`. | `services/smarttransfer-service/src/modules/movement/consumer.ts` |
| BRL-ST-007 | Jurisdiction scope: a caller with claims sees own-jurisdiction and tenant-wide rows; no claims means unrestricted within the tenant. Out-of-scope reads are 404. | `services/smarttransfer-service/src/modules/movement/repo.ts` |
| BRL-ST-008 | Commands are idempotent: with `x-idempotency-key` the command id is deterministic per tenant, actor, topic and key; consumers use `markProcessed`. | `services/smarttransfer-service/src/shared/publish.ts`, `.../consumer.ts` |
| BRL-ST-009 | SmartTransfer never writes HRMS or Workforce Core tables; no cross-service foreign keys; other-service entities are referenced by opaque id. | `docs/smarttransfer/adr/0010-hrms-write-boundary.md`, `services/smarttransfer-service/src/modules/movement/schema.ts` |
| BRL-ST-010 | Any AI or ML is advisory only and never in the allocation or approval path (decision D-ST-17, status open). | `docs/smarttransfer/open-items.md` |

## Data & events

Entities live in Postgres schema `smarttransfer`. All carry `id`, `tenant_id`, `jurisdiction_unit_id` (nullable), `status`, `version`, `created_at`, `updated_at`, `created_by`, `updated_by`. Every table has FORCE row-level security with a `tenant_isolation` policy on `app.tenant_id`.

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `cycles` | `name`, `movement_type_id`, `calendar` (jsonb: opensAt, freezesAt, closesAt) | Only entity with a write path | `services/smarttransfer-service/src/modules/movement/schema.ts` |
| `requests` | `cycle_id`, `employee_id`, `movement_type_id` | Table only | same |
| `preferences`, `preference_items` | `cycle_id`, `employee_id`; `post_id`, `rank` | Table only | same |
| `scenarios`, `runs`, `assignments`, `evidence` | `cycle_id`, `name`; `scenario_id`, `snapshot_id`, `seed`; `run_id`, `employee_id`, `post_id`; `snapshot_hash`, `policy_pack_hash` | Table only; solver detail deliberately absent (D-ST-05) | same |
| `orders` | `assignment_id`, `employee_id`, `order_number` | Table only; no signing columns (D-ST-12) | same |
| `relieving_records`, `joining_records` | `order_id`, `employee_id`, `source_office_id` / `dest_office_id`, `relieved_on` / `joined_on` | Table only | same |
| `appeals` | `order_id`, `employee_id`, `ground_code` | Table only | same |
| `_outbox.messages`, `_inbox.processed`, `_inbox.command_results` | command result `status` in `succeeded`, `rejected`, `failed` | Transactional outbox and idempotency | `services/smarttransfer-service/migrations/0001_init.sql` |
| Command `smarttransfer.cycle.create` | id, tenantId, name, movementTypeId, calendar, jurisdictionUnitId | Internal command, one consumer | `services/smarttransfer-service/src/topics.ts` |
| Event `audit.event.record` (action `cycle.create`) | resourceType `cycle`, resourceId, details name and movementTypeId | The only event emitted | `services/smarttransfer-service/src/shared/audit.ts`, `.../consumer.ts` |
| Events owned and emitted | none (`EVENTS = {}`, `CONSUMED_EVENTS = {}`) | Domain events deliberately withheld because named consumers do not subscribe yet | `services/smarttransfer-service/src/topics.ts`, `.../consumer.ts` |
| Frozen contracts (not wired) | Frozen `smarttransfer.*` topics (cycle, request, preference, scenario, exception, run, solve, assignment, order, relieving, joining) plus `hrms.posting.*` | Defined with `defineContract`; no producer in this service | `packages/events/src/contracts/smarttransfer/` |

Database roles: `smarttransfer_svc` (least privilege, NOBYPASSRLS) for the service; a separate BYPASSRLS scanner role for the outbox relay and purge only. In production the worker refuses to start unless `SMARTTRANSFER_SCANNER_DATABASE_URL` is set and differs from `DATABASE_URL` (`services/smarttransfer-service/src/worker.ts`).

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/smarttransfer/cycles` | Create cycle (202 async) | `ST_ROLES` + entitlement | `services/smarttransfer-service/src/modules/movement/routes.ts` |
| GET | `/v1/smarttransfer/cycles` | List cycles | `ST_ROLES` + entitlement | same |
| GET | `/v1/smarttransfer/cycles/:id` | Get cycle | `ST_ROLES` + entitlement | same |
| GET | `/v1/smarttransfer/commands/:commandId` | Poll command result | `ST_ROLES` + entitlement | same |
| GET | health and ready routes | Liveness and readiness (db, cache, queue) | none | `services/smarttransfer-service/src/app.ts` |

Gateway exposure is `/api/v1/smarttransfer/*` mapped to `/v1/smarttransfer/*` (`services/gateway-service/src/registry.ts`). There is no OpenAPI document; the API sketch in `docs/smarttransfer/api-sketch.md` is explicitly "a sketch, not a frozen OpenAPI" and describes many routes that do not exist.

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-ST-001 | security | Tenant isolation by FORCE RLS on all `smarttransfer.*` and outbox and inbox tables; tenant taken from the verified token, not the `x-tenant-id` header | `services/smarttransfer-service/tests/rls-isolation.test.ts`, `rls-security.test.ts`, `infra-rls.test.ts` |
| NFR-ST-002 | security | Fail-closed entitlement, including admin outage | `services/smarttransfer-service/tests/guards.test.ts` |
| NFR-ST-003 | security | Per-user rate limit 300 requests per minute (key actor id); body limit 1 MiB; trusted proxy limited to internal peers | `services/smarttransfer-service/src/app.ts` |
| NFR-ST-004 | audit | Cycle creation is audited through `audit.event.record` in the same transaction as the write | `services/smarttransfer-service/src/modules/movement/consumer.ts` |
| NFR-ST-005 | availability | Entitlement decision cached 30 seconds; projection fetch uses a 2 second timeout and circuit breaker (shared module-licence code). Hard dependency: an admin-service outage denies all SmartTransfer requests for uncached tenants. | `services/smarttransfer-service/src/shared/entitlement.ts` |
| NFR-ST-006 | performance | No performance target is defined in code or docs. ⚠ ASSUMPTION - verify: owner to set targets (for example for the solver run) | none |
| NFR-ST-007 | i18n | The design requires `en` and `hi` via `t()` for user-facing text (`docs/smarttransfer/README.md`). No user-facing screen exists in this service. UX4G scope is open (D-ST-20). | none |
| NFR-ST-008 | accessibility | No UI is built for SmartTransfer in the paths read. ⚠ ASSUMPTION - verify: whether any web screen exists under `apps/web` | none |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| smarttransfer_standalone | Default module set is exactly `{smarttransfer}`; gateway enforcement mode defaults to `enforce` with no explicit row; the profile may reach only Workforce Core, platform and SmartTransfer routes, and is blocked from leave, attendance, recruitment and other HRMS surfaces. SmartTransfer fails closed in-service on admin outage. The admin FRS notes the default-enforce path as only "partial". | partial: guard and gateway tests exist (`tests/cross-service-live/module-gating-standalone.live.test.ts`, `services/admin-service/tests/smarttransfer-catalogue.test.ts`); not run for this doc |
| govt_dept and other composed tenants | May enable `smarttransfer` as an optional module; enforcement default is `off` at the gateway but the in-service guard still fails closed, so a tenant not listed in the projection gets 403 even when the gateway is open. | no |
| psu, section8, msme, education | No difference documented; ⚠ ASSUMPTION - verify whether `smarttransfer` is offered to them | no |

The `smarttransfer_standalone` profile is the only one that defaults enforcement to `enforce` and, per `docs/specs/admin/FRS.md`, the only fail-closed consumer, in contrast to payroll and procurement which fail toward "tenant has the module" (`docs/specs/admin/FRS.md`, inconsistency table).

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ST-001 | Given an entitled tenant and a role in `ST_ROLES`, when a valid create-cycle body is posted, then the response is 202 with `commandId` and `statusUrl`, and after the worker runs the poll returns `succeeded` and a `draft` cycle exists | FR-ST-001, FR-ST-004 |
| AC-ST-002 | Given a `citizen` token, when any SmartTransfer route is called, then the response is 403 `FORBIDDEN` | BRL-ST-001 |
| AC-ST-003 | Given no bearer token, when a route is called, then the response is 401 | BRL-ST-001 |
| AC-ST-004 | Given admin-service is unreachable, when a staff user calls any route, then the response is 403 `MODULE_NOT_ENTITLED` | BRL-ST-002 |
| AC-ST-005 | Given a tenant that never onboarded (`configured:false`), when a route is called, then 403 `MODULE_NOT_ENTITLED` | BRL-ST-002 |
| AC-ST-006 | Given `freezesAt` earlier than `opensAt`, when create is posted, then the request is rejected by validation | BRL-ST-005 |
| AC-ST-007 | Given two tenants A and B, when a user of A requests a cycle id owned by B, then 404 `CYCLE_NOT_FOUND` | FR-ST-003, NFR-ST-001 |
| AC-ST-008 | Given a user with jurisdiction claim J, when listing, then only rows in J or with null scope are returned | FR-ST-002, BRL-ST-007 |
| AC-ST-009 | Given the same `x-idempotency-key` sent twice, when both reach the consumer, then one cycle row exists | BRL-ST-008 |
| AC-ST-010 | Given a command payload whose `tenantId` differs from the envelope, when consumed, then the result is `rejected` and no row is written | FR-ST-001 |
| AC-ST-011 | Given an unknown or in-flight command id, when polled, then 404 `COMMAND_PENDING`; given a terminal one, then 200 | FR-ST-004 |
| AC-ST-012 | Given a cycle created by the consumer, when the transaction commits, then the audit command `audit.event.record` with action `cycle.create` was enqueued in the same transaction | NFR-ST-004 |

Existing automated coverage for these: `services/smarttransfer-service/tests/{guards,validation,write-path,read-routes,command-outcome}.test.ts`. Mapping of each AC to a specific test case has not been verified. ⚠ ASSUMPTION - verify.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Cycle lifecycle after create (open, freeze, allocate, review, publish, close, cancel) | missing; only `draft` is written | `services/smarttransfer-service/src/modules/movement/consumer.ts`, `docs/smarttransfer/state-machines.md` |
| Transfer requests, preferences, eligibility | missing; tables only | `services/smarttransfer-service/src/modules/movement/schema.ts`, `services/smarttransfer-service/src/topics.ts` |
| Committee and approval | missing; approval path undecided (D-ST-08) | `docs/smarttransfer/open-items.md` |
| Allocation solver and runs | missing; runtime undecided (D-ST-05, D-ST-06) | `docs/smarttransfer/open-items.md` |
| Order generation and numbering, digital signing | missing; `order_number` column only; signing undecided (D-ST-12) | `services/smarttransfer-service/src/modules/movement/schema.ts` |
| Relieving, joining, `hrms.posting.apply` publisher | missing; HRMS consumer exists but nothing in SmartTransfer publishes the command | `services/hrms-service/src/topics.ts`, `services/smarttransfer-service/src/topics.ts` |
| Appeal and override governance | missing; undecided (D-ST-18) | `docs/smarttransfer/open-items.md` |
| Domain events (`smarttransfer.*`) | no event emitted; `EVENTS = {}`. Contracts frozen but consumers (audit, notification) do not subscribe, so emission is withheld to satisfy the orphan-event contract ratchet | `services/smarttransfer-service/src/topics.ts`, `.../consumer.ts` |
| eOffice and estab integration | missing; estab refuses `hr_transfer_order` and `hr_posting_cycle` raises (no decision consumer) unless a deployment sets `EXTRA_DECISION_CONSUMED_REF_TYPES` | `docs/specs/estab/FRS.md` |
| Employee self-service surface | missing | `services/smarttransfer-service/src/modules/movement/routes.ts` |
| Role differentiation (`smarttransfer_user` vs `smarttransfer_admin`) | stub; both in one list, and no cancel, approve or admin-only action exists | `services/smarttransfer-service/src/modules/movement/routes.ts` |
| Movement-type catalogue | missing; `movementTypeId` is an unvalidated opaque UUID, there is no lookup | `services/smarttransfer-service/src/modules/movement/schema.ts` |
| Transfer policy content (rule pack) | blocked; D-ST-15 is an information request | `docs/smarttransfer/open-items.md` |
| Payroll and DDO consequences of a posting | undecided (D-ST-13, D-ST-14); HRMS posting-event consumers absent | `docs/specs/hrms/FRS.md` |
| Runbook for this service | none found under `docs/runbooks`; no smarttransfer gap-ledger file found | `docs/runbooks/` |
| Web UI | none found in the paths read | ⚠ ASSUMPTION - verify under `apps/web` |
| Design docs describe unbuilt routes as sketch and carry a baseline commit older than main | stale risk; trust code over `docs/smarttransfer/api-sketch.md` | `docs/smarttransfer/README.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | The master spec `SMARTTRANSFER-MASTER-SPEC-v3` and `smarttransfer/M00/DECISIONS.md` are cited by the code but were not located in the repo paths read. Where do they live? | HR/SmartTransfer | open |
| 2 | Roles `smarttransfer_user` and `smarttransfer_admin` exist in the identity realm and tokens | Identity Lead | open |
| 3 | Exact HTTP status for schema-validation failures (from `registerSchemaErrorHandler`) | HR/SmartTransfer | open |
| 4 | Only `smarttransfer_standalone` includes `smarttransfer` by default | Platform / Admin Lead | open |
| 5 | Which AC map to which existing test cases | QA Lead | open |
| 6 | Any `apps/web` screens for SmartTransfer | Web Lead | open |
| 7 | Performance targets for runs and API | HR/SmartTransfer | open |
| 8 | Whether the HRMS transfer paths will become thin callers of `applyPosting` (D-ST-09), and whether `hrms.employee.transferred` is superseded | HR/SmartTransfer | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft grounded in `origin/main` at merge of PR #2683 |
