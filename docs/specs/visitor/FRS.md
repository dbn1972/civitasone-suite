---
title: "Visitor Management Functional Requirements Specification"
doc_type: frs
status: draft
owner: Visitor domain
segments: [govt_dept, psu, section8, msme, education]   # ⚠ ASSUMPTION — verify: visitor-service has no segment switch; behaviour is tenant-config driven (visitor_policy / visitor_approval). Presets exist (see FR-VIS-014) but their per-segment mapping was not verified.
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/visitor-service/src/app.ts
  - services/visitor-service/src/worker.ts
  - services/visitor-service/src/topics.ts
  - services/visitor-service/src/shared/pii-crypto.ts
  - services/visitor-service/src/shared/context.ts
  - services/visitor-service/src/modules/visit-request/routes.ts
  - services/visitor-service/src/modules/visit-request/domain.ts
  - services/visitor-service/src/modules/visit-request/schema.ts
  - services/visitor-service/src/modules/visit-request/repo.ts
  - services/visitor-service/src/modules/visit-request/no-show-worker.ts
  - services/visitor-service/src/modules/visit-request/auto-reject-worker.ts
  - services/visitor-service/src/modules/digital-pass/routes.ts
  - services/visitor-service/src/modules/digital-pass/domain.ts
  - services/visitor-service/src/modules/check-in/routes.ts
  - services/visitor-service/src/modules/check-in/preflight.ts
  - services/visitor-service/src/modules/check-in/overstay-worker.ts
  - services/visitor-service/src/modules/identity/routes.ts
  - services/visitor-service/src/modules/identity/consumer.ts
  - services/visitor-service/src/modules/identity/digilocker-adapter.ts
  - services/visitor-service/src/modules/identity/aadhaar-face-adapter.ts
  - services/visitor-service/src/modules/blacklist/routes.ts
  - services/visitor-service/src/modules/blacklist/consumer.ts
  - services/visitor-service/src/modules/group-visit/routes.ts
  - services/visitor-service/src/modules/group-visit/domain.ts
  - services/visitor-service/src/modules/recurring-pass/routes.ts
  - services/visitor-service/src/modules/material-pass/routes.ts
  - services/visitor-service/src/modules/vehicle-pass/routes.ts
  - services/visitor-service/src/modules/evacuation/routes.ts
  - services/visitor-service/src/modules/evacuation/roster.ts
  - services/visitor-service/src/modules/vip/domain.ts
  - services/visitor-service/src/modules/badge-print/routes.ts
  - services/visitor-service/src/modules/document-scan/schema.ts
  - services/visitor-service/src/modules/document-scan/image-cleanup.ts
  - services/visitor-service/src/modules/turnstile-control/routes.ts
  - services/visitor-service/src/modules/device-registry/routes.ts
  - services/visitor-service/src/modules/config-registry/policy.ts
  - services/visitor-service/src/modules/config-registry/routes.ts
  - services/visitor-service/src/modules/dpdp/routes.ts
  - services/visitor-service/src/modules/dpdp/consumer.ts
  - services/visitor-service/src/modules/dpdp/consent.ts
  - services/visitor-service/src/modules/dpdp/purge-worker.ts
  - services/visitor-service/src/modules/analytics/routes.ts
  - services/visitor-service/migrations/0002_visit_requests_digital_passes.sql
  - services/visitor-service/migrations/0003_check_ins_blacklist_watchlist.sql
  - services/visitor-service/migrations/0006_incidents_dpdp_analytics.sql
  - services/visitor-service/migrations/0007_erasure_requested_at.sql
  - services/visitor-service/migrations/0008_devices_print_jobs.sql
  - apps/web/src/app/(app)/visitor/segment-gates.test.tsx
  - docs/runbooks/visitor.md
  - docs/gap-ledger/visitor.md
---

# Visitor Management Functional Requirements Specification

## Purpose

This document specifies what the Visitor Management module does today, as built in `services/visitor-service`. It is written for product owners, security and front-desk leads, the data protection officer (DPO), QA and engineers who need one place that lists the visitor flows, roles, rules, data and known gaps. Behaviour claims cite code; where the code could not confirm a claim it is marked "⚠ ASSUMPTION — verify".

## Scope

In scope: visit pre-registration and approval, digital pass, gate verify / check-in / check-out, identity verification, blacklist and watchlist, group / recurring / material / vehicle passes, VIP handling, evacuation, badge printing, document scan, turnstile and device registry, tenant policy config, DPDP consent / erasure / retention, and analytics, all served by `services/visitor-service` and its web console under `apps/web/src/app/(app)/visitor`.

Out of scope: the mobile apps (`apps/mobile/lib/features/visitor*`), the CDP anonymous-visitor stitching in `services/cdp-service/src/modules/identity/visitor-routes.ts` (a marketing-identity feature, a different domain), and the notification-service delivery internals. No BRD for this module was found under `docs/specs/` or `docs/standards`; requirement numbers cited in code comments (for example "Requirement 18.4", "Property 9") refer to a design spec that was not located in the repository. ⚠ ASSUMPTION — verify where that source design document lives.

## Module overview

Visitor Management is a standalone service (Fastify API plus a queue worker) owning schema `visitor` in database `civitas_visitor` (`docs/runbooks/visitor.md`, `services/visitor-service/migrations/0002_visit_requests_digital_passes.sql`). API routes live under `/v1/visitor/*` and are registered in `services/visitor-service/src/app.ts`. State-changing calls follow route, validate, publish command, return 202; a consumer in `services/visitor-service/src/worker.ts` performs the transactional write via an outbox. Pass verification (`POST /v1/visitor/passes/verify`) is the one synchronous read path.

