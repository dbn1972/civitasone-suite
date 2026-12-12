---
title: "Finance module: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Finance domain
segments: [govt_dept, psu, section8, msme]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/finance-service/src/app.ts
  - services/finance-service/src/topics.ts
  - services/finance-service/src/modules/budget/domain.ts
  - services/finance-service/src/modules/budget/routes.ts
  - services/finance-service/src/modules/budget/allocation-repo.ts
  - services/finance-service/src/modules/payments/domain.ts
  - services/finance-service/src/modules/payments/consumer.ts
  - services/finance-service/src/modules/payments/routes.ts
  - services/finance-service/src/modules/gl/consumer.ts
  - services/finance-service/src/modules/gl/routes.ts
  - services/finance-service/src/modules/gl/posting-rules.ts
  - services/finance-service/src/modules/gl/spine.ts
  - services/finance-service/src/modules/gl/system-heads.ts
  - services/finance-service/src/modules/gl/coa-template.ts
  - services/finance-service/src/modules/approvals/schema.ts
  - services/finance-service/src/modules/approvals/posting-settings.ts
  - services/finance-service/src/modules/period-close/routes.ts
  - services/finance-service/src/modules/period-close/consumer.ts
  - services/finance-service/src/modules/period-close/apply.ts
  - services/finance-service/src/modules/pfms/adapter.ts
  - services/finance-service/src/modules/pfms/pfms-client.ts
  - services/finance-service/src/modules/pfms/treasury-stubs.ts
  - services/finance-service/src/modules/recon/writeoff-policy.ts
  - services/finance-service/src/modules/tds/section-rates.ts
  - services/finance-service/src/modules/anomaly/consumer.ts
  - services/finance-service/src/modules/payments/uc-domain.ts
  - services/finance-service/src/shared/context.ts
  - services/finance-service/migrations/0014_gl_immutability_reversal.sql
  - services/finance-service/migrations/0054_payment_bill_unique.sql
  - services/finance-service/migrations/0056_allocation_no_overcommit.sql
  - services/finance-service/migrations/0067_drop_allocation_enforce.sql
  - services/finance-service/migrations/0072_gl_leaf_account_guard.sql
  - services/finance-service/migrations/0072b_journal_lines_balance_trigger.sql
  - services/finance-service/migrations/0073_dom024_gl_journal_maker_checker.sql
  - services/finance-service/migrations/0076_period_close_unique_constraint.sql
  - services/billing-service/src/app.ts
  - docs/runbooks/finance.md
  - docs/gap-ledger/finance.md
  - docs/product/CIVITASONE-MASTER-BRD.md
---

# Finance module: Functional Requirements Specification

## Purpose

This document specifies what the Finance module does today, as built in `services/finance-service`. It is written for finance product owners, QA engineers, auditors and developers who extend the module. It records behaviour that the source proves. Where the source shows a missing or partial capability, the Gaps section records it instead of describing an intended behaviour.

## Scope

In scope: the `finance-service` bounded context (Postgres database `civitas_finance`; schemas `budget`, `gl`, `payments`, `treasury`, `recon`, `org`, `ar`, `simplified`, `audit`), covering these areas:

- Budget formulation, allocation, distribution, supplementary demand, outcome tracking and re-appropriation.
- Sanctions, bills, three-way match, payments, advances and utilisation certificates (UC).
- The double-entry general ledger (GL), manual journals, reversals, funds, and statements.
- Period close and year-end close.
- Treasury: challans, deposits, instruments, debt, guarantees, bank reconciliation.
- Statutory work: tax deducted at source (TDS), goods and services tax (GST) ledger, PFMS and TRACES adapters.
- Segment add-ons: simplified books (MSME), accounts receivable sales, PSU disclosures, fund accounting (Section 8).

Out of scope:

- `services/billing-service` (CivitasOne's own software-as-a-service plan billing, invoices, gateways, GSTN). It only exchanges `billing.invoice.issued` and `billing.invoice.paid` events with Finance. See Gaps for the missing FRS.
- Receipt capture in revenue-service and citizen-service, payroll computation, procurement purchase orders, and asset-service. Finance only consumes their events.
- Web screens. Behaviour is specified at API and event level. Screen-level defects are tracked in `docs/gap-ledger/finance.md`.

## Module overview

Finance owns the books of account. Other modules never write to the ledger directly: they publish events, and Finance turns them into balanced journals. Commands from the HTTP routes are validated, then published as `finance.*` commands and applied by queue consumers inside one database transaction (`services/finance-service/src/topics.ts`, `services/finance-service/src/shared/finance-command.ts`). Routes return `202 Accepted` for commands (`services/finance-service/src/modules/budget/routes.ts`, `sendAccepted`).

Upstream producers: procurement (`procurement.grn.accepted`), payroll (`payroll.run.approved`, `payroll.run.disbursed`), revenue (`revenue.receipt.captured`, `revenue.refund.processed`), citizen service (`citizen.receipt.issued`, `citizen.refund.approved`), billing (`billing.invoice.issued`, `billing.invoice.paid`), grant, audit, meeting, eOffice and ML services (`services/finance-service/src/topics.ts`, `CONSUMED_EVENTS`). Downstream consumers: audit, workflow, analytics and the web app, through the outbox (`docs/runbooks/finance.md`, "Cross-service produced").

The governing business requirements are in `docs/product/CIVITASONE-MASTER-BRD.md`. ⚠ ASSUMPTION — verify: the BRD section that owns each requirement below has not been mapped. Segment design notes are in `docs/design/SECTION8-NONPROFIT-FINANCE.md`, `docs/design/MSME-COMMERCIAL.md`, `docs/design/PSU-SEGMENT.md` and `docs/design/TENANT-PROFILE-SWITCH.md`; they were not re-read for this draft.

## Actors & permissions

Roles are plain strings checked by `requireRole` (`services/finance-service/src/shared/context.ts`). Each route file declares its own role lists. The table shows the common sets; a few routes differ and are noted.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `finance_officer` | Maker: create budgets, allocations, sanctions, bills, advances, UCs, challans, deposits, instruments; raise manual journals; propose period soft-close; run reconciliations | Approve a sanction, pass a bill (needs `accounts_officer`, `finance_admin` or `super_admin`), approve a journal, hard-close or reopen a period, release a PFMS batch | `services/finance-service/src/modules/budget/routes.ts`, `services/finance-service/src/modules/payments/routes.ts`, `services/finance-service/src/modules/period-close/routes.ts` |
| `finance_admin` | Checker: approve or reject sanctions, journals, supplementary demands, budget proposals, UC verification; hard-close and reopen periods; release PFMS batches; manage funds, masters, fiscal years, policy | Approve its own maker work (maker-checker guard) | `services/finance-service/src/modules/budget/domain.ts` (`assertSanctionApproverDistinct`), `services/finance-service/src/modules/gl/routes.ts` (`JOURNAL_APPROVE_ROLES`), `services/finance-service/src/modules/pfms/routes.ts` (`RELEASE_ROLES`) |
| `accounts_officer` | Pass or reject a bill (`APPROVER_ROLES`); read bills and payments; reveal bank account details | Create a bill or payment (not in `FINANCE_ROLES`) | `services/finance-service/src/modules/payments/routes.ts` |
| `super_admin` | Every route above (deployment-wide override) | Bypass maker-checker rules enforced in consumers | each routes file's role arrays |
| `audit_officer` | Read-only on most registers; dismiss anomalies; read audit paras | Any write except anomaly dismissal | `services/finance-service/src/modules/anomaly/routes.ts`, `services/finance-service/src/modules/audit/routes.ts` |
| `procurement_officer` | Read bills, sanctions, budget heads, demand lines | Any write | `services/finance-service/src/modules/budget/routes.ts`, `services/finance-service/src/modules/budget/demand-lines-routes.ts` |
| `payroll_admin`, `payroll_officer` | See balances of employee advances; `payroll_admin` may call PFMS treasury stubs | Other finance writes | `services/finance-service/src/modules/payments/domain.ts` (`ADVANCE_BALANCE_ROLES`), `services/finance-service/src/modules/pfms/treasury-stubs.ts` |
| `small_office_admin`, `owner`, `accountant`, `viewer` | Simplified books (MSME): record income and expenses; `accountant` and `viewer` read only | Anything outside `/v1/finance/simplified/*` | `services/finance-service/src/modules/simplified/routes.ts` |
| `tenant_admin`, `admin` | Read anomalies (`tenant_admin`); manage org structure (`admin`) | Other finance writes | `services/finance-service/src/modules/anomaly/routes.ts`, `services/finance-service/src/modules/org-structure/routes.ts` |

Separation of duties beyond roles:

- The creator of a sanction, bill, journal or reversal cannot approve it.
- The officer who passed a bill cannot release its payment.

Both are enforced in the consumer transaction, not only at the route (`services/finance-service/src/modules/payments/domain.ts`, `assertDistinctMakerChecker`, `assertPayerNotPasser`).

## Functional behaviours

### FR-FIN-001: Create and approve a sanction

- **Trigger / precondition:** A `finance_officer`, `finance_admin` or `super_admin` calls `POST /v1/finance/sanctions`. The head must have a budget provision for the current financial year and enough unspent allocation.
- **Main flow:**
  1. The route checks the provision (`assertProvisionHttp`) and allocation headroom (`assertSanctionCreatable`), then publishes `finance.sanction.create`. The sanction is stored as `pending_approval`.
  2. Optionally, `POST /v1/finance/sanctions/{id}/submit-approval` raises an eOffice file. The decision returns on `finance.sanction.file_decided` and moves the sanction to approved or rejected.
  3. A `finance_admin` or `super_admin` calls `PATCH /v1/finance/sanctions/{id}/approve`. The consumer rejects the call if the approver is the creator (`MAKER_CHECKER_VIOLATION`).
  4. On approval the module emits `finance.sanction.approved`.
- **Alternate / error flows:** `PATCH .../reject` ends the sanction as `cancelled`. A sanction is decided once; approved, exhausted, rejected and cancelled states are final (`isSanctionAwaitingDecision`). If the provision was withdrawn before approval, the route attaches a budget warning.
- **Postcondition:** An approved sanction has an amount and a `utilised` counter that bills draw down.
- **Source (path):** `services/finance-service/src/modules/budget/routes.ts`, `services/finance-service/src/modules/budget/domain.ts`, `services/finance-service/src/modules/budget/eoffice-consumer.ts`

### FR-FIN-002: Budget formulation, allocation, distribution and re-appropriation

- **Trigger / precondition:** A finance maker raises a budget proposal, an allocation, or a re-appropriation.
- **Main flow:**
  1. Proposals move through submit, review, optional revise and approve (`/v1/finance/budget-proposals/*`). Approval emits `finance.budget.proposal_approved` and needs `finance_admin` or `super_admin`.
  2. Allocations are upserted per head and financial year (`POST /v1/finance/budget-allocations`). Distributions give a slice to a subordinate office (`/v1/finance/allocation-distributions/*`: create, issue, acknowledge) and emit `finance.budget.allocation_distributed`.
  3. Supplementary demands follow create then approve or reject and emit `finance.budget.supplementary_approved`.
  4. Re-appropriation moves money between heads, either by `POST /v1/finance/budget-allocations/re-appropriate` or by eOffice file decision (`finance.reappropriation.file_decided`).
- **Alternate / error flows:**
  - A budget estimate can only be proposed against an expenditure head (`HEAD_NOT_BUDGETABLE`).
  - The revised estimate may not exceed the budget estimate (`GFR_RULE_11_VIOLATION`).
  - Re-appropriation must be met from the source head's savings and must be positive (`INSUFFICIENT_SAVINGS`, `INVALID_AMOUNT`).
- **Postcondition:** Allocation rows hold `allocated`, `committed` and `actual` amounts. The database refuses `committed + actual > allocated` (`chk_allocation_no_overcommit`).
- **Source (path):** `services/finance-service/src/modules/budget/formulation-routes.ts`, `services/finance-service/src/modules/budget/allocation-routes.ts`, `services/finance-service/src/modules/budget/distribution-routes.ts`, `services/finance-service/src/modules/budget/supplementary-routes.ts`, `services/finance-service/migrations/0056_allocation_no_overcommit.sql`

### FR-FIN-003: Lodge a bill and commit the budget

- **Trigger / precondition:** `POST /v1/finance/bills` (rate limit 10 per minute) or a `procurement.grn.accepted` event drafts a bill. The vendor must exist in the vendor master; a named sanction must be approved.
- **Main flow:**
  1. The `finance.bill.create` consumer validates the head, the DDO code (drawing and disbursing officer) and PAO code (pay and accounts office) format, the vendor and the sanction.
  2. It refuses to post into a hard-closed or soft-closed period (`assertPeriodOpenForApPosting`).
  3. It inserts the bill at stage `section`, status `pending` (or `on_hold` if the three-way match shows a mismatch).
  4. In the same transaction it registers the commitment with one guarded update on the allocation row (`addCommittedGuarded`) and raises the sanction's `utilised` amount (`incrementSanctionUtilisedGuarded`).
- **Alternate / error flows:**
  - No allocation for the head and year gives `NO_ALLOCATION_FOUND`. Not enough headroom gives `OVER_APPROPRIATION`. An exhausted sanction gives `SANCTION_EXHAUSTED`.
  - A repeat vendor bill number gives `DUPLICATE_VENDOR_BILL_NO`, and the check is on by default (opt out with `FINANCE_VENDOR_BILL_NO_UNIQUE=0`).
  - A refusal publishes `finance.bill.rejected` so the producer learns why. A mismatch publishes `finance.bill.mismatch`.
- **Postcondition:** The commitment is counted at bill creation, not at sanction or purchase order stage.
- **Source (path):** `services/finance-service/src/modules/payments/consumer.ts`, `services/finance-service/src/modules/payments/domain.ts`, `services/finance-service/src/modules/payments/repo.ts`

### FR-FIN-004: Pass a bill (two-stage approval and three-way match)

- **Trigger / precondition:** `PATCH /v1/finance/bills/{id}/approve` by `accounts_officer`, `finance_admin` or `super_admin`. The bill is `pending` at stage `section` or `accounts`.
- **Main flow:**
  1. The consumer checks that the approver is not the creator, and that the stage the approver saw (`expectedStage`) is still the current stage (`STAGE_CHANGED` otherwise).
  2. It checks the three-way match: purchase order (PO), goods received note (GRN) and invoice. Where PO and GRN amounts are known, the invoice may not exceed them beyond the tolerance. Otherwise both references must be present.
  3. A single guarded update advances `section` to `accounts`, then `accounts` to `pay` with status `passed`.
  4. At the final step the consumer checks the period and the budget provision, emits `finance.bill.passed`, and enqueues the GL journal: debit expense head, credit Accounts Payable control.
- **Alternate / error flows:** `PATCH .../reject` ends a pending bill. A rejected or already-passed bill cannot be approved again. The tolerance defaults to 2 percent and is read from `FINANCE_THREE_WAY_TOLERANCE_PCT`; a value of 0 means zero tolerance.
- **Postcondition:** A passed bill is at stage `pay`.
- **Source (path):** `services/finance-service/src/modules/payments/consumer.ts`, `services/finance-service/src/modules/payments/domain.ts`

### FR-FIN-005: Release a payment

- **Trigger / precondition:** `POST /v1/finance/payments/eft` (rate limit 10 per minute) against a `passed` bill, or the `finance.payment.eft.initiate` event.
- **Main flow:**
  1. The consumer confirms the bank account is an active account of the tenant, the bill is `passed`, the payment mode is valid, the DDO code matches the bill, the payer is not the bill's creator, and the payer is not the officer who passed the bill.
  2. The amount must equal the bill net amount. Part-payment is refused (`PAYMENT_AMOUNT_MISMATCH`).
  3. The period of the bill date must be open. The payment is inserted as `initiated` and the bill becomes `paid`.
  4. The committed amount moves to actual on the allocation row. The module emits `finance.payment.made`, enqueues the GL journal (debit Accounts Payable, credit Bank) and writes a cash-book entry.
- **Alternate / error flows:** The table constraint `uq_finance_payments_tenant_bill` allows one payment per bill. A redelivered command is a no-op.
- **Postcondition:** Budget, ledger and cash book agree on the same paise amount.
- **Source (path):** `services/finance-service/src/modules/payments/consumer.ts`, `services/finance-service/migrations/0054_payment_bill_unique.sql`

### FR-FIN-006: Post a manual journal with maker-checker

- **Trigger / precondition:** `POST /v1/finance/journals` by a finance maker (rate limit 10 per minute). A budget override flag needs `finance_admin` or `super_admin`.
- **Main flow:**
  1. The route runs synchronous period and balance pre-checks, then publishes `finance.gl.create`. The journal is stored `pending_approval` with a draft voucher number.
  2. A different `finance_admin` or `super_admin` calls `PATCH /v1/finance/journals/{id}/approve`. The consumer allocates the gapless voucher number when the number is blank or `AUTO`, and posts.
  3. Posting checks, in order: debits equal credits; no negative or zero lines; no posting to a summary (parent) head; financial year active and not closed; period status; budget provision and availability for expenditure debits; fund balance when fund accounting is on.
  4. A checker rejects with `PATCH .../reject` and a reason of at least 10 characters. A posted journal is reversed with `POST .../reverse`, which posts a new mirror journal.
- **Alternate / error flows:** Refusals are final and dead-lettered as non-retryable. Examples: `PERIOD_CLOSED`, `PERIOD_SOFT_CLOSED` (only adjustment and closing journals are allowed), `FY_NOT_ACTIVE`, `NO_BUDGET_PROVISION`, `BUDGET_EXCEEDED`. System journals (bill, payment, depreciation, payroll) skip the manual approval step and post through `finance.gl.post`.
- **Postcondition:** The ledger is append-only; reversal never edits rows.
- **Source (path):** `services/finance-service/src/modules/gl/routes.ts`, `services/finance-service/src/modules/gl/consumer.ts`, `services/finance-service/src/modules/gl/posting-rules.ts`, `services/finance-service/migrations/0014_gl_immutability_reversal.sql`, `services/finance-service/migrations/0073_dom024_gl_journal_maker_checker.sql`

### FR-FIN-007: Close and reopen a period

- **Trigger / precondition:** A period has the form `YYYY-MM`. Every transition needs a reason of 10 to 500 characters.
- **Main flow:**
  1. Soft-close (`POST /v1/finance/periods/{period}/close`, any finance role) allows only adjustment and closing journals.
  2. Hard-close (`.../hard-close`) needs `finance_admin` or `super_admin`.
  3. The consumer takes the period's advisory lock, then writes `gl.finance_period_close`, emits `finance.period.closed` and an audit event.
  4. `GET .../readiness` lists unfinished items before locking.
- **Alternate / error flows:**
  - Reopen (`.../reopen`) needs `finance_admin` or `super_admin`. A hard-closed month is reopened through a maker-checker change request when the tenant setting `maker_checker_enabled` is on (the default); a soft-closed month reopens directly.
  - A month of a closed financial year is never reopened (`FY_CLOSED`).
  - A period already closed returns `ALREADY_CLOSED`; an open one returns `NOT_CLOSED`.
- **Postcondition:** Bill and payment posting into a hard- or soft-closed period is refused.
- **Source (path):** `services/finance-service/src/modules/period-close/routes.ts`, `services/finance-service/src/modules/period-close/consumer.ts`, `services/finance-service/src/modules/period-close/apply.ts`

### FR-FIN-008: Year-end close

- **Trigger / precondition:** `POST /v1/finance/year-end/{fy}/close` by `finance_admin` or `super_admin`.
- **Main flow:** The consumer generates opening balances for carry-forward heads and produces the 31 March lapse statement (`GET /v1/finance/budgets/lapse-statement`). Income and expenditure heads start the new year at zero; the net moves to the accumulated fund head.
- **Alternate / error flows:** ⚠ ASSUMPTION — verify the full refusal list; only `finance.year_end.close` and `ACCUMULATED_FUND` were read.
- **Postcondition:** The closed year accepts no postings (`FY_CLOSED`).
- **Source (path):** `services/finance-service/src/modules/year-end/routes.ts`, `services/finance-service/src/modules/year-end/consumer.ts`, `services/finance-service/src/modules/gl/system-heads.ts`

### FR-FIN-009: Treasury, instruments and bank reconciliation

- **Trigger / precondition:** A finance maker records a challan, deposit, instrument, debt or guarantee, or imports a bank statement.
- **Main flow:**
  1. Challans and deposits post through `finance.challan.create` and `finance.deposit.*` commands. Deposits support refund, forfeit and adjust.
  2. Cheques and demand drafts move through issue, present, clear, bounce, cancel, represent and stale. A cheque is stale after three months.
  3. Bank statements are imported and reconciled (`/v1/finance/bank-statements/*`) and a bank reconciliation statement (BRS) is produced.
  4. A general reconciliation engine (`/v1/finance/recon/*`) raises breaks. A write-off above the tenant threshold needs a second, different `finance_admin`.
- **Alternate / error flows:** Revealing a full bank account number needs `finance_officer`, `finance_admin`, `accounts_officer` or `super_admin` and is audited. The default write-off threshold is Rs 50,000 and is a placeholder (see Gaps).
- **Postcondition:** Instrument and deposit history is kept as events.
- **Source (path):** `services/finance-service/src/modules/treasury/routes.ts`, `services/finance-service/src/modules/instruments/domain.ts`, `services/finance-service/src/modules/bank-recon/routes.ts`, `services/finance-service/src/modules/recon/writeoff-policy.ts`

### FR-FIN-010: Advances and utilisation certificates

- **Trigger / precondition:** `POST /v1/finance/advances` or `POST /v1/finance/utilization-certificates` by a finance role. A UC needs an accepted declaration.
- **Main flow:** Advances record a recovery mode (`salary`, `cash`, `adjust_against_bill`) and are adjusted by `PATCH .../advances/{id}/adjust`. A UC is checked against the sanctioned grant and then verified, returned, or resubmitted by `finance_admin` or `super_admin`.
- **Alternate / error flows:** A UC may not claim more than the sanction still leaves (`UC_OVERCLAIM`) and its period must be ordered (`UC_PERIOD_INVALID`). Only a submitted UC can be verified or returned. Only a returned UC can be resubmitted. Personal advance amounts and beneficiary names are masked for roles outside the entitled set.
- **Postcondition:** A verified UC emits `finance.uc.reconciled`.
- **Source (path):** `services/finance-service/src/modules/payments/uc-domain.ts`, `services/finance-service/src/modules/payments/uc-routes.ts`, `services/finance-service/src/modules/payments/domain.ts`

### FR-FIN-011: Event-driven postings from other modules

- **Trigger / precondition:** Upstream events arrive on the queue.
- **Main flow:**
  1. `payroll.run.disbursed` posts salary settlement journals (the earlier `payroll.run.finalized` subscription never fired and was replaced).
  2. `revenue.receipt.captured`, `revenue.refund.processed`, `citizen.receipt.issued` and `citizen.refund.approved` post collection and reversal journals.
  3. `billing.invoice.issued` and `billing.invoice.paid` post revenue recognition and cash receipt.
  4. `meeting.decision.financial` opens a pending-review sanction intake item and never auto-sanctions.
- **Alternate / error flows:** An unknown account code is refused as `UNKNOWN_ACCOUNT_CODE`, alerted, and dead-lettered as non-retryable. A refusal publishes `finance.gl.rejected`.
- **Postcondition:** Each journal id derives from the source key, so a redelivery cannot double-post.
- **Source (path):** `services/finance-service/src/modules/gl/consumer.ts`, `services/finance-service/src/modules/gl/spine.ts`, `services/finance-service/src/modules/revenue-billing/consumer.ts`, `services/finance-service/src/modules/revenue-gl/consumer.ts`, `services/finance-service/src/modules/resolution-intake/consumer.ts`

### FR-FIN-012: Statutory work (TDS, GST, PFMS, TRACES)

- **Trigger / precondition:** A finance maker records a vendor TDS deduction, or runs a GST or PFMS action.
- **Main flow:**
  1. TDS deductions are pinned to a section and a rate valid on the deduction date (`section-rates.ts`). Form 26Q and TDS return filing are served under `/v1/finance/tds-returns/*` and `/v1/finance/traces/*`. A full PAN reveal is audited.
  2. The GST ledger, input tax credit (ITC) reconciliation and reverse charge claim sit under `/v1/finance/gst/*`; return preparation under `/v1/finance/gst-returns/*`.
  3. PFMS batches are signed (`/v1/finance/pfms/{id}/sign`) and released (`.../batches/{id}/release`, `finance_admin` or `super_admin`).
- **Alternate / error flows:** In production a batch with no real digital signature certificate (DSC) signature, or only a mock signature, is never released. Outside production, sandbox signatures are allowed and labelled `dscMock`.
- **Postcondition:** Every PFMS treasury response is stamped `mode: "sandbox"` or `"live"`.
- **Source (path):** `services/finance-service/src/modules/tds/section-rates.ts`, `services/finance-service/src/modules/pfms/consumer.ts`, `services/finance-service/src/modules/pfms/pfms-client.ts`, `services/finance-service/src/modules/pfms/routes.ts`

### FR-FIN-013: Segment add-ons

- **Trigger / precondition:** Tenant settings in `gl.finance_settings` select the behaviour.
- **Main flow:**
  1. `budget_control` is `mandatory` (default), `advisory` or `off`. `accounting_basis` is `cash` (default) or `accrual`. `coa_template` is `govt` (default), `commercial` or `nonprofit`.
  2. With `fund_accounting` on, every journal line is tagged with a fund and posting is refused if the fund master is not ready (`FUND_ACCOUNTING_NOT_READY`).
  3. MSME tenants use the simplified books (`/v1/finance/simplified/*`) and sales routes (`/v1/finance/sales/*`). PSU tenants use `/v1/finance/psu/*` (shareholdings, dividends, CSR).
- **Alternate / error flows:** With the tenant-profile flag off, a missing settings row, or `coa_template = govt`, behaviour is the pre-profile government default.
- **Postcondition:** Government tenants see no behaviour change from the other segments.
- **Source (path):** `services/finance-service/src/modules/approvals/schema.ts`, `services/finance-service/src/modules/approvals/posting-settings.ts`, `services/finance-service/src/modules/gl/coa-template.ts`, `services/finance-service/src/modules/simplified/routes.ts`, `services/finance-service/src/modules/psu-disclosures/routes.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-FIN-001 | Revised estimate may not exceed budget estimate (GFR Rule 11). | `services/finance-service/src/modules/budget/domain.ts` (`assertReleaseWithinSanction`) |
| BRL-FIN-002 | Re-appropriation is a zero-sum move met from the source head's savings (GFR Rule 10); the target may exceed its own budget estimate. | `services/finance-service/src/modules/budget/domain.ts` (`assertReappropriationValid`) |
| BRL-FIN-003 | A sanction approver must differ from its creator; a sanction is decided once. | `services/finance-service/src/modules/budget/domain.ts` |
| BRL-FIN-004 | Maker and checker must differ on bill approval, bill rejection, payment, journal approval, journal rejection and reversal. | `services/finance-service/src/modules/payments/domain.ts`, `services/finance-service/src/modules/gl/consumer.ts` |
| BRL-FIN-005 | The officer who passed a bill may not release its payment. | `services/finance-service/src/modules/payments/domain.ts` (`assertPayerNotPasser`) |
| BRL-FIN-006 | Three-way match: invoice may not exceed PO or GRN beyond the tolerance (default 2 percent, env `FINANCE_THREE_WAY_TOLERANCE_PCT`, 0 is valid). | `services/finance-service/src/modules/payments/domain.ts` |
| BRL-FIN-007 | Commitment is booked when the bill is lodged, by one atomic guarded update; the database also forbids `committed + actual > allocated`. | `services/finance-service/src/modules/payments/consumer.ts`, `services/finance-service/migrations/0056_allocation_no_overcommit.sql` |
| BRL-FIN-008 | Payment must equal the bill net amount in full; one payment per bill. | `services/finance-service/src/modules/payments/consumer.ts`, `services/finance-service/migrations/0054_payment_bill_unique.sql` |
| BRL-FIN-009 | An expenditure debit needs a budget provision for the year (`NO_BUDGET_PROVISION`) and available balance, unless `budget_control` is `advisory` or `off`. | `services/finance-service/src/modules/gl/consumer.ts`, `services/finance-service/src/modules/budget/provision.ts` |
| BRL-FIN-010 | Journals must balance; the database re-checks debit equals credit at commit. | `services/finance-service/migrations/0072b_journal_lines_balance_trigger.sql` |
| BRL-FIN-011 | No posting to a summary (parent) head. | `services/finance-service/migrations/0072_gl_leaf_account_guard.sql` |
| BRL-FIN-012 | The ledger is append-only; journals change only along `draft` to `posted` to `reversed`. | `services/finance-service/migrations/0014_gl_immutability_reversal.sql` |
| BRL-FIN-013 | Soft-closed periods accept only adjustment and closing journals, and no bills or payments; hard-closed periods accept none. | `services/finance-service/src/modules/gl/posting-rules.ts`, `services/finance-service/src/modules/payments/consumer.ts` |
| BRL-FIN-014 | Journal rejection needs a reason of at least 10 characters. | `services/finance-service/src/modules/gl/consumer.ts` |
| BRL-FIN-015 | A TDS rate can only be chosen for a section on a date when that pair was in force. Rates are not verified by a tax professional. | `services/finance-service/src/modules/tds/section-rates.ts` |
| BRL-FIN-016 | All money is stored as `bigint` paise; amounts travel as decimal strings. | `services/finance-service/src/modules/gl/spine.ts` |

## Data & events

Entities (Postgres schema in brackets). Every table carries `tenant_id` and is under row-level security (RLS) (`services/finance-service/migrations/0019_rls_tenant_isolation.sql`, `0035_rls_full_tenant_isolation.sql`).

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| Budget head [`budget.finance_heads`] | code, level, parent, classification | Major, minor, sub-minor levels; `parent_id` makes a summary head | `services/finance-service/src/modules/budget/schema.ts` |
| Budget and allocation [`budget.finance_budgets`, `budget.finance_budget_allocation`] | head, fiscal year, allocated, committed, actual | Re-appropriation logged in `finance_reappropriation_log` | `services/finance-service/src/modules/budget/allocation-schema.ts` |
| Sanction [`budget.finance_sanctions`] | amount, utilised, status | `pending_approval`, `approved`, `exhausted`, `rejected`, `cancelled` | `services/finance-service/src/modules/budget/domain.ts` |
| Bill [`payments.finance_bills`] | stage, status, gross, net, PO, GRN, DDO | Stage `section`, `accounts`, `pay`; status `pending`, `on_hold`, `passed`, `paid`, rejected | `services/finance-service/src/modules/payments/schema.ts` |
| Payment [`payments.finance_payments`] | bill, mode, amount, status | Unique per tenant and bill | `services/finance-service/src/modules/payments/schema.ts` |
| Journal and ledger [`gl.finance_journals`, `gl.finance_journal_lines`, `gl.finance_ledger`] | voucher, type, posting date, lines | Ledger append-only | `services/finance-service/src/modules/gl/schema.ts` |
| Period [`gl.finance_period_close`] | fiscal year, period, status | Unique on tenant, year, period | `services/finance-service/src/modules/period-close/schema.ts` |
| Settings [`gl.finance_settings`] | maker-checker, budget control, basis, COA template, fund accounting | One row per tenant | `services/finance-service/src/modules/approvals/schema.ts` |
| Treasury [`treasury.finance_challans`, `finance_deposits`, `finance_instruments`, `finance_debt`] | | | `services/finance-service/src/modules/treasury/schema.ts` |
| Event `finance.sanction.approved` | | Emitted on sanction approval | `services/finance-service/src/topics.ts` |
| Events `finance.bill.passed`, `finance.bill.mismatch`, `finance.bill.rejected` | bill id, vendor, net | Emitted by bill consumer | `services/finance-service/src/topics.ts` |
| Events `finance.payment.made`, `finance.gl.posted`, `finance.gl.rejected`, `finance.transaction.posted`, `finance.uc.reconciled` | | `finance.transaction.posted` feeds ML anomaly detection | `services/finance-service/src/topics.ts` |
| Events `finance.period.closed`, `finance.period.reopened`, `finance.pfms.batch_signed`, `finance.pfms.batch_released` and masters, recurring, TDS, GST, recon, org-structure `*.created/*.updated` events | | Emitted in the same transaction as the write | `services/finance-service/src/modules/*/consumer.ts` |
| Consumed `procurement.grn.accepted`, `payroll.run.approved`, `payroll.run.disbursed`, `grant.uc.submitted`, `audit.para.pending_recovery`, `revenue.*`, `citizen.*`, `billing.invoice.*`, `meeting.decision.financial`, `ml.prediction.anomaly_detected`, eOffice `finance.*.file_decided` | | | `services/finance-service/src/topics.ts` (`CONSUMED_EVENTS`) |

Delivery uses an outbox written in the business transaction and an inbox (`markProcessed`) for idempotency (`services/finance-service/src/shared/outbox.ts`).

## API surface

About 310 route declarations are registered in `services/finance-service/src/app.ts`, all under `/v1/finance/` except one internal route. The table lists the main families; the route files give the full set. Reads use the reader sets; the role column shows the write role.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET, PATCH | `/v1/finance/sanctions`, `/v1/finance/sanctions/{id}/approve`, `.../reject`, `.../submit-approval` | Sanction lifecycle | Maker create; `finance_admin` approve | `services/finance-service/src/modules/budget/routes.ts` |
| POST, GET | `/v1/finance/budgets`, `/v1/finance/budget-allocations`, `/v1/finance/budget-proposals`, `/v1/finance/allocation-distributions`, `/v1/finance/supplementary-demands`, `/v1/finance/budget-outcomes` | Budget cycle | Finance roles; approvals `finance_admin` | `services/finance-service/src/modules/budget/*-routes.ts` |
| GET | `/v1/finance/budget-monitoring`, `.../exceptions`, `.../summary`, `/v1/finance/commitments` | Monitoring and commitments | Readers | `services/finance-service/src/modules/budget/monitoring-routes.ts`, `services/finance-service/src/modules/subledger/routes.ts` |
| POST, GET, PATCH | `/v1/finance/bills`, `.../bills/{id}/approve`, `.../reject` | Bill lifecycle | Create finance roles; pass `accounts_officer`, `finance_admin` | `services/finance-service/src/modules/payments/routes.ts` |
| POST, GET | `/v1/finance/payments/eft`, `/v1/finance/payments/{id}`, `.../submit-approval` | Payments | Finance roles | `services/finance-service/src/modules/payments/routes.ts` |
| POST, PATCH, GET | `/v1/finance/journals`, `.../{id}/approve`, `.../reject`, `.../reverse`, `/v1/finance/ledger` | General ledger | Maker create; `finance_admin` approve | `services/finance-service/src/modules/gl/routes.ts` |
| GET | `/v1/finance/statements/trial-balance`, `.../balance-sheet`, `.../profit-and-loss`, `.../receipts-payments`, `.../cash-flow`, `.../commercial/*`, `.../fund-wise/*` | Statements | Readers | `services/finance-service/src/modules/financial-statements/*.ts` |
| POST, GET | `/v1/finance/periods/{period}/close`, `.../hard-close`, `.../reopen`, `.../readiness` | Period close | Soft-close finance roles; others `finance_admin` | `services/finance-service/src/modules/period-close/routes.ts` |
| POST, GET | `/v1/finance/year-end/{fy}/close` | Year-end close | `finance_admin` | `services/finance-service/src/modules/year-end/routes.ts` |
| POST, GET | `/v1/finance/challans`, `/deposits`, `/instruments`, `/bank-statements`, `/recon/runs` | Treasury and reconciliation | Finance roles | `services/finance-service/src/modules/treasury/routes.ts` and peers |
| GET, POST | `/v1/finance/vendor-tds`, `/tds-returns`, `/gst/*`, `/pfms/*`, `/traces/*` | Statutory | Finance roles; PFMS release `finance_admin` | `services/finance-service/src/modules/tds/routes.ts` and peers |
| GET | `/internal/v1/scan-link/lookup` | Scanned document link lookup | Internal service path | `services/finance-service/src/modules/scan-link/routes.ts` |
| GET | `/health`, `/ready`, `/metrics` | Operations | Platform | `packages/observability/src/index.ts` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-FIN-001 | performance | Service targets p95 read under 400 ms and command commit under 5 s (stated in the runbook; no load test cited). ⚠ ASSUMPTION — verify | Load test against the runbook SLO |
| NFR-FIN-002 | availability | Target 99.9 percent; recovery point 15 minutes, recovery time 30 minutes (runbook figures). ⚠ ASSUMPTION — verify | DR drill evidence |
| NFR-FIN-003 | security | Every table is under RLS by tenant; consumers run inside a tenant-scoped transaction. | `services/finance-service/migrations/0035_rls_full_tenant_isolation.sql`; cross-tenant read test |
| NFR-FIN-004 | security | Write routes are rate limited (10 per minute on sanctions, bills, payments, journals; global 200 per minute). | `services/finance-service/src/app.ts`; route tests |
| NFR-FIN-005 | security | Bank account, vendor and PAN details are masked; full reveal needs a named role and is audited. | `services/finance-service/src/modules/instruments/account-mask.ts`, `services/finance-service/src/modules/tds/routes.ts` |
| NFR-FIN-006 | audit | Every state change writes an `audit.event.record` event in the same transaction. | `services/finance-service/src/shared/audit-event.ts` |
| NFR-FIN-007 | availability | Commands are idempotent: inbox on message id, deterministic journal ids, unique constraints. | `services/finance-service/src/shared/outbox.ts`, `services/finance-service/src/modules/gl/spine.ts` |
| NFR-FIN-008 | i18n | Dates in IST, stored in UTC; money in paise; Indian digit grouping in display. Display copy is in the web app. | `docs/standards/STYLE-GUIDE.md` |
| NFR-FIN-009 | accessibility | Finance screens must meet WCAG 2.2 AA (GIGW 3.0). Not verifiable from the service code. ⚠ ASSUMPTION — verify | Web audit; `docs/gap-ledger/finance.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| `govt_dept` | Baseline: cash basis, mandatory budget control, government chart of accounts, PFMS, DDO and PAO codes, GFR rules | Yes (source read) |
| `psu` | `govt_owned` flag, company entity type, AS or Ind AS setting, shareholdings, dividends, CSR, disclosures, commercial statements | No: routes read, behaviour not traced |
| `section8` | Fund accounting, nonprofit chart, AS-12 capital grant policy, grants and fund-wise statements | No: routes read, behaviour not traced |
| `msme` | Simplified books, GST-registered flag, sales invoices, GST returns, commercial chart | No: routes read, behaviour not traced |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-FIN-001 | Given a sanction created by officer A, when officer A calls approve, then the command fails with `MAKER_CHECKER_VIOLATION` and the sanction stays `pending_approval`. | FR-FIN-001 |
| AC-FIN-002 | Given a head with no budget provision, when an officer creates a sanction, then the request is refused. | FR-FIN-001 |
| AC-FIN-003 | Given a revised estimate above the budget estimate, when it is set, then `GFR_RULE_11_VIOLATION` is returned. | FR-FIN-002 |
| AC-FIN-004 | Given a source head with Rs 1,00,000 savings, when Rs 1,50,000 is re-appropriated, then `INSUFFICIENT_SAVINGS` is returned. | FR-FIN-002 |
| AC-FIN-005 | Given two bills lodged at the same instant against the last Rs 1,00,000 of an allocation, when both commit, then exactly one succeeds and the other gets `OVER_APPROPRIATION`. | FR-FIN-003 |
| AC-FIN-006 | Given a bill with invoice 5 percent above the GRN and tolerance 2 percent, when it is passed, then the match fails and the bill is not passed. | FR-FIN-004 |
| AC-FIN-007 | Given a bill at stage `section`, when it is approved twice concurrently, then one approval advances it and the other fails with `STAGE_CHANGED`. | FR-FIN-004 |
| AC-FIN-008 | Given the officer who passed a bill, when that officer releases its payment, then `PAYER_IS_PASSER` is returned. | FR-FIN-005 |
| AC-FIN-009 | Given a payment of less than the bill net amount, when it is initiated, then `PAYMENT_AMOUNT_MISMATCH` is returned. | FR-FIN-005 |
| AC-FIN-010 | Given a payment released, then the allocation's committed amount falls and actual rises by the same paise, one GL journal debits Accounts Payable and credits Bank, and a cash-book entry exists. | FR-FIN-005 |
| AC-FIN-011 | Given a manual journal created by officer A, when officer A approves it, then the approval is refused and nothing posts. | FR-FIN-006 |
| AC-FIN-012 | Given an unbalanced journal, when it is submitted, then it is refused and no ledger row is written. | FR-FIN-006 |
| AC-FIN-013 | Given a hard-closed period, when a bill dated in it is passed or a journal is posted, then `PERIOD_CLOSED` is returned. | FR-FIN-006, FR-FIN-007 |
| AC-FIN-014 | Given a hard-closed month and the maker-checker setting on, when a `finance_admin` requests reopen, then the month stays closed until a second `finance_admin` approves. | FR-FIN-007 |
| AC-FIN-015 | Given a period close request with a reason under 10 characters, then validation fails. | FR-FIN-007 |
| AC-FIN-016 | Given a UC larger than the unclaimed sanction, when it is created, then `UC_OVERCLAIM` is returned. | FR-FIN-010 |
| AC-FIN-017 | Given the same `payroll.run.disbursed` event delivered twice, then one journal exists. | FR-FIN-011 |
| AC-FIN-018 | Given a production deployment and a PFMS batch with a mock signature, when release is requested, then release is refused. | FR-FIN-012 |
| AC-FIN-019 | Given a tenant with fund accounting on and no GENERAL fund, when a journal is posted, then `FUND_ACCOUNTING_NOT_READY` is returned. | FR-FIN-013 |
| AC-FIN-020 | Given tenant A's token, when it requests tenant B's journal, then the response is not found. | NFR-FIN-003 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Per-tenant account determination: bill, payment, payroll, depreciation, stores, GRNI and TDS heads are global environment-variable codes (for example `FINANCE_DEP_EXPENSE_CODE`, `PAYROLL_GL_GPF_HEAD`), not a per-tenant mapping table. Only the Accounts Payable control and Bank codes were seen as constants in the consumer. | missing | `services/finance-service/src/modules/gl/system-heads.ts`, `services/finance-service/src/modules/payments/consumer.ts` |
| Tenant-profile rule packs and COA packs (`coaPacks`) are chosen by `coa_template` but the posting rules themselves do not vary by pack; the packs only change the seeded heads. ⚠ ASSUMPTION — verify: "decorative" claim needs review of `@civitasone/tenant-profile`. | partial | `services/finance-service/src/modules/gl/coa-template.ts` |
| Part-payment of a bill is refused; only full payment is supported. | missing | `services/finance-service/src/modules/payments/consumer.ts` |
| PFMS treasury advice, salary bill, status and balance run in sandbox by default and return synthetic `SANDBOX-` references; no real NIC PFMS credentials or DSC have been used in this environment. | stub | `services/finance-service/src/modules/pfms/pfms-client.ts`, `services/finance-service/src/modules/pfms/treasury-stubs.ts` |
| The e-Kuber style PFMS adapter is fail-closed unless `PFMS_ENABLED` is true. | partial | `services/finance-service/src/modules/pfms/adapter.ts` |
| Anomaly detection returns no rolling statistics (`getCategoryVendorStats` returns null), so no anomaly is raised from local data until ML events arrive. | stub | `services/finance-service/src/modules/anomaly/consumer.ts` |
| TDS section and rate table is not independently verified against the current Finance Act. | partial | `services/finance-service/src/modules/tds/section-rates.ts` |
| GST rate, HSN and SAC master seed values are placeholders flagged `verify_by_ca`. | partial | `services/finance-service/src/modules/gst/schema.ts`, `services/finance-service/src/modules/gst/gst-rates.ts` |
| GST return version configuration is a placeholder from secondary sources. | partial | `services/finance-service/src/modules/gst-returns/config.ts` |
| Reconciliation write-off second-approval threshold is a placeholder (Rs 50,000) until Finance sets the figure. | partial | `services/finance-service/src/modules/recon/writeoff-policy.ts` |
| The duplicate vendor-bill-number refusal is on by default (DEF-48); `FINANCE_VENDOR_BILL_NO_UNIQUE=0` opts out. | partial | `services/finance-service/src/modules/payments/domain.ts` |
| `docs/runbooks/finance.md` documents `/ops/dlq`, `/ops/circuit-breakers`, `/ops/consumer-status`, `/ops/outbox-relay` and tables `finance.gl_entries`, `finance.payments`, `finance.outbox`. A search of the service and `packages/observability` found only `/health`, `/ready` and `/metrics`, and no such tables. The runbook may describe a different or planned deployment. | drift | `docs/runbooks/finance.md`, `packages/observability/src/index.ts` |
| No FRS exists for `services/billing-service` (plans, invoices, gateways, e-invoice, GSTN). | missing | `services/billing-service/src/app.ts` |
| `docs/gap-ledger/finance.md` shows all 297 items closed; it tracks web page gaps, not service-level behaviour, so a closed ledger does not mean these gaps are closed. | note | `docs/gap-ledger/finance.md` |
| Segment add-ons (PSU, Section 8, MSME) were not traced end to end for this draft. | partial | see Segment variations |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Map each FR to the owning BRD section in `docs/product/CIVITASONE-MASTER-BRD.md`. | Finance domain | open |
| 2 | Confirm NFR-FIN-001 and NFR-FIN-002 figures with load-test and DR-drill evidence. | SRE | open |
| 3 | Confirm whether the runbook `/ops/*` endpoints and table names belong to another deployment or are out of date. | SRE | open |
| 4 | Confirm the "rule packs are decorative" finding against `@civitasone/tenant-profile`. | Finance domain | open |
| 5 | Set the real write-off second-approval threshold and the three-way-match tolerance for government tenants. | Finance domain | open |
| 6 | Verify the year-end close refusal list (FR-FIN-008). | Finance domain | open |
| 7 | Decide the file name: `DOC-STANDARD.md` names FRS files `FRS-<MODULE>.md`; this file is `FRS.md` under `docs/specs/finance/` as requested. | Platform Docs | open |
| 8 | Statutory references (GFR rule numbers, TDS sections) come from code comments and need legal and tax review. | Finance domain | open |
| 9 | Route count (about 310) is an approximate grep count and not a verified figure. | Finance domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer (Finance domain) | Initial draft grounded in `services/finance-service` |
