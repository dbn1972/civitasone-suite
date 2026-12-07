---
title: "Refund Service Functional Requirements"
doc_type: frs
status: draft
owner: Refund domain
segments: [govt_dept]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/refund-service/src/topics.ts
  - services/refund-service/src/app.ts
  - services/refund-service/src/modules/requests/routes.ts
  - services/refund-service/src/modules/requests/domain.ts
  - services/refund-service/src/modules/requests/consumer.ts
  - services/refund-service/src/modules/processing/routes.ts
  - services/refund-service/src/modules/processing/consumer.ts
  - services/refund-service/src/modules/processing/domain.ts
  - services/refund-service/src/modules/reconciliation/routes.ts
  - services/refund-service/src/modules/reconciliation/consumer.ts
  - services/refund-service/src/modules/reconciliation/domain.ts
  - services/refund-service/src/modules/reconciliation/schema.ts
  - services/refund-service/src/shared/cross-events.ts
  - services/refund-service/src/shared/pii-crypto.ts
  - services/refund-service/src/shared/context.ts
  - services/refund-service/migrations/0001_initial.sql
  - services/refund-service/migrations/0002_disbursement_and_approval_integrity.sql
  - services/refund-service/migrations/0004_request_number_sequence.sql
  - services/refund-service/.env.example
  - docs/specs/billing/FRS.md
  - services/finance-service/src/modules/revenue-gl/refund-consumer.ts
  - services/citizen-service/src/topics.ts
  - tests/contract/cross-service-events.no-consumer.ts
---

# Refund Service Functional Requirements

## Purpose

This document specifies what `refund-service` does today: how a refund request is raised, reviewed in two approval levels, paid out and reconciled. It is for product owners, developers and testers of the refund workflow. It separates the built behaviour from gaps and from unverified assumptions.

## Scope

In scope: the `refund-service` request, approval and disbursement lifecycle (`services/refund-service/src/topics.ts` declares the service name `refund` and the resource `request`).

Out of scope:

- Gateway payment refunds in `billing-service` and municipal receipt refunds in `revenue-service`. These are specified in `docs/specs/billing/FRS.md` (FR-BIL-009, FR-BIL-024) and are separate code paths. See "Module overview".
- Ledger posting. `refund-service` emits no finance-ledger event (see Gaps).
- The web screens. No refund-service screen was read for this draft.

Segment: the service sits in the municipal catalogue (`services/refund-service/src/shared/cross-events.ts`). Verification for other segments was not done (see Segment variations).

## Module overview

`refund-service` (port 3077, `services/refund-service/.env.example`) is a refund case manager for money already collected by another municipal service. A request carries an original transaction reference, the original amount and the amount to refund. Two approvers decide it in order, then an officer records a bank disbursement, marks it complete or failed, and reconciles it.

**Boundary with billing and revenue refunds.** There are separate refund mechanisms; they share no code or table.

| Mechanism | Owner | What it does | Source (path) |
|---|---|---|---|
| Gateway payment refund | `billing-service` | Calls the payment gateway synchronously and returns its result; publishes a best-effort audit command | `docs/specs/billing/FRS.md` (FR-BIL-009) |
| Municipal receipt refund | `revenue-service` | Maker-checker refund against a receipt, capped at the receipt; publishes `revenue.refund.processed` for a finance GL reversal | `docs/specs/billing/FRS.md` (FR-BIL-024) |
| Refund request case | `refund-service` | Refund request, two-level approval, bank disbursement and reconciliation; keeps its own tables | `services/refund-service/migrations/0001_initial.sql` |

`refund-service` does not call billing or revenue, does not validate the original transaction reference against any other service, and consumes no events (`CONSUMED_EVENTS = {}` in `services/refund-service/src/topics.ts`). Its one cross-service emission is a citizen notification (`notification.send`); its source comment states it deliberately emits no finance contract because none exists for outbound payments (`services/refund-service/src/shared/cross-events.ts`). Separately, `citizen-service` has its own `citizen.refund.*` topics and a finance GL consumer exists for `citizen.refund.approved` (`services/citizen-service/src/topics.ts`, `services/finance-service/src/modules/revenue-gl/refund-consumer.ts`); that is a further, unrelated path.