Neighbours: notification-service (SMS / push, via `NOTIFICATION_SEND` in `services/visitor-service/src/modules/dpdp/consumer.ts`), audit-service (`audit.event.record`), workflow-service (consumed `workflow.task.completed` / `workflow.instance.rejected`, `services/visitor-service/src/topics.ts`), hrms-service (duty roster for VIP escort, per `services/visitor-service/src/modules/vip/domain.ts`; ⚠ ASSUMPTION — verify the integration is wired, see Gaps), external DigiLocker and Aadhaar face-match APIs (env-gated adapters).

## Actors & permissions

Roles are matched by string in each module's `routes.ts` via `requireRole` (`services/visitor-service/src/shared/context.ts:24`). `super_admin` and `tenant_admin` appear in every set and are omitted from the table for brevity.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `employee` (host) | Create / list / read visit requests (list scoped to own hosted requests); approve, reject, cancel only own hosted request; request vehicle pass; read active occupancy and material passes | Create a `vip` request; approve another host's request; gate verify / check-in / check-out; read blacklist | `services/visitor-service/src/modules/visit-request/routes.ts:44-79`, `.../vehicle-pass/routes.ts:17`, `.../check-in/routes.ts:55` |
| `protocol_officer` | Elevated approve / reject / cancel on any request; grant `vip`; read blacklist and watchlist; read analytics; read VIP log | Write blacklist | `.../visit-request/routes.ts:61,79`, `.../blacklist/routes.ts:12-13`, `.../vip/routes.ts` |
| `security_admin` | Elevated approvals; gate verify, check-in, check-out; blacklist / watchlist write and approve; evacuation declare; badge, device, turnstile, scan admin; config read | Config write (tenant_admin / super_admin only) | `.../check-in/routes.ts:49-55`, `.../blacklist/routes.ts:13`, `.../evacuation/routes.ts:27`, `.../config-registry/routes.ts:20-22` |
| `gate_terminal` | Verify pass, record check-in / check-out, gate-sync, read evacuation roster | Anything not in gate and evacuation-read sets | `.../check-in/routes.ts:49-50`, `.../evacuation/routes.ts:32` |
| `security_guard` | Trigger identity verification; material pass create / read | Check-in routes (not in its role set) | `.../identity/routes.ts:31`, `.../material-pass/routes.ts:20-21` |
| `front_desk` | Read / revoke / replace passes; create material and vehicle passes | Gate actions | `.../digital-pass/routes.ts:24-25`, `.../material-pass/routes.ts:21` |
| `receptionist` | Create group visits and recurring passes | Other write paths | `.../group-visit/routes.ts:16`, `.../recurring-pass/routes.ts:17` |
| `fire_warden` | Declare evacuation, mark safe, read roster | Other write paths | `.../evacuation/routes.ts:27,32` |
| `facility_admin` | Manage devices, badge templates and print jobs, document scans, turnstile controls | Blacklist, config | `.../device-registry/routes.ts:54`, `.../badge-print/routes.ts:57`, `.../turnstile-control/routes.ts:44` |
| `dpo` | Submit DPDP erasure requests | Everything else | `.../dpdp/routes.ts:31` |
| `visitor` | Trigger identity verification for own visit request only | Verify another visitor's request | `.../identity/routes.ts:21,31` |
| Device (turnstile, printer, scanner) | Heartbeat, poll commands / jobs, upload scans, confirm passage via `deviceAuth` bearer token | Any user route | `.../device-registry/routes.ts:183`, `.../turnstile-control/routes.ts:61-216`, `.../badge-print/routes.ts:215-254` |

The web console is role-gated in `apps/web/src/app/(app)/visitor/admin` and `.../guard` layouts (`apps/web/src/app/(app)/visitor/segment-gates.test.tsx`) as defence in depth over the service checks.

## Functional behaviours

### FR-VIS-001: Visit pre-registration

- **Trigger / precondition:** An authenticated `employee`, `protocol_officer`, `security_admin` or admin submits `POST /v1/visitor/visit-requests`.
- **Main flow:**
  1. Reject `visitorCategory: "vip"` unless the caller holds a VIP-grant role (403).
  2. Validate `scheduledAt` against the tenant lead-time window (default 1 hour to 30 days; 422 `INVALID_SCHEDULED_DATE`).
  3. Exact blacklist screen on the identity-document blind-index hash; a match returns 403 `VISITOR_BLACKLISTED` with no reason disclosed.
  4. Non-blocking fuzzy name screen against blacklist / watchlist; a near match sets `screeningReview` and a note for the guard.
  5. Record a consent log row, then publish `visitor.visit_request.create` and return 202 with the review flag.
- **Alternate / error flows:** Missing required fields (name, phone, purpose, host, date, identity document) are listed in the validation error. Omitting the identity document skips exact screening (documented in the route comment).
- **Postcondition:** Visit request exists in `pending_approval`, `pre_approved` (source `host_preregister`) or `approved` (auto-approve categories, default `vip`).
- **Source (path):** `services/visitor-service/src/modules/visit-request/routes.ts:98-195`, `.../visit-request/domain.ts`

### FR-VIS-002: Host approval, rejection, cancellation

- **Trigger / precondition:** Request in `pending_approval` or `pre_approved`.
- **Main flow:** Host or elevated role calls `POST .../:id/approve` or `POST .../:id/reject` (reason required) or `DELETE .../:id` (soft cancel). The route returns 404 if missing, then enforces own-host ownership for non-elevated roles, then publishes the command.
- **Alternate / error flows:** Transitions follow `ALLOWED_TRANSITIONS`: pending or pre-approved to approved / rejected / auto_rejected / cancelled; approved to cancelled / no_show. A non-host `employee` gets 403. Pending requests are reminded after 4 hours and auto-rejected after 24 hours by default (tenant-configurable).
- **Postcondition:** Status updated; approval triggers pass generation (FR-VIS-003).
- **Source (path):** `services/visitor-service/src/modules/visit-request/routes.ts:229-270`, `.../visit-request/domain.ts`, `.../visit-request/auto-reject-worker.ts`, `.../config-registry/policy.ts`

### FR-VIS-003: Digital pass issue, revoke, replace

- **Trigger / precondition:** Approved visit request.
- **Main flow:** A pass is generated with a 10-character human-readable pass number and an RS256-signed QR token; validity is capped by pass type (multi-day default 7 days, recurring / event default 90 days). `POST /v1/visitor/passes/:id/revoke` revokes; `.../replace` reissues. Revocation is held in a revocation set used by gate verification.
- **Alternate / error flows:** Revoked passes fail check-in and badge printing.
- **Postcondition:** Pass status `active`, `revoked` or replaced; event `visitor.pass.generated` / `revoked` / `replaced`.
- **Source (path):** `services/visitor-service/src/modules/digital-pass/domain.ts`, `.../digital-pass/routes.ts:28-63`, `.../digital-pass/revocation-store.ts`

### FR-VIS-004: Gate pass verification

- **Trigger / precondition:** Gate terminal or security staff scans the QR.
- **Main flow:** `POST /v1/visitor/passes/verify` resolves the gate, loads the location RSA public key (500 `LOCATION_KEY_MISSING` if absent), verifies the QR signature, checks the revocation set, screens the identity hash against blacklist and watchlist, then checks gate / area scope. Response is `valid: true` with pass details and `watchlistFlagged`, or `valid: false` with a code.
- **Alternate / error flows:** Unknown gate returns 404 `GATE_NOT_FOUND`. A blacklisted hash blocks; a watchlist hit flags but does not block.
- **Postcondition:** Read only; nothing is published.
- **Source (path):** `services/visitor-service/src/modules/check-in/routes.ts:65-170`

### FR-VIS-005: Check-in and check-out

- **Trigger / precondition:** `POST /v1/visitor/check-ins` or `/check-outs` by a gate role.
- **Main flow:** Gate must exist (422 otherwise); a pre-flight validates the pass (revoked, validity window with optional grace, offline-record age cap 12 hours by default) and returns the effective timestamp; a command is published and 202 returned. The consumer writes an append-only `check_ins` row, enforces the capacity threshold, updates the evacuation roster, and by default enqueues a badge print (`check_in.auto_print_badge`).
- **Alternate / error flows:** Unknown gate 422; invalid pass rejected in pre-flight; capacity breach rolls the consumer back and emits `visitor.capacity.threshold_reached`.
- **Postcondition:** Pass status `checked_in` or `checked_out`; events `visitor.checked_in` / `visitor.checked_out`; overstay worker alerts visitors past validity (escalation default 2 hours).
- **Source (path):** `services/visitor-service/src/modules/check-in/routes.ts:193-247`, `.../check-in/preflight.ts`, `.../check-in/consumer.ts`, `.../check-in/overstay-worker.ts`

### FR-VIS-006: Live occupancy and offline gate sync

- **Trigger / precondition:** Guard console or gate terminal.
- **Main flow:** `GET /v1/visitor/check-ins/active` lists visitors currently inside with name, check-in time, host, location and overstay flag, and no phone, email or identity document. `GET /v1/visitor/gate-sync/:gateId` returns revoked pass ids, blacklist hashes and watchlist hashes for offline terminals (5-minute poll per route comment).
- **Postcondition:** Read only.
- **Source (path):** `services/visitor-service/src/modules/check-in/routes.ts:172-260`

### FR-VIS-007: Identity verification

- **Trigger / precondition:** `POST /v1/visitor/visit-requests/:id/verify-identity` by the visitor (own request only), guard or admin.
- **Main flow:** Body is a union of `digilocker` (URI) or `aadhaar_face` (Aadhaar reference plus live photo). Both adapters fail closed unless `DIGILOCKER_ENABLED` / `AADHAAR_FACE_MATCH_ENABLED` is `"true"`, use a circuit breaker (5 failures, 30 seconds open) and persist only result metadata. The confidence threshold (default 95) is server-side only.
- **Alternate / error flows:** Failed face match records `identityMethod: aadhaar_face` with `identityVerified: false`; check-in's identity gate relies on that state.
- **Postcondition:** Events `visitor.identity.verified` / `failed`.
- **Source (path):** `services/visitor-service/src/modules/identity/routes.ts`, `.../identity/consumer.ts`, `.../identity/digilocker-adapter.ts`, `.../identity/aadhaar-face-adapter.ts`

### FR-VIS-008: Blacklist and watchlist

- **Trigger / precondition:** `security_admin` or admin adds an entry (`POST /v1/visitor/blacklist`, `/watchlist`).
- **Main flow:** Entry is created `pending`; a different actor approves it (maker-checker, `assertDistinctMakerChecker`); approval adds the identity-document hash to the Redis screening set. `POST .../:id/deactivate` archives an active entry (also maker-checker per the route comment) and emits `visitor.blacklist.deactivated`.
- **Alternate / error flows:** Same actor approving gets a domain rejection. Entry status is `pending`, `active`, `expired` or `archived`.
- **Postcondition:** Screening applies to pre-registration, verify and check-in.
- **Source (path):** `services/visitor-service/src/modules/blacklist/routes.ts`, `.../blacklist/consumer.ts:131,196`, `services/visitor-service/migrations/0003_check_ins_blacklist_watchlist.sql`

### FR-VIS-009: Group visit

- **Trigger / precondition:** `POST /v1/visitor/group-visits` by receptionist or security.
- **Main flow:** Group size must be 2 to 200; each member's identity hash is screened and a blocked member does not block the rest; `POST .../:id/bulk-checkin` reconciles headcount on group-lead scan.
- **Source (path):** `services/visitor-service/src/modules/group-visit/domain.ts:28-50`, `.../group-visit/routes.ts`

### FR-VIS-010: Recurring pass (contractors, regular visitors)

- **Trigger / precondition:** `POST /v1/visitor/recurring-passes`.
- **Main flow:** Create, suspend, revoke; an expiry worker moves passes to `expired`. Status set is `active`, `suspended`, `revoked`, `expired`.
- **Source (path):** `services/visitor-service/src/modules/recurring-pass/routes.ts`, `.../recurring-pass/expiry-worker.ts`, `services/visitor-service/migrations/0005_group_recurring.sql:96`

### FR-VIS-011: Material pass and vehicle pass

- **Trigger / precondition:** Security or front desk creates a material pass (`POST /v1/visitor/material-passes`) or vehicle pass (`POST /v1/visitor/vehicle-passes`).
- **Main flow:** Material pass is reconciled at exit (`.../:passId/reconcile`); a discrepancy or undeclared item publishes a security incident. Vehicle passes carry a type (two_wheeler, car, suv, bus, truck), parking-slot allocation, and a unique-active-plate constraint (migration 0015). Parking is released on check-out and no-show.
- **Source (path):** `services/visitor-service/src/modules/material-pass/domain.ts`, `.../vehicle-pass/routes.ts`, `services/visitor-service/migrations/0004_material_vehicle_passes.sql`, `.../0015_vehicle_passes_unique_active_plate.sql`

### FR-VIS-012: VIP handling

- **Trigger / precondition:** Visit request with `visitorCategory: "vip"`.
- **Main flow:** VIP bypasses the approval queue (auto-approve set, default `vip`), receives dedicated parking, escort assignment from a duty roster and fast track. Only `protocol_officer`, `security_admin` and admins may set `vip`. `GET /v1/visitor/vip/log` is restricted to `protocol_officer` / `security_admin`.
- **Source (path):** `services/visitor-service/src/modules/vip/domain.ts`, `.../vip/routes.ts`, `.../visit-request/routes.ts:61`

### FR-VIS-013: Evacuation

- **Trigger / precondition:** `security_admin`, `fire_warden` or admin declares via `POST /v1/visitor/evacuation/declare`.
- **Main flow:** Declaration publishes an event that triggers emergency unlock of turnstiles and bulk SMS. `GET .../roster` and `.../count` return the live Redis roster; both require a valid JWT with an emergency role and a client IP on `EVACUATION_ALLOWED_IPS` (fail closed when unset). `POST .../mark-safe` marks a visitor safe.
- **Alternate / error flows:** 403 `IP_NOT_ALLOWED` for off-list origin or unset allowlist.
- **Source (path):** `services/visitor-service/src/modules/evacuation/routes.ts`, `.../evacuation/roster.ts`, `.../evacuation/consumer.ts`

### FR-VIS-014: Tenant policy configuration

- **Trigger / precondition:** `tenant_admin` / `super_admin` writes `POST /v1/visitor/config` or applies `POST /v1/visitor/config/presets/:preset`.
- **Main flow:** Namespaced key/value config with versioning overrides the defaults for retention, auto-reject, no-show, lead time, overstay, pass-validity caps, turnstile tolerances, anti-passback, badge auto-print and the auto-approve category set. Config changes emit an audit event with a reason.
- **Source (path):** `services/visitor-service/src/modules/config-registry/policy.ts`, `.../config-registry/routes.ts`, `.../config-registry/consumer.ts`

### FR-VIS-015: Badge printing, document scan, turnstile and device registry

- **Trigger / precondition:** Check-in auto-print or admin action; device-authenticated polling.
- **Main flow:** Badge templates (create, patch, archive, rollback) and print jobs (poll, acknowledge, fail, requeue, priority); document scan upload runs OCR and a blacklist match, with the image deleted after 1 hour by a cleanup worker; turnstile passage, tailgating, anti-passback violation, emergency unlock / restore and anti-passback reset; device register / activate / suspend / deregister / rotate-credential / config / firmware / heartbeat.
- **Source (path):** `services/visitor-service/src/modules/badge-print/routes.ts`, `.../document-scan/routes.ts`, `.../document-scan/image-cleanup.ts`, `.../turnstile-control/routes.ts`, `.../device-registry/routes.ts`

### FR-VIS-016: Analytics

- **Trigger / precondition:** `security_admin`, `protocol_officer` or admin.
- **Main flow:** Daily metrics, trends and CSV export (`/v1/visitor/analytics/daily|trends|export`), computed by a nightly aggregation worker; the route notes aggregates carry no PII.
- **Source (path):** `services/visitor-service/src/modules/analytics/routes.ts`, `.../analytics/nightly-aggregation-worker.ts`

### FR-VIS-017: DPDP consent, access log, erasure and retention

- **Trigger / precondition:** Any visit-request PII write (consent); any PII read (access log); `dpo` erasure request; daily purge worker.
- **Main flow:**
  1. Consent row written before the visit-request PII write (purpose `visit_management,security,emergency_contact`, default `retention_days` 365).
  2. Every PII read logs to `visitor.pii_access_log` and emits `pii.access.logged` to audit.
  3. `POST /v1/visitor/dpdp/erasure-requests` (by `visitorRef` or `visitorPhone`) returns 202 and the consumer stamps `erasure_requested_at` and SMS-confirms.
  4. The purge worker overwrites PII on visit requests with the sentinel `[PURGED]` after the retention window (default 365 days from last check-out or creation) or the erasure SLA (default 72 hours), and cascades to group members, vehicle driver name, print job payload, OCR results (matched by identity hash), revokes the pass, and deletes the photo blob. Retention and SLA are per-tenant via `retention.pii_days` and `retention.erasure_sla_hours`.
- **Alternate / error flows:** See Gaps for erasure-by-phone matching and unimplemented biometric deletion.
- **Source (path):** `services/visitor-service/src/modules/dpdp/consent.ts`, `.../dpdp/routes.ts`, `.../dpdp/consumer.ts`, `.../dpdp/purge-worker.ts`, `.../visit-request/routes.ts:166-176`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-VIS-001 | Visit date must be 1 hour to 30 days ahead by default; tenant keys `visit_request.min_lead_hours` / `max_lead_days` override. | `services/visitor-service/src/modules/visit-request/domain.ts`, `.../config-registry/policy.ts` |
| BRL-VIS-002 | Only `protocol_officer`, `security_admin`, `tenant_admin`, `super_admin` may create a `vip` request (closes a self-declared-VIP escalation). | `services/visitor-service/src/modules/visit-request/routes.ts:61` |
| BRL-VIS-003 | A non-elevated `employee` may approve, reject or cancel only requests it hosts, and sees only own hosted requests in list, without raw phone or email. | `services/visitor-service/src/modules/visit-request/routes.ts:79-96,199-218` |
| BRL-VIS-004 | An exact blacklist hash match blocks a request with no reason disclosed; a fuzzy name match only flags for guard review. | `services/visitor-service/src/modules/visit-request/routes.ts:128-160` |
| BRL-VIS-005 | Blacklist and watchlist entries need a different approver from the creator (maker-checker). | `services/visitor-service/src/modules/blacklist/consumer.ts:131,196` |
| BRL-VIS-006 | Pending requests are reminded after 4 hours and auto-rejected after 24 hours; approved requests with no check-in warn at 30 minutes and become `no_show` after 2 hours (all tenant-configurable). | `services/visitor-service/src/modules/config-registry/policy.ts`, `.../visit-request/no-show-worker.ts` |
| BRL-VIS-007 | Group size is 2 to 200. | `services/visitor-service/src/modules/group-visit/domain.ts:28-31` |
| BRL-VIS-008 | Check-in and check-out rows are append-only; passes are revoked by status, not edited; evacuation records are never deleted. | `docs/runbooks/visitor.md`, `services/visitor-service/migrations/0003_check_ins_blacklist_watchlist.sql` |
| BRL-VIS-009 | Visitor PII columns (name, phone, email, identity-document reference, OCR fields) are stored as AES-256-GCM envelopes (`enc:v2:`); the service refuses to boot without `VISITOR_PII_KEY`. | `services/visitor-service/src/shared/pii-crypto.ts`, `services/visitor-service/src/app.ts` |
| BRL-VIS-010 | Identity-document screening uses a keyed HMAC blind index, never the cleartext number. | `services/visitor-service/src/shared/pii-crypto.ts:178`, `services/visitor-service/migrations/0003_check_ins_blacklist_watchlist.sql:62` |
| BRL-VIS-011 | Identity adapters retain only result metadata (document type, verified time, match flag, confidence); the document or live photo is not persisted by the adapter. | `services/visitor-service/src/modules/identity/digilocker-adapter.ts`, `.../identity/aadhaar-face-adapter.ts` |
| BRL-VIS-012 | Default PII retention is 365 days after last activity and erasure SLA is 72 hours; both per-tenant configurable. | `services/visitor-service/src/modules/dpdp/purge-worker.ts:142-173` |
| BRL-VIS-013 | The evacuation roster endpoints need a role plus an allow-listed IP and deny all when no allowlist is configured. | `services/visitor-service/src/modules/evacuation/routes.ts:27-96` |
| BRL-VIS-014 | The guard "active visitors" read exposes no phone, email or identity document. | `services/visitor-service/src/modules/check-in/routes.ts:172-190` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `visitor.visit_requests` | tenant, location, host_employee_id, status, pass_type, visitor_category, source, tracking_ref, `visitor_name`, `visitor_phone`, `visitor_email`, `identity_doc_type`, `identity_doc_ref`, `photo_ref`, `erasure_requested_at`, `screening_review` | Names, phone, email, doc ref encrypted; `photo_ref` is an object-store key; RLS by `app.tenant_id` | `services/visitor-service/migrations/0002_visit_requests_digital_passes.sql`, `.../visit-request/schema.ts` |
| `visitor.digital_passes` | pass number, pass type, status, validity, permitted areas | RS256 QR; unique pass number per tenant | `services/visitor-service/migrations/0002_visit_requests_digital_passes.sql:67` |
| `visitor.check_ins` | direction `in` / `out`, gate, pass, timestamp | Append-only | `services/visitor-service/migrations/0003_check_ins_blacklist_watchlist.sql:18` |
| `visitor.blacklist_entries`, `watchlist_entries` | `person_name` (encrypted), `identity_doc_hash` (HMAC), status, risk_level (watchlist) | Hash is plain hex and indexed | `services/visitor-service/migrations/0003_check_ins_blacklist_watchlist.sql:56,93` |
| Other tables | material passes, vehicle passes, group visits / members, recurring passes, locations / areas / gates / parking, devices, print jobs, scan sessions, OCR results, security incidents, daily metrics, config entries, outbox / inbox | See migrations 0001 to 0019 | `services/visitor-service/migrations/` |
| `visitor.consent_log` | visitor_ref, purpose, data_collected, retention_days, withdrawn_at | Append-only; see Gaps for `visitor_ref` content | `services/visitor-service/migrations/0006_incidents_dpdp_analytics.sql:58` |
| `visitor.pii_access_log` | accessor, resource type / id, purpose, accessed_at | One row per PII read, mirrored to audit | `services/visitor-service/src/modules/dpdp/consent.ts:56-92` |
| Visit-request events | `visitor.visit_request.created / approved / rejected / cancelled / auto_rejected / blocked` | Topic names in one file | `services/visitor-service/src/topics.ts` |
| Pass / presence events | `visitor.pass.generated / revoked / replaced / expired`, `visitor.checked_in`, `visitor.checked_out`, `visitor.overstay.alerted`, `visitor.no_show.detected` | Consumed by notification and analytics per runbook | `services/visitor-service/src/topics.ts`, `docs/runbooks/visitor.md` |
| Security events | `visitor.blacklist.matched`, `watchlist.matched`, `security_incident.created`, `tailgating.detected`, `anti_passback.violation`, `emergency.unlock.triggered`, `evacuation.declared / completed`, `capacity.threshold_reached` | | `services/visitor-service/src/topics.ts` |
| Consumed | `workflow.task.completed`, `workflow.instance.rejected`, `visitor.evacuation.declared` | Evacuation declaration triggers emergency unlock | `services/visitor-service/src/topics.ts` |

