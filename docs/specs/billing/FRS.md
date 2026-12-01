---
title: "Billing module: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Billing domain
segments: [govt_dept, psu, section8, msme]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/billing-service/src/app.ts
  - services/billing-service/src/topics.ts
  - services/billing-service/src/shared/context.ts
  - services/billing-service/src/shared/money.ts
  - services/billing-service/src/modules/plans/domain.ts
  - services/billing-service/src/modules/plans/routes.ts
  - services/billing-service/src/modules/subscriptions/domain.ts
  - services/billing-service/src/modules/subscriptions/routes.ts
  - services/billing-service/src/modules/subscriptions/consumer.ts
  - services/billing-service/src/modules/usage/routes.ts
  - services/billing-service/src/modules/invoices/domain.ts
  - services/billing-service/src/modules/invoices/commands.ts
  - services/billing-service/src/modules/invoices/routes.ts
  - services/billing-service/src/modules/invoices/consumer.ts
  - services/billing-service/src/modules/invoice-ops/domain.ts
  - services/billing-service/src/modules/invoice-ops/routes.ts
  - services/billing-service/src/modules/invoice-ops/sweep.ts
  - services/billing-service/src/modules/payments/routes.ts
  - services/billing-service/src/modules/payments/checkout-routes.ts
  - services/billing-service/src/modules/payments/consumer.ts
  - services/billing-service/src/modules/payments/dunning.ts
  - services/billing-service/src/modules/gateways/routes.ts
  - services/billing-service/src/modules/gateways/index.ts
  - services/billing-service/src/modules/einvoice/nic-client.ts
  - services/billing-service/src/modules/einvoice/routes.ts
  - services/billing-service/src/modules/gstn/adapter.ts
  - services/billing-service/src/modules/gstn/prepare.ts
  - services/billing-service/src/modules/gstn/routes.ts
  - services/billing-service/src/modules/proration/domain.ts
  - services/billing-service/src/modules/revenue/domain.ts
  - services/billing-service/src/modules/revenue/commands.ts
  - services/billing-service/src/modules/revenue/consumer.ts
  - services/billing-service/src/modules/revenue/routes.ts
  - services/billing-service/migrations/0009_check_constraints_status_columns.sql
  - services/billing-service/migrations/0014_revenue_recognition.sql
  - services/billing-service/migrations/0019_offline_payments_settings_reminders.sql
  - services/billing-service/migrations/0022_gst_invoice_series.sql
  - services/revenue-service/src/app.ts
  - services/revenue-service/src/topics.ts
  - services/revenue-service/src/modules/rate-engine/domain.ts
  - services/revenue-service/src/modules/rate-engine/routes.ts
  - services/revenue-service/src/modules/rate-config/routes.ts
  - services/revenue-service/src/modules/assessment/domain.ts
  - services/revenue-service/src/modules/assessment/routes.ts
  - services/revenue-service/src/modules/billing/routes.ts
  - services/revenue-service/src/modules/collection/domain.ts
  - services/revenue-service/src/modules/collection/routes.ts
  - services/revenue-service/src/modules/arrears/domain.ts
  - services/revenue-service/src/modules/arrears/routes.ts
  - services/revenue-service/src/modules/arrears/recovery-notice.ts
  - services/revenue-service/src/modules/bbps/domain.ts
  - services/revenue-service/src/modules/bbps/routes.ts
  - services/revenue-service/src/modules/trade-license/domain.ts
  - services/revenue-service/src/modules/trade-license/routes.ts
  - services/revenue-service/src/modules/analytics/routes.ts
  - services/revenue-service/migrations/0001_init.sql
  - services/revenue-service/migrations/0012_receipt_idempotency.sql
  - services/revenue-service/migrations/0015_adjustment_maker_checker.sql
  - services/finance-service/src/modules/revenue-billing/consumer.ts
  - docs/runbooks/billing.md
  - docs/gap-ledger/billing.md
---

# Billing module: Functional Requirements Specification

## Purpose

This document specifies what the Billing module does today, as built in `services/billing-service` and `services/revenue-service`. It is written for billing and revenue product owners, QA engineers, auditors and developers who extend the module. It records behaviour that the source proves. Where the source shows a missing, mocked or unwired capability, the Gaps section records it instead of describing an intended behaviour. The Finance FRS (`docs/specs/finance/FRS.md`) deliberately excludes billing; this document fills that gap.

## Scope

"Billing" in CivitasOne is two bounded contexts with different customers. Read them as two halves:

| Half | Service (db) | Who is billed | What it does |
|---|---|---|---|
| Platform billing (SaaS) | `billing-service` (`civitas_billing`, port 3023 per `docs/runbooks/billing.md`) | A CivitasOne tenant (the office or organisation) | Plans, subscriptions, usage, tax invoices with GST, gateway and offline payments, dunning, e-invoice, GSTN return preparation, revenue recognition |
| Municipal revenue | `revenue-service` | An assessee (a property or water connection) of a local body | Rate engine, assessment and demand, bill generation, receipts, refunds, adjustments, arrears, waivers, write-offs, recovery, BBPS, trade licences, analytics |

In scope: the routes, consumers, schedulers, tables and events of those two services, and their hand-off events to `finance-service`.

Out of scope: general ledger posting rules and bank reconciliation (see `docs/specs/finance/FRS.md`), the web screens (`apps/web`), citizen portal payments outside `revenue-service`, and the CRM and legal modules except where an event crosses the boundary. The service `refund-service` also reacts to revenue events (`services/refund-service/src/shared/cross-events.ts`) and is not specified here.

Segments: ⚠ ASSUMPTION — verify. Neither service reads a segment key. The front-matter lists the four segments that can use billing in principle; the platform half is segment-agnostic and the municipal half is relevant to local bodies (`govt_dept`). No segment-specific branching was found in the source.

## Module overview

`billing-service` is a Fastify service with modules `plans`, `subscriptions`, `usage`, `invoices`, `invoice-ops`, `payments`, `gateways`, `einvoice`, `gstn`, `proration`, `revenue` and `churn` (`services/billing-service/src/app.ts`). Writes follow the suite pattern: the route validates with zod, publishes a command, answers 202, and a consumer applies it in a transaction with an inbox de-duplication check and an outbox event. `revenue-service` registers `rateEngineRoutes`, `rateConfigRoutes`, `assesseeRoutes`, `assessmentRoutes`, `billingRoutes`, `collectionRoutes`, `arrearsRoutes`, `bbpsRoutes`, `analyticsRoutes` and `tradeLicenseRoutes` (`services/revenue-service/src/app.ts`).