Governing BRD: ⚠ ASSUMPTION — verify. No BRD requirement ID for refunds was read, so none is cited.

## Actors & permissions

Roles are checked against a list in each route file (`requireRole` in `services/refund-service/src/shared/context.ts`). A permission-key helper exists there; whether any route calls it was not checked beyond the route files read.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `refund_user` | Create, list, read, submit and withdraw requests | Any processing or disbursement route (403 `FORBIDDEN`) | `services/refund-service/src/modules/requests/routes.ts` (`REFUND_ROLES`) |
| `refund_approver` | Review, approve, reject, return; read the approval trail and disbursements | Move money (403); approve a request they created, or a second level after a first (409 `SELF_APPROVAL_FORBIDDEN`) | `services/refund-service/src/shared/roles.ts` (`APPROVER_ROLES`), `modules/processing/routes.ts` |
| `refund_admin` | Initiate, complete, fail, reconcile and reverse disbursements; read approvals and disbursements | Approve, reject or return (403); disburse, reconcile or reverse a refund they created, approved, or (reconcile/reverse) initiated/completed, reversing also one they reconciled (409 `SEPARATION_OF_DUTIES`) | `services/refund-service/src/shared/roles.ts` (`DISBURSER_ROLES`), `modules/reconciliation/sod.ts` |
| `super_admin` | Both stages, but still bound by every distinct-actor check | Bypass a segregation check | `services/refund-service/src/shared/roles.ts` |
| Any caller without a listed role | Nothing | All routes | `services/refund-service/src/shared/context.ts` |

`refund_approver` (decides) and `refund_admin` (moves money) are separate roles; approve, disburse, reconcile and reverse must each be done by a different person (DEF-08). A completed disbursement can be reversed (`POST /v1/refund/disbursements/:id/reverse`, completed -> reversed on the disbursement and refunded -> reversed on the request). Applicant name and phone are sealed at rest and masked on read (DEF-12). A refund must reference a captured original payment (`revenue.receipt.captured` projected into `refund.original_payments`), is capped at that payment, and a payment can have only one live refund (DEF-15).

## Functional behaviours

All write routes return 202 and enqueue a command; a worker consumer applies it in one transaction (`services/refund-service/src/modules/*/routes.ts`, `.../consumer.ts`).

### FR-REF-001: Create a refund request

- **Trigger / precondition:** A caller with a refund role posts `POST /v1/refund/requests` with applicant name and phone, original service type, original transaction reference, original and refund amounts as integer strings in minor units, a reason and optional documents.
- **Main flow:**
  1. The route validates the body. Amounts must match `^[1-9]\d{0,17}$`. Reason is one of `overpayment`, `cancellation`, `deposit_return`, `duplicate_payment`, `other`.
  2. The route refuses the request if the refund amount is not greater than zero or exceeds the original amount (422 `REFUND_AMOUNT_INVALID`).
  3. The route returns 202 and enqueues `refund.request.create`.
  4. The consumer inserts the row in status `requested`, draws the request number from a sequence, and emits `refund.request.created`.
- **Alternate / error flows:** A malformed body fails validation at the route, before the consumer.
- **Postcondition:** A `refund_requests` row exists in `requested`.
- **Source (path):** `services/refund-service/src/modules/requests/routes.ts`, `services/refund-service/src/modules/requests/consumer.ts`, `services/refund-service/src/modules/requests/domain.ts`

### FR-REF-002: Submit and withdraw a request

- **Trigger / precondition:** `POST /v1/refund/requests/:id/submit` or `/withdraw` on an existing request.
- **Main flow:** The route reads the request (404 `REQUEST_NOT_FOUND`), checks the transition in the state table (422 `INVALID_STATUS`), and enqueues `refund.request.submit` or `refund.request.withdraw`. Submit moves `requested` to `under_review`; withdraw is allowed from `requested` or `under_review`.
- **Alternate / error flows:** The withdraw consumer is serialised against processing commands to stop a concurrent approval committing alongside a withdrawal (code comment "RACE-2").
- **Postcondition:** Status is `under_review` or `withdrawn`; `refund.request.submitted` or `refund.request.withdrawn` is emitted.
- **Source (path):** `services/refund-service/src/modules/requests/routes.ts`, `services/refund-service/src/modules/requests/consumer.ts`, `services/refund-service/src/modules/requests/domain.ts`

### FR-REF-003: Review a request

- **Trigger / precondition:** An approver or admin calls `POST /v1/refund/processing/review` on a request in `requested` or `under_review`.
- **Main flow:** The route enqueues `refund.request.review`; the consumer emits `refund.request.reviewed`.
- **Alternate / error flows:** Any other status gives 422 `INVALID_STATUS`.
- **Postcondition:** No status change is documented in the route. ⚠ ASSUMPTION — verify the consumer's effect in `services/refund-service/src/modules/processing/consumer.ts`.
- **Source (path):** `services/refund-service/src/modules/processing/routes.ts`

### FR-REF-004: Approve at level 1 then level 2

- **Trigger / precondition:** Request is `under_review`. An approver posts `POST /v1/refund/processing/approve` with `level` 1 or 2.
- **Main flow:**
  1. The route requires the level to be the next expected one: level 2 is refused until level 1 has an `approved` decision (422 `APPROVAL_SEQUENCE_INVALID`).
  2. The route refuses the actor if they created the request or already approved a lower level in the current round (409 `SELF_APPROVAL_FORBIDDEN`).
  3. The consumer repeats both checks under a row lock, inserts the approval row, and refuses to act unless the request is still `under_review`.
  4. After level 2 the request moves to `approved`, a citizen notification is queued and `refund.approval.approved` is emitted.
- **Alternate / error flows:** A level-1 approval alone leaves the request `under_review`. A racing pair of approvals cannot both succeed (unique index on current `approved` decisions).
- **Postcondition:** Request is `approved` only after both levels.
- **Source (path):** `services/refund-service/src/modules/processing/routes.ts`, `services/refund-service/src/modules/processing/consumer.ts`, `services/refund-service/migrations/0002_disbursement_and_approval_integrity.sql`

### FR-REF-005: Reject or return a request

- **Trigger / precondition:** Request is `under_review`. `POST /v1/refund/processing/reject` or `/return` with a mandatory non-empty `remarks` and a level.
- **Main flow:** Reject moves the request to `rejected` (terminal). Return moves it back to `requested` and supersedes earlier `approved` rows so a new review round starts. Each queues a citizen notification and emits `refund.approval.rejected` or `refund.approval.returned`.
- **Alternate / error flows:** Missing remarks fails validation; wrong status gives 422 `INVALID_STATUS`.
- **Postcondition:** `rejected` or `requested`.
- **Source (path):** `services/refund-service/src/modules/processing/routes.ts`, `services/refund-service/src/modules/processing/consumer.ts`, `services/refund-service/src/modules/requests/domain.ts`

### FR-REF-006: Initiate a disbursement

- **Trigger / precondition:** Request is `approved`, or `failed` (retry). An admin posts `POST /v1/refund/disbursements` with bank account details and `disbursedAmountMinor`.
- **Main flow:**
  1. The route refuses a request in any other status (422 `INVALID_STATUS`).
  2. The route refuses if an active (not failed) disbursement exists (409 `DISBURSEMENT_ALREADY_ACTIVE`).
  3. The route refuses an amount that is not positive or exceeds the request's refund amount (422 `DISBURSEMENT_AMOUNT_INVALID`).
  4. The route refuses with 503 `ENCRYPTION_UNAVAILABLE` if the PII key is not configured; the account number is never stored in cleartext.
  5. The consumer encrypts the account number, inserts a `refund_disbursements` row in `initiated`, and moves the request to `processing`.
- **Alternate / error flows:** If another action moved the request first, the consumer rolls back the whole disbursement. A client-supplied `enc:` account number is rejected.
- **Postcondition:** One active disbursement; request is `processing`; `refund.disbursement.initiated` is emitted.
- **Source (path):** `services/refund-service/src/modules/reconciliation/routes.ts`, `services/refund-service/src/modules/reconciliation/consumer.ts`, `services/refund-service/src/shared/pii-crypto.ts`

### FR-REF-007: Complete or fail a disbursement

- **Trigger / precondition:** Disbursement is `initiated` or `processing`. `POST /v1/refund/disbursements/:id/complete` (with `disbursementRef`) or `/fail` (with `reason`).
- **Main flow:** Complete sets the disbursement to `completed` and the request to `refunded`. Fail sets the disbursement to `failed` and the request to `failed`; a citizen notification is queued in both cases. A failed request can be disbursed again (FR-REF-006).
- **Alternate / error flows:** Complete and fail are mutually exclusive by status guards; a paid disbursement cannot flip to `failed`.
- **Postcondition:** `refunded` (terminal) or `failed`.
- **Source (path):** `services/refund-service/src/modules/reconciliation/routes.ts`, `services/refund-service/src/modules/reconciliation/consumer.ts`, `services/refund-service/src/modules/reconciliation/domain.ts`

### FR-REF-008: Reconcile a disbursement

- **Trigger / precondition:** Disbursement is `completed`. `POST /v1/refund/disbursements/:id/reconcile`.
- **Main flow:** The consumer stamps `reconciled_at` and `reconciled_by` and emits `refund.reconciliation.reconciled`.
- **Alternate / error flows:** A second call returns 409 `ALREADY_RECONCILED`.
- **Postcondition:** The disbursement carries reconciliation time and actor. Reconciliation is a manual flag; no bank statement is matched (see Gaps).
- **Source (path):** `services/refund-service/src/modules/reconciliation/routes.ts`, `services/refund-service/src/modules/reconciliation/consumer.ts`

### FR-REF-009: List and read

- **Trigger / precondition:** Any refund role: `GET /v1/refund/requests` (filter `status`, `page`, `pageSize` max 100) and `GET /v1/refund/requests/:id`. Admin roles: `GET /v1/refund/processing/approvals?requestId=` and `GET /v1/refund/disbursements/:id`.
- **Main flow:** Reads are tenant-scoped. The disbursement read returns only the last four digits of the account number.
- **Alternate / error flows:** 404 `REQUEST_NOT_FOUND` or `DISBURSEMENT_NOT_FOUND`.
- **Postcondition:** None.
- **Source (path):** `services/refund-service/src/modules/requests/routes.ts`, `services/refund-service/src/modules/reconciliation/routes.ts`, `services/refund-service/src/modules/processing/routes.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-REF-001 | Money is a PostgreSQL `bigint` in minor units and a decimal string at the API; at most 18 digits, positive, no sign or leading zero. | `services/refund-service/src/modules/requests/routes.ts`, `services/refund-service/migrations/0001_initial.sql` |
| BRL-REF-002 | Refund amount must be greater than zero and not exceed the original amount. | `services/refund-service/src/modules/requests/domain.ts` (`validateRefundAmount`) |
| BRL-REF-003 | Disbursed amount must be positive and not exceed the request's refund amount. | `services/refund-service/src/modules/reconciliation/routes.ts` |
| BRL-REF-004 | Two approval levels (1 checker, 2 authoriser), in order; level is capped at 2. | `services/refund-service/src/modules/processing/routes.ts` |
| BRL-REF-005 | Segregation of duties: the request creator cannot approve; an officer who approved level 1 cannot approve level 2 in the same round. Enforced at the route and again in the consumer under a row lock. | `services/refund-service/src/modules/processing/routes.ts`, `services/refund-service/src/modules/processing/consumer.ts` |
| BRL-REF-006 | Reject and return require remarks. | `services/refund-service/src/modules/processing/routes.ts` |
| BRL-REF-007 | At most one non-failed disbursement per request, and at most one current `approved` decision per level, both enforced by partial unique indexes. | `services/refund-service/migrations/0002_disbursement_and_approval_integrity.sql` |
| BRL-REF-008 | Request status moves only along the transition table below. | `services/refund-service/src/modules/requests/domain.ts` |
| BRL-REF-009 | Bank account number is encrypted at rest (AES-256-GCM, fail closed without key) and masked on read. | `services/refund-service/src/shared/pii-crypto.ts`, `services/refund-service/src/modules/reconciliation/routes.ts` |
| BRL-REF-010 | A disbursement is reconciled once only. | `services/refund-service/src/modules/reconciliation/routes.ts` |
| BRL-REF-011 | Bank account details are never placed in notification variables. | `services/refund-service/src/shared/cross-events.ts` |

Request status transitions (`services/refund-service/src/modules/requests/domain.ts`):

| From | To |
|---|---|
| `requested` | `under_review`, `rejected`, `withdrawn` |
| `under_review` | `approved`, `rejected`, `requested`, `withdrawn` |
| `approved` | `processing` |
| `processing` | `refunded`, `failed` |
| `failed` | `processing` |
| `rejected`, `refunded`, `withdrawn` | none |

Disbursement statuses: `initiated`, `processing`, `completed`, `failed` (`services/refund-service/src/modules/reconciliation/domain.ts`). The guards accept `processing`; no route read sets it (⚠ ASSUMPTION — verify).

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `refund.refund_requests` | `request_number` (global unique), `status`, `applicant_name`, `applicant_phone`, `original_service_type`, `original_transaction_ref`, `original_amount_minor`, `refund_amount_minor`, `refund_reason`, `documents` (jsonb), `currency` (default INR), `version` | Row-level security forced, policy on `app.tenant_id`. Applicant name and phone are plaintext columns. | `services/refund-service/migrations/0001_initial.sql` |
| `refund.refund_approvals` | `request_id`, `approval_level`, `approver_id`, `decision`, `remarks`, `decided_at` | One current `approved` row per level. | `services/refund-service/migrations/0001_initial.sql`, `0002_disbursement_and_approval_integrity.sql` |
| `refund.refund_disbursements` | `request_id`, `bank_account_details` (jsonb, account number sealed), `disbursement_ref`, `disbursed_amount_minor`, `status`, `failure_reason`, `reconciled_at`, `reconciled_by` | Many `failed` rows allowed per request. | `services/refund-service/migrations/0001_initial.sql` |
| `refund.request_number_seq` | Global sequence | Replaced a time-based suffix that could collide. A format helper exists (`REF/<tenant>/<year>/<6 digits>`); whether the consumer uses it was not read. | `services/refund-service/migrations/0004_request_number_sequence.sql`, `services/refund-service/src/modules/requests/domain.ts` |
| `_outbox.messages`, `_inbox.processed` | Transactional outbox, idempotency | Events are written in the same transaction as the change. | `services/refund-service/migrations/0001_initial.sql` |
| Events emitted | `refund.request.created`, `.submitted`, `.withdrawn`, `.reviewed`; `refund.approval.approved`, `.rejected`, `.returned`; `refund.disbursement.initiated`, `.completed`, `.failed`; `refund.reconciliation.reconciled` | Commands use matching names (`refund.request.create` and so on). | `services/refund-service/src/topics.ts` |
| Event emitted (cross-service) | `notification.send` for approved, rejected, returned, completed and failed | Citizen status message; amount, request number and decision only. | `services/refund-service/src/shared/cross-events.ts` |
| Events consumed | none | | `services/refund-service/src/topics.ts` |
| Audit | `audit.event.record` written in the consumer transactions | | `services/refund-service/src/shared/audit.ts` |

## API surface

All routes live under `/v1/refund` (`services/refund-service/src/app.ts` registers the three modules).

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/refund/requests` | Create request (202) | refund roles | `services/refund-service/src/modules/requests/routes.ts` |
| GET | `/v1/refund/requests` | List with `status`, `page`, `pageSize` | refund roles | same |
| GET | `/v1/refund/requests/:id` | Read (cached) | refund roles | same |
| POST | `/v1/refund/requests/:id/submit` | Submit | refund roles | same |
| POST | `/v1/refund/requests/:id/withdraw` | Withdraw | refund roles | same |
| POST | `/v1/refund/processing/review` | Review | admin roles | `services/refund-service/src/modules/processing/routes.ts` |
| POST | `/v1/refund/processing/approve` | Approve at a level | admin roles | same |
| POST | `/v1/refund/processing/reject` | Reject | admin roles | same |
| POST | `/v1/refund/processing/return` | Return for correction | admin roles | same |
| GET | `/v1/refund/processing/approvals` | List approvals for a request | admin roles | same |
| POST | `/v1/refund/disbursements` | Initiate disbursement | admin roles | `services/refund-service/src/modules/reconciliation/routes.ts` |
| GET | `/v1/refund/disbursements/:id` | Read (masked account) | admin roles | same |
| POST | `/v1/refund/disbursements/:id/complete` | Mark paid | admin roles | same |
| POST | `/v1/refund/disbursements/:id/fail` | Mark failed | admin roles | same |
| POST | `/v1/refund/disbursements/:id/reconcile` | Reconcile | admin roles | same |