Visit-request state machine: `pending_approval` / `pre_approved` to `approved` / `rejected` / `auto_rejected` / `cancelled`; `approved` to `cancelled` / `no_show` (`services/visitor-service/src/modules/visit-request/domain.ts`).

### Visitor PII handling (as built)

| Aspect | Current state | Source (path) |
|---|---|---|
| At rest | AES-256-GCM app-layer envelope for visit-request name, phone, email, identity doc reference; blacklist / watchlist person name; OCR name, DOB, document number, address | `services/visitor-service/src/shared/pii-crypto.ts`, `.../document-scan/schema.ts` |
| Lookup | HMAC blind index for identity documents only; no blind index for phone or name | `services/visitor-service/src/shared/pii-crypto.ts:178` |
| Masking | `maskPhone` (last 4 digits) used on the host-queue / guard list projection; `maskEmail` helper exists but no caller was found | `services/visitor-service/src/modules/visit-request/repo.ts:48-88` |
| Access logging | `pii_access_log` plus audit event on visit-request, blacklist and scan reads | `services/visitor-service/src/modules/dpdp/consent.ts` |
| Retention | Purge worker, default 365 days, per-tenant override; erasure SLA 72 hours; anonymised row kept for statistics | `services/visitor-service/src/modules/dpdp/purge-worker.ts` |
| Scan images | Deleted 1 hour after upload by a 60-second cleanup worker | `services/visitor-service/src/modules/document-scan/image-cleanup.ts:5` |
| Transient copies | Evacuation roster in Redis holds decrypted name and contact number; badge `rendered_payload` is plaintext (purged by the cascade) | `services/visitor-service/src/modules/evacuation/roster.ts`, `.../dpdp/purge-worker.ts` |

## API surface

All routes are under `/v1/visitor`. Auth is the platform JWT (`authPlugin`) plus the role sets above; routes marked "device" use `deviceAuth` bearer tokens with a per-IP rate limit; user routes are limited to 300 requests per minute per actor (`services/visitor-service/src/app.ts`).

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST / GET | `/visit-requests`, GET `/visit-requests/:id` | Create, list, read | employee and above | `services/visitor-service/src/modules/visit-request/routes.ts:98-227` |
| POST | `/visit-requests/:id/approve`, `/reject` | Host approval | host or elevated | `.../visit-request/routes.ts:229-252` |
| DELETE | `/visit-requests/:id` | Cancel | host or elevated | `.../visit-request/routes.ts:254` |
| GET | `/hosts` | Host autocomplete (opaque ids) | employee and above | `.../visit-request/routes.ts:270` |
| POST | `/visit-requests/:id/verify-identity` | DigiLocker / Aadhaar face | visitor (own), guard, admin | `.../identity/routes.ts:66` |
| GET / POST | `/passes/:id`, `/passes/:id/revoke`, `/passes/:id/replace` | Pass lifecycle | front_desk, security_admin | `.../digital-pass/routes.ts` |
| POST | `/passes/verify` | Gate verification | gate roles | `.../check-in/routes.ts:65` |
| POST / GET | `/check-ins`, `/check-outs`, `/check-ins/active`, `/gate-sync/:gateId` | Presence | gate roles | `.../check-in/routes.ts:172-249` |
| GET / POST | `/blacklist`, `/blacklist/:id/approve`, `/blacklist/:id/deactivate`, `/watchlist` | Screening lists | security_admin | `.../blacklist/routes.ts` |
| POST | `/group-visits`, `/group-visits/:id/bulk-checkin` | Groups | receptionist, security | `.../group-visit/routes.ts` |
| POST | `/recurring-passes`, `.../:id/suspend`, `.../:id/revoke` | Recurring | receptionist, security | `.../recurring-pass/routes.ts` |
| POST / GET | `/material-passes`, `/material-passes/:passId`, `.../reconcile`; POST `/vehicle-passes` | Material and vehicle | security, front_desk | `.../material-pass/routes.ts`, `.../vehicle-pass/routes.ts` |
| GET / POST | `/evacuation/roster`, `/count`, `/declare`, `/mark-safe` | Evacuation | emergency roles plus IP allowlist (reads) | `.../evacuation/routes.ts` |
| GET | `/vip/log` | VIP log | protocol_officer, security_admin | `.../vip/routes.ts:142` |
| GET / POST | `/locations`, `/locations/:id/areas|gates|parking` | Premises reference data | read: employee; write: security_admin | `.../location/routes.ts` |
| GET | `/analytics/daily|trends|export` | Metrics | security_admin, protocol_officer | `.../analytics/routes.ts` |
| POST | `/dpdp/erasure-requests` | Erasure | dpo, admin | `.../dpdp/routes.ts:46` |
| POST / GET / PATCH | `/config`, `/config/:namespace`, `/config-entry`, `/config/presets/:preset`, `/config/:id/deactivate` | Tenant policy | tenant_admin write; security_admin read | `.../config-registry/routes.ts` |
| Various | `/devices/*`, `/badges/*`, `/scans/*`, `/turnstiles/*`, `/devices/sync` | Hardware and badges | facility_admin / security_admin; device routes via deviceAuth | `.../device-registry/routes.ts`, `.../badge-print/routes.ts`, `.../document-scan/routes.ts`, `.../turnstile-control/routes.ts` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-VIS-001 | performance | Check-in p95 under 2 seconds; blacklist lookup under 50 ms; badge generation under 3 seconds; evacuation response under 1 second; availability 99.9% (runbook SLO). Not independently measured here. | `docs/runbooks/visitor.md`; ⚠ ASSUMPTION — verify against SLO dashboards |
| NFR-VIS-002 | security | Tenant isolation via forced RLS on `app.tenant_id`, sourced from the verified token, not the client header. | `services/visitor-service/src/app.ts`, `services/visitor-service/migrations/0002_visit_requests_digital_passes.sql:58` |
| NFR-VIS-003 | security | PII key is mandatory at boot; ciphertext decrypt failure is a typed non-500 error. | `services/visitor-service/src/shared/pii-crypto.ts` |
| NFR-VIS-004 | security | Rate limit 300 requests per minute per actor; device routes have their own per-IP bucket; request body cap 1 MiB. | `services/visitor-service/src/app.ts` |
| NFR-VIS-005 | audit | Every visit-request, blacklist and scan PII read is logged; config changes carry an audit event with reason. | `services/visitor-service/src/modules/dpdp/consent.ts`, `.../config-registry/consumer.ts` |
| NFR-VIS-006 | availability | State changes go through a transactional outbox with idempotent consumers; DB lookup fallback if Redis is down. | `services/visitor-service/src/shared/outbox.ts`, `docs/runbooks/visitor.md` |
| NFR-VIS-007 | i18n / accessibility | Visitor console copy is hard-coded English; no `next-intl` namespace (gap ledger GAP-VISITOR-HOME-05, marked closed with caveat). Accessibility not verified for this module. | `docs/gap-ledger/visitor.md` |
| NFR-VIS-008 | data protection | Retention and erasure windows as in BRL-VIS-012. | `services/visitor-service/src/modules/dpdp/purge-worker.ts` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline target; Aadhaar and DigiLocker adapters are India-government specific and env-gated | no |
| psu, section8, msme, education | No code path varies by segment; differences are only via tenant `visitor_policy` / `visitor_approval` config and presets | no — ⚠ ASSUMPTION — verify |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-VIS-001 | Given an `employee`, when they submit a request with `visitorCategory: "vip"`, then the API returns 403. | FR-VIS-001, BRL-VIS-002 |
| AC-VIS-002 | Given scheduledAt 30 minutes ahead with default policy, when submitting, then 422 `INVALID_SCHEDULED_DATE`. | FR-VIS-001 |
| AC-VIS-003 | Given an active blacklist hash, when a request carries that identity document, then 403 `VISITOR_BLACKLISTED` and nothing is published. | FR-VIS-001, BRL-VIS-004 |
| AC-VIS-004 | Given employee B and a request hosted by employee A, when B approves it, then 403. | FR-VIS-002, BRL-VIS-003 |
| AC-VIS-005 | Given a request pending for over 24 hours, when the auto-reject worker runs, then status is `auto_rejected`. | FR-VIS-002 |
| AC-VIS-006 | Given a revoked pass, when a gate verifies or checks it in, then it is refused. | FR-VIS-003, FR-VIS-005 |
| AC-VIS-007 | Given a valid QR for another location's gate, when verified, then `valid: false`. | FR-VIS-004 |
| AC-VIS-008 | Given a blacklist entry created by user X, when X approves it, then it is rejected; when user Y approves, it becomes active. | FR-VIS-008, BRL-VIS-005 |
| AC-VIS-009 | Given `EVACUATION_ALLOWED_IPS` unset, when the roster is requested, then 403 `IP_NOT_ALLOWED`. | FR-VIS-013, BRL-VIS-013 |
| AC-VIS-010 | Given an erasure-requested row older than 72 hours, when the purge worker runs, then PII columns equal `[PURGED]`, the pass is revoked and the photo blob is deleted. | FR-VIS-017 |
| AC-VIS-011 | Given the active-visitors read, when called by a guard, then no phone, email or identity document is returned. | FR-VIS-006, BRL-VIS-014 |
| AC-VIS-012 | Given `VISITOR_PII_KEY` unset, when the service boots, then it fails to start. | BRL-VIS-009 |

