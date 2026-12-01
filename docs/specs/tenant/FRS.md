---
title: "Tenant Management and Plans - Functional Requirements Spec"
doc_type: frs
status: draft
owner: Platform/Tenant
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/tenant-service/src/modules/plans/routes.ts
  - services/tenant-service/src/modules/plans/prices-routes.ts
  - services/tenant-service/src/modules/plans/validators.ts
  - services/tenant-service/src/modules/plans/schema.ts
  - services/tenant-service/src/modules/plans/consumer.ts
  - services/tenant-service/src/modules/subscriptions/routes.ts
  - services/tenant-service/src/modules/subscriptions/consumer.ts
  - services/tenant-service/src/modules/subscriptions/commands.ts
  - services/tenant-service/src/modules/subscriptions/downgrade.ts
  - services/tenant-service/src/modules/subscriptions/sweeper.ts
  - services/tenant-service/src/modules/subscriptions/schema.ts
  - services/tenant-service/src/modules/tenant/routes.ts
  - services/tenant-service/src/modules/tenant/domain.ts
  - services/tenant-service/src/modules/tenant/consumer.ts
  - services/tenant-service/src/modules/tenant/events.ts
  - services/tenant-service/src/modules/tenant/schema.ts
  - services/tenant-service/src/modules/tenant-extensions/routes.ts
  - services/tenant-service/src/modules/settings/routes.ts
  - services/tenant-service/src/modules/settings/schema.ts
  - services/tenant-service/src/topics.ts
  - services/tenant-service/migrations/0028_plans_unique_tenant_code.sql
  - services/tenant-service/migrations/0029_tenant_configs.sql
  - services/tenant-service/migrations/0032_downgrade_requests.sql
  - services/tenant-service/migrations/0036_plan_modules_and_prices.sql
  - services/admin-service/src/modules/composition/plan-apply.ts
  - docs/specs/admin/FRS.md
  - docs/specs/catalogue/FRS.md
---

# Tenant Management and Plans - Functional Requirements Spec

## Purpose

This spec describes what `tenant-service` does today for tenant registration, tenant lifecycle, plans, plan prices, subscriptions and per-tenant configuration. It is written for platform engineers, billing operators and anyone who has to reason about which store decides what a tenant can use. Every behaviour cites the code that implements it. Anything not built is listed under Gaps, not described as a feature.

## Scope

In scope (all under `services/tenant-service/`):

- Tenant registry and lifecycle: create, read, update, suspend, onboard, isolation tier (`src/modules/tenant/`).
- Plan definition and the plan-to-module link (`src/modules/plans/`), including the effective-dated price store and quote.
- Subscriptions: create, upgrade, renew, suspend, cancel, self-service upgrade initiation, downgrade request and approval, period-end downgrade sweep (`src/modules/subscriptions/`).
- Per-tenant structured config (`modules`, `featureFlags`, `billing`) in `tenant.tenant_configs` (`src/modules/tenant-extensions/`) and the generic key/value settings registry (`src/modules/settings/`).

Out of scope here (named, not specified): quotas, org hierarchy, positions, code lists, stewardship, consent exchange and data migration, which are other modules of the same service under `src/modules/`. Module entitlement composition, org profile and plan application are specified in `docs/specs/admin/FRS.md`. The product and service catalogue is specified in `docs/specs/catalogue/FRS.md`. Payment capture and invoicing are not in this service (see Gaps).

## Module overview

`tenant-service` is the control-plane service for tenant identity and commercial terms. It follows the suite's command/consumer pattern: HTTP routes validate and publish a command, return 202, and a queue consumer performs the durable write and emits an event through the outbox (`src/modules/plans/commands.ts`, `src/modules/subscriptions/consumer.ts`). Each module owns its own Postgres schema: `tenant`, `plans`, `subscriptions`, `settings` (`src/modules/*/schema.ts`).

**Boundary with admin-service.** tenant-service owns the tenant registry row, plans, prices and subscriptions. admin-service owns the composition projection (`composition.*`: entitlements, org profile) and does not read tenant-service tables. It consumes `tenant.tenant.created` and reads a plan's resolved module set over HTTP from `GET /v1/plans/:planId/modules`. Applying that set to a tenant is an admin-service maker-checker flow (`services/admin-service/src/modules/composition/plan-apply.ts:1-22`; `docs/specs/admin/FRS.md` FR-ADMIN-001 and BRL-ADMIN-007). tenant-service never writes entitlements.

**Correction to `docs/specs/admin/FRS.md`.** That document lists `plan_modules` as a tenant-service store. There is no table, column or type named `plan_modules` in `services/tenant-service` (a repository-wide grep of `*.ts`, `*.sql` and `*.md` under `services`, `packages` and `docs/specs` finds the name only in the file name `0036_plan_modules_and_prices.sql` and in the admin FRS). The plan-to-module link is two columns on `plans.plans`: `enabled_modules` (jsonb, legacy) and `catalogue_modules` (jsonb, nullable, added by migration 0036), resolved at read time by `resolvePlanModules` (`src/modules/plans/prices-routes.ts`). This spec uses "plan modules" to mean that resolved set.

Governing BRD: ⚠ ASSUMPTION - verify which BRD section governs plans and tenant lifecycle; none was read for this draft.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `platform_admin`, `super_admin` | Create/list/read any tenant, suspend, set isolation tier, onboard; create/update plans; set prices; create, renew, suspend subscriptions; decide downgrade requests; change tenant modules, feature flags and billing config for any tenant | Decide a downgrade request they themselves made (403 `SELF_APPROVAL`) | `src/modules/tenant/routes.ts`, `src/modules/plans/routes.ts`, `src/modules/subscriptions/routes.ts`, `src/modules/tenant-extensions/routes.ts` |
| `tenant_admin` | Read plans, plan modules, prices and quotes; update own tenant; upgrade, cancel, request downgrade for own subscription; read and patch own tenant config; read own billing config | Create plans, set prices, renew or suspend subscriptions, change modules or feature flags, patch billing config, read or write another tenant | `src/modules/plans/routes.ts:14`, `src/modules/subscriptions/routes.ts:29-30`, `src/modules/tenant-extensions/routes.ts` |
| Any authenticated user of a tenant | Read own tenant, own subscription, quotas, the tenant plan comparison list, own tenant's GIGW identity | Read plan catalogue, settings registry | `src/modules/tenant/routes.ts`, `src/modules/subscriptions/routes.ts`, `src/modules/settings/routes.ts` |

Notes: `PATCH /v1/tenants/:tenantId/config` is allowed for `tenant_admin`, but `modules` and `featureFlags` can also be sent inside that body, so a tenant admin can change their own `modules` map through `/config` even though `PATCH .../modules` is platform-only (see Gaps, `src/modules/tenant-extensions/routes.ts`).

## Functional behaviours

### FR-TENANT-001: Register a tenant

- **Trigger / precondition:** Platform admin calls `POST /v1/tenants` or `POST /v1/tenant/onboard`.
- **Main flow:**
  1. Route checks `platform_admin` or `super_admin` and validates the body.
  2. Command is published; consumer inserts the tenant as `draft`, with `isolationTier` from the placement policy (default `pool`) and `profileCode` defaulting from the edition.
  3. Consumer emits `tenant.tenant.created` (v1.1 directory fields) through the outbox, and an audit event for the placement decision.
  4. For `/v1/tenant/onboard`, a second command moves `draft` to `active` and emits `tenant.tenant.onboarded`.
- **Alternate / error flows:** If the onboard command arrives before the create is processed, the consumer throws and the queue redelivers. A redelivered message is skipped via `markProcessed`. If the placement tier is `silo`, an isolation-changed event is also published once.
- **Postcondition:** Tenant row exists (`draft`, or `active` after onboarding); `tenant.tenant.created` (and `tenant.tenant.onboarded`) are available to downstream services.
- **Source (path):** `src/modules/tenant/routes.ts`, `src/modules/tenant/consumer.ts`, `src/modules/tenant/events.ts`

### FR-TENANT-002: Update, suspend and set isolation of a tenant

- **Trigger / precondition:** `PATCH /v1/tenants/:tenantId`, `POST /v1/tenants/:tenantId/suspend`, `PATCH /v1/tenants/:tenantId/isolation`.
- **Main flow:**
  1. Update: `tenant_admin` may update only their own tenant; platform roles may target any tenant. Suspend and isolation are platform-only.
  2. Consumer applies the change under the target tenant's RLS scope and emits `tenant.tenant.updated`, `tenant.tenant.suspended` or `tenant.tenant.isolation_changed`.
  3. Suspend asserts the transition with `assertTransition` before writing.
- **Alternate / error flows:** Cross-tenant update by a `tenant_admin` returns 403. An illegal transition raises `INVALID_TRANSITION`.
- **Postcondition:** Registry row and version updated; event emitted.
- **Source (path):** `src/modules/tenant/routes.ts`, `src/modules/tenant/consumer.ts`, `src/modules/tenant/domain.ts`

### FR-TENANT-003: Define a plan

- **Trigger / precondition:** Platform admin calls `POST /v1/plans` or `PATCH /v1/plans/:planId`.
- **Main flow:**
  1. Body is validated: `code` (2-64 chars, lowercase alphanumeric, hyphen, underscore), `name`, `edition` (`small_office`, `psu`, `govt_dept`), `maxUsers`, `maxStorageGb`, `enabledModules`, optional `catalogueModules`, `priceMinor`, `billingCycle`, `features`.
  2. `catalogueModules`, when given, must contain only ids that exist in the module catalogue (`CATALOGUE_BY_ID`); an unknown id fails validation.
  3. The command handler primes the cache and publishes `tenant.plan.create` (or `.update`); the consumer writes `plans.plans` and emits `tenant.plan.created` or `tenant.plan.updated`.
- **Alternate / error flows:** `code` is unique per tenant (`UNIQUE(tenant_id, code)`), so a duplicate code in the same tenant fails at the database. An update with no fields is rejected.
- **Postcondition:** Plan row exists in the tenant's own plan catalogue (plans are tenant-scoped with forced RLS; there is no global plan catalogue).
- **Source (path):** `src/modules/plans/routes.ts`, `src/modules/plans/validators.ts`, `src/modules/plans/commands.ts`, `src/modules/plans/consumer.ts`, `migrations/0028_plans_unique_tenant_code.sql`

### FR-TENANT-004: Resolve a plan's modules

- **Trigger / precondition:** `GET /v1/plans/:planId/modules` by `platform_admin`, `super_admin` or `tenant_admin`.
- **Main flow:**
  1. The plan is loaded (tenant-scoped).
  2. `resolvePlanModules` takes `catalogueModules` when set, otherwise derives from `enabledModules`, and expands hard dependencies from the catalogue.
  3. The response returns `planId`, `planCode` and the resolved module ids.
- **Alternate / error flows:** Unknown plan returns 404. An unresolvable module graph returns 422 with the resolver's code.
- **Postcondition:** Read-only. The route comment states that applying the set to a tenant is the admin-service maker-checker flow.
- **Source (path):** `src/modules/plans/prices-routes.ts`, `migrations/0036_plan_modules_and_prices.sql`

### FR-TENANT-005: Set a price and get a quote

- **Trigger / precondition:** `POST /v1/plans/prices` (platform admin); `GET /v1/plans/prices` and `GET /v1/plans/:planId/quote` (plan-read roles).
- **Main flow:**
  1. Price body: `subjectKind` (`plan` or `addon`), `subjectKey` (plan code or catalogue module id), `billingCycle`, `amountMinor` (paise, net of GST), `gstRateBps` (default 1800), `effectiveFrom`, optional `note`. An add-on must be a sellable, non-core catalogue module.
  2. The route rejects a price that overlaps existing rows (409) and a plan code that does not exist (404); the consumer re-checks inside its transaction.
  3. A new price closes the previous open row (`effective_to`) and inserts a new one; `tenant.plan.price_recorded` is emitted.
  4. Quote returns per-line net, GST and gross for the plan plus chosen add-ons on a date and cycle, all amounts as strings in paise.
- **Alternate / error flows:** Missing price returns 404 `PRICE_NOT_FOUND`; other price errors return 409. The database trigger refuses DELETE and any UPDATE other than closing an open row once.
- **Postcondition:** Price history is append-only. Currency is fixed to INR by a CHECK.
- **Source (path):** `src/modules/plans/prices-routes.ts`, `src/modules/plans/prices.ts`, `migrations/0036_plan_modules_and_prices.sql`

### FR-TENANT-006: Subscription lifecycle (platform-driven)

- **Trigger / precondition:** `POST /v1/subscriptions` (create), `.../upgrade`, `.../cancel`, `.../renew`, `.../suspend`.
- **Main flow:**
  1. Create is platform-only and starts the subscription in `trial`.
  2. Upgrade (tenant admin or platform) sets the new plan and status `active`; cancel sets `cancelled`, `cancelledAt`, reason, and `endDate` (now if immediate, else period end); renew (platform) sets `active` with new period dates; suspend (platform) sets `suspended`.
  3. Each consumer asserts the transition against the table in BRL-TENANT-003, writes under a transaction with `markProcessed`, emits the matching event and invalidates the cache.
- **Alternate / error flows:** An illegal transition throws a non-retryable error and the message is dead-lettered. Renew from a state other than `active` or `past_due` is non-retryable.
- **Postcondition:** Subscription row carries the new plan and status; events `tenant.subscription.created|upgraded|cancelled|renewed|suspended` are emitted.
- **Source (path):** `src/modules/subscriptions/routes.ts`, `src/modules/subscriptions/consumer.ts`, `src/modules/subscriptions/validators.ts`

### FR-TENANT-007: Self-service upgrade, cancel and plan comparison

- **Trigger / precondition:** `POST /v1/tenant/subscription/upgrade`, `POST /v1/tenant/subscription/cancel`, `GET /v1/tenant/plans`, `GET /v1/tenant/subscription/current`, `GET /v1/tenant/subscription/invoice-history`.
- **Main flow:**
  1. Upgrade initiation publishes a command and returns 202 with a `razorpayOrderId`; the consumer records the intent by emitting `tenant.subscription.upgrade_initiated`. The consumer comment says activation happens on payment confirmation.
  2. Self-cancel publishes `tenant.subscription.cancel_self` and emits `tenant.subscription.cancelled_self`, with the status set to `cancelled`.
  3. Invoice history is fetched from billing-service with an internal service secret and a 5-second timeout; on any failure it returns an empty list.
- **Alternate / error flows:** Body validation failure returns 400 `VALIDATION_FAILED`.
- **Postcondition:** No plan change results from upgrade initiation (see Gaps for the missing confirmation step).
- **Source (path):** `src/modules/subscriptions/routes.ts`, `src/modules/subscriptions/commands.ts`, `src/modules/subscriptions/consumer.ts`

### FR-TENANT-008: Downgrade request, approval and period-end apply

- **Trigger / precondition:** `POST /v1/tenant/subscription/downgrade` (tenant admin); `POST .../downgrade-requests/:requestId/decision` (platform); sweeper timer.
- **Main flow:**
  1. The route refuses with 404 (no subscription or unknown target plan), 409 `SAME_PLAN`, 409 `NOT_A_DOWNGRADE` (target not strictly cheaper), 409 `USAGE_EXCEEDS_TARGET_PLAN` (live `users` or `storage_gb` quota usage above the target's limits), 409 `REQUEST_ALREADY_PENDING`, or 409 `DOWNGRADE_ALREADY_SCHEDULED`.
  2. Otherwise a request row is created `pending` with a usage snapshot and a reason of at least 10 characters.
  3. A platform user approves or rejects. The route and consumer reject self-approval; a CHECK in the table also enforces approver differs from requester. Rejection needs a reason of at least 3 characters.
  4. On approval the consumer re-checks usage and that the subscription is still on the original plan, then sets `effectiveAt` to the current period end. It does not change the plan yet.
  5. The sweeper (every 15 minutes by default) finds due approved requests through a SECURITY DEFINER function and publishes one apply command each; the consumer changes `planId` only if the subscription is still on the original plan, records `applyOutcome`, and emits `tenant.subscription.downgraded`.
- **Alternate / error flows:** If usage or the plan changed since the request, approval is converted to a rejection with `USAGE_EXCEEDS_TARGET_PLAN` or `PLAN_OR_SUBSCRIPTION_CHANGED`. A skipped apply records `skipped_plan_changed`.
- **Postcondition:** Plan changes only at period end, after a second person approved.
- **Source (path):** `src/modules/subscriptions/routes.ts`, `src/modules/subscriptions/consumer.ts`, `src/modules/subscriptions/downgrade.ts`, `src/modules/subscriptions/sweeper.ts`, `migrations/0032_downgrade_requests.sql`, `migrations/0033_downgrade_period_end.sql`

### FR-TENANT-009: Tenant config (modules, feature flags, billing)

- **Trigger / precondition:** Routes under `/v1/tenants/:tenantId/` : `config`, `modules`, `feature-flags`, `billing`, `stats`.
- **Main flow:**
  1. A read creates the single `tenant.tenant_configs` row for the tenant if it is absent, with empty JSON maps.
  2. `PATCH .../config` (tenant admin or platform) writes `billing`, `modules` and `featureFlags` from the body; the tenant must exist or the call returns 404.
  3. `PATCH .../modules`, `.../feature-flags`, `.../billing` (platform only) merge the supplied keys into the stored map.
  4. The route returns 202 after the write.
- **Alternate / error flows:** A caller whose tenant differs from `:tenantId` and who lacks a platform role gets 403. Unlike every other write in this service, these writes happen in the request, not through the queue (see Gaps).
- **Postcondition:** `tenant_configs` holds the maps. No consumer reads them in the services searched (see Data & events).
- **Source (path):** `src/modules/tenant-extensions/routes.ts`, `migrations/0029_tenant_configs.sql`

### FR-TENANT-010: Generic tenant settings registry

- **Trigger / precondition:** `PUT/DELETE /v1/settings`, `GET /v1/settings`, `GET /v1/tenant/settings`, `GET /v1/settings/:key`, `GET /v1/settings/tenant/:tenantId`, `GET /v1/tenant/gigw-identity`.
- **Main flow:**
  1. Admin roles upsert or delete a key (lowercase dot-notation, 1-128 chars) through the queue; the GIGW identity key is shape-validated on write.
  2. List responses mask values whose key name looks like a credential (`********`).
- **Alternate / error flows:** The per-key read is not masked; it is restricted to admin roles. The cross-tenant read is platform-only.
- **Postcondition:** `settings.tenant_settings` holds one row per tenant and key.
- **Source (path):** `src/modules/settings/routes.ts`, `src/modules/settings/schema.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-TENANT-001 | Tenant status transitions: draft to active or archived; active to suspended, restricted or offboarding; suspended to active or offboarding; restricted to active or suspended; offboarding to archived; archived has none. | `src/modules/tenant/domain.ts` |
| BRL-TENANT-002 | The tenant status column is limited by CHECK to draft, active, suspended, restricted, offboarding, archived. | `migrations/0024_tenant_status_check_state_machine_sync.sql` |
| BRL-TENANT-003 | Subscription transitions: trial to active or cancelled; active to past_due, suspended or cancelled; past_due to active, suspended or cancelled; suspended to active or cancelled; cancelled has none. | `src/modules/subscriptions/consumer.ts:26-32` |
| BRL-TENANT-004 | A plan `code` is unique per tenant, not globally. | `migrations/0028_plans_unique_tenant_code.sql` |
| BRL-TENANT-005 | A plan's `catalogueModules` may contain only known catalogue module ids; NULL means derive from `enabledModules`. | `src/modules/plans/validators.ts`, `src/modules/plans/schema.ts` |
| BRL-TENANT-006 | Prices are INR only, in paise, net of GST; the GST rate in basis points is stored on the row. At most one open-ended price per subject and cycle. | `migrations/0036_plan_modules_and_prices.sql` |
| BRL-TENANT-007 | Price rows are append-only: DELETE is refused and the only UPDATE allowed closes an open price once. | `migrations/0036_plan_modules_and_prices.sql` |
| BRL-TENANT-008 | An add-on price may be set only for a non-core catalogue module. | `src/modules/plans/validators.ts` |
| BRL-TENANT-009 | A downgrade target must be strictly cheaper than the current plan and current users and storage usage must not exceed the target's limits. | `src/modules/subscriptions/downgrade.ts` |
| BRL-TENANT-010 | A downgrade is a request approved by a different platform user; one pending request per tenant; approval schedules the change for period end. | `src/modules/subscriptions/routes.ts`, `migrations/0032_downgrade_requests.sql` |
| BRL-TENANT-011 | A tenant admin may act only on their own tenant for update, config and billing reads. | `src/modules/tenant/routes.ts`, `src/modules/tenant-extensions/routes.ts` |
| BRL-TENANT-012 | Plan, price, subscription, config and settings tables use forced row-level security keyed on `tenant.current_tenant_id()`. | `migrations/0029_tenant_configs.sql`, `migrations/0036_plan_modules_and_prices.sql` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `tenant.tenants` | id, name, domain (unique), edition, profile_code, status, region, residency, isolation_tier, parent_tenant_id, settings, version | Tenant registry. `edition` is free text in Drizzle (govt, psu, private, ngo, section8, cooperative, small_office); migration 0034 validates the edition CHECK, which its header records as having rejected a live row with edition `govt_dept`. | `src/modules/tenant/schema.ts`, `migrations/0034_tenants_edition_check_validate.sql` |
| `plans.plans` | id, tenant_id, code, name, edition (`small_office`, `psu`, `govt_dept`), max_users, max_storage_gb, enabled_modules, catalogue_modules, price_minor, billing_cycle, features, version | Per-tenant plan catalogue. Note the plan edition enum uses `govt_dept`; the tenant edition uses `govt`. Admin maps `govt` to `govt_dept`. | `src/modules/plans/schema.ts`, `docs/specs/admin/FRS.md` FR-ADMIN-001 |
| `plans.plan_prices` | subject_kind, subject_key, billing_cycle, amount_minor, gst_rate_bps, effective_from, effective_to | Append-only price history. | `migrations/0036_plan_modules_and_prices.sql` |
| `subscriptions.subscriptions` | tenant_id, plan_id, status, start_date, end_date, trial_ends_at, current_period_start/end, cancelled_at, cancel_reason | Status enum: trial, active, past_due, suspended, cancelled. | `src/modules/subscriptions/schema.ts` |
| `subscriptions.downgrade_requests` | subscription_id, from_plan_id, target_plan_id, reason, usage_snapshot, status, requested_by, decided_by, effective_at, applied_at, apply_outcome | Status: pending, approved, rejected. | `src/modules/subscriptions/schema.ts`, `migrations/0032_downgrade_requests.sql` |
| `tenant.tenant_configs` | tenant_id (PK), modules (map of module to boolean), feature_flags, billing, updated_by | One row per tenant, created lazily on first read. | `migrations/0029_tenant_configs.sql`, `src/modules/tenant/schema.ts` |
| `settings.tenant_settings` | tenant_id, key, value | Generic key/value registry; separate from `tenant_configs`. | `src/modules/settings/schema.ts` |
| Events emitted | `tenant.tenant.created|updated|suspended|onboarded|isolation_changed`, `tenant.plan.created|updated|price_recorded`, `tenant.subscription.created|upgraded|cancelled|renewed|suspended|upgrade_initiated|downgraded|downgrade_requested|downgrade_rejected|cancelled_self`, `tenant.quota.*`, `tenant.setting.upserted|deleted` | Via outbox. `tenant.deleted` is declared but no emitter was found in `services/tenant-service/src`. | `src/topics.ts` |

### How plan modules relate to catalogue entitlement (the disconnect)

There are several stores that each answer "which modules does this tenant have", and they are not wired together by default:

1. **Plan modules** - `plans.plans.enabled_modules` / `catalogue_modules` in tenant-service. It describes what a plan is sold as. It is a template, not a tenant's live state. Nothing in tenant-service reads it when a subscription is created, upgraded or downgraded: the subscription consumers change only `planId` and `status`.
2. **Tenant config modules** - `tenant.tenant_configs.modules` in tenant-service. A platform admin can set per-module booleans for a tenant. A search of `services/gateway-service/src` and `services/admin-service/src` for `tenant_configs` and `tenantConfigs` found no reader. ⚠ ASSUMPTION - verify that no other service (for example web or install-service) reads it.
3. **Catalogue entitlement** - `composition.tenant_entitlement` in admin-service, which is what the gateway module guard is documented to use when `MODULE_SOURCE=catalogue` (`docs/specs/admin/FRS.md` Gaps; default off).
4. **Admin's older switch list and the gateway's `ROUTE_TO_MODULE`** - documented in `docs/specs/admin/FRS.md` Gaps; not re-verified here.

The only designed bridge from (1) to (3) is manual: an admin requests a plan application in admin-service, which fetches `GET /v1/plans/:planId/modules` and a second person approves; this is not triggered by a subscription change (`services/admin-service/src/modules/composition/plan-apply.ts:1-22`). A tenant that upgrades or downgrades its subscription therefore keeps its previous entitlements until someone runs a plan application. There is no link at all from (2) to (3). This is the central gap of this domain.

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/tenants` | Create tenant | platform | `src/modules/tenant/routes.ts` |
| GET | `/v1/tenants` | List all tenants (control-plane read, audited, rate limited) | platform | `src/modules/tenant/routes.ts` |
| GET | `/v1/tenants/current`, `/v1/tenant/current` | Own tenant | authenticated | `src/modules/tenant/routes.ts` |
| GET | `/v1/tenants/:tenantId` | Read tenant | authenticated; cross-tenant needs platform | `src/modules/tenant/routes.ts` |
| PATCH | `/v1/tenants/:tenantId` | Update tenant | platform or own-tenant `tenant_admin` | `src/modules/tenant/routes.ts` |
| PATCH | `/v1/tenants/:tenantId/isolation` | Set pool or silo | platform | `src/modules/tenant/routes.ts` |
| POST | `/v1/tenants/:tenantId/suspend` | Suspend | platform | `src/modules/tenant/routes.ts` |
| POST | `/v1/tenant/onboard` | Create and activate | platform | `src/modules/tenant/routes.ts` |
| POST/GET/PATCH | `/v1/plans`, `/v1/plans/:planId` | Plan CRUD (no delete) | write platform; read plan-read roles | `src/modules/plans/routes.ts` |
| GET | `/v1/plans/:planId/modules` | Resolved plan modules | plan-read roles | `src/modules/plans/prices-routes.ts` |
| GET/POST | `/v1/plans/prices` | List / set prices | read plan-read roles; write platform | `src/modules/plans/prices-routes.ts` |
| GET | `/v1/plans/:planId/quote` | GST-separate quote | plan-read roles | `src/modules/plans/prices-routes.ts` |
| POST/GET | `/v1/subscriptions`, `/v1/subscriptions/:subscriptionId`, `/v1/subscriptions/current` | Create / read | create platform; read authenticated | `src/modules/subscriptions/routes.ts` |
| POST | `/v1/subscriptions/:subscriptionId/upgrade|cancel|renew|suspend` | Lifecycle commands | upgrade, cancel admin roles; renew, suspend platform | `src/modules/subscriptions/routes.ts` |
| GET | `/v1/tenant/plans` | Plan comparison list (static, see Gaps) | authenticated | `src/modules/subscriptions/routes.ts` |
| GET | `/v1/tenant/subscription/current`, `/invoice-history`, `/downgrade-requests` | Own subscription data | admin roles | `src/modules/subscriptions/routes.ts` |
| POST | `/v1/tenant/subscription/upgrade|downgrade|cancel` | Self-service | admin roles | `src/modules/subscriptions/routes.ts` |
| GET | `/v1/tenant/subscription/downgrade-requests/pending` | Billing queue | platform | `src/modules/subscriptions/routes.ts` |
| POST | `/v1/tenant/subscription/downgrade-requests/:requestId/decision` | Approve or reject | platform | `src/modules/subscriptions/routes.ts` |
| GET/PATCH | `/v1/tenants/:tenantId/config` | Read / write config | read own or platform; write admin roles | `src/modules/tenant-extensions/routes.ts` |
| PATCH | `/v1/tenants/:tenantId/modules`, `/feature-flags`, `/billing` | Merge into config maps | platform | `src/modules/tenant-extensions/routes.ts` |
| GET | `/v1/tenants/:tenantId/feature-flags`, `/stats`, `/billing` | Reads | own or platform; billing needs admin role | `src/modules/tenant-extensions/routes.ts` |
| PUT/DELETE/GET | `/v1/settings`, `/v1/settings/:key`, `/v1/tenant/settings`, `/v1/settings/tenant/:tenantId`, `/v1/tenant/gigw-identity` | Settings registry | admin roles; cross-tenant platform; GIGW identity any user | `src/modules/settings/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-TENANT-001 | security | Every tenant-scoped table enforces forced RLS on `tenant.current_tenant_id()`; cross-tenant reads go only through SECURITY DEFINER functions (list-all, pending downgrades, due downgrades). | `tests/rls-isolation.test.ts`, `tests/plans-list-rls.test.ts` |
| NFR-TENANT-002 | audit | Plan, subscription, setting and tenant changes emit events through the outbox in the same transaction as the write. | `tests/consumer.integration.test.ts` |
| NFR-TENANT-003 | audit | Maker-checker on downgrades is enforced three times: route, consumer, and a database CHECK. | `tests/w3-downgrade-request.test.ts` |
| NFR-TENANT-004 | performance | `GET /v1/tenants` is rate limited to 60 per minute. No latency or throughput figure is defined in code. ⚠ ASSUMPTION - verify SLOs with the platform owner. | route config in `src/modules/tenant/routes.ts` |
| NFR-TENANT-005 | availability | Writes are asynchronous (202); invoice history degrades to an empty list when billing-service is unreachable, which hides outages from the caller. | `src/modules/subscriptions/routes.ts` |
| NFR-TENANT-006 | security | Setting values whose key matches a credential pattern are masked in list responses. | `tests/w2-settings-list-masking.test.ts` |
| NFR-TENANT-007 | i18n | Amounts are INR minor units serialised as strings. No other currency is accepted. | `migrations/0036_plan_modules_and_prices.sql` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| All | The service is segment-agnostic in code. Plan `edition` is limited to `small_office`, `psu`, `govt_dept`; tenant editions additionally include `private`, `ngo`, `section8`, `cooperative` with no matching plan edition. | no (⚠ ASSUMPTION - verify how segment tenants outside the three plan editions are subscribed) |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-TENANT-001 | Given a platform admin, when `POST /v1/tenants` is called, then the response is 202 and a `draft` tenant plus `tenant.tenant.created` appear; a non-platform caller gets 403 | FR-TENANT-001 |
| AC-TENANT-002 | Given a `tenant_admin` of tenant A, when they PATCH tenant B, then the response is 403 | FR-TENANT-002 |
| AC-TENANT-003 | Given an `active` tenant, when it is suspended, then it becomes `suspended`; given an `archived` tenant, when suspend is requested, then it fails with `INVALID_TRANSITION` | FR-TENANT-002 |
| AC-TENANT-004 | Given a plan body with an unknown `catalogueModules` id, when `POST /v1/plans` is called, then validation fails | FR-TENANT-003 |
| AC-TENANT-005 | Given two tenants, when each creates a plan with the same code, then both succeed; the same code twice in one tenant fails | FR-TENANT-003 |
| AC-TENANT-006 | Given a plan with `catalogueModules` NULL, when `GET /v1/plans/:id/modules` is called, then the set is derived from `enabledModules` with dependencies expanded | FR-TENANT-004 |
| AC-TENANT-007 | Given an open price, when a new price is set from a later date, then the old row is closed and only one open row remains; a DELETE on a price row is refused | FR-TENANT-005 |
| AC-TENANT-008 | Given a quote request, when prices exist, then GST is returned separately from net and gross | FR-TENANT-005 |
| AC-TENANT-009 | Given a `cancelled` subscription, when renew is sent, then it is dead-lettered as non-retryable | FR-TENANT-006 |
| AC-TENANT-010 | Given usage above the target plan's `maxUsers`, when a downgrade is requested, then the response is 409 `USAGE_EXCEEDS_TARGET_PLAN` | FR-TENANT-008 |
| AC-TENANT-011 | Given a downgrade requested by user X, when X decides it, then the response is 403 `SELF_APPROVAL` | FR-TENANT-008 |
| AC-TENANT-012 | Given an approved downgrade, when the period end passes and the sweeper runs, then `planId` changes once and `applyOutcome` is `applied`; if the plan moved meanwhile, the outcome is `skipped_plan_changed` | FR-TENANT-008 |
| AC-TENANT-013 | Given a tenant admin, when they `GET` another tenant's config, then the response is 403 | FR-TENANT-009 |
| AC-TENANT-014 | Given a setting key containing `secret`, when the list is read, then its value is `********` | FR-TENANT-010 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Multiple, disconnected enablement stores: plan modules (`plans.plans`), `tenant.tenant_configs.modules`, admin catalogue entitlements, admin's older switch list, gateway `ROUTE_TO_MODULE`. No code propagates a plan or subscription change into entitlements; the only bridge is an admin-service manual plan application. | partial / unwired by design | `services/admin-service/src/modules/composition/plan-apply.ts:1-22`, `src/modules/subscriptions/consumer.ts`, `docs/specs/admin/FRS.md` |
| `tenant_configs.modules` has no reader found in gateway-service or admin-service source; the map is written but may enforce nothing | unverified / likely dark | `src/modules/tenant-extensions/routes.ts` (writers only) |
| `plan_modules` is cited as a store in the admin FRS but does not exist; the link is two jsonb columns on `plans.plans`. The admin FRS should be corrected | doc defect | `migrations/0036_plan_modules_and_prices.sql` |
| `GET /v1/tenant/plans` returns a hard-coded list with non-UUID ids (`plan-small-office`, `plan-psu`, `plan-govt`), prices and module lists that do not come from `plans.plans`, and module keys (`finance`, `citizen`) that are not shown to match catalogue ids. It disagrees with the real plan catalogue and with downgrade, which needs UUID plan ids | stub | `src/modules/subscriptions/routes.ts:104-126` |
| Upgrade is not completed: initiation fabricates a `razorpayOrderId` locally and records intent only. No payment confirmation, webhook or activation consumer exists in this service | stub | `src/modules/subscriptions/commands.ts:107-118`, `src/modules/subscriptions/consumer.ts:158-173` |
| Legacy `subscriptionDowngrade` command and consumer change `planId` immediately; no route in `subscriptions/routes.ts` publishes it, but it bypasses the approval and period-end rule if published | latent hazard | `src/modules/subscriptions/consumer.ts` (subscribe on `COMMANDS.subscriptionDowngrade`), `src/modules/subscriptions/commands.ts:160` |
| Tenant lifecycle: only create, onboard and suspend have commands and routes. `restricted`, `offboarding`, `archived` exist in the state machine but no route, command or consumer moves a tenant into them, and there is no reactivation route. `tenant.deleted` is declared with no emitter found | missing | `src/modules/tenant/domain.ts`, `src/topics.ts`, `src/modules/tenant/routes.ts` |
| No link between tenant suspension and subscription status, or between subscription state and tenant state; none found in code | missing | `src/modules/tenant/consumer.ts`, `src/modules/subscriptions/consumer.ts` |
| Trial expiry, `past_due` entry and renewal are not automated; `past_due` has transitions but nothing in this service sets it. Only the downgrade sweeper runs on a timer | missing | `src/modules/subscriptions/consumer.ts`, `src/modules/subscriptions/sweeper.ts` |
| No plan deactivation or delete route, and no rule that stops a plan in use by a subscription from being edited (limits changed under live subscribers) | missing | `src/modules/plans/routes.ts` |
| Plan `enabledModules` is not validated against the catalogue (only `catalogueModules` is); `resolveAndValidateModules` is defined in validators but no caller exists anywhere in `services/tenant-service/src` | partial | `src/modules/plans/validators.ts` |
| Config writes (`/config`, `/modules`, `/feature-flags`, `/billing`) write synchronously in the request, return 202 anyway, and emit no outbox event or audit record; this departs from the service's command pattern and leaves no audit trail | partial | `src/modules/tenant-extensions/routes.ts` |
| A `tenant_admin` can change own `modules` and `featureFlags` by sending them in `PATCH .../config`, although the dedicated routes are platform-only | permission inconsistency | `src/modules/tenant-extensions/routes.ts` |
| Two config stores overlap: `tenant.tenant_configs` and `settings.tenant_settings`; relationship undocumented | open question | `docs/specs/admin/FRS.md` Gaps, `src/modules/settings/schema.ts` |
| Plan edition (`govt_dept`) and tenant edition (`govt`) use different names; segments `private`, `ngo`, `section8`, `cooperative` have no plan edition | partial | `src/modules/plans/validators.ts`, `src/modules/tenant/domain.ts` |
| Tenant erasure of `plan_prices` is blocked by its own trigger; the migration notes a future job must disable it, undecided | open decision | `migrations/0036_plan_modules_and_prices.sql:10-13` |
| Subscription read `GET /v1/subscriptions/:subscriptionId` has no role check beyond authentication | observation | `src/modules/subscriptions/routes.ts:44` |
| Invoice history swallows billing-service errors and returns an empty list | partial | `src/modules/subscriptions/routes.ts:222-244` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Which BRD section governs plans, subscriptions and tenant lifecycle | Platform/Tenant | open |
| 2 | No service other than those searched reads `tenant.tenant_configs` (web, install-service and others were not searched) | Platform/Tenant | open |
| 3 | Intended role of `tenant_configs.modules` once the catalogue is the single source | Platform/Admin | open |
| 4 | Whether a subscription change should automatically trigger a plan application in admin-service | Platform/Billing | open |
| 5 | How segment tenants outside `small_office`, `psu`, `govt_dept` are plan-subscribed | Platform/Tenant | open |
| 6 | Latency and throughput targets for tenant-service | Platform/Ops | open |
| 7 | Where payment confirmation for self-service upgrade is meant to live (billing-service?) | Platform/Billing | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft |
