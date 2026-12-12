---
title: "Inventory and Stores - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Inventory domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: GFR Rule 149 SRN and store-keeper roles are coded for government departments; no segment-specific branching was found in inventory-service
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/inventory-service/src/topics.ts
  - services/inventory-service/src/modules/movements/ (consumer.ts, domain.ts, routes.ts)
  - services/inventory-service/src/modules/cycle-count/ (domain.ts, routes.ts, consumer.ts)
  - services/inventory-service/src/modules/costing/
  - services/inventory-service/src/modules/srn/ (domain.ts, routes.ts)
  - services/inventory-service/src/modules/matching/ (domain.ts, routes.ts)
  - services/inventory-service/src/modules/batches/ (domain.ts, routes.ts)
  - services/inventory-service/src/modules/items/ (routes.ts, schema.ts)
  - services/inventory-service/src/shared/roles.ts
  - services/inventory-service/migrations/ (0001-0027)
  - services/inventory-service/DEPRECATED.md
  - services/stock-service/src/topics.ts
  - services/stock-service/src/modules/entry/consumer.ts
  - services/stock-service/src/shared/ledger-source.ts
  - services/asset-service/src/modules/register/consumer.ts
  - docs/runbooks/inventory.md
  - docs/gap-ledger/inventory.md
---

# Inventory and Stores - Functional Requirements Specification

## Purpose

This document specifies what the inventory and stores domain does today: item master, stores, stock receipt from accepted GRNs, issues, transfers, the stock ledger, reorder alerts, physical verification (cycle count) and valuation. It is for product owners, QA and auditors. Behaviour claims cite code. Anything not built is in Gaps. One high-risk finding (possible double posting of GRN receipts) is documented in Gaps as GAP-INV-001.

## Scope

In scope: `services/inventory-service`. `services/inventory-service/DEPRECATED.md` states it is the canonical implementation and that `stock-service` is legacy, in maintenance mode, with no new features.

In scope only where they touch inventory: `services/stock-service` (legacy GRN consumer and the `ledgerSource` handshake), `asset-service` (fixed-asset lines of a GRN), `procurement-service` (producer of `procurement.grn.accepted`).

Out of scope: GRN creation and inspection (see `docs/specs/procurement/FRS.md`), the asset register, and finance posting rules.

## Module overview

Procurement publishes `procurement.grn.accepted`. `inventory-service` turns consumable lines into a stock receipt, updates balances and the append-only ledger, and publishes `finance.gl.post` (`services/inventory-service/src/topics.ts`, `INTEGRATION.glPost`). All writes are asynchronous: a route publishes a command from `COMMANDS` and a consumer applies it. The movements consumer is "the ONLY code that writes the stock model to Postgres" (`services/inventory-service/src/modules/movements/consumer.ts:2`). Amounts are integers in paise (`docs/runbooks/inventory.md`). The service owns database `civitas_inventory` with row-level security by tenant (`services/inventory-service/migrations/0003_rls_tenant_isolation.sql`, `0004_rls_full_tenant_isolation.sql`).

Governing BRD: ⚠ ASSUMPTION — verify; no inventory BRD was located during this pass.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `inventory_user`, `store_keeper` | Post receipts, issues, transfers; read registers; `store_keeper` may also create cycle counts | Post stock-count adjustments; approve cycle counts | `services/inventory-service/src/modules/movements/routes.ts:21-22`, `src/modules/cycle-count/routes.ts:18-19` |
| `inventory_manager`, `inventory_admin` | All store roles; post adjustments; approve or reject cycle counts; `inventory_admin` resolves three-way matches | Approve a cycle count they recorded themselves | `src/modules/movements/routes.ts:22`, `src/modules/cycle-count/routes.ts:19,78-81`, `src/modules/matching/routes.ts:16` |
| `super_admin` | Same as admin | - | `services/inventory-service/src/shared/roles.ts` (`INVENTORY_WRITE_ROLES`) |
| `store_officer`, `warehouse_officer` | Create and sign Store Receipt Notes (SRN) | - | `services/inventory-service/src/modules/srn/routes.ts:17` |
| `audit_officer`, `finance_officer` | Read registers, balances, ledger; `finance_officer` can create and resolve three-way matches | Any stock write | `src/modules/movements/routes.ts:23`, `src/modules/matching/routes.ts:15-16` |
| `procurement_officer`, `procurement_admin` | Create three-way matches; read SRNs | Post stock movements | `src/modules/matching/routes.ts:15`, `src/modules/srn/routes.ts:18` |
| `tenant_admin` | Read balances and ledger (oversight only) | Other registers | `src/modules/movements/routes.ts:24-25` |

