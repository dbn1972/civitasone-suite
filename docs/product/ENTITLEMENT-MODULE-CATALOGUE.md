---
doc_type: catalogue
status: draft
owner: Product/Platform
segments: [govt_dept, psu, section8, msme, education]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - packages/schemas/src/module-catalogue.ts
  - packages/schemas/src/module-manifest.ts
  - packages/schemas/src/plan-modules.ts
  - packages/tenant-profile/src/index.ts
  - packages/module-licence/src/index.ts
  - services/gateway-service/src/module-guard.ts
  - services/gateway-service/src/msme-modules.ts
  - services/gateway-service/src/registry.ts
  - services/admin-service/src/modules/composition/gateway-map.ts
  - services/admin-service/src/modules/composition/single-source.ts
  - services/admin-service/src/modules/composition/profile-onboard.ts
  - services/admin-service/migrations/0025, 0026, 0049, 0056, 0062, 0064
  - services/tenant-service/src/modules/plans/schema.ts
  - apps/web/src/app/(app)/ModuleGate.tsx
  - apps/web/src/lib/moduleVisibility.ts
  - apps/web/src/lib/moduleMatch.ts
---

# Entitlement and Module Catalogue

Snapshot of `origin/main` at `363327c17`. Names (module ids, modes, flags) were re-derived from the source files listed above. Anything not directly verified in source is marked **ASSUMPTION - verify**. Gaps are marked **GAP**.

## 1. The module model

**Single source of truth: `packages/schemas/src/module-catalogue.ts`, constant `MODULE_CATALOGUE`** (59 entries at this commit). Each `CatalogueModule` carries `id`, `name`, `layer`, `isCore`, `cluster`, `hardDeps`, `softDeps`, `screens`, `sortOrder`, `services` and `gatewayKeys`.

- `hardDeps`: the module cannot work without them. Enabling pulls them in; a module cannot be disabled while an enabled module hard-depends on it. `softDeps` is advisory only.
- `gatewayKeys`: the gateway route-keys the module unlocks (see section 2).
- Core modules (`isCore: true`, always on, not sellable): `identity`, `org`, `config`, `workflow`, `audit`.
- Sellable modules by cluster:
  - hr: `employee`, `attendance`, `leave`, `recruitment`, `appraisal`, `career`, `ess`
  - workforce: `workforce_core`, `smarttransfer`
  - finance: `finance`, `budget`, `treasury`, `revenue`
  - payroll: `payroll`, `loans`, `benefits`, `separation`
  - p2p: `procurement`, `contract`, `inventory`, `asset`
  - delivery: `works`, `project`, `grant`
  - citizen: `citizen`, `crm`, `helpdesk`, `knowledge`
  - governance: `legal`, `inspection`
  - insight: `analytics`
  - services: `telephony`, `meeting`, `court`, `visitor`, `billing`, `field`
  - municipal (17): `shop`, `trade`, `building`, `fire`, `advertisement`, `vendor`, `roadcut`, `event`, `refund`, `sewerage`, `swm`, `drainage`, `parks`, `animal`, `crematorium`, `parking`, `market`

Derived artefacts (none keep their own copy):

| Artefact | File | Relationship |
|---|---|---|
| Registry table | `composition.module_registry`, seeded by admin migrations 0025/0026/0049/0050/0056/0059 | Parity test `services/admin-service/tests/module-catalogue-parity.test.ts` fails on drift |
| Dependency manifest | `packages/schemas/src/module-manifest.ts` | `requires` lists derived from `hardDeps`; `PRODUCT_TO_CATALOGUE` maps older product ids ("hrms", "finance") to catalogue ids |
| Plan to modules | `packages/schemas/src/plan-modules.ts` | A plan resolves to a catalogue module set plus pulled-in hard deps. Uses `catalogue_modules`, else expands `enabled_modules` |
| Composition to gateway keys | `services/admin-service/src/modules/composition/gateway-map.ts` | `COMPOSITION_TO_GATEWAY_KEYS`; parity-tested equal to catalogue `gatewayKeys` both ways |

A drift test (`packages/schemas/tests/module-catalogue-drift.test.ts`) scans service source for undeclared cross-module dependencies.

## 2. The three vocabularies

| # | Vocabulary | Where | Shape |
|---|---|---|---|
| 1 | Catalogue module ids | `module-catalogue.ts` | `employee`, `works`, `grant`, `asset`, `contract`, `project` ... (59) |
| 2 | Gateway route-keys | `gateway-service/src/module-guard.ts` `ROUTE_TO_MODULE` (route name to key), plus the path-aware HRMS split in `hrms-subroute-map.ts` | `hrms`, `projects`, `assets`, `grants`, `contracts`, `stock`, `hrms-leave`, `workforce_core` ... |
| 3 | Web module keys | `apps/web/.../ModuleGate.tsx` (`moduleKey` prop) matched by `apps/web/src/lib/moduleMatch.ts` against the list from `getNavModules()` (`/v1/admin/composition/my-modules`) | `finance`, `hrms`, `projects`, `grants`, `cdp`, `loyalty`, `ai-agent`, `journey`, `recommendation`, `designer`, `themes` ... |

How they are reconciled today:

- **1 to 2 is a projection, tested.** Catalogue `gatewayKeys` equals `gateway-map.ts`, and the drift test checks catalogue keys against `ROUTE_TO_MODULE`. Example: catalogue `works` projects to key `projects`; `asset` to `assets`; `grant` to `grants`; `employee` projects to 15 keys (`workforce_core`, `establishment`, `hrms-*`).
- **2 to 3.** The web gets the same composition projection (gateway keys) that the gateway guard reads, so both sides use vocabulary 2. The guard's header comment names the composition projection as the single source. The lenient web matcher (`moduleMatch.ts`) exists because the projection emits `hrms-payroll`/`hrms-leave` and never bare `hrms`; it matches exactly against a table, no prefix matching. Platform keys are always visible (`PLATFORM_MODULE_KEYS`: identity, admin, audit, notification, workflow, documents, eoffice, policy, queue, tenant). This mirrors the gateway `PLATFORM_ROUTES`, with a parity test.
- Web `ModuleGate` fails open when enablement is unknown (`getEnabledModules()` returns null on load error or un-onboarded tenant, so everything shows). It applies a super_admin/platform_admin bypass. It is a UX gate only; the gateway is the enforcement point.
- **Legacy list.** `config.admin_module_configs` (served at `/v1/admin/tenants/:id/modules-list`) is a fourth, older coarse vocabulary used when `COMPOSITION_ENFORCEMENT` is not `on`. With `MODULE_SOURCE=catalogue` (`single-source.ts`, `module-source.ts`) the catalogue becomes the only answer and the legacy list is derived from it on read via `legacyKeysFromModules`. Default unset = legacy behaviour.

### GAP: routes in the gateway registry with no `ROUTE_TO_MODULE` entry

Derived by diffing route `name` values in `gateway-service/src/registry.ts` against `ROUTE_TO_MODULE` and `PLATFORM_ROUTES` on this commit. These routes have no module key:

`admin-operators`, `ai`, `careers`*, `catalogue`, `cdp`, `identity-v1`, `journeys`, `loyalty`, `meetings`, `metadata`, `recommendations`, `revenue`, `works`.

(*`careers` is an HRMS route resolved path-aware via `HRMS_ROUTE_NAMES` in composition mode.)

Behaviour by mode (from `decide()` in `module-guard.ts`): unmapped route is allowed in `off` (default), logged as would-deny in `shadow`, and **403 in `enforce`**. Consequences:

1. **cdp, loyalty, ai, journeys, recommendations, catalogue are not entitlement-gated at the API in the default mode.** They are not in the catalogue either, so there is no module a tenant can buy or be denied for them. The web has `ModuleGate` keys for `cdp`, `loyalty`, `ai-agent`, `journey`, `recommendation`, `catalogue` that match no catalogue module. A tenant that has these web keys absent from its list sees the web gate close while the API stays open. This is the known "uncatalogued services still API-exposed" gap.
2. **`revenue` and `works` are catalogued modules** (gateway-map: `revenue` to `finance`, `works` to `projects`) but the route names `revenue`/`works` are missing from `ROUTE_TO_MODULE`. Under `enforce` those routes would 403 for every tenant, even entitled ones. **ASSUMPTION - verify** against the `enforce` soak before flipping any tenant that uses them. `meetings` is similar: `meeting` is mapped but `meetings` (plural) is not, while `courts` has its alias.
3. `metadata`, `identity-v1`, `admin-operators` look like platform surfaces missing from `PLATFORM_ROUTES`; they would 403 under `enforce`. **ASSUMPTION - verify.**

Owner-level decision needed: catalogue the CX services (cdp, loyalty, journeys, ai, recommendations, catalogue) or declare them platform, then add the keys.

## 3. Enforcement modes

Per-tenant mode type in `module-guard.ts`: `EnforcementMode = "off" | "shadow" | "enforce"`. The tenant's effective mode arrives in the same admin-service projection as the allow-list (`GET /v1/admin/composition/internal/:tenantId/modules`, field `mode`; anything else coerces to `off`). Mode is set via admin `PUT /v1/admin/composition/:tenantId/enforcement-mode` (per `module-licence` header; table `tenantEnforcementMode`).

The mode only changes the AMBIGUOUS cases (unmapped route, no tenant, admin outage, `configured:false`). A known, configured-disabled module is refused with 403 `MODULE_DISABLED` in both `off` and `enforce`; only `shadow` allows it (log + `module_guard_would_deny_total`).

| Mode | Known-disabled module | Unmapped route | No tenant | Admin outage / breaker open | `configured:false` |
|---|---|---|---|---|---|
| off (default) | 403 `MODULE_DISABLED` | allow | legacy source: allow; composition source: 403 (all modes) | allow (unless last-known allow-list lacks the module: then 403) | allow |
| shadow | allow + would-deny log/metric | allow + would-deny | legacy source: allow; composition source: 403 (all modes) | allow + would-deny | allow + would-deny |
| enforce | 403 `MODULE_DISABLED` | 403 | legacy source: allow; composition source: 403 (all modes) | **503 `MODULE_GUARD_UNAVAILABLE`**, `retry-after: 5` | 403 |

Derived from `decide()` in `module-guard.ts`; read it for exact edge cases. Legacy-source no-tenant and unmapped-route allows return before any mode is consulted.

Mechanics, all in `module-guard.ts`:

- Platform routes (`PLATFORM_ROUTES`: identity, policy, audit, notification*, admin, tenant*, queue, documents, eoffice, locations, etc.) are never gated in any mode.
- **Fail closed in enforce**: an admin outage returns a distinct retryable 503, not a 403, so an outage is distinguishable from a licensing denial.
- 60 s per-tenant cache (`CACHE_TTL_MS`); a circuit breaker on the admin call (3 failures, 10 s recovery, 2 s fetch timeout); last-known allow-list usable for up to 5 min (`STALE_IF_ERROR_MS`) as deny-only input during an outage; `invalidateModuleCache` plus admin `module-cache-notify.ts` push invalidation (best effort, TTL is the bound).
- Process switches: `COMPOSITION_ENFORCEMENT=on` forces the composition (per-module) source for all tenants. `GATEWAY_TENANT_MODULE_MODE=on` (without `COMPOSITION_ENFORCEMENT=on`) picks legacy vs composition per tenant from the tenant mode: off = legacy, shadow = legacy enforced plus composition dry-run (`ProbeReply`), enforce = composition fail-closed. Both unset = legacy fail-open everywhere. **Both are env switches; current values on the live deployment were not checked (ASSUMPTION - verify).**
- Service-side: `@civitasone/module-licence` (`MODULE_LICENCE_CHECK=on`, default off) applies the same off/shadow/enforce check to service-to-service calls and event consumers. `smarttransfer-service/src/shared/entitlement.ts` re-checks in process and fails closed.
- On onboarding, `profile-onboard.ts` sets mode `shadow` (never `enforce`) for composed profiles and never overwrites an operator-set mode.

## 4. Per-segment default entitlements (current reality)

There is **no single per-segment default store**. A segment's defaults exist in four disconnected places.

**A. Composition org profiles (the closest thing to a segment default)**: `composition.org_profile.default_modules` and `composition.module_bundle`, seeded by admin migrations (latest value wins: 0025, 0026, 0056, 0062, 0064). Profile definitions (code, edition, `composeOnOnboard`, accounting settings) live in `packages/tenant-profile/src/index.ts` as code; assignment is `tenant.tenants.profile_code`. All gated by `TENANT_PROFILES_ENABLED=true` (default off).

| Segment | Profile code | Default modules (catalogue ids) | Composed at onboard? |
|---|---|---|---|
| Government dept | `govt_dept` | employee, attendance, leave, recruitment, appraisal, career, ess, payroll, loans, benefits, separation, finance, budget, treasury, revenue, procurement, contract, inventory, asset, works, project, grant, citizen, helpdesk, knowledge, legal, inspection, analytics, field (0026 + 0056) | No (`composeOnOnboard: false`; pilot is untouched) |
| Small govt office | `govt_small_office` | employee, attendance, leave, appraisal, ess, payroll, loans, benefits, separation, finance, budget, treasury, procurement, inventory, asset, legal, analytics (0064) | Yes, shadow mode |
| PSU | `psu` | employee, attendance, leave, recruitment, appraisal, career, ess, payroll, loans, benefits, separation, finance, budget, treasury, revenue, procurement, contract, inventory, asset, works, project, inspection, analytics, field (0026 + 0056) | Yes, shadow mode |
| Section 8 | `section8` | employee, attendance, leave, appraisal, ess, payroll, finance, budget, grant, analytics (0062) | Yes, shadow mode |
| MSME | `small_office` (`active: false`) | employee, attendance, leave, appraisal, payroll, finance, ess in 0025; **0026 then replaces it** with employee, attendance, leave, appraisal, ess, payroll, finance, budget, grant, analytics (the Section 8 set); 0062 relabels it "Small business / MSME" | Flagged true but profile inactive |
| Education | none | **GAP: no profile, no bundle, no edition in `EDITIONS`** | n/a |

The `govt_dept` list above should be read directly from migrations before any commercial use. **ASSUMPTION - verify** that no later migration beyond those listed alters `default_modules`.

Also present: `smarttransfer_standalone` (default modules exactly `{smarttransfer}`, migration 0049) for the standalone SKU. `private`, `ngo`, `cooperative` are legacy placeholders (`active: false`, `composeOnOnboard: false`).

**B. MSME sector manifest in the gateway**: `gateway-service/src/msme-modules.ts` `MSME_SECTOR_MODULES` (manufacturing / trading / services) uses gateway-vocabulary keys (finance, procurement, stock, inventory, payroll, assets, billing, reports, crm, workflow, helpdesk, projects, contracts, knowledge). It is consumed by `screen-manifest.ts` only; it is not read by `module-guard.ts`. A third MSME default that differs from the `small_office` composition bundle. **GAP (conflict).**

**C. Subscription plans**: `tenant-service` `plans.plans` (`enabledModules` jsonb legacy product ids; `catalogue_modules` explicit, M6). Plan edition enum is only `small_office | psu | govt_dept` (no section8/education). Resolved by `plan-modules.ts`; applied by admin composition apply-plan (`plan-apply.ts`).

**D. Legacy per-tenant switch list**: `config.admin_module_configs`, used when composition is not the source.

**GAP: no unified store.** A tenant's effective modules depend on which of A/C/D is populated and on `MODULE_SOURCE`, `COMPOSITION_ENFORCEMENT`, `GATEWAY_TENANT_MODULE_MODE`, `TENANT_PROFILES_ENABLED`. With `MODULE_SOURCE=catalogue` the catalogue/composition becomes the answer, falling back to legacy rows for never-composed tenants (migration 0059 carries those over). Feature flags (`packages/feature-flags`) are a separate, unrelated mechanism (rollout percent and segments, pure evaluation) and are not entitlement.

## 5. How entitlement should flow vs how it flows today

**Target flow (design intent, partly built):**

```
subscription / plan (plans.plans: catalogue_modules)
   -> plan-modules.ts resolves set + hard deps
   -> composition.tenant_entitlement  (entitlement SSOT, per tenant)
   -> admin projection: /composition/my-modules (web) and /composition/internal/:id/modules (gateway, services)
   -> consumers: web nav + ModuleGate | gateway module-guard | service-side module-licence check
```

One vocabulary at the edge (gateway keys, derived from catalogue `gatewayKeys`), one mode switch per tenant (off/shadow/enforce), cache invalidated on change.

**Today:**

- The target chain exists in code and is switched on by flags. Plan to entitlements to projection is implemented (M6, `plan-apply.ts`). Gateway and web read the same projection when `COMPOSITION_ENFORCEMENT=on` (or per tenant with `GATEWAY_TENANT_MODULE_MODE=on`).
- With defaults, the gateway reads the legacy coarse list and fails open; web and gateway can disagree.
- Gaps: (1) section 2 route and catalogue holes; (2) no segment default store, MSME has two or three competing defaults, education has none; (3) `revenue`/`works`/`meetings` route names unmapped, so enforce would deny entitled tenants; (4) `module-licence` and `MODULE_SOURCE=catalogue` are opt-in and default off; (5) tenants onboard in `shadow` only and nothing in the repo shows an automated promotion to `enforce` (**ASSUMPTION - verify**); (6) plan editions limited to three values.

## Verification commands

```
grep -n "ROUTE_TO_MODULE\|PLATFORM_ROUTES" services/gateway-service/src/module-guard.ts
pnpm --filter @civitasone/schemas test module-catalogue-drift
pnpm --filter @civitasone/admin-service test module-catalogue-parity
```