"Refund roles" are `refund_user`, `refund_admin`, `refund_approver`, `super_admin`; "admin roles" omit `refund_user`.

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-REF-001 | Security | Every table has forced row-level security keyed on `app.tenant_id`. | `services/refund-service/tests/rls-raw.test.ts` |
| NFR-REF-002 | Security | Bank account number is encrypted with a key from `PII_ENC_KEY`; a missing key refuses the write with 503. | `services/refund-service/tests/uat-g3-disbursement-pii-ref.test.ts` |
| NFR-REF-003 | Integrity | Concurrent approve, withdraw and disburse cannot both win; a lost race rolls back. | `services/refund-service/tests/race-guard-integration.test.ts`, `services/refund-service/tests/race-lost-rollback.test.ts` |
| NFR-REF-004 | Integrity | Self-approval is blocked. | `services/refund-service/tests/self-approval-sod.test.ts` |
| NFR-REF-005 | Audit | Each state change writes an audit record and an outbox event in the same transaction. | `services/refund-service/src/shared/audit.ts`, `services/refund-service/src/shared/outbox.ts` |
| NFR-REF-006 | Performance | Single-request reads use a cache, default TTL 60 s (`CACHE_TTL`). No latency target was found: ⚠ ASSUMPTION — verify. | `services/refund-service/src/shared/infra.ts` |
| NFR-REF-007 | Availability | Writes are asynchronous (202); a consumer failure after 202 is visible only through retry or dead-letter. | `services/refund-service/src/modules/requests/routes.ts` |
| NFR-REF-008 | Accessibility, i18n | Not applicable to this API service; no web screen was read. | none |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept (municipal) | The service sits in the municipal catalogue and notifies citizens through the municipal status-notification contract. | no |
| psu, section8, msme, education | None found; not examined. | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-REF-001 | Given an original amount of 1000, when a request asks for 1001, then the answer is 422 `REFUND_AMOUNT_INVALID` | FR-REF-001 |
| AC-REF-002 | Given a valid body, when posted, then the answer is 202 and a request exists in `requested` with a unique request number | FR-REF-001 |
| AC-REF-003 | Given a `withdrawn` request, when submitted, then the answer is 422 `INVALID_STATUS` | FR-REF-002 |
| AC-REF-004 | Given a request with no level-1 approval, when level 2 is approved, then the answer is 422 `APPROVAL_SEQUENCE_INVALID` | FR-REF-004 |
| AC-REF-005 | Given the request creator holds `refund_admin`, when they approve, then the answer is 409 `SELF_APPROVAL_FORBIDDEN` | FR-REF-004 |
| AC-REF-006 | Given an officer approved level 1, when the same officer approves level 2, then the answer is 409 `SELF_APPROVAL_FORBIDDEN` | FR-REF-004 |
| AC-REF-007 | Given two different officers approve levels 1 and 2, then the request is `approved` | FR-REF-004 |
| AC-REF-008 | Given a reject with empty remarks, then validation fails | FR-REF-005 |
| AC-REF-009 | Given a request returned for correction, then it is `requested` and earlier approvals no longer count | FR-REF-005 |
| AC-REF-010 | Given an approved request with refund amount 500, when a disbursement of 501 is initiated, then 422 `DISBURSEMENT_AMOUNT_INVALID` | FR-REF-006 |
| AC-REF-011 | Given an active disbursement, when a second is initiated, then 409 `DISBURSEMENT_ALREADY_ACTIVE` | FR-REF-006 |
| AC-REF-012 | Given no PII key, when a disbursement is initiated, then 503 `ENCRYPTION_UNAVAILABLE` and nothing is stored | FR-REF-006 |
| AC-REF-013 | Given a disbursement is completed, then the request is `refunded`; given it fails, then the request is `failed` and a new disbursement may be initiated | FR-REF-007 |
| AC-REF-014 | Given a reconciled disbursement, when reconciled again, then 409 `ALREADY_RECONCILED` | FR-REF-008 |
| AC-REF-015 | Given a read of a disbursement, then the account number shows only its last four digits | FR-REF-009 |
| AC-REF-016 | Given a caller from tenant A, when reading tenant B's request, then it is not found | FR-REF-009 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| No finance posting for refund payouts. Disbursement events have no consumer found in services or packages; money leaving the treasury is not booked. | missing | `services/refund-service/src/shared/cross-events.ts`, `services/refund-service/src/topics.ts` (`CONSUMED_EVENTS = {}`) |
| Follow-ups to DEF-08/12/15: receipts captured before this change must be replayed (republish `revenue.receipt.captured`) before they can be refunded; applicant rows written before DEF-12 stay plaintext until rewritten (no backfill job); a reversal emits no event and posts nothing to finance (no outbound-payment contract exists). | open | `services/refund-service/migrations/0005_def08_def12_sod_reversal_pii.sql`, `services/refund-service/src/modules/requests/payment-consumer.ts` |
| Disbursement is bookkeeping only. No bank or payment-rail call was found; an officer records the outcome by hand. | stub | `services/refund-service/src/modules/reconciliation/routes.ts` |
| Reconciliation is a manual stamp; no bank statement match. | partial | `services/refund-service/src/modules/reconciliation/consumer.ts` |
| Approval policy is fixed at two levels with no amount thresholds or configurable chain. | partial | `services/refund-service/src/modules/processing/routes.ts` |
| No citizen-facing route; every route requires a refund staff role. | missing | `services/refund-service/src/modules/requests/routes.ts` |
| Web screens and citizen links absent: the municipal gap ledger notes refund has no citizen service key. | missing | `docs/gap-ledger/municipal.md` |
| No refund runbook; the only refund-related runbook text found is procurement EMD. | missing | `docs/runbooks/procurement.md` |
| Overlap with billing, revenue and citizen refunds is unresolved; the platform has several refund paths. | open | `docs/specs/billing/FRS.md`, `services/citizen-service/src/topics.ts` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Governing BRD requirement IDs for refunds are unknown. | Refund domain | open |
| 2 | Effect of the review command beyond emitting `refund.request.reviewed` (FR-REF-003). | Refund domain | open |
| 3 | Whether the disbursement `processing` status is ever set. | Refund domain | open |
| 4 | Whether the consumer builds request numbers in the `REF/<tenant>/<year>/<seq>` format. | Refund domain | open |
| 5 | Latency and availability targets for the service. | Platform operations | open |
| 6 | Which service should own refunds for citizen payments: refund-service, citizen-service or revenue-service. | Product owner | open |
| 7 | Whether finance should book refund disbursements, and through which contract. | Finance domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft from code read |
