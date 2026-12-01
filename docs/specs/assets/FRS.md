---
title: "Fixed Assets - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Assets domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: the rules coded are GFR (government) rules; PSU/Section 8/MSME behaviour is not separately implemented (see Segment variations)
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/asset-service/src/topics.ts
  - services/asset-service/src/modules/register/ (routes.ts, consumer.ts, handover-consumer.ts)
  - services/asset-service/src/modules/depreciation/ (domain.ts, consumer.ts, scheduler.ts, routes.ts)
  - services/asset-service/src/modules/lifecycle/ (domain.ts, consumer.ts, preflight.ts, eoffice-consumer.ts, routes.ts)
  - services/asset-service/src/modules/verification/ (domain.ts, commands.ts, consumer.ts, routes.ts)
  - services/asset-service/src/modules/condemnation/ (domain.ts, consumer.ts, routes.ts)
  - services/asset-service/src/modules/enterprise/ (routes.ts, postings.ts, gl-heads.ts, f3-consumer.ts, lease-domain.ts, impairment-domain.ts)
  - services/asset-service/src/worker.ts
  - services/asset-service/migrations/ (0001, 0006, 0011, 0016, 0032, 0033, 0037, 0039)
  - services/procurement-service/src/modules/grn/consumer.ts, domain.ts
  - services/procurement-service/src/modules/po/validators.ts
  - docs/runbooks/asset.md
  - docs/gap-ledger/assets.md
---

# Fixed Assets - Functional Requirements Specification

## Purpose

This document specifies what the fixed-assets domain does today: register, capitalization, depreciation, transfer, physical verification and disposal. It is for product owners, QA and auditors. Behaviour claims cite code. Anything not built is listed under Gaps and is not described as a feature.

## Scope

In scope: `services/asset-service` modules `register`, `depreciation`, `lifecycle`, `verification`, `condemnation`, `enterprise` (AUC/CWIP capitalization, leases, impairment, revaluation, locations, bulk import, GL-head settings), `maintenance`, `insurance`, `dashboard` (`services/asset-service/src/modules/`).

Out of scope:
- Fleet, fleet-devices, water connections/metering/tanker and streetlight modules, which also live in `asset-service` (`src/modules/fleet*`, `water-*`, `streetlight/`) but are separate municipal-operations domains.
- The GL itself (journals are posted by finance-service; this spec covers only what asset-service emits and how it reacts to the reply).
- Inventory/consumable stock (`services/inventory-service`).
- The procurement side of GRN acceptance (see `docs/specs/procurement/FRS.md`).

Segments: written against the government-department baseline. ⚠ ASSUMPTION — verify other segments.

## Module overview

Chain: PO line typed `fixed_asset` -> GRN accepted -> `procurement.grn.accepted` -> asset registered and capitalized (acquisition journal) -> dual-book depreciation schedule -> monthly depreciation run (scheduler) -> GL journals -> transfer / physical verification -> write-off approval -> disposal or condemnation-and-auction -> disposal journal.

`asset-service` owns database `civitas_asset` and runs RLS tenant isolation (`docs/runbooks/asset.md`, `services/asset-service/migrations/0007_rls_tenant_isolation.sql`, `0009`, `0010`). Every write route validates, publishes a command from `COMMANDS` and returns 202; a consumer applies it (`services/asset-service/src/topics.ts`). Governing BRD: ⚠ ASSUMPTION — verify; no assets BRD was located during this pass.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `asset_manager` | Register assets, tag barcode, transfer, dispose, run verification sessions, raise write-off requests, survey/recommend/auction, AUC create/capitalize (maker), leases, impairment, maintenance | Approve a write-off; approve own AUC capitalization | `modules/register/routes.ts:13`, `modules/verification/routes.ts:11,15`, `modules/enterprise/routes.ts:20,24` |
| `asset_admin` | All manager actions; create/update categories; approve write-offs; approve/reject AUC capitalization; edit asset settings (GL heads) | Approve own requests (SoD) | `modules/register/routes.ts:31,58`, `modules/enterprise/routes.ts:24,26` |
| `super_admin` | Same as `asset_admin` | - | `modules/register/routes.ts:13` |
| `finance_officer` | Schedule and run depreciation; read depreciation and enterprise reads; approve write-off requests | Register, transfer or dispose assets | `modules/depreciation/routes.ts:13`, `modules/verification/routes.ts:15`, `modules/enterprise/routes.ts:21` |
| `finance_admin` | Read enterprise registers; edit asset settings | Any other write | `modules/enterprise/routes.ts:21,26` |
| `audit_officer` | Read register, depreciation, verification items, condemnation records, dashboard | Any write | `modules/register/routes.ts:14`, `modules/condemnation/routes.ts:21`, `modules/dashboard/routes.ts:7` |

## Functional behaviours

### FR-ASSET-001: Register an asset directly
- **Trigger / precondition:** `asset_manager`/`asset_admin`/`super_admin` calls `POST /v1/assets/assets`.
- **Main flow:**
  1. Route validates and publishes `asset.asset.create`; returns 202.
  2. Consumer inserts the asset as `active` with default barcode `AST-<code>`, `SLM` method, 5-year life, 20% rate unless supplied, `bookValue = cost`, `accumulatedDep = 0`.
  3. Emits `asset.asset.created` and an audit event.
  4. Posts the acquisition journal (Dr fixed asset / Cr acquisition-offset) or defers it (FR-ASSET-009).
  5. Enqueues the dual-book depreciation schedules (FR-ASSET-004).
- **Alternate / error flows:** a racing duplicate `(tenant, code)` hits a unique violation, is acked as terminal and recorded as an audit failure `create_rejected_duplicate_code`.
- **Postcondition:** asset row, `asset.asset.created` event, journal posted or `awaiting_accounts`.
- **Source (path):** `services/asset-service/src/modules/register/consumer.ts:28-80`, `modules/register/routes.ts:80`

### FR-ASSET-002: Auto-capitalize from an accepted GRN
- **Trigger / precondition:** `procurement.grn.accepted` consumed (`CONSUMED.grnAccepted`).
- **Main flow:**
  1. Only items with `itemType === "fixed_asset"` are processed; consumables are ignored.
  2. Asset id and inbox id are derived deterministically (`uuidV5` of grnId + itemCode), so a redelivered event creates one asset and one journal.
  3. Cost = `rateMinor x acceptedQty`; acquisition date = today (IST); `grnRef = procurement_grn:<grnId>`; `poRef` from the event.
  4. Asset is created `active`, `assetType: "fixed"`, in the hard-coded default IT category, `SLM`, 5 years, 20%, salvage 0.
  5. Acquisition journal Dr fixed asset / Cr GRN clearing, then dual-book schedules.
- **Alternate / error flows:** missing GL heads defer only the journal; the asset is kept (FR-ASSET-009).
- **Postcondition:** one asset per GRN item line.
- **Source (path):** `services/asset-service/src/modules/register/consumer.ts:82-150`; producer side `services/procurement-service/src/modules/grn/consumer.ts:285` and `modules/grn/domain.ts:194-198` (item type from the PO line, else a code prefix `FA|AST|FIX`); PO line enum `consumable|fixed_asset|service` at `services/procurement-service/src/modules/po/validators.ts:30`.

### FR-ASSET-003: Register an asset from works handover
- **Trigger / precondition:** `works.asset.handover` consumed.
- **Main flow:** a completed works project registers the built public asset (`CONSUMED_EVENTS.worksAssetHandover`).
- **Alternate / error flows:** ⚠ ASSUMPTION — verify; only the consumer file and topic were read, not its field mapping or idempotency.
- **Postcondition:** asset created.
- **Source (path):** `services/asset-service/src/modules/register/handover-consumer.ts`, `src/topics.ts`

### FR-ASSET-004: Dual-book depreciation schedule
- **Trigger / precondition:** an asset is created (FR-ASSET-001/002) or `POST /v1/assets/assets/:id/depreciation/schedule`.
- **Main flow:**
  1. For each book (`company`, `statutory`) a schedule is created from the asset's `usefulLifeYears`; end date = start year + life.
  2. Company book uses the asset's own method and rate; the statutory book uses a fixed 25% rate.
  3. One entry per month (`YYYY-MM`). The final period posts a plug so book value lands exactly on salvage; no period may push book value below salvage.
- **Alternate / error flows:** a missing asset raises an error and is routed to the error reporter, not silently dropped.
- **Postcondition:** schedule and entries stored per `(tenant, asset, depBook)` and `(tenant, asset, period, depBook)`.
- **Source (path):** `services/asset-service/src/modules/depreciation/consumer.ts:20-120`, `modules/depreciation/domain.ts`, `migrations/0006_dual_book_and_gl.sql`

### FR-ASSET-005: Monthly depreciation run
- **Trigger / precondition:** scheduler tick (default every 6 hours, `DEP_SCHEDULER_INTERVAL_MS`, first tick 15 s after boot) or `POST /v1/assets/depreciation/run`.
- **Main flow:**
  1. The tick finds every `(tenant, period)` with unposted entries up to the current IST period and publishes `asset.dep.run` with a deterministic message id (re-ticking is a no-op).
  2. The consumer posts each due entry once (`markEntryPosted`), reference `dep:<book>:<assetId>:<period>`.
  3. For the company book only, `accumulatedDep` and `bookValue` on the asset are updated: `bookValue = cost - accumulatedDep`, clamped to salvage.
  4. Emits `finance.gl.post` (type `depreciation`, with `depBook`) and `asset.dep.posted`, plus audit.
- **Alternate / error flows:** when finance rejects a journal (`finance.gl.rejected`), the posting is reversed on the asset (`reverseDepreciationPosting`) and the record marked failed with finance's reason code (FR-ASSET-009).
- **Postcondition:** entry posted, asset headline figures consistent.
- **Source (path):** `services/asset-service/src/modules/depreciation/scheduler.ts:30-50`, `modules/depreciation/consumer.ts:120-200`, `modules/depreciation/domain.ts` (`applyDepreciationPosting`, `reverseDepreciationPosting`), `src/worker.ts:85`

### FR-ASSET-006: Transfer an asset
- **Trigger / precondition:** `PATCH /v1/assets/assets/:id/transfer`.
- **Main flow:** consumer verifies the asset exists in the tenant and is `active`, inserts a transfer record (from/to location, date), updates the asset's location, emits `asset.asset.transferred` and audit.
- **Alternate / error flows:** a non-`active` asset (e.g. under maintenance) is not transferable (`ASSET_NOT_TRANSFERABLE`). A missing or cross-tenant asset is rejected. Consumer errors are logged and not rethrown.
- **Postcondition:** location updated; transfer history appended.
- **Source (path):** `services/asset-service/src/modules/lifecycle/consumer.ts:19-45`, `modules/lifecycle/domain.ts:8-16`, `modules/lifecycle/routes.ts:13`

### FR-ASSET-007: Physical verification
- **Trigger / precondition:** `POST /v1/assets/verifications` by an asset role.
- **Main flow:**
  1. Session created as `draft` (date, optional location).
  2. Items added per asset (condition, found-at-location, remarks) only while the session is `draft`.
  3. Submit moves `draft -> submitted`; approve moves `submitted -> approved`.
- **Alternate / error flows:** any other transition is a 409 `INVALID_STATE`. The approver may not be the session creator (403 `SELF_APPROVAL_FORBIDDEN`), checked at the route and again in the consumer.
- **Postcondition:** an approved session is immutable.
- **Source (path):** `services/asset-service/src/modules/verification/domain.ts`, `modules/verification/commands.ts:67-82`, `modules/verification/consumer.ts:95-110`, `migrations/0042_verification_status_lifecycle_check.sql`

### FR-ASSET-008: Write-off request, approval and disposal
- **Trigger / precondition:** `POST /v1/assets/assets/:id/writeoff-request`, then `POST /v1/assets/writeoff-requests/:id/approve`, then `PATCH /v1/assets/assets/:id/dispose`.
- **Main flow:**
  1. Request recorded `pending`.
  2. An approver (`asset_admin`, `super_admin`, `finance_officer`) other than the requester approves.
  3. Disposal is only accepted when an approved write-off exists and the asset is not already `disposed`/`written_off`; both are pre-checked at the route (409) and re-asserted in the consumer.
  4. Consumer records the disposal with gain/loss = proceeds - book value, sets status `disposed`, emits `finance.gl.post` (type `asset_disposal`, with cost, accumulated depreciation, proceeds, gain/loss, `disposalDate`, `capitalised`) and `asset.disposed`.
- **Alternate / error flows:** approver = requester gives 403 `SELF_APPROVAL_FORBIDDEN`; already-actioned request gives 409. Without approval: 409 `COMMITTEE_APPROVAL_REQUIRED`.
- **Postcondition:** asset `disposed`, disposal journal sent.
- **Source (path):** `services/asset-service/src/modules/verification/commands.ts:84-95`, `modules/lifecycle/preflight.ts`, `modules/lifecycle/consumer.ts:50-100`

### FR-ASSET-009: GL posting contract and deferral
- **Trigger / precondition:** any acquisition, maintenance, capitalization, lease or impairment journal.
- **Main flow:** GL heads (fixed asset, GRN clearing, acquisition offset, maintenance expense, AP control, CWIP, etc.) come only from tenant `asset_settings`. If a head is not configured the record is saved and the journal deferred (`gl_post_status = awaiting_accounts`, error `ASSET_GL_NOT_CONFIGURED`), then posted after settings are changed or `POST /v1/assets/settings/post-pending` is called. Journal ids are deterministic (`uuidV5`), so a redelivery no-ops in finance.
- **Alternate / error flows:** `finance.gl.rejected` marks the source record failed with the finance code; the journal is never re-dated silently. `finance.gl.posted` marks it posted.
- **Postcondition:** every asset journal is posted, deferred or visibly failed.
- **Source (path):** `services/asset-service/src/modules/enterprise/postings.ts`, `modules/enterprise/gl-heads.ts`, `modules/enterprise/f3-consumer.ts:676-700`, `migrations/0039_asset_gl_mapping_posting_status.sql`

### FR-ASSET-010: Condemnation, survey and auction
- **Trigger / precondition:** an asset is found unserviceable.
- **Main flow:**
  1. Survey created and submitted with a condition (`good|fair|poor|unserviceable|beyond_repair`).
  2. Committee recommendation created with a decision (`condemn|repair|continue_use|downgrade`).
  3. A different user approves it (maker-checker); if decision is `condemn`, the asset status becomes `condemned`.
  4. An auction may open only on an approved `condemn` recommendation for the same asset; one pending/completed auction per recommendation.
  5. Completing the auction checks the bid meets the floor and proceeds do not exceed the winning bid, retires the asset (`disposed`, depreciation stops), emits a finance receipt and a disposal journal.
- **Alternate / error flows:** stale `version` (optimistic lock) rolls the whole transaction back with no side effects.
- **Postcondition:** asset condemned then disposed; sale receipt and journal emitted once.
- **Source (path):** `services/asset-service/src/modules/condemnation/domain.ts`, `modules/condemnation/consumer.ts`, `migrations/0033_asset_auctions_one_active_per_recommendation.sql`, `migrations/0032_asset_status_condemned.sql`

### FR-ASSET-011: Disposal through e-Office
- **Trigger / precondition:** `POST /v1/assets/disposals/:id/submit-approval` and callback topic `asset.disposal.file_decided`.
- **Main flow:** submission needs an approved write-off and no other pending disposal (409 `DISPOSAL_ALREADY_PENDING`). On an `approved` decision the disposal is effected; on `rejected` the pending row is cancelled and the asset untouched.
- **Postcondition:** asset disposed or unchanged.
- **Source (path):** `services/asset-service/src/modules/lifecycle/eoffice-consumer.ts`, `modules/lifecycle/preflight.ts`

### FR-ASSET-012: Capitalize an AUC (CWIP) project
- **Trigger / precondition:** AUC in `under_construction`; `POST /v1/assets/projects/auc/:id/capitalize`.
- **Main flow:** if CWIP/fixed-asset heads are not configured and cost is non-zero, refused 409. With maker-checker on (default true) the request moves the AUC to `pending_capitalization`; a different `asset_admin`/`super_admin` approves, which creates the asset. Capitalization date is not in the future (IST) and starts both depreciation books.
- **Alternate / error flows:** same user approving gives 403 `MAKER_CHECKER`; reject route returns it to the maker.
- **Source (path):** `services/asset-service/src/modules/enterprise/routes.ts:93-160`, `migrations/0037_asset_auc_capitalization_maker_checker.sql`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ASSET-001 | SLM monthly = (cost - salvage) / life years / 12, integer paise, floor division | `modules/depreciation/domain.ts` (`slmMonthlyAmount`) |
| BRL-ASSET-002 | WDV monthly = book value x rate% / 12 | `modules/depreciation/domain.ts` (`wdvMonthlyAmount`) |
| BRL-ASSET-003 | Final-period plug depreciates the remainder to salvage; book value never below salvage | `modules/depreciation/consumer.ts:76-110`, `domain.ts` |
| BRL-ASSET-004 | Asset `bookValue` is derived from `accumulatedDep`, never copied from a schedule projection | `modules/depreciation/domain.ts` (`applyDepreciationPosting`) |
| BRL-ASSET-005 | Statutory book rate is a fixed 25%; company book uses the asset's rate | `modules/depreciation/consumer.ts:55` |
| BRL-ASSET-006 | Disposal requires an approved write-off (GFR Rule 173), cited in code | `modules/lifecycle/preflight.ts`, `modules/lifecycle/consumer.ts` |
| BRL-ASSET-007 | Condemnation recommendation approver differs from creator (GFR Rule 196, cited in code) | `modules/condemnation/domain.ts` (`assertMakerChecker`) |
| BRL-ASSET-008 | Write-off and verification approvers differ from the requester/creator | `modules/verification/commands.ts:67-95` |
| BRL-ASSET-009 | Only `active` assets may be transferred | `modules/lifecycle/domain.ts` |
| BRL-ASSET-010 | Disposal gain/loss = proceeds - book value | `modules/lifecycle/domain.ts` |
| BRL-ASSET-011 | Auction sale proceeds cannot exceed the winning bid; bid not below floor; one auction per recommendation | `modules/condemnation/domain.ts`, `migrations/0033` |
| BRL-ASSET-012 | No default GL accounts: journals use tenant-configured heads only, else deferred | `modules/enterprise/postings.ts` |
| BRL-ASSET-013 | Asset code unique per tenant | `modules/register/consumer.ts` (`isUniqueViolation`) |
| BRL-ASSET-014 | Money is integer paise (bigint); dates in IST | `modules/depreciation/domain.ts`, `src/shared/ist-date.ts` |

Statutory asset-rule thresholds (e.g. GFR value bands for condemnation committees) are not coded. See Gaps.

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `register.asset_assets` | id, tenant_id, code, name, category_id, asset_type, status, acquisition_cost, salvage_value, useful_life_years, dep_rate, dep_method, book_value, accumulated_dep, po_ref, grn_ref, location, barcode, gl_post_status | Status CHECK: `active, disposed, transferred, lost, under_maintenance, scrapped, written_off` (0011), later widened with `condemned` (0032) | `migrations/0001_init.sql`, `0011`, `0032`, `0039` |
| `register.asset_categories` | id, code, name, method defaults | Platform-wide read; seeded defaults | `migrations/0006b_seed_default_categories.sql`, `0023` |
| Depreciation schedule / entries | schedule: asset, method, rate, depBook; entry: period, amount, status, glRef | unique per book | `migrations/0006_dual_book_and_gl.sql` |
| Transfer, disposal | from/to location; method, proceeds, gain/loss | disposals are append-only records | `modules/lifecycle/repo.ts` |
| Verification session and items | status draft/submitted/approved; item condition | | `migrations/0003`, `0015`, `0042` |
| Condemnation survey, recommendation, auction | versioned (optimistic lock); status | | `migrations/0016_condemnation_tables.sql` |
| AUC project | `under_construction`, `pending_capitalization`, `capitalised`, `cancelled` | migration 0011 lists `capitalised` | `migrations/0011`, `0035`, `0037` |
| Emitted events | `asset.asset.created`, `asset.asset.transferred`, `asset.disposed`, `asset.dep.posted`, `asset.meter_reading.recorded`, `asset.meter_reading.threshold_breached`, `asset.impairment_test.completed`; `finance.gl.post`, `audit.event.record` | outbox pattern | `src/topics.ts`, `modules/*/consumer.ts` |
| Consumed events | `procurement.grn.accepted`, `asset.disposal.file_decided`, `works.asset.handover`, `finance.gl.posted`, `finance.gl.rejected` | | `src/topics.ts` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST/GET/PATCH | `/v1/assets/categories[/:id]` | Category master | admin write; manager/audit read | `modules/register/routes.ts:29-56` |
| POST | `/v1/assets/assets` | Register asset | asset roles | `modules/register/routes.ts:80` |
| GET | `/v1/assets/assets`, `/assets/:id`, `/register` | Read register | readers | `modules/register/routes.ts:87-110` |
| PATCH | `/v1/assets/assets/:id/barcode` | Tag barcode | asset roles | `modules/register/routes.ts:125` |
| GET | `/v1/assets/scan/:barcode` | Barcode lookup | per route | `modules/enterprise/routes.ts:60` |
| POST | `/v1/assets/assets/:id/depreciation/schedule` | Create schedule | asset + `finance_officer` | `modules/depreciation/routes.ts:17` |
| POST | `/v1/assets/depreciation/run` | Run depreciation | same | `modules/depreciation/routes.ts:30` |
| GET | `/v1/assets/depreciation/status`, `/assets/:id/depreciation` | Read | readers | `modules/depreciation/routes.ts:50,69` |
| PATCH | `/v1/assets/assets/:id/transfer` | Transfer | asset roles | `modules/lifecycle/routes.ts:13` |
| PATCH | `/v1/assets/assets/:id/dispose` | Dispose | asset roles | `modules/lifecycle/routes.ts:21` |
| POST | `/v1/assets/disposals/:id/submit-approval` | e-Office submission | asset roles | `modules/lifecycle/routes.ts:34` |
| POST/GET | `/v1/assets/verifications`, `/:id/items`, `/:id/submit`, `/:id/approve` | Verification | asset roles | `modules/verification/routes.ts:18-92` |
| POST | `/v1/assets/assets/:id/writeoff-request`; `/writeoff-requests/:id/approve` | Write-off | asset roles; approvers | `modules/verification/routes.ts:70-84` |
| POST/PATCH/GET | `/v1/assets/condemnation-surveys`, `-recommendations`, `/auctions` | Condemnation and auction | asset roles; audit read | `modules/condemnation/routes.ts:25-119` |
| POST | `/v1/assets/projects/auc[/:id/capitalize|approve|reject]` | AUC | asset / approver | `modules/enterprise/routes.ts:83-149` |
| GET/PATCH/POST | `/v1/assets/settings`, `/settings/post-pending` | GL-head settings, deferred journals | settings roles | `modules/enterprise/routes.ts:162-293` |
| POST | `/v1/assets/bulk/import` | Bulk register | asset roles | `modules/enterprise/routes.ts:579` |
| POST/GET | `/v1/assets/leases`, `/assets/:id/impairment`, `/revaluation`, `/locations`, `/inter-org-transfer`, `/request-disposal`, `/pending-disposals` | Enterprise operations | per route | `modules/enterprise/routes.ts:320-640` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-ASSET-001 | availability | SLO 99.5%, p95 read < 300 ms, depreciation run reliability 100% (per runbook; not measured here) | Dashboards in `docs/runbooks/asset.md` |
| NFR-ASSET-002 | security | Tenant isolation by Postgres RLS with FORCE; consumers run in tenant context | `modules/*/consumer.ts` (`tenantScoped`), `tests/rls-isolation.test.ts` |
| NFR-ASSET-003 | audit | Every mutation emits `audit.event.record` | `modules/register/consumer.ts` (`audit`) |
| NFR-ASSET-004 | reliability | Idempotent consumers via inbox `markProcessed`; deterministic ids for GRN capitalization and journals | `src/shared/outbox.ts`, `register/consumer.ts` |
| NFR-ASSET-005 | financial integrity | Money in bigint paise; headline book value always equals cost minus accumulated depreciation (clamped to salvage) | `tests/depreciation-deep.test.ts` |
| NFR-ASSET-006 | segregation of duties | Maker != checker on verification, write-off, condemnation, AUC | tests `gap2-verification-self-approval.test.ts` |
| NFR-ASSET-007 | i18n / accessibility | ⚠ ASSUMPTION — verify; the gap ledger records module-wide hard-coded English on the hub (GAP-ASSETS-HOME-02, since closed) | `docs/gap-ledger/assets.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | GFR Rule 173 / 196 cited in code | yes (code citations only) |
| psu, section8, msme, education | No segment-specific asset rules found. Companies Act schedule rates are not coded; statutory book is a flat 25% | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ASSET-001 | Given a tenant asset with code X, when `asset.asset.create` is delivered twice concurrently with code X, then one asset exists and the second is audited `create_rejected_duplicate_code` | FR-ASSET-001 |
| AC-ASSET-002 | Given a GRN with one `fixed_asset` and one `consumable` line, when `procurement.grn.accepted` is delivered twice, then exactly one asset and one acquisition journal exist | FR-ASSET-002 |
| AC-ASSET-003 | Given an asset of cost C, life N years, when all periods are posted in any order, then `bookValue = C - accumulatedDep` and the final book value equals salvage | FR-ASSET-004, 005 |
| AC-ASSET-004 | Given the scheduler ticks twice for the same period, then entries post once | FR-ASSET-005 |
| AC-ASSET-005 | Given finance rejects a depreciation journal, then the asset's accumulated depreciation is reduced by that entry and the record shows the finance code | FR-ASSET-005, 009 |
| AC-ASSET-006 | Given an asset `under_maintenance`, when transferred, then it is rejected `ASSET_NOT_TRANSFERABLE` | FR-ASSET-006 |
| AC-ASSET-007 | Given a verification session, when its creator approves it, then 403 `SELF_APPROVAL_FORBIDDEN` | FR-ASSET-007 |
| AC-ASSET-008 | Given no approved write-off, when disposal is requested, then 409 `COMMITTEE_APPROVAL_REQUIRED` and no command is queued | FR-ASSET-008 |
| AC-ASSET-009 | Given GL heads unset, when an asset is registered, then the asset exists with `gl_post_status = awaiting_accounts`; after heads are set and post-pending is run, the journal posts | FR-ASSET-009 |
| AC-ASSET-010 | Given a pending recommendation, when an auction is opened on it, then it is refused | FR-ASSET-010 |
| AC-ASSET-011 | Given a completed auction, when completed again, then `AUCTION_NOT_OPEN` and no second receipt or journal | FR-ASSET-010 |
| AC-ASSET-012 | Given maker-checker on and the maker approves own AUC capitalization, then 403 `MAKER_CHECKER` | FR-ASSET-012 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| GRN capitalization uses a hard-coded default IT category, 5-year life, 20% SLM and zero salvage; category/life are not derived from the PO item. The runbook says "only capital items" register via item category, but the filter is `itemType == fixed_asset` | partial | `modules/register/consumer.ts:19-20,118-128`; `docs/runbooks/asset.md` |
| GRN capitalization dates the acquisition "today (IST)", not the GRN or invoice date | partial | `modules/register/consumer.ts` (`acquisitionDate: todayIST()`) |
| GRN-based capitalization sets cost from rate x accepted qty as one asset per item line; multi-quantity lines are not split into one asset (and tag) per unit | partial | `modules/register/consumer.ts:99` |
| Statutory book rate is a hard-coded 25%, not per-category or per Income Tax / Companies Act block | partial | `modules/depreciation/consumer.ts:55` |
| Depreciation, transfer and disposal consumers catch and log errors (transfer, dispose) without rethrow or DLQ, so a failed command is dropped after a 202 | partial | `modules/lifecycle/consumer.ts` (`catch ... log.error`) |
| Depreciation-method set is SLM and WDV only; no units-of-production although meter readings exist | missing | `modules/depreciation/domain.ts` (`DepMethod`) |
| Condemnation committee value bands / authority levels under GFR are not coded; only maker != checker is enforced | missing | `modules/condemnation/domain.ts` |
| GFR asset-register format fields (e.g. mandated register columns) and Form-based reports are not verified against GFR; no GFR rule other than 173 and 196 is cited in code | missing | `grep` of `src/` for "GFR" |
| Physical verification records condition but no automatic reconciliation to the register, discrepancy report, or status change to `lost` was found in the verification module | missing | `modules/verification/consumer.ts` |
| Works handover consumer field mapping, idempotency and GL posting not confirmed | ⚠ unverified | `modules/register/handover-consumer.ts` |
| Dedicated asset BRD and design doc not located | missing | `docs/` search |
| Gap ledger: all 151 status lines are closed `[x]` (several marked REFUTED); no open ledger items remain. Closure is PR-asserted, not independently re-verified here | informational | `docs/gap-ledger/assets.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Segment is `govt_dept` only; other segments unverified | Assets domain | open |
| 2 | Governing BRD for assets exists and its clause IDs should be cited | Product owner | open |
| 3 | Works handover behaviour (FR-ASSET-003) not read in depth | Assets domain | open |
| 4 | Whether dropping failed transfer/disposal commands after 202 is intended (no retry/DLQ) | Assets domain | open |
| 5 | Which GFR/Companies Act depreciation rates the statutory book should follow | Finance domain | open |
| 6 | NFR-ASSET-007 i18n/accessibility status for the assets UI | Frontend owner | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft |
