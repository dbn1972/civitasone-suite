---
title: "Grants module: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Grants domain
segments: [govt_dept, section8]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/grant-service/src/app.ts
  - services/grant-service/src/topics.ts
  - services/grant-service/src/worker.ts
  - services/grant-service/src/shared/context.ts
  - services/grant-service/src/shared/licence.ts
  - services/grant-service/src/modules/scheme/routes.ts
  - services/grant-service/src/modules/scheme/validators.ts
  - services/grant-service/src/modules/scheme/domain.ts
  - services/grant-service/src/modules/scheme/consumer.ts
  - services/grant-service/src/modules/scheme/eoffice-consumer.ts
  - services/grant-service/src/modules/application/routes.ts
  - services/grant-service/src/modules/application/domain.ts
  - services/grant-service/src/modules/application/validators.ts
  - services/grant-service/src/modules/application/consumer.ts
  - services/grant-service/src/modules/disbursement/routes.ts
  - services/grant-service/src/modules/disbursement/domain.ts
  - services/grant-service/src/modules/disbursement/validators.ts
  - services/grant-service/src/modules/disbursement/consumer.ts
  - services/grant-service/src/modules/disbursement/eoffice-consumer.ts
  - services/grant-service/src/modules/utilisation/routes.ts
  - services/grant-service/src/modules/utilisation/consumer.ts
  - services/grant-service/src/modules/utilisation/repo.ts
  - services/grant-service/src/modules/uc-validation/routes.ts
  - services/grant-service/src/modules/beneficiary/routes.ts
  - services/grant-service/src/modules/beneficiary/domain.ts
  - services/grant-service/src/modules/integration/consumer.ts
  - services/grant-service/src/modules/dashboard/routes.ts
  - services/grant-service/migrations/0001_init.sql
  - services/grant-service/migrations/0003_hardening.sql
  - services/grant-service/migrations/0004_milestone_installment_link.sql
  - services/grant-service/migrations/0005_rls_tenant_isolation.sql
  - services/grant-service/migrations/0008_check_constraints_status_columns.sql
  - services/finance-service/src/topics.ts
  - services/finance-service/src/modules/integrations/consumer.ts
  - services/finance-service/src/modules/grants/domain.ts
  - services/finance-service/src/modules/grants/reconciler.ts
  - services/finance-service/src/modules/grants/routes.ts
  - services/finance-service/src/modules/gl/funds.ts
  - services/identity-service/src/modules/sync/feeder.ts
  - services/analytics-service/src/topics.ts
  - docs/runbooks/grant.md
  - docs/gap-ledger/grants.md
---

# Grants module: Functional Requirements Specification

## Purpose

This spec states what the Grants module (`grant-service`) does today, how it is gated, and what is not built. Product owners, QA and implementers read it to write tests and plan work. Behaviour claims cite code. Anything not found in code sits under Gaps or is marked "⚠ ASSUMPTION — verify".

## Scope

In scope: the outbound grants-in-aid / subsidy lifecycle run by `services/grant-service` (port default 3019, `services/grant-service/src/index.ts`): scheme setup, grantee (beneficiary) master, application, scoring and sanction, installment scheduling, disbursement, utilisation certificates (UC), compliance reporting, and the grant dashboard.

Related but separate: the finance-side grants-in-aid register (`services/finance-service/src/modules/grants/`, routes `/v1/finance/grants*`) which records grants *received* and posts them to the GL by fund. It is referenced here only as an integration neighbour, and its own behaviour belongs in the Finance FRS (`docs/specs/finance/FRS.md`).

Out of scope: web UI behaviour (`apps/web/.../grants`), covered by `docs/gap-ledger/grants.md`; PFMS adapter internals (`@civitasone/gov-adapters`).

## Module overview

`grant-service` is a Fastify API plus a queue worker (`src/app.ts`, `src/worker.ts`). Writes follow the platform CQRS pattern: a route validates, then publishes a command and returns an accepted response; a consumer in the worker applies it in a transaction with an outbox event (`src/modules/*/commands.ts`, `src/modules/*/consumer.ts`). Postgres schemas are `scheme`, `application`, `disbursement`, `utilisation`, `beneficiary` with FORCE row-level security per tenant (`migrations/0001_init.sql`, `migrations/0005_rls_tenant_isolation.sql`). Money is bigint minor units (paise) throughout (`migrations/0001_init.sql`, `*_minor` columns). Operations guidance: `docs/runbooks/grant.md`.

Downstream: finance-service (EFT payout, UC reconciliation), notification, identity-service sync feeder, analytics-service. Upstream: eOffice (via estab-service) decisions, project-service milestones, finance payment confirmation.

## Actors & permissions

Role strings are as written in code. The identity role catalogue was not re-derived here.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `grant_officer`, `grant_admin`, `super_admin` | Create/update/close schemes and criteria; submit, assign reviewer, approve, reject, withdraw applications; manage grantees; schedule and release installments; submit UCs and compliance reports; reveal grantee name; dashboard | Approve or score an application they submitted; validate a UC they submitted | `modules/scheme/routes.ts`, `modules/application/routes.ts`, `modules/beneficiary/routes.ts`, `modules/dashboard/routes.ts`, `modules/application/consumer.ts`, `modules/uc-validation/routes.ts` |
| `grant_reviewer` | Score applications; read applications | Approve, reject, withdraw, assign reviewer | `modules/application/routes.ts` |
| `finance_officer` | Read schemes; create installments, release, reconcile PFMS, submit UCs; read installments, releases, UCs | Create schemes, approve applications | `modules/scheme/routes.ts`, `modules/disbursement/routes.ts`, `modules/utilisation/routes.ts` |
| `finance_admin` | Validate a UC (only) | Other grant routes | `modules/uc-validation/routes.ts` |
| `audit_officer`, `grant_viewer` | Read-only (`grant_viewer` on schemes only) | Any write | `modules/scheme/routes.ts`, `modules/application/routes.ts` |

All paths above are relative to `services/grant-service/src/`. Each route calls `requireRole` (`shared/context.ts`). Whether `grant_*` roles are seeded in identity-service was not verified: ⚠ ASSUMPTION — verify.

## Functional behaviours

### FR-GRANT-001: Create and maintain a grant scheme

- **Trigger / precondition:** Caller holds a scheme role (`grant_officer`, `grant_admin`, `super_admin`).
- **Main flow:**
  1. `POST /v1/grants/schemes` validates code (1-32), name, `budgetMinor`, `maxAmountMinor`, optional `minAmountMinor`, open/close dates, `reportingFrequencyDays`, closed-list `sector`, description.
  2. The command is published; the consumer inserts the scheme with status `active` and emits `grant.scheme.created`.
  3. `PATCH /v1/grants/schemes/:id` updates mutable fields (at least one required); `POST /v1/grants/schemes/:id/criteria` adds an eligibility criterion (`age`, `income`, `category`, `geography`).
- **Alternate / error flows:** Update or close on a closed/completed scheme returns 409 `SCHEME_CLOSED` / `ALREADY_CLOSED`; unknown id returns 404; scheme code is unique per tenant (`UNIQUE (tenant_id, code)`).
- **Postcondition:** Scheme row exists with `disbursed_minor = 0`; audit and outbox events written.
- **Source (path):** `services/grant-service/src/modules/scheme/routes.ts`, `validators.ts`, `consumer.ts`, `migrations/0001_init.sql`

### FR-GRANT-002: Close a scheme

- **Trigger / precondition:** Scheme is not already closed or completed.
- **Main flow:** `PATCH /v1/grants/schemes/:id/close` with optional reason; consumer sets status `closed`, emits `grant.scheme.closed`.
- **Alternate / error flows:** 409 `ALREADY_CLOSED`.
- **Postcondition:** Scheme closed; installment release is blocked for closed or suspended schemes (see BRL-GRANT-008).
- **Source (path):** `services/grant-service/src/modules/scheme/routes.ts`, `modules/scheme/consumer.ts`, `modules/disbursement/domain.ts`

### FR-GRANT-003: Register a grantee

- **Trigger / precondition:** Grant maker role.
- **Main flow:**
  1. `POST /v1/grants/beneficiaries` creates a grantee (type `individual`, `institution`, `society`, `mission`; optional age, category, geography, annual income).
  2. `POST .../:id/bank` links a bank account (last 4 digits, 11-char IFSC); `POST .../:id/aadhaar` seeds Aadhaar as last-4 plus HMAC token.
  3. A grantee code is allocated from a per-tenant counter (`migrations/0016_grantee_code.sql`).