## Functional behaviours

### FR-INV-001: Receive stock from an accepted GRN

- **Trigger / precondition:** `procurement.grn.accepted` is delivered and the payload passes the shared contract `procurementGrnAccepted`.
- **Main flow:**
  1. Drop fixed-asset lines and lines with zero accepted quantity. If none remain, acknowledge with no stock movement (asset-service registers fixed assets).
  2. Require a receiving `storeId` and an active store of the tenant.
  3. Resolve each `itemCode` to exactly one active inventory item by SKU.
  4. In one transaction: write a `receipt` movement with reference `GRN`, post each line to the balance, append a ledger row, emit `inventory.receipt.posted`, emit a `finance.gl.post` payload, and emit an audit event.
  5. Best effort: fetch the GRN number, PO reference and supplier from procurement for the receipts register (outside the transaction; null on failure).
- **Alternate / error flows:** A contract violation, missing store, unknown store, unknown SKU or ambiguous SKU is refused as non-retryable and dead-lettered with a code (`GRN_CONTRACT_VIOLATION`, `GRN_NO_RECEIVING_STORE`, `UNKNOWN_STORE`, `UNKNOWN_ITEM_CODE`, `AMBIGUOUS_ITEM_CODE`). The transaction rolls back, so a re-driven message is processed once master data is fixed. Redelivery is deduplicated by a stable key built from the message id and GRN id.
- **Postcondition:** Balance, ledger and movement reflect the accepted quantity at the GRN rate.
- **Source (path):** `services/inventory-service/src/modules/movements/consumer.ts:169-226`

### FR-INV-002: Check that a GRN can be received before accepting it

- **Trigger / precondition:** A caller requests a pre-check for a planned GRN.
- **Main flow:** `POST /v1/inventory/grn-precheck` reports whether the lines would resolve to inventory items and a store.
- **Source (path):** `services/inventory-service/src/modules/items/grn-precheck.ts`, `src/modules/items/routes.ts:61`
- **Note:** The exact response shape was not read in this pass. ⚠ ASSUMPTION — verify.

### FR-INV-003: Manual receipt, issue and inter-store transfer

- **Trigger / precondition:** A store role calls `POST /v1/inventory/receipts`, `/issues` or `/transfers`; the route returns 202 and publishes a command.
- **Main flow:**
  1. Receipt: inbound to a store; recompute the cost.
  2. Issue: lock the balance, refuse if on-hand is below the requested quantity, deduct, record cost of issue, emit `inventory.issue.posted` and a GL payload; emit `inventory.stock.low` if the reorder level is breached.
  3. Transfer: deduct at the source, add at the destination carrying the source cost, emit `inventory.transfer.posted`.
- **Alternate / error flows:** Insufficient stock on a transfer is a non-retryable rejection. The issue path guards through `assertSufficientStock`.
- **Postcondition:** One movement header, its lines, and one append-only ledger row per balance change.
- **Source (path):** `services/inventory-service/src/modules/movements/consumer.ts:63-153`, `src/modules/movements/domain.ts:32`

### FR-INV-004: Stock ledger and balances

- **Trigger / precondition:** A read call.
- **Main flow:** `GET /v1/inventory/balances`, `/ledger`, `/movements/:id`, `/low-stock`. Each balance change writes a ledger row with quantity in, quantity out, running balance and rate.
- **Source (path):** `services/inventory-service/src/modules/movements/routes.ts:62-109`, `services/inventory-service/migrations/0002_inventory_domain.sql` (`stock_balances`, `stock_ledger`)

### FR-INV-005: Reorder level and low-stock alert

- **Trigger / precondition:** An outbound movement (issue, transfer out, adjustment) leaves on-hand at or below a positive reorder level.
- **Main flow:** Emit `inventory.stock.low` with on-hand, reorder level and reorder quantity. Suggested replenishment is the larger of (reorder level + reorder qty - on-hand) and reorder qty, never negative. A reorder level of 0 means not tracked.
- **Source (path):** `services/inventory-service/src/modules/movements/domain.ts:50-63`, `src/topics.ts` (`EVENTS.stockLow`), `src/modules/items/schema.ts:49-51`
- **Note:** Alerts fire only after an outbound movement; see GAP-INV-004.

### FR-INV-006: Physical verification (cycle count)

- **Trigger / precondition:** `inventory_manager`, `inventory_admin`, `store_keeper` or `super_admin` creates a count (`POST /v1/inventory/cycle-counts`).
- **Main flow:**
  1. Compare system and physical quantity. The auto-adjust threshold is the greater of 5% of system quantity (rounded up) and 10 units; both can be overridden per count.
  2. Variance within threshold: auto-post the adjustment and emit `inventory.cycle-count.auto-posted`.
  3. Variance above threshold: status `pending_approval`. An approver (`inventory_manager`, `inventory_admin`, `super_admin`) approves or rejects through `/approve` or `/reject`.
- **Alternate / error flows:** The user who recorded a count cannot approve or reject it (403 `MAKER_CHECKER`); the consumer also refuses and audits `approve_refused_maker_checker`. A status guard prevents duplicate adjustments.
- **Postcondition:** Approved counts post an adjustment and emit `inventory.cycle-count.approved`; rejected counts emit `inventory.cycle-count.rejected`.
- **Source (path):** `services/inventory-service/src/modules/cycle-count/domain.ts:46-90`, `src/modules/cycle-count/routes.ts:18-102`, `src/modules/cycle-count/consumer.ts:202-215`

### FR-INV-007: Direct stock-take adjustment

- **Trigger / precondition:** `POST /v1/inventory/adjustments` by `inventory_manager`, `inventory_admin` or `super_admin`, with a reason code.
- **Main flow:** Set on-hand to the counted figure, write ledger rows, emit `inventory.adjustment.posted`, audit, and check low stock.
- **Source (path):** `services/inventory-service/src/shared/roles.ts` (`INVENTORY_ADJUSTMENT_ROLES`), `src/modules/movements/consumer.ts:135-166`

### FR-INV-008: Valuation

- **Trigger / precondition:** Any receipt line.
- **Main flow:** Branch on the item `valuation_method` (default `WAVG`). `WAVG` recomputes the moving average. `FIFO` creates a cost layer and consumes layers on issue. `STANDARD` pins the rate to the item unit cost.
- **Alternate / error flows:** Purchase-price variance under `STANDARD` is not booked anywhere (stated in the consumer comment); see GAP-INV-003.
- **Source (path):** `services/inventory-service/src/modules/movements/consumer.ts` (comment above `VALID_VALUATION_METHODS`), `src/modules/costing/wavg-engine.ts`, `src/modules/costing/fifo-engine.ts`, `migrations/0011_cost_layers_cycle_counts.sql`

### FR-INV-009: Store Receipt Note (GFR Rule 149)

- **Trigger / precondition:** The GRN is `accepted`.
- **Main flow:** Create an SRN (status `draft`). The store officer signs it with `PATCH /v1/inventory/srn/:id/sign`. Signing twice is refused.
- **Source (path):** `services/inventory-service/src/modules/srn/domain.ts:4-35`, `src/modules/srn/routes.ts:22-63`; separation-of-duties test `services/inventory-service/tests/gap-b3-srn-sign-sod.test.ts`

### FR-INV-010: Three-way match (PO, GRN, invoice) and payment gate

- **Trigger / precondition:** A match is created with `POST /v1/inventory/matches`.
- **Main flow:** Compare quantity and rate within a tolerance (percentage, or absolute paise for rate). Result is `matched` or `exception`. The consumer emits `inventory.payment.released` when SRN and match are clear, otherwise `inventory.payment.blocked`. Resolution is by `procurement_admin`, `inventory_admin`, `finance_officer` or `super_admin`.
- **Source (path):** `services/inventory-service/src/modules/matching/domain.ts:10-40`, `src/modules/matching/routes.ts:15-17`, `src/topics.ts` (`paymentReleased`, `paymentBlocked`)

### FR-INV-011: Batch, serial, quarantine and recall

- **Main flow:** Create batches and register serials. Only an `active` batch may be issued from; `quarantine`, `recalled`, `expired` and `depleted` are refused. Quarantine and recall emit events.
- **Source (path):** `services/inventory-service/src/modules/batches/domain.ts:38-71`, `src/modules/batches/routes.ts:29-111`

### FR-INV-012: Reservations, goods returns with QC, substitutes, bins, custodians

- **Main flow:** Reserve stock against an indent or PO and release it. Return goods and inspect (optional maker-checker through the tenant setting `qcMakerChecker`). Register item substitutes, bin locations and store custodians.
- **Source (path):** `services/inventory-service/src/modules/items/routes.ts:153-308`, `src/modules/custodians/routes.ts`, `migrations/0012_items_extended_hsn_substitutes_bins.sql`, `migrations/0023_tenant_settings_qc_maker_checker.sql`

### FR-INV-013: Demand forecast

- **Main flow:** `GET /v1/inventory/items/:id/forecast` calls ml-service for a demand forecast. Advisory only.
- **Source (path):** `services/inventory-service/src/modules/forecast/routes.ts:33`, `src/modules/forecast/ml-client.ts`

### FR-INV-014: Choose which ledger a tenant uses

- **Main flow:** `GET /v1/inventory/ledger-source` returns `ledgerSource` (`stock` or `inventory`) and `canAdjust`. `PUT /v1/inventory/settings` changes the setting. The default is `stock`, described in the migration as "today's behaviour, unchanged".
- **Source (path):** `services/inventory-service/migrations/0027_tenant_ledger_source.sql`, `src/modules/items/routes.ts:208-231`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-INV-001 | An issue or transfer cannot drive on-hand negative. | `services/inventory-service/src/modules/movements/domain.ts:32` |
| BRL-INV-002 | Amounts are integer paise (BigInt); the value of a line is quantity times rate. | `services/inventory-service/src/modules/movements/domain.ts:42` |
| BRL-INV-003 | Fixed-asset GRN lines never create stock; zero-accepted lines move nothing. | `services/inventory-service/src/modules/movements/consumer.ts:177` |
| BRL-INV-004 | A GRN receipt needs an active store and exactly one active item per SKU, otherwise it is dead-lettered. | `services/inventory-service/src/modules/movements/consumer.ts:179-210` |
| BRL-INV-005 | The cycle-count auto-adjust threshold is the greater of 5% of system quantity and 10 units. | `services/inventory-service/src/modules/cycle-count/domain.ts:57-63` |
| BRL-INV-006 | The recorder of a cycle count cannot approve or reject it. | `services/inventory-service/src/modules/cycle-count/routes.ts:78-102` |
| BRL-INV-007 | Only an `active` batch can be issued from. | `services/inventory-service/src/modules/batches/domain.ts:38` |
| BRL-INV-008 | An SRN can be signed once and can only be created against an accepted GRN. | `services/inventory-service/src/modules/srn/domain.ts:26-35` |
| BRL-INV-009 | Every movement writes an append-only ledger row and is idempotent by message id. | `services/inventory-service/src/modules/movements/consumer.ts:2-12` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `inventory.items` | sku, reorder_level, reorder_qty, reorder_max, valuation_method | Item master; extended by migration 0012 (HSN, substitutes, bins) | `services/inventory-service/src/modules/items/schema.ts:49-52`, `migrations/0001_init.sql`, `migrations/0012_items_extended_hsn_substitutes_bins.sql` |
| `inventory.stores`, `warehouses`, `bins`, `custodians` | store, location, custodian | `warehouses` is the canonical model, unifying with stock-service | `services/inventory-service/migrations/0002_inventory_domain.sql`, `0010_canonical_warehouses.sql` |
| `inventory.movements`, `movement_lines` | type (receipt, issue, transfer, adjustment), ref_doc, ref_no, GRN reference | Header and lines | `services/inventory-service/migrations/0002_inventory_domain.sql`, `0024_movements_grn_reference.sql` |
| `inventory.stock_balances`, `stock_ledger` | item, store, qty, rate, running balance | Ledger is append-only | `services/inventory-service/migrations/0002_inventory_domain.sql` |
| `inventory.cost_layers`, `cycle_counts` | FIFO layers; count status | | `services/inventory-service/migrations/0011_cost_layers_cycle_counts.sql` |
| `inventory.batches`, `serial_numbers` | status active, expired, depleted, quarantine, recalled | | `services/inventory-service/migrations/0009_batch_serial_tracking.sql`, `0013_batch_recalled_status.sql` |
| `inventory.reservations`, `goods_returns` | | | `services/inventory-service/migrations/0012_items_extended_hsn_substitutes_bins.sql`, `0015_reservation_release_qc_status.sql` |
| `inventory.three_way_matches`, `store_receipt_notes` | status, tolerances; draft or signed | | `services/inventory-service/migrations/0014_three_way_matches.sql`, `0017_store_receipt_notes.sql` |
| `inventory.tenant_settings` | ledger_source (`stock` default or `inventory`), QC maker-checker | | `services/inventory-service/migrations/0023_tenant_settings_qc_maker_checker.sql`, `0027_tenant_ledger_source.sql` |
| `inventory.item_stock_links` | cross-reference to a stock-service item | | `services/inventory-service/migrations/0025_item_stock_links.sql` |
| Consumed: `procurement.grn.accepted` | grnId, storeId, items (itemCode, acceptedQty, rateMinor, currency, itemType) | Also consumed by asset-service and stock-service | `services/inventory-service/src/topics.ts:131`, `services/stock-service/src/topics.ts:17`, `services/asset-service/src/topics.ts:90` |
| Published | `inventory.receipt.posted`, `issue.posted`, `transfer.posted`, `adjustment.posted`, `stock.low`, `cycle-count.*`, `match.*`, `payment.released`, `payment.blocked`, `srn.*`, `batch.*` | Plus `audit.event.record` and `finance.gl.post` | `services/inventory-service/src/topics.ts` (`EVENTS`, `INTEGRATION`) |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/inventory/receipts`, `/issues`, `/transfers` | Post movements (202) | store roles | `services/inventory-service/src/modules/movements/routes.ts:29-43` |
| POST | `/v1/inventory/adjustments` | Stock-count adjustment | manager, admin, super_admin | `src/modules/movements/routes.ts:50` |
| GET | `/v1/inventory/balances`, `/ledger`, `/low-stock`, `/movements/:id` | Registers | readers | `src/modules/movements/routes.ts:62-109` |
| POST, GET | `/v1/inventory/cycle-counts`, `/:id/approve`, `/:id/reject` | Physical verification | see FR-INV-006 | `src/modules/cycle-count/routes.ts` |
| POST, PATCH, GET | `/v1/inventory/items`, `/categories`, `/uoms`, `/stores`, `/warehouses`, `/bins`, `/substitutes` | Masters | item and store roles | `src/modules/items/routes.ts`, `src/modules/stores/routes.ts`, `src/modules/warehouses/routes.ts` |
| POST, PATCH, GET | `/v1/inventory/reservations`, `/goods-returns` | Reservations, returns | item roles | `src/modules/items/routes.ts:233-308` |
| POST, PATCH, GET | `/v1/inventory/srn`, `/srn/:id/sign` | SRN | SRN roles | `src/modules/srn/routes.ts` |
| POST, GET | `/v1/inventory/matches`, `/:id/resolve` | Three-way match | see FR-INV-010 | `src/modules/matching/routes.ts` |
| POST, PATCH, GET | `/v1/inventory/batches`, `/serials`, `/batches/:id/quarantine`, `/batches/:id/recall` | Batch and serial | store roles | `src/modules/batches/routes.ts` |
| GET, PUT | `/v1/inventory/settings`, `/ledger-source` | Tenant policy | settings roles | `src/modules/items/routes.ts:208-231` |
| GET | `/v1/inventory/items/:id/forecast` | Demand forecast | readers | `src/modules/forecast/routes.ts:33` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-INV-001 | availability, performance | SLO 99.5% availability, p95 read under 300 ms, cycle-count variance under 2% (`docs/runbooks/inventory.md`) | Dashboards named in the runbook; ⚠ ASSUMPTION — verify the SLOs are measured |
| NFR-INV-002 | security | Row-level security by tenant on all tables (`services/inventory-service/migrations/0003`, `0004`, `0021`) | Tests under `services/inventory-service/tests/`; ⚠ ASSUMPTION — verify coverage |
| NFR-INV-003 | audit | Every posting writes an `audit.event.record` in the same transaction as the movement | `services/inventory-service/src/modules/movements/consumer.ts` (`audit()` calls) |
| NFR-INV-004 | integrity | Posting is idempotent and transactional; a stock reconciliation invariant is tested | `services/inventory-service/tests/inventory-recon.invariant.test.ts`, `tests/grn-accepted-receipt.test.ts` |
| NFR-INV-005 | operations | Negative stock pages as CRITICAL; cycle-count variance over 5% is WARN | `docs/runbooks/inventory.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | GFR Rule 149 SRN; store_keeper and officer roles | no (code read only) |
| psu, section8, msme, education | No segment-specific logic found in inventory-service. ⚠ ASSUMPTION — verify | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-INV-001 | Given an accepted GRN with consumable lines, an active store and known SKUs, when the event is delivered, then one receipt movement, balance, ledger row and GL payload exist, and redelivery adds none. | FR-INV-001 |
| AC-INV-002 | Given a GRN line with an unknown SKU, when delivered, then the message is dead-lettered as `UNKNOWN_ITEM_CODE` and no movement is written. | FR-INV-001 |
| AC-INV-003 | Given on-hand 5, when an issue of 6 is posted, then it is refused as insufficient stock and the balance is unchanged. | FR-INV-003 |
| AC-INV-004 | Given an issue that leaves on-hand at or below a positive reorder level, then `inventory.stock.low` is emitted. | FR-INV-005 |
| AC-INV-005 | Given system quantity 1000 and physical 960 (variance 40, threshold 50), then the count auto-posts; with physical 900 it goes to `pending_approval`. | FR-INV-006 |
| AC-INV-006 | Given the user who recorded a count, when they approve it, then the API returns 403 `MAKER_CHECKER`. | FR-INV-006 |
| AC-INV-007 | Given a quarantined or recalled batch, when stock is issued from it, then the issue is refused. | FR-INV-011 |
| AC-INV-008 | Given a tenant on the default `ledgerSource`, when one accepted GRN is delivered, then exactly one stock receipt exists across inventory-service and stock-service. | GAP-INV-001 (expected to FAIL today) |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| GAP-INV-001: **(FIXED by DEF-09: inventory-service now reads the tenant's `ledgerSource` and posts a GRN only when it is `inventory`; stock-service posts otherwise, so exactly one service posts. Test: `services/inventory-service/tests/def09-grn-single-owner.test.ts`. The description below is the pre-fix state.)** **Possible double posting of GRN stock receipts.** Both `inventory-service` and legacy `stock-service` subscribe to `procurement.grn.accepted`. inventory-service posts unconditionally: no ledger-source check exists in its movements consumer. stock-service posts unless the tenant is set to `ledgerSource = inventory`; the default is `stock`, and an unreadable setting also falls back to writing. For a default tenant, one accepted GRN therefore creates a receipt in both ledgers. The ledgers key items differently (SKU and store versus `itemId` and warehouse), so the copies are not detected as duplicates. Impact: stock and value may be counted twice if both ledgers are read or both feed finance. Whether stock-service emits a GL payload for the GRN receipt was not read; ⚠ ASSUMPTION — verify. | confirmed in source; partially mitigated by the `ledgerSource` guard | `services/inventory-service/src/modules/movements/consumer.ts:169`, `services/stock-service/src/modules/entry/consumer.ts:155-167`, `services/stock-service/src/shared/ledger-source.ts` (fail-safe returns false), `services/inventory-service/migrations/0027_tenant_ledger_source.sql` (default `stock`), `services/stock-service/src/topics.ts:17`, `services/inventory-service/DEPRECATED.md` |
| GAP-INV-002: **(FIXED by DEF-49: a stock-service physical-verification count is recorded `pending_approval` and moves no stock until a different authorised actor approves it via `POST /v1/stock/physical-verification/:id/approve` (maker != checker, 403 `MAKER_CHECKER`); reject via `/reject`. Test: `services/stock-service/tests/def49-physical-verification-approval.test.ts`. Description below is the pre-fix state.)** The legacy physical-verification path (`COMMANDS.physicalCreate` in stock-service) adjusts on-hand directly with no approval step or maker-checker; only the inventory-service cycle count has them. | legacy, partial | `services/stock-service/src/modules/entry/consumer.ts` (physicalCreate handler) |
| GAP-INV-003: `STANDARD` costing books no purchase-price variance. | missing | `services/inventory-service/src/modules/movements/consumer.ts` (comment above `VALID_VALUATION_METHODS`) |
| GAP-INV-004: Reorder is alert-only: no scheduled re-evaluation and no automatic indent or PO raised from `inventory.stock.low`; `reorder_max` is stored but no rule using it was found. ⚠ ASSUMPTION — verify no consumer elsewhere. | missing / partial | `services/inventory-service/src/topics.ts` (`stockLow`), `src/modules/movements/domain.ts:50-63` |
| GAP-INV-005: **(FIXED by DEF-49: an inventory-service transfer now emits `finance.gl.post` `{type: inventory_movement, kind: transfer, totalMinor at carried source cost, storeId, toStoreId}`; finance records it in the stores memorandum (cash) or books a balanced Dr/Cr on Stores/Inventory (accrual). Tests: `services/inventory-service/tests/def49-transfer-gl-post.test.ts`, finance `uat-l2-n6-inventory-movement-gl.test.ts`. Note: stock-service`s own `stock_entry` GL payload still carries no lines and finance has no branch for it.)** Transfers emitted no `finance.gl.post` payload in the code read. | partial | `services/inventory-service/src/modules/movements/consumer.ts:92-130` |
| GAP-INV-006: Item masters are not unified across the two services; a link table, item picker and unmatched report bridge them. Migration to one ledger is incomplete while the default `ledgerSource` is `stock`. | partial | `services/inventory-service/src/modules/item-links/routes.ts`, `migrations/0025_item_stock_links.sql` |
| GAP-INV-007: The runbook describes stock-service as handling "e-way bills and proxy aggregation", which does not match the stock-register role seen in source. | doc drift | `docs/runbooks/inventory.md` |
| GAP-INV-008: Not found in source: approval step for issues, stock-take scheduling, ABC classification. ⚠ ASSUMPTION — verify | missing | `services/inventory-service/src/modules/` (no such module) |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No inventory BRD located; requirements are inferred from code and the runbook | Inventory domain | open |
| 2 | Which production tenants are on `ledgerSource = stock` (double-post exposure for GAP-INV-001)? | Inventory domain, SRE | open |
| 3 | Does stock-service also publish a GL payload on GRN receipt? | Finance domain | open |
| 4 | Is the segment scope limited to govt_dept? | Product owner | open |
| 5 | Are the runbook SLOs measured? | SRE | open |
| 6 | Response shape of `POST /v1/inventory/grn-precheck` | Inventory domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft |
