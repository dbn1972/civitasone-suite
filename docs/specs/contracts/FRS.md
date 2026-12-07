---
title: "Contracts - Functional Requirements Spec"
doc_type: frs
status: draft
owner: Contracts domain
segments: [govt_dept, psu]   # ⚠ ASSUMPTION - verify: eOffice award approval, GFR-style SoD and SLA penalties read as government/PSU; contract-service has no segment switch in source, so the same code serves every tenant type
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/contract-service/src/topics.ts
  - services/contract-service/src/app.ts
  - services/contract-service/src/worker.ts
  - services/contract-service/src/modules/contracts/domain.ts
  - services/contract-service/src/modules/contracts/commands.ts
  - services/contract-service/src/modules/contracts/consumer.ts
  - services/contract-service/src/modules/contracts/eoffice-consumer.ts
  - services/contract-service/src/modules/contracts/routes.ts
  - services/contract-service/src/modules/contracts/validators.ts
  - services/contract-service/src/modules/contracts/schema.ts
  - services/contract-service/src/modules/approvals/domain.ts
  - services/contract-service/src/modules/approvals/routes.ts
  - services/contract-service/src/modules/esign/domain.ts
  - services/contract-service/src/modules/esign/routes.ts
  - services/contract-service/src/modules/esign/consumer.ts
  - services/contract-service/src/modules/obligations/domain.ts
  - services/contract-service/src/modules/obligations/consumer.ts
  - services/contract-service/src/modules/renewals/domain.ts
  - services/contract-service/src/modules/renewals/routes.ts
  - services/contract-service/src/modules/renewals/consumer.ts
  - services/contract-service/src/modules/expiry/domain.ts
  - services/contract-service/src/modules/expiry/sweeper.ts
  - services/contract-service/src/modules/expiry/consumer.ts
  - services/contract-service/src/modules/templates/domain.ts
  - services/contract-service/src/modules/clauses/domain.ts
  - services/contract-service/src/modules/versions/domain.ts
  - services/contract-service/src/modules/rate/schema.ts
  - services/contract-service/src/shared/procurement-client.ts
  - services/contract-service/migrations/0005_check_constraints_status_columns.sql
  - services/contract-service/migrations/0024_contract_status_check_resync.sql
  - services/contract-service/migrations/0023_expiry_sweep_function.sql
  - services/contract-service/tests/
  - packages/eoffice-sdk/src/contracts.ts
  - services/procurement-service/src/topics.ts
  - services/procurement-service/src/modules/vendor/scorecard-domain.ts
  - docs/runbooks/contract.md
  - docs/gap-ledger/contracts.md
  - docs/specs/procurement/FRS.md
---

# Contracts - Functional Requirements Spec

## Purpose

This spec describes what the Contracts module does today, as read from source, and where it falls short of the lifecycle a government buyer expects. It is for domain owners, product managers, testers and integration engineers. Behaviour claims cite code. Anything not built is listed under Gaps, not described as a feature.

## Scope

In scope: `services/contract-service` (HTTP API on `/v1/contract/*`, queue worker, daily expiry sweeper) covering contract records, milestones and SLA penalties, performance bonds, amendments, clause library, templates, redline versions, approval-level matrix, e-sign routing, obligations, renewals and rate contracts. It also covers its hand-offs to `procurement-service`, `estab-service` (eOffice), `notification-service` and the audit stream.

Out of scope: tender, bid evaluation and award (owned by procurement, see `docs/specs/procurement/FRS.md`); legal opinions and contract review (`legal-service`); payment against milestones (finance); the web screens under `apps/web/src/app/(app)/contracts/`, except where they show an API contract.

Segments: the service has no segment switch in source. ⚠ ASSUMPTION - verify which segments license the contracts module.

## Module overview

contract-service stores contracts a tenant has signed with a vendor and tracks them from draft to close or termination. It follows the suite pattern: HTTP commands return 202 and publish a queue message; the worker (`src/worker.ts`) applies the change in one transaction with an inbox dedupe and an outbox event (`src/modules/contracts/consumer.ts`). Reads are served straight from Postgres in the API process.

- Upstream: `procurement-service` (purchase order reference check at create, `src/shared/procurement-client.ts`); `estab-service` (eOffice award decision callback, `src/modules/contracts/eoffice-consumer.ts`).
- Downstream: `procurement-service` consumes `contract.contract.terminated` for the vendor scorecard (`services/procurement-service/src/modules/vendor/scorecard-domain.ts`); `notification-service` consumes `contract.expiry.alert` (`services/notification-service/src/topics.ts`).
- Operations: `docs/runbooks/contract.md` (see Gaps, because parts of it do not match source).
- Governing BRD: ⚠ ASSUMPTION - verify; no BRD clause is cited here because none was read for this draft.

## Actors & permissions

Roles are string checks in the route files. There is no per-record ownership check except e-sign signing (current signatory) and maker/checker on approve and terminate.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `procurement_admin`, `finance_admin`, `super_admin` | Create, submit, approve, activate, close, terminate and amend contracts; complete or mark late milestones; register and transition bonds; create rate contracts | Approve or terminate a contract they created (SoD, 403) | `services/contract-service/src/modules/contracts/routes.ts`, `.../contracts/commands.ts` |
| `audit_officer`, `procurement_officer` | Read contracts, milestones, bonds, rate contracts | Any write on contracts | `services/contract-service/src/modules/contracts/routes.ts` |
| `legal_officer`, `contract_admin` (plus the three admin roles) | Write clauses, templates, versions, obligations, renewals, approval levels, e-sign routes | Contract lifecycle commands (not in `CONTRACT_ROLES`) for `legal_officer` and `contract_admin` | `services/contract-service/src/modules/clauses/routes.ts`, `.../esign/routes.ts`, `.../obligations/routes.ts`, `.../renewals/routes.ts` |
| `finance_officer` | Read clauses, templates, obligations, renewals, approval levels, e-sign, versions, rate contracts | Read the contract list/detail (not in `READER_ROLES`); any write | `services/contract-service/src/modules/clauses/routes.ts`, `.../contracts/routes.ts` |
| Current e-sign signatory | Sign their own turn on a route | Sign for another user (signer is always the authenticated actor) | `services/contract-service/src/modules/esign/routes.ts` |
| Worker / sweeper (system actor `00000000-0000-0000-0000-000000000000`) | Publish `contract.expiry.check`; apply queued commands | n/a | `services/contract-service/src/modules/expiry/domain.ts` |

Note: `legal_officer` can write templates and clauses but cannot move a contract's lifecycle; whether that split is intended is an open question.

## Functional behaviours

### FR-CON-001: Create a contract (draft)

- **Trigger / precondition:** An admin role calls `POST /v1/contract/contracts` with contract number, vendor, title, value, dates, optional PO reference, SLA terms and milestones.
- **Main flow:**
  1. The API rejects `expiry` earlier than `startDate` (400 `VALIDATION_FAILED`).
  2. The API rejects an existing `(tenant, contractNo)` (409 `DUPLICATE_NUMBER`).
  3. If `poRef` is given, the API asks procurement-service whether the PO exists in this tenant.
  4. The API publishes `contract.contract.create` and returns 202 with the new id.
  5. The worker inserts the contract as `draft` with its milestones (`pending`), emits `contract.contract.created` and an audit event.
- **Alternate / error flows:** PO not found returns 422 `PO_NOT_FOUND`. Procurement unreachable, unlicensed or unreadable returns 503 `PO_VALIDATION_UNAVAILABLE` (fail closed, no unverified reference accepted). A duplicate that slips past the pre-check is dead-lettered as non-retryable.
- **Postcondition:** A `draft` contract with `version` 1. Value is stored in paise (bigint) with a 3-letter currency, default `INR`.
- **Source (path):** `services/contract-service/src/modules/contracts/commands.ts`, `.../contracts/consumer.ts`, `.../contracts/validators.ts`, `services/contract-service/src/shared/procurement-client.ts`

### FR-CON-002: Submit for award approval and eOffice decision

- **Trigger / precondition:** Contract is `draft`. Officer submits via `POST /v1/contract/contracts/:id/submit-approval` (the web screen raises an eOffice note with `refType="contract_award"` and calls this route).
- **Main flow:**
  1. The API checks the transition and publishes `contract.contract.submit_approval`.
  2. The worker sets status `pending_approval` and writes an audit event.
  3. When estab-service emits `contract.award.file_decided`, the contract consumer applies it: `approved` moves the contract to `approved` and emits `contract.contract.approved`; `rejected` moves it to `terminated`; `returned` only writes an audit event.
- **Alternate / error flows:** A callback for a contract not in `pending_approval` or `draft`, for another tenant, or for an unknown id is ignored. A malformed callback is dropped.
- **Postcondition:** Status `approved` (award signed), `terminated`, or unchanged.
- **Source (path):** `services/contract-service/src/modules/contracts/commands.ts`, `.../contracts/eoffice-consumer.ts`, `apps/web/src/app/(app)/contracts/[id]/page.tsx`, `packages/eoffice-sdk/src/contracts.ts`

### FR-CON-003: Approve a contract (maker/checker)

- **Trigger / precondition:** Contract is `draft` or `pending_approval`; caller is not the creator.
- **Main flow:** `POST /v1/contract/contracts/:id/approve` checks SoD (403 `SOD_VIOLATION` if caller equals creator), then the transition (409 `INVALID_TRANSITION`), then publishes `contract.contract.approve`. The worker re-checks both under a row lock, sets `approved` and emits `contract.contract.approved`.
- **Alternate / error flows:** Business-rule failures in the worker are rethrown as non-retryable so a refused command cannot apply later.
- **Postcondition:** Status `approved`.
- **Source (path):** `services/contract-service/src/modules/contracts/commands.ts`, `.../contracts/consumer.ts`, `.../contracts/domain.ts`