- **Alternate / error flows:** Aadhaar must be exactly 12 digits; if the HMAC key is not configured the write fails closed.
- **Postcondition:** Grantee row; raw Aadhaar is never stored or queued.
- **Source (path):** `services/grant-service/src/modules/beneficiary/routes.ts`, `validators.ts`, `domain.ts`, `consumer.ts`

### FR-GRANT-004: Submit an application with eligibility check

- **Trigger / precondition:** Grant maker role; scheme and grantee exist.
- **Main flow:**
  1. `POST /v1/grants/schemes/:id/applications` with grantee id, purpose (10-2000 chars), requested amount, currency.
  2. Consumer loads scheme criteria and, if any exist, evaluates age, income ceiling, category and geography against the grantee profile.
  3. If eligible, a gapless sanction/grant number is allocated per tenant per Indian financial year (April start) and the application is stored as `submitted`.
- **Alternate / error flows:** Ineligible: no application row; `grant.application.rejected` is emitted with reason `eligibility_failed: ...` and an audit failure is recorded.
- **Postcondition:** Application `submitted`, `submitted_by` recorded.
- **Source (path):** `services/grant-service/src/modules/application/consumer.ts`, `modules/scheme/domain.ts`, `migrations/0003_hardening.sql`

### FR-GRANT-005: Assign reviewer and score

- **Trigger / precondition:** Application is `submitted` or `under_review`.
- **Main flow:** `PATCH .../assign-reviewer` (maker roles) records the reviewer; `PATCH .../score` (reviewer or maker roles) appends technical and financial scores (0-100) and a recommendation. The first score moves `submitted` to `under_review`; further scores append.
- **Alternate / error flows:** A scorer or assigned reviewer equal to the submitter is refused (SoD, BRL-GRANT-002); other statuses return 409 `INVALID_STATE`.
- **Postcondition:** `grant_scores` rows; application `under_review`.
- **Source (path):** `services/grant-service/src/modules/application/routes.ts`, `commands.ts`, `consumer.ts`, `domain.ts`

### FR-GRANT-006: Sanction (approve) or reject an application

- **Trigger / precondition:** Application is `under_review`; maker role.
- **Main flow:** `PATCH .../approve` with approved amount and a reason of at least 10 characters. Consumer sets `approved`, stores `approved_by`/`approved_at`, emits `grant.application.approved` and a notification to the grantee. `PATCH .../reject` (reason at least 10 chars) sets `rejected` and emits `grant.application.rejected`.
- **Alternate / error flows:** Approver equal to submitter: no approval, SoD violation event. Reject from a status other than `under_review`: 422 `INVALID_TRANSITION`. `PATCH .../withdraw` (reason at least 5 chars) is allowed from `draft` or `submitted`.
- **Postcondition:** Approved applications are eligible for installment scheduling.
- **Source (path):** `services/grant-service/src/modules/application/routes.ts`, `consumer.ts`, `domain.ts`

### FR-GRANT-007: Schedule installments

- **Trigger / precondition:** Application is `approved` with approved amount above zero.
- **Main flow:** `POST /v1/grants/applications/:id/installments` with a list of installments (number, amount, optional condition and due date); consumer inserts `pending` installments.
- **Alternate / error flows:** Any other application state returns 422 `APPLICATION_NOT_APPROVED`.
- **Postcondition:** Installments `pending`.
- **Source (path):** `services/grant-service/src/modules/disbursement/routes.ts`, `consumer.ts`, `validators.ts`

### FR-GRANT-008: Release an installment (disburse)

- **Trigger / precondition:** Installment `pending`; maker or finance role.
- **Main flow:**
  1. `POST /v1/grants/installments/:id/disburse` with mode (`PFMS`, `DBT`, `cheque`, `RTGS`; default `PFMS`), optional grantee bank reference, audit reason, optional `requireApproval`.
  2. Consumer runs the gates in BRL-GRANT-003 to 008 in order, reserves scheme budget atomically, writes a disbursement and a PFMS record.
  3. Ungated: emits `finance.payment.eft.initiate` and marks the installment `disbursed`. Gated (`requireApproval=true`): holds as `pending_approval`; see FR-GRANT-009.
  4. Finance's `finance.payment.made` outcome completes or fails the disbursement; failure retries up to 3, then terminal failure refunds the budget reservation and re-opens the installment.