Downstream: `finance-service` consumes `revenue.receipt.captured`, `revenue.refund.processed`, `billing.invoice.issued` and `billing.invoice.paid` and posts journals (`services/finance-service/src/modules/revenue-billing/consumer.ts`). Upstream: `revenue-service` consumes `finance.bank_statement.reconciled` (`services/revenue-service/src/topics.ts`); `billing-service` consumes `ml.prediction.churn_risk_high` (`docs/runbooks/billing.md`). Governing BRD: ⚠ ASSUMPTION — verify. `docs/product/CIVITASONE-MASTER-BRD.md` was not read for this draft, so no requirement IDs are cited. The revenue-service topic file cites requirement IDs SVC-131 to SVC-139 (`services/revenue-service/src/topics.ts`).

## Actors & permissions

Roles below are copied from the role arrays in each routes file. A role check is `requireRole` against the token roles (`services/billing-service/src/shared/context.ts`).

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `super_admin`, `platform_admin` (platform staff) | Create, issue, cancel and settle platform invoices; decide invoice approvals; create plans and subscriptions; record usage; record offline payments and decide them; change billing settings and reminder days | Generate or create an invoice for a tenant other than their own token tenant (403) | `services/billing-service/src/modules/invoices/routes.ts:31-100`, `services/billing-service/src/modules/invoice-ops/routes.ts:23` |
| `billing_admin` (tenant side) | Read invoices, payments, subscriptions, tenant plan overview, settings and reminders; initiate gateway payments, capture, refund; request e-invoice IRN | Any invoice-ops write (offline payment, settings, reminders): those are platform staff only | `services/billing-service/src/modules/invoice-ops/routes.ts:20-23`, `services/billing-service/src/modules/gateways/routes.ts:28` |
| `tenant_admin` | As `billing_admin`; the only tenant role that may start checkout and verify a payment (with `super_admin`, `platform_admin`) | | `services/billing-service/src/shared/context.ts:40`, `services/billing-service/src/modules/payments/checkout-routes.ts:21` |
| `finance_officer`, `finance_admin` | Read and create revenue-recognition ledgers; prepare and file GSTN returns; (`finance_officer` only) gateway payments | Invoice approvals | `services/billing-service/src/modules/revenue/routes.ts:9`, `services/billing-service/src/modules/gstn/routes.ts:31`, `services/billing-service/src/modules/gateways/routes.ts:28` |
| `revenue_admin` | All revenue-service routes; proposes rate-configuration changes; approves rate-config and sets the notice period | | `services/revenue-service/src/modules/rate-config/routes.ts:12-16`, `services/revenue-service/src/modules/arrears/recovery-notice.ts:84` |
| `revenue_officer` | Assessees, bills, receipts, refunds, adjustments, arrears, BBPS, rate-config read | Propose rate-config (proposers are `revenue_admin`, `super_admin`) | `services/revenue-service/src/modules/collection/routes.ts:18`, `services/revenue-service/src/modules/rate-config/routes.ts:16` |
| `revenue_collector` | Assessments and trade licences only | Collection, refunds, arrears routes (not in their role arrays) | `services/revenue-service/src/modules/assessment/routes.ts:18`, `services/revenue-service/src/modules/trade-license/routes.ts:21` |
| `revenue_analyst` | Analytics reads and forecast runs | Everything outside analytics | `services/revenue-service/src/modules/analytics/routes.ts:17-18` |
| Maker and checker (any role above) | A checker must differ from the maker on refunds, adjustments, write-offs, waivers, instalment plans, recovery referrals, remissions and rate-config; the route answers 409 `MAKER_CHECKER_VIOLATION` | Approve their own request | `services/revenue-service/src/modules/rate-engine/domain.ts:330`, `services/revenue-service/src/modules/collection/routes.ts:120-135` |

Webhook routes (`/v1/billing/webhooks/*`) are public and authenticated by the gateway signature, not by a role (`services/billing-service/src/modules/payments/checkout-routes.ts:133`, `services/billing-service/src/modules/gateways/routes.ts:268`).

## Functional behaviours

### Platform billing (`billing-service`)

### FR-BIL-001: Plans and tenant subscription

- **Trigger / precondition:** Platform staff create a plan; a tenant is subscribed.
- **Main flow:**
  1. Create a plan with a price in paise, currency, `govtExempt` flag and a billing interval of `monthly`, `quarterly` or `yearly` (`POST /v1/billing/plans`).
  2. Create a subscription for a tenant, then activate or cancel it (`POST /v1/billing/subscriptions`, `PATCH .../activate`, `PATCH .../cancel`).
  3. A new subscription starts as a trial of 30 days (`TRIAL_DAYS`).
  4. The plan list shows a price per month by integer division of price by the interval length.
- **Alternate / error flows:** Subscription status is constrained to `trial`, `active`, `past_due`, `cancelled`, `suspended`. Non-readers get 403.
- **Postcondition:** Subscription row and a `billing.subscription.updated` event for churn scoring.
- **Source (path):** `services/billing-service/src/modules/plans/domain.ts:1-15`, `services/billing-service/src/modules/subscriptions/domain.ts:2`, `services/billing-service/migrations/0009_check_constraints_status_columns.sql:15`, `services/billing-service/src/topics.ts`

### FR-BIL-002: Usage metering

- **Trigger / precondition:** A usage event is recorded for a tenant (`POST /v1/billing/usage`).
- **Main flow:** The event is stored, then aggregated per period; `GET /v1/billing/tenants/:id/usage` and `GET /v1/billing/metering` read it.
- **Postcondition:** Aggregates feed the legacy invoice generator (FR-BIL-003).
- **Source (path):** `services/billing-service/src/modules/usage/routes.ts`

### FR-BIL-003: Draft invoice creation and generation

- **Trigger / precondition:** Platform staff call `POST /v1/billing/invoices` (explicit line items) or the legacy `POST /v1/billing/invoices/generate` (plan times usage).
- **Main flow:**
  1. The route requires platform staff and refuses a `tenantId` other than the token tenant (403).
  2. It refuses a second invoice for the same tenant and month (409 `INVOICE_PERIOD_EXISTS`).
  3. Totals are computed in paise from lines of kind `line`, `tax` and `charge`; total = subtotal + tax + charges.
  4. The command is published and answered 202; the consumer inserts a `draft` invoice.
- **Alternate / error flows:** A plan with `govtExempt` true makes the generator skip billing (`shouldSkipInvoiceGeneration`). Idempotency uses `idempotentId(ctx)` so a double submit does not create a second draft.
- **Postcondition:** Invoice in `draft`.
- **Source (path):** `services/billing-service/src/modules/invoices/routes.ts:25-50`, `services/billing-service/src/modules/invoices/commands.ts`, `services/billing-service/src/modules/invoices/domain.ts:1-60`

### FR-BIL-004: Issue and cancel with maker-checker

- **Trigger / precondition:** Platform staff request issue (`PATCH /v1/billing/invoices/:id/issue`) or cancel (`PATCH .../cancel`, reason required) of an invoice.
- **Main flow:**
  1. Issue is refused with 422 when the bill charges tax but has no supplier GSTIN or its CGST/SGST/IGST split does not add up (`assertGstIssuable`).
  2. At or above the approval threshold (`BILLING_APPROVAL_THRESHOLD_MINOR`, default 10000000 paise, that is Rs 1,00,000) the request creates an approval row; a different person decides it (`PATCH .../approvals/:approvalId`).
  3. On execution the issuing transaction allocates the sequential tax-invoice number, flips status to `issued`, and publishes `billing.invoice.issued`.
- **Alternate / error flows:** Only a `draft` can be issued (`INVOICE_NOT_ISSUABLE`); a `paid` or `cancelled` bill cannot be cancelled (`INVOICE_NOT_CANCELLABLE`). Self-approval is refused in the consumer. Below the threshold the request executes without an approver. ⚠ ASSUMPTION — verify the below-threshold path in `services/billing-service/src/modules/invoices/consumer.ts`; only the threshold function was read in full.
- **Postcondition:** Numbered invoice; `billing.invoice.issued` or `billing.invoice.cancelled` emitted.
- **Source (path):** `services/billing-service/src/modules/invoices/routes.ts:51-90`, `services/billing-service/src/modules/invoices/domain.ts:25-36`, `services/billing-service/src/modules/invoices/consumer.ts:225-245`

### FR-BIL-005: Invoice numbering and PDF

- **Trigger / precondition:** An invoice is issued; a reader asks for the PDF.
- **Main flow:** The number is `INV-<FY>-<6-digit sequence>` per supplier GSTIN series and Indian financial year (April to March, in IST), at most 16 characters (CGST Rule 46). `GET /v1/billing/invoices/:id/pdf` renders for statuses `issued`, `partially_paid`, `paid`, `overdue`.
- **Alternate / error flows:** A sequence beyond the 16-character limit raises `INVOICE_SERIES_EXHAUSTED`. An invoice with no supplier GSTIN uses the series `UNREGISTERED`.
- **Source (path):** `services/billing-service/src/modules/invoices/domain.ts:215-245`, `services/billing-service/src/modules/invoices/routes.ts:20`, `services/billing-service/migrations/0022_gst_invoice_series.sql`

### FR-BIL-006: Collect payment by gateway

- **Trigger / precondition:** A tenant admin starts checkout, or billing staff initiate a payment.
- **Main flow:**
  1. `POST /v1/billing/checkout` creates a gateway order; `POST /v1/billing/payments/verify` verifies the client signature.
  2. The gateway calls back `POST /v1/billing/webhooks/razorpay` (and `.../payu`, `.../ccavenue`). The signature is checked on the raw body; the message id is derived from the provider event id so a retried delivery is a no-op.
  3. The consumer records a payment with a receipt number, applies it to the invoice (`partially_paid` then `paid`) and emits `billing.payment.received`, and `billing.invoice.paid` on full settlement.
- **Alternate / error flows:** A missing signature is 400; an invalid one is 401. An unconfigured gateway answers 503 `WEBHOOK_NOT_CONFIGURED`. A payment may not exceed the outstanding balance (`OVERPAYMENT`), and a bill must be `issued` or `partially_paid` (`INVOICE_NOT_PAYABLE`).
- **Postcondition:** Payment row and updated invoice; finance receives `billing.invoice.paid`.
- **Source (path):** `services/billing-service/src/modules/payments/checkout-routes.ts:19-175`, `services/billing-service/src/modules/gateways/routes.ts:56-184`, `services/billing-service/src/modules/invoices/domain.ts:93-140`

### FR-BIL-007: Offline payment with approval

- **Trigger / precondition:** Platform staff record an NEFT, RTGS, cheque or DD payment against an invoice that is `issued`, `partially_paid` or `overdue`.
- **Main flow:** The request is validated (reference format per mode, paid-on date not future and not before the invoice date, amount equal to the full outstanding), checked for a duplicate reference and for an existing pending request, then published; a decision route approves or rejects it.
- **Alternate / error flows:** 409 `DUPLICATE_REFERENCE`, 409 `PENDING_EXISTS`, 409 `INVOICE_NOT_PAYABLE`, 422 on a format, date or amount problem. Partial offline payments are not supported.
- **Source (path):** `services/billing-service/src/modules/invoice-ops/routes.ts:42-105`, `services/billing-service/src/modules/invoice-ops/domain.ts`

### FR-BIL-008: Billing settings and overdue reminders

- **Trigger / precondition:** Platform staff set `reminder_overdue_days`, or send a reminder.
- **Main flow:** A scheduled sweep (default every 3,600,000 ms, `BILLING_REMINDER_SWEEP_MS`) finds tenants with reminders on, lists invoices issued at least N days ago with a balance, resolves tenant-admin recipients and queues a reminder command per invoice. A manual reminder is rate-limited to one per 24 hours per invoice and a scheduled one to one per 7 days.
- **Alternate / error flows:** A settings change can itself go through a maker-checker request (`POST /v1/billing/settings/maker-checker` and its decision route). If no recipients are found the sweep sends nothing and retries on the next run.
- **Source (path):** `services/billing-service/src/modules/invoice-ops/sweep.ts`, `services/billing-service/src/modules/invoice-ops/routes.ts:108-185`, `services/billing-service/src/modules/invoice-ops/domain.ts:57-58`

### FR-BIL-009: Refund a gateway payment

- **Trigger / precondition:** Billing staff call `POST /v1/billing/payments/:id/refund` with an optional partial amount in paise.
- **Main flow:** The gateway refund is called synchronously and its result is returned; a `billing.payment.refund` command is published best-effort for audit.
- **Alternate / error flows:** The audit publish failure is swallowed.
- **Source (path):** `services/billing-service/src/modules/gateways/routes.ts:223-266`

### FR-BIL-010: Dunning (retry and suspend)

- **Trigger / precondition:** An active subscription has an invoice issued more than 15 days ago and still unpaid (`OVERDUE_GRACE_DAYS`).
- **Main flow:** `evaluateOverdueSubscriptions` creates attempt 1 (status `retrying`, next retry in 3 days) and publishes `billing.dunning.retry`; later runs add attempts up to 3; after attempt 3 it marks `exhausted` and publishes `billing.dunning.exhausted`. A subscriber suspends the subscription and emits `billing.subscription.suspended`.
- **Alternate / error flows:** See Gaps: the evaluator has no caller and the retry handler does not charge.
- **Source (path):** `services/billing-service/src/modules/payments/dunning.ts`, `services/billing-service/src/modules/payments/consumer.ts:175-210`, `services/billing-service/src/modules/subscriptions/consumer.ts:50-70`

### FR-BIL-011: E-invoice (IRN)

- **Trigger / precondition:** Billing staff call `POST /v1/billing/invoices/:id/generate-irn`, `.../cancel-irn`, or `GET .../einvoice`.
- **Main flow:** The NIC client generates or cancels an IRN. Request states are `pending`, `generated`, `failed`, `cancelled`.
- **Alternate / error flows:** By default `EINVOICE_MODE` is `mock` and returns a deterministic fake IRN and QR (see Gaps).
- **Source (path):** `services/billing-service/src/modules/einvoice/nic-client.ts:1-50,121-145`, `services/billing-service/src/modules/einvoice/routes.ts`

### FR-BIL-012: GSTN return preparation and filing

- **Trigger / precondition:** Finance staff call `GET /v1/billing/gstn/returns/prepare`, then `POST /v1/billing/gstn/returns`.
- **Main flow:** Preparation counts invoices in `issued`, `partially_paid`, `paid` and `overdue` whose issue instant falls in the month in IST; draft, cancelled and waived are excluded; taxable value is total minus tax. Filing history is stored in `billing_gstn_returns`; status and GSTIN verification are read-only routes.
- **Alternate / error flows:** The adapter is off unless `GSTN_ENABLED` is exactly `true`.
- **Source (path):** `services/billing-service/src/modules/gstn/prepare.ts:1-20`, `services/billing-service/src/modules/gstn/routes.ts:169-370`, `services/billing-service/src/modules/gstn/adapter.ts:71-74`

### FR-BIL-013: Revenue recognition ledger

- **Trigger / precondition:** Finance staff create a ledger for a subscription (`POST /v1/billing/revenue/ledgers`).
- **Main flow:** The route computes service-period days (minimum 1) and publishes the command; the consumer inserts a ledger with `recognized = 0`, `deferred = total` and status `active`. Accrual uses straight-line daily amounts in paise, the remainder landing on the last day, so the daily amounts always sum to the total. `recognized + deferred = total` is the stated invariant.
- **Source (path):** `services/billing-service/src/modules/revenue/domain.ts`, `services/billing-service/src/modules/revenue/routes.ts:15-60`, `services/billing-service/src/modules/revenue/consumer.ts:15-62`

### FR-BIL-014: Proration on plan change

- **Trigger / precondition:** A mid-cycle plan change.
- **Main flow:** `prorationCredit` and `prorationCharge` give `daysRemaining x price / totalDays` with bigint floor division, as separate credit and charge lines.
- **Alternate / error flows:** See Gaps: no caller was found.
- **Source (path):** `services/billing-service/src/modules/proration/domain.ts`

### Municipal revenue (`revenue-service`)

### FR-BIL-020: Rate engine and rate-configuration approval

- **Trigger / precondition:** Rate heads, slabs, penalty rules and rebate rules are defined; changes are proposed.
- **Main flow:** Rate heads (`property_tax`, `water`, `sewerage` and others) carry slabs of type `flat`, `band` or `ad_valorem`. The compute function returns principal, rebate, penalty, interest and net in bigint paise and the result is snapshot-stored so a past bill re-derives exactly. Penalty interest is `simple` or `compound` at an annual rate in basis points, with grace days, an optional month cap and a rounding mode of `round_half_up`, `floor` or `ceil`. Rate changes go through proposals: `revenue_admin` or `super_admin` proposes; a distinct `revenue_admin` or `finance_admin` approves.
- **Alternate / error flows:** A non-approver role gets `APPROVER_ROLE_REQUIRED`.
- **Source (path):** `services/revenue-service/src/modules/rate-engine/domain.ts:1-70,319-340`, `services/revenue-service/src/modules/rate-config/routes.ts:35-95`

### FR-BIL-021: Assessee, assessment and demand

- **Trigger / precondition:** An assessee of type `property` or `water_connection` is created; an assessment is raised for a rate head and financial year.
- **Main flow:** An assessment produces a demand and a `demand` entry in the demand-collection-balance (DCB) ledger, and publishes `revenue.demand.raised`. A revision is allowed only on an `active` assessment. Remission is maker-checker.
- **Alternate / error flows:** One bill per assessment (unique migration `0013_bill_assessment_unique.sql`).
- **Source (path):** `services/revenue-service/src/modules/assessment/routes.ts:22-115`, `services/revenue-service/src/modules/assessment/domain.ts`, `services/revenue-service/src/topics.ts`

### FR-BIL-022: Bill generation

- **Trigger / precondition:** `POST /v1/revenue/bills/generate` with an assessment id.
- **Main flow:** A bill is generated from the demand snapshot and `revenue.bill.generated` is published. Bills are listed per assessee.
- **Source (path):** `services/revenue-service/src/modules/billing/routes.ts:30-50`, `services/revenue-service/src/topics.ts`

### FR-BIL-023: Receipts and collection

- **Trigger / precondition:** A receipt is taken on a demand over channel `online`, `counter`, `cheque`, `dd` or `pos` (single or batch).
- **Main flow:** The amount must be positive and not exceed the demand balance. A receipt number follows `RCT-<FY>-<8-digit sequence>`. The receipt writes a `collection` DCB entry and publishes `revenue.receipt.captured`. Receipt idempotency is enforced in the database (`0012_receipt_idempotency.sql`).
- **Alternate / error flows:** `INVALID_AMOUNT`, `OVERPAYMENT`. Advance payment is not supported; the message points to a "credit mechanism" (see Gaps).
- **Source (path):** `services/revenue-service/src/modules/collection/domain.ts:34-52,100-115`, `services/revenue-service/src/modules/collection/routes.ts:39-60`

### FR-BIL-024: Refunds and adjustments (credit notes equivalent)

- **Trigger / precondition:** A maker raises a refund against a receipt, or an adjustment that moves principal from one demand to another.
- **Main flow:** A refund may not exceed its receipt; a checker decides, and the checker differs from the maker (409 `MAKER_CHECKER_VIOLATION`; 409 `REFUND_NOT_PENDING` if already decided). An approved refund publishes `revenue.refund.processed` and raises the balance again. An adjustment has two legs (debit on the source demand, credit on the target) and may move only principal; penalty and interest stay with their demand (`ADJUSTMENT_EXCEEDS_MOVABLE`). It publishes `revenue.adjustment.applied`.
- **Alternate / error flows:** `SAME_DEMAND`, `ADJUSTMENT_EXCEEDS_BALANCE`, `REFUND_EXCEEDS_RECEIPT`.
- **Source (path):** `services/revenue-service/src/modules/collection/domain.ts:54-100`, `services/revenue-service/src/modules/collection/routes.ts:59-250`, `services/revenue-service/src/modules/assessment/domain.ts:25-50`

### FR-BIL-025: Arrears, instalments, waivers, write-offs, recovery

- **Trigger / precondition:** An assessee has outstanding arrears.
- **Main flow:**
  1. Instalment plan: 2 to 36 monthly instalments, the last absorbing the rounding remainder; a checker approves.
  2. Waiver: forgives penalty, interest or both, never principal, capped at the chosen component; maker-checker.
  3. Write-off: bound to one demand and capped at its live balance; maker-checker; publishes `revenue.write_off.applied`.
  4. Demand notice: recorded with a notice period (tenant default 15 days, `DEFAULT_NOTICE_PERIOD_DAYS`, set by `revenue_admin` or `finance_admin`).
  5. Recovery referral: needs outstanding arrears and a served, lapsed notice; checker approves; publishes `revenue.recovery.referred` for legal-service case creation.
- **Alternate / error flows:** `INVALID_COUNT`, `WAIVER_EXCEEDS_CAP`, `WRITEOFF_EXCEEDS_DEMAND_BALANCE` (422), `NO_OVERDUE_ARREARS`.
- **Source (path):** `services/revenue-service/src/modules/arrears/domain.ts`, `services/revenue-service/src/modules/arrears/routes.ts:55-400`, `services/revenue-service/src/modules/arrears/recovery-notice.ts:81-106`

### FR-BIL-026: BBPS and trade licences

- **Trigger / precondition:** A BBPS fetch-bill or pay-bill request; a trade licence is issued, renewed, cancelled or paid.
- **Main flow:** Fetch-bill returns the assessee's outstanding from the DCB and fails with `NO_OUTSTANDING` at zero. A licence payment may not push the fee paid past the assessed fee (`OVERPAYMENT`).
- **Alternate / error flows:** The BBPS live path is gated by `BBPS_ENABLED`; without it the stub path returns structured errors (see Gaps).
- **Source (path):** `services/revenue-service/src/modules/bbps/domain.ts:1-60`, `services/revenue-service/src/modules/trade-license/domain.ts`

### FR-BIL-027: Revenue analytics

- **Trigger / precondition:** A reader opens a dashboard.
- **Main flow:** Trends, collection efficiency, arrears ageing, defaulters, collection report and dashboard are read routes; the forecast run is a POST restricted to `revenue_admin`, `revenue_analyst`, `finance_admin`, `super_admin`, `tenant_admin`.
- **Source (path):** `services/revenue-service/src/modules/analytics/routes.ts:17-195`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-BIL-001 | Money is integer paise held as bigint in domain code, serialised as strings in events and API; no floating point. Gateway JSON emits bigint as exact integer literals. | `services/billing-service/src/shared/money.ts`, `services/billing-service/src/modules/revenue/domain.ts:1-10` |
| BRL-BIL-002 | Invoice total = subtotal + tax lines + charge lines. Outstanding = total minus paid, floored at zero; a cancelled invoice owes nothing. | `services/billing-service/src/modules/invoices/domain.ts:60-95` |
| BRL-BIL-003 | Payment must be positive and within outstanding; `paid` when paid is at least total, else `partially_paid`. | `services/billing-service/src/modules/invoices/domain.ts:96-140` |
| BRL-BIL-004 | GSTIN format is the 15-character pattern; HSN/SAC is 4, 6 or 8 digits. | `services/billing-service/src/modules/invoices/domain.ts:143-144` |
| BRL-BIL-005 | Intra-state supply (supplier GSTIN state equals place of supply) is CGST + SGST in equal halves with IGST zero; an odd paisa goes to SGST (CGST rounded down). Inter-state is IGST only. CGST + SGST + IGST must equal the tax lines. | `services/billing-service/src/modules/invoices/domain.ts:166-205` |
| BRL-BIL-006 | A bill that charges tax needs a supplier GSTIN (own, else `BILLING_SUPPLIER_GSTIN`); an unregistered supplier cannot charge GST. | `services/billing-service/src/modules/invoices/domain.ts:207-232` |
| BRL-BIL-007 | Issue or cancel at or above the approval threshold needs a different approver (default Rs 1,00,000). | `services/billing-service/src/modules/invoices/domain.ts:35-46` |
| BRL-BIL-008 | Invoice number is `INV-<FY>-<seq>`, at most 16 characters, financial year April to March in IST. | `services/billing-service/src/modules/invoices/domain.ts:215-245` |
| BRL-BIL-009 | Proration and recognition use bigint floor division; the recognition remainder goes to the last day. | `services/billing-service/src/modules/proration/domain.ts`, `services/billing-service/src/modules/revenue/domain.ts:25-45` |
| BRL-BIL-010 | Offline payments are full-outstanding only; references are normalised (upper case, no spaces) and unique per tenant and mode; NEFT is 16 characters, RTGS 22, cheque 6 digits, DD 6 to 12 digits. | `services/billing-service/src/modules/invoice-ops/domain.ts:1-50` |
| BRL-BIL-011 | Dunning allows at most 3 attempts, 3 days apart, after a 15-day overdue grace. | `services/billing-service/src/modules/payments/dunning.ts:27-30` |
| BRL-BIL-012 | Rate-engine interest uses a configured rounding mode and a month cap; results are snapshotted. | `services/revenue-service/src/modules/rate-engine/domain.ts:25-70` |
| BRL-BIL-013 | DCB balance = sum of demands minus collections, waivers and write-offs, plus refunds, with adjustment legs netting to zero. | `services/revenue-service/src/modules/assessment/domain.ts:25-75` |
| BRL-BIL-014 | A receipt may not exceed the demand balance; a refund may not exceed its receipt; a waiver may not exceed accrued penalty and interest; a write-off may not exceed the demand balance. | `services/revenue-service/src/modules/collection/domain.ts`, `services/revenue-service/src/modules/arrears/domain.ts` |
| BRL-BIL-015 | Maker and checker must be different users on every revenue-service approval. | `services/revenue-service/src/modules/rate-engine/domain.ts:330` |
| BRL-BIL-016 | Receipt number is `RCT-<FY>-<8-digit sequence>`; instalment count is 2 to 36. | `services/revenue-service/src/modules/collection/domain.ts:110-115`, `services/revenue-service/src/modules/arrears/domain.ts:25-30` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `plans.billing_plans`, `plans.billing_plan_features` | price in paise, currency, `govt_exempt`, `billing_interval` | Interval added by `0023` | `services/billing-service/migrations/0001_init.sql` |
| `subscriptions.billing_subscriptions`, `billing_trials` | status `trial/active/past_due/cancelled/suspended` | History table in `0025` | `services/billing-service/migrations/0009_check_constraints_status_columns.sql` |
| `usage.billing_usage_events`, `billing_usage_aggregates` | tenant, metric, period | | `services/billing-service/migrations/0001_init.sql` |
| `invoices.billing_invoices`, `billing_invoice_items`, `billing_invoice_approvals`, `billing_invoice_series` | status `draft/issued/partially_paid/paid/overdue/waived/cancelled`; GST fields from `0021` | Approval status `pending/approved/rejected` | `services/billing-service/migrations/0021_gst_invoice_fields.sql` |
| `payments.billing_payments`, `billing_gateway_txns`, `billing_dunning_attempts` | gateway status `initiated/authorized/captured/failed/refunded`; dunning status `pending/retrying/exhausted/recovered` | | `services/billing-service/migrations/0009_check_constraints_status_columns.sql` |
| `invoices.billing_offline_payments`, `billing_settings`, `billing_setting_requests`, `billing_invoice_reminders` | mode, reference, paid-on, `reminder_overdue_days` | | `services/billing-service/migrations/0019_offline_payments_settings_reminders.sql` |
| `einvoice.billing_einvoice_requests`, `invoices.billing_gstn_returns` | IRN request status `pending/generated/failed/cancelled`; return history | | `services/billing-service/migrations/0005_einvoice_integration.sql`, `0024_gstn_return_history.sql` |
| `revenue.revenue_ledger`, `revenue.revenue_accruals` | total, recognized, deferred (paise), status `active/completed/cancelled` | | `services/billing-service/migrations/0014_revenue_recognition.sql` |
| `rates.*`, `assessee.assessees`, `assessment.assessments/demands/dcb_entries/remissions`, `billing.bills`, `collection.receipts/refunds/adjustments`, `arrears.*`, `bbps.*`, `revenue.trade_licenses/waivers` | DCB entry types `demand/collection/refund/adjustment/write_off/waiver` | Tenant-scoped with row-level security (RLS) | `services/revenue-service/migrations/0001_init.sql`, `0005`, `0015`, `0023` |
| Event `billing.invoice.issued`, `billing.invoice.paid`, `billing.payment.received`, `billing.invoice.cancelled`, `billing.dunning.exhausted`, `billing.subscription.expired`, `billing.subscription.updated`, `billing.checkout.completed`, `billing.checkout.failed` | tenant id, invoice id, `totalMinor` | Outbox pattern; `invoice.paid` must carry `totalMinor` | `services/billing-service/src/topics.ts` |
| Event `revenue.demand.raised`, `revenue.receipt.captured`, `revenue.refund.processed`, `revenue.adjustment.applied`, `revenue.write_off.applied`, `revenue.recovery.referred`, `revenue.bill.generated` | assessee, demand, amount | Finance consumes only receipt and refund (see Gaps) | `services/revenue-service/src/topics.ts` |
| Consumed `finance.bank_statement.reconciled` | | Used for settlement matching | `services/revenue-service/src/topics.ts` |

## API surface

All billing routes are under `/v1/billing`; revenue routes under `/v1/revenue`. Tenant is taken from the verified token and enforced by RLS (`services/billing-service/src/app.ts`). Rate limit is 300 requests per minute per actor.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/v1/billing/plans`, `/plans/:id`, `/tenant-plans` | Create, read plans; tenant plan overview | create: platform staff; overview: `billing_admin` and above | `services/billing-service/src/modules/plans/routes.ts` |
| POST, PATCH, GET | `/v1/billing/subscriptions`, `/:id/activate`, `/:id/cancel`, `/history`, `/tenants/:id/subscription` | Subscription lifecycle and reads | writes: platform staff | `services/billing-service/src/modules/subscriptions/routes.ts` |
| POST, GET | `/v1/billing/usage`, `/tenants/:id/usage`, `/metering` | Usage | platform staff / readers | `services/billing-service/src/modules/usage/routes.ts` |
| POST | `/v1/billing/invoices`, `/invoices/generate` | Create draft; legacy generate | platform staff | `services/billing-service/src/modules/invoices/routes.ts:31-48` |
| PATCH | `/v1/billing/invoices/:id/issue`, `/cancel`, `/approvals/:approvalId`, `/pay` | Issue, cancel, decide, legacy settle | platform staff | `services/billing-service/src/modules/invoices/routes.ts:51-100` |
| GET | `/v1/billing/invoices`, `/invoices/:id`, `/:id/pdf`, `/tenants/:id/invoices`, `/tenants/:id/outstanding` | Reads | `billing_admin`, `tenant_admin`, platform | `services/billing-service/src/modules/invoices/routes.ts:103-165` |
| POST, GET | `/v1/billing/invoices/:id/offline-payments`, `/:reqId/decision` | Offline payment | platform staff (reads: `billing_admin` too) | `services/billing-service/src/modules/invoice-ops/routes.ts:42-105` |
| GET, PUT, POST | `/v1/billing/settings`, `/settings/reminder-days`, `/settings/maker-checker`, `/settings/maker-checker/requests/:reqId/decision` | Settings | platform staff | `services/billing-service/src/modules/invoice-ops/routes.ts:108-160` |
| GET, POST | `/v1/billing/invoices/:id/reminders` | Reminder history, manual send | platform staff | `services/billing-service/src/modules/invoice-ops/routes.ts:161-185` |
| POST, GET | `/v1/billing/payments`, `/payments`, `/invoices/:id/payments`, `/tenants/:id/payments` | Record and list payments | `billing_admin` and above | `services/billing-service/src/modules/payments/routes.ts` |
| POST | `/v1/billing/checkout`, `/payments/verify` | Checkout and verification | `tenant_admin` and above | `services/billing-service/src/modules/payments/checkout-routes.ts` |
| POST, GET | `/v1/billing/payments/initiate`, `/:id/status`, `/:id/capture`, `/:id/refund` | Gateway operations | `billing_admin`, `finance_officer`, `tenant_admin`, platform | `services/billing-service/src/modules/gateways/routes.ts` |
| POST | `/v1/billing/webhooks/razorpay`, `/payu`, `/ccavenue` | Gateway callbacks | public, signature verified | `services/billing-service/src/modules/payments/checkout-routes.ts:133`, `services/billing-service/src/modules/gateways/routes.ts:268-300` |
| POST, GET | `/v1/billing/invoices/:id/generate-irn`, `/cancel-irn`, `/einvoice` | e-Invoice | `billing_admin`, `tenant_admin`, platform | `services/billing-service/src/modules/einvoice/routes.ts` |
| GET, POST | `/v1/billing/gstn/status`, `/returns`, `/returns/prepare`, `/returns/:ref/status`, `/gstin/:gstin/verify` | GSTN | `finance_officer`, `finance_admin`, `billing_admin`, `tenant_admin`, `super_admin` | `services/billing-service/src/modules/gstn/routes.ts` |
| POST, GET | `/v1/billing/revenue/ledgers`, `/ledgers/:id` | Recognition ledgers | `finance_officer`, `finance_admin`, `tenant_admin`, platform | `services/billing-service/src/modules/revenue/routes.ts` |
| GET | `/v1/billing/subscriptions/:id/churn-risk`, `/revenue/forecast`, `/revenue/cohorts` | Churn and forecast | `billing_admin`, `finance_admin`, `tenant_admin`, platform | `services/billing-service/src/modules/churn/routes.ts` |
| POST, PATCH, GET | `/v1/revenue/rate-heads`, `/rate-slabs`, `/penalty-rules`, `/rebate-rules`, `/config`, `/rate-config/proposals...` | Rate engine and approval | revenue roles; proposers `revenue_admin`, `super_admin` | `services/revenue-service/src/modules/rate-engine/routes.ts`, `.../rate-config/routes.ts` |
| POST, PATCH, GET | `/v1/revenue/assessees`, `/assessments`, `/assessments/:id/revise`, `/remit`, `/remit-decide`, `/demands`, `/assessees/:id/dcb` | Assessee and demand | revenue roles | `services/revenue-service/src/modules/assessee/routes.ts`, `.../assessment/routes.ts` |
| POST, GET | `/v1/revenue/bills/generate`, `/assessees/:id/bills` | Bills | revenue roles | `services/revenue-service/src/modules/billing/routes.ts` |
| POST, PATCH, GET | `/v1/revenue/receipts`, `/receipts/batch`, `/refunds`, `/refunds/:id/decide`, `/adjustments`, `/adjustments/:id/decide` | Collection | revenue roles | `services/revenue-service/src/modules/collection/routes.ts` |
| POST, PATCH, PUT, GET | `/v1/revenue/instalments`, `/waivers`, `/write-offs`, `/demand-notices`, `/recovery-referrals`, `/recovery-settings` | Arrears and recovery | revenue roles; settings `revenue_admin`, `finance_admin` | `services/revenue-service/src/modules/arrears/routes.ts` |
| POST, GET | `/v1/revenue/bbps/fetch-bill`, `/pay-bill`, `/requests` | BBPS | revenue roles | `services/revenue-service/src/modules/bbps/routes.ts` |
| POST, GET | `/v1/revenue/trade-licenses`, `/:id/renew`, `/cancel`, `/payment` | Trade licences | revenue roles incl. `revenue_collector` | `services/revenue-service/src/modules/trade-license/routes.ts` |
| GET, POST | `/v1/revenue/analytics/*` | Analytics | `READ_ROLES`, `FORECAST_ROLES` | `services/revenue-service/src/modules/analytics/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-BIL-001 | Availability, performance | The runbook states 99.9% availability and payment processing p95 under 3 s for `billing-service` | Grafana billing dashboards per `docs/runbooks/billing.md`; not verified here |
| NFR-BIL-002 | Security | Tenant isolation by RLS keyed on the token tenant; request body capped at 1 MiB; trusted proxy limited to internal ranges | `services/billing-service/src/app.ts`; RLS migrations `0003`, `0006`, `0008` |
| NFR-BIL-003 | Security | Webhooks verify the gateway signature on the raw body and de-duplicate by provider event id | `services/billing-service/src/modules/payments/checkout-routes.ts:133-160` |
| NFR-BIL-004 | Audit | Every state change writes an `audit.event.record` outbox message; every write consumer is idempotent by inbox check | `services/billing-service/src/modules/revenue/consumer.ts:42-58` |
| NFR-BIL-005 | Integrity | Money never uses floating point; `price_minor` is bigint (migration `0007`) | `services/billing-service/migrations/0007_ensure_price_minor_bigint.sql` |
| NFR-BIL-006 | Accessibility, i18n | Amounts are shown in Indian grouping (lakh and crore) as `Rs 1,23,456.00` for reminders; other copy not reviewed. ⚠ ASSUMPTION — verify web screens meet WCAG 2.2 AA. | `services/billing-service/src/modules/invoice-ops/domain.ts:68-80` |
| NFR-BIL-007 | Operations | Reminder sweep interval is configurable (`BILLING_REMINDER_SWEEP_MS`) | `services/billing-service/src/modules/invoice-ops/sweep.ts:58` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Plans default `govt_exempt` to true, and the legacy generator skips billing a govt-exempt plan. Municipal revenue is the natural fit. | no |
| psu | None found in source | no |
| section8 | None found in source | no |
| msme | None found in source | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-BIL-001 | Given a plan with interval `yearly`, when the plan is read, then the price per month is the price divided by 12 using integer division | FR-BIL-001 |
| AC-BIL-002 | Given a tenant with an invoice for 2026-11, when platform staff create another for 2026-11, then the answer is 409 `INVOICE_PERIOD_EXISTS` | FR-BIL-003 |
| AC-BIL-003 | Given an invoice with tax lines and no supplier GSTIN configured, when issue is requested, then the answer is 422 `TAX_WITHOUT_SUPPLIER_GSTIN` | FR-BIL-004 |
| AC-BIL-004 | Given an intra-state bill with tax of 101 paise, when the split is CGST 50 and SGST 51, then it is accepted; with 51 and 50 it is refused | FR-BIL-004 |
| AC-BIL-005 | Given an invoice of at least Rs 1,00,000, when the maker who requested issue decides the approval, then the decision is refused | FR-BIL-004 |
| AC-BIL-006 | Given an issued invoice, when a payment above the outstanding is posted, then it is refused as `OVERPAYMENT` | FR-BIL-006 |
| AC-BIL-007 | Given a webhook with a bad signature, when it is posted, then the answer is 401 and nothing is queued | FR-BIL-006 |
| AC-BIL-008 | Given an offline payment of less than the outstanding, when it is submitted, then the answer is 422 | FR-BIL-007 |
| AC-BIL-009 | Given a ledger of 1000 paise over 3 days, when accruals are computed, then they are 333, 333, 334 and sum to 1000 | FR-BIL-013 |
| AC-BIL-010 | Given a receipt larger than the demand balance, when it is posted, then it is refused as `OVERPAYMENT` | FR-BIL-023 |
| AC-BIL-011 | Given a pending refund, when its maker decides it, then the answer is 409 `MAKER_CHECKER_VIOLATION` | FR-BIL-024 |
| AC-BIL-012 | Given an adjustment above the movable principal, when requested, then it is refused as `ADJUSTMENT_EXCEEDS_MOVABLE` | FR-BIL-024 |
| AC-BIL-013 | Given a waiver above accrued penalty and interest, when requested, then it is refused as `WAIVER_EXCEEDS_CAP` | FR-BIL-025 |
| AC-BIL-014 | Given an assessee with no arrears, when a recovery referral is raised, then it is refused as `NO_OVERDUE_ARREARS` | FR-BIL-025 |
| AC-BIL-015 | Given a refund of 500 against a receipt of 400, when requested, then it is refused as `REFUND_EXCEEDS_RECEIPT` | FR-BIL-024 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Dunning scheduler | missing: `evaluateOverdueSubscriptions` has no caller in `src`; only the reminder sweep is started in the worker | `services/billing-service/src/modules/payments/dunning.ts:40`, `services/billing-service/src/worker.ts:16` |
| Dunning charge | stub: the retry handler writes an audit record and, at attempt 3, emits `billing.dunning.exhausted`; the comment says it would call the gateway "in production" and no charge is made | `services/billing-service/src/modules/payments/consumer.ts:186-193` |
| Dunning suspension link | partial: the suspend subscriber needs `subscriptionId`, but the retry handler emits `{invoiceId, attempts}` only, so suspension is a no-op on that path | `services/billing-service/src/modules/payments/consumer.ts:198-203`, `services/billing-service/src/modules/subscriptions/consumer.ts:55-62` |
| `overdue` and `past_due` states | partial: both are valid statuses and are read by queries and PDF, but no writer that sets `overdue` or `past_due` was found | `services/billing-service/src/modules/invoices/domain.ts:17`, `services/billing-service/src/modules/subscriptions/routes.ts:14` |
| Credit notes and debit notes (platform) | missing: no credit-note entity, route or number series in `billing-service`; `waived` exists as a status with no route that sets it | `services/billing-service/migrations/`, `services/billing-service/src/modules/invoices/domain.ts:18` |
| Gateway refund bookkeeping | partial: the refund route returns the gateway result and publishes a best-effort audit command; no code updating the payment or invoice balance after refund was read. ⚠ ASSUMPTION — verify in `gateways/commands` and consumers | `services/billing-service/src/modules/gateways/routes.ts:223-266` |
| Proration | unwired: `prorationCredit` and `prorationCharge` have no caller | `services/billing-service/src/modules/proration/domain.ts` |
| Revenue accrual trigger | missing: `processAccrual` is not called by any route or scheduler, so ledgers are created but daily revenue is never recognised automatically | `services/billing-service/src/modules/revenue/commands.ts:40`, `services/billing-service/src/modules/revenue/routes.ts` |
| Recognition hand-off to finance | missing: the revenue consumer emits only an audit event; finance books revenue at `billing.invoice.issued` (Dr Receivable, Cr Revenue) and not from accruals, so the deferred-revenue ledger has no GL link | `services/billing-service/src/modules/revenue/consumer.ts:42-58`, `services/finance-service/src/modules/revenue-billing/consumer.ts:121` |
| Municipal demand, adjustment, write-off and waiver posting | missing: `revenue.demand.raised` is documented as triggering a receivable posting, but `finance-service` subscribes only to receipt and refund events from revenue-service. Adjustments, write-offs and waivers have no finance consumer found | `services/revenue-service/src/topics.ts`, `services/finance-service/src/modules/revenue-billing/consumer.ts:36,80` |
| e-Invoice live mode | mocked by default: `EINVOICE_MODE` defaults to `mock` and returns a fake IRN and QR; the sandbox URL is the default API URL | `services/billing-service/src/modules/einvoice/nic-client.ts:49-50,121-145` |
| GSTN | gated: off unless `GSTN_ENABLED=true`; base URL and key default empty | `services/billing-service/src/modules/gstn/adapter.ts:71-74` |
| BBPS | stub: no NPCI integration without `BBPS_ENABLED` and biller credentials; the pay-bill route has no gateway callback verification | `services/revenue-service/src/modules/bbps/domain.ts:1-30` |
| Invoice due date | missing: invoices carry no due-date column, so overdue is computed from the issue date | `services/billing-service/src/modules/invoice-ops/sweep.ts:3-6` |
| Advance and credit on account (municipal) | missing: over-payment is refused and the message refers to a "credit mechanism" that was not found | `services/revenue-service/src/modules/collection/domain.ts:42` |
| Invoice write routes limited to own tenant | by design or defect, to confirm: platform staff cannot create or issue for another tenant (403), so platform-wide billing of tenants is not possible through these routes | `services/billing-service/src/modules/invoices/routes.ts:31-48` |
| Open web gaps | partial: the billing gap ledger has 53 `ACTION` and 5 `BACKEND-VERIFY` items; many are web items marked closed in W0 provisionally | `docs/gap-ledger/billing.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | The governing BRD requirement IDs for billing were not read; confirm against `docs/product/CIVITASONE-MASTER-BRD.md` | Billing domain | open |
| 2 | Segment applicability is inferred, not read from code | Product owner | open |
| 3 | The below-threshold issue and cancel path executes without an approver; confirm in `invoices/consumer.ts` | Billing domain | open |
| 4 | Whether gateway refunds must update payment and invoice balances | Billing domain | open |
| 5 | Whether platform billing of other tenants is intended through a different route | Billing domain | open |
| 6 | Whether web screens meet WCAG 2.2 AA (not read) | Accessibility lead | open |
| 7 | Statutory references (CGST Rule 46, Rule 49) are quoted from source comments, not independently checked | Compliance | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft, grounded in `billing-service` and `revenue-service` source |
