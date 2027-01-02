---
title: "Orphan Events — Class (a) Follow-up (consumers to be built)"
doc_type: register
status: draft
owner: Platform Architecture
segments: []
version: 1.0.0
last_updated: 2027-01-02
grounded_in:
  - tests/contract/cross-service-events.allowlist.ts
  - tests/contract/cross-service-events.no-consumer.ts
  - tests/contract/known-defects.json (orphanEvents baseline)
  - packages/schemas/src/**/events (EVENTS maps)
---

# Orphan events: class (a) follow-up (consumers to be built)

Source: PR #1929 (Architecture Guard + Contract Tests), owner decision 2026-10-07: "ok accepting your reccommendation".

These 35 topics are declared in `EVENTS` and genuinely emitted, but no service consumes them. They look like missing integrations (payments, ledger, notifications, dispatch). They are tracked debt, baselined in `tests/contract/known-defects.json` (`orphanEvents`, count 946), so the ratchet can only go down. Building each consumer is a separate follow-up; when one lands, remove its topic from the baseline (`BASELINE_WRITE=1 npx vitest run tests/contract/lib/baseline.test.ts`).

The other 247 new orphans are fire-and-forget audit/status events, allow-listed under `NO CONSUMER BY DESIGN (audit/status)` in `tests/contract/cross-service-events.no-consumer.ts`.

The probable consumer is a judgement from the topic name and emit site, not a verified integration map. The introducing PR is the first commit that added the topic string (`git log -S`); #614 is the large bulk commit that added the events maps for about 17 municipal services.

| Topic | Producing service | Probable consumer | Introduced by (merged PR) |
|---|---|---|---|
| `admin.tenant.lifecycle_notification` | admin-service | notification-service | #1832 |
| `citizen.service_request.submitted` | citizen-service | notification-service / crm-service | #1097 |
| `citizen.service_request.status_changed` | citizen-service | notification-service | #1097 |
| `crm.service_request.citizen_notified` | crm-service | notification-service | #1861 |
| `estab.consumable.reorder_required` | estab-service | inventory-service / procurement-service | #648 |
| `event.deposit.decided` | event-service | refund-service | #614 |
| `grant.uc.sod_violation` | grant-service | admin/audit alerting (compliance) | #805 |
| `hrms.employee.transferred` | hrms-service | payroll-service / attendance | #1552 |
| `inventory.payment.blocked` | inventory-service | finance-service (AP) | #644 |
| `inventory.payment.released` | inventory-service | finance-service (AP) | #644 |
| `inventory.srn.signed` | inventory-service | finance-service (AP) | #644 |
| `market.demand.generated` | market-service | revenue-service / finance-service | #614 |
| `market.demand.payment_recorded` | market-service | revenue-service / finance-service | #614 |
| `market.demand.waived` | market-service | revenue-service / finance-service | #614 |
| `parking.violation.paid` | parking-service | revenue-service / finance-service | #614 |
| `payroll.arrear.decided` | payroll-service | hrms-service / finance-service | #1821 |
| `payroll.correction.decided` | payroll-service | hrms-service / finance-service | #1761 |
| `payroll.flex_election.decided` | payroll-service | hrms-service | #1824 |
| `payroll.return_filing.recorded` | payroll-service | finance-service / compliance | #1823 |
| `procurement.grn.amended` | procurement-service | inventory-service | #646 |
| `procurement.po.dispatch_rejected` | procurement-service | vendor-service / notification-service | #1866 |
| `procurement.rfq.awarded` | procurement-service | vendor-service / procurement PO flow | #1229 |
| `refund.disbursement.initiated` | refund-service | finance-service (ledger) | #614 |
| `refund.disbursement.completed` | refund-service | finance-service (ledger) | #614 |
| `refund.disbursement.failed` | refund-service | finance-service (ledger) | #614 |
| `refund.reconciliation.reconciled` | refund-service | finance-service (ledger) | #614 |
| `roadcut.deposit.decided` | roadcut-service | refund-service | #614 |
| `sewerage.bill.generated` | sewerage-service | revenue-service / finance-service | #614 |
| `sewerage.bill.paid` | sewerage-service | revenue-service / finance-service | #614 |
| `shop.application.fee_payment_recorded` | shop-service | finance-service | #614 |
| `shop.renewal.fee_payment_recorded` | shop-service | finance-service | #826 |
| `building.application.fee_payment_recorded` | building-service | finance-service | #614 |
| `trade.application.fee_payment_recorded` | trade-service | finance-service | #614 |
| `vendor.lifecycle.decided` | vendor-service | vendor-service licence updater (nothing updates `vendor_licences`; see `lifecycle/consumer.ts:252-260`) | #614 |
| `vendor.licence.fee_recorded` | vendor-service | finance-service | #614 |

## Added 2026-12-12 (DEF-49, PR #2759): physical-count variance GL posting

