---
title: "Platform and Infrastructure Services - Consolidated Functional Requirements Spec (adapters, install, location, metadata, plugin, policy, queue, theme)"
doc_type: frs
status: draft
owner: Platform/Infrastructure
segments: []   # segment-agnostic: none of the eight services branches on tenant segment (verified by reading each service's src; see Segment variations)
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/adapters/india-post/README.md
  - services/adapters/india-post/apt-adapter/src/app.ts
  - services/install-service/src/app.ts
  - services/install-service/src/worker.ts
  - services/install-service/src/topics.ts
  - services/location-service/src/app.ts
  - services/location-service/src/worker.ts
  - services/metadata-service/src/app.ts
  - services/metadata-service/src/worker.ts
  - services/plugin-service/src/app.ts
  - services/plugin-service/src/worker.ts
  - services/policy-service/src/app.ts
  - services/policy-service/src/worker.ts
  - services/queue-service/src/app.ts
  - services/queue-service/src/bus.ts
  - services/theme-service/src/app.ts
  - services/theme-service/src/worker.ts
  - services/gateway-service/src/registry.ts
  - services/gateway-service/src/policy-check.ts
  - ecosystem.config.js
---

# Platform and Infrastructure Services - Consolidated FRS

## Purpose

Note: DOC-STANDARD names FRS files FRS-<MODULE>.md under docs/specs/<module>/; this file is a deliberate consolidated multi-service exception for platform infrastructure.

This document is a single reference for eight platform-level services that had no FRS: `adapters`, `install`, `location`, `metadata`, `plugin`, `policy`, `queue`, `theme`. Each section was written from the service's own code (routes, `topics.ts`, `worker.ts`, migrations), not from its name. Readers are platform engineers, module owners that call these services, and reviewers who need an honest picture of what is real, thin, or unwired.

## Scope

In: for each service, its purpose, endpoints and topics, owned data, callers, segment relevance, and observed gaps. Out: per-endpoint request/response schemas (see the route files), tenant-service/identity-service/audit-service internals, and the shared packages (`@civitasone/outbox`, `@civitasone/auth`, ...) except where a service depends on them. Claims are cited as `path:line` where a line was read; otherwise the file is cited. Anything not verifiable from the repo is marked "ASSUMPTION - verify".

## Module overview

| Service | What it actually is | Port | Character |
|---|---|---|---|
| adapters (`services/adapters/india-post/*`) | Scaffold for India Post external-system bridges; only `apt-adapter` has code, and it returns canned data | 3050 | Stub |
| install-service | Tenant onboarding wizard engine, install stages, silo-database provisioning actuator, module-dependency resolver | 3005 | Real, user-facing |
| location-service | Geography and organisation master: location tree, administrative hierarchy, offices/postings, jurisdictions, pincodes, geofences, GIS (map layers/markers/road network/cadastral/land records) | 4012 | Real, large |
| metadata-service | Low-code configuration platform: custom entities/fields/records, validation rules, formulas, layouts, versioned forms with public lead capture, lookups/enums/KV, number formats, module compositions | 3039 | Real, large |
| plugin-service | Plugin registry, hooks, per-plugin KV store, marketplace, sandboxed hook runtime (runtime disabled by default) | 3017 | Real CRUD; runtime unwired |
| policy-service | BOTH: authorization infrastructure (roles, permissions, bindings, ABAC, role-feature grants, evaluate) AND a small policy-document module (versioned documents with acknowledgements) | 3003 | Real; two distinct concerns in one service |
| queue-service | Message-bus ops/observability HTTP surface plus the `@civitasone/queue` bus library (memory/SQS/RabbitMQ) that every service embeds | 3030 | Mostly a library; service has 3 read-only routes |
| theme-service | Per-tenant design tokens, brand config and presets, tenant branding, publishable theme revisions, templates | 3018 | Real, small |

Ports: `services/<svc>/src/index.ts` (`PORT ??` default) for install `:5`, location `:10`, metadata `:6`, plugin `:5`, policy `:5`, theme `:5`; `services/queue-service/src/server.ts:5`; `services/adapters/india-post/apt-adapter/src/index.ts:3`. Gateway prefixes: `services/gateway-service/src/registry.ts:24-25,71-73,91,105-109,129`.

Common pattern (all but adapters/queue): Fastify app + Keycloak JWT `authPlugin`; writes are CQRS (route publishes a command to the queue, returns 202; a consumer in `worker.ts` applies it, writes via a transactional outbox and an `_inbox.processed` dedupe table); tenant isolation is Postgres RLS driven by an `app.tenant_id` setting (`services/metadata-service/src/shared/scope.ts`; RLS migrations in each service's `migrations/`). See `<svc>/src/worker.ts` for the consumers each service registers.

## Actors & permissions

Role names are per-service string lists checked with `requireRole`; there is no shared role constant across these eight services.

| Service | Reader roles | Writer roles | Source |
|---|---|---|---|
| install | `install_user`, `install_admin`, `super_admin`, `tenant_admin` | `install_admin`, `super_admin`, `tenant_admin` (silo provision patch and module routes: `install_admin`, `super_admin`, `platform_admin`; module routes also `tenant_admin`) | `services/install-service/src/modules/stages/routes.ts:13,17`; `.../orchestrator/routes.ts:21,23`; `.../provisioning/routes.ts:9-10`; `.../provisioning/module-routes.ts:7` |
| location | `location_user`, `location_admin`, `super_admin`, `admin`, `hr_admin` (+ `hr_officer`, `manager`, `employee` for location view) | `location_admin`/`super_admin`/`admin` for hierarchy and jurisdiction; `location_user` too for locations/geofences | `services/location-service/src/modules/locations/routes.ts:32,50`; `.../hierarchy/routes.ts:13-15`; `.../jurisdiction/routes.ts:10`; `.../geofence/routes.ts:11` |
| metadata | `metadata_admin`, `metadata_user`, `platform_admin`, `super_admin` (records) | schema writes: `metadata_admin`, `platform_admin`, `super_admin` | `services/metadata-service/src/shared/roles.ts` |
| plugin | `plugin_user`, `plugin_admin`, `super_admin` (items); `plugin_admin`/`super_admin` (registry, hooks, store) | `plugin_admin`, `super_admin` | `services/plugin-service/src/modules/registry/routes.ts:10`; `.../hooks/routes.ts:10`; `.../store/routes.ts:18`; `.../items/routes.ts:10` |
| policy | `platform_admin`, `super_admin`, `tenant_admin` for most admin surfaces; `/v1/policy/evaluate` self-evaluation open to any authenticated caller, evaluating another user needs the admin set | same admin set | `services/policy-service/src/modules/role-features/routes.ts:17`; `.../policies/routes.ts:14`; `.../evaluate/routes.ts:21-26` |
| queue | any verified bearer, or `x-internal` plus `INTERNAL_SERVICE_SECRET` | none (read-only) | `services/queue-service/src/app.ts:61-66` |
| theme | `theme_user` (tokens read), `theme_admin`, `super_admin`; branding also `tenant_admin` | `theme_admin`, `super_admin` (publish, templates, brand); `tenant_admin` for `/v1/themes/branding` | `services/theme-service/src/modules/tokens/routes.ts:10`; `.../tokens/publish-routes.ts:17`; `.../branding/routes.ts:16`; `.../templates/routes.ts:10` |
| adapters (apt) | `adapter_admin`, `logistics_officer`, `super_admin`, `tenant_admin` | same (booking is a stub) | `services/adapters/india-post/apt-adapter/src/modules/booking/routes.ts:5` |

---

## 1. adapters (India Post external-system adapters)

**Purpose (from code).** The directory is a convention plus one scaffold. `services/adapters/india-post/README.md` describes the intended pattern: standalone microservice per India Post system, circuit-breaker-wrapped outbound calls, events published to the bus. Its table lists `apt-adapter` as "Scaffolded" and the other seven (`posb`, `pli`, `ippb`, `cpgrams`, `dream`, `digipin`, `dak-karmayogi`) as "Placeholder". Verified: each of the seven placeholder directories holds only a `README.md` (e.g. `cpgrams-adapter/README.md` states "Not yet implemented"); there is no `services/adapters-service` directory.

**Endpoints (apt-adapter only).**

| Method | Path | Behaviour | Source |
|---|---|---|---|
| GET | `/v1/adapters/apt/serviceability` | Returns a hard-coded `serviceable: true`, `estimatedDays: 3`, fixed service list; echoes the PIN query | `apt-adapter/src/modules/serviceability/routes.ts:14` |
| GET | `/v1/adapters/apt/tracking/:articleId` | Returns `status: "in-transit"`, empty `events`, null `lastUpdated` | `apt-adapter/src/modules/tracking/routes.ts:10` |
| POST | `/v1/adapters/apt/booking` | Validates body, returns 202 with a random UUID `bookingId`, `status: "queued"`, `estimatedCost: null`; nothing is queued | `apt-adapter/src/modules/booking/routes.ts:19` |

**Data owned.** None: no DB, no migrations, no queue use. `app.ts` registers CORS, `authPlugin`, ops routes (`checks: {}`) and the three route plugins only (`apt-adapter/src/app.ts:14-25`).

**How others use it.** Not used. `apt-adapter` is absent from `ecosystem.config.js` and from the gateway registry (`grep` of `registry.ts` finds no `apt`/adapter route; line 93 only mentions that adapters live under `services/adapters/*`). The only references to it are inside its own package. Port 3050 is the only claim of deployment.

**Segment relevance.** None in code. Potential relevance to a postal-department tenant is intent in the README only.

**Gaps.** Stub: all responses are canned; `@civitasone/circuit-breaker`, retries and timeouts promised in the README are not used by the apt code (the package.json mentions circuit-breaker once, but no source file imports it); no event publication; not deployed or routed; seven adapters are README-only.

---

## 2. install-service (tenant installation and provisioning)

**Purpose.** Drives tenant onboarding and provisioning: (a) a generic wizard/step orchestrator with a default `tenant-onboarding` wizard (`modules/orchestrator/onboarding.ts:12`), (b) install stages including Stage 3 Domain Pack activation, (c) silo-database provisioning (create a tenant database and apply the fleet's migrations) and (d) module-selection dependency resolution for the setup UI.

**Capabilities.**

- FR-INST-001 Wizards and steps: create wizard, onboarding wizard, list, progress, start/complete/skip a step. Routes `POST /v1/install/wizards` (`orchestrator/routes.ts:38`), `/wizards/onboarding` (:46), `GET /wizards` (:68), `/wizards/:wizardId/progress` (:75), `POST .../steps/:stepKey/start|complete|skip` (:84,92,101). Writes go through commands `install.wizard.create`, `install.step.start|complete|skip` (`topics.ts` COMMANDS). The onboarding step set is data-keyed on the tenant-profile catalogue (`onboarding.ts:3-8`).
- FR-INST-002 Install stages: `POST/GET /v1/install/stages`, `GET /v1/install/steps`, `GET /v1/install/stages/:id`, `PATCH /v1/install/steps/:id/:verb` (run|skip|retry) (`stages/routes.ts:99,106,113,121,163`).
- FR-INST-003 Stage 3 Domain Pack activation: `POST /v1/install/stages/3/domain-pack/activate` and `GET .../status` (`stages/routes.ts:134,154`). Publishes a cross-service command to citizen-service (`stages/domain-pack-commands.ts`) and consumes its outcome event `citizen.pack.domain_activated` (`topics.ts` CONSUMED_EVENTS; `stages/consumer.ts:61`); activations recorded in `install.domain_pack_activations` (migration 0017).
- FR-INST-004 Silo provisioning: `GET /v1/install/silo-provisions[/:id]`, `PATCH /v1/install/silo-provisions/:id` (`provisioning/routes.ts:25,32,42`). Created in reaction to `tenant.tenant.isolation_changed` (`provisioning/consumer.ts:54`). A poll loop (`provisioning/scheduler.ts`, started in `worker.ts`) claims `requested`/`failed`/stale `provisioning` records with an optimistic lock, runs `provisionSiloDatabase` (`CREATE DATABASE` plus per-service migration walk, resumable via `alreadyApplied`; `provisioning/actuator.ts`) on a privileged `PROVISIONING_RUNNER_DSN`, and on confirmed `ready` publishes `tenant.tenant.set_isolation` so tenant-service patches `dbDsnRef` (`topics.ts`). Status transitions are a pure function (`provisioning/domain.ts`). DB names are `civitas_tenant_<16 hex>` and asserted UUID-derived (SEC-013 comment in `actuator.ts`).
- FR-INST-005 Module resolver: `GET /v1/install/modules` returns `MODULE_MANIFEST`; `POST /v1/install/modules/resolve` resolves dependencies for a selection (`provisioning/module-routes.ts:19,26`), backed by `@civitasone/schemas/module-manifest` and `module-resolver`.

**Data owned.** Schemas `install` (`stages`, `silo_provisions`, `domain_pack_activations`) and `orchestrator` (`wizard_definitions`, `step_definitions`, `step_executions`), plus `_outbox`/`_inbox` (migrations 0001-0018).

**Events.** Emitted: `install.stage.created`, `install.wizard.created|completed`, `install.step.completed|skipped`. Consumed: `tenant.tenant.isolation_changed`, `citizen.pack.domain_activated` (`topics.ts`).

**How others use it.** Gateway proxies `/api/v1/install` to :3005 (`registry.ts:71`) and skips ABAC policy check for the `install` route (`policy-check.ts:28`). tenant-service consumes the `set_isolation` command it emits. The web setup UI uses the module routes (route comment, `module-routes.ts`).

**Segment relevance.** None in code branching except the onboarding step set, which is looked up from the tenant-profile catalogue so segment/profile can change the steps (`onboarding.ts:3-8`); install-service itself has no segment conditionals.

**Gaps.** `PROVISIONING_RUNNER_DSN` unset means the poll loop does nothing and logs an error (by design, `scheduler.ts` header). The Stage 3 default pack key is hard-coded `municipal-in-v1` (`domain-pack-commands.ts`, `onboarding.ts:20`); non-municipal segments have no equivalent default (ASSUMPTION - verify intended). The stage route path hard-codes the number `3`.

---

## 3. location-service (geography and organisation master)

**Purpose.** Tenant-scoped location master and administrative/organisational hierarchy, plus a GIS toolbox. Also the authoritative source of a user's office/position/jurisdiction claims embedded in tokens (`modules/hierarchy/posting-resolver.ts:1-8`).

**Capabilities (routes, all `services/location-service/src/modules/<m>/routes.ts`).**

- FR-LOC-001 Locations: CRUD, `tree`, `nearby`, `:id/hierarchy`, archive, sample-data seed/unseed (`locations/routes.ts:53,71,78,84,94,103,116,125,135,169`). Archive refuses if employees are posted there: it asks hrms-service and fails closed when hrms is unavailable (`shared/hrms-client.ts:1-20`).
- FR-LOC-002 Administrative hierarchy: units, offices, ancestors/children/descendants, bulk sync (`hierarchy/routes.ts:18-114`); active posting claims `GET /v1/hierarchy/postings/active/:employeeId` (`hierarchy/routes.ts:126`; resolver `posting-resolver.ts`); reader roles include `identity_admin`, `identity_service` (`routes.ts:15`).
- FR-LOC-003 Jurisdictions: `GET/POST /v1/jurisdictions`, `DELETE /:id` (`jurisdiction/routes.ts:13,29,40`).
- FR-LOC-004 Pincodes: list/get/search/bulk-import (`pincode/routes.ts:10,19,28,36`).
- FR-LOC-005 Geofences: CRUD plus `POST /v1/geofences/:id/check` point-in-fence (`geofence/routes.ts:14-56`).
- FR-LOC-006 Geocoding and routing via external providers: `POST /v1/locations/geocode`, `POST /v1/locations/routing` (`geocoding/routes.ts:37`, `routing/routes.ts:37`). Adapters are env-gated (`GEOCODING_ENABLED`, `GEOCODING_PROVIDER` mapmyindia|google, `ROUTING_PROVIDER`) and use `@civitasone/circuit-breaker` (5 failures, 30 s open) (`geocoding/adapter.ts:1-15`, `routing/adapter.ts:1-15`); they fail closed when unconfigured.
- FR-LOC-007 Spatial: within-radius, within-polygon, clusters (`spatial/routes.ts:11,24,35`); GeoJSON import/export bounded to 4 MB / 5000 features (`spatial-exchange/parse.ts`, `routes.ts:17,49`).
- FR-LOC-008 Map layers CRUD, map markers and geo-point register, road network segments/networks, infrastructure assets, cadastral parcels/survey/boundary-dispute, land records (`map-layers/routes.ts:30-65`; `map-markers/routes.ts:31,59`; `road-network/routes.ts:18-79`; `infrastructure/routes.ts:16-31`; `cadastral/routes.ts:18-73`; `land-records/routes.ts:24-66`).
- FR-LOC-009 Land-record owner PII: `owner_name` masked in list/detail (`<first2>***<last1>`), reveal via audited endpoint limited to `super_admin`, `location_admin` (`land-records/pii.ts:11-18`, `routes.ts:41`).

**Data owned.** Schemas `location` (locations, geo_points, map_layers, road_segments, route_networks, spatial_features, cadastral_*, land_records, infrastructure_*), `hierarchy` (administrative_units, offices, positions, postings, unit_types), `jurisdiction.jurisdictions`, `geofence.geofences`, `pincode.pincodes`, plus outbox/inbox (migrations list). Geometry columns depend on PostGIS (tests named `map-markers-no-postgis`, `location-geom-trigger-drift` indicate an optional-PostGIS path).

**Events.** Emitted: `location.location.created|updated`, `location.hierarchy.unit.*`, `location.jurisdiction.assigned|revoked`, `location.geofence.*`, `location.pincode.bulk_imported`, `location.map_layer.*` (`topics.ts`). The cadastral/land-record/infrastructure/map-marker consumers use topic constants defined in their consumer files, not in `topics.ts`. All twelve consumers are registered in `worker.ts:34-45`. No consumed events.

**How others use it.** Gateway routes `locations`, `geofences`, `jurisdictions`, `hierarchy`, `pincodes` to :4012 (`registry.ts:105-109`). hrms-service reads/assigns locations through `hrms-service/src/shared/location-client.ts`; finance-service payments and install-service's actuator reference it by name. The posting-claims endpoint is called by the token issuer at login (comment in `posting-resolver.ts`).

**Segment relevance.** None in code. The jurisdiction/office/posting model is government-oriented (magisterial flag, jurisdiction levels, `posting-resolver.ts:11-20`) but is not segment-gated (ASSUMPTION - verify which segments populate it).

**Gaps.** `EVENTS` in `topics.ts` has no events for road-network, spatial-exchange, geo-point, cadastral, land-record or infrastructure writes, so those writes may emit no domain event (check consumers). `module-licence` check (`shared/licence.ts`) is a no-op unless `MODULE_LICENCE_CHECK=on`.

---

## 4. metadata-service (low-code configuration platform)

**Purpose.** A tenant-extensible configuration layer: define entities and fields, store records of those entities, validate and compute, lay out forms, publish versioned forms (including an unauthenticated lead-capture endpoint), keep lookups/enums/KV, allocate formatted gapless numbers, and compose modules from published artifacts.

**Capabilities (all `services/metadata-service/src/modules/<m>/routes.ts` unless noted).**

- FR-META-001 Entities and fields: `GET/POST/PATCH /v1/metadata/entities`, `:id/publish`, `/objects` (`entities/routes.ts:15-65`); fields CRUD under `entities/:entityId/fields` and `fields/:id` (`fields/routes.ts:46-93`).
- FR-META-002 Custom records on published entities: list/create/get/patch/delete (`records/routes.ts:48-107`); stored in `metadata.custom_records`.
- FR-META-003 Validation rules (CRUD, boolean expression engine) and formula engine (safe recursive-descent evaluator, no `eval`; ROUND/IF/COALESCE etc.): `rules/routes.ts:32-85`; `formula/routes.ts:20-85`; grammar in `formula/domain.ts:1-20`.
- FR-META-004 Layouts: `layouts/routes.ts:29,40,65`.
- FR-META-005 Versioned forms with maker-checker: create/patch version, submit, approve, reject, revise, resolve, public endpoints, submissions (`forms/routes.ts:170-367`), with publish logic in `forms/publish-domain.ts`.
- FR-META-006 Public lead capture (unauthenticated, `config.public = true`): `GET /v1/metadata/public/tenants/:tenantId/forms/:formKey` and `POST .../submissions` (`forms/public-routes.ts:241,273`). Tenant comes only from the URL path; unknown tenant/key pairs return the same generic 404; body is `.strict()`; per-IP and per-form fixed-window rate limits are in-process (`forms/rate-limit.ts:1-20`); submitted PII is AES-256-GCM encrypted at rest (`shared/pii-crypto.ts:1-14`). Emits `metadata.lead.captured` (`topics.ts`).
- FR-META-007 Lookups, enums, KV and generic entity metadata: `/v1/metadata/lookups[/:code[/values]]`, `/enums[/:name]`, `/kv`, `/schemas`, `/:entityType/:entityId` (`lookups/routes.ts:34-179`).
- FR-META-008 Number formats and allocation: CRUD/publish plus `POST /v1/metadata/numbers/allocate` (`numbering/routes.ts:49-146`); gapless allocator from shared `@civitasone/numbering` using `metadata.number_sequences` (`numbering/domain.ts:1-20`).
- FR-META-009 Module compositions (assemble entities, layouts, workflow keys; validated against existing artifacts): `composition/routes.ts:34-77`; `composition/domain.ts:1-12`.
- FR-META-010 Config export/import and dry-run preview: `GET /v1/metadata/config/export`, `POST .../import`, `POST .../config/preview` (`config/routes.ts:24,81`; `preview/routes.ts:53`; `preview/domain.ts:1-8`).

**Data owned.** Schema `metadata`: entity_definitions, field_definitions, custom_records, validation_rules, formula_definitions, layout_definitions, form_versions, form_public_endpoints, form_submissions, lookup_tables, lookup_values, enum_definitions, kv_store, number_formats, number_sequences, module_compositions (migrations). RLS ENABLE+FORCE with a NOBYPASSRLS role (`shared/scope.ts:1-10`).

**Events.** Emitted: `metadata.lead.captured`, `metadata.form-version.published`. Consumed: `audit.event.record` is declared in CONSUMED_EVENTS (`topics.ts`). Commands: `metadata.entity|field|rule|record|form|composition|layout|number_format|formula.*` and `metadata.form.public_submit` (`topics.ts`); consumers registered in `worker.ts:30-38`.

**How others use it.** Gateway `/api/v1/metadata` to :3039 (`registry.ts:91`). The web app (`apps/web/src/app/(app)/metadata/*`, `designer/_data/formBuilderApi.ts`) is the main caller. No other service in `services/` or `packages/` calls `/v1/metadata/` over HTTP (grep). Procurement adopts the shared numbering package directly rather than this service's endpoint (`numbering/domain.ts:1-6` comment), so numbering allocation here serves tenant-defined formats.

**Segment relevance.** None in code (generic tenant configuration).

**Gaps.** Public-form rate limiter is per pod; the file states a gateway rule for the public path is a required follow-up (`forms/rate-limit.ts` header; ASSUMPTION - verify whether the gateway rule now exists). `audit.event.record` appears in CONSUMED_EVENTS although audit events are normally produced, not consumed, by this service (possible dead constant; ASSUMPTION - verify).

---

## 5. plugin-service (plugin registry, hooks, store, marketplace, sandbox)

**Purpose.** Lets a tenant install plugins, subscribe plugin hooks to platform events, give plugins a private key-value store, browse/install/review marketplace listings, and run hook handlers in a sandbox.

**Capabilities (all `services/plugin-service/src/modules/<m>/routes.ts`).**

- FR-PLG-001 Registry: list/get, install, enable, disable, uninstall (`DELETE /v1/plugins/:id`), configure (`PUT /:id/config`) (`registry/routes.ts:14,31,41,49,60,69,77`).
- FR-PLG-002 Hooks: register/list/get/delete (`hooks/routes.ts:13,20,36,45`).
- FR-PLG-003 Plugin store: `GET/PUT/DELETE /v1/plugins/:pluginId/store/:key` (`store/routes.ts:21,42,78`).
- FR-PLG-004 Marketplace: list, get, install, install-status, post/get review (`marketplace/routes.ts:12-56`). Disabled plugins carry a reason and can be refused re-enable (tests `registry-disable-reason-and-refusal`).
- FR-PLG-005 Items: generic scaffold CRUD (`items/routes.ts:13,20,27`), no distinct business meaning.
- FR-PLG-006 Hook execution: consumer on topic `plugin.event.dispatch` finds the tenant's active hooks, applies manifest event matching (exact, `*`, `prefix.*`; `events/domain.ts`), preview-plugin gating (`FEATURE_PLUGIN_PREVIEW_ENABLED`; `events/preview.ts`) and executes in a `node:vm` fresh-context sandbox with 5 s timeout (`runtime/engine.ts`, `runtime/sandbox/runtime.ts`), recording executions in `sandbox.plugin_executions` and audit via `audit.event.record` (`runtime/consumer.ts:1-30`). Manifest permission model: read/write:tenant, emit:event, http:outbound, storage:read/write (`sandbox/permissions.ts:1-20`).

**Data owned.** `registry.plugins`, `plugin.installs`, `plugin.items`, `hooks.plugin_hooks`, `store.plugin_stores`, `sandbox.plugin_executions`, `plugin.marketplace_listings`, `plugin.marketplace_reviews` (migrations).

**Events.** Emitted `plugins.registry.installed|enabled|disabled|uninstalled|configured`, `plugins.hook.registered|deregistered`, `plugins.store.updated|deleted`, `plugins.item.created` (`topics.ts`). Consumes the dispatch topic above. Consumers registered in `worker.ts:28-33`.

**How others use it.** Gateway `/api/v1/plugins` to :3017 (`registry.ts:72`). Web UI `apps/web/src/app/(app)/plugins/*`. theme-service, ml-service and install-service reference plugin-service by name (grep), not as a runtime dependency verified here.

**Segment relevance.** None.

**Gaps (dead wiring).**
- No service in `services/` or `packages/` publishes `plugin.event.dispatch` (grep finds only the consumer file), so hooks are never triggered by platform events.
- Runtime is off by default: `PLUGIN_RUNTIME_ENABLED` must equal `"true"` (`runtime/engine.ts:28`).
- Three sandbox implementations exist: `runtime/sandbox/runtime.ts` (node:vm, the one `engine.ts` imports, line 24), `sandbox/runtime.ts` (worker_threads) and `sandbox/hardened-runtime.ts` (worker + vm). Only the first is imported by the engine; the other two have no production importer (grep in `src`), so the stronger isolation described in their headers is not in the live path.

---

## 6. policy-service (authorization infrastructure plus a policy-document module)

**Finding.** `policy` is primarily access-policy and authorization infrastructure, not a business-policy module. It additionally hosts a small business "policy documents" feature (HR/organisational policies with versions and acknowledgements). The two share a service and a gateway prefix but are independent code (`modules/policies/*` vs everything else).

**A. Authorization infrastructure.**

- FR-POL-001 Roles and permissions: `POST/GET/PATCH /policy/roles`, `:id/permissions` add/list, municipal and Keycloak role catalogues and provisioning (`modules/roles/routes.ts:16-103`). Note these paths have no `/v1` prefix.
- FR-POL-002 Bindings and break-glass: `GET/POST/DELETE /v1/policy/bindings`, `POST /v1/policy/breakglass` (`bindings/routes.ts:40,51,66,74`). Break-glass only inserts a `pending` row; nothing approves it (comment at `bindings/routes.ts:75-84`), so it is request-only.
- FR-POL-003 ABAC rules: CRUD plus `POST /v1/policy/abac/evaluate` (`abac/routes.ts:15-59`). Engine is pure: deny-overrides, default-deny, operators equals/in/exists/owner-match/tenant-match (`abac/domain.ts:1-25`).
- FR-POL-004 Permission evaluation: `POST /v1/policy/evaluate` takes `permissionKey` (`<module>.<resource>.<action>`), optional actor/resource; `super_admin` short-circuits to allow (60 s cache TTL); otherwise role grants combined with ABAC (`evaluate/domain.ts`, `evaluate/routes.ts:45`). An admin may evaluate for another user (`subjectUserId`); every decision is written to the audit topic (`evaluate/routes.ts:12-26`).
- FR-POL-005 Role-feature grants (which UI/module features a role sees): list, by-role, grant, soft-revoke, and `GET /v1/policy/role-features/evaluate` (`role-features/routes.ts:31-78`). Grants of restricted namespaces (`admin.`, `platform.`, `system.`, `rbac.`, `tenant.`, `identity.` ...) require platform authority (`role-features/authority.ts:1-25`).
- FR-POL-006 New-tenant seeding: consumes `tenant.tenant.created` and provisions standard roles and approve grants idempotently under the new tenant's RLS scope (`tenant-provision/consumer.ts:1-25`; `roles/standard-provision.ts`).

**B. Policy documents (business policy).**

- FR-POL-007 `GET/POST /v1/policy/policies`, `GET/PATCH /:id`, `GET /:id/versions`, `POST /:id/publish`, `/archive`, `/acknowledge`, `GET /v1/policy/compliance-status` (`policies/routes.ts:42-206`). Tables `policies.policies`, `policy_versions`, `policy_acknowledgments` (migration 0013; schema `policies/schema.ts:5-24`). Fields: title, slug, category, tags, content, status (draft default), effective dates, version. Admin roles `platform_admin`, `super_admin`, `tenant_admin` (`policies/routes.ts:14`). No `apps/web/src` file references `/v1/policy/policies` (grep), so no UI caller was found; the web `policy` pages target evaluate.

**Data owned.** Schemas `roles` (roles, permissions), `bindings` (bindings, breakglass), `abac.rules`, `role_features.role_feature_grants`, `policies.*` (migrations).

**Events.** Commands and events in `topics.ts` (role/permission/binding/breakglass/abac/role_feature); consumes `tenant.tenant.created`. Note `policy.decision` is emitted through `audit.event.record`, not a dedicated topic (`evaluate/routes.ts:12-14`).

**How others use it.** `packages/auth/src/permissions.ts` calls `POST /v1/policy/evaluate` and returns 503 `POLICY_UNAVAILABLE` on failure (lines ~27-69). The gateway's `policy-check.ts` calls `/v1/policy/abac/evaluate` but defaults to `POLICY_ENFORCE=off` (`policy-check.ts:8-20`), skips routes `identity`, `policy`, `policy-v1`, `audit`, `audit-events`, `install`, `admin` (:28), and fails closed only in enforce mode. admin-service and crm-service reference policy-service by name. Gateway `/api/policy` and `/api/v1/policy` to :3003 (`registry.ts:24-25`).

**Segment relevance.** None in the engine. The municipal role catalogue (`roles/municipal-catalog.ts`) is government-specific content and `keycloak-catalog.ts` is generic (ASSUMPTION - verify intended segment mapping).

**Gaps.** Gateway ABAC enforcement is off by default, so ABAC is effectively advisory at the gateway until configured. Break-glass is request-only (no approve/expire). The policy-documents module has no found UI consumer. Two route prefixes (`/policy/roles` vs `/v1/policy/*`) coexist.

---

## 7. queue-service (message-bus abstraction and ops surface)

**Purpose and honest characterisation.** This is primarily a library. `src/app.ts` states the service is "bus-only infrastructure": it owns no domain entities and applies no writes; domain services embed `@civitasone/queue` (about 70 `package.json` files reference it) and run their own workers (`queue-service/src/app.ts:12-19`). The HTTP process is an observability surface.

**HTTP capabilities.** Three read-only authenticated routes (verified bearer or `x-internal` plus `INTERNAL_SERVICE_SECRET`): `GET /v1/queue/status` (driver, health, `mode: "bus-only"`), `/v1/queue/drivers` (active driver, supported `memory|sqs|rabbitmq`, memory forbidden in production), `/v1/queue/ops` (endpoint catalogue) (`app.ts:61-100`). Per-actor rate limit 300/min, ops paths excluded (`app.ts:36-41`). `/health`, `/ready`, `/metrics` come from `registerOpsRoutes`. Gateway maps `/api/v1/queue` to :3030 with upstream path `/v1/queue` (`registry.ts:129`); PM2 process `queue` (`ecosystem.config.js:766`).

**Library capabilities (`src/bus.ts`).**

- FR-QUE-001 `createQueue()` selects driver from `QUEUE_DRIVER` (legacy `QUEUE_ADAPTER`); outside tests an unset or unknown value is fatal, and `memory` is forbidden when `NODE_ENV=production` (`bus.ts:1468-1495`).
- FR-QUE-002 Drivers: `MemoryQueue` (in-process, `maxAttempts` default 5, `bus.ts:292-293`), `SqsQueue` (LocalStack or AWS; long-poll, DLQ, backoff base 1 s max 60 s, `bus.ts:705-706`), `RabbitMqQueue` (`adapters/rabbitmq.ts`).
- FR-QUE-003 Envelope with tenant, correlation, schema version and a W3C-format `traceparent` derived from `correlationId` when none is supplied (`bus.ts:234`); topics ending `.fifo` are order-sensitive (`bus.ts:191`).
- FR-QUE-004 Retry and DLQ semantics: `NonRetryableError` goes straight to the DLQ; retries exhaust to DLQ with last-error attribute truncated to 256 chars (`bus.ts:66,1435`).
- FR-QUE-005 Tenant context for consumers: `subscribe` is decorated so every handler runs inside the message tenant's RLS context (`bus.ts:1500-1511`).
- FR-QUE-006 `createQueueClient()` / `wrapQueueAsClient`: a second, higher-level `QueueClient` facade (`index.ts`, `client-bridge.ts`, `types.ts`).

**Data owned.** None. The header comment in `index.ts:5` still says "Tables owned: queue_messages, queue_consumers, queue_dead_letters"; there is no `migrations/` directory in the service, so this is stale.

**Segment relevance.** None.

**Gaps.** Stale header claiming owned tables. `kafka` is typed as a `QueueAdapter` but `createKafkaClient()` throws "not implemented" (`adapters/kafka.ts`); `resolveQueueDriver` rejects it. Two selectors exist (`QUEUE_DRIVER` vs `QUEUE_ADAPTER`, and `createQueueClient` defaults to `rabbitmq` while `resolveQueueDriver` requires an explicit value). `/v1/queue/status` `dlqNote` says DLQ lives in memory during tests; there is no HTTP surface to inspect or replay a DLQ. `server.ts` logs `driver=memory` when `QUEUE_DRIVER` is unset though the bus itself would refuse to start (`server.ts:13`). OpenTelemetry is not live; traceparent is derived (`bus.ts` PERF-008 comment).

---

## 8. theme-service (design tokens, brand and branding, templates)

**Purpose.** Stores per-tenant visual configuration and serves it to the front end: raw tokens, a structured brand config with presets, tenant branding (logo and name), published theme revisions, and generic templates.

**Capabilities.**

- FR-THM-001 Tokens: `POST/GET /v1/themes/tokens`, `GET /:id` (`tokens/routes.ts:13,20,27`).
- FR-THM-002 Brand config: `GET/PUT /v1/themes/brand`, `GET /brand/presets`, `POST /brand/apply-preset`, `GET /brand/css` which builds `:root` CSS variables (`tokens/brand-routes.ts:46,62,69,78,90`). User CSS is sanitised (strips `@import`, `url()`, `expression()`, `javascript:`, comment delimiters; re-applied to a fixed point, fails closed) (`tokens/css-sanitize.ts:1-20`).
- FR-THM-003 Publish and revisions: `POST /v1/themes/publish` requires a mandatory reason, optional `expectedVersion` for optimistic concurrency (409 `STALE_REVISION`), per-tenant advisory lock, audit event in the same transaction; `GET /v1/themes/revisions/latest` (`tokens/publish-routes.ts:30,55`). Documented synchronous exception to the CQRS pattern (comment, same file).
- FR-THM-004 Tenant branding: `PUT/GET /v1/themes/branding`, `GET /:id` (`branding/routes.ts:19,26,34`); logo can be stored as a data URL (migration 0015).
- FR-THM-005 Templates: `POST/GET /v1/themes/templates`, `GET /:id` (`templates/routes.ts:13,20,37`).

**Data owned.** `theme.tokens`, `theme.brand_config`, `theme.brand_presets`, `theme.revisions`, `branding.tenant_branding`, `templates.templates` (migrations). Consumers registered in `worker.ts:25-27`.

**Events.** `themes.token.created`, `themes.brand.upserted`, `themes.brand.preset-applied`, `themes.branding.upserted`, `themes.template.created` (`topics.ts`). No consumed events.

**How others use it.** Gateway `/api/v1/themes` to :3018 (`registry.ts:73`). Web: `apps/web/src/app/(app)/themes/*` and `settings/branding/page.tsx`. install-service's actuator references theme-service by name (grep).

**Segment relevance.** None in code; branding is per tenant, not per segment.

**Gaps.** Publish writes a revision record; this document did not verify that the web shell reads `revisions/latest` at runtime rather than `brand/css` (ASSUMPTION - verify). Templates are generic (no declared template kinds checked here).

---

## Data & events (summary)

| Service | Schemas owned | Emits | Consumes | Source |
|---|---|---|---|---|
| adapters | none | none | none | `apt-adapter/src/app.ts` |
| install | `install`, `orchestrator` | `install.*`, `tenant.tenant.set_isolation` command | `tenant.tenant.isolation_changed`, `citizen.pack.domain_activated` | `install-service/src/topics.ts` |
| location | `location`, `hierarchy`, `jurisdiction`, `geofence`, `pincode` | `location.*` | none | `location-service/src/topics.ts` |
| metadata | `metadata` | `metadata.lead.captured`, `metadata.form-version.published` | `audit.event.record` (declared) | `metadata-service/src/topics.ts` |
| plugin | `registry`, `plugin`, `hooks`, `store`, `sandbox` | `plugins.*` | `plugin.event.dispatch` (no publisher found) | `plugin-service/src/topics.ts`, `runtime/consumer.ts:30` |
| policy | `roles`, `bindings`, `abac`, `role_features`, `policies` | `policy.*`, `audit.event.record` | `tenant.tenant.created` | `policy-service/src/topics.ts` |
| queue | none | n/a | n/a | `queue-service/src/app.ts` |
| theme | `theme`, `branding`, `templates` | `themes.*` | none | `theme-service/src/topics.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-INFRA-001 | security | Tenant data isolation via Postgres RLS driven by `app.tenant_id`; queue consumers run in tenant context (`bus.ts:1500-1511`) | `services/*/tests/rls-isolation.test.ts` in install, location, plugin, policy, theme; `queue-service/tests/tenant-isolation.test.ts` |
| NFR-INFRA-002 | security | Request body capped at 1 MiB on Fastify apps (`bodyLimit: 1_048_576`, e.g. `queue-service/src/app.ts:27`) | `scripts/ci/fastify-bodylimit-guard.mjs` (cited in code comment) |
| NFR-INFRA-003 | availability | Queue driver fails closed outside tests; `memory` forbidden in production (`bus.ts:1468-1495`) | `queue-service/tests/status.test.ts` (ASSUMPTION - verify it covers this) |
| NFR-INFRA-004 | security | Privileged DB creation isolated to `PROVISIONING_RUNNER_DSN`; no fallback to runtime DSN (`scheduler.ts` header) | `install-service/tests/provisioning-scheduler.test.ts` |
| NFR-INFRA-005 | security/privacy | PII at rest encrypted (metadata leads, `pii-crypto.ts`); land-record owner names masked (`land-records/pii.ts`) | `location-service/tests/landrecords-pii.test.ts` |
| NFR-INFRA-006 | performance | Gateway calls policy-service with a 2 s timeout (`policy-check.ts:79`); plugin hook execution default 5 s (`runtime/engine.ts:29`) | tests named in each service |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | None found: no service branches on segment. install onboarding step set and default Stage 3 pack (`municipal-in-v1`) are the only segment-adjacent behaviour | No (code read only) |

## Acceptance criteria (representative)

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-INFRA-001 | Given `QUEUE_DRIVER` unset in production, when a service calls `createQueue()`, then it throws FATAL | FR-QUE-001 |
| AC-INFRA-002 | Given a silo provision in `requested` and `PROVISIONING_RUNNER_DSN` set, when the poll loop ticks, then it claims, creates the DB, applies migrations and on confirmed ready emits `tenant.tenant.set_isolation` | FR-INST-004 |
| AC-INFRA-003 | Given a non-admin caller, when `POST /v1/policy/evaluate` carries another `subjectUserId`, then access is refused | FR-POL-004 |
| AC-INFRA-004 | Given a deny rule and an allow rule both match, when ABAC evaluates, then the decision is deny | FR-POL-003 |
| AC-INFRA-005 | Given an unknown tenant/formKey pair, when `POST .../public/.../submissions` is called, then a generic 404 is returned and nothing is written | FR-META-006 |
| AC-INFRA-006 | Given a stale `expectedVersion`, when `POST /v1/themes/publish`, then 409 `STALE_REVISION` | FR-THM-003 |
| AC-INFRA-007 | Given `PLUGIN_RUNTIME_ENABLED` is not `true`, when a dispatch message arrives, then no handler executes | FR-PLG-006 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| apt-adapter returns canned data; no outbound call, no events | stub | `services/adapters/india-post/apt-adapter/src/modules/*/routes.ts` |
| Seven India Post adapters are README-only | missing | `services/adapters/india-post/*-adapter/README.md` |
| apt-adapter not in PM2 ecosystem or gateway registry | unwired | `ecosystem.config.js`, `services/gateway-service/src/registry.ts` |
| `plugin.event.dispatch` has no publisher; runtime off by default | unwired | `services/plugin-service/src/modules/runtime/consumer.ts:30`, `engine.ts:27` |
| Two sandbox implementations not imported by the runtime engine | dead code | `services/plugin-service/src/modules/sandbox/{runtime,hardened-runtime}.ts` |
| Gateway ABAC enforcement defaults to off | partial | `services/gateway-service/src/policy-check.ts:20` |
| Break-glass is request-only | partial | `services/policy-service/src/modules/bindings/routes.ts:74` |
| Policy-documents module has no UI caller found | partial | `services/policy-service/src/modules/policies/routes.ts` |
| queue-service header claims owned tables that do not exist; Kafka client throws | stale doc / stub | `services/queue-service/src/index.ts:5`, `adapters/kafka.ts` |
| Public lead-capture rate limit is per-pod; gateway rule listed as follow-up | partial | `services/metadata-service/src/modules/forms/rate-limit.ts` |
| location writes for road/spatial/cadastral/land/infra/markers lack entries in `EVENTS` | partial | `services/location-service/src/topics.ts` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Is apt-adapter intended to be built out, or should the scaffold be removed? | Platform owner | open |
| 2 | Which component, if any, is meant to publish `plugin.event.dispatch`? | Platform engineer | open |
| 3 | Should `POLICY_ENFORCE` be turned on in production, and who owns the break-glass approval flow? | Security owner | open |
| 4 | Should policy-documents move to its own service or a business module? | Product owner | open |
| 5 | Does a gateway rate-limit rule now cover the public metadata form path? | Platform engineer | open |
| 6 | Do any segments other than government use the municipal role catalogue and `municipal-in-v1` default pack? | Product owner | open |
| 7 | Which of `QUEUE_DRIVER` / `QUEUE_ADAPTER` is canonical for ops tooling? | Platform engineer | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial consolidated draft from code read of main at 0d3bb3d3c |
