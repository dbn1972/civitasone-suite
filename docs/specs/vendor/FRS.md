---
title: "Vendor (Street-Vendor Licensing) - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Vendor-licensing domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: this is an urban-local-body (municipal) service; no segment-specific code exists (services/vendor-service/src/)
version: 0.1.0
last_updated: 2026-12-07
grounded_in:
  - services/vendor-service/src/app.ts
  - services/vendor-service/src/topics.ts
  - services/vendor-service/src/worker.ts
  - services/vendor-service/src/modules/registrations/
  - services/vendor-service/src/modules/committee/
  - services/vendor-service/src/modules/licences/
  - services/vendor-service/src/modules/lifecycle/
  - services/vendor-service/src/shared/cross-events.ts
  - services/vendor-service/src/shared/context.ts
  - services/vendor-service/migrations/
  - services/vendor-service/tests/
  - services/vendor-service/.env.example
  - services/gateway-service/src/registry.ts
  - apps/web/src/app/(app)/municipal/_data/services/vendor.ts
  - docs/ORPHAN-EVENTS-FOLLOWUP.md
  - docs/specs/procurement/FRS.md
  - docs/product/CIVITASONE-MASTER-BRD.md
---

# Vendor (Street-Vendor Licensing) - Functional Requirements Specification

## Purpose

This document specifies what `vendor-service` does today: registering street vendors, reviewing them in a committee, allocating a vending zone and spot, issuing a licence, and handling renewal, zone transfer, cancellation and surrender. It is for product owners, QA and auditors. Behaviour claims cite code. Anything not built is listed under Gaps and is not described as a feature.

## Scope

In scope: `services/vendor-service` only (registrations, committee, licences, lifecycle), plus its outbound hand-offs (fee challan to finance, notifications, audit).

Out of scope:
- **Procurement suppliers.** Despite its name, `vendor-service` is not the supplier master. It models a street vendor (individual, with Aadhaar, phone, photo, category food / non_food / service) applying for a pitch in a municipal zone (`services/vendor-service/src/modules/registrations/routes.ts:10-22`, `.../registrations/schema.ts`). Supplier registration, blacklist and debarment live in `procurement-service` (`docs/specs/procurement/FRS.md`, Scope section).
- Street-vending survey, a master of vending/no-vending zones, grievance handling, eviction and relocation. None exists in the service (see Gaps).

Note on a naming trap: `docs/product/CIVITASONE-MASTER-BRD.md:110` describes `services/vendor-service` as "Vendor master and onboarding". That description does not match the code and should be corrected (see Gaps).

## Module overview

`vendor-service` is one of the municipal (Section 5) services. The web app registers it as "Street Vendor - Street vendor registration and zone allocation" (`apps/web/src/app/(app)/municipal/_data/services/vendor.ts`). The gateway routes `/api/v1/vendor` to port 3074 (`services/gateway-service/src/registry.ts:150`, `services/vendor-service/.env.example`).

Flow in the code:

1. A vendor creates a registration (`draft`) and submits it.
2. An officer assigns a committee review (`town_vending_committee` or `zone_committee`), records findings, allocates a zone and spot, then approves or rejects.
3. An officer issues a licence for an approved registration. This raises a fee challan to finance.
4. A vendor can request renewal, zone transfer, cancellation or surrender; an officer decides it.

All writes are asynchronous: routes validate and return 202, then a worker consumes the command, writes the row and emits events through a transactional outbox (`src/app.ts`, `src/worker.ts`, `src/modules/*/commands.ts`). Upstream: web app/citizen portal. Downstream: finance (challan), notification (messages), audit (records).

Governing BRD: ⚠ ASSUMPTION — verify. The master BRD lists the service (`docs/product/CIVITASONE-MASTER-BRD.md:110`) but no street-vendor requirements section was found by the author.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `vendor_user` | Create, list, view, submit and withdraw registrations; list and view licences; record licence fee payment; request renewal, zone transfer, cancellation, surrender; list own lifecycle requests | Assign committee reviews, allocate zones, decide, issue/suspend/cancel licences, decide lifecycle requests | `services/vendor-service/src/modules/registrations/routes.ts:7`, `.../licences/routes.ts:9-10`, `.../lifecycle/routes.ts:9-10` |
| `vendor_admin` | Everything `vendor_user` can, plus committee review, zone allocation, approve/reject, licence issue/suspend/cancel, decide lifecycle requests | Cross-tenant access (RLS) | `.../committee/routes.ts:8`, `.../licences/routes.ts:10` |
| `super_admin` | Same as `vendor_admin` | - | same files |

Caveats:
- Role checks are coarse allow-lists on role names (`requireRole`, `src/shared/context.ts:25-29`). Routes do not scope reads to the vendor's own records: any `vendor_user` in a tenant can list and read every registration and licence of that tenant (`registrations/routes.ts` list/get call `repo.list(ctx.tenantId, q)` with no owner filter). This is recorded under Gaps.
- No permission-key checks are used on any route (`requirePermissionKey` is defined in `context.ts` but the four `routes.ts` files call only `requireRole`).
- The citizen / public verification of a licence has no route (see Gaps).

## Functional behaviours

### FR-VEND-001: Create a registration

- **Trigger / precondition:** An authenticated `vendor_user`, `vendor_admin` or `super_admin` posts to `POST /v1/vendor/registrations`.
- **Main flow:**
  1. The route validates the body: name (1-256 chars), Aadhaar (exactly 12 chars), phone (10-15 chars), optional photo, category (`food`, `non_food`, `service`), optional preferred zone, optional document list (type, file UUID, upload time).
  2. The route returns 202 with the command id.
  3. The worker reserves a registration number from a Postgres sequence, computes the fee, inserts the row in status `draft` and emits `vendor.registration.created`.
- **Alternate / error flows:** Invalid body returns a schema error. Wrong role returns 403 `FORBIDDEN`.
- **Postcondition:** A `draft` registration exists with number `VEND/ULB/<year>/<6-digit sequence>` and a fee in paise.
- **Source (path):** `services/vendor-service/src/modules/registrations/routes.ts`, `.../consumer.ts:22-86`, `.../domain.ts`, `migrations/0002_number_sequences.sql`

### FR-VEND-002: Submit a registration

- **Trigger / precondition:** Registration is in `draft`.
- **Main flow:** `POST /v1/vendor/registrations/:id/submit` returns 202; the worker sets status `submitted`, stamps the submission time, emits `vendor.registration.submitted` and sends an "application submitted" notification.
- **Alternate / error flows:** Unknown id returns 404 `REGISTRATION_NOT_FOUND`. Any status other than `draft` returns 422 `INVALID_STATUS`.
- **Postcondition:** Status `submitted`.
- **Source (path):** `.../registrations/routes.ts:55-65`, `.../registrations/consumer.ts:88-128`

### FR-VEND-003: Withdraw a registration

- **Trigger / precondition:** Registration is `draft` or `submitted`.
- **Main flow:** `POST /v1/vendor/registrations/:id/withdraw` returns 202; the worker sets status `withdrawn`, emits `vendor.registration.withdrawn` and sends a status notification.
- **Alternate / error flows:** 404 if missing; 422 `INVALID_STATUS` in any other status (including `under_review`).
- **Postcondition:** Status `withdrawn` (terminal).
- **Source (path):** `.../registrations/routes.ts:67-77`, `.../registrations/consumer.ts:130-169`, `tests/registration-withdraw.test.ts`

### FR-VEND-004: Assign a committee review

- **Trigger / precondition:** Admin role; registration is `submitted` or `under_review`.
- **Main flow:** `POST /v1/vendor/committee/reviews` with registration id and committee type (`town_vending_committee` or `zone_committee`). The worker moves the registration to `under_review`, inserts a review row in `pending` and emits `vendor.committee.assigned`.
- **Alternate / error flows:** 404 if the registration is missing; 422 `INVALID_STATUS` otherwise.
- **Postcondition:** A pending review exists.
- **Source (path):** `.../committee/routes.ts:35-48`, `.../committee/consumer.ts:26-68`

### FR-VEND-005: Complete a committee review

- **Trigger / precondition:** Review is `pending`.
- **Main flow:** `POST /v1/vendor/committee/reviews/:id/complete` with free-form findings and a recommendation (`approve`, `reject`, `defer`, `allocate_zone`). The worker stores findings and recommendation, sets the review to `reviewed` and emits `vendor.committee.completed`.
- **Alternate / error flows:** 404 `REVIEW_NOT_FOUND`; 422 `ALREADY_COMPLETED`.
- **Postcondition:** Review `reviewed`. The recommendation is recorded only; it does not change the registration status or trigger any later step (see Gaps).
- **Source (path):** `.../committee/routes.ts:60-72`, `.../committee/consumer.ts:70-95`

### FR-VEND-006: Allocate a zone and spot

- **Trigger / precondition:** Registration is `under_review`.
- **Main flow:** `POST /v1/vendor/committee/allocate-zone` with registration id, zone and spot (free text, non-empty). The worker sets `allocated_zone`, `allocated_spot` and status `zone_allocated` and emits `vendor.zone.allocated`.
- **Alternate / error flows:** 404; 422 `INVALID_STATUS` if not `under_review`.
- **Postcondition:** Status `zone_allocated`.
- **Source (path):** `.../committee/routes.ts:74-87`, `.../committee/consumer.ts:97-126`, `.../registrations/repo.ts:74-`

### FR-VEND-007: Approve or reject a registration

- **Trigger / precondition:** Registration is `under_review` or `zone_allocated`.
- **Main flow:** `POST /v1/vendor/committee/decide` with decision `approved` or `rejected` (and a reason for rejection). The worker sets the status, emits `vendor.registration.approved` or `.rejected` and sends the vendor a decision notification.
- **Alternate / error flows:** 422 `REASON_REQUIRED` when rejecting without a reason; 422 `INVALID_STATUS` otherwise.
- **Postcondition:** Status `approved` or `rejected` (both terminal).
- **Source (path):** `.../committee/routes.ts:89-107`, `.../committee/consumer.ts:128-200`

### FR-VEND-008: Issue a licence (certificate of vending)

- **Trigger / precondition:** Admin role; registration status is `approved`.
- **Main flow:**
  1. `POST /v1/vendor/licences` with registration id, zone, spot number, valid-from and valid-until (ISO datetimes).
  2. The worker reserves a licence number (`VLIC/ULB/<year>/<6-digit sequence>`), generates an 8-character hex verification code, inserts the licence as `active` and emits `vendor.licence.issued`.
  3. In the same transaction it raises a finance fee challan for the registration fee, a "permit issued" notification, and (if fee > 0) a "fee due" notification.
- **Alternate / error flows:** 404 if the registration is missing; 422 `INVALID_STATUS` if it is not `approved`.
- **Postcondition:** An `active` licence exists.
- **Source (path):** `.../licences/routes.ts:29-52`, `.../licences/consumer.ts:26-130`, `.../licences/domain.ts`

### FR-VEND-009: Suspend or cancel a licence

- **Trigger / precondition:** Admin role. Suspend needs `active`; cancel needs `active` or `suspended`.
- **Main flow:** `POST /v1/vendor/licences/:id/suspend` or `/cancel` with a mandatory reason. The worker updates status, emits `vendor.licence.suspended` / `.cancelled`, notifies the vendor and invalidates the cache.
- **Alternate / error flows:** 404 `LICENCE_NOT_FOUND`; 422 `INVALID_STATUS`.
- **Postcondition:** Licence `suspended` or `cancelled`.
- **Source (path):** `.../licences/routes.ts:75-102`, `.../licences/domain.ts:4-10`, `.../licences/consumer.ts:132-196`

### FR-VEND-010: Record a licence fee payment

- **Trigger / precondition:** DEF-03: finance emits `finance.challan.paid` for the licence-fee challan raised at registration approval (sourceService `vendor`, sourceRef = registration id, amount = `calculateLicenceFeeMinor(category)`). A caller-typed transaction id is NOT accepted.
- **Main flow:** The worker consumes `finance.challan.paid`, verifies amount/currency, sets registration `fee_paid = true` + `fee_transaction_id`, emits `vendor.licence.fee_recorded` and notifies. Licence issue is refused (422 `FEE_NOT_CONFIRMED`) until then; the licence is created `fee_paid = true`. `POST .../fee-payment` is now read-only (409 if paid, else 422 `PAYMENT_NOT_CONFIRMED`).
- **Alternate / error flows:** 409 `FEE_ALREADY_PAID` on a repeat.
- **Postcondition:** Licence has `fee_paid = true`.
- **Source (path):** `.../licences/routes.ts:104-118`, `.../licences/consumer.ts:198-253`, `migrations/0003_licence_fee_paid.sql`
- **Note:** The route accepts any transaction id typed by the caller. It does not check the id against finance (see Gaps).

### FR-VEND-011: Request renewal, zone transfer, cancellation or surrender

- **Trigger / precondition:** Licence is `active`.
- **Main flow:** `POST /v1/vendor/lifecycle/renewal`, `/zone-transfer`, `/cancellation`, `/surrender`. The worker inserts a `vendor_renewals` row in `submitted` with the type, a computed fee (renewal Rs 750, zone transfer Rs 500, cancellation and surrender Rs 0), details (new zone and spot, or reason), emits the matching `*.requested` event and notifies the vendor.
- **Alternate / error flows:** 404 `LICENCE_NOT_FOUND`; 422 `INVALID_STATUS` if the licence is not `active`.
- **Postcondition:** A `submitted` lifecycle request exists.
- **Source (path):** `.../lifecycle/routes.ts:34-90`, `.../lifecycle/domain.ts:7-12`, `.../lifecycle/consumer.ts`

### FR-VEND-012: Decide a lifecycle request

- **Trigger / precondition:** Admin role; request is `submitted` or `under_review`.
- **Main flow:** `POST /v1/vendor/lifecycle/:id/decide` with `approved` or `rejected`, optional reason and optional new valid-until. The worker records decision, decider, time and reason, emits `vendor.lifecycle.decided` and notifies the vendor.
- **Alternate / error flows:** 404 `REQUEST_NOT_FOUND`; 422 `INVALID_STATUS`.
- **Postcondition:** The request row is decided. The licence itself is not changed (see Gaps).
- **Source (path):** `.../lifecycle/routes.ts:101-117`, `.../lifecycle/consumer.ts:236-293`, `docs/ORPHAN-EVENTS-FOLLOWUP.md:46`

### FR-VEND-013: List and read records

- **Behaviour:** `GET /v1/vendor/registrations` and `/licences` support a status filter, `page` and `pageSize` (max 100, default 20). Registration and licence by id read through a cache. `GET /v1/vendor/committee/reviews?registrationId=` and `GET /v1/vendor/lifecycle?licenceId=` list related records.
- **Source (path):** `.../registrations/routes.ts:34-53`, `.../licences/routes.ts:54-73`, `.../committee/routes.ts:50-58`, `.../lifecycle/routes.ts:92-99`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-VEND-001 | Registration statuses and allowed transitions: draft to submitted or withdrawn; submitted to under_review or withdrawn; under_review to zone_allocated, approved or rejected; zone_allocated to approved or rejected; approved, rejected, withdrawn are terminal. Routes enforce a subset of this table before accepting a command. | `services/vendor-service/src/modules/registrations/domain.ts:1-24` |
| BRL-VEND-002 | Vendor categories are `food`, `non_food`, `service`. | `.../registrations/domain.ts:26`, `.../registrations/routes.ts:14` |
| BRL-VEND-003 | Registration fee: Rs 500 default (non_food), Rs 1,000 food, Rs 750 service; stored in paise, currency INR. | `.../registrations/domain.ts:33-42` |
| BRL-VEND-004 | A licence can be issued only for an `approved` registration. | `.../licences/routes.ts:45-49` |
| BRL-VEND-005 | Suspend only from `active`; cancel from `active` or `suspended`. | `.../licences/domain.ts:4-10` |
| BRL-VEND-006 | Lifecycle requests (renewal, zone transfer, cancellation, surrender) are accepted only for an `active` licence. Renewal fee Rs 750, zone transfer Rs 500, others free. | `.../lifecycle/routes.ts`, `.../lifecycle/domain.ts:7-12` |
| BRL-VEND-007 | Only `submitted` or `under_review` lifecycle requests can be decided; a decided request cannot be decided again. | `.../lifecycle/domain.ts:14`, `tests/lifecycle-decisions.test.ts:146` |
| BRL-VEND-008 | A rejection of a registration requires a reason. | `.../committee/routes.ts:98-100` |
| BRL-VEND-009 | A licence fee can be recorded once; a second attempt returns 409. | `.../licences/routes.ts:115`, `migrations/0003_licence_fee_paid.sql` |
| BRL-VEND-010 | Registration and licence numbers come from global Postgres sequences, not per tenant; the tenant short code is the literal "ULB". | `migrations/0002_number_sequences.sql`, `.../licences/consumer.ts` |
| BRL-VEND-011 | A fee challan amount must be above zero and at most Rs 1,00,00,000 (in paise: 100_000_000_00); otherwise nothing is raised or an error is thrown. | `src/shared/cross-events.ts:30-65` |
| BRL-VEND-012 | Statutory rules of the Street Vendors Act, 2014 (for example Town Vending Committee composition, vending-zone ratios, protection from eviction, survey-based entitlement) are not encoded as rules. Only the committee-type names `town_vending_committee` and `zone_committee` reflect the Act's vocabulary. Mapping to specific sections: ⚠ ASSUMPTION — verify with the legal/domain owner; no section numbers are cited here. | `.../committee/domain.ts`, `.../committee/routes.ts:12` |

## Data & events

Database `civitas_vendor`, schema `vendor` with forced row-level security on every domain table (`tenant_id = app.tenant_id`).

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `vendor.vendor_registrations` | registration_number (unique), status, vendor_name, vendor_aadhaar (12 chars), vendor_phone, vendor_photo, category, preferred_zone, allocated_zone, allocated_spot, documents (jsonb), fee_minor, fee_paid, submitted_at | Aadhaar stored as plain text; see Gaps. `fee_paid` is never updated by any consumer. | `migrations/0001_initial.sql`, `.../registrations/schema.ts` |
| `vendor.vendor_committee_reviews` | registration_id, committee_type, status (pending / reviewed / deferred), findings (jsonb), recommendation, reviewed_at | `deferred` status is defined but no code sets it. | `migrations/0001_initial.sql`, `.../committee/domain.ts:4` |
| `vendor.vendor_licences` | licence_number (unique), registration_id, status (active / suspended / cancelled / expired), issued_at, valid_from, valid_until, zone, spot_number, verification_code (unique), fee_paid, fee_transaction_id | `expired` is defined but no code sets it. No uniqueness on zone and spot. | `migrations/0001_initial.sql`, `migrations/0003_licence_fee_paid.sql`, `.../licences/schema.ts` |
| `vendor.vendor_renewals` | licence_id, renewal_type (renewal / zone_transfer / cancellation / surrender), status (submitted / under_review / approved / rejected), fee_minor, previous/new_valid_until, details (jsonb), decided_by, decided_at, decision_reason | One table for all four request types. | `migrations/0001_initial.sql`, `.../lifecycle/schema.ts` |
| `_outbox.messages`, `_inbox.processed` | Transactional outbox and consumer de-duplication | Relay polls every 1,000 ms. | `migrations/0001_initial.sql`, `src/worker.ts` |
| Commands (consumed) | `vendor.registration.create / submit / withdraw`; `vendor.committee.assign / complete`; `vendor.zone.allocate`; `vendor.registration.approve / reject`; `vendor.licence.issue / suspend / cancel / record_fee`; `vendor.renewal.request`; `vendor.zone_transfer.request`; `vendor.cancellation.request`; `vendor.surrender.request`; `vendor.lifecycle.decide` | Internal queue commands behind each 202 route. | `src/topics.ts:1-25` |
| Events (emitted) | `vendor.registration.created / submitted / withdrawn / approved / rejected`; `vendor.committee.assigned / completed`; `vendor.zone.allocated`; `vendor.licence.issued / suspended / cancelled / fee_recorded`; `vendor.renewal.requested`; `vendor.zone_transfer.requested`; `vendor.cancellation.requested`; `vendor.surrender.requested`; `vendor.lifecycle.decided` | `vendor.lifecycle.decided` and `vendor.licence.fee_recorded` have no consumer. | `src/topics.ts:27-55`, `docs/ORPHAN-EVENTS-FOLLOWUP.md:46-47` |
| `finance.challan.create` (emitted) | depositor, amountMinor, sourceService `vendor`, sourceRef = licence id | Raised once, at licence issuance, for the registration fee. | `src/shared/cross-events.ts:53-90`, `.../licences/consumer.ts:96-102` |
| `notification.send` (emitted) | permit issued, fee due, status changed, application submitted, decision | Recipient is the vendor name. | `src/shared/cross-events.ts:93-109` |
| `audit.event.record` (emitted) | action, resource type, resource id | Written in the same transaction as each state change. | `src/shared/audit.ts` |
| Consumed events | `finance.challan.paid` (DEF-03). | Sets registration `fee_paid`; finance-side producer of this event is tracked separately. | `src/topics.ts` |

## API surface

All routes sit under the gateway prefix `/api/v1/vendor` (`services/gateway-service/src/registry.ts:150`). Writes return 202. Health, ready and metrics routes come from `registerOpsRoutes` (`src/app.ts`).

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/vendor/registrations` | Create registration | vendor_user, vendor_admin, super_admin | `.../registrations/routes.ts` |
| GET | `/v1/vendor/registrations` | List (status, page, pageSize) | same | same |
| GET | `/v1/vendor/registrations/:id` | Read one | same | same |
| POST | `/v1/vendor/registrations/:id/submit` | Submit | same | same |
| POST | `/v1/vendor/registrations/:id/withdraw` | Withdraw | same | same |
| POST | `/v1/vendor/committee/reviews` | Assign review | vendor_admin, super_admin | `.../committee/routes.ts` |
| GET | `/v1/vendor/committee/reviews?registrationId=` | List reviews | same | same |
| POST | `/v1/vendor/committee/reviews/:id/complete` | Complete review | same | same |
| POST | `/v1/vendor/committee/allocate-zone` | Allocate zone and spot | same | same |
| POST | `/v1/vendor/committee/decide` | Approve or reject | same | same |
| POST | `/v1/vendor/licences` | Issue licence | vendor_admin, super_admin | `.../licences/routes.ts` |
| GET | `/v1/vendor/licences` | List (status, page, pageSize) | vendor roles | same |
| GET | `/v1/vendor/licences/:id` | Read one | vendor roles | same |
| POST | `/v1/vendor/licences/:id/suspend` | Suspend | admin roles | same |
| POST | `/v1/vendor/licences/:id/cancel` | Cancel | admin roles | same |
| POST | `/v1/vendor/licences/:id/fee-payment` | Record fee payment | vendor roles | same |
| POST | `/v1/vendor/lifecycle/renewal` | Request renewal | vendor roles | `.../lifecycle/routes.ts` |
| POST | `/v1/vendor/lifecycle/zone-transfer` | Request zone transfer | vendor roles | same |
| POST | `/v1/vendor/lifecycle/cancellation` | Request cancellation | vendor roles | same |
| POST | `/v1/vendor/lifecycle/surrender` | Request surrender | vendor roles | same |
| GET | `/v1/vendor/lifecycle?licenceId=` | List requests for a licence | vendor roles | same |
| POST | `/v1/vendor/lifecycle/:id/decide` | Decide request | admin roles | same |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-VEND-001 | Security (tenancy) | Every domain table has forced row-level security keyed to the tenant, and the tenant is taken from the verified token as well as the header. | `tests/rls-raw.test.ts`, `tests/tenant-isolation.test.ts` |
| NFR-VEND-002 | Security (rate limit, body) | 300 requests per minute per actor; request body capped at 1 MiB. | `src/app.ts` (no dedicated test found; ⚠ ASSUMPTION — verify) |
| NFR-VEND-003 | Availability / integrity | Commands are processed asynchronously with an outbox relay (1,000 ms poll) and an inbox table so a repeated message is not applied twice. | `src/worker.ts`, `tests/outbox-relay-support.ts` |
| NFR-VEND-004 | Audit | Every state change writes an audit event in the same transaction. | `src/shared/audit.ts`, each `consumer.ts` |
| NFR-VEND-005 | Data integrity | Registration and licence numbers are unique and sequence-backed. | `migrations/0002_number_sequences.sql`, `tests/number-sequences.test.ts` |
| NFR-VEND-006 | Privacy | Aadhaar masking, encryption at rest and retention are not implemented. Requirement: ⚠ ASSUMPTION — verify against the privacy policy. | none (see Gaps) |
| NFR-VEND-007 | Performance | No latency or throughput target found. | ⚠ ASSUMPTION — verify |
| NFR-VEND-008 | Accessibility / i18n | Not specified in the service; the UI lives in `apps/web`. | ⚠ ASSUMPTION — verify |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept (urban local body) | Baseline; the only segment the service serves. | no (⚠ ASSUMPTION — verify) |
| psu / section8 / msme / education | Not applicable; street-vendor licensing is a municipal function. No segment code exists. | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-VEND-001 | Given a vendor user, when they post a valid registration, then they get 202 and a `draft` registration with a `VEND/ULB/<year>/NNNNNN` number and the category fee exists after the worker runs. | FR-VEND-001 |
| AC-VEND-002 | Given a `draft` registration, when it is submitted, then status is `submitted`; given any other status, then 422 `INVALID_STATUS`. | FR-VEND-002 |
| AC-VEND-003 | Given a `draft` or `submitted` registration, when it is withdrawn, then status is `withdrawn`; given `under_review`, then 422. | FR-VEND-003 |
| AC-VEND-004 | Given a `submitted` registration, when an admin assigns a committee review, then the registration is `under_review` and a `pending` review exists. | FR-VEND-004 |
| AC-VEND-005 | Given a pending review, when it is completed twice, then the second call returns 422 `ALREADY_COMPLETED`. | FR-VEND-005 |
| AC-VEND-006 | Given an `under_review` registration, when a zone and spot are allocated, then status is `zone_allocated` with the zone and spot stored. | FR-VEND-006 |
| AC-VEND-007 | Given an `under_review` registration, when an admin rejects without a reason, then 422 `REASON_REQUIRED`; with a reason, status is `rejected`. | FR-VEND-007 |
| AC-VEND-008 | Given an `approved` registration, when an admin issues a licence, then an `active` licence with a number and verification code exists and a `finance.challan.create` event is queued; given an unapproved registration, then 422. | FR-VEND-008 |
| AC-VEND-009 | Given a suspended licence, when suspend is requested again, then 422 `INVALID_STATUS`. | FR-VEND-009 |
| AC-VEND-010 | Given a licence whose fee is recorded, when the fee is recorded again, then 409 `FEE_ALREADY_PAID`. | FR-VEND-010 |
| AC-VEND-011 | Given an `active` licence, when a renewal is requested, then a `submitted` request with fee 75000 paise exists; for a non-active licence, 422. | FR-VEND-011 |
| AC-VEND-012 | Given a decided lifecycle request, when it is decided again, then 422 `INVALID_STATUS`. | FR-VEND-012 |
| AC-VEND-013 | Given two tenants, when tenant A lists registrations, then no tenant B row is returned. | NFR-VEND-001 |

Existing automated coverage: `services/vendor-service/tests/` has 12 `*.test.ts` files plus two helper modules, including `registrations.test.ts`, `committee-decisions.test.ts`, `licences.test.ts`, `lifecycle-decisions.test.ts`, `municipal-fee-challan-integration.test.ts` and `tenant-isolation.test.ts`. Pass state was not run by the author.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Street-vending survey and enumeration (Act-based entitlement) | missing | no survey module under `services/vendor-service/src/modules/` |
| Master of vending / no-vending zones, capacity and spot inventory; zone and spot are free text with no uniqueness, so two vendors can hold the same spot | missing | `migrations/0001_initial.sql` (text columns, no zone table or unique index) |
| Certificate of vending as a document (printable certificate, QR) and a public verification route using `verification_code` | partial: code is generated and stored, but no route reads it and no certificate is rendered | `.../licences/domain.ts:16-18`, `.../licences/routes.ts` |
| Renewal does not extend the licence — **closed (DEF-57)**: approving a renewal now sets `vendor_licences.valid_until` (officer `newValidUntil` or configured validity from the later of now / current expiry) and records previous/new expiry on the request. Zone-transfer, cancellation and surrender approvals still do not update the licence | partial | `.../lifecycle/consumer.ts` (decideLifecycleRequest) |
| Licence expiry: expiry date is now always set on issuance (**DEF-57**; `VENDOR_LICENCE_VALIDITY_MONTHS`, default 12). Status `expired` is still never set — no scheduler/sweep and no renewal reminder | partial | `.../licences/domain.ts`, `.../licences/consumer.ts` |
| Renewal and zone-transfer fees are stored but no challan is raised for them | missing | `.../lifecycle/consumer.ts` (no `emitMunicipalFeeChallan` call; comment at lines ~48-52 says so) |
| Grievance / complaint handling by or against vendors; eviction, relocation, confiscation | missing | no module; grievance is not part of this service |
| Committee recommendation: the latest `town_vending_committee` review is now binding on licence issuance and renewal approval (**DEF-57**, 422 `COMMITTEE_DECISION_NOT_APPROVED`). Registration allocate/decide still do not require a completed review; no quorum, voting or member record; `deferred` is never set by a command | partial | `.../committee/domain.ts`, `.../licences/routes.ts`, `.../lifecycle/routes.ts` |
| Own-record access: vendor roles can list and read every registration and licence in the tenant; no owner link between the token user and the registration | gap (access control) | `.../registrations/routes.ts:34-53`, `.../licences/routes.ts:54-73` |
| Aadhaar stored in plain text and returned in list/read responses; no masking, encryption or consent record | gap (privacy) | `migrations/0001_initial.sql` (`vendor_aadhaar`), `.../registrations/routes.ts` (reads return the full row) |
| Fixed fee tables in code; not configurable per tenant or municipality; sequence and short code "ULB" are global | partial | `.../registrations/domain.ts:33-42`, `migrations/0002_number_sequences.sql` |
| Licence issue does not validate that valid-until is after valid-from, nor that a registration has only one licence | missing | `.../licences/routes.ts:29-52` |
| Document handling: documents are file ids with no verification workflow or required-document list | partial | `.../registrations/routes.ts:15-19` |
| Stale BRD row describes the service as "Vendor master and onboarding"; also the web service config is labelled "Street Vendor" (correct) | doc defect | `docs/product/CIVITASONE-MASTER-BRD.md:110` |
| Gap-ledger entry for this module | none found in `docs/gap-ledger/municipal.md` (no street-vendor items matched); no vendor runbook in `docs/runbooks/` | `docs/gap-ledger/municipal.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | This service serves the govt_dept (urban local body) segment only. | Vendor-licensing domain | open |
| 2 | Which sections of the Street Vendors Act, 2014 and the state rules the product must implement (survey, TVC composition, vending zones, licence term, fees) is undefined in the repo; no section numbers are asserted here. | Legal / domain owner | open |
| 3 | A governing BRD section for street-vendor licensing was not found. | Product owner | open |
| 4 | Whether renewal must be applied automatically to the licence on approval, and who raises the renewal challan. | Vendor-licensing domain, Finance | open |
| 5 | Whether vendors may see other vendors' records (current behaviour) or only their own. | Product owner, Security | open |
| 6 | Aadhaar handling policy (masking, storage, consent). | Security / privacy owner | open |
| 7 | Performance, accessibility and i18n targets for this service. | Platform | open |
| 8 | Test pass state was not executed for this document. | QA | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft grounded in `services/vendor-service` |