- `stock.physical.approved` (stock-service) is tracked debt, baselined in `known-defects.json` (`orphanEvents`, now 947). GAP-INV "physical-count variance GL posting": an approved count adjusts on-hand inside stock-service but its shrinkage/surplus is never posted to the GL. This is a PRE-EXISTING inventory gap (the pre-DEF-49 direct adjustment never posted either), not part of DEF-49. Probable consumer: finance-service, needing an `adjustment` kind in `gl/inventory-movement.ts`, shrinkage/surplus heads and the variance value in the event payload.
- `stock.physical.pending_approval` and `stock.physical.rejected` are allow-listed no-consumer-by-design audit/status events under a separate decision, owner decision 2026-12-12 (UAT completion session); their effect is carried by `finance.audit.event`.

## Added 2027-01-02 (Court Wave 8, mediation §29)

- `court.mediation.compromise_referred` (court-service) is tracked debt, allow-listed as `PLANNED` (NOT no-consumer-by-design): when a settled mediation is referred for compromise, the order module should create the compromise decree/order (§29 / §23) from the event payload (`mediationId`, `caseId`, `settlementSummary`, `settlementAmountMinor` as a paise string, `settlementDate`). That order-module consumer is deferred; until it lands, the hand-off is event-only and no decree is created. The other seven `court.mediation.*` events are audit/status facts under the 2026-10-07 decision.

## Related (left in their current class)
- `parking.pass.created` (parking-service, class b): carries an amount and a paymentRef but no challan, so a finance/revenue consumer may eventually be wanted. Review when scheduling the parking payment consumers.
- `admin.tenant.reactivated` (admin-service, class b): sibling of `admin.tenant.lifecycle_notification` (class a); review together when the tenant-lifecycle notification consumer is built.

## Added 2027-01-02 (Court Wave 9, case-allocation §16/§45)
Kept in the court-service PRODUCER_ONLY_ALLOWLIST so the contract gate stays green, but these are DEFERRED hand-offs, not "no consumer by design":
- `court.allocation.allocated` (court-service, `CaseAllocated` §45): needs consumers for officer/party notification (notification-service), cause-list/hearing scheduling (court-service cause-list), and case-registry assigned bench/officer.
- `court.allocation.transferred` (court-service): same three — notify the new officer and parties, re-list on the cause list, update the registry's assigned bench.
- `court.allocation.recused` (court-service): notification of the recusal, cause-list re-listing, registry update.
- `court.allocation.conflict_declared` is an honest audit/status fact (conflict-rule history); no consumer expected.

### Estab post-register (sanctioned-strength control), 2027-01-02

Kept in the PRODUCER_ONLY_ALLOWLIST so the contract gate stays green, but the first three are DEFERRED hand-offs, not "no consumer by design":
- `estab.post.sanctioned` (estab-service, `posts.sanctioned_posts` create / temporary sanction): needs consumers in hrms-service (vacancy and recruitment-requisition feed), payroll-service (post-keyed pay-bill validation) and the budget side (post-based budget).
- `estab.post.abolished` (estab-service): hrms-service must surface any incumbent of an abolished line for absorption or redeployment; payroll-service must stop keying pay to it.
- `estab.post.revised` (estab-service, convert / upgrade / downgrade; carries `oldPostId` and `newPostId`): hrms-service must re-point incumbency to the successor line and payroll-service its post-keyed pay.
- `estab.post_roster.point_changed` is an honest audit/status fact (reservation roster history); no consumer expected now.

Related cross-service input that is NOT yet wired (no topic invented): the filled count per post is caller-supplied through `POST /v1/estab/post-register/posts/:id/filled-count` (`source: manual|hrms`). The follow-up is an hrms-service posting/incumbency signal (e.g. an `hrms.posting.incumbency_changed` event keyed by post number) consumed by estab-service to write `posts.post_filled_counts` with `source = hrms`.
## Added 2027-01-02 (payroll-service: government loans & advances, employee claims)
Kept in the PRODUCER_ONLY_ALLOWLIST so the contract gate stays green. `payroll.advance.sanctioned` and `payroll.claim.sanctioned` are honest audit/status facts (sanction history; the `audit.event.record` is emitted in the same transaction). The other three are DEFERRED hand-offs, not "no consumer by design":
- `payroll.advance.disbursed` (payroll-service): needs a finance-service consumer that books the disbursement of the advance as an employee advance receivable (HBA / vehicle / computer / festival / generic). Payload: `advanceId`, `employeeId`, `typeCode`, `principalMinor` (paise string), `recoveryStartPeriod`.
- `payroll.advance.recovered` (payroll-service): one per advance per payroll run; needs a finance-service consumer that clears the receivable against the salary recovery. Payload: `advanceId`, `employeeId`, `runId`, `period`, `principalMinor`, `interestMinor` (paise strings), `closed`.
- `payroll.claim.payment_recorded` (payroll-service): needs an employee notification consumer and a finance-service reimbursement booking. The cash effect already reaches the employee through the approved `payroll.payroll_reimbursements` row the payroll run pays. Payload: `claimId`, `employeeId`, `claimType`, `amountMinor` (paise string), `period`, `reimbursementId`.
