---
title: "Municipal / ULB Citizen Services — Consolidated Functional Requirements Specification"
doc_type: frs
status: draft
owner: Municipal/ULB domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: these are urban-local-body services; no segment switch was found in any of the 16 services
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/trade-service/src/app.ts
  - services/trade-service/src/topics.ts
  - services/trade-service/src/shared/cross-events.ts
  - services/trade-service/src/shared/context.ts
  - services/trade-service/src/modules/applications/routes.ts
  - services/trade-service/src/modules/applications/consumer.ts
  - services/trade-service/src/modules/approvals/routes.ts
  - services/trade-service/src/modules/licences/routes.ts
  - services/trade-service/src/modules/lifecycle/routes.ts
  - services/trade-service/migrations/0001_initial.sql
  - services/advertisement-service/src/modules/permits/routes.ts
  - services/building-service/src/modules/permits/routes.ts
  - services/fire-service/src/modules/nocs/routes.ts
  - services/shop-service/src/modules/permits/routes.ts
  - services/market-service/migrations/0001_initial.sql
  - services/market-service/src/modules/allotments/routes.ts
  - services/telephony-service/src/modules/webhooks/routes.ts
  - services/telephony-service/migrations/
  - services/sewerage-service/src/modules/billing/routes.ts
  - services/parking-service/src/modules/enforcement/routes.ts
  - services/gateway-service/src/module-guard.ts
  - services/admin-service/src/modules/composition/gateway-map.ts
  - packages/schemas/src/module-catalogue.ts
  - services/*-service/src/topics.ts (all 16 services)
  - services/*-service/migrations/ (all 16 services)
---

# Municipal / ULB Citizen Services — Consolidated FRS

## Purpose

This document describes, in one place, the 16 small municipal and urban-local-body (ULB) service modules in CivitasOne. They share one scaffold and one lifecycle, so a single spec is clearer than 16 near-identical ones. It is for product owners, ULB domain analysts and engineers who need to know what each service does today, how mature it is, and what is missing. It records reality as found in source on `origin/main` (commit `0aba8eca2`), not intent.

## Scope

In scope: `advertisement`, `animal`, `building`, `crematorium`, `drainage`, `fire`, `market`, `parking`, `parks`, `roadcut`, `sewerage`, `shop`, `swm`, `trade`, `telephony`, `event` (each `services/<name>-service`; all 16 exist).

Out of scope: `vendor-service` (the 17th municipal-style service, referenced in `services/trade-service/src/shared/cross-events.ts` header as "all 17 municipal services"), web screens, mobile, and the finance-side challan handling. Per-service deep specs are not written here; add one only when a service outgrows this table.

Important scoping note: `telephony-service` is **not** a ULB regulatory service. It is a cloud-telephony / call-centre (CTI) platform (IVR, queues, agents, DID mapping, voice broadcasts, recordings, transcription) and has a different shape from the other 15. It is covered in its own row and excluded from the common pattern below.

## Module overview

The 15 ULB services follow one lifecycle: a citizen or counter clerk files an application, a fee is assessed and a challan is requested from finance, an officer scrutinises and decides, a permit/licence/NOC is issued with a public verification code, and it can later be renewed, suspended, cancelled or restored. Four services (`drainage`, `swm`, `parks`, and part of `sewerage`) are operations-oriented instead: complaints, field tasks and hotspots rather than a licence.

All 16 services use the same stack: Fastify app (`src/app.ts`), command/consumer split per module (`modules/<m>/{routes,commands,consumer,repo,domain,schema}.ts`), a transactional outbox (`src/shared/outbox.ts`), `topics.ts` with `<svc>.<entity>.<verb>` command topics and past-tense event topics, and Postgres with row-level security. Evidence: `services/trade-service/src/app.ts`, `services/trade-service/src/topics.ts`.

Upstream/downstream: fee assessment emits `finance.challan.create`; status changes emit `notification.send`, both through `services/<svc>/src/shared/cross-events.ts` (wired in 13 of 16 services; see Gaps). Governing BRD: ⚠ ASSUMPTION — verify; no municipal BRD was located.

## Actors & permissions

Roles are service-prefixed string arrays checked by `requireRole(ctx, ROLES)` in each `routes.ts`. `super_admin` is accepted everywhere.

| Role pattern | Can | Cannot | Source (path) |
|---|---|---|---|
| `<svc>_user` | Create, view, submit and withdraw own-tenant applications; record fee payment reference; read licences | Scrutinise, decide, suspend, cancel | `services/trade-service/src/modules/applications/routes.ts:8` |
| `<svc>_officer` | Initiate and complete scrutiny, decide applications and renewals, issue permits | Admin-only operations in services that split roles | `services/trade-service/src/modules/approvals/routes.ts:9` |
| `<svc>_admin` | All of the above plus suspend, cancel, restore, issue notices | n/a | `services/trade-service/src/modules/licences/routes.ts:11` |
| `<svc>_inspector` / `adv_enforcement` | Field inspections (`fire`), violations and removal (`advertisement`) | Not verified in detail | `services/fire-service/src/modules/inspections/`, `services/advertisement-service/src/modules/enforcement/` |
| Anonymous citizen | Verify a permit/licence/NOC by opaque QR code (read-only) | Everything else | `services/trade-service/src/modules/licences/routes.ts:55` |

Single-role services (only `<svc>_admin` plus `super_admin`): `drainage`, `parks`, `sewerage`, `swm`. Evidence: role arrays in each service's `routes.ts` (grep `_ROLES`). `telephony` uses `telephony_admin`, `telephony_supervisor`, `telephony_user`, `tenant_admin`.

## Functional behaviours

### FR-ULB-001: Application intake (licence/permit family)

- **Trigger / precondition:** Authenticated `<svc>_user` posts an application; tenant comes from the verified token.
- **Main flow:**
  1. `POST /v1/<svc>/applications` returns `202` and publishes a command; the consumer creates the row, generates an application number from a per-tenant sequence and calculates the fee (`calculateFeeMinor`).
  2. Applicant `POST .../applications/:id/submit`.
  3. Fee is posted to finance as a challan request via `emitMunicipalFeeChallan`.
- **Alternate / error flows:** `withdraw` before decision; `404 APPLICATION_NOT_FOUND`; `409 FEE_ALREADY_PAID`; oversized numeric inputs rejected by zod bounds.
- **Postcondition:** Application in `submitted` state, challan requested.
- **Source (path):** `services/trade-service/src/modules/applications/{routes,consumer,domain}.ts`

### FR-ULB-002: Scrutiny and decision

- **Trigger / precondition:** Submitted application; `<svc>_officer` or `<svc>_admin`.
- **Main flow:** initiate scrutiny (trade types: `document_check`, `field_inspection`, `noc`), complete scrutiny, then `POST /approvals/decide`.
- **Alternate / error flows:** reject with reason; roles enforced per route.
- **Postcondition:** Decision event emitted and a status notification enqueued.
- **Source (path):** `services/trade-service/src/modules/approvals/routes.ts`

### FR-ULB-003: Issue permit / licence / NOC with public verification

- **Trigger / precondition:** Application approved.
- **Main flow:** officer issues the document; a row is added to a `*_public_directory` table keyed on an opaque verification code; anonymous `GET /v1/<svc>/{licences|permits|nocs}/verify?code=` returns a redacted view.
- **Alternate / error flows:** unknown code returns not-found; reissuance guarded by unique-constraint migrations.
- **Postcondition:** Verifiable certificate.
- **Source (path):** `services/trade-service/src/modules/licences/routes.ts:55`, `services/fire-service/src/modules/nocs/routes.ts:67`, `services/shop-service/src/modules/permits/routes.ts:80`, `services/building-service/src/modules/permits/routes.ts:41`, `services/advertisement-service/src/modules/permits/routes.ts:79`

### FR-ULB-004: Renewal and lifecycle actions

- **Trigger / precondition:** Existing active licence/permit.
- **Main flow:** `POST /renewals` then officer `decide`; admin may suspend, cancel, restore or issue a notice; each action is logged (`licence_actions`).
- **Alternate / error flows:** `roadcut` has permit extension instead of renewal; `event` and `animal` use revoke/renew variants; `market` uses cancellation, transfer and eviction requests.
- **Postcondition:** Updated status and audit trail.
- **Source (path):** `services/trade-service/src/modules/lifecycle/routes.ts`, `services/market-service/src/topics.ts`

### FR-ULB-005: Complaint / field-task operations (operations family)

- **Trigger / precondition:** Complaint reported (`drainage`, `parks`, `sewerage`, `swm`, `animal`).
- **Main flow:** create, assign, resolve, close; optional field action or hotspot identification; `swm` adds collection scheduling and bulk-generator registration.
- **Postcondition:** Closed complaint with assignment history.
- **Source (path):** `services/drainage-service/src/topics.ts`, `services/swm-service/src/topics.ts`, `services/parks-service/src/topics.ts`

### FR-ULB-006: Bookings, passes and recurring demand

- **Trigger / precondition:** `parking`, `crematorium`, `market`, `sewerage`.
- **Main flow:** parking facility booking, entry/exit, pass and violation (issue, pay, contest); crematorium booking request → confirm (slot + payment ref) → complete → service register; market allotment → agreement → demand generation, payment, waiver; sewerage connection → bill generate → pay, plus desludging booking.
- **Source (path):** `services/parking-service/src/modules/bookings/routes.ts`, `services/crematorium-service/src/modules/bookings/routes.ts`, `services/market-service/src/modules/billing/routes.ts`, `services/sewerage-service/src/modules/billing/routes.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ULB-001 | Writes are asynchronous: routes return `202` and publish a command; the consumer applies it inside a tenant-scoped transaction. | `services/trade-service/src/modules/applications/routes.ts:119` |
| BRL-ULB-002 | Tenant is taken from the verified JWT, overriding a client `x-tenant-id` header. | `services/trade-service/src/app.ts:48` |
| BRL-ULB-003 | Per-user rate limit 300 requests/minute keyed by actor; request body cap 1 MiB. | `services/trade-service/src/app.ts:25,38` |
| BRL-ULB-004 | Money is stored in integer minor units (paise) as `bigint`; `sewerage` and `swm` migrated from other types in `0002/0004_money_bigint_paise`. | `services/sewerage-service/migrations/0002_money_bigint_paise.sql`, `services/swm-service/migrations/0004_money_bigint_paise.sql` |
| BRL-ULB-005 | Reference/application numbers come from per-tenant sequences. | `services/*/migrations/*number_sequences.sql` |
| BRL-ULB-006 | A fee that is already paid cannot be paid again (`409 FEE_ALREADY_PAID`). | `services/trade-service/src/modules/applications/routes.ts:118` |
| BRL-ULB-007 | Public verification returns only data keyed to an opaque code and bypasses auth deliberately (`config: { public: true }`). | `services/trade-service/src/modules/licences/routes.ts:55-70` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `<svc>.<svc>_applications` | tenant_id, status, fee, fee_paid | RLS `tenant_isolation`, `FORCE ROW LEVEL SECURITY` | `services/trade-service/migrations/0001_initial.sql:69-77` |
| `*_scrutiny_records`, `*_permits`/`*_licences`/`*_nocs`, `*_renewals` | status, version | Present in licence-family services | per-service `migrations/0001*.sql` |
| `*_public_directory` | verification code | Anonymous lookup, own RLS migration (`*_directory_rls`) | `services/building-service/migrations/0005_permit_public_directory.sql`, `0006_permit_directory_rls.sql` |
| `_outbox.messages`, `_inbox.processed` | | Transactional outbox + idempotent inbox in every service | `services/*/migrations/` |
| `finance.challan.create` | sourceRef, depositor, amountMinor | Emitted via shared builder | `services/trade-service/src/shared/cross-events.ts:33` |
| `notification.send` | status text | Per-decision notification | `services/trade-service/src/shared/cross-events.ts:66` |
| `<svc>.<entity>.<past-tense>` | | Domain events, listed per service in `topics.ts` | `services/*/src/topics.ts` |

## API surface

Pattern (per licence-family service; trade shown): 

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST/GET | `/v1/trade/applications`, `/:id` | Create, list, read | `trade_user` | `services/trade-service/src/modules/applications/routes.ts` |
| POST | `/v1/trade/applications/:id/{submit,withdraw,fee-payment}` | Lifecycle, record payment ref | `trade_user` | same |
| GET | `/v1/trade/applications/:id/history` | Timeline | `trade_user` | same |
| POST/GET | `/v1/trade/approvals/scrutiny`, `/:id/complete`, `/approvals/decide` | Scrutiny and decision | `trade_officer` | `services/trade-service/src/modules/approvals/routes.ts` |
| GET/POST | `/v1/trade/licences`, `/:id`, `/:id/actions`, `/:id/{suspend,cancel,restore}`, `/notices` | Licence lifecycle | officer/admin | `services/trade-service/src/modules/licences/routes.ts` |
| GET | `/v1/trade/licences/verify?code=` | Anonymous QR verification | public | same, `:55` |
| POST/GET | `/v1/trade/renewals`, `/:id`, `/by-licence`, `/:id/decide` | Renewals | user / officer | `services/trade-service/src/modules/lifecycle/routes.ts` |

Route counts for the other services are in the per-service table. Ops routes (`/health`, `/ready`, `/metrics`) come from `registerOpsRoutes`.

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-ULB-001 | security | RLS enforced on every tenant table; tenant from verified token. | `services/*/migrations/` policy grep; tenant-isolation tests (`telephony` has `0004/0005_rls_*`) |
| NFR-ULB-002 | performance | Rate limit 300/min per actor; 1 MiB body cap. | `services/trade-service/src/app.ts` |
| NFR-ULB-003 | audit | Licence actions recorded (`licence_actions`, `permit_actions`); `drainage`, `sewerage`, `swm` also publish `audit.event.record`. | `services/*/src/topics.ts` |
| NFR-ULB-004 | availability | Outbox + inbox give at-least-once, idempotent delivery. | `services/*/migrations/*outbox*` |
| NFR-ULB-005 | i18n / accessibility | Not covered by these services. | ⚠ ASSUMPTION — verify (web layer) |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept (ULB) | Baseline; all 16 services target ULBs | no, no segment switch found |
| psu / section8 / msme / education | Not applicable to ULB services | no |

## Per-service table

Counts: `routes` = `app.get|post|put|patch|delete` in `src/modules/**/routes.ts`; `tests` = entries under `<svc>-service/tests`. Maturity: **full** = end-to-end lifecycle with fee challan, notifications, public verification or equivalent, and RLS; **partial** = core flow built but a lifecycle step, fee path or cross-service hook is missing; **stub** = near-empty scaffold. No service surveyed is a stub; all share the same scaffold and are 1.4k-3k lines of source (telephony 5.9k).

| Service | What it does | Maturity | Routes / tests | Notable gaps | Path |
|---|---|---|---|---|---|
| advertisement | Hoarding/ad permit: application, scrutiny, permit, renewal, enforcement (violation notice, penalty, removal) | full | 21 / 3 | Few tests relative to surface; payment ref unverified | `services/advertisement-service/src/modules/` |
| animal | Pet/animal registration, renewal, transfer; stray/animal complaints; field operations | partial | 14 / 9 | Single admin/user role split; stores owner name and phone, no PII handling seen | `services/animal-service/src/modules/` |
| building | Building permission: application, scrutiny, permit, certificates (commencement, completion, occupancy), amendment, renewal | full | 23 / 9 | Fee payment recorded by event, not verified | `services/building-service/src/modules/` |
| crematorium | Facility, booking request/confirm/complete, service register | partial | 12 / 7 | `paymentRef` optional and unverified; stores applicant name/phone | `services/crematorium-service/src/modules/bookings/routes.ts` |
| drainage | Drainage complaints, field actions, hotspots | partial | 15 / 8 | Admin-only role; no fee/challan path (`emitMunicipalFeeChallan` exists in `src/shared/cross-events.ts` but is unused, kept for interface parity); no citizen-facing role | `services/drainage-service/src/modules/` |
| fire | Fire NOC: application, inspection, NOC issue/suspend/revoke, renewal | full | 20 / 9 | Public NOC directory present; inspector role limited detail | `services/fire-service/src/modules/` |
| market | Market properties, allotment, agreement, demand notes, payments, waivers, transfer/eviction | partial | 20 / 3 | No `cross-events.ts` (no challan/notification); stores Aadhaar (12 digits) in plaintext columns; few tests | `services/market-service/migrations/0001_initial.sql:85,171` |
| parking | Facilities, bookings (entry/exit), passes, violations (issue, pay, contest) | partial | 19 / 5 | `paymentRef` client-supplied; no inbound payment confirmation | `services/parking-service/src/modules/` |
| parks | Park assets and maintenance, complaints, inspections, tree-cutting requests | partial | 22 / 9 | Admin-only role; no challan emission (`emitMunicipalFeeChallan` exists in `src/shared/cross-events.ts` but is unused, kept for interface parity) | `services/parks-service/src/modules/` |
| roadcut | Road-cutting permit: application, review, deposit decision, permit, inspection, restoration | full | 21 / 10 | Extension instead of renewal; deposit refund not wired to finance (⚠ ASSUMPTION — verify) | `services/roadcut-service/src/modules/` |
| sewerage | Sewer connection application/activation, bills, desludging booking, complaints | partial | 23 / 8 | Admin-only role; `paymentRef` client-supplied | `services/sewerage-service/src/modules/billing/routes.ts:35` |
| shop | Shops & establishments registration: application, scrutiny, permit, renewal, notices | full | 25 / 8 | Public verify present; payment unverified | `services/shop-service/src/modules/` |
| swm | Solid waste: collection scheduling/requests, bulk-generator registry, complaints, field tasks, hotspots, analytics | partial | 25 / 11 | Fee is computed server-side (`calculateFeeMinor` in `bulk_generators/consumer.ts:26`; `fee_minor`/`fee_paid` columns in `migrations/0001_swm_schema.sql:92,127-128`), but there is no challan or notification emission, no `cross-events.ts`, and no payment-confirmation path; admin-only role | `services/swm-service/src/modules/bulk_generators/consumer.ts` |
| trade | Trade licence: application, scrutiny, licence, renewal, suspend/cancel/restore, notices | full | 25 / 6 | Reference implementation; payment ref unverified | `services/trade-service/src/modules/` |
| telephony | Cloud telephony / call centre: calls, IVR, queues, agents, DID mapping, voice broadcasts, recordings, transcription, Exotel webhooks | full (but not a ULB regulatory service) | 38 / 30 | Out-of-pattern; call recordings and transcripts are sensitive; relies on `EXOTEL_WEBHOOK_TOKEN` env | `services/telephony-service/src/modules/webhooks/routes.ts:27` |
| event | Public event permission: application, NOC requests from departments, permit, deposit decision, post-event inspection | full | 15 / 10 | Has no renewal/extension; revoke only | `services/event-service/src/modules/` |

Maturity split: full 7 (advertisement, building, fire, roadcut, shop, trade, event) plus telephony (full but off-domain) = 8; partial 8 (animal, crematorium, drainage, market, parking, parks, sewerage, swm); stub 0. This is a judgement from route breadth, presence of fee/notification hooks and tests, not from running the services.

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ULB-001 | Given a `trade_user`, when they POST an application, then the API returns 202 and the application appears in their tenant only. | FR-ULB-001 |
| AC-ULB-002 | Given a submitted application with a fee, when the consumer runs, then a `finance.challan.create` is enqueued. | FR-ULB-001 |
| AC-ULB-003 | Given a user without an officer role, when they call `/approvals/decide`, then they get 403. | FR-ULB-002 |
| AC-ULB-004 | Given an issued licence, when an anonymous caller hits `/verify?code=<valid>`, then a redacted record returns without a token. | FR-ULB-003 |
| AC-ULB-005 | Given an active licence, when an admin suspends and then restores it, then both actions appear in `/actions`. | FR-ULB-004 |
| AC-ULB-006 | Given a request with a forged `x-tenant-id`, when the token carries a different tenant, then the token tenant is used. | BRL-ULB-002 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Payment verification: `fee-payment`, `paymentRef`, `payBill`, `recordPayment` accept a client-supplied reference; no subscription to a finance payment-confirmed event was found in any of the 16 services | missing | `services/trade-service/src/modules/applications/routes.ts:111`, `services/sewerage-service/src/modules/billing/routes.ts:35`, `services/market-service/src/modules/billing/routes.ts:24`, `services/parking-service/src/modules/enforcement/routes.ts:37` |
| Cross-service events missing in `market`, `swm`, `telephony` (no `cross-events.ts`); `drainage` and `parks` emit notifications but never a challan (the `emitMunicipalFeeChallan` function exists in each but is unused); `swm` computes a fee but emits no challan or notification | partial | `services/market-service/src/`, `services/swm-service/src/`, grep `emitMunicipalFeeChallan(` |
| `cross-events.ts` header says "NOT wired ... except where a specific PR says so" while call sites exist in 13 services; header is stale or wiring is incomplete | stale doc / ⚠ ASSUMPTION — verify | `services/trade-service/src/shared/cross-events.ts:11-13` |
| PII: Aadhaar stored as plain `varchar(12)` in `market` allottee and transferee columns; `owner_name`, `applicant_name`, `phone` stored plain in animal, crematorium, event, roadcut, shop, trade. No encryption helper like visitor-service `pii-crypto.ts` is used | closed (DEF-11): sealed with enc:v2 via `packages/pii-crypto`; `scripts/ops/backfill-municipal-pii.mjs` seals legacy rows | `services/market-service/migrations/0001_initial.sql:85,171`; compare `services/visitor-service/src/shared/pii-crypto.ts` |
| Duplicated scaffold: `app.ts`, `cross-events.ts`, `context.ts`, role checks and verify routes are copied per service rather than shared; fixes must be repeated 15 times | design debt | `services/*/src/app.ts`, `services/*/src/shared/` |
| Single-role services (`drainage`, `parks`, `sewerage`, `swm`) have no citizen or officer role; separation of duties absent | partial | role arrays in each `routes.ts` |
| Gateway exposure: all 16 appear in `ROUTE_TO_MODULE`, the gateway map and the module catalogue; per-route authorization is service-side only. Whether each is tenant-licensed by default was not verified | ⚠ ASSUMPTION — verify | `services/gateway-service/src/module-guard.ts`, `packages/schemas/src/module-catalogue.ts` |
| Thin test coverage: `advertisement` (3 test files) and `market` (3) against 20+ routes; `parking` 5 | partial | `services/advertisement-service/tests/`, `services/market-service/tests/` |
| Statutory content: fee schedules, licence validity periods and committee approval thresholds are in `domain.ts` per service; no ULB-bylaw source was found to check them against | ⚠ ASSUMPTION — verify | `services/trade-service/src/modules/applications/domain.ts:47` |
| Public verification endpoints are unauthenticated; abuse control relies on the global rate limit only (no OTP or captcha, unlike `court-service` public lookup) | partial | `services/trade-service/src/modules/licences/routes.ts:55`, `services/court-service/src/modules/public-lookup/routes.ts:55` |
| Telephony webhook auth is a shared static token from the environment; an empty default means fail-closed behaviour must be confirmed | ⚠ ASSUMPTION — verify | `services/telephony-service/src/modules/webhooks/routes.ts:27` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No segment switch; ULB services are `govt_dept` only. | Municipal/ULB domain | open |
| 2 | Governing municipal BRD not located. | Product owner | open |
| 3 | Maturity ratings are inferred from source breadth and hooks, not from runtime tests. | Municipal/ULB domain | open |
| 4 | Whether payment confirmation should flow back from finance and which event name to use. | Finance owner | open |
| 5 | Whether `telephony` should be moved out of this family. | Platform architect | open |
| 6 | Whether fee schedules match each ULB's bylaws. | ULB domain SME | open |
| 7 | Per-service role matrix detail for `fire_inspector` and `adv_enforcement` not read line by line. | Municipal/ULB domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial consolidated draft of 16 ULB services |