- **Alternate / error flows:** Each gate failure emits an audited rejection event and no EFT. Real PFMS mode without a resolvable full account fails with a non-retryable error (see Gaps).
- **Postcondition:** `grant.disbursement.completed` or `grant.disbursement.failed` emitted; grantee notified of the outcome.
- **Source (path):** `services/grant-service/src/modules/disbursement/routes.ts`, `consumer.ts`, `domain.ts`

### FR-GRANT-009: Approval-gated disbursement via eOffice

- **Trigger / precondition:** Disbursement held in `pending_approval`.
- **Main flow:** `POST /v1/grants/disbursements/:id/submit-approval` marks it submitted to eOffice; the decision returns on `grant.disbursement.file_decided`. Approved: the single EFT is emitted (guarded by `eft_emitted`) and status becomes `initiated`. Rejected: reserved budget is released if never paid. Returned: no change.
- **Alternate / error flows:** Malformed callback is dropped.
- **Postcondition:** Payment happens only after approval.
- **Source (path):** `services/grant-service/src/modules/disbursement/routes.ts`, `modules/disbursement/eoffice-consumer.ts`

### FR-GRANT-010: Reconcile PFMS

- **Trigger / precondition:** Maker or finance role holds a PFMS result batch.
- **Main flow:** `POST /v1/grants/pfms/reconcile` with records (txn id, `completed` or `failed`); consumer updates matching disbursements and emits completed/failed events. Unknown or already-final records are ignored with an audit entry.
- **Source (path):** `services/grant-service/src/modules/disbursement/routes.ts`, `consumer.ts`

### FR-GRANT-011: Milestone-gated release

- **Trigger / precondition:** `project.milestone.completed` received for a milestone that has linked installments.
- **Main flow:** Consumer finds releasable installments linked by `milestone_id`, and issues `grant.disbursement.initiate` (mode `PFMS`) for each, so every release gate still runs. Redelivery is idempotent.
- **Source (path):** `services/grant-service/src/modules/integration/consumer.ts`, `migrations/0004_milestone_installment_link.sql` (but see Gaps: no API sets `milestone_id`)

### FR-GRANT-012: Submit, validate and track utilisation certificates

- **Trigger / precondition:** Maker or finance role; application has disbursements.
- **Main flow:**
  1. `POST /v1/grants/applications/:id/uc` with period, installment number, released and utilised amounts. Consumer rejects (emits `grant.uc.expenditure_exceeds`) if utilised exceeds total disbursed; otherwise stores an immutable UC with `validation_status=pending` and variance (released minus utilised), and emits `grant.uc.submitted`.
  2. `POST /v1/grants/utilization-certs/:id/validate` with `validated` or `rejected` and remarks by a different user than the submitter; the consumer persists a validation row and flips the UC status.
  3. `POST /v1/grants/applications/:id/compliance` files an `interim`, `final` or `audit` compliance report.
- **Alternate / error flows:** Submitter validating own UC: 403 `SOD_VIOLATION` at the route and a `grant.uc.sod_violation` event in the consumer.
- **Postcondition:** A `validated` UC for tranche N unlocks release of tranche N+1.
- **Source (path):** `services/grant-service/src/modules/utilisation/routes.ts`, `consumer.ts`, `modules/uc-validation/routes.ts`

### FR-GRANT-013: Read models and dashboard

- **Main flow:** Reads exist for schemes, criteria, applications, sanctioned grants, installments, releases, UCs, grantees, plus `GET /v1/grants/dashboard` (maker roles). Natural-person grantee names are masked in lists; `POST /v1/grants/pii/reveal` returns the clear name only with a reason of at least 10 characters, queuing the audit record first.
- **Source (path):** `services/grant-service/src/modules/dashboard/routes.ts`, `modules/beneficiary/routes.ts`, `modules/beneficiary/domain.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-GRANT-001 | Application states: `draft` to `submitted` or `withdrawn`; `submitted` to `under_review` or `withdrawn`; `under_review` to `approved` or `rejected`; approved, rejected and withdrawn are terminal. | `services/grant-service/src/modules/application/domain.ts` |
| BRL-GRANT-002 | Separation of duties: submitter cannot score, approve or assign a reviewer for the same application; UC validator cannot be the UC submitter. | `modules/application/consumer.ts`, `modules/application/domain.ts`, `modules/uc-validation/routes.ts` |
| BRL-GRANT-003 | An installment is paid at most once: a `disbursed` installment, or one with an active (pending, in-flight or completed) disbursement, is rejected as duplicate. Failed or cancelled disbursements do not block re-release. | `modules/disbursement/consumer.ts` |
| BRL-GRANT-004 | Total disbursed must not exceed the approved amount (application row is locked FOR UPDATE). | `modules/disbursement/domain.ts`, `consumer.ts` |
| BRL-GRANT-005 | Tranches release in order: an earlier pending installment blocks a later one (`OUT_OF_SEQUENCE`). | `modules/disbursement/consumer.ts` |
| BRL-GRANT-006 | UC gate: installment N (N above 1) requires a UC for tranche N-1 with `validation_status = validated`. Tranche 1 is exempt. | `modules/utilisation/repo.ts`, `modules/disbursement/consumer.ts` |
| BRL-GRANT-007 | Scheme budget envelope: release atomically reserves `disbursed_minor + amount <= budget_minor`, else `grant.scheme.budget_exceeded` and no EFT. A terminally failed payout returns the reservation. | `modules/disbursement/consumer.ts` |
| BRL-GRANT-008 | Release is blocked while the scheme is `suspended` or `closed`, or the application is withdrawn, rejected, cancelled or suspended. | `modules/disbursement/domain.ts` |
| BRL-GRANT-009 | UC utilised amount cannot exceed total disbursed for the application. | `modules/utilisation/consumer.ts`, `modules/utilisation/domain.ts` |
| BRL-GRANT-010 | Eligibility criteria supported: age min/max, income ceiling, category list, geography list. Unsupported criterion keys are not accepted. | `modules/scheme/validators.ts`, `modules/scheme/domain.ts` |
| BRL-GRANT-011 | Sanction numbers are gapless per tenant per financial year. | `migrations/0003_hardening.sql`, `modules/application/consumer.ts` |
| BRL-GRANT-012 | Raw Aadhaar is never persisted; only last 4 digits and a keyed HMAC token. Clear grantee name is revealed only through the audited reveal route. | `modules/beneficiary/domain.ts`, `modules/beneficiary/routes.ts` |
| BRL-GRANT-013 | Approval-before-payment option: with `requireApproval`, the EFT is emitted only after the eOffice approval, at most once (`eft_emitted`). | `modules/disbursement/validators.ts`, `eoffice-consumer.ts` |
| BRL-GRANT-014 | Compliance monitoring flags approved applications whose reporting is overdue; default cadence 90 days. | `modules/dashboard/queries.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `scheme.grant_schemes` | code, budget_minor, disbursed_minor, min/max_amount_minor, status, open/close_at, sector | Status CHECK: draft, active, closed, suspended | `migrations/0001_init.sql`, `0008_...sql` |
| `scheme.grant_eligibility_criteria` | criterion_key, min/max, allowed_values | | `migrations/0001_init.sql` |
| `application.grant_applications` | grant_no, scheme_id, beneficiary_id, amount_requested/approved_minor, status, submitted_by, approved_by | Status CHECK matches BRL-GRANT-001 | `migrations/0001_init.sql`, `0003_hardening.sql` |
| `application.grant_scores`, `grant_app_documents`, `grant_sanction_counters` | scores, reviewer_ref; FY counter | | `migrations/0001_init.sql`, `0003_hardening.sql` |
| `disbursement.grant_installments` | installment_no, amount_minor, status (pending, disbursed), due_date, milestone_id | | `migrations/0001_init.sql`, `0004_...sql`, `0008_...sql` |
| `disbursement.grant_disbursements`, `grant_pfms_records` | mode, pfms_txn_id, status, retry_count, eft_emitted | | `modules/disbursement/schema.ts` |
| `utilisation.grant_uc_statements`, `grant_uc_validations`, `grant_compliance_reports`, `grant_audit_paras` | period, installment_no, released/utilised/variance_minor, validation_status, is_immutable | `grant_audit_paras` has no route in this service (see Gaps) | `migrations/0001_init.sql`, `0003_hardening.sql` |
| `beneficiary.grant_beneficiaries`, `grant_bank_accounts`, `grant_aadhaar_links` | type, category, age, income, masked account, aadhaar token | | `migrations/0001_init.sql` |
| Emitted | `grant.scheme.{created,updated,closed}`, `grant.application.{approved,rejected,withdrawn}`, `grant.disbursement.{completed,failed,exceeds_approved,uc_gate_blocked}`, `grant.scheme.budget_exceeded`, `grant.uc.{submitted,validated,rejected,expenditure_exceeds,sod_violation}`, `grant.beneficiary.created` | Plus notification and audit topics | `services/grant-service/src/topics.ts` |
| Consumed | `finance.payment.made`, `project.milestone.completed`, `grant.disbursement.file_decided`, `grant.scheme.file_decided` | | `services/grant-service/src/topics.ts` |
| Cross-service | `finance.payment.eft.initiate` (to finance); `grant.uc.submitted` (finance reconciles, emits UC reconciled); `grant.disbursement.completed` (analytics, identity sync feeder); scheme/application/beneficiary events (identity sync feeder) | | `modules/disbursement/consumer.ts`, `services/finance-service/src/modules/integrations/consumer.ts`, `services/analytics-service/src/topics.ts`, `services/identity-service/src/modules/sync/feeder.ts` |

## API surface

Paths relative to `services/grant-service/src/modules/`. Writes return an accepted response and complete asynchronously.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/grants/schemes` | Create scheme | scheme roles | `scheme/routes.ts` |
| PATCH | `/v1/grants/schemes/:id`, `/:id/close` | Update, close | scheme roles | `scheme/routes.ts` |
| POST, GET | `/v1/grants/schemes/:id/criteria` | Add, list criteria | scheme roles / readers | `scheme/routes.ts` |
| GET | `/v1/grants/schemes`, `/:id` | List, read | readers | `scheme/routes.ts` |
| POST | `/v1/grants/schemes/:id/applications` | Submit application | maker roles | `application/routes.ts` |
| PATCH | `/v1/grants/applications/:id/{score,approve,reject,withdraw,assign-reviewer}` | Appraisal and sanction | reviewer / maker | `application/routes.ts` |
| GET | `/v1/grants/applications`, `/:id`, `/v1/grants/grants`, `/grants/:id` | Read | readers | `application/routes.ts` |
| POST | `/v1/grants/applications/:id/installments` | Schedule | maker + finance_officer | `disbursement/routes.ts` |
| POST | `/v1/grants/installments/:id/disburse`, `/v1/grants/disbursements/:id/submit-approval`, `/v1/grants/pfms/reconcile` | Release, approval, reconcile | maker + finance_officer | `disbursement/routes.ts` |
| GET | `/v1/grants/installments`, `/:id`, `/v1/grants/releases` | Read | readers | `disbursement/routes.ts` |
| POST | `/v1/grants/applications/:id/uc`, `/:id/compliance` | UC, compliance report | maker + finance_officer | `utilisation/routes.ts` |
| GET | `/v1/grants/applications/:id/uc`, `/utilization-certs`, `/utilization-certs/:id` | Read UCs | readers | `utilisation/routes.ts` |
| POST, GET | `/v1/grants/utilization-certs/:id/validate`, `/validation-status` | Validate UC | grant_officer, grant_admin, finance_admin, super_admin | `uc-validation/routes.ts` |
| POST | `/v1/grants/beneficiaries`, `/:id/bank`, `/:id/aadhaar`, `/v1/grants/pii/reveal` | Grantee master, PII reveal | maker roles | `beneficiary/routes.ts` |
| GET | `/v1/grants/beneficiaries`, `/:id`, `/v1/grants/grantees`, `/grantees/:id` | Read | readers | `beneficiary/routes.ts` |
| GET | `/v1/grants/dashboard` | Dashboard | maker roles | `dashboard/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-GRANT-001 | security | Tenant isolation by FORCE row-level security plus a per-request tenant GUC hook. | `migrations/0005_rls_tenant_isolation.sql`, `src/app.ts`; vitest suite `services/grant-service/tests` |
| NFR-GRANT-002 | security | Per-user rate limit 300 requests/minute; 1 MiB body cap. | `src/app.ts` |
| NFR-GRANT-003 | audit | Every mutation emits an audit event via the outbox; reveal audits before returning the value. | `modules/*/consumer.ts`, `modules/beneficiary/routes.ts` |
| NFR-GRANT-004 | availability | Runbook SLO: 99.9% availability, p95 read below 300 ms, zero double-disbursement, zero UC gate bypass. Stated in the runbook, not measured by this spec. | `docs/runbooks/grant.md` |
| NFR-GRANT-005 | integrity | Money as bigint paise; idempotent consumers via processed-message markers; budget reservation atomic. | `modules/disbursement/consumer.ts` |
| NFR-GRANT-006 | privacy | DPDP: Aadhaar tokenised, natural-person names masked in lists. | `modules/beneficiary/domain.ts` |
| NFR-GRANT-007 | accessibility, i18n | Not addressed in this service; UI concerns tracked in the gap ledger. ⚠ ASSUMPTION — verify | `docs/gap-ledger/grants.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline: PFMS/DBT modes, UC gate, eOffice approval, sanction number per Indian FY. | Code reviewed; not run per segment. |
| section8 | `grant-service` has no tenant-type or segment branching, and no FCRA, 12A or 80G handling (searched `src` and `migrations`: no matches). The Section 8 grants-in-aid and FCRA fund logic lives in finance-service (`modules/grants`, `gl/funds.ts`, fund `fcra` flag and the `FUND_FCRA_BOUNDARY` transfer rule), and it records grants received, not grants disbursed by this module. | No: no Section 8 behaviour in grant-service. |
| psu, msme, education | No segment-specific behaviour found; usage not verified. | No |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-GRANT-001 | Given an officer, when a scheme is created with valid fields, then it is stored `active` and `grant.scheme.created` is emitted; a duplicate code in the tenant is refused. | FR-GRANT-001 |
| AC-GRANT-002 | Given a closed scheme, when update or close is requested, then 409 is returned. | FR-GRANT-001, FR-GRANT-002 |
| AC-GRANT-003 | Given a scheme with an income ceiling, when a grantee above it applies, then no application is stored and a rejected event with `eligibility_failed` is emitted. | FR-GRANT-004 |
| AC-GRANT-004 | Given an application submitted by user A, when A scores or approves it, then the action is refused and an SoD event is emitted. | FR-GRANT-005, FR-GRANT-006 |
| AC-GRANT-005 | Given an application not `under_review`, when reject is requested, then 422 `INVALID_TRANSITION`. | FR-GRANT-006 |
| AC-GRANT-006 | Given an unapproved application, when installments are scheduled, then 422 `APPLICATION_NOT_APPROVED`. | FR-GRANT-007 |
| AC-GRANT-007 | Given installment 2 with no validated UC for tranche 1, when released, then a UC gate-blocked event is emitted and no EFT. | FR-GRANT-008, FR-GRANT-012 |
| AC-GRANT-008 | Given a release that would exceed the scheme budget, when released, then `grant.scheme.budget_exceeded` is emitted and no EFT or reservation remains. | FR-GRANT-008 |
| AC-GRANT-009 | Given a released installment, when release is repeated, then a duplicate event is emitted and exactly one EFT exists. | FR-GRANT-008 |
| AC-GRANT-010 | Given `requireApproval`, when the eOffice decision is approved, then exactly one EFT is emitted; when rejected, the budget reservation is released. | FR-GRANT-009 |
| AC-GRANT-011 | Given a UC with utilised above total disbursed, when submitted, then no UC row is stored and an expenditure-exceeds event is emitted. | FR-GRANT-012 |
| AC-GRANT-012 | Given a UC submitted by user A, when A validates it, then 403 `SOD_VIOLATION`. | FR-GRANT-012 |
| AC-GRANT-013 | Given a milestone completion event delivered twice, when processed, then each linked installment is released once. | FR-GRANT-011 |
| AC-GRANT-014 | Given a natural-person grantee, when listed, then the name is masked; when revealed with a reason under 10 characters, then validation fails. | FR-GRANT-013 |

Existing test files that exercise these behaviours live under `services/grant-service/tests/` (for example `f3-p0-uc-validation-cqrs.test.ts`, `disbursement-approval.test.ts`, `b4-reviewer-ref-sod.test.ts`, `b4-grantee-pii-reveal.test.ts`). Mapping each AC to a specific test was not done.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| FCRA, 12A, 80G handling in grant-service (foreign-contribution flag on scheme or grantee, FCRA account separation, donor-restricted use) | missing | No matches in `services/grant-service/src` or `migrations`; FCRA exists only as a fund flag in `services/finance-service/src/modules/gl/funds.ts` |
| Fund-accounting link from disbursement to finance GL by fund | missing in grant-service | Release emits `finance.payment.eft.initiate` with no fund id (`modules/disbursement/consumer.ts`); finance fund postings use its own grant register (`services/finance-service/src/modules/grants/domain.ts`) |
| Scheme approval via eOffice | partial / inconsistent | `modules/scheme/eoffice-consumer.ts` expects status `pending_approval` and writes `approved`/`rejected`, but the scheme status CHECK allows only draft, active, closed, suspended (`migrations/0008_check_constraints_status_columns.sql`), nothing in grant-service sets `pending_approval`, and create sets `active` (`modules/scheme/consumer.ts`) |
| Scheme `suspended` state | no setter found | Status allowed by CHECK and read by release gate, but no route or consumer sets it |
| Scheme `completed` state | referenced only | `modules/scheme/routes.ts` checks `completed`, not in the CHECK |
| Scheme open/close window and status not enforced at application submit | not found | `modules/application/commands.ts` and `consumer.ts` do not load the scheme; the close route comment says it rejects further applications |
| Approved amount not checked against requested amount or scheme min/max | not found | `modules/application/consumer.ts` (approve) |
| Milestone linkage cannot be created through the API | missing | `createInstallmentsBody` has no milestone field (`modules/disbursement/validators.ts`); `milestone_id` is read only by `modules/disbursement/repo.ts` and `integration/consumer.ts` |
| Live PFMS submission | blocked by design | Real mode throws non-retryable `PFMS_FULL_ACCOUNT_UNAVAILABLE`; only masked account held (`modules/disbursement/consumer.ts`); mock txn id otherwise |
| `finance.payment.made` handler consumes `outcome` and ids only; payment-mode `DBT`, `cheque`, `RTGS` produce a synthetic txn id with no separate rail logic | partial | `modules/disbursement/consumer.ts` |
| Audit paras (`grant_audit_paras`) | table only | In `migrations/0001_init.sql`; no route or consumer in grant-service |
| Closure of a grant (final UC, closing balance, refund of unspent) | missing | No closure route or state; application states end at `approved` (`modules/application/domain.ts`); `completed` is only an input to `effectiveGrantStatus` |
| Citizen/CRM applicant portal and application documents | missing | `grant_app_documents` table exists with no route; no CRM integration found (`grep` of `src`); notification only (`modules/application/consumer.ts`) |
| `grant.uc.submitted` payload lacks `disbursementId` that finance expects as optional | partial | `modules/utilisation/consumer.ts`; `services/finance-service/src/modules/integrations/consumer.ts`; finance only re-emits a reconciled event, no ledger match found |
| Eligibility criteria limited to four keys | by design | `modules/scheme/validators.ts` |
| Ledger status | provisional | `docs/gap-ledger/grants.md` shows every item ticked closed (86 entries); the ledger itself marks results as model-verified, not human-reviewed |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Role names (`grant_officer`, `grant_reviewer`, `grant_viewer` etc.) are seeded in identity-service; not verified. ⚠ ASSUMPTION — verify | Identity domain | open |
| 2 | Section 8 tenants use grant-service for grants they make, versus only the finance grants register for grants they receive. Intended scope not found in a BRD. ⚠ ASSUMPTION — verify | Product owner | open |
| 3 | Scheme eOffice approval is intended to gate activation; the state machine mismatch needs a design decision. | Grants domain | open |
| 4 | Whether UC-gate-blocked and other rejection events (for example `grant.disbursement.rejected`) surface to the user as errors, since the release API returns accepted before the gate runs. | Grants domain | open |
| 5 | NFR figures in the runbook SLO are targets; no measured evidence cited. ⚠ ASSUMPTION — verify | SRE | open |
| 6 | Governing BRD for grants not located; requirement IDs are not traced. | Business analyst | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft grounded in grant-service source and finance integration points |
