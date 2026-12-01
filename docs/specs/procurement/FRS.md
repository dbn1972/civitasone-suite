---
title: "Procurement - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Procurement domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: GFR/CVC rules are coded for government departments; PSU/Section 8/MSME behaviour is not separately implemented (see Segment variations)
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/procurement-service/src/modules/ (indent, tender, rfq, po, po-approval, grn, three-way-match, security, vendor, vendor-blacklist, gfr, gem, cppp, gepnic, planning, payments, auction)
  - services/procurement-service/src/topics.ts
  - services/procurement-service/migrations/
  - services/contract-service/src/modules/
  - services/inventory-service/src/modules/movements/consumer.ts
  - services/inventory-service/DEPRECATED.md
  - services/asset-service/src/modules/register/consumer.ts
  - services/vendor-service/src/modules/registrations/
  - docs/runbooks/procurement.md
  - docs/gap-ledger/procurement.md
---

# Procurement - Functional Requirements Specification

## Purpose

This document specifies what the procurement domain does today, from indent to goods receipt and stock. It is for product owners, QA and auditors. Behaviour claims cite code. Anything not built is listed under Gaps and is not described as a feature.

## Scope

In scope: `procurement-service` (indent, annual plan, RFQ, two-bid tender, e-auction, PO and amendments, GRN and inspection, three-way match, EMD/PBG, vendor master, blacklist and debarment, GeM/CPPP/GePNIC adapters), plus its hand-offs to `inventory-service`, `asset-service` and `contract-service`.

Out of scope:
- `vendor-service`. Despite the name it handles street-vendor registration, licences and zone allocation, not supplier master data (`services/vendor-service/src/modules/registrations/`, `licences/`, `lifecycle/`, `committee/`). Supplier master lives in `procurement-service` (`modules/vendor/`).
- `services/inventory-service/` is the canonical stock service; `stock-service` is legacy (`services/inventory-service/DEPRECATED.md`). Stock internals (costing, cycle count) are not specified here.
- Finance posting of bills and payments.

Segments: written against the government-department baseline (GFR 2017 bands). ⚠ ASSUMPTION — verify other segments.

## Module overview

Chain: indent -> (annual plan) -> RFQ or tender (GeM / CPPP / GePNIC as adapters) -> technical evaluation -> financial opening -> L1 award -> PO -> approval -> dispatch -> GRN and inspection -> three-way match -> `procurement.grn.accepted` -> stock receipt (inventory-service) and asset registration (asset-service) -> finance bill.

The service runs on port 3008 against `civitas_procurement` (`docs/runbooks/procurement.md`). All writes are asynchronous: a route publishes a command from `COMMANDS` and a consumer applies it (`services/procurement-service/src/topics.ts`). Governing BRD: ⚠ ASSUMPTION — verify; no procurement BRD was located during this pass.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `procurement_officer` | Create indents, tenders, RFQs, POs, GRNs, EMD/PBG, plans | Approve annual plans; change PO approval settings | `modules/indent/routes.ts:13`, `modules/planning/routes.ts:13-14`, `modules/po-approval/routes.ts:27-29` |
| `procurement_admin` | All officer actions; approve plans and PO amendments; configure PO approval matrix; accept or reject GRN | - | `modules/planning/routes.ts:14`, `modules/po-approval/routes.ts:29`, `modules/grn/routes.ts:17` |
| `super_admin` | Same as admin; only role that may switch a Finance tenant to local PO approval | - | `modules/po-approval/routes.ts:69` |
| `store_officer` | Create and read GRNs | Accept or reject GRN | `modules/grn/routes.ts:15,17` |
| `warehouse_officer` | Accept or reject GRN | Create GRN | `modules/grn/routes.ts:17,67,76` |
| `audit_officer`, `finance_officer` | Read indents, tenders, POs, GRNs, EMD/PBG | Any write | `modules/indent/routes.ts:14`, `modules/tender/routes.ts:23` |
| `bid_opening_committee` | See bidder identities before bids are opened (every view audited) | - | `modules/tender/domain.ts` (`BID_OPENING_COMMITTEE_ROLES`) |
| `vendor_portal` | Submit auction bids | All other actions | `modules/auction/routes.ts:36` |

## Functional behaviours

### FR-PROC-001: Raise and approve an indent

- **Trigger / precondition:** A `procurement_officer`, `procurement_admin` or `super_admin` calls `POST /v1/procurement/indents`.
- **Main flow:**
  1. The route returns 202 with a task id and may add a duplicate warning (`modules/indent/routes.ts:16-22`).
  2. The indent moves draft -> pending -> approved (or rejected, or tender_required), then closed.
  3. On approval the service emits `procurement.indent.approved`.
- **Alternate / error flows:** An invalid transition returns `INVALID_TRANSITION`. Approving your own indent returns `SOD_VIOLATION`.
- **Postcondition:** An approved indent can back a PO or tender.
- **Source (path):** `modules/indent/domain.ts:8-30`, `modules/indent/routes.ts:22-60`

### FR-PROC-002: Intake of committee decisions

- **Trigger / precondition:** `meeting.decision.procurement` arrives from meeting-service.
- **Main flow:** The service opens a pending-review intake item. It never creates an indent automatically. A procurement user reviews it with `PATCH /v1/procurement/resolution-intake/:id/review`.
- **Alternate / error flows:** none found.
- **Postcondition:** A reviewed intake item exists for manual indent creation.
- **Source (path):** `services/procurement-service/src/topics.ts` (`meetingDecisionProcurement`), `modules/resolution-intake/routes.ts:23-40`

### FR-PROC-003: Annual procurement plan

- **Trigger / precondition:** An officer creates a plan or aggregates approved indents (`POST /v1/procurement/plans/aggregate-from-indents`).
- **Main flow:** Submit, then approve or reject (admin only), then link a tender to the plan.
- **Alternate / error flows:** Officers cannot approve or reject.
- **Postcondition:** `procurement.plan.approved` is emitted on approval.
- **Source (path):** `modules/planning/routes.ts:18-75`, `services/procurement-service/src/topics.ts`

### FR-PROC-004: Choose a procurement mode by value (GFR)

- **Trigger / precondition:** A tender is created with an estimated value in paise.
- **Main flow:** `assertModeAllowedForValue` rejects a lower-rigour mode than the band requires. GeM and single-source are allowed at any value.
- **Alternate / error flows:** A violation returns 400 `GFR_MODE_NOT_ALLOWED`. A closing date in the past returns 422 `CLOSING_DATE_PAST`.
- **Postcondition:** Only a permitted mode reaches publication.
- **Source (path):** `modules/gfr/mode-bands.ts`, `modules/tender/commands.ts:21-38`

### FR-PROC-005: Two-bid tender lifecycle

- **Trigger / precondition:** An officer creates a tender and attaches a NIT document.
- **Main flow:**
  1. Publish (`POST /v1/procurement/tenders/:id/publish`). The service returns 409 `NIT_REQUIRED` if no NIT is attached.
  2. Vendors bid while the tender is `published` and before the closing date. A second bid from the same vendor returns 409 `DUPLICATE_BID`.
  3. Technical evaluation, then financial opening, only for technically qualified bids.
  4. Award to L1: the lowest financial bid among qualified, non-blacklisted bidders, with a deterministic tie-break.
- **Alternate / error flows:** Statuses are draft, published, technical_evaluation, financial_evaluation, awarded, cancelled. Awarded and cancelled are final. Opening a financial envelope for a non-qualified bid returns `BID_NOT_QUALIFIED`.
- **Postcondition:** Award emits `procurement.tender.awarded` and a PO create command.
- **Source (path):** `modules/tender/domain.ts:33-110`, `modules/tender/commands.ts:55-150`, `modules/tender/consumer.ts:233-335`

### FR-PROC-006: Segregation of duties on award

- **Trigger / precondition:** Someone approves the award.
- **Main flow:** The approver must differ from the tender creator and from the technical evaluator.
- **Alternate / error flows:** The route returns 403 `SOD_VIOLATION`.
- **Postcondition:** No single actor can create, qualify and award a tender.
- **Source (path):** `modules/tender/domain.ts:10-26`, `modules/tender/commands.ts:148`

### FR-PROC-007: Sealed bidder identities

- **Trigger / precondition:** A user requests the bid list while the tender is draft or published, or was cancelled before any bid was opened.
- **Main flow:** Bidder names are hidden. Only `bid_opening_committee` may see them, and each view writes an audit event with counts only.
- **Alternate / error flows:** Other roles, including `super_admin`, get no fast path.
- **Postcondition:** Sealed-bid confidentiality holds until opening.
- **Source (path):** `modules/tender/domain.ts` (`isBidderIdentitySealed`), `modules/tender/routes.ts:25-65`

### FR-PROC-008: Tender documents, corrigenda and pre-bid queries

- **Trigger / precondition:** An officer works on a tender.
- **Main flow:** Add documents, issue and republish corrigenda, record and answer pre-bid queries, then publish the answer.
- **Alternate / error flows:** none found.
- **Postcondition:** A published corrigendum emits `procurement.tender.corrigendum_published`.
- **Source (path):** `modules/tender/docs-routes.ts:27-92`

### FR-PROC-009: RFQ

- **Trigger / precondition:** `POST /v1/procurement/rfqs`.
- **Main flow:** Create, collect vendor responses, close, award. Close and award emit `procurement.rfq.closed` and `procurement.rfq.awarded`.
- **Alternate / error flows:** none found.
- **Postcondition:** An awarded RFQ.
- **Source (path):** `modules/rfq/routes.ts:23-122`, `migrations/0034_rfq_lifecycle.sql`

### FR-PROC-010: Create a PO

- **Trigger / precondition:** `POST /v1/procurement/pos` (or `/purchase-orders`), or a tender award.
- **Main flow:**
  1. The route returns 202. The consumer rejects a PO for a blacklisted or centrally debarred vendor (by PAN) and emits `procurement.po.vendor_blacklisted`.
  2. A PO above Rs 1,000 needs a `sanctionRef`. The route returns 422 up front.
  3. The consumer checks finance budget. If funds are short it emits `procurement.po.budget_exceeded`.
  4. A tenant with Finance routes approval through workflow `procurement_po_approval`.
- **Alternate / error flows:** A tenant without Finance may approve locally using a value-threshold matrix (`PATCH /v1/procurement/pos/:id/approve`). Switching a Finance tenant to local approval needs `super_admin`. Statuses: draft, pending, approved, rejected, gem_placed, dispatched, closed, cancelled. An approved PO cannot be rejected.
- **Postcondition:** An approved PO emits `procurement.po.approved`.
- **Source (path):** `modules/po/consumer.ts:200-270`, `modules/po/domain.ts:11-60`, `modules/po-approval/routes.ts:49-117`, `services/procurement-service/src/shared/sanction-threshold.ts`

### FR-PROC-011: PO amendment, milestones and closure

- **Trigger / precondition:** An officer requests an amendment on a PO.
- **Main flow:** Request, then approve or reject (admin). Add and update milestones. Close the PO.
- **Alternate / error flows:** none found.
- **Postcondition:** `procurement.po.amended` and `procurement.po.closed` are emitted.
- **Source (path):** `modules/po/amendment-routes.ts:27-85`

### FR-PROC-012: GeM order

- **Trigger / precondition:** `POST /v1/procurement/pos/gem` or `/gem/orders`, with `GEM_ENABLED=true`.
- **Main flow:** The service checks the blacklist, records the PO as `gem_placed`, and calls the GeM adapter.
- **Alternate / error flows:** With GeM disabled the adapter fails closed with `INTEGRATION_DISABLED`.
- **Postcondition:** A GeM-placed PO.
- **Source (path):** `modules/po/routes.ts:262`, `modules/po/consumer.ts:490-500`, `modules/gem/adapter.ts:92,131`

### FR-PROC-013: Goods receipt and inspection

- **Trigger / precondition:** A `procurement_officer`, `procurement_admin`, `super_admin` or `store_officer` creates a GRN against a PO.
- **Main flow:**
  1. The service checks the PO exists, the vendor matches, and each line matches a PO line.
  2. A warehouse officer inspects and accepts or rejects. Statuses: draft, under_inspection, accepted, rejected, partial.
  3. Accepted quantity cannot exceed received or ordered quantity. Cumulative receipt per PO line is capped.
  4. Partial deliveries are valid. The PO stays open for the balance.
- **Alternate / error flows:** Errors include `PO_NOT_FOUND`, `VENDOR_PO_MISMATCH`, `PO_LINE_NOT_FOUND`, `INVALID_QTY`, `OVER_ACCEPT`, `GRN_NOT_INSPECTABLE`, `GRN_NOT_AMENDABLE`, `GRN_NO_RECEIVING_STORE`, `UNKNOWN_ITEM_CODE`, `UNKNOWN_STORE`. The inspector must differ from the creator (`SOD_VIOLATION`, 403).
- **Postcondition:** An accepted GRN emits `procurement.grn.accepted`. A failed match emits `procurement.three_way_match.failed` and `procurement.grn.rejected`.
- **Source (path):** `modules/grn/commands.ts:25-185`, `modules/grn/domain.ts`, `modules/grn/consumer.ts:296-325`

### FR-PROC-014: Three-way match (PO, GRN, invoice)

- **Trigger / precondition:** `POST /v1/procurement/three-way-match` or `/matches/invoice`.
- **Main flow:** Three axes are checked against tenant tolerance: quantity, price and total. An invoice above the PO amount is always a mismatch. At 90% of the PO amount the result carries a near-cap warning.
- **Alternate / error flows:** Defaults are 0% quantity, 2% price, 5% total unless the tenant has its own row.
- **Postcondition:** A `matched` or `mismatch` result.
- **Source (path):** `modules/three-way-match/domain.ts:20-125`, `migrations/0033_three_way_match_tolerance_config.sql`

### FR-PROC-015: Stock and asset receipt

- **Trigger / precondition:** `procurement.grn.accepted` is consumed.
- **Main flow:** inventory-service posts a receipt for non-fixed-asset lines with accepted quantity above zero into the GRN's store. asset-service registers capital lines.
- **Alternate / error flows:** No receiving store, an unknown store or an unknown item code refuses the message (`GRN_NO_RECEIVING_STORE`, `UNKNOWN_STORE`). The transaction rolls back so a re-driven message retries.
- **Postcondition:** Stock movement exists, deduplicated per GRN.
- **Source (path):** `services/inventory-service/src/modules/movements/consumer.ts:172-200`, `services/asset-service/src/modules/register/consumer.ts:101`

### FR-PROC-016: EMD and performance security

- **Trigger / precondition:** An officer records EMD or PBG.
- **Main flow:** Collect, then refund or forfeit (EMD), release or forfeit (PBG). Amounts must be positive paise. Updates use optimistic locking.
- **Alternate / error flows:** `INVALID_EMD_TRANSITION`, `INVALID_PBG_TRANSITION`, `INVALID_AMOUNT`.
- **Postcondition:** Events `procurement.emd.*` and `procurement.pbg.*`.
- **Source (path):** `modules/security/routes.ts:20-76`, `modules/security/domain.ts`

### FR-PROC-017: Vendor master, blacklist and debarment

- **Trigger / precondition:** An officer manages a supplier.
- **Main flow:** Create, empanel, suspend, blacklist (tenant scope), reinstate. A central (CVC/government-wide) debarment list is keyed by PAN and blocks POs in every tenant that checks it. Bank and identity fields are encrypted and revealed only through an audited, reasoned call.
- **Alternate / error flows:** The bank account is write-only and cannot be revealed (422).
- **Postcondition:** `procurement.vendor.blacklisted` is emitted.
- **Source (path):** `modules/vendor/routes.ts:52-161`, `modules/vendor-blacklist/routes.ts:46-106`, `modules/vendor/pii-reveal.ts:46`, `migrations/0011_central_debarment.sql`, `migrations/0012_vendor_pii_encryption.sql`

### FR-PROC-018: Vendor performance and show-cause

- **Trigger / precondition:** Performance events arrive, including `contract.contract.terminated`.
- **Main flow:** Recompute the scorecard. Issue a show-cause notice, the vendor responds or appeals, an officer decides. A debarment can be proposed (`procurement.vendor.debarment_proposed`).
- **Alternate / error flows:** none found.
- **Postcondition:** A scorecard and show-cause record.
- **Source (path):** `modules/vendor/scorecard-routes.ts:19-71`, `services/procurement-service/src/topics.ts`

### FR-PROC-019: E-auction, advances and debit notes

- **Trigger / precondition:** An officer creates an auction, advance or debit note.
- **Main flow:** Create auction, vendors bid via `vendor_portal`, close auction (`procurement.auction.closed`). Advances and debit notes are created and listed under `/payments`.
- **Alternate / error flows:** none found.
- **Postcondition:** Auction closed with bids recorded.
- **Source (path):** `modules/auction/routes.ts:15-60`, `modules/payments/routes.ts:29-80`

### FR-PROC-020: Contracts (hand-off)

- **Trigger / precondition:** A contract is created in contract-service.
- **Main flow:** Draft, submit for approval, approve, activate, amend, close or terminate, with milestones, bonds, obligations, renewals, e-sign and rate contracts. Termination feeds vendor performance (FR-PROC-018).
- **Alternate / error flows:** There is no code link from tender award to contract creation (see Gaps).
- **Postcondition:** An active contract record.
- **Source (path):** `services/contract-service/src/modules/contracts/`, `services/contract-service/migrations/0002_lifecycle.sql`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-PROC-001 | Mode floors by estimated value: up to Rs 25,000 direct purchase (GFR R.154); up to Rs 2,50,000 committee/GeM (R.155); up to Rs 50,00,000 limited tender (R.162); above that advertised tender (R.161). GeM (R.149) and single-source (R.166) are allowed at any value. A higher-rigour mode is always allowed. | `modules/gfr/mode-bands.ts` |
| BRL-PROC-002 | Money is stored in paise as bigint. No floats. | `modules/gfr/mode-bands.ts`, `modules/po/domain.ts` |
| BRL-PROC-003 | A PO or tender award above Rs 1,000 must cite a budget sanction. Tenants in local-approval mode are not held for one on award. | `shared/sanction-threshold.ts`, `modules/tender/consumer.ts:236,285` |
| BRL-PROC-004 | Maker and checker differ on indents, tender awards, PO approval and GRN inspection. | `modules/indent/domain.ts:27`, `modules/tender/domain.ts:10-26`, `modules/po-approval/routes.ts:110`, `modules/grn/commands.ts:98` |
| BRL-PROC-005 | A blacklisted or centrally debarred vendor cannot receive a PO or win a tender. | `modules/po/consumer.ts:207-224`, `modules/tender/domain.ts` (`determineL1`) |
| BRL-PROC-006 | A tender cannot be published without a NIT. Bids are accepted only while published and before closing. One bid per vendor. | `modules/tender/commands.ts:62-99` |
| BRL-PROC-007 | Financial envelopes open only in financial_evaluation and only for technically qualified bids. | `modules/tender/domain.ts:106-109` |
| BRL-PROC-008 | Cumulative GRN receipt per PO line cannot exceed the PO line. | `modules/grn/domain.ts` (over-receipt guard) |
| BRL-PROC-009 | Invoice above PO amount is always a mismatch. Warn at 90%. | `modules/three-way-match/domain.ts` (`INVOICE_WARN_PCT`) |
| BRL-PROC-010 | Local PO approval cannot be used by a tenant licensed for Finance, except by `super_admin`. | `modules/po-approval/routes.ts:69,99` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `procurement_indents`, `_indent_items` | status (draft/pending/tender_required/approved/rejected/closed) | | `migrations/0001_init.sql`, `modules/indent/domain.ts` |
| `procurement_tenders`, `_tender_bids`, `_tender_financial_bids` | status, sanctionRef, bidClosingDate | Two-envelope | `migrations/0003_rfq_tender.sql`, `0008_competitive_procurement.sql` |
| `procurement_pos`, `_po_items`, `_po_amendments`, `_po_milestones` | status, poNo, sanctionRef | Gapless PO number | `migrations/0001_init.sql`, `0022_po_work_order.sql` |
| `procurement_grns`, `_grn_items`, `_inspections` | status, poRef, storeId | | `migrations/0030_grn_under_inspection_status.sql` |
| `three_way_match`, `three_way_match_config` | variance columns, tolerance % | Tenant row else platform row | `migrations/0031`, `0033` |
| `procurement_emd`, `procurement_pbg` | amount (paise), version | Optimistic lock | `modules/security/repo.ts` |
| `procurement_vendors`, `vendor_blacklist`, `procurement_vendor_scorecards` | PAN (encrypted), status | Central scope visible across tenants | `migrations/0012`, `0040` |
| Events produced | `procurement.indent.approved`, `po.approved`, `grn.accepted`, `grn.rejected`, `tender.awarded`, `vendor.blacklisted`, `three_way_match.failed` | Through outbox | `services/procurement-service/src/topics.ts` |
| Events consumed | `procurement.po.file_decided`, `procurement.award.file_decided`, `meeting.decision.procurement`, `contract.contract.terminated`, `legal.contract_review.cleared` | | `services/procurement-service/src/topics.ts` |

Tenant isolation uses row-level security (`migrations/0010_rls_tenant_isolation.sql`, `0013_rls_full_tenant_isolation.sql`).

## API surface

All routes live under `/v1/procurement` and are served by `services/procurement-service/src/modules/*/routes.ts`.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST / PATCH | `/indents`, `/indents/:id/approve`, `/indents/:id/reject` | Raise, approve, reject indent | procurement roles | `modules/indent/routes.ts:22-54` |
| POST / PATCH | `/plans`, `/plans/aggregate-from-indents`, `/plans/:id/submit|approve|reject`, `/plans/:id/link-tender` | Annual plan | write; approve admin | `modules/planning/routes.ts` |
| POST | `/tenders`, `/tenders/:id/publish`, `/tenders/:id/bids`, `/tenders/:id/technical-evaluation`, `/tenders/:id/open-financial`, `/tenders/:id/award` | Tender lifecycle | procurement roles | `modules/tender/routes.ts` |
| POST / PATCH | `/tenders/:id/documents`, `/corrigenda`, `/prebid-queries` | Tender documents | procurement roles | `modules/tender/docs-routes.ts` |
| POST | `/rfqs`, `/rfqs/:id/respond|close|award` | RFQ | procurement roles | `modules/rfq/routes.ts` |
| POST / PATCH | `/pos`, `/pos/:id/submit-approval`, `/pos/:id/approve`, `/pos/:id/reject`, `/pos/:id/dispatch`, `/pos/gem`, `/pos/:id/amendments`, `/pos/:id/milestones`, `/pos/:id/close` | PO | procurement roles | `modules/po/routes.ts`, `modules/po-approval/routes.ts`, `modules/po/amendment-routes.ts` |
| GET | `/pos/:id/pdf`, `/pos/:id/download`, `/grns/:id/pdf` | Print | reader roles | `modules/po-print/routes.ts` |
| POST / PATCH | `/grns`, `/grns/:id/accept|reject`, `/grns/:id` | GRN | accept/reject warehouse | `modules/grn/routes.ts` |
| POST / GET | `/three-way-match`, `/matches/invoice` | Match | procurement roles | `modules/three-way-match/routes.ts` |
| POST | `/emd`, `/emd/:id/forfeit|refund`, `/pbg`, `/pbg/:id/forfeit|release` | Security deposits | procurement roles | `modules/security/routes.ts` |
| POST / PATCH | `/vendors`, `/vendors/:id/empanel|suspend|blacklist`, `/central-debarment`, `/vendors/:vendorId/scorecard`, `/show-cause` | Vendor | procurement roles | `modules/vendor/`, `modules/vendor-blacklist/` |
| POST | `/pii/reveal` | Audited reveal of vendor PII | officer roles | `modules/vendor/pii-reveal.ts:46` |
| GET | `/gem/products`, `/gem/integration/*`, `/cppp/tenders`, `/gepnic/tenders` | Portal adapters | procurement roles | `modules/gem/`, `modules/cppp/`, `modules/gepnic/` |
| GET | `/gfr/mode-bands`, `/dashboard`, `/approvals` | Reference and dashboards | reader roles | `modules/gap/routes.ts:177`, `modules/dashboard/routes.ts` |

The contract API is `/v1/contract/*` (`services/contract-service/src/modules/`).

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-PROC-001 | availability | Tier 2: 99.9% availability, p95 read under 400 ms, DLQ = 0 (target stated in the runbook) | `docs/runbooks/procurement.md` header; not measured here |
| NFR-PROC-002 | security | Tenant data isolated by row-level security | `services/procurement-service/migrations/0010_rls_tenant_isolation.sql`, `tests/` |
| NFR-PROC-003 | security | Vendor PAN and identity fields encrypted at rest; reveal audited | `migrations/0012_vendor_pii_encryption.sql`, `modules/vendor/pii-reveal.ts` |
| NFR-PROC-004 | audit | Mutations write audit events; sealed-bid views are audited | `modules/tender/routes.ts:25`, `modules/po-approval/routes.ts:30` |
| NFR-PROC-005 | performance | Commands are idempotent (`_inbox`, `command_results`) and use the outbox | `migrations/0039_command_results.sql`, `0017_partition_outbox.sql` |
| NFR-PROC-006 | audit | Retention period for procurement records (GFR) | ⚠ ASSUMPTION — verify; none found in code |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | GFR 2017 bands, sanction gate, CVC debarment as above | yes (code read) |
| psu | ⚠ ASSUMPTION — verify; no PSU procurement rules located in the service | no |
| section8 / msme / education | ⚠ ASSUMPTION — verify; the mode bands apply to every tenant; no segment switch found | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-PROC-001 | Given the creator of an indent, when they approve it, then the call fails with `SOD_VIOLATION` | FR-PROC-001 |
| AC-PROC-002 | Given an estimated value of Rs 10,00,000, when a user creates a tender in `direct_purchase` mode, then the service returns 400 `GFR_MODE_NOT_ALLOWED` | FR-PROC-004 |
| AC-PROC-003 | Given a draft tender with no NIT, when it is published, then 409 `NIT_REQUIRED` | FR-PROC-005 |
| AC-PROC-004 | Given a published tender, when the same vendor bids twice, then the second bid returns 409 `DUPLICATE_BID` | FR-PROC-005 |
| AC-PROC-005 | Given the tender creator, when they award the tender, then 403 `SOD_VIOLATION` | FR-PROC-006 |
| AC-PROC-006 | Given a published tender, when a user without `bid_opening_committee` lists bids, then bidder names are hidden | FR-PROC-007 |
| AC-PROC-007 | Given a blacklisted vendor, when a PO is created, then no PO is written and `procurement.po.vendor_blacklisted` is emitted | FR-PROC-010, FR-PROC-017 |
| AC-PROC-008 | Given a PO above Rs 1,000 with no `sanctionRef`, when it is created, then 422 | FR-PROC-010 |
| AC-PROC-009 | Given a GRN line accepting more than ordered, when it is created, then `OVER_ACCEPT` | FR-PROC-013 |
| AC-PROC-010 | Given an accepted GRN naming a store, when the event is consumed, then one stock receipt exists, even if the message is delivered twice | FR-PROC-015 |
| AC-PROC-011 | Given an invoice above the PO amount, when the match runs, then the result is `mismatch` | FR-PROC-014 |

Existing tests under `services/procurement-service/tests/` (for example `d4c-20-sealed-bidders.test.ts`, `central-debarment.test.ts`, `dom-011-three-way-match-tolerance.test.ts`, `dom-002-grn-guards.test.ts`) cover several of these. Mapping each AC to a test was not done in this pass.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Tender award does not create or link a contract; award goes straight to a PO | missing | `modules/tender/consumer.ts:313-335`; no tender or procurement reference found in `services/contract-service/src/` |
| GeM, CPPP and GePNIC calls work only when env-enabled; otherwise fail closed or return an empty result with a reason | partial (external dependency) | `modules/gem/adapter.ts:92`, `modules/cppp/adapter.ts:6`, `modules/gepnic/adapter.ts:6`, `modules/gap/routes.ts:99` |
| Pre-bid conferences: only aggregated from queries; no meeting schedule or attendance | stub | `modules/gap/routes.ts:156` |
| EMD is not checked when a bid is submitted (no EMD reference found in tender commands) | ⚠ ASSUMPTION — verify | `modules/tender/commands.ts:85-110` |
| Tender award value is the L1 bid; no negotiation or reserve-price step found | missing | `modules/tender/domain.ts` (`determineL1`) |
| UI gap ledger: 216 procurement UI gaps catalogued; 203 carry a closed `[x]` status, marked PROVISIONAL (W0), so re-verify | partial | `docs/gap-ledger/procurement.md` |
| Role gating of procurement home tiles and other screens | see ledger | `docs/gap-ledger/procurement.md` (GAP-PROCUREMENT-HOME-01) |
| Procurement BRD and CVC/GFR clause-level traceability | missing | no BRD located |
| `vendor-service` is licensing, not supplier master; the two vendor concepts are separate | note | `services/vendor-service/src/modules/` |
| Runbook names `stock-service` as GRN downstream; code consumer is `inventory-service` | doc drift | `docs/runbooks/procurement.md`, `services/inventory-service/DEPRECATED.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Segment applicability beyond govt_dept | Procurement domain | open |
| 2 | Governing BRD for procurement | Product owner | open |
| 3 | Whether EMD must be collected before a bid is accepted | Procurement domain | open |
| 4 | Records retention period | Compliance | open |
| 5 | Whether the gap-ledger closed statuses still hold on main | QA lead | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft |
