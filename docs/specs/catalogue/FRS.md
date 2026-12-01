---
title: "Product and Service Catalogue - Functional Requirements Spec"
doc_type: frs
status: draft
owner: Catalogue domain
segments: []   # segment-agnostic in code; no segment gate found in catalogue-service
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/catalogue-service/src/app.ts
  - services/catalogue-service/src/topics.ts
  - services/catalogue-service/src/worker.ts
  - services/catalogue-service/src/modules/products/routes.ts
  - services/catalogue-service/src/modules/products/versions-routes.ts
  - services/catalogue-service/src/modules/products/lifecycle-domain.ts
  - services/catalogue-service/src/modules/products/lifecycle-routes.ts
  - services/catalogue-service/src/modules/products/public-routes.ts
  - services/catalogue-service/src/modules/products/regulatory-routes.ts
  - services/catalogue-service/src/modules/products/availability-v2-routes.ts
  - services/catalogue-service/src/modules/products/cross-sell-routes.ts
  - services/catalogue-service/src/modules/products/classification-routes.ts
  - services/catalogue-service/src/modules/rates/routes.ts
  - services/catalogue-service/src/modules/rates/external-ref-routes.ts
  - services/catalogue-service/src/modules/rates/consumer.ts
  - services/catalogue-service/src/modules/rates/change-request-domain.ts
  - services/catalogue-service/src/modules/eligibility/routes.ts
  - services/catalogue-service/src/modules/eligibility/domain.ts
  - services/catalogue-service/src/modules/bundles/routes.ts
  - services/catalogue-service/src/modules/bundles/approvals-routes.ts
  - services/catalogue-service/src/modules/price-books/routes.ts
  - services/catalogue-service/src/modules/price-books/domain.ts
  - services/catalogue-service/src/shared/audit.ts
  - services/catalogue-service/migrations/0001_catalogue_foundation.sql
  - services/catalogue-service/migrations/0004_governance_lifecycle_regulatory_crosssell.sql
  - services/catalogue-service/migrations/0005_catalogue_governance_columns.sql
  - services/catalogue-service/migrations/0006_price_books.sql
  - services/catalogue-service/migrations/0007_rate_change_requests.sql
  - services/gateway-service/src/registry.ts:97
  - services/gateway-service/src/module-guard.ts:60
  - packages/schemas/src/module-catalogue.ts
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/gap-ledger/catalogue.md
  - docs/BHARAT-SAMPARK-RTM.md:200
---

# Product and Service Catalogue - Functional Requirements Spec

## Purpose

This spec describes what `catalogue-service` actually does today: a governed, tenant-scoped master of **products/services, their rates, eligibility rules, bundles and price books**. It is for engineers, QA and product owners who need an evidence-based baseline. Every behaviour cites code; anything not built is in Gaps.

## Scope

**In scope:** the `catalogue-service` Fastify service (`services/catalogue-service`) - product master and versions, lifecycle, regulatory metadata, availability, cross-sell, classification (code/category/tax), rates and external references, eligibility rules, bundles and bundle pricing approval, price books and price resolution, the read-optimised "public" projection, and the inbound `billing.rate.change_requested` handler.

**Out of scope:** (a) the *module / entitlement catalogue* (see boundary note below); (b) the gateway's own "API catalogue" (`services/gateway-service/src/modules/catalogue/*`, CAP-052), a different thing again; (c) the web screens under `apps/web/src/app/(app)/catalogue` (tracked in `docs/gap-ledger/catalogue.md`); (d) billing, invoicing and CRM consumption of the catalogue.

**Segments:** no segment gate exists in `catalogue-service` code (none found). Price books carry a customer-`segment` field (`services/catalogue-service/migrations/0006_price_books.sql`), which is a pricing dimension, not a tenant-type gate.

### Boundary note: two different "catalogues"

| | catalogue-service (this spec) | Module / entitlement catalogue |
|---|---|---|
| What it lists | Tenant-owned business products/services offered to customers, with rates and rules | Which ERP modules (`employee`, `works`, `grant`...) exist and a tenant may be entitled to |
| Source | `services/catalogue-service/src/modules/products/schema.ts` | `packages/schemas/src/module-catalogue.ts` (`MODULE_CATALOGUE`) |
| Doc | this file | `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md` |
| Data | per-tenant rows in schema `catalogue` (RLS) | static code constant plus `composition.module_registry` |

The two are unrelated except by name and by one wiring fact: the gateway proxies `/api/v1/catalogue` to catalogue-service (`services/gateway-service/src/registry.ts:97`), and that route name `catalogue` has **no entry in `ROUTE_TO_MODULE`** (`services/gateway-service/src/module-guard.ts:60`); `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md` lists `catalogue` among 13 routes with no module key. `catalogue` is also not in `PLATFORM_ROUTES` (`services/gateway-service/src/module-guard.ts:145`), so the API is exposed but not entitlement-gated in the default mode (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:85-87`). See Gaps.

## Module overview

catalogue-service is a real, substantial service, not a stub: 14 route files, 9 migrations, and 16 test files plus an integration test under `services/catalogue-service/tests`. It follows the platform command pattern: mutating endpoints return `202` after enqueueing a command (for example `catalogue.product.create`), a worker consumes it, writes in a transaction and emits an outbox event (`services/catalogue-service/src/topics.ts`, `src/worker.ts`). Reads are synchronous. It was built against the Bharat Sampark requirements QP-001, QP-002 and PC-001..PC-008 (`docs/BHARAT-SAMPARK-RTM.md:130,204-210`; PC-005 and PC-008 rows not individually read - ⚠ ASSUMPTION - verify).

Upstream: billing-service (rate change requests). Downstream: portals, chatbot and field apps via the public projection (`services/catalogue-service/src/modules/products/public-routes.ts`); CRM/helpdesk eligibility needs are listed as wanted in the RTM (`docs/BHARAT-SAMPARK-RTM.md:237,248`) but no caller was verified here.

Governing BRD: `docs/product/CIVITASONE-MASTER-BRD.md` (catalogue-specific section not located - ⚠ ASSUMPTION - verify).

## Actors & permissions

Roles are string literals checked by `requireRole` in each route file; there is no central permission table.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `catalogue_user` | Read products, tree, rates, eligibility rules, bundles, price books, versions, lifecycle, regulatory, classification, public projection | Any write | `services/catalogue-service/src/modules/products/routes.ts:8`, `src/modules/price-books/routes.ts:22` |
| `catalogue_admin` | All writes (products, rates, eligibility, bundles, versions, lifecycle, availability, cross-sell, classification, price books, regulatory); request bundle approval; also appears in approver sets | - | `src/modules/products/routes.ts:9`, `src/modules/bundles/approvals-routes.ts:14-15` |
| `catalogue_approver` | Approve/reject product versions; decide bundle pricing approvals; read governance data | Create/edit products, request approvals | `src/modules/products/versions-routes.ts:20`, `src/modules/bundles/approvals-routes.ts:15` |
| `pricing_officer` | Read and write price books and entries | Other writes | `src/modules/price-books/routes.ts:22-23` |
| `compliance_officer` | Read and write regulatory metadata | Other writes | `src/modules/products/regulatory-routes.ts:13-14` |
| `field_agent` | Read availability lookup/v2, cross-sell, public projection | Writes | `src/modules/products/availability-v2-routes.ts:13`, `src/modules/products/cross-sell-routes.ts:12` |
| `portal_user`, `chatbot_service` | Public projection reads only | Everything else | `src/modules/products/public-routes.ts:38-46` |
| `super_admin` | Included in every set above | - | all route files |

Note: `catalogue_admin` is in the approver sets, so approval authority overlaps with the maker role; the separation is enforced by the maker-checker rule (BRL-CAT-004), not by role.

## Functional behaviours

### FR-CAT-001: Manage the product master

- **Trigger / precondition:** caller has `catalogue_admin` or `super_admin`.
- **Main flow:** 1. `POST /v1/catalogue/products` validates the body (zod) and enqueues `catalogue.product.create`; returns 202. 2. Worker inserts the row and emits `catalogue.product.created`. 3. `PATCH` and `DELETE` follow the same pattern. 4. Reads: list, `tree` (line/family/parent hierarchy), by id.
- **Alternate / error flows:** missing product -> 404 `NOT_FOUND`; role missing -> forbidden; invalid body -> schema error handler.
- **Postcondition:** product row exists with `lifecycle_status` (default `draft`), 4-level hierarchy ids (`line_id`, `family_id`, `parent_id`) and optimistic `version`.
- **Source (path):** `services/catalogue-service/src/modules/products/routes.ts:54-160`, `migrations/0001_catalogue_foundation.sql`, `src/modules/products/consumer.ts`

### FR-CAT-002: Versioned product master with maker-checker approval (PC-001)

- **Trigger / precondition:** a product exists.
- **Main flow:** 1. Maker opens a draft version (`POST /products/:id/versions`). 2. Maker submits it (`.../versions/:versionId/submit`) -> `pending_approval`. 3. A different actor approves or rejects (`.../approve`, `.../reject`) -> `approved` / `rejected`.
- **Alternate / error flows:** a second open version -> 422 `VERSION_ALREADY_OPEN`; bad transition -> 422 `INVALID_TRANSITION`; approver equals maker -> 422 `MAKER_CHECKER_VIOLATION`; reject takes a reason.
- **Postcondition:** version status set; events `catalogue.product_version.opened|submitted|approved|rejected`.
- **Source (path):** `services/catalogue-service/src/modules/products/versions-routes.ts:33-127`, `src/modules/products/version-domain.ts`, `migrations/0004_governance_lifecycle_regulatory_crosssell.sql`, `migrations/0009_product_versions_unique_number.sql`

### FR-CAT-003: Product lifecycle state (PC-002)

- **Main flow:** `POST /products/:id/lifecycle` records a transition; `GET` returns history. Emits `catalogue.product_lifecycle.changed`.
- **Alternate / error flows:** invalid transition -> 422 `INVALID_LIFECYCLE_TRANSITION` (see BRL-CAT-002). With no history the first row must be `active`; self-transitions are rejected. `GET` also returns `allowedNextStates`.
- **Postcondition:** a `product_lifecycle` row (states `active`, `sunset`, `closed_to_new_business`, `retired`) with `effective_from`. The route validates with `validateLifecycleTransition` over `PRODUCT_LIFECYCLE_STATES`.
- **Source (path):** `services/catalogue-service/src/modules/products/lifecycle-routes.ts:27-70`, `src/modules/products/lifecycle-domain.ts`

### FR-CAT-004: Regulatory metadata and expiry watch (PC-003)

- **Main flow:** `PUT /products/:id/regulatory` upserts one record per product (`regulation`, `compliance_status`, `valid_from`, `valid_until`); `GET /regulatory/expiring` lists records nearing `valid_until`.
- **Source (path):** `services/catalogue-service/src/modules/products/regulatory-routes.ts:32-88`, `migrations/0005_catalogue_governance_columns.sql`

### FR-CAT-005: Availability by circle / region / office (PC-004)

- **Main flow:** `PUT /products/:id/availability-v2` replaces the availability set (emits `catalogue.product_availability.changed`); `GET /availability/lookup` resolves availability for a location by specificity. A legacy single-row endpoint `POST /products/:id/availability` remains.
- **Source (path):** `services/catalogue-service/src/modules/products/availability-v2-routes.ts:34-110`, `src/modules/products/availability-domain.ts`, `src/modules/products/routes.ts:157`

### FR-CAT-006: Classification - product code, category, tax rate (QP-001)

- **Main flow:** `PUT /products/:id/classification` sets `product_code`, `category`, `tax_rate_bps` (integer basis points); `GET /products/by-code/:productCode` looks up by code.
- **Source (path):** `services/catalogue-service/src/modules/products/classification-routes.ts:26-76`, `migrations/0005_catalogue_governance_columns.sql`

### FR-CAT-007: Effective-dated rates and external master reference

- **Main flow:** `POST /rates` and a PATCH create and edit rates with `effectiveFrom`/`effectiveTo`; `GET /rates` and `/rates/current` read them. `PUT /rates/:id/external-ref` records that a rate is mastered externally (`source_system`, `external_id`, `synced_at`); `GET /rates/external-refs` lists them (PC-005).
- **Source (path):** `services/catalogue-service/src/modules/rates/routes.ts:40-120`, `src/modules/rates/external-ref-routes.ts:28-82`, `migrations/0002_add_rates_effective_to.sql`

### FR-CAT-008: Eligibility rules and check

- **Main flow:** admin creates/deletes rules per product (`POST/DELETE /eligibility/rules`); `POST /eligibility/check` evaluates customer attributes against a product's rules and returns `{productId, eligible, reasons[]}`.
- **Rule types in code:** `age_range`, `residency`, `segment`, `min_income`, `custom`.
- **Source (path):** `services/catalogue-service/src/modules/eligibility/routes.ts:29-93`, `src/modules/eligibility/domain.ts:1-30`

### FR-CAT-009: Bundles and bundle pricing approval (PC-006)

- **Main flow:** admin manages bundles (`/bundles`, component product ids, at least 1). To price a bundle, `POST /bundles/:id/approvals` requests approval; a different actor decides via `POST /bundles/approvals/:approvalId/decide`. Amount is bigint minor units (paise), serialised as a string.
- **Alternate / error flows:** pending approval already exists -> 422 `APPROVAL_ALREADY_PENDING`; already decided -> 422 `ALREADY_DECIDED`; decider equals requester -> 422 `MAKER_CHECKER_VIOLATION`; short rejection reason -> 422 `REASON_REQUIRED`.
- **Source (path):** `services/catalogue-service/src/modules/bundles/routes.ts:36-133`, `src/modules/bundles/approvals-routes.ts:51-112`

### FR-CAT-010: Cross-sell rules (PC-008)

- **Main flow:** `GET/POST /products/:id/cross-sell`, `DELETE /cross-sell/:ruleId`; `rule_type` in `cross_sell | upsell | complementary`; unique per source/target pair; no self-reference.
- **Source (path):** `services/catalogue-service/src/modules/products/cross-sell-routes.ts:26-78`, `migrations/0005_catalogue_governance_columns.sql`

### FR-CAT-011: Price books and effective price resolution (QP-002)

- **Main flow:** price books (`name`, `segment`, `currency`, `geography`, effective window, `draft|active|archived`) are created/patched; entries are replaced wholesale (`PUT /price-books/:id/entries`). `GET /price-books/resolve` picks the winning price for product + segment + currency + optional circle/region/office, then derives tax from the product's `tax_rate_bps` and returns `amountMinor`, `taxAmountMinor`, `totalAmountMinor` as strings.
- **Alternate / error flows:** no matching active book, or no price for the product -> 404 `NOT_FOUND`.
- **Source (path):** `services/catalogue-service/src/modules/price-books/routes.ts:131-334`, `src/modules/price-books/domain.ts:118-145`

### FR-CAT-012: Public (read-optimised) projection (PC-007)

- **Main flow:** `GET /v1/catalogue/public/products` (paged, `limit` max 200, optional `category`) and `/public/products/:id` return a trimmed projection of publishable products, cached per tenant.
- **Publishable means:** the product's current row in `catalogue.product_lifecycle` is in state `active` AND an `approved` version exists (BRL-CAT-005). This is NOT the legacy `products.lifecycle_status` column; nothing links that column to the lifecycle table, so a product created `draft` with no lifecycle row is never public.
- **Source (path):** `services/catalogue-service/src/modules/products/public-routes.ts:1-155`

### FR-CAT-013: Inbound billing rate change request

- **Trigger:** event `billing.rate.change_requested` consumed by the worker.
- **Main flow:** validate; record in `catalogue.rate_change_requests` (deduped on queue message id); emit `catalogue.rate_change_request.accepted` or `.rejected`. Acceptance does **not** change any price.
- **Rejection codes:** `MALFORMED_PAYLOAD`, `PRODUCT_NOT_FOUND`, `RATE_NOT_FOUND`, `LIFECYCLE_CLOSED`, `NEGATIVE_AMOUNT`, `EFFECTIVE_DATE_IN_PAST`.
- **Source (path):** `services/catalogue-service/src/modules/rates/consumer.ts`, `src/modules/rates/change-request-domain.ts:45-155`, `migrations/0007_rate_change_requests.sql`, `src/worker.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-CAT-001 | Every table has RLS on `tenant_id = current_setting('app.tenant_id')` with matching WITH CHECK; the tenant hook sets the GUC per request | `services/catalogue-service/migrations/0001_catalogue_foundation.sql`, `migrations/0004_governance_lifecycle_regulatory_crosssell.sql`, `src/app.ts` (`createTenantTxHook`) |
| BRL-CAT-002 | `product_lifecycle` machine: first row must be `active` (`INITIAL_LIFECYCLE_STATE`); active -> {sunset, closed_to_new_business, retired}; sunset -> {active, closed_to_new_business, retired}; closed_to_new_business -> retired; retired terminal; self-transition rejected. The state list mirrors the DB CHECK in migration 0004 | `services/catalogue-service/src/modules/products/lifecycle-domain.ts` (`LIFECYCLE_TRANSITIONS`, `validateLifecycleTransition`), `src/modules/products/lifecycle-routes.ts:54` |
| BRL-CAT-003 | Only one open (non-final) version per product | `src/modules/products/versions-routes.ts:55`; test `tests/closure3-s4-05-open-version-race.int.test.ts` |
| BRL-CAT-004 | Maker-checker: the actor who created a version, or requested a bundle approval, cannot approve/reject/decide it | `src/modules/products/versions-routes.ts:91,114`, `src/modules/bundles/approvals-routes.ts:93` |
| BRL-CAT-005 | A product is public only if its current `product_lifecycle` row (via `activeLifecycleProductIds`) is `active` and an approved version exists; the legacy `products.lifecycle_status` is not consulted, and nothing synchronises the two, so a product with no lifecycle row is never public; filter is server-side | `src/modules/products/public-routes.ts:1-30,96`, `src/modules/products/governance-repo.ts:196` |
| BRL-CAT-006 | Money is bigint minor units (paise), serialised as strings in JSON and events; tax is integer basis points, 0..10000 | `src/modules/price-books/routes.ts:117`, `src/topics.ts` (event payload docs), `migrations/0005_catalogue_governance_columns.sql` |
| BRL-CAT-007 | Price resolution: highest geography specificity wins; tie -> latest `effectiveFrom`; tie -> lowest amount | `src/modules/price-books/domain.ts:128-141` |
| BRL-CAT-008 | `product_code` unique per tenant; cross-sell pair unique and no self-reference; one regulatory record per product | `migrations/0005_catalogue_governance_columns.sql` (`uq_products_tenant_product_code`, `uq_cross_sell_rules_pair`, `uq_regulatory_metadata_product`, `ck_cross_sell_no_self_reference`) |
| BRL-CAT-009 | A billing rate change request never moves a price; applying a rate stays behind the governed endpoints | `src/topics.ts` (`rateChangeRequestAccepted` doc comment) |
| BRL-CAT-010 | A business rejection of a rate change request is an event, not a thrown error, so it is not retried or dead-lettered | `src/topics.ts` (`rateChangeRequestRejected` doc comment) |
| BRL-CAT-011 | Mutations are asynchronous (202 + command) and write an `audit.event.record` message in the same transaction; the service has no local audit table | `src/shared/audit.ts:1-9` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `catalogue.products` | name, line/family/parent ids, lifecycle_status, effective_from/to, product_code, category, tax_rate_bps, version | Legacy status set: draft, active, suspended, withdrawn, closed_to_new_business (a separate vocabulary from `product_lifecycle`; not linked to it and not used by the public projection; see Gaps) | `services/catalogue-service/migrations/0001_catalogue_foundation.sql`, `0005_catalogue_governance_columns.sql` |
| `catalogue.product_versions` | product_id, version_number, status (draft/pending_approval/approved/rejected), created_by, submitted_by, rejected_by | Unique (tenant, product, number) | `migrations/0004_...sql`, `0009_product_versions_unique_number.sql` |
| `catalogue.product_lifecycle` | state (active/sunset/closed_to_new_business/retired), effective_from | Authoritative for lifecycle endpoint and public projection; matches `PRODUCT_LIFECYCLE_STATES` | `migrations/0004_governance_lifecycle_regulatory_crosssell.sql` |
| `catalogue.regulatory_metadata` | regulation, compliance_status (compliant/non_compliant/pending_review), valid_from/until | One per product | `migrations/0004_...sql`, `0005_...sql` |
| `catalogue.product_availability` / `_v2` | circle/region/office (ids; v2 adds codes) | v2 is the governed set | `migrations/0001_...sql`, `0004_...sql`, `0005_...sql` |
| `catalogue.rates` | product_id, amount, effective date/to, source_system, external_id, synced_at | | `migrations/0001_...sql`, `0002_add_rates_effective_to.sql`, `0005_...sql` |
| `catalogue.eligibility_rules` | product_id, rule_type, criteria jsonb, status | soft delete (`deleted`) | `migrations/0001_catalogue_foundation.sql` |
| `catalogue.bundles` | name, component_product_ids jsonb, status | No price or validity on the bundle itself | `services/catalogue-service/src/modules/bundles/schema.ts:9-20` |
| `catalogue.bundle_approvals` | bundle_id, requested_by, decided_by, pricing_amount_minor, currency, status | | `migrations/0004_...sql`, `0005_...sql` |
| `catalogue.cross_sell_rules` | source/target product, rule_type, priority, enabled | | `migrations/0004_...sql` |
| `catalogue.price_books`, `price_book_entries` | segment, currency, geography, window, status; entry amount_minor | Unique (tenant, book, product) | `migrations/0006_price_books.sql` |
| `catalogue.rate_change_requests` | source_message_id, outcome | Dedupe anchor | `migrations/0007_rate_change_requests.sql` |
| `_outbox.messages`, `_inbox.processed` | transactional outbox / inbox | | `migrations/0003_outbox_inbox.sql` |
| Commands | `catalogue.{product,rate,eligibility,bundle}.{create,update,delete}` (rate has no delete), plus `product_version.*`, `product_lifecycle.transition`, `regulatory_metadata.upsert`, `product_availability.set/record`, `rate_external_ref.record`, `bundle_approval.request/decide`, `cross_sell_rule.create/delete`, `product.classify`, `price_book.*` | | `services/catalogue-service/src/topics.ts` |
| Events emitted | `catalogue.<entity>.created/updated/deleted`, `product_version.*`, `product_lifecycle.changed`, `regulatory_metadata.upserted`, `product_availability.changed`, `rate_external_ref.recorded`, `bundle_approval.requested/decided`, `cross_sell_rule.*`, `product.classified`, `price_book.*`, `rate_change_request.accepted/rejected` | | `src/topics.ts` |
| Event consumed | `billing.rate.change_requested` | | `src/topics.ts` (`CONSUMED_EVENTS`) |

## API surface

All paths are under `/v1/catalogue` on the service; the gateway exposes them under `/api/v1/catalogue` (`services/gateway-service/src/registry.ts:97`). Mutating calls return 202. File names below are under `services/catalogue-service/src/modules/`.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET | `/products`, `/products/tree`, `/products/:id` | Read products | catalogue_user and above | `products/routes.ts:54-81` |
| POST/PATCH/DELETE | `/products`, `/products/:id` | Manage products | catalogue_admin | `products/routes.ts:90-148` |
| GET/POST | `/products/:id/versions` | List / open version | read / admin | `products/versions-routes.ts:33,45` |
| POST | `/products/versions/:versionId/{submit,approve,reject}` | Version workflow | admin / approver | `products/versions-routes.ts:63-105` |
| GET/POST | `/products/:id/lifecycle` | History / transition | read / admin | `products/lifecycle-routes.ts:27,46` |
| GET/PUT | `/products/:id/regulatory`; GET `/regulatory/expiring` | Regulatory | read / compliance_officer, admin | `products/regulatory-routes.ts:32-58` |
| GET/PUT | `/products/:id/availability-v2`; GET `/availability/lookup`; POST `/products/:id/availability` | Availability | read / admin | `products/availability-v2-routes.ts`, `products/routes.ts:157` |
| GET/PUT | `/products/:id/classification`; GET `/products/by-code/:productCode` | Code/category/tax | read / admin | `products/classification-routes.ts` |
| GET/POST/DELETE | `/products/:id/cross-sell`, `/cross-sell/:ruleId` | Cross-sell | read / admin | `products/cross-sell-routes.ts` |
| GET/POST/PATCH | `/rates`, `/rates/current`, rate by id | Rates | read / admin | `rates/routes.ts:40-90` |
| GET/PUT | `/rates/external-refs`, `/rates/:id/external-ref` | External master | read / admin | `rates/external-ref-routes.ts:28,57` |
| POST/GET/DELETE, POST | `/eligibility/rules`, `/eligibility/rules/:id`, `/eligibility/check` | Eligibility | admin / user | `eligibility/routes.ts` |
| GET/POST/PATCH/DELETE | `/bundles`, `/bundles/:id` | Bundles | user / admin | `bundles/routes.ts:36-127` |
| GET/POST, POST | `/bundles/:id/approvals`, `/bundles/approvals/:approvalId/decide` | Bundle pricing approval | read / admin / approver | `bundles/approvals-routes.ts:51-83` |
| GET/POST/PATCH, GET/PUT | `/price-books`, `/price-books/:id`, `/price-books/:id/entries`, GET `/price-books/resolve` | Price books | read / pricing_officer, admin | `price-books/routes.ts:131-295` |
| GET | `/public/products`, `/public/products/:id` | Public projection | portal_user, chatbot_service, field_agent, catalogue roles | `products/public-routes.ts:121,140` |

The exact PATCH path and any rate GET-by-id route were not individually read (⚠ ASSUMPTION - verify against `rates/routes.ts`).

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-CAT-001 | Security | Tenant isolation by RLS plus per-request GUC | `tests/integration/catalogue-locking.int.test.ts` (⚠ ASSUMPTION - verify it covers RLS) |
| NFR-CAT-002 | Security | Rate limit 300 requests/min per actor, ops paths excluded; request body cap 1 MiB | `services/catalogue-service/src/app.ts` |
| NFR-CAT-003 | Performance | Public projection served from per-tenant cache with bounded TTL; list limit max 200 | `src/modules/products/public-routes.ts:1-47`; `tests/closure3-s4-10-public-batched.test.ts` |
| NFR-CAT-004 | Performance | Product tree read must be bounded | `tests/perf-006-unbounded-tree.test.ts` |
| NFR-CAT-005 | Audit | Mutations enqueue `audit.event.record` in-transaction | `src/shared/audit.ts` |
| NFR-CAT-006 | Availability | Readiness checks db, cache, queue; outbox relay interval 1000 ms | `src/app.ts` (`registerOpsRoutes`), `src/worker.ts` |
| NFR-CAT-007 | Integrity | Money never a JSON number; tax in BigInt | `src/modules/price-books/routes.ts:117,181` |
| NFR-CAT-008 | Migrations | Additive, idempotent, `lock_timeout 5s`, concurrent indexes | `migrations/README.md` |
| NFR-CAT-009 | Accessibility / i18n | Not applicable at service level; UI is out of scope | - |

No latency or throughput target was found in code or docs; none is invented here.

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | None found in catalogue-service; no segment branching | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-CAT-001 | Given a `catalogue_user`, when POST /products, then the call is refused; given `catalogue_admin`, then 202 is returned and a `catalogue.product.created` event is emitted | FR-CAT-001 |
| AC-CAT-002 | Given a version created by actor A and submitted, when A approves it, then 422 `MAKER_CHECKER_VIOLATION`; when actor B (approver) approves, then status `approved` | FR-CAT-002, BRL-CAT-004 |
| AC-CAT-003 | Given an open version, when a second is opened, then 422 `VERSION_ALREADY_OPEN` | FR-CAT-002, BRL-CAT-003 |
| AC-CAT-004 | Given a product with no lifecycle history, when the first transition requested is `sunset`, then 422 `INVALID_LIFECYCLE_TRANSITION`; given a `retired` product, when a transition to `active` is requested, then 422 | FR-CAT-003, BRL-CAT-002 |
| AC-CAT-005 | Given a product whose current lifecycle row is `active` but with no approved version, or a `draft` product with no lifecycle row, when the public list is read, then the product is absent | FR-CAT-012, BRL-CAT-005 |
| AC-CAT-006 | Given two price books of different geography specificity, when resolving, then the more specific wins and amounts are strings | FR-CAT-011, BRL-CAT-006/007 |
| AC-CAT-007 | Given a pending bundle approval, when another is requested, then 422 `APPROVAL_ALREADY_PENDING`; when the requester decides it, then 422 `MAKER_CHECKER_VIOLATION` | FR-CAT-009 |
| AC-CAT-008 | Given `billing.rate.change_requested` for an unknown product, then `catalogue.rate_change_request.rejected` with `PRODUCT_NOT_FOUND` is emitted and no rate changes | FR-CAT-013 |
| AC-CAT-009 | Given tenant A's token, when reading tenant B's product id, then not found | BRL-CAT-001 |
| AC-CAT-010 | Given a `min_income` rule, when /eligibility/check is posted with lower income, then `eligible=false` with a reason | FR-CAT-008 |

Mapping each AC to a specific existing test case was not done (⚠ ASSUMPTION - verify).

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| `catalogue` is absent from `ROUTE_TO_MODULE` and not in `PLATFORM_ROUTES`: the API is exposed but not entitlement-gated in default mode (`off`); it would 403 under `enforce`. Not a module in `MODULE_CATALOGUE`, so no module can be bought or denied for it | open (known finding) | `services/gateway-service/src/module-guard.ts:60,145`, `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:85-87` |
| The governed state machine (`GOVERNED_LIFECYCLE_STATUSES`, `validateGovernedTransition`, draft/submitted/approved/active/suspended/retired/closed_to_new) is dead code: no route calls it (only `tests/lifecycle-state-machine.test.ts` and its own helpers). The live endpoint uses the `product_lifecycle` machine, and the `products.lifecycle_status` column (draft/active/suspended/withdrawn/closed_to_new_business) is a THIRD vocabulary - three competing lifecycle vocabularies, with the column unlinked from the lifecycle table | dead code / inconsistent | `services/catalogue-service/src/modules/products/lifecycle-domain.ts`, `src/modules/products/lifecycle-routes.ts:54`, `migrations/0001_catalogue_foundation.sql` |
| Bundle has no price, validity or discount fields; pricing exists only inside approvals | partial | `services/catalogue-service/src/modules/bundles/schema.ts:9-20`, `docs/gap-ledger/catalogue.md` (BUNDLES-01, status `[~]`) |
| Public projection cache: the only `cache.invalidate` in the service is `rates/consumer.ts:235`, which invalidates key `rate_change_requests`, not `public-products` (`public-routes.ts:129,145`). The public projection is therefore not invalidated by any write and relies solely on the bounded TTL (`public-routes.ts:10-12`) | partial (staleness up to TTL) | `src/modules/products/public-routes.ts:10-12,129,145`, `src/modules/rates/consumer.ts:235` |
| No local audit store; relies on audit-service consuming `audit.event.record`; end-to-end not verified here | by design, unverified | `src/shared/audit.ts` |
| Downstream consumers (CRM, billing quotes, portals, chatbot) of eligibility and price resolve not verified | unknown | `docs/BHARAT-SAMPARK-RTM.md:237,248` (stated as "Need") |
| No catalogue runbook exists | missing | `docs/runbooks/` (no catalogue file) |
| Web UI promised variants/pricing rules it does not show; help article `catalogue` was missing (ledger items mostly closed) | UI gap | `docs/gap-ledger/catalogue.md` |
| No SLO/latency targets defined | missing | none found |
| Rate overlap and effective-window consistency rules not verified | unknown | `src/modules/rates/routes.ts` (only date-format validation read) |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Intended entitlement gating for the `catalogue` route (module-guard modes per `ENTITLEMENT-MODULE-CATALOGUE.md:85-87`: allowed in `off`, would-deny in `shadow`, 403 in `enforce`); decision whether to map it to a module or treat as platform | Gateway domain | open |
| 2 | Whether to delete the dead governed machine and reconcile or drop `products.lifecycle_status` | Catalogue domain | open |
| 3 | (resolved) `catalogue` is not in `PLATFORM_ROUTES` (`module-guard.ts:145`) | Gateway domain | closed |
| 4 | BRD section governing catalogue; RTM rows PC-005/PC-008 | Product owner | open |
| 5 | Complete rate route list and overlap rules | Catalogue domain | open |
| 6 | Whether the integration test covers RLS | QA | open |
| 7 | (resolved) Public projection is not invalidated by any write; TTL only. Open: is the TTL value acceptable for publish/withdraw latency? | Catalogue domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft from catalogue-service source |
