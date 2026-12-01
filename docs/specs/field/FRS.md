---
title: "Field Service — Functional Requirements Specification"
doc_type: frs
status: draft
owner: Field domain
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/field-service/src/app.ts
  - services/field-service/src/topics.ts
  - services/field-service/src/shared/context.ts
  - services/field-service/src/modules/tasks/ (routes.ts, domain.ts, schema.ts, consumer.ts)
  - services/field-service/src/modules/visits/ (routes.ts, domain.ts, schema.ts, repo.ts, consumer.ts)
  - services/field-service/src/modules/routes/ (routes.ts, domain.ts)
  - services/field-service/src/modules/sync/ (routes.ts, domain.ts, schema.ts, repo.ts, consumer.ts)
  - services/field-service/migrations/0001_field_foundation.sql
  - services/field-service/migrations/0002_outbox_inbox.sql
  - docs/gap-ledger/field.md
  - docs/specs/inspection/FRS.md
  - docs/COMP-008-MOBILE-PARITY-ROADMAP.md
---

# Field Service — Functional Requirements Specification

## Purpose

This document specifies what `field-service` does today: field task assignment, GPS check-in and check-out visits, daily route planning, and offline-operation intake. It is for developers, QA and product owners of the Field domain. Behaviour claims cite code; where the code stops short of the intent, the item is listed under **Gaps** rather than described as working.

## Scope

In scope: the four modules of `services/field-service/src/modules/` (`tasks`, `visits`, `routes`, `sync`), their tables in the `field` schema, the commands and events in `services/field-service/src/topics.ts`, and the roles that gate them.

Out of scope:
- The web screens under `apps/web/src/app/(app)/field/` (only referenced where they confirm behaviour; see `docs/gap-ledger/field.md`).
- A native mobile client. `docs/COMP-008-MOBILE-PARITY-ROADMAP.md` records mobile coverage for `field` as none.
- Inspections, checklists and inspector assignment (see **Boundary with inspection-service**).

Segments: segment-agnostic (`segments: []`). No segment-specific code was found in `field-service`.

## Module overview

`field-service` is a Fastify service (`services/field-service/src/app.ts`) that registers four route groups: tasks, visits, routes and sync. Writes follow the platform async pattern: the HTTP handler validates, then publishes a command and returns `202`; a queue consumer applies the change in a database transaction, writes an audit record and enqueues an outbox event (`services/field-service/src/modules/visits/consumer.ts`). Data lives in the `field` Postgres schema with forced row-level security keyed on `app.tenant_id` (`services/field-service/migrations/0001_field_foundation.sql`).

### Boundary with inspection-service

`field-service` and `inspection-service` are separate, unlinked domains.
- `field-service` manages generic field tasks (a `taskType` string, a title, a target location), the visit log and routes. It has no checklist, template, finding or form-response concept.
- `docs/specs/inspection/FRS.md` (merged) specifies inspections and states that `field-service` has no link to inspection-service.
- A search of `services/field-service/src` for "inspection" returned no match, and `CONSUMED_EVENTS` is empty (`services/field-service/src/topics.ts`). So no event, call or foreign key connects the two today.
- A `taskType` of "inspection" could be created as free text, but this would create no inspection record. Linking the two is a gap (see Gaps).

## Actors & permissions

Roles are matched by `hasAnyRole` from `@civitasone/auth`; there are no permission keys in the field routes (`requirePermissionKey` exists in `services/field-service/src/shared/context.ts` but no route in `modules/` calls it).

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `field_admin` (supervisor) | Create, update, assign, cancel, delete tasks; list the agent roster; create routes; see all tenant tasks, visits, routes; see rounded visit coordinates; start, complete and check in on any task | Nothing found that is denied within the tenant | `services/field-service/src/modules/tasks/routes.ts`, `services/field-service/src/shared/context.ts` |
| `super_admin` | Same as `field_admin` | — | same |
| `field_agent` | List and read own tasks; start, complete and check in on own assigned tasks; check out; read own visits and routes; reorder a route; push and pull sync | Create, update, assign, cancel tasks; list the roster; create routes; read others' tasks, visits or routes (404/403); see visit coordinates (returned as null) | `services/field-service/src/modules/tasks/routes.ts`, `services/field-service/src/modules/visits/repo.ts` |

Role strings were re-derived from `FIELD_ROLES` / `ADMIN_ROLES` constants in each `routes.ts`.

## Functional behaviours

### FR-FIELD-001: Create and assign a field task

- **Trigger / precondition:** caller holds `field_admin` or `super_admin`.
- **Main flow:**
  1. `POST /v1/field/tasks` validates the body (title 1-256, taskType 1-64, priority 1-5 default 3, optional latitude/longitude/address/dueDate/metadata).
  2. Status is `assigned` if `assigneeId` is supplied, else `unassigned`.
  3. A `field.task.create` command is published; the response is `202`.
  4. The consumer inserts the task and emits `field.task.created`.
- **Alternate / error flows:** `POST /v1/field/tasks/:id/assign` rejects (422 `ASSIGNMENT_INVALID`) a completed or cancelled task, or assignment to the current assignee; 409 `VERSION_CONFLICT` if the supplied `version` is stale; 404 if absent. `PATCH /v1/field/tasks/:id` updates details under the same version check.
- **Postcondition:** task row exists with `version` 1; incremented on each change.
- **Source (path):** `services/field-service/src/modules/tasks/routes.ts`, `services/field-service/src/modules/tasks/domain.ts`, `services/field-service/src/modules/tasks/consumer.ts`

### FR-FIELD-002: Task lifecycle (start, complete, cancel)

- **Trigger / precondition:** task exists in the caller's tenant.
- **Main flow:**
  1. `POST /v1/field/tasks/:id/start` moves `assigned` to `in_progress`; `.../complete` moves `in_progress` to `completed`; both need the caller to be the assignee or a supervisor.
  2. `POST .../cancel` and `DELETE /v1/field/tasks/:id` (a soft cancel) are supervisor-only.
  3. Each takes the current `version` and returns `202`.
- **Alternate / error flows:** an invalid transition returns 422 `TRANSITION_INVALID`. Allowed transitions: `unassigned` to `assigned`/`cancelled`; `assigned` to `in_progress`/`cancelled`/`unassigned`; `in_progress` to `completed`/`cancelled`; `completed` and `cancelled` are terminal. A non-assigned agent gets 403 and a `field.task.<action>.denied` audit record.
- **Postcondition:** `completed_at` or `cancelled_at` columns exist for the end states.
- **Source (path):** `services/field-service/src/modules/tasks/domain.ts`, `services/field-service/src/modules/tasks/routes.ts`, `services/field-service/src/shared/context.ts`

### FR-FIELD-003: List and read tasks (agent scoping)

- **Trigger / precondition:** any field role.
- **Main flow:**
  1. `GET /v1/field/tasks` lists with filters `status`, `assigneeId`, `dueBefore`, `dueAfter`, paged by `limit` (max 200) and `offset`.
  2. For a plain agent the `assigneeId` filter is forced to the caller. `GET /v1/field/tasks/my` always filters to the caller.
  3. `GET /v1/field/tasks/:id` returns 404 (not 403) for another agent's task, avoiding an existence oracle.
- **Source (path):** `services/field-service/src/modules/tasks/routes.ts`

### FR-FIELD-004: Supervisor roster and KPIs

- **Main flow:** `GET /v1/field/agents` returns distinct assignees with workload (supervisors only). `GET /v1/field/dashboard/kpis` returns task counts by status and a total; agents see only their own counts.
- **Source (path):** `services/field-service/src/modules/tasks/routes.ts`

### FR-FIELD-005: Geo-tagged check-in

- **Trigger / precondition:** the caller is the task's assignee or a supervisor; the task exists.
- **Main flow:**
  1. `POST /v1/field/visits/check-in` takes `taskId`, `latitude`, `longitude`.
  2. The server validates the coordinate ranges, loads the task, applies the assignee check, and stamps `checkInAt` with the server clock.
  3. A `field.visit.check_in` command is published (`202`); the consumer inserts the visit and emits `field.visit.checked_in`.
- **Alternate / error flows:** 422 `INVALID_LOCATION`; 404 task not found; 403 when not assigned.
- **Postcondition:** a `field.visits` row with check-in coordinates and time. The coordinates are not compared to the task location (see Gaps).
- **Source (path):** `services/field-service/src/modules/visits/routes.ts`, `services/field-service/src/modules/visits/consumer.ts`

### FR-FIELD-006: Check-out with notes and photo references

- **Main flow:**
  1. `POST /v1/field/visits/:id/check-out` takes optional coordinates, `notes` (max 2000) and up to 10 `photos` strings.
  2. The server sets `checkOutAt`, computes duration in minutes and classifies the outcome: under 5 minutes `short_visit`, 5-120 `completed`, over 120 `extended_visit`.
  3. A `field.visit.check_out` command is published; the consumer updates the visit with a version check and emits `field.visit.checked_out`.
- **Alternate / error flows:** 404 visit not found; 422 `INVALID_CHECKOUT` if there is no check-in or the time is not after it.
- **Postcondition:** visit holds duration, outcome, notes, photos.
- **Source (path):** `services/field-service/src/modules/visits/routes.ts`, `services/field-service/src/modules/visits/domain.ts`

### FR-FIELD-007: Visit history and coordinate redaction

- **Main flow:** `GET /v1/field/visits` (optional IST `from`/`to` day range), `/by-task/:taskId`, `/by-agent/:agentId`, `/:id`. Agents see only their own visits; `by-agent` for another agent returns 403. Coordinates are returned rounded to 3 decimals for supervisors and as null for agents (full precision never leaves the server, per owner decision #35 cited in the code).
- **Source (path):** `services/field-service/src/modules/visits/repo.ts`, `services/field-service/src/modules/visits/routes.ts`

### FR-FIELD-008: Daily route planning

- **Trigger / precondition:** supervisor creates a route for an agent and date.
- **Main flow:**
  1. `POST /v1/field/routes` takes `assigneeId`, `date`, and 2-50 waypoints (taskId, coordinates, priority 1-5, optional time window).
  2. The server computes a greedy nearest-neighbour order weighted by priority and a score (distance, estimated duration at 30 km/h plus 15 minutes per stop).
  3. A `field.route.create` command is published (`202`).
  4. `GET /v1/field/routes/today` returns the caller's route for the current UTC date; `/routes`, `/routes/by-agent`, `/routes/:id` read routes.
  5. `PATCH /v1/field/routes/:id/reorder` replaces the order; it must be a permutation of 0..n-1, with a version check.
- **Alternate / error flows:** 422 `INVALID_ORDER`; 409 `VERSION_CONFLICT`.
- **Source (path):** `services/field-service/src/modules/routes/routes.ts`, `services/field-service/src/modules/routes/domain.ts`

### FR-FIELD-009: Offline operation push and pull

- **Trigger / precondition:** any field role with queued offline operations.
- **Main flow:**
  1. `POST /v1/field/sync/push` accepts 1-500 operations (id, `entityType` in task/visit/route, `create`/`update`/`delete`, payload, `clientTimestamp`, `clientVersion`).
  2. The batch is validated (entity types, timestamps, no duplicate ids) and a `field.sync.push` command is published; response `202` states only that the batch was accepted.
  3. The consumer inserts each operation into `field.sync_queue` with status `pending` and emits `field.sync.completed`.
  4. `GET /v1/field/sync/pull?since=` returns the caller's own queue rows changed since the timestamp.
- **Alternate / error flows:** 422 `INVALID_BATCH`.
- **Postcondition:** operations are stored, not applied to tasks, visits or routes (see Gaps).
- **Source (path):** `services/field-service/src/modules/sync/routes.ts`, `services/field-service/src/modules/sync/consumer.ts`, `services/field-service/src/modules/sync/domain.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-FIELD-001 | Task statuses and transitions are limited to the state machine in FR-FIELD-002. | `services/field-service/src/modules/tasks/domain.ts` |
| BRL-FIELD-002 | Task and route mutations use optimistic locking: the client sends `version`; a mismatch returns 409. | `services/field-service/src/modules/tasks/routes.ts` |
| BRL-FIELD-003 | Only the assigned agent or a supervisor may start, complete or check in on a task; refusals are audited. | `services/field-service/src/shared/context.ts` |
| BRL-FIELD-004 | Agents see only their own tasks, visits and routes; a cross-agent read returns 404 or 403. | `services/field-service/src/modules/tasks/routes.ts`, `services/field-service/src/modules/visits/routes.ts` |
| BRL-FIELD-005 | Visit outcome is derived from duration: under 5 min short, up to 120 min completed, over 120 min extended. | `services/field-service/src/modules/visits/domain.ts` |
| BRL-FIELD-006 | Check-in time is the server clock, not the device clock. | `services/field-service/src/modules/visits/routes.ts` |
| BRL-FIELD-007 | Visit coordinates are exposed only to supervisors, rounded to 3 decimals. | `services/field-service/src/modules/visits/repo.ts` |
| BRL-FIELD-008 | Route order must be a permutation of the waypoints. | `services/field-service/src/modules/routes/routes.ts` |
| BRL-FIELD-009 | Cross-tenant access is blocked by forced row-level security on `app.tenant_id`; an unset tenant matches zero rows. | `services/field-service/migrations/0001_field_foundation.sql` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `field.tasks` | tenant_id, assignee_id, task_type, title, status, priority, latitude, longitude, address, due_date, completed_at, cancelled_at, metadata, version | Status default `unassigned` | `services/field-service/migrations/0001_field_foundation.sql` |
| `field.visits` | task_id (FK), agent_id, check_in/out latitude, longitude, time, duration_minutes, outcome, notes, photos (jsonb) | Photos are a jsonb list of strings | same |
| `field.route_plans` | assignee_id, route_date, status, waypoints, optimized_order, total_distance_km, estimated_duration_minutes | Status default `draft` | same |
| `field.sync_queue` | agent_id, entity_type, entity_id, operation, payload, client_timestamp, client_version, status, attempts, last_error, processed_at | Status default `pending` | same |
| `_outbox.messages` | topic, event_type, tenant_id, payload, published_at | Transactional outbox | `services/field-service/migrations/0002_outbox_inbox.sql` |
| Commands | `field.task.create/update/assign/start/complete/cancel/delete`, `field.visit.check_in/check_out`, `field.route.create/reorder`, `field.sync.push` | Published by routes, consumed in-service | `services/field-service/src/topics.ts` |
| Events emitted | `field.task.created/assigned/started/completed/cancelled/deleted`, `field.visit.checked_in/checked_out`, `field.route.created/reordered`, `field.sync.completed` | Via outbox | `services/field-service/src/topics.ts` |
| Events consumed | none (`CONSUMED_EVENTS` is empty) | — | `services/field-service/src/topics.ts` |
| Audit | `audit.event.record`; actions such as `visit.check_in`, `sync.push` | Written in each consumer transaction | `services/field-service/src/shared/audit.ts` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/field/tasks` | Create task | field_admin, super_admin | `modules/tasks/routes.ts` |
| GET | `/v1/field/tasks`, `/tasks/my`, `/tasks/:id` | List / read tasks | any field role (agent-scoped) | `modules/tasks/routes.ts` |
| PATCH | `/v1/field/tasks/:id` | Update details | admin | `modules/tasks/routes.ts` |
| POST | `/v1/field/tasks/:id/assign` | Assign | admin | `modules/tasks/routes.ts` |
| POST | `/v1/field/tasks/:id/start`, `/complete` | Lifecycle | assignee or supervisor | `modules/tasks/routes.ts` |
| POST | `/v1/field/tasks/:id/cancel` | Cancel | admin | `modules/tasks/routes.ts` |
| DELETE | `/v1/field/tasks/:id` | Soft-cancel | admin | `modules/tasks/routes.ts` |
| GET | `/v1/field/agents` | Roster | admin | `modules/tasks/routes.ts` |
| GET | `/v1/field/dashboard/kpis` | Status counts | any field role | `modules/tasks/routes.ts` |
| GET | `/v1/field/visits`, `/visits/:id`, `/visits/by-task/:taskId`, `/visits/by-agent/:agentId` | Visit history | any field role (agent-scoped) | `modules/visits/routes.ts` |
| POST | `/v1/field/visits/check-in` | Check in | assignee or supervisor | `modules/visits/routes.ts` |
| POST | `/v1/field/visits/:id/check-out` | Check out | any field role | `modules/visits/routes.ts` |
| POST | `/v1/field/routes` | Create and optimise route | admin | `modules/routes/routes.ts` |
| GET | `/v1/field/routes`, `/routes/by-agent`, `/routes/today`, `/routes/:id` | Read routes | any field role | `modules/routes/routes.ts` |
| PATCH | `/v1/field/routes/:id/reorder` | Reorder | any field role | `modules/routes/routes.ts` |
| POST | `/v1/field/sync/push` | Push offline batch | any field role | `modules/sync/routes.ts` |
| GET | `/v1/field/sync/pull` | Pull own changes | any field role | `modules/sync/routes.ts` |

All paths are under `services/field-service/src/`.

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-FIELD-001 | Security | Rate limit 300 requests/min per actor; health, ready and metrics paths excluded (`app.ts`). | Unit/integration test of limiter |
| NFR-FIELD-002 | Security | Request body capped at 1 MiB (`app.ts`); sync batch capped at 500 operations (`modules/sync/routes.ts`). | Oversize-body test |
| NFR-FIELD-003 | Security | Tenant isolation by forced RLS on all four tables (`migrations/0001_field_foundation.sql`). | RLS test with unset GUC returns zero rows |
| NFR-FIELD-004 | Audit | Every applied mutation writes an audit record in the same transaction; denials are audited best effort (`shared/context.ts`). | Consumer tests (`tests/consumers.test.ts`) |
| NFR-FIELD-005 | Reliability | Consumers are idempotent via `markProcessed` on the message id (`modules/*/consumer.ts`). | Replay a message; expect one row |
| NFR-FIELD-006 | Mobile / offline | The service accepts offline batches (FR-FIELD-009) but does not replay them. No mobile client exists. Latency, payload-size and battery targets: ⚠ ASSUMPTION — verify; none are defined in code. | To be defined |
| NFR-FIELD-007 | Performance | Task reads are cached per tenant and task id (`modules/tasks/routes.ts`); no latency target is defined in code. ⚠ ASSUMPTION — verify. | To be defined |
| NFR-FIELD-008 | Privacy | Precise GPS is never returned; supervisors get 3-decimal values (`modules/visits/repo.ts`). | `tests/visits-coordinate-redaction.test.ts` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| all | None found in `services/field-service` | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-FIELD-001 | Given a supervisor, when creating a task with an `assigneeId`, then the API returns 202 and the task is `assigned` once consumed. | FR-FIELD-001 |
| AC-FIELD-002 | Given an `assigned` task, when a different agent calls start, then the response is 403 and a denied audit record exists. | FR-FIELD-002 |
| AC-FIELD-003 | Given a `completed` task, when assign is called, then 422 `ASSIGNMENT_INVALID`. | FR-FIELD-001 |
| AC-FIELD-004 | Given a stale `version`, when updating or transitioning, then 409 `VERSION_CONFLICT`. | FR-FIELD-001, 002 |
| AC-FIELD-005 | Given an agent, when listing tasks with another agent's `assigneeId`, then only the caller's tasks return. | FR-FIELD-003 |
| AC-FIELD-006 | Given an assigned agent, when checking in with valid coordinates, then a visit with a server-stamped check-in time exists. | FR-FIELD-005 |
| AC-FIELD-007 | Given a 3-minute visit, when checking out, then outcome is `short_visit`. | FR-FIELD-006 |
| AC-FIELD-008 | Given an agent, when reading a visit, then coordinates are null; given a supervisor, they are rounded to 3 decimals. | FR-FIELD-007 |
| AC-FIELD-009 | Given 3 waypoints, when creating a route, then a stored order is produced; a reorder that repeats an index returns 422. | FR-FIELD-008 |
| AC-FIELD-010 | Given a batch with a duplicate operation id, when pushing, then 422 `INVALID_BATCH`. | FR-FIELD-009 |
| AC-FIELD-011 | Given a valid batch, when pushing, then rows exist in `field.sync_queue` with status `pending`. | FR-FIELD-009 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Offline sync replay: pushed operations are stored `pending` and never applied to tasks, visits or routes; nothing calls `markProcessed`/`markFailed`; pull returns only `processed` rows, so pushed ops never surface | stub | `services/field-service/src/modules/sync/routes.ts` (comment), `services/field-service/src/modules/sync/repo.ts` |
| Conflict resolution (`resolveConflict`, `determineStrategy`, server/client/merge) is defined but not called by any route or consumer | unwired | `services/field-service/src/modules/sync/domain.ts` |
| Geo-fence: `validateGeoFence` (default 200 m) is defined but never called; check-in does not compare position with the task location | unwired | `services/field-service/src/modules/visits/domain.ts`, `services/field-service/src/modules/visits/routes.ts` |
| Task priority score and SLA breach detection are defined but not called by any route | unwired | `services/field-service/src/modules/tasks/domain.ts` |
| Route status transitions (`validateRouteTransition`) are not used by any route; no endpoint moves a route to `in_progress` or `completed` | unwired | `services/field-service/src/modules/routes/domain.ts` |
| Route reorder lets any field role reorder any tenant route; no assignee check was found in the handler | partial | `services/field-service/src/modules/routes/routes.ts` |
| Route creation does not check that waypoint `taskId`s exist or belong to the assignee | partial | `services/field-service/src/modules/routes/routes.ts` |
| Photos are free strings (max 10); no upload, storage or document-service link in the service | partial | `services/field-service/src/modules/visits/routes.ts` |
| Check-out does not restrict to the visit's own agent; no ownership check was found in the handler | partial | `services/field-service/src/modules/visits/routes.ts` |
| Check-in does not require the task to be `in_progress`, and does not block a second open visit for the same task | partial | `services/field-service/src/modules/visits/routes.ts` |
| No link to inspection-service: no inspection reference on tasks, no consumed events | missing | `services/field-service/src/topics.ts` |
| Consumes no events from other services (for example no work-order, grievance or HR source of tasks) | missing | `services/field-service/src/topics.ts` |
| No native mobile client | missing | `docs/COMP-008-MOBILE-PARITY-ROADMAP.md` |
| Web "Agents" page lists tasks, not agents; no territory or performance data; hub tiles share one icon | partial | `docs/gap-ledger/field.md` (GAP-FIELD-HOME-01, -03) |
| Task and visit records are not linked to a geofenced master of locations or beats | missing | `services/field-service/migrations/0001_field_foundation.sql` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Mobile and offline performance targets (latency, batch size, sync window) are not defined in code. ⚠ ASSUMPTION — verify | Field domain | open |
| 2 | Whether the geo-fence radius (200 m) is a required policy. ⚠ ASSUMPTION — verify | Field domain | open |
| 3 | Whether the gateway enforces module gating or extra role checks for `/v1/field`; not read here. ⚠ ASSUMPTION — verify | Platform | open |
| 4 | Which role assigns `field_agent` and `field_admin` (identity-service seeding) was not traced. ⚠ ASSUMPTION — verify | Identity domain | open |
| 5 | Intended relationship to inspection-service (shared task, event link, or none). | Product owner | open |
| 6 | The governing BRD for field was not located; requirements here are derived from code. ⚠ ASSUMPTION — verify | Product owner | open |
| 7 | Ownership checks on route reorder and check-out were read from the handlers only; confirm against `tests/field-agent-scope.test.ts`. | Field domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Field domain (documentation) | Initial draft from `services/field-service` source |