### FR-CON-004: Activate (execution) and close

- **Trigger / precondition:** `approved` to `active` via `POST .../activate`; `active` to `closed` via `POST .../close`. Optional note up to 500 characters.
- **Main flow:** Synchronous 409 on an illegal transition; worker re-checks under row lock, updates status and version, emits `contract.contract.activated` or `contract.contract.closed`, writes audit.
- **Alternate / error flows:** None for creator-equals-actor; activation and close have no SoD check.
- **Postcondition:** `active` contracts are the only ones the expiry sweeper alerts on and the only ones that can be amended. `closed` is terminal.
- **Source (path):** `services/contract-service/src/modules/contracts/commands.ts`, `.../contracts/consumer.ts`, `.../contracts/domain.ts`

### FR-CON-005: Terminate early

- **Trigger / precondition:** Contract is `draft`, `pending_approval`, `approved` or `active`; caller differs from creator; reason 5 to 500 characters.
- **Main flow:** SoD check (403), transition check (409), publish, worker applies `terminated` and emits `contract.contract.terminated` with reason and actor. Procurement turns this into a vendor-scorecard `sla_breach` event.
- **Postcondition:** `terminated` is terminal. Milestones can no longer be completed or marked late (409 `CONTRACT_CLOSED`).
- **Source (path):** `services/contract-service/src/modules/contracts/commands.ts`, `.../contracts/consumer.ts`, `services/procurement-service/src/modules/vendor/scorecard-domain.ts`

### FR-CON-006: Amend (vary) an active contract

- **Trigger / precondition:** Contract is `active`. `PATCH /v1/contract/contracts/:id/amend` with reason (5 to 500), `valueDelta` (integer paise, may be negative) and optional `newExpiry`.
- **Main flow:** The API returns 409 `INVALID_STATUS` otherwise, and 409 `AMENDMENT_PENDING` while another amendment is open. The request only inserts a `pending` `contract_amendments` row (contract untouched). A DIFFERENT actor approves via `POST /v1/contract/contracts/:id/amendments/:amendmentId/approve` (or rejects via `.../reject`); the worker then locks the contract, adds `valueDelta`, replaces `expiry` if given, bumps `version`, marks the row `approved` with `approvedBy`, and emits `contract.contract.amended`.
- **Alternate / error flows:** Self-approval returns 403 `SOD_VIOLATION`. The approver must hold the matrix level for the CUMULATIVE basis = original value + gross (absolute) movement of applied amendments + this one, so repeated small amendments escalate to the higher tier (403 `APPROVAL_LEVEL_INSUFFICIENT`). Migration 0025 adds `status` (pending, approved, rejected) and a one-pending-per-contract unique index.
- **Postcondition:** New value and expiry on the contract; an expiry change produces a new expiry-alert message id so the new date alerts afresh.
- **Source (path):** `services/contract-service/src/modules/contracts/commands.ts`, `.../contracts/consumer.ts`, `.../expiry/domain.ts`

### FR-CON-007: Milestones and SLA delay penalty

- **Trigger / precondition:** Contract not `closed` or `terminated`. `PATCH .../milestones/:milestoneId/complete` or `.../late` with `achievedDate` (YYYY-MM-DD).
- **Main flow:** Complete records the date with zero penalty and net payable equal to the milestone amount. Late computes delay days and whole weeks, applies `penaltyRatePct` per week capped at `maxPenaltyPct` of the milestone amount using basis-point bigint math, stores penalty and net payable, and emits `contract.milestone.completed`. Rates come from the contract's `slaTerms` JSON, defaulting to 0.5% per week and 10% cap.
- **Alternate / error flows:** A milestone already completed is a no-op. Milestone statuses allowed by the DB include `overdue` and `cancelled` but no code path sets them (see Gaps).
- **Postcondition:** Milestone `completed` or `completed_late` with `penaltyMinor` and `netPayableMinor`.
- **Source (path):** `services/contract-service/src/modules/contracts/domain.ts`, `.../contracts/consumer.ts`, `.../contracts/consumer.ts`

### FR-CON-008: Performance bonds and bank guarantees

- **Trigger / precondition:** `POST .../bonds` with type (`performance`, `bank_guarantee`, `security_deposit`), amount, issuer, reference number, valid-from and valid-to. `POST .../bonds/:bondId/transition` with `released`, `claimed` or `forfeited`.
- **Main flow:** Bond is created `held`; a held bond may move once to a terminal state. Events `contract.bond.registered` and `contract.bond.transitioned`.
- **Alternate / error flows:** Illegal bond transition raises `INVALID_BOND_TRANSITION`. ⚠ ASSUMPTION - verify whether registering a bond is blocked on a finished contract; the guard was not read.
- **Postcondition:** Bond row with status.
- **Source (path):** `services/contract-service/src/modules/contracts/domain.ts`, `.../contracts/consumer.ts`, `.../contracts/validators.ts`

### FR-CON-009: Clause library, templates and rendering

- **Trigger / precondition:** Legal or contract admin maintains clauses and templates.
- **Main flow:** Clauses have title, category, jurisdiction, body (max 50,000 chars) and up to 100 merge fields, status `active` or `archived`. Templates (`draft`, `published`, `archived`) hold up to 200 ranked clauses, each `always` or `conditional` on a metadata field with operators `eq, neq, gt, gte, lt, lte, contains, in`. `GET /v1/contract/templates/:id/render` returns the clause ids that apply to the supplied metadata, in rank order.
- **Alternate / error flows:** Limits above return domain errors. Soft delete archives; hard delete is not in the route set.
- **Postcondition:** Render returns clause selection; ⚠ ASSUMPTION - verify whether it also substitutes merge-field values or only selects clauses (domain function returns ids).
- **Source (path):** `services/contract-service/src/modules/clauses/domain.ts`, `.../templates/domain.ts`, `.../templates/routes.ts`

### FR-CON-010: Redline versions

- **Trigger / precondition:** `POST .../contracts/:id/versions` with full text content.
- **Main flow:** The worker stores a numbered version (max 100 per contract) and computes word-level insert/delete redlines against the previous version, attributed to the actor. `GET .../versions` and `.../versions/:vn/redlines` read them back.
- **Postcondition:** Immutable version history for a contract's text.
- **Source (path):** `services/contract-service/src/modules/versions/domain.ts`, `.../versions/routes.ts`

### FR-CON-011: Approval-level matrix

- **Trigger / precondition:** Admin maintains up to 5 value bands per tenant (minimum value in paise, required role, label, ordinal).
- **Main flow:** `GET /v1/contract/approval-levels/resolve` returns the highest band whose threshold is at or below a supplied contract value. Create beyond 5 returns 422 `LEVEL_LIMIT_REACHED`.
- **Alternate / error flows:** Ordinals are unique per tenant (migration 0022).
- **Postcondition:** The matrix is enforced (DEF-36): approve, activate and amendment-approve resolve the governing level and reject (403 `APPROVAL_LEVEL_INSUFFICIENT`) an actor holding neither that level's role, a higher level's role, nor `super_admin`. No levels configured, or a value below every threshold, means no requirement.
- **Source (path):** `services/contract-service/src/modules/approvals/domain.ts`, `.../approvals/routes.ts`, `.../approvals/routes.ts`

### FR-CON-012: Sequential e-sign routing

- **Trigger / precondition:** `POST /v1/contract/esign` with a contract id, owner and 1 to 10 signatories, each with sequential ordinal, unique user and a deadline of 1 to 30 days.
- **Main flow:** Route is created `in_progress`. Only the current signatory can sign (`POST .../esign/:id/sign`, signer is the authenticated actor). Each signature advances the ordinal; the last one sets the route `completed` and emits `contract.esign.completed`. `POST .../esign/:id/check-deadline` classifies the current signatory as on time, reminder (past first deadline) or escalation (past 2x); reminder sends `notification.send` to the signatory; escalation notifies the route owner, marks the signatory `overdue` and emits `contract.esign.escalated`.
- **Alternate / error flows:** Signing on a non-active route returns 422 `ROUTE_NOT_ACTIVE`; wrong signatory 422 `CANNOT_SIGN`.
- **Postcondition:** Route status and per-signatory status and timestamp. Completion does not change the contract (see Gaps).
- **Source (path):** `services/contract-service/src/modules/esign/domain.ts`, `.../esign/routes.ts`, `.../esign/consumer.ts`

### FR-CON-013: Obligations and reminders

- **Trigger / precondition:** `POST /v1/contract/obligations` with contract id, title, description, due date, owner.
- **Main flow:** Worker stores the obligation `pending` and writes reminder rows at 30, 14 and 7 days before the due date, only for dates not already past. Status moves `pending` to `in_progress`, `completed` or `overdue`; `overdue` to `completed`; `completed` is terminal.
- **Alternate / error flows:** An invalid transition is rejected in the route and ignored in the consumer.
- **Postcondition:** Obligation and reminder rows with `sent = pending`. No code sets `sent` (see Gaps).
- **Source (path):** `services/contract-service/src/modules/obligations/domain.ts`, `.../obligations/consumer.ts`, `.../obligations/schema.ts`

### FR-CON-014: Renewal tracking and expiry alerts

- **Trigger / precondition:** Two mechanisms exist. (a) A renewal record (`POST /v1/contract/renewals`) holds expiry date, advance notice days (clamped 7 to 180) and status `active`, `renewed` or `expired`; `GET .../renewals/:id` computes advance-notice and 7-day final-reminder dates. (b) The worker sweeps active contracts every 6 hours (configurable) for expiry exactly 90, 60, 30, 15, 7 or 1 day away.
- **Main flow:** The sweep calls the security-definer function `contracts.sweep_expiring_contracts`, publishes `contract.expiry.check` with a deterministic message id, and the consumer re-validates status and date in a transaction before emitting `contract.expiry.alert` plus an audit event. Marking a renewal `renewed` stores `renewedAt` and `renewedBy`.
- **Alternate / error flows:** A contract amended, closed or already past its date since the sweep emits nothing. Sweep can be disabled with `CONTRACT_EXPIRY_SWEEP_ENABLED=false`.
- **Postcondition:** One alert per contract per milestone day. Renewing does not create a new contract or extend the old one (see Gaps).
- **Source (path):** `services/contract-service/src/modules/expiry/domain.ts`, `.../expiry/sweeper.ts`, `.../expiry/consumer.ts`, `.../renewals/domain.ts`, `.../renewals/routes.ts`, `services/contract-service/migrations/0023_expiry_sweep_function.sql`

### FR-CON-015: Rate contracts

- **Trigger / precondition:** `POST /v1/contract/rate-contracts` with number, vendor, title, validity window and at least one item (code, description, unit, unit price in paise).
- **Main flow:** Stored as a separate aggregate with status default `active`; read via list and get. Event `contract.rate_contract.create` is the command topic.
- **Postcondition:** Rate contract and items. No lifecycle, expiry alert or link to the main contract table (see Gaps).
- **Source (path):** `services/contract-service/src/modules/rate/schema.ts`, `.../rate/routes.ts`, `.../rate/validators.ts`

### FR-CON-016: Read models

- **Main flow:** `GET /v1/contract/contracts` returns a capped page plus whole-tenant totals and expiry buckets (30, 60, 90 days, expired-open). `GET .../contracts/active`, `.../contracts/expiring?days=` (1 to 365), `.../contracts/:id`, milestones and bonds.
- **Source (path):** `services/contract-service/src/modules/contracts/routes.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-CON-001 | Contract states are `draft, pending_approval, approved, active, closed, terminated`. Allowed moves: draft to pending_approval, approved or terminated; pending_approval to approved, terminated or draft; approved to active or terminated; active to closed or terminated; closed and terminated are terminal. | `services/contract-service/src/modules/contracts/domain.ts` |
| BRL-CON-002 | The approver or terminator must not be the creator (maker/checker), enforced synchronously in the API and again in the worker. | `services/contract-service/src/modules/contracts/domain.ts` |
| BRL-CON-003 | Only an `active` contract can be amended. | `services/contract-service/src/modules/contracts/domain.ts` |
| BRL-CON-004 | Contract number is unique per tenant. | `services/contract-service/src/modules/contracts/commands.ts` |
| BRL-CON-005 | `expiry` must be on or after `startDate`; the database has no ordering check, so only the API enforces this. | `services/contract-service/src/modules/contracts/commands.ts` |
| BRL-CON-006 | A quoted `poRef` must resolve to a real PO in the tenant; unreachable procurement fails closed. | `services/contract-service/src/modules/contracts/commands.ts`, `services/contract-service/src/shared/procurement-client.ts` |
| BRL-CON-007 | Milestone penalty is `ceil(delay days / 7)` weeks times the weekly rate, capped, in basis points on bigint paise; defaults 0.5% per week, 10% cap, overridable in `slaTerms`. | `services/contract-service/src/modules/contracts/domain.ts`, `.../contracts/consumer.ts` |
| BRL-CON-008 | Closed or terminated contracts take no milestone changes (409 `CONTRACT_CLOSED`). | `services/contract-service/src/modules/contracts/domain.ts` |
| BRL-CON-009 | A held bond can move to released, claimed or forfeited once; those states are terminal. | `services/contract-service/src/modules/contracts/domain.ts` |
| BRL-CON-010 | Lifecycle commands lock the contract row so concurrent or duplicate commands serialise. Business-rule failures are non-retryable and go to the DLQ. | `services/contract-service/src/modules/contracts/consumer.ts` |
| BRL-CON-011 | At most 5 approval levels per tenant; at most 10 signatories per route with deadline 1 to 30 days; at most 100 versions per contract; at most 200 clauses per template. | `services/contract-service/src/modules/approvals/domain.ts`, `.../esign/domain.ts`, `.../versions/domain.ts`, `.../templates/domain.ts` |
| BRL-CON-012 | Expiry alerts fire only on exact milestone days (90, 60, 30, 15, 7, 1) and only for `active` contracts. | `services/contract-service/src/modules/expiry/domain.ts`, `.../expiry/consumer.ts` |
| BRL-CON-013 | Tenant data is isolated by row-level security; the cross-tenant outbox relay and expiry scan use a separate scanner role, required in production. | `services/contract-service/migrations/0003_rls_tenant_isolation.sql`, `.../0015_contract_scanner_role.sql`, `services/contract-service/src/worker.ts` |

## Data & events

Money is bigint minor units (paise). Every table carries tenant, audit columns and an optimistic `version`.

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `contracts.contract_contracts` | contract_no, vendor_id, po_ref, title, value_minor, currency, start_date, expiry, status, sla_terms (jsonb) | Unique (tenant, contract_no). DB status CHECK also lists `expired, renewed` and more that no code sets (see Gaps) | `services/contract-service/src/modules/contracts/schema.ts`, `.../migrations/0024_contract_status_check_resync.sql` |
| `contract_milestones` | contract_id, title, due_date, amount_minor, status, achieved_date, penalty_minor, net_payable_minor | Created with the contract | `services/contract-service/src/modules/contracts/schema.ts` |
| `contract_amendments` | amendment_no, reason, value_delta, new_expiry, approved_by | Append-only | `services/contract-service/src/modules/contracts/schema.ts` |
| `contract_performance_bonds` | bond_type, amount_minor, issuer, reference_no, valid_from, valid_to, status | `held` then terminal | `services/contract-service/src/modules/contracts/schema.ts` |
| `rate.contract_rate_contracts` / `contract_rate_items` | rc_no, vendor_id, valid_from, valid_until; item_code, unit, unit_price_minor | Standalone aggregate | `services/contract-service/src/modules/rate/schema.ts` |
| `obligations` tables | contract_id, title, due_date, status, owner_id; reminder_date, days_before, sent | `sent` never updated | `services/contract-service/src/modules/obligations/schema.ts` |
| `renewals` | contract_id, expiry_date, advance_notice_days, status, renewed_by | Separate from `contract_contracts.status` | `services/contract-service/src/modules/renewals/schema.ts` |
| `approvals` levels | min_value_paise, required_role, label, ordinal | Unique ordinal per tenant | `services/contract-service/src/modules/approvals/schema.ts` |
| `esign` routes | contract_id, signatories (jsonb), current_ordinal, status, owner_id | No signature artefact stored | `services/contract-service/src/modules/esign/schema.ts` |
| `clauses`, `templates`, `versions` | see FR-CON-009, FR-CON-010 | | `services/contract-service/src/modules/clauses/schema.ts` |
| Events emitted | `contract.contract.{created,approved,activated,closed,terminated,amended}`, `contract.milestone.completed`, `contract.bond.{registered,transitioned}`, `contract.{clause,template,obligation,renewal,approval_level,version}.*`, `contract.esign.{created,signed,completed,escalated}`, `contract.expiry.alert` | Via transactional outbox | `services/contract-service/src/topics.ts` |
| Events consumed | `contract.award.file_decided` (from estab-service eOffice) | Only inbound business event | `services/contract-service/src/topics.ts` |

Contract state diagram (from `VALID_TRANSITIONS`): draft, pending_approval, approved, active, then closed; terminated is reachable from every non-final state.

## API surface

All routes are under `/v1/contract` in `services/contract-service/src/modules/*/routes.ts`. Writes return 202 `{id, status, correlationId}`. Rate limit 300 requests per minute per actor (`src/app.ts`).

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/contracts` | Create draft | contract admin roles | `.../contracts/routes.ts` |
| POST | `/contracts/:id/submit-approval`, `/approve`, `/activate`, `/close`, `/terminate` | Lifecycle | contract admin roles; SoD on approve and terminate | `.../contracts/routes.ts` |
| PATCH | `/contracts/:id/amend` | Amend | contract admin roles | `.../contracts/routes.ts` |
| GET | `/contracts`, `/contracts/active`, `/contracts/expiring`, `/contracts/:id` | Read | readers | `.../contracts/routes.ts` |
| GET, PATCH | `/contracts/:id/milestones`, `.../:milestoneId/complete`, `.../late` | Milestones | readers / admins | `.../contracts/routes.ts` |
| GET, POST | `/contracts/:id/bonds`, `/bonds/:bondId/transition` | Bonds | readers / admins | `.../contracts/routes.ts` |
| POST, GET, PATCH, DELETE | `/clauses`, `/clauses/:id` | Clause library | legal and admin roles | `.../clauses/routes.ts` |
| POST, GET, PATCH, DELETE | `/templates`, `/templates/:id`, `/templates/:id/clauses[/:clauseId]`, GET `/templates/:id/render` | Templates | legal and admin roles | `.../templates/routes.ts` |
| POST, GET | `/contracts/:id/versions`, `/versions/:vn/redlines` | Redlines | legal and admin roles | `.../versions/routes.ts` |
| POST, GET, PATCH, DELETE | `/approval-levels`, GET `/approval-levels/resolve` | Approval matrix | legal and admin roles | `.../approvals/routes.ts` |
| POST, GET | `/esign`, `/esign/:id`, POST `/esign/:id/sign`, `/esign/:id/check-deadline` | E-sign routing | legal and admin roles; signer = actor | `.../esign/routes.ts` |
| POST, GET, PATCH | `/obligations`, `/obligations/:id` | Obligations | legal and admin roles | `.../obligations/routes.ts` |
| POST, GET, PATCH | `/renewals`, `/renewals/:id` | Renewals | legal and admin roles | `.../renewals/routes.ts` |
| POST, GET | `/rate-contracts`, `/rate-contracts/:id` | Rate contracts | contract admin roles / readers | `.../rate/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-CON-001 | Security / tenancy | Row-level security on all tables, tenant GUC per request and per message; scanner role distinct from app role in production or the worker refuses to start. | `services/contract-service/tests/rls-isolation.test.ts`, `.../worker-scanner-assert.static.test.ts` |
| NFR-CON-002 | Security | Request body limit 1 MiB; 300 requests/min per actor. | `services/contract-service/src/app.ts` |
| NFR-CON-003 | Audit | Every lifecycle change writes an `audit.event.record` outbox event with actor and correlation id. | `services/contract-service/src/modules/contracts/consumer.ts` |
| NFR-CON-004 | Integrity | Idempotent consumers (inbox dedupe) and row locks on lifecycle commands. | `services/contract-service/tests/b9-lifecycle-concurrency.test.ts` |
| NFR-CON-005 | Availability | Runbook states SLO 99.9% availability, p95 read under 300 ms, renewal alert delivery 99% or better, RPO 15 min, RTO 30 min. Not verified in code. ⚠ ASSUMPTION - verify against monitoring. | `docs/runbooks/contract.md` |
| NFR-CON-006 | Money | All amounts bigint paise; penalty uses integer basis points, no floats. | `services/contract-service/tests/milestone-penalty.domain.test.ts` |
| NFR-CON-007 | Accessibility / i18n | Not specified at service level; owned by the web screens. ⚠ ASSUMPTION - verify. | n/a |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | eOffice award approval and GFR-style SoD apply as built | no |
| psu | Same code; ⚠ ASSUMPTION - verify whether the eOffice award step is wanted | no |
| section8, msme, education | No difference in source; not assessed | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-CON-001 | Given a draft payload with expiry before start, when posted, then 400 `VALIDATION_FAILED` and nothing queued. | FR-CON-001 |
| AC-CON-002 | Given a contract number already used in the tenant, when posted, then 409 `DUPLICATE_NUMBER`. | FR-CON-001, BRL-CON-004 |
| AC-CON-003 | Given a `poRef` that procurement cannot find, when posted, then 422 `PO_NOT_FOUND`; given procurement is down, then 503 `PO_VALIDATION_UNAVAILABLE`. | FR-CON-001 |
| AC-CON-004 | Given a contract created by user A, when user A calls approve or terminate, then 403 `SOD_VIOLATION`. | FR-CON-003, FR-CON-005 |
| AC-CON-005 | Given a `draft` contract, when activate is called, then 409 `INVALID_TRANSITION`. | FR-CON-004, BRL-CON-001 |
| AC-CON-006 | Given a `pending_approval` contract, when estab emits `contract.award.file_decided` with decision approved, then status becomes `approved` and `contract.contract.approved` is emitted; with rejected, status becomes `terminated`. | FR-CON-002 |
| AC-CON-007 | Given a contract not `active`, when amend is called, then 409 `INVALID_STATUS` and no amendment row exists. | FR-CON-006 |
| AC-CON-008 | Given an active contract and a milestone 10 days late at the default SLA, when marked late, then delay is 2 weeks, penalty is 1% of the milestone amount and net payable is the remainder. | FR-CON-007 |
| AC-CON-009 | Given a terminated contract, when a milestone is completed, then 409 `CONTRACT_CLOSED`. | FR-CON-007, BRL-CON-008 |
| AC-CON-010 | Given a held bond, when released, then it cannot transition again. | FR-CON-008 |
| AC-CON-011 | Given a 3-signatory route, when the second user signs first, then 422 `CANNOT_SIGN`; when all sign in order, then route `completed` and `contract.esign.completed` is emitted. | FR-CON-012 |
| AC-CON-012 | Given an active contract expiring in exactly 30 days, when the sweep runs twice that day, then exactly one `contract.expiry.alert` is emitted. | FR-CON-014 |
| AC-CON-013 | Given a sixth approval level for a tenant, when created, then 422 `LEVEL_LIMIT_REACHED`. | FR-CON-011 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Tender award does not create or link a contract. Verified: the strings "tender" and "award" appear in contract-service only in comments about the eOffice contract-award callback; there is no tender id, bid id or award id column or field. The only procurement link is a free-text `poRef` check. Contract create takes vendor and value by hand. | missing | `services/contract-service/src/modules/contracts/validators.ts`, `.../contracts/schema.ts`, `docs/specs/procurement/FRS.md` |
| Nothing raises the `contract_award` eOffice file except the web screen; the API does not. The callback consumer exists and `contract_award` is in the decision-consumed allow-list, but a contract created through the API alone has no automatic route to `approved` other than the maker/checker approve call. | partial | `apps/web/src/app/(app)/contracts/[id]/page.tsx`, `packages/eoffice-sdk/src/contracts.ts` |
| E-sign completion does not activate or otherwise affect the contract, and activation does not require a completed route. E-sign create does not check that the contract exists or its status. No DSC, Aadhaar eSign or PKCS#7 artefact is produced or stored; the route only records who signed and when. The runbook describes DSC signing through `@civitasone/render`; no such code or dependency exists in the service. | stub | `services/contract-service/src/modules/esign/consumer.ts`, `.../esign/commands.ts`, `docs/runbooks/contract.md` |
| Obligation reminders are written (30/14/7 days) but nothing sends them or sets `sent`; there is no sweep for overdue obligations and no scheduler flips `pending` to `overdue`. | partial | `services/contract-service/src/modules/obligations/consumer.ts`, `.../obligations/schema.ts` |
| Renewal workflow: `isWithinNoticeWindow` is unused; advance-notice and final-reminder dates are computed only when one renewal record is read; no scheduled job notifies on them. Renewing sets a flag on the renewal row but does not extend the contract or create a successor. Only the 90/60/30/15/7/1-day expiry sweep alerts. The runbook's `renewal_date`, `renewal_alert_sent` columns and `/ops/renewal-sweep-now` endpoint are not in source. | partial | `services/contract-service/src/modules/renewals/domain.ts`, `.../renewals/routes.ts`, `docs/runbooks/contract.md` |
| Contracts never reach `expired`. The DB CHECK allows `expired, renewed` and other statuses, but no code writes them; an `active` contract past its expiry date stays `active` (the summary counts "expired open"). | missing | `services/contract-service/migrations/0024_contract_status_check_resync.sql`, `.../contracts/domain.ts` |
| Legal link: no contract-service code calls or consumes legal-service. `legal.contract_review.cleared` is consumed by procurement, not by contracts; there is no gate that a contract is legally cleared before approval. | missing | `services/legal-service/src/topics.ts`, `services/procurement-service/src/topics.ts` |
| Finance link: milestone `netPayableMinor` is stored and `contract.milestone.completed` is emitted, but no consumer in the services searched acts on it; the effect on payment or retention is ⚠ ASSUMPTION - verify. | partial | `services/contract-service/src/modules/contracts/consumer.ts` |
| Milestone statuses `overdue` and `cancelled` exist in the DB CHECK but no code sets them; there is no automatic late marking. | partial | `services/contract-service/migrations/0005_check_constraints_status_columns.sql:30` |
| Rate contracts have no activate, expire, amend or link to contracts or POs, and no expiry alert. | partial | `services/contract-service/src/modules/rate/routes.ts` |
| Clause and template content is linked to contracts only by redline text; creating a contract does not take a template id or generate a document, and there is no template-to-contract merge. | missing | `services/contract-service/src/modules/contracts/validators.ts`, `.../templates/routes.ts` |
| Termination has no reason stored on the contract row (carried only in the event and audit) and no cure or notice period. | partial | `services/contract-service/src/modules/contracts/consumer.ts` |
| Runbook mismatches: `esign_sessions`, `esign_records`, `approval_levels` table names, `contract.contracts` schema and several `/ops/*` endpoints in `docs/runbooks/contract.md` do not match source (source uses schemas such as `esign`, `approvals`, table `contracts.contract_contracts`). The runbook needs a correction pass. | partial | `docs/runbooks/contract.md`, `services/contract-service/src/modules/esign/schema.ts` |
| Gap ledger: `docs/gap-ledger/contracts.md` lists 18 ACTION and 5 BACKEND-VERIFY items, mostly web screens; many are marked closed provisionally and need re-confirmation. | partial | `docs/gap-ledger/contracts.md` |
| Notification of the e-sign deadline check is manual (an HTTP call per route); no scheduler invokes it. | partial | `services/contract-service/src/modules/esign/routes.ts`, `services/contract-service/src/worker.ts` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Segments that license contracts (front-matter `segments`) | Product owner | open |
| 2 | Governing BRD clauses for Contracts were not read; requirements here are derived from code | Contracts domain | open |
| 3 | Intended role split: `legal_officer` and `contract_admin` write clauses and e-sign but cannot run the lifecycle | Contracts domain | open |
| 4 | Whether bond registration is blocked on a finished contract | Contracts domain | open |
| 5 | Whether template render substitutes merge fields or only selects clauses | Contracts domain | open |
| 6 | Whether downstream finance acts on milestone net-payable or penalty events | Finance domain | open |
| 7 | Runbook SLOs and RPO/RTO figures are unverified against monitoring | Platform / SRE | open |
| 8 | Intended tender-award-to-contract design (which service owns creation, which fields carry over) | Procurement and Contracts domains | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft from source |
