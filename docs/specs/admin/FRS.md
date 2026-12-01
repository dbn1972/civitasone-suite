---
title: "Admin and Tenant Administration - Functional Requirements Spec"
doc_type: frs
status: draft
owner: Platform/Admin
segments: [govt_dept, psu, section8, msme]   # govt_small_office is a profile of the govt family; see Segment variations
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/admin-service/src/app.ts
  - services/admin-service/src/worker.ts
  - services/admin-service/src/topics.ts
  - services/admin-service/src/module-cache-notify.ts
  - services/admin-service/src/shared/context.ts
  - services/admin-service/src/modules/composition/domain.ts
  - services/admin-service/src/modules/composition/routes.ts
  - services/admin-service/src/modules/composition/repo.ts
  - services/admin-service/src/modules/composition/schema.ts
  - services/admin-service/src/modules/composition/commands.ts
  - services/admin-service/src/modules/composition/consumer.ts
  - services/admin-service/src/modules/composition/gateway-map.ts
  - services/admin-service/src/modules/composition/single-source.ts
  - services/admin-service/src/modules/composition/module-source.ts
  - services/admin-service/src/modules/composition/profile-onboard.ts
  - services/admin-service/src/modules/composition/plan-apply.ts
  - services/admin-service/src/modules/config/routes.ts
  - services/admin-service/src/modules/tenants/routes.ts
  - services/admin-service/src/modules/tenants/domain.ts
  - services/admin-service/src/modules/tenants/validators.ts
  - services/admin-service/src/modules/tenants/tenant-created.ts
  - services/admin-service/src/modules/tenants/lifecycle-routes.ts
  - services/admin-service/src/modules/tenants/lifecycle-domain.ts
  - services/admin-service/src/modules/tenant-settings/routes.ts
  - services/admin-service/src/modules/tenant-settings/validators.ts
  - services/admin-service/src/modules/platform-ops/routes.ts
  - services/admin-service/src/modules/platform-ops/domain.ts
  - services/admin-service/src/modules/platform-catalogue/routes.ts
  - services/admin-service/src/modules/feature-flags/routes.ts
  - services/admin-service/src/modules/org-hierarchy-levels/routes.ts
  - services/admin-service/src/modules/role-permissions-audit/commands.ts
  - services/admin-service/src/modules/role-permissions-audit/consumer.ts
  - services/admin-service/migrations/0025_module_composition.sql
  - services/admin-service/migrations/0050_module_enforcement_mode.sql
  - services/admin-service/migrations/0059_module_catalogue_truth.sql
  - services/admin-service/migrations/0060_plan_apply_requests.sql
  - services/tenant-service/migrations/0036_plan_modules_and_prices.sql
  - services/tenant-service/src/modules/plans/routes.ts
  - services/gateway-service/src/module-guard.ts
  - services/payroll-service/src/shared/tenant-modules.ts
  - services/smarttransfer-service/src/shared/entitlement.ts
  - packages/tenant-profile/src/index.ts
  - docs/runbooks/admin.md
  - docs/gap-ledger/admin.md
---

# Admin and Tenant Administration - Functional Requirements Spec

## Purpose

This spec states what `admin-service` does today, grounded in source, for product owners, QA, and engineers who change or test tenant administration and module composition. It covers the platform control plane: tenant directory and lifecycle, onboarding, org-profile and module composition, entitlement enforcement signalling, tenant settings, and feature flags. It records what is not built or not wired in the Gaps section. It describes behaviour; it does not restate the BRD.

## Scope

In scope (all in `services/admin-service`):

- Tenant directory, create, lifecycle (suspend, reactivate, edition change) with maker-checker.
- Module composition: module registry, bundles, org profiles, per-tenant entitlements, enforcement mode, plan application.
- The older module switch list (`config.admin_module_configs`) and its retirement path under `MODULE_SOURCE=catalogue`.
- Tenant settings (general, email, security, integrations), logo, org hierarchy levels.
- Platform onboarding queue and platform-operator data-access audit.
- Feature flags (platform-wide and per-tenant).

Out of scope here (named, not specified): the service-level modules listed under `services/admin-service/src/modules/` that have their own concerns (api-keys, webhooks, backup, custom-domains, data-export, sandbox, security-incident, compliance, reconciliation, scheduled-jobs, support, identity-providers). User, role and permission authoring is not in admin-service; admin only audits role-permission changes (see Gaps). Plans and prices are owned by `services/tenant-service`.

## Module overview

`admin-service` is the control plane. It has a REST app (`src/app.ts`) and a worker (`src/worker.ts`) that registers the composition and profile-onboard consumers (`worker.ts:41,43`). Writes follow the platform CQRS pattern: route validates, publishes a command with a deterministic message id, returns 202, and a consumer performs the guarded write plus an `audit.event.record` in one transaction (`composition/commands.ts`, `composition/consumer.ts`, `topics.ts:28-46`). Some composition writes (enable, disable, onboard, bundle enable) are synchronous in the route and return the tenant view.

Upstream: `tenant-service` emits `tenant.tenant.created` and `tenant.tenant.onboarded`; plans are read from `tenant-service` (`composition/plan-apply.ts`). Downstream: the gateway module guard and payroll, procurement and smarttransfer services read the composition projection (see Data & events). Composition schema is `composition.*` in the admin database; migrations are `services/admin-service/migrations/`.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `super_admin`, `platform_admin` (platform operators) | Create/list/read tenants; request and decide lifecycle actions; set per-tenant enforcement mode; request and approve plan applications; read editions, entitlements, gateways; run onboarding queue; apply composition to any tenant via `tenantId` | Approve their own plan-application request (409 `MAKER_CHECKER_VIOLATION`) | `src/shared/context.ts:43-47`, `modules/tenants/routes.ts`, `modules/composition/routes.ts:278-300`, `modules/composition/plan-apply.ts` |
| `tenant_admin` | Read composition registry/settings/tenant view; onboard, enable/disable modules and bundles, apply a plan for its OWN tenant; edit tenant settings, logo, org hierarchy levels; toggle legacy module switches; manage tenant feature flags | Set enforcement mode; act on another tenant; create tenants; approve lifecycle actions (approvers are platform roles only) | `modules/composition/routes.ts:15-16`, `modules/tenant-settings/routes.ts:26`, `modules/config/routes.ts:19`, `modules/tenants/lifecycle-domain.ts:12` |
| Any authenticated user | Read own tenant enabled modules (`my-modules`) for nav visibility | Anything else | `modules/composition/routes.ts:243-255` |
| Internal service caller | Read `GET /v1/admin/composition/internal/:tenantId/modules` with `x-internal: 1` and a matching `x-internal-secret` (constant-time compared); with no configured secret the shortcut is never valid | Any other route | `modules/composition/routes.ts:199-241` |

Role names above are re-derived from `ADMIN_ROLES`/`PLATFORM_ADMIN` constants in the cited files. Tenant approval policy can restrict `approverRoles` only to subsets of `super_admin`/`platform_admin` (`lifecycle-domain.ts:12-23`).

## Functional behaviours

### FR-ADMIN-001: Tenant create and directory registration

- **Trigger / precondition:** platform operator calls `POST /v1/admin/tenants`; body validated by `createTenantBody` (name, domain, edition from `ADMIN_EDITIONS`, region, residency).
- **Main flow:**
  1. Route requires `super_admin`/`platform_admin`, publishes `admin.tenant.create`, returns 202.
  2. Separately, `tenant.tenant.created` events from tenant-service are turned into an admin directory row (`resolveTenantCreated`). A v1.0 event lacking name/domain/region/residency is completed by fetching the tenant from tenant-service.
- **Alternate / error flows:** if tenant-service does not know the tenant or a field is still missing, the consumer throws a non-retryable error and the message is dead-lettered; names and domains are never fabricated (`tenant-created.ts`). Tenant-service edition `govt` maps to admin edition `govt_dept` (`adminEditionFor`).
- **Postcondition:** a directory row exists with status `draft`, `active`, `suspended` or `archived`.
- **Source (path):** `services/admin-service/src/modules/tenants/routes.ts:11-16`, `tenants/validators.ts:4-10`, `tenants/tenant-created.ts`

### FR-ADMIN-002: Tenant lifecycle with maker-checker

- **Trigger / precondition:** operator suspends, reactivates, edits edition, or changes the approval policy.
- **Main flow:**
  1. `POST /v1/admin/tenants/:id/lifecycle-requests` creates a request of kind `suspend`, `reactivate`, `edit` or `policy_change` (also published by the legacy `PATCH .../suspend`, `.../reactivate`, `.../edition` routes).
  2. The tenant's effective policy (default: second approver required, min 1 approval, reason required, approvers `super_admin`/`platform_admin`) decides whether it executes at once or waits.
  3. `POST .../lifecycle-requests/:requestId/decision` approves or rejects; `.../cancel` cancels a scheduled request. A suspension approved with a future effective time is executed by the worker due-sweep (`admin.tenant_lifecycle.execute_due`).
- **Alternate / error flows:** a stored policy that fails validation falls back to the strict default, never a looser one. A direct (no-second-approver) action by a non-approver role is refused (`lifecycle-routes.ts:209`). Request statuses: `pending`, `scheduled`, `executed`, `rejected`, `failed`, `cancelled`.
- **Postcondition:** allowed tenant transitions only: draft to active or archived; active to suspended or archived; suspended to active or archived; archived is terminal.
- **Source (path):** `modules/tenants/lifecycle-routes.ts`, `lifecycle-domain.ts`, `tenants/domain.ts:4-24`, `topics.ts:3-20`

### FR-ADMIN-003: Org-profile onboarding of a tenant (manual)

- **Trigger / precondition:** `POST /v1/admin/composition/onboard` with `{profile}` by an admin role; `PLAN_APPLY_MAKER_CHECKER` not `on`.
- **Main flow:**
  1. Load the tenant's `composition.org_profile` rows; find the chosen code; 404 `UNKNOWN_PROFILE` if absent.
  2. Validate every `default_modules` id against the registry; 500 `PROFILE_INVALID` if one is unknown.
  3. `repo.applyProfile` writes the profile and default modules as `user` entitlements, then returns the tenant view.
- **Alternate / error flows:** with `PLAN_APPLY_MAKER_CHECKER=on` returns 409 `PLAN_APPLY_REQUIRES_APPROVAL`.
- **Postcondition:** `composition.tenant_profile` row and `tenant_entitlement` rows of source `user`, `dep`, `core` derived from the selection.
- **Source (path):** `modules/composition/routes.ts:257-276`, `composition/repo.ts`, `composition/plan-apply.ts` (`refuseDirectEntitlementWrite`)

### FR-ADMIN-004: Automatic profile composition on tenant onboarded

- **Trigger / precondition:** event `tenant.tenant.onboarded`; `TENANT_PROFILES_ENABLED === "true"`; the profile (`profileCode`, else `edition`) has `composeOnOnboard: true` in the profile catalogue.
- **Main flow:**
  1. Resolve the chosen profile row and validate its bundle against the registry before writing.
  2. In one tenant-scoped transaction: mark processed; skip if a profile row or any entitlement already exists; apply the profile; set enforcement mode `shadow` unless an explicit row exists; enqueue an audit event `composition_profile_onboard`.
  3. After commit, invalidate the composition cache and notify the gateway to drop its module cache.
- **Alternate / error flows:** flag off, `govt_dept`, unknown or placeholder profile: complete no-op before any read or write. Missing `org_profile` row: log and skip. Other errors rethrow for redelivery.
- **Postcondition:** a fresh non-govt-dept tenant has its profile bundle and `shadow` mode; existing or manually composed tenants are untouched.
- **Source (path):** `modules/composition/profile-onboard.ts`, `packages/tenant-profile/src/index.ts:127-165,191`

### FR-ADMIN-005: Module enable, disable and bundle enable

- **Trigger / precondition:** admin calls `POST /v1/admin/composition/modules/:id/enable`, `.../modules/:id/disable`, or `.../bundles/:code/enable`.
- **Main flow:**
  1. Enable: `applyEnable` adds the module as a `user` pick and pulls transitive hard dependencies as `dep`; persisted via `replaceUserModules`, which rewrites the whole set (consuming `grandfather` rows).
  2. Disable: `canDisable` refuses core modules and any module another enabled module hard-depends on; otherwise `applyDisable` removes it and garbage-collects deps no longer required.
  3. Bundle enable: every module in the bundle becomes a user pick with its hard deps.
- **Alternate / error flows:** unknown module 404 `UNKNOWN_MODULE`; unknown bundle 404 `UNKNOWN_BUNDLE`; blocked disable 409 `COMPOSITION_BLOCKED` naming blockers; bundle `RECRUITMENT_SPLIT_BUNDLE` refused 409 `BUNDLE_REQUIRES_RECRUITMENT_SPLIT` unless `HRMS_RECRUITMENT_SPLIT` is on; all three refused 409 `PLAN_APPLY_REQUIRES_APPROVAL` when the maker-checker flag is on.
- **Postcondition:** entitlements recomputed deterministically; core modules are always present.
- **Source (path):** `modules/composition/routes.ts:348-411`, `composition/domain.ts`, `composition/repo.ts:103-118`

### FR-ADMIN-006: Plan application (maker-checker)

- **Trigger / precondition:** platform operator posts `POST /v1/admin/composition/plan-applications` with `tenantId`, `planId`, optional `profileCode`.
- **Main flow:**
  1. The module set is fetched server-side from tenant-service `GET /v1/plans/:id/modules` with the maker's token; the client never supplies a module list.
  2. The set is re-resolved against the registry; the resolved user modules are stored on the request.
  3. A different platform operator approves (`/approve`) or rejects with a reason of at least 5 characters (`/reject`); approval performs the same write as the direct applier (entitlements, profile, audit in one transaction).
- **Alternate / error flows:** 404 `PLAN_NOT_FOUND`; 502 `PLAN_LOOKUP_FAILED`; 422 `PLAN_HAS_NO_MODULES`; 404 `UNKNOWN_MODULE`/`UNKNOWN_PROFILE`; 409 `PLAN_APPLY_PENDING` when one is already pending; 409 `NOT_PENDING`; 409 `MAKER_CHECKER_VIOLATION` (also a DB CHECK, `chk_plan_apply_maker_checker`). The legacy direct `POST /v1/admin/composition/apply-plan` still exists (a `tenant_admin` for own tenant, platform roles for any tenant).
- **Postcondition:** request status `pending`, `applied` or `rejected`; nothing applies automatically.
- **Source (path):** `modules/composition/plan-apply.ts`, `migrations/0060_plan_apply_requests.sql:8-28`, `composition/routes.ts:311-346`

### FR-ADMIN-007: Enforcement mode management

- **Trigger / precondition:** platform operator calls `GET` or `PUT /v1/admin/composition/:tenantId/enforcement-mode`.
- **Main flow:**
  1. `PUT` validates `mode` in `off | shadow | enforce`; refuses `enforce` with 409 `COMPOSITION_NOT_CONFIGURED` when the tenant has no profile and no entitlements (grandfather rows count).
  2. Publishes `admin.composition.set_enforcement`, returns 202; the consumer upserts, audits and emits `admin.composition.enforcement_mode_changed`.
  3. `GET` returns the effective mode: explicit row wins, else `enforce` for the `smarttransfer_standalone` profile, else `off`.
- **Postcondition:** the gateway picks up the mode on cache expiry (60 s) or on explicit invalidation.
- **Source (path):** `modules/composition/routes.ts:278-309`, `composition/repo.ts:263-290`, `migrations/0050_module_enforcement_mode.sql:33-35`

### FR-ADMIN-008: Entitlement projection for gateway and services

- **Trigger / precondition:** gateway or a service asks which modules a tenant has.
- **Main flow:**
  1. `GET /v1/admin/composition/internal/:tenantId/modules` (internal secret or admin role) returns `{configured, mode, data:[{name}]}`; names are gateway route keys produced by `toGatewayKeys` from the resolved composition.
  2. `GET /v1/admin/composition/my-modules` returns the caller's own keys for web navigation; an un-composed tenant returns an empty list, which the web treats as "unknown, show all".
  3. After composition writes, admin calls the gateway `POST /internal/module-cache/invalidate` best-effort with a 3 s timeout.
- **Alternate / error flows:** a tenant never composed returns `configured:false` with empty data. Invalidate failure is logged; the 60 s gateway cache TTL bounds staleness.
- **Source (path):** `modules/composition/routes.ts:199-255`, `composition/gateway-map.ts`, `src/module-cache-notify.ts`

### FR-ADMIN-009: Catalogue as single source of module truth

- **Trigger / precondition:** `MODULE_SOURCE=catalogue` set in admin-service (default unset).
- **Main flow:**
  1. The older list endpoints (`GET /v1/admin/tenant/modules`, legacy keys) are derived from catalogue entitlements via `resolvedCatalogueModules`.
  2. Legacy toggles (`POST /v1/admin/tenant/modules/:key/toggle`) are refused with 409 `MODULES_MANAGED_BY_CATALOGUE`.
  3. A tenant never composed (no profile, no entitlements) falls back to its legacy rows.
- **Postcondition:** one answer to "which modules does this tenant have".
- **Source (path):** `modules/composition/single-source.ts`, `composition/module-source.ts`, `modules/config/routes.ts:39-57`, `migrations/0059_module_catalogue_truth.sql`

### FR-ADMIN-010: Tenant settings, logo and org hierarchy levels

- **Trigger / precondition:** tenant admin or platform role.
- **Main flow:** `GET /v1/admin/settings` returns the sections `general`, `email`, `security`, `integrations` (unconfigured sections report `configured:false`; email password masked as `hasPassword`). `PATCH /v1/admin/settings/:section` publishes a partial-update command (202). Logo: `GET/POST/DELETE /v1/admin/settings/logo` (body-limited). `POST /v1/admin/settings/email/test` tests mail. `GET/PUT /v1/admin/org-hierarchy-levels` manage the tenant's hierarchy level labels.
- **Source (path):** `modules/tenant-settings/routes.ts`, `tenant-settings/validators.ts:5`, `modules/org-hierarchy-levels/routes.ts`

### FR-ADMIN-011: Platform onboarding queue

- **Trigger / precondition:** platform operator.
- **Main flow:** `POST /v1/admin/onboarding` creates a request; `PATCH /v1/admin/onboarding/:id/stage` moves it along the stage machine; `POST .../:id/reveal` records a personal-data reveal; `POST /v1/admin/platform-exports/audit` records an export. Stages: `new request`, `in progress`, `go-live pending`, `completed`, `rejected`, `cancelled`; `completed`, `rejected`, `cancelled` are terminal.
- **Source (path):** `modules/platform-ops/routes.ts:76-131`, `platform-ops/domain.ts:7-27`

### FR-ADMIN-012: Feature flags

- **Trigger / precondition:** admin role.
- **Main flow:** two surfaces exist. Platform registry in the config module: `POST /v1/admin/feature-flags`, `PATCH /v1/admin/feature-flags/:key/override`, `GET /v1/admin/feature-flags`. Tenant-scoped manage screen: `GET/POST /v1/admin/feature-flags/manage`, `PUT/DELETE .../manage/:id`, `POST .../manage/:id/kill`, `GET .../manage/:id/evaluate`. The two use distinct command topics on purpose (`topics.ts` comment on `featureFlagCreate`).
- **Source (path):** `modules/config/routes.ts:84-113`, `modules/feature-flags/routes.ts`, `topics.ts`

### FR-ADMIN-013: Role-permission change audit

- **Trigger / precondition:** a role-permission change is recorded with an operator reason.
- **Main flow:** `recordRolePermissionsChange` publishes a command; the consumer writes an audit row (granted, revoked, reason) in a transaction with `markProcessed`; failure fails the message so it is redelivered.
- **Source (path):** `modules/role-permissions-audit/commands.ts`, `modules/role-permissions-audit/consumer.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ADMIN-001 | The catalogue (`@civitasone/schemas/module-catalogue`, mirrored in `composition.module_registry`) is the single definition of modules; a parity test fails if the registry drifts | `migrations/0059_module_catalogue_truth.sql:1-4`, `composition/single-source.ts:1-8` |
| BRL-ADMIN-002 | Hard dependencies are pulled in transitively as `dep`; soft dependencies are advisory only; hard-dependency cycles are rejected at registry build | `composition/domain.ts` (`buildRegistry`, `hardClosure`) |
| BRL-ADMIN-003 | Core modules are always on and cannot be disabled; the persisted truth is the user selection and core/dep are derived | `composition/domain.ts:1-22`, `routes.ts:386-404` |
| BRL-ADMIN-004 | Enforcement modes: `off` fail-open, `shadow` log would-deny but allow, `enforce` fail closed; effective mode = explicit row, else `enforce` for `smarttransfer_standalone`, else `off` | `gateway-service/src/module-guard.ts:8-20`, `composition/repo.ts:263-290` |
| BRL-ADMIN-005 | `enforce` cannot be set on an un-composed tenant | `composition/routes.ts:296-298` |
| BRL-ADMIN-006 | Entitlement `source` is one of `user`, `dep`, `core`, `grandfather`; grandfather rows count as selections and are consumed by the first explicit edit | `migrations/0050_module_enforcement_mode.sql:56-73`, `composition/repo.ts:103-118` |
| BRL-ADMIN-007 | Plan modules come from tenant-service, never the request body; the requester cannot decide the request (route, consumer, DB CHECK) | `composition/plan-apply.ts:1-22`, `migrations/0060_plan_apply_requests.sql:27` |
| BRL-ADMIN-008 | With `PLAN_APPLY_MAKER_CHECKER=on`, apply-plan, onboard, enable, disable and bundle enable are all closed (409) | `composition/plan-apply.ts:35-45` |
| BRL-ADMIN-009 | Profile auto-compose is an allow-list (`composeOnOnboard`), flag-gated, idempotent, never overwrites an existing composition or an explicit mode | `composition/profile-onboard.ts:1-17` |
| BRL-ADMIN-010 | A `tenant_admin` may apply only to its own tenant; a client-supplied `tenantId` is honoured for platform roles only | `composition/routes.ts:25-28` |
| BRL-ADMIN-011 | Lifecycle approvers are only `super_admin`/`platform_admin`; a malformed stored policy degrades to the strict default | `tenants/lifecycle-domain.ts:12-50` |
| BRL-ADMIN-012 | A tenant admin may toggle only a legacy module the tenant is provisioned with (unknown key 404 `MODULE_NOT_PROVISIONED`) | `config/routes.ts:50-54` |
| BRL-ADMIN-013 | `composition.org_profile.rule_packs` and `terminology` are display labels, not behaviour; no rule engine reads them | `composition/profile-onboard.ts:12`, `composition/routes.ts:98,136` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `composition.module_registry` | id, name, layer, is_core, hard_deps, soft_deps, screens, cluster, sort_order, pending_hard_deps | Mirrors the catalogue; `pending_hard_deps` effective only under `MODULE_SOURCE=catalogue` | `migrations/0025_module_composition.sql:23`, `0059` |
| `composition.module_bundle` | code, module ids | Cluster bundles for bundle enable | `migrations/0026_erp_composition_registry.sql:20` |
| `composition.org_profile` | code, label, rule_packs, terminology, statutory, reservation, default_modules | Profile definitions seeded by migrations 0025, 0026, 0061-0064 | `migrations/0025_module_composition.sql:35` |
| `composition.tenant_profile` | tenant_id, profile_code | One row per composed tenant | `migrations/0025_module_composition.sql:59` |
| `composition.tenant_entitlement` | tenant_id, module_id, source | `source` in user/dep/core/grandfather | `migrations/0025:48`, `0050:73` |
| `composition.tenant_enforcement_mode` | tenant_id, mode, default `off` | CHECK in off/shadow/enforce | `migrations/0050:33-35` |
| `composition.plan_apply_requests` | status, requested_by, decided_by, decision_reason | status pending/applied/rejected; maker-checker CHECK; reject reason at least 5 chars | `migrations/0060:8-28` |
| `config.admin_module_configs` | tenant, module key, enabled | Older switch list; derived on read under `MODULE_SOURCE=catalogue` | `composition/single-source.ts:1-4` |
| Commands | `admin.tenant.create`, `admin.tenant_lifecycle.request/decide/execute_due/cancel`, `admin.composition.apply_plan`, `.plan_apply_request`, `.plan_apply_decide`, `.set_enforcement`, `admin.module.toggle`, `admin.onboarding.create/move_stage` | Names kept at or under 45 chars after dot-to-dash | `topics.ts` |
| Events emitted | `admin.composition.enforcement_mode_changed`, `admin.tenant.created`, `admin.tenant.suspended`, `admin.tenant.reactivated`, `admin.tenant.lifecycle_notification`, `audit.event.record` | | `topics.ts:190-196`, `profile-onboard.ts:36` |
| Events consumed | `tenant.tenant.created`, `tenant.tenant.onboarded` | | `tenants/tenant-created.ts`, `profile-onboard.ts:35` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/admin/tenants` | Create tenant (202) | platform | `tenants/routes.ts:11` |
| GET | `/v1/admin/tenants`, `/v1/admin/tenants/:id` | List / read | platform | `tenants/routes.ts:18,25` |
| GET/PUT | `/v1/admin/tenants/:id/approval-policy` | Lifecycle approval policy | platform | `tenants/lifecycle-routes.ts:80,92` |
| GET/POST | `/v1/admin/tenants/:id/lifecycle-requests` (+ `/:requestId/decision`, `/cancel`) | Lifecycle maker-checker | platform | `tenants/lifecycle-routes.ts:110-145` |
| PATCH | `/v1/admin/tenants/:id/suspend`, `/reactivate`, `/edition` | Legacy lifecycle entry points | platform | `tenants/lifecycle-routes.ts:159-173` |
| GET | `/v1/admin/composition/registry`, `/settings`, `/tenant` | Registry, profiles, tenant composition view | admin roles | `composition/routes.ts:112,150,175` |
| GET | `/v1/admin/composition/internal/:tenantId/modules` | Gateway projection | internal secret or admin | `composition/routes.ts:199` |
| GET | `/v1/admin/composition/my-modules` | Caller's modules for nav | any authenticated | `composition/routes.ts:243` |
| POST | `/v1/admin/composition/onboard` | Apply org profile | admin roles | `composition/routes.ts:257` |
| GET/PUT | `/v1/admin/composition/:tenantId/enforcement-mode` | Read / set mode | platform | `composition/routes.ts:278,290` |
| POST | `/v1/admin/composition/apply-plan` | Direct plan apply | admin roles | `composition/routes.ts:311` |
| POST | `/v1/admin/composition/modules/:id/enable`, `/disable`; `/bundles/:code/enable` | Entitlement edits | admin roles | `composition/routes.ts:348-386` |
| POST/GET | `/v1/admin/composition/plan-applications` (+ `/:id/approve`, `/:id/reject`) | Plan apply maker-checker | platform | `composition/plan-apply.ts` |
| GET/POST | `/v1/admin/tenant/modules`, `/tenant/modules/:key/toggle` | Legacy module switches | tenant admin | `config/routes.ts:21,39` |
| GET/PATCH | `/v1/admin/tenants/:id/config`, `/tenants/:id/modules/:module/toggle`, `/tenants/:id/modules-list` | Cross-tenant legacy config | super admin or internal | `config/routes.ts:67-120` |
| GET/PATCH/POST/DELETE | `/v1/admin/settings`, `/settings/:section`, `/settings/logo`, `/settings/email/test` | Tenant settings | tenant admin | `tenant-settings/routes.ts` |
| GET/PUT | `/v1/admin/org-hierarchy-levels` | Hierarchy levels | tenant admin | `org-hierarchy-levels/routes.ts:58,65` |
| GET | `/v1/admin/editions`, `/entitlements`, `/gateways` | Platform console reads, 60/min rate limit | platform | `platform-catalogue/routes.ts` |
| GET/POST/PATCH | `/v1/admin/onboarding`, `/:id`, `/:id/stage`, `/:id/reveal` | Onboarding queue | platform | `platform-ops/routes.ts:76-118` |
| various | `/v1/admin/feature-flags*` | Flags | admin roles | `config/routes.ts`, `feature-flags/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-ADMIN-001 | availability | Service tier 2, SLO 99.9% availability and p95 read under 300 ms, per the runbook (`docs/runbooks/admin.md:3`) | Runbook dashboards; not verified by this spec |
| NFR-ADMIN-002 | performance | Gateway module cache TTL is 60 s, so entitlement and mode changes reach a gateway instance within 60 s at most unless explicitly invalidated | Read `module-guard.ts:184-203` |
| NFR-ADMIN-003 | security | Internal-secret shortcut is fail-closed: unset secret means every request goes through role auth; secret compared in constant time | `composition/routes.ts:199-225` |
| NFR-ADMIN-004 | security | Tenant isolation via RLS on `composition.*` and admin tables; service roles NOBYPASSRLS | `migrations/0005`, `0006`, `0018` |
| NFR-ADMIN-005 | audit | Every composition write, enforcement-mode change, role-permission change and lifecycle action writes an `audit.event.record` in the same transaction as the change | `composition/consumer.ts`, `role-permissions-audit/consumer.ts` |
| NFR-ADMIN-006 | reliability | Writes are idempotent via deterministic message ids and `markProcessed`; queue topic names at most 45 chars | `topics.ts:28-46` |
| NFR-ADMIN-007 | availability | Stale-if-error: gateway keeps the last allow-list for 5 minutes after an admin-service outage and denies modules last seen as unlicensed; `enforce` returns 503 on outage | `module-guard.ts:216-246` |
| NFR-ADMIN-008 | i18n / accessibility | ⚠ ASSUMPTION - verify: no admin-service requirement stated in source; the web admin screens are out of this spec | n/a |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | `composeOnOnboard: false`: never auto-composed; module set comes from the legacy list or a manual onboard/plan apply | yes (`packages/tenant-profile/src/index.ts:127-128`; no-op asserted in `profile-onboard.ts:3-9`) |
| govt_small_office | Government family profile with `composeOnOnboard: true`, admin edition `govt_dept`, bundle via migration 0064 | partial: code read; ⚠ ASSUMPTION - verify live behaviour |
| psu | `composeOnOnboard: true`; rule packs seeded in 0026 (commercial accrual accounting, `psu_manual` procurement rulebook) as labels | partial |
| section8 | `composeOnOnboard: true` | partial |
| msme (`small_office`) | `composeOnOnboard: true` but `active: false` in the catalogue, manifest key `msme` | no |
| smarttransfer_standalone | Effective mode `enforce` by default (no explicit row needed) | partial (`repo.ts:272`) |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ADMIN-001 | Given a `tenant_admin` token, when it calls `POST /v1/admin/tenants`, then 403 and nothing published | FR-ADMIN-001 |
| AC-ADMIN-002 | Given a `tenant.tenant.created` v1.0 event and tenant-service lacking the tenant, when consumed, then it is dead-lettered and no directory row is written | FR-ADMIN-001 |
| AC-ADMIN-003 | Given the default policy, when operator A requests suspension and operator A tries to decide it, then it is refused; when operator B approves, the tenant moves active to suspended | FR-ADMIN-002 |
| AC-ADMIN-004 | Given an archived tenant, when any status change is requested, then it is refused (terminal) | FR-ADMIN-002 |
| AC-ADMIN-005 | Given `TENANT_PROFILES_ENABLED` unset, when `tenant.tenant.onboarded` arrives, then no database read or write occurs | FR-ADMIN-004 |
| AC-ADMIN-006 | Given a fresh `psu` tenant and the flag on, when onboarded, then profile + bundle exist, mode is `shadow`, and a second delivery changes nothing | FR-ADMIN-004 |
| AC-ADMIN-007 | Given Payroll enabled and Employee required by it, when disabling Employee, then 409 `COMPOSITION_BLOCKED` | FR-ADMIN-005 |
| AC-ADMIN-008 | Given a core module id, when disable is called, then 409 | FR-ADMIN-005 |
| AC-ADMIN-009 | Given `PLAN_APPLY_MAKER_CHECKER=on`, when `modules/:id/enable` is called, then 409 `PLAN_APPLY_REQUIRES_APPROVAL` | FR-ADMIN-005, FR-ADMIN-006 |
| AC-ADMIN-010 | Given a pending plan application, when a second request is made for the same tenant, then 409 `PLAN_APPLY_PENDING` | FR-ADMIN-006 |
| AC-ADMIN-011 | Given a never-composed tenant, when `PUT enforcement-mode` with `enforce`, then 409 `COMPOSITION_NOT_CONFIGURED` | FR-ADMIN-007 |
| AC-ADMIN-012 | Given a tenant with only grandfather entitlements, when the internal projection is read, then `configured:true` and the mapped gateway keys are returned | FR-ADMIN-008 |
| AC-ADMIN-013 | Given `MODULE_SOURCE=catalogue`, when the legacy toggle is posted, then 409 `MODULES_MANAGED_BY_CATALOGUE` | FR-ADMIN-009 |
| AC-ADMIN-014 | Given an unset `INTERNAL_SERVICE_SECRET`, when the internal route is called with `x-internal: 1`, then normal role auth applies | FR-ADMIN-008 |
| AC-ADMIN-015 | Given an onboarding request in `completed`, when a stage move is requested, then it is refused | FR-ADMIN-011 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Multiple, disconnected enablement stores: catalogue entitlements (`composition.tenant_entitlement`), the older switch list (`config.admin_module_configs`), tenant-service plan-to-module links (the jsonb columns `enabled_modules`, NOT NULL, and `catalogue_modules` on `plans.plans`; `plan_modules` is only part of a migration filename, not a table) and tenant config (`tenant.tenant_configs`), plus the gateway's own `ROUTE_TO_MODULE` map and a separate `gateway-map.ts` projection | partial: unified only when `MODULE_SOURCE=catalogue`, which defaults off | `composition/single-source.ts:1-8`, `composition/gateway-map.ts:1-9`, `tenant-service/migrations/0036_plan_modules_and_prices.sql`, `tenant-service/migrations/0029_tenant_configs.sql` |
| `rule_packs` and `terminology` on org profiles are display labels; nothing evaluates them | decorative | `composition/profile-onboard.ts:12`, `composition/repo.ts:32,86` |
| Gateway module-key vocabulary maintained twice (admin `gateway-map.ts` and gateway `module-guard.ts` ROUTE_TO_MODULE), "kept in lock-step" by comment only | partial | `composition/gateway-map.ts:1-9`, `gateway-service/src/module-guard.ts:59` |
| Process-wide `COMPOSITION_ENFORCEMENT` and per-tenant mode (`GATEWAY_TENANT_MODULE_MODE`) coexist; default is mode `off`, so most tenants fail open | by design, unfinished rollout | `gateway-service/src/module-guard.ts:21-43` |
| Cold-start fail-open in mode `off` during an admin-service outage is reported as an owner decision, not changed | open decision | `gateway-service/src/module-guard.ts:216-224` |
| payroll and procurement fail toward "tenant has the module" on admin-service outage or unconfigured tenant; smarttransfer fails closed | inconsistent by design | `payroll-service/src/shared/tenant-modules.ts`, `smarttransfer-service/src/shared/entitlement.ts` |
| Enforcement-mode change reaches the gateway only by 60 s TTL; the mode PUT path does not call the explicit invalidate (only the profile-onboard path does) | partial | `composition/routes.ts:304-308`, `composition/profile-onboard.ts:89-92` |
| `pending_hard_deps` (inventory, contract, legal edges) effective only under `MODULE_SOURCE=catalogue` | partial | `migrations/0059_module_catalogue_truth.sql:10-16` |
| Direct entitlement writes remain open unless `PLAN_APPLY_MAKER_CHECKER=on`; default off | by design | `composition/plan-apply.ts:35-45` |
| User, role and permission management is not in admin-service (only change audit) | missing here; ⚠ ASSUMPTION - verify owner is identity-service | `modules/role-permissions-audit/` |
| Web admin gaps (home tiles, navigation, route-level authorisation): see ledger | per ledger counts ACTION 130, BACKEND-VERIFY 34 | `docs/gap-ledger/admin.md:5` |
| Two overlapping settings stores: `tenant-settings` sections and `tenant.tenant_configs` in tenant-service | ⚠ ASSUMPTION - verify relationship | `modules/tenant-settings/routes.ts`, `tenant-service/migrations/0029_tenant_configs.sql` |
| `msme` (`small_office`) profile inactive in the catalogue | stub | `packages/tenant-profile/src/index.ts:157-159` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Owner of user/role/permission authoring is identity-service, not admin | Platform/Admin | open |
| 2 | NFR-ADMIN-001 SLO figures come from the runbook and are not independently measured | SRE | open |
| 3 | Live behaviour of the `govt_small_office` and `psu` auto-compose paths was read from code, not run | QA | open |
| 4 | Relationship between `tenant-settings` and `tenant.tenant_configs` | Platform/Admin | open |
| 5 | Whether the enforcement-mode PUT should also invalidate the gateway cache | Platform/Admin | open |
| 6 | i18n and accessibility NFRs for admin screens | Product | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft grounded in admin-service, tenant-profile, gateway module guard |