Existing tests that exercise these areas include `services/visitor-service/tests/dpdp-purge.integration.test.ts`, `dpdp-erasure-cascade.integration.test.ts`, `check-in-window.test.ts`, `blacklist-consumer.test.ts` and `evacuation-roster.test.ts`; mapping each AC to a test was not completed. ⚠ ASSUMPTION — verify.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Erasure by `visitorPhone` likely never matches: the lookup compares the encrypted phone column to a value that is re-encrypted with a random IV on every write, and no phone blind index exists. Erasure by `visitorRef` (tracking ref) is unaffected. | partial — ⚠ ASSUMPTION — verify by test | `services/visitor-service/src/modules/dpdp/consumer.ts` (eq on `visitorPhone`), `.../dpdp/routes.ts`, `.../shared/pii-crypto.ts` (random IV, `toDriver`) |
| `consent_log.visitor_ref` is documented as non-PII but the pre-registration route passes the raw visitor phone number as the reference, so cleartext phone is stored in an append-only table that the purge worker does not appear to cover. | partial | `services/visitor-service/src/modules/visit-request/routes.ts:166-176`, `services/visitor-service/migrations/0006_incidents_dpdp_analytics.sql:58-64` |
| Biometric photo deletion 24 hours after check-out: comments reference a `biometricPurgeAfterCheckout` flag but no column or worker implementing it was found; photo is only deleted by the general purge or erasure cascade. | missing | `services/visitor-service/src/modules/identity/consumer.ts:17,263-270` |
| `maskEmail` has no caller found; masking is applied to phone on list projections only. | partial | `services/visitor-service/src/shared/pii-crypto.ts:193`, `.../visit-request/repo.ts:48-88` |
| Evacuation roster holds decrypted name and contact in Redis; no TTL or purge on erasure was verified. | partial — ⚠ ASSUMPTION — verify | `services/visitor-service/src/modules/evacuation/roster.ts` |
| Badge `rendered_payload` and `visit_requests.photo_ref` are not field-encrypted (plaintext text columns); the former is cleared only by the purge cascade. | partial | `services/visitor-service/migrations/0008_devices_print_jobs.sql:178`, `.../dpdp/purge-worker.ts` |
| Purge cascade finds OCR rows by decrypting and hashing every tenant row per cycle; visits without an identity document cannot be matched to scans. | partial | `services/visitor-service/src/modules/dpdp/purge-worker.ts:35-47` |
| Preset apply and boolean config toggles previously lacked confirmation / reason; gap ledger marks them closed (PRs #1923, #2037) with a W0-10 note that the preset diff and undo summary are not delivered. | partial | `docs/gap-ledger/visitor.md` (GAP-VISITOR-ADMIN-01, -03) |
| No dedicated visitor-service BRD or design spec was found in the repository; requirement numbers in code point to an absent source. | missing | `docs/specs/` (no visitor entry), `services/visitor-service/src` comments |
| Visitor console is English only with no translation namespace. | partial | `docs/gap-ledger/visitor.md` (GAP-VISITOR-HOME-05) |
| Segment switch for visitor policy (psu / section8 / msme / education) not built; only per-tenant config. | missing | `services/visitor-service/src/modules/config-registry/policy.ts` |
| Self-service visitor portal / public pre-registration: `visitor` role exists only for identity verification and `source` accepts `portal`, `kiosk`, `mobile`, but no unauthenticated registration route was found; `POST /visit-requests` needs an employee-class role. | missing — ⚠ ASSUMPTION — verify | `services/visitor-service/src/modules/visit-request/routes.ts:44-46`, `.../visit-request/schema.ts` |
| Dedicated "approval workflow" integration: `workflow.task.completed` is declared as a consumed event; actual wiring to a workflow definition was not traced. | unverified | `services/visitor-service/src/topics.ts` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Where is the source design/requirements document that code comments cite as "Requirement N" and "Property N"? | Visitor domain | open |
| 2 | Segment applicability: confirm which tenant types use visitor management and whether presets map to segments. | Product owner | open |
| 3 | Confirm erasure-by-phone behaviour with a test against encrypted storage. | Visitor domain / DPO | open |
| 4 | Confirm intended content of `consent_log.visitor_ref` and whether it must be purged on erasure. | DPO | open |
| 5 | Confirm whether the 24-hour biometric photo deletion is required and where it should live. | DPO | open |
| 6 | Confirm SLO figures in the runbook against monitoring. | SRE | open |
| 7 | Confirm HRMS duty-roster integration for VIP escort is wired. | Visitor domain | open |
| 8 | Confirm whether a public pre-registration route is intended. | Product owner | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft grounded in `services/visitor-service` |
