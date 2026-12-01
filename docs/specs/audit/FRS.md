---
title: "Audit Trail - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Platform/Audit
segments: []   # segment-agnostic: no per-segment branching found in audit-service/src
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/audit-service/src/app.ts
  - services/audit-service/src/worker.ts
  - services/audit-service/src/topics.ts
  - services/audit-service/src/modules/events/ (consumer.ts, domain.ts, repo.ts, routes.ts, schema.ts, queries.ts)
  - services/audit-service/src/modules/exports/ (routes.ts, consumer.ts, signing.ts, validators.ts, repo.ts)
  - services/audit-service/src/modules/admin/routes.ts
  - services/audit-service/src/scripts/replay-lost-audit-events.ts
  - services/audit-service/migrations/ (0001, 0004, 0005, 0006, 0010, 0011, 0014, 0027, 0029, 0036, 0038)
  - packages/observability/src/index.ts (registerOpsRoutes, /metrics guard)
  - services/gateway-service/src/registry.ts
  - tests/quality-program/L6-security/audit-immutability.test.ts
  - docs/runbooks/audit.md
  - docs/gap-ledger/audit.md
---

# Audit Trail - Functional Requirements Specification

## Purpose

This document specifies what the audit-trail capability of `audit-service` does today: ingesting audit events from the other services, chaining them with hashes, storing them append-only, serving them to authorised readers and exporting them as signed artifacts. It is for product owners, QA, security reviewers and the Platform/Audit team. Behaviour claims cite code. Where a property is stated in a comment or a runbook but is not enforced or not wired, it is listed under Gaps and is not described as a feature. Immutability and `/metrics` exposure are known hardening topics being handled in a separate effort; this document records the state of `origin/main` at `f9c3ed4dc` and does not assume that work is done.

## Scope

In scope: the audit-event store (`events.events`), the event ingestion consumers, the hash chain, the read/list/count/summary/entity-trail APIs, the masked-actor reveal, the direct-write API, the signed export pipeline, retention fields, and the platform-level `/metrics` guard that this service inherits.

Out of scope here: the audit-management functions that live in the same service (audit plans, observations, paras, pending-recovery register, compliance checklists, risk register, vigilance and investigation). They are registered in `services/audit-service/src/app.ts` and should get their own FRS. The web screens (`apps/web/.../audit`) are only referenced via the gap ledger.

## Module overview

`audit-service` owns the `civitas_audit` database (`docs/runbooks/audit.md` Purpose). Other services write an audit event to their own outbox with topic `audit.event.record`; the relay publishes it, and `audit-worker` consumes it into `events.events` (`services/audit-service/src/topics.ts` `CONSUMED_EVENTS`; `services/audit-service/src/modules/events/consumer.ts`). A grep for the literal `audit.event.record` finds producers across dozens of `services/*/src` directories (for example identity, finance, hrms, procurement, workflow, gateway), so ingestion is fleet-wide. The gateway routes `/api/audit` and `/api/v1/audit` to this service on port 3004 (`services/gateway-service/src/registry.ts:26-27`).

Governing BRD: ⚠ ASSUMPTION — verify: no audit-specific BRD was found under `docs/product/` or `docs/compliance/`; CERT-In requirements are cited from code comments (`services/audit-service/migrations/0004_cert_in_audit_fields.sql`) and the runbook, not from the directive text.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `audit_officer` | List, count, summarise, fetch events and entity trails (masked actor and IP); reveal clear actor and IP for one event with a reason; create and read exports | Direct-write events; PII export; cross-tenant read | `services/audit-service/src/modules/events/routes.ts:13-18,241-262`; `exports/routes.ts:17-18` |
| `audit_admin` | All reads; direct-write (`POST /v1/audit/events`); cross-tenant read; PII-inclusive export | Reveal (reveal is `audit_officer` only) | `events/routes.ts:182,211-218,325-328`; `exports/validators.ts:9` |
| `super_admin`, `platform_admin` | Same read, direct-write, cross-tenant read and PII export as `audit_admin` | Reveal | `events/routes.ts:13-18,182,327`; `exports/validators.ts:9` |
| `tenant_admin` | Nothing on the audit log (explicitly excluded; Owner Decision #20) | Read, export, reveal | `events/routes.ts:14-16` |
| Producing services (any) | Publish `audit.event.record` / `audit.event.ingest` via outbox | Read the store | `services/audit-service/src/topics.ts:6-9` |

Note: some roles also read the admin listings (`/v1/audit/risks`, `/breakglass`, `/exports`) including `finance_admin` (`services/audit-service/src/modules/admin/routes.ts:15`); those are outside this FRS.

## Functional behaviours

### FR-AUDIT-001: Ingest an audit event from the queue

- **Trigger / precondition:** a message arrives on `audit.event.record` or `audit.event.ingest`.
- **Main flow:**
  1. `assertIngestable` checks `tenantId` and `actorId` are UUIDs, `payload` is an object, and `payload.resourceId` is a string of at most 256 chars.
  2. In one DB transaction: `markProcessed(messageId)` for dedupe; take `pg_advisory_xact_lock(hashtext(tenantId))`; read the tenant's latest row; compute the next strictly increasing `occurred_at`; build `payload._certIn` (IP, user agent, old/new value, `retainUntil` = now + 180 days) and `payload._eventAt`; compute `event_hash`; insert the row with `prev_hash` = previous `event_hash`.
  3. `event_at` is the producer commit time from the envelope timestamp, capped at the chain instant.
- **Alternate / error flows:** invalid tenant, actor, payload or resourceId throws `NonRetryableError` (dead-lettered immediately); Postgres class 22/23 errors are also non-retryable; other errors are retried. A duplicate `messageId` is silently skipped.
- **Postcondition:** one new chained row per unique message; the consumer does not re-emit audit events (avoids a loop).
- **Source (path):** `services/audit-service/src/modules/events/consumer.ts`

### FR-AUDIT-002: Hash chain construction and verification

- **Trigger / precondition:** every append (FR-AUDIT-001, FR-AUDIT-005).
- **Main flow:** `computeHash` is SHA-256 over `id:tenantId:type:prevHash:occurredAt:` plus a SHA-256 digest of the canonical (sorted-key) JSON of `{actor, target, payload}`. `verifyChain` re-derives each hash from stored rows and reports `linkBreaks` and `hashMismatches`. Rows written before fix V4-G-05 cannot reproduce their hash and report as mismatches.
- **Alternate / error flows:** the first row of a tenant is the anchor and is not link-checked.
- **Postcondition:** the chain is tamper-evident to anyone who re-runs verification. See Gaps: no API, job or alert calls `verifyChain` today.
- **Source (path):** `services/audit-service/src/modules/events/domain.ts` (`canonicalJson`, `computeHash`, `nextOccurredAt`, `verifyChain`); `events/repo.ts` (`verifyTenantChain`)

### FR-AUDIT-003: List, count, summarise and fetch events

- **Trigger / precondition:** caller holds one of `audit_officer`, `audit_admin`, `super_admin`, `platform_admin`.
- **Main flow:** `GET /v1/audit/events` (and legacy `/audit/events`) with `from`/`to` (default last 7 days), `type`, `service`, `resourceType`, `actor`, `outcome`, `limit`, `offset`; `/count`, `/summary`, `/:id` and `/v1/audit/entities/:type/:id` for entity trails. Actor label and IP are masked in list and detail output.
- **Alternate / error flows:** a `tenantId` query that differs from the caller's tenant requires `platform_admin`, `super_admin` or `audit_admin` (else 403) and writes an `audit.cross_tenant_read` event at severity `critical`. Rate limit 60 req/min on count and reveal.
- **Postcondition:** reads are tenant-scoped by both the WHERE clause and the RLS GUC (`runWithTenant`).
- **Source (path):** `services/audit-service/src/modules/events/routes.ts`; `events/repo.ts`

### FR-AUDIT-004: Reveal a masked actor and IP

- **Trigger / precondition:** `audit_officer`, own tenant only, `reason` of 10 to 1000 characters.
- **Main flow:** write an `audit.viewed` event first, then return the clear actor label and IP with `cache-control: no-store`.
- **Alternate / error flows:** if the audit write fails no data is returned (fail closed); unknown id gives 404.
- **Postcondition:** every reveal is itself a chained audit event.
- **Source (path):** `services/audit-service/src/modules/events/routes.ts:241-262`

### FR-AUDIT-005: Direct-write an audit event (API path)

- **Trigger / precondition:** `POST /v1/audit/events` by `audit_admin`, `super_admin` or `platform_admin`.
- **Main flow:** validate `type`, `resourceType`, `resourceId`, `severity` (info/warning/error/critical), optional `payload`; `writeEvent` takes the same per-tenant advisory lock and builds the same chained row, `retain_until` = now + 180 days; returns 201 with the id.
- **Alternate / error flows:** validation failure gives 400.
- **Postcondition:** event appended with caller IP and user agent.
- **Source (path):** `services/audit-service/src/modules/events/routes.ts:325-352`; `events/repo.ts` `writeEvent`

### FR-AUDIT-006: Request, generate, download and verify a signed export

- **Trigger / precondition:** `POST /v1/audit/exports` (or legacy `/audit/exports`) by a reader role; window at most `EXPORT_MAX_WINDOW_DAYS` (default 92).
- **Main flow:** the command is queued (202); the consumer inserts a pending export, writes a JSON or CSV artifact under `EXPORT_DIR` (default `/tmp/audit-exports`), computes SHA-256 and an HMAC-SHA256 signature over a canonical manifest, and marks it complete. `GET /v1/audit/exports/:id` returns status; `/download?token=` serves the file with `x-content-sha256` and signature headers; `/verify` recomputes both and reports `verified`.
- **Alternate / error flows:** PII columns (`ipAddress`, `userAgent`, `oldValue`, `newValue`) only with `includePii` and a PII role, re-checked in the consumer and at download; more than `EXPORT_MAX_ROWS` (default 50000) rows fails with `EXPORT_TOO_LARGE`; token is HMAC-bound to export, tenant and requester, short-lived and single-use (410 on replay); artifact retained `EXPORT_RETENTION_DAYS` (default 7) then 410. Separately, `GET /v1/audit/events/export` streams a CSV directly (10 req/min, same row cap, 413 if exceeded).
- **Postcondition:** artifact integrity can be re-proved by `/verify`. Signing key is `EXPORT_SIGNING_KEY`, falling back to `JWT_SECRET`.
- **Source (path):** `services/audit-service/src/modules/exports/` (`routes.ts`, `consumer.ts`, `signing.ts`, `validators.ts`); `events/routes.ts:117-168`

### FR-AUDIT-007: Replay lost audit events (operator tool)

- **Trigger / precondition:** operator runs the CLI against a producer's outbox.
- **Main flow:** finds events committed and relayed but absent from the store; only with `--apply` clears `published_at` on the producer's outbox rows so the normal relay re-sends them with the same message id (deduped by FR-AUDIT-001).
- **Postcondition:** no direct writes to the audit store.
- **Source (path):** `services/audit-service/src/scripts/replay-lost-audit-events.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-AUDIT-001 | The audit log is append-only: the application exposes no update or delete route for events. | `services/audit-service/src/modules/events/routes.ts` (read and create only) |
| BRL-AUDIT-002 | Chain appends are serialised per tenant with an advisory lock so the chain cannot fork. | `events/consumer.ts`; `events/repo.ts` `writeEvent` |
| BRL-AUDIT-003 | `occurred_at` is strictly increasing per tenant and is the exact instant hashed; `event_at` records when the action happened and is also bound into the hash. | `events/domain.ts` `nextOccurredAt`; `migrations/0036_audit_event_at.sql` |
| BRL-AUDIT-004 | Every event carries `retain_until` of at least 180 days from occurrence (CERT-In). | `migrations/0004_cert_in_audit_fields.sql`; `events/consumer.ts` |
| BRL-AUDIT-005 | Reads are tenant-scoped; cross-tenant reads need `platform_admin`, `super_admin` or `audit_admin` and are themselves audited at `critical`. | `events/routes.ts:34-48,182` |
| BRL-AUDIT-006 | Actor and IP are masked in read output; clear values only via the audited reveal by `audit_officer` with a reason. | `events/routes.ts:14-16,241-262`; `events/domain.ts` `maskActorLabel`, `maskIpAddress` |
| BRL-AUDIT-007 | PII export columns need an explicit opt-in and a PII role (`audit_admin`, `super_admin`, `platform_admin`). | `exports/validators.ts:9,14-17` |
| BRL-AUDIT-008 | The export download token never appears in access logs and is single-use. | `app.ts:26-28` (redacted request serializer); `exports/routes.ts` |
| BRL-AUDIT-009 | A message that can never be stored is dead-lettered once, not retried; transient failures stay retryable and the message is deleted only after commit. | `events/consumer.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `events.events` | `id`, `tenant_id`, `type`, `actor` jsonb, `target`, `payload` jsonb, `severity`, `prev_hash`, `event_hash`, `correlation_id`, `occurred_at`, `event_at`, `created_at`, `created_by`, `ip_address`, `user_agent`, `old_value`, `new_value`, `retain_until` | Monthly RANGE-partitioned on `created_at`, primary key `(id, created_at)`; RLS forced with `tenant_isolation` | `migrations/0001_init.sql`; `0004`; `0014_partition_audit_events.sql`; `0010_rls_tenant_isolation.sql`; `0036` |
| `exports.exports` | `id`, `tenant_id`, `period_from/to`, `format`, `status`, `content_sha256`, `signature`, `signature_alg`, `signing_key_id`, `includes_pii`, `expires_at` | Export lifecycle and integrity proof | `migrations/0001_init.sql`; `0009_export_signing.sql` |
| Export download redemptions | token redemption rows | Single-use token ledger | `migrations/0033_export_download_redemptions.sql` |
| `_inbox.processed` | `message_id`, `processed_at` | Dedupe; purged by the shared outbox job with a retention of audit outbox days plus one | `migrations/0001_init.sql`; `worker.ts` |
| Consumed `audit.event.record`, `audit.event.ingest` | envelope `tenantId`, `actorId`, `correlationId`, `type`, `payload{service, action, resourceType, resourceId, outcome, ...}` | `IngestPayload` shape | `topics.ts`; `events/domain.ts` |
| Emitted `audit.export.requested` | export id | Emitted by the export consumer | `topics.ts` `EVENTS`; `exports/consumer.ts` |
| Self-emitted types `audit.cross_tenant_read`, `audit.viewed` | via `writeEvent` | Written inline, not via the queue | `events/routes.ts` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET | `/v1/audit/events` (also `/audit/events`) | List with filters | audit_officer, audit_admin, super_admin, platform_admin | `events/routes.ts:171-240` |
| GET | `/v1/audit/events/count` (also `/audit/events/count`) | Count for filters | same | `events/routes.ts:105-113` |
| GET | `/v1/audit/events/summary` | Whole-history totals for caller's tenant | same | `events/routes.ts:267` |
| GET | `/v1/audit/events/export` (also `/audit/events/export`) | Direct CSV, capped | same | `events/routes.ts:117-169` |
| GET | `/v1/audit/events/:id` (also `/audit/events/:id`) | One event | same | `events/routes.ts:273-300` |
| GET | `/v1/audit/entities/:type/:id` | Entity audit trail | same | `events/routes.ts:310` |
| POST | `/v1/audit/events/:id/reveal` | Audited reveal | audit_officer | `events/routes.ts:241` |
| POST | `/v1/audit/events` | Direct write | audit_admin, super_admin, platform_admin | `events/routes.ts:325` |
| POST | `/v1/audit/exports` (also `/audit/exports`) | Request signed export (202) | reader roles; PII needs PII role | `exports/routes.ts:81-82` |
| GET | `/v1/audit/exports/:id`, `/:id/download`, `/:id/verify` | Status, download, integrity check | reader roles | `exports/routes.ts:85,98,151` |
| GET | `/health`, `/ready`, `/metrics` | Ops endpoints | `/metrics`: see NFR-AUDIT-005 | `app.ts:62`; `packages/observability/src/index.ts:837,905` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-AUDIT-001 | audit | Every event retained at least 180 days (`retain_until`); stated in `docs/runbooks/audit.md` Purpose and `migrations/0004_cert_in_audit_fields.sql`. Current enforcement is the column only; there is no purge, so rows are in practice kept indefinitely (see Gaps). | `tests/quality-program/L6-security/audit-immutability.test.ts` (immutability only); ⚠ ASSUMPTION — verify retention test |
| NFR-AUDIT-002 | audit | Append-only at the DB layer: row trigger `trg_events_immutable` (migrations 0005/0006, re-applied to the partitioned table by 0029), statement trigger `trg_events_no_truncate` (0011, per-partition by 0027), REVOKE of UPDATE/DELETE/TRUNCATE from `audit_svc`. Table owner bypasses grants; the triggers are the authoritative guard (0006 comments). | Live check required: ⚠ ASSUMPTION — verify triggers exist on every partition in each environment |
| NFR-AUDIT-003 | security | Tamper-evidence via per-tenant SHA-256 chain; re-verification available as library code only. | Unit tests on `domain.ts`; ⚠ ASSUMPTION — verify test names |
| NFR-AUDIT-004 | security | Tenant isolation: `FORCE ROW LEVEL SECURITY` with `tenant_isolation` on `events.events`; GUC set from the verified JWT tenant. | `migrations/0010_rls_tenant_isolation.sql`; `app.ts:42-54` |
| NFR-AUDIT-005 | security | `/metrics` is guarded centrally: when `METRICS_TOKEN` is set the `x-metrics-token` header must match; when unset only internal source IPs (127.0.0.1, ::1, 10/8, 172.16/12, 192.168/16) are served. It is excluded from rate limiting. Exposure in a given deployment depends on `METRICS_TOKEN` and on how `request.ip` is derived behind proxies. | `packages/observability/src/index.ts:67-80,905-925`; `app.ts:42-44`; ⚠ ASSUMPTION — verify per environment |
| NFR-AUDIT-006 | performance | Request limit 300/min per actor; 60/min on count and reveal; 10/min on CSV export; body cap 1 MiB; export window 92 days, 50000 rows. | `app.ts:34-46`; `events/routes.ts:100-101`; `exports/validators.ts` |
| NFR-AUDIT-007 | availability | Future monthly partitions are created daily by the worker and verified three months ahead; a missing partition is logged as an error. | `worker.ts` `ensurePartitions`; `migrations/0038_future_partitions_owner_safe.sql` |
| NFR-AUDIT-008 | audit | Ingestion is at-least-once with dedupe by message id, so a crash does not lose an event. | `events/consumer.ts` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | None found; the service has no segment branching | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-AUDIT-001 | Given a valid `audit.event.record` message, when consumed, then one row exists with `prev_hash` equal to the tenant's previous `event_hash` and `retain_until` about 180 days ahead | FR-AUDIT-001, BRL-AUDIT-004 |
| AC-AUDIT-002 | Given the same `messageId` delivered twice, when consumed, then only one row is stored | FR-AUDIT-001, NFR-AUDIT-008 |
| AC-AUDIT-003 | Given a message with a non-UUID tenant, when consumed, then it is dead-lettered without retry | FR-AUDIT-001, BRL-AUDIT-009 |
| AC-AUDIT-004 | Given two concurrent appends for one tenant, when both commit, then the chain has no fork and `verifyChain` returns `ok` | FR-AUDIT-002, BRL-AUDIT-002 |
| AC-AUDIT-005 | Given a stored row whose payload is altered, when `verifyChain` runs, then its id appears in `hashMismatches` | FR-AUDIT-002 |
| AC-AUDIT-006 | Given any role, when it runs UPDATE, DELETE or TRUNCATE on `events.events` or any partition, then the statement is rejected | BRL-AUDIT-001, NFR-AUDIT-002 |
| AC-AUDIT-007 | Given a `tenant_admin`, when it calls any audit events route, then it receives 403 | Actors table |
| AC-AUDIT-008 | Given an `audit_officer`, when it lists events, then actor and IP are masked | FR-AUDIT-003, BRL-AUDIT-006 |
| AC-AUDIT-009 | Given a cross-tenant `tenantId` and a role in the allow-list, when listing, then rows return and an `audit.cross_tenant_read` event at `critical` is written | FR-AUDIT-003, BRL-AUDIT-005 |
| AC-AUDIT-010 | Given a reveal request with a 5-character reason, when posted, then 400 and no data is returned | FR-AUDIT-004 |
| AC-AUDIT-011 | Given a completed signed export, when the file is changed and `/verify` is called, then `verified` is false | FR-AUDIT-006 |
| AC-AUDIT-012 | Given a used download token, when replayed, then 410 `TOKEN_USED` | FR-AUDIT-006, BRL-AUDIT-008 |
| AC-AUDIT-013 | Given a window matching more than 50000 rows, when exported, then the export fails with `EXPORT_TOO_LARGE` rather than truncating | FR-AUDIT-006 |
| AC-AUDIT-014 | Given `METRICS_TOKEN` is set, when `/metrics` is called without the header, then 403 | NFR-AUDIT-005 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Chain verification is not exposed or scheduled: `verifyTenantChain` has no caller outside its own file | missing | `services/audit-service/src/modules/events/repo.ts:308`; grep of `services/audit-service/src` finds no other use |
| Runbook cites `GET /ops/hash-chain-status`, alert `audit_hash_chain_verification_failure` and an `ingest_lag` metric; none were found in source | missing / runbook ahead of code | `docs/runbooks/audit.md` FM-03, Dependencies; grep over `services packages infra` returned nothing |
| No retention enforcement: `retain_until` is stored and indexed, but no job purges, archives or detaches partitions. Events are therefore retained beyond 180 days by omission, not by policy; no archival to WORM or off-host store | missing | `migrations/0004_cert_in_audit_fields.sql` (index comment); `worker.ts` (jobs: outbox purge, ageing, partitions only) |
| Immutability history: the row trigger was lost when 0014 partitioned the table and was only restored by 0029; the TRUNCATE guard missed partitions until 0027. Rows written in that window were mutable, and the chain is the only evidence of tampering. Whether every environment has applied 0027, 0029 and 0038 is unverified | partial | `migrations/0027_immutability_guard_gaps.sql`; `0029_events_immutability_trigger_missing_on_partitions.sql` |
| Immutability depends on the trigger, not on grants: the table owner and any superuser bypass `REVOKE`; on some environments `audit_svc` is not the owner (0027 notes `civitas_admin` owns the partitions) so REVOKE degrades to a warning. There is no external anchoring of chain heads, so a privileged actor who rewrites a tenant's tail and recomputes hashes is not detectable from inside the table | partial | `migrations/0006_audit_immutability.sql`; `0027_immutability_guard_gaps.sql` |
| Pre-V4-G-05 rows cannot reproduce their hash; a verifier would flag them as mismatches | partial | `events/domain.ts` (`verifyChain` comment) |
| `/metrics` access relies on `METRICS_TOKEN` or an internal-IP test on `request.ip`; if the token is unset and a proxy presents an internal address, scrapes by any internal host succeed. Deployed configuration not checked | partial | `packages/observability/src/index.ts:67-80,905-925` |
| Cross-tenant read has no break-glass gate or real-time alert, only an after-the-fact audit event | partial | `events/routes.ts:20-33` (comment) |
| Producers can fail to deliver: the lost-event replay tool exists because committed events have been found missing from the store | partial | `services/audit-service/src/scripts/replay-lost-audit-events.ts` |
| Export artifacts default to local `/tmp/audit-exports` with 7-day retention and are signed with a shared HMAC (falls back to `JWT_SECRET`), not an asymmetric or KMS key; the runbook describes S3/MinIO and `@civitasone/render` | partial | `exports/consumer.ts` (`EXPORT_DIR`); `exports/signing.ts`; `docs/runbooks/audit.md` FM-05 |
| Web audit screens carry open gap items | open | `docs/gap-ledger/audit.md` (ACTION 64, BACKEND-VERIFY 11, CANNOT-VERIFY 1 in header; ⚠ ASSUMPTION — verify current open count) |
| Runbook says "33 services"; source shows the topic used by many more | doc drift | `docs/runbooks/audit.md` Purpose |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Governing BRD for audit and the exact CERT-In clause behind 180 days and "§4 fields" | Platform/Audit | open |
| 2 | Triggers `trg_events_immutable` and `trg_events_no_truncate` are present on every partition in each environment | DBA | open |
| 3 | `METRICS_TOKEN` is set in each deployed environment and `request.ip` is the true client | DevOps | open |
| 4 | Intended retention policy beyond 180 days (purge, archive, legal hold) | Platform/Audit, Security | open |
| 5 | Who owns scheduled chain verification and alerting | Platform/Audit | open |
| 6 | Test names covering hash chain and retention | QA | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft grounded at origin/main f9c3ed4dc |
