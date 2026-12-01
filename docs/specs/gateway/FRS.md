---
title: "API Gateway: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Platform/Gateway
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/gateway-service/src/app.ts
  - services/gateway-service/src/registry.ts
  - services/gateway-service/src/jwt-edge.ts
  - services/gateway-service/src/module-guard.ts
  - services/gateway-service/src/module-cache-invalidation.ts
  - services/gateway-service/src/hrms-subroute-map.ts
  - services/gateway-service/src/path-guard.ts
  - services/gateway-service/src/content-type-guard.ts
  - services/gateway-service/src/internal-path.ts
  - services/gateway-service/src/public-prefixes.ts
  - services/gateway-service/src/upstream-proxy.ts
  - services/gateway-service/src/policy-check.ts
  - services/gateway-service/src/api-key-auth.ts
  - services/gateway-service/src/ops-auth.ts
  - services/gateway-service/src/runtime-config.ts
  - services/gateway-service/src/topics.ts
  - services/gateway-service/src/worker.ts
  - packages/types/src/gatewayPublic.ts
  - services/admin-service/src/module-cache-notify.ts
  - services/admin-service/src/modules/composition/routes.ts
  - services/admin-service/src/modules/composition/consumer.ts
---

# API Gateway: Functional Requirements Specification

## Purpose

This document specifies what `services/gateway-service` does today, as built. It is written for platform engineers, security reviewers and QA. It covers the gateway's own responsibilities: route resolution, proxying, module-guard entitlement enforcement, identity-header handling and rate limiting. It records behaviour the source proves; stubs, drift and open defects are in Gaps. Token and session mechanics are specified in `docs/specs/identity/FRS.md`; the enforcement-mode admin machinery is specified in `docs/specs/admin/FRS.md`. Neither is repeated here.

## Scope

In scope: `services/gateway-service` (`src/app.ts`, `registry.ts`, `jwt-edge.ts`, `module-guard.ts`, `path-guard.ts`, `upstream-proxy.ts`, `policy-check.ts`, `api-key-auth.ts`, `runtime-config.ts`, the `gateway-worker` consumer) and the shared public-route lists in `packages/types/src/gatewayPublic.ts`.

Out of scope: JWT issuance, Keycloak, MFA and sessions (identity FRS); how admin stores and edits enforcement mode and module composition (admin FRS); per-service authorisation inside upstreams; the API catalogue module under `src/modules/catalogue` (only noted in the API surface); search and screen-manifest routes (`src/search-route.ts`, `src/screen-manifest.ts`, listed but not specified). Segments: the source has no segment-specific gateway behaviour, so `segments` is empty.

## Module overview

The gateway is the single edge process for `/api/*`. A browser or API client calls it; it canonicalises the path, authenticates, resolves the upstream service, applies the module entitlement check and optional ABAC check, rewrites identity headers from verified claims, and streams the upstream response back (`services/gateway-service/src/app.ts`, `proxyHandler`). It is stateless apart from in-memory caches, with an optional Postgres store for the API catalogue only when `DATABASE_URL` is set (`app.ts`, end of `buildApp`).

Two processes exist: the HTTP app (PM2 `gateway`) and the queue consumer `gateway-worker` (`src/worker.ts`). The module-guard cache lives only in the app process (`src/module-guard.ts`, comment above `CACHE_TTL_MS`).

Request order inside the app (`src/app.ts`): content-type allow-list (`onRequest`), CORS, global rate limit, per-tenant and per-user tiers (`preHandler`), `apiKeyPreHandler`, `jwtEdgeVerify`, then the route handler `proxyHandler`, which runs the internal-path block, bearer check, `checkModuleEnabled`, `checkPolicy`, header build and `proxyFetch`.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| Anonymous caller | Reach only public prefixes and exact public routes (e.g. `/api/identity`, `/api/v1/careers`, `/api/v1/crm/public`, billing and telephony webhooks, four verify routes) | Reach any other `/api/*` path (401 `UNAUTHENTICATED`) | `packages/types/src/gatewayPublic.ts`, `services/gateway-service/src/app.ts` |
| Authenticated user (Bearer JWT) | Call any registered, non-internal route for which the tenant's module is enabled | Choose their own tenant or actor: `x-tenant-id` and `x-actor-id` are overwritten from verified claims | `src/jwt-edge.ts`, `src/app.ts` |
| API-key caller (`x-api-key`) | Call routes within key scopes; tenant and actor come from identity-service's verdict | Present a Bearer instead and keep key identity | `src/api-key-auth.ts` |
| Visitor device (`Bearer device_...`) | `POST /api/v1/visitor/devices/heartbeat` only, with signature check skipped | Any other route as a device token | `packages/types/src/gatewayPublic.ts`, `src/jwt-edge.ts` |
| Internal service (holds `INTERNAL_SERVICE_SECRET`) | Call `/internal/config`, `/internal/module-cache/invalidate`, `/ops/breakers`, `/metrics/prom`, `/metrics/latency` | Reach another service's `internal` route group through the proxy (403) | `src/ops-auth.ts`, `src/app.ts`, `src/internal-path.ts` |
| `platform_admin` (verified JWT) | Call `/ops/breakers` and the metrics endpoints | Call `/internal/*` (secret only) | `src/ops-auth.ts` |

## Functional behaviours

### FR-GW-001: Path canonicalisation and rejection

- **Trigger / precondition:** any request; runs first in `jwtEdgeVerify` and in `proxyHandler`, ahead of the edge-verify mode check.
- **Main flow:**
  1. Split off the query string; reject on raw-path length over 2048, control characters, `;`, `%00`.
  2. Decode to a fixed point; reject malformed encoding, backslash, `.`/`..` segments, empty interior segments, `%2f`, `%25`.
  3. Use the single canonical result for the public check and route lookup; forward the raw path bytes, not the decoded ones.
- **Alternate / error flows:** any rejection returns 400 `BAD_REQUEST` "malformed request path" with `correlationId`, naming no reason. If the raw path does not start with the matched prefix (encoded prefix characters), 400 as well.
- **Postcondition:** auth, routing and upstream see the same path structure.
- **Source (path):** `services/gateway-service/src/path-guard.ts`, `src/jwt-edge.ts`, `src/app.ts`

### FR-GW-002: Content-type allow-list

- **Trigger / precondition:** POST, PUT or PATCH with a Content-Type header.
- **Main flow:** allow `application/json` and `text/plain` (charset parameter only), `multipart/form-data` (boundary required), and `application/x-www-form-urlencoded` only under the billing and telephony webhook prefixes.
- **Alternate / error flows:** multiple headers, control characters, bad parameters or form-urlencoded elsewhere return 415 `UNSUPPORTED_MEDIA_TYPE`. A missing header is left to Fastify.
- **Postcondition:** only expected media types reach the proxy.
- **Source (path):** `services/gateway-service/src/content-type-guard.ts`, `src/app.ts`

### FR-GW-003: Edge JWT verification (modes)

- **Trigger / precondition:** request is not a public prefix, not an exact public route, carries `Authorization: Bearer`, and is not a device-token heartbeat. Mode is `GATEWAY_JWT_EDGE_VERIFY` (default `true`), changeable at runtime via `PATCH /internal/config`.
- **Main flow (`true`):** call `verifyJwt` from `@civitasone/auth`; on success store the payload on the request, set `x-tenant-id` from `tid` (delete if absent) and `x-actor-id` from `sub` (delete if absent).
- **Alternate / error flows:** `audit`: a failed verification is logged and the request continues with no overwrite. `off`: no verification at all (path canonicalisation still runs). `true` on failure: 401 `TOKEN_INVALID` "Token verification failed at gateway edge". No Authorization header: skipped here; `proxyHandler` returns 401 `UNAUTHENTICATED`. Token and key internals: see identity FRS.
- **Postcondition:** in `true` mode a verified payload is available to later stages.
- **Source (path):** `services/gateway-service/src/jwt-edge.ts`, `src/runtime-config.ts`

### FR-GW-004: Route resolution

- **Trigger / precondition:** a canonical path under `/api/`.
- **Main flow:** sort `SERVICE_ROUTES` by prefix length descending; first route where path equals the prefix or starts with `prefix/` wins. Target URL is `upstream + (upstreamPath ?? prefix without "/api") + raw remainder + query`. Upstream is `GATEWAY_<NAME>_URL` or `http://127.0.0.1:<port>`.
- **Alternate / error flows:** no match returns 404 `NOT_FOUND` "no upstream for path". Longest-prefix is relied on for sub-trees such as `/api/v1/contract/documents` (to legal) and `/api/v1/admin/users` (to identity).
- **Postcondition:** one `ServiceRoute` selected, its `name` keys the module guard, policy check and circuit breaker.
- **Source (path):** `services/gateway-service/src/registry.ts`, `src/app.ts`

### FR-GW-005: Internal route group block

- **Trigger / precondition:** canonical path matches `/api/(v<n>/)?<svc>/internal(/|$)`.
- **Main flow:** return 403 `FORBIDDEN` "internal endpoint" regardless of credentials. Only the exact segment `internal` matches.
- **Postcondition:** service-to-service routes are unreachable through the proxy.
- **Source (path):** `services/gateway-service/src/internal-path.ts`, `src/app.ts`

### FR-GW-006: Authentication gate

- **Trigger / precondition:** non-public route after FR-GW-004.
- **Main flow:** pass if `req.apiKeyAuthenticated` (server-set) or an `Authorization: Bearer` header is present.
- **Alternate / error flows:** neither: 401 `UNAUTHENTICATED` "missing or invalid authorization header". Public matching uses `PUBLIC_PREFIXES` (prefix) and `PUBLIC_ROUTES` (exact method and path), shared with the web BFF from `@civitasone/types`.
- **Source (path):** `services/gateway-service/src/app.ts`, `packages/types/src/gatewayPublic.ts`

### FR-GW-007: Module-guard entitlement decision

- **Trigger / precondition:** every proxied request after the auth gate. Route name from FR-GW-004; tenant from the `x-tenant-id` request header.
- **Main flow:**
  1. Routes in `PLATFORM_ROUTES` always pass in every mode.
  2. Source selection: `COMPOSITION_ENFORCEMENT=on` uses the composition projection (`GET /v1/admin/composition/internal/:tenantId/modules`); otherwise the legacy list (`GET /v1/admin/tenants/:id/modules-list`). `GATEWAY_TENANT_MODULE_MODE=on` (with composition not "on") picks per tenant from its enforcement mode: off uses the legacy decision, shadow enforces legacy and logs the composition would-deny, enforce uses composition.
  3. Module key: `ROUTE_TO_MODULE[routeName]`; for HRMS routes (`hrms`, `hr`, `careers`) in composition source, `resolveHrmsModuleKey(pathname)` (e.g. `workforce_core`, `hrms-leave`).
  4. If the module key is in the tenant's allow-list: allow.
  5. Allow-lists are cached 60 s per tenant, single-flight, admin calls timeout 2 s behind a circuit breaker (3 failures, 10 s recovery); the tenant id must be a UUID before it is interpolated into the admin URL.
- **Alternate / error flows:** see BRL-GW-002 to BRL-GW-006 for per-mode outcomes. Denials: 403 `MODULE_DISABLED` ("Module '<key>' is not enabled for this tenant"); enforce-mode admin outage: 503 `MODULE_GUARD_UNAVAILABLE` with `retry-after: 5`.
- **Postcondition:** reply sent on deny; otherwise processing continues. Shadow records `module_guard_would_deny_total{route,reason}` and a structured warn log.
- **Source (path):** `services/gateway-service/src/module-guard.ts`, `src/hrms-subroute-map.ts`, `src/response-metrics.ts`

### FR-GW-008: Optional ABAC policy check

- **Trigger / precondition:** `POLICY_ENFORCE` is `audit` or `true` (default `off`, read once at module load); method is POST, PUT, PATCH or DELETE; route not in `identity, policy, policy-v1, audit, audit-events, install, admin`; both `x-tenant-id` and `Authorization` present.
- **Main flow:** POST to `POLICY_SERVICE_URL` `/v1/policy/abac/evaluate` with 2 s timeout; `deny` yields 403 `POLICY_DENIED` in `true` mode.
- **Alternate / error flows:** non-200, timeout or network error yields 503 `POLICY_UNAVAILABLE` in `true` mode (fail closed) and allow in `audit`. Policy internals: see admin and policy documentation.
- **Source (path):** `services/gateway-service/src/policy-check.ts`

### FR-GW-009: Header set and strip, then proxy

- **Trigger / precondition:** request passed FR-GW-007 and FR-GW-008.
- **Main flow:**
  1. Copy only `FORWARD_HEADERS` from the request: `authorization, content-type, accept, x-correlation-id, x-device-id, x-device-trust-token, x-step-up-token, x-tenant-id, x-actor-id, x-idempotency-key, x-queued-at`. Default `x-correlation-id` to the request id.
  2. Set `x-forwarded-for` to `req.ip` (single value); never forward a client value.
  3. Delete `x-internal, x-internal-secret, x-internal-caller, x-service-secret, x-gateway-request` from the outgoing set, then set `x-gateway-request: 1`.
  4. For non-public routes re-derive identity: `x-tenant-id` from `jwtPayload.tid` and `x-actor-id` from `jwtPayload.sub` when present; if no verified payload and not API-key authenticated, delete both. Public-prefix routes are exempt.
  5. Webhook and exact-public routes drop identity headers (billing: also `authorization`, `x-idempotency-key`; exact public routes: `authorization`); forward only the provider signature headers (`x-razorpay-signature`; `x-twilio-signature`, `x-exotel-token`).
  6. Body: webhook raw string and multipart raw buffer forwarded unchanged; otherwise JSON re-serialised and `content-type: application/json` set.
  7. `proxyFetch` with a per-service circuit breaker and `GATEWAY_UPSTREAM_TIMEOUT_MS` (default 15000). The gateway never sets `x-internal-secret` on proxied requests.
- **Alternate / error flows:** breaker open 503 `SERVICE_UNAVAILABLE`; upstream 5xx returned with its status and code `UPSTREAM_ERROR` (counts as a breaker failure, body not passed through); timeout 504 `GATEWAY_TIMEOUT`; network error 502 `BAD_GATEWAY`. 4xx from the upstream is passed through.
- **Postcondition:** response streamed (not buffered); `content-type`, `content-disposition`, `content-length` forwarded.
- **Source (path):** `services/gateway-service/src/app.ts`, `src/upstream-proxy.ts`

### FR-GW-010: Rate limiting

- **Trigger / precondition:** requests under `/api/*`, `/api/identity/*`, the careers resume route and webhook routes.
- **Main flow:** (a) global limiter 1000 per minute by default (`GATEWAY_RATE_LIMIT_MAX`, `GATEWAY_RATE_LIMIT_WINDOW`); (b) per-tenant ceiling 1000 per window (`GATEWAY_RATE_LIMIT_TENANT_MAX`), keyed only from a verified tenant; (c) per-user tier 200 per window (`GATEWAY_RATE_LIMIT_USER_MAX`), falling back to tenant plus IP or IP; (d) `/api/identity/*` limit 10 per minute (`AUTH_RATE_LIMIT_MAX`) keyed by body username or IP. Counters use Redis when `REDIS_URL` or `GATEWAY_REDIS_URL` is set, else per-process memory. A per-tenant quota plugin (`quotaCheckPlugin`, `QUOTA_SHADOW_MODE`) is also registered.
- **Alternate / error flows:** limit exceeded is answered by `@fastify/rate-limit` (429); body shape not verified here. ⚠ ASSUMPTION — verify the quota plugin's denial codes (implemented in `packages/db`, not read).
- **Source (path):** `services/gateway-service/src/app.ts`, `src/quota-store.ts`

### FR-GW-011: Module-cache invalidation

- **Trigger / precondition:** admin changes a tenant's modules, composition plan or enforcement mode.
- **Main flow:** `POST /internal/module-cache/invalidate` with `x-internal-secret` and a UUID `tenantId` calls `invalidateModuleCache`, which bumps the tenant generation and clears `moduleCache`, `lastKnownMode` and `lastKnownAllowList` for both source keyings. admin-service calls it after apply-plan and profile-onboard commits; `gateway-worker` calls it after consuming `admin.composition.enforcement_mode_changed`.
- **Alternate / error flows:** missing or wrong secret 403; invalid tenant id 400 `VALIDATION_FAILED`; any failed call is best-effort and the 60 s TTL is the bound.
- **Source (path):** `services/gateway-service/src/app.ts`, `src/module-guard.ts`, `src/module-cache-invalidation.ts`, `services/admin-service/src/module-cache-notify.ts`

### FR-GW-012: Operations endpoints

- **Main flow:** `/health` and `/ready` come from `registerOpsRoutes`: `/health` is liveness; `/ready` probes each unique upstream's `/health` with a 2 s timeout and returns 503 when any is degraded; `GATEWAY_READY_UPSTREAMS` restricts the probe set. `/ops/breakers`, `/metrics/prom`, `/metrics/latency` need the internal secret or a verified `platform_admin`. `GET`/`PATCH /internal/config` need the internal secret.
- **Source (path):** `services/gateway-service/src/app.ts`, `src/ops-auth.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-GW-001 | `x-tenant-id` and `x-actor-id` sent to an upstream come only from a verified token or verified API key. A client-supplied value is never forwarded on a non-public route, including when edge verification is `off` or a verify failed under `audit`. | `services/gateway-service/src/app.ts`, `src/jwt-edge.ts` |
| BRL-GW-002 | Mode `off` (default; and the only effective mode in legacy source): an unmapped route or missing tenant is allowed with no admin call. A KNOWN allow-list that omits the module is denied 403 even in `off`. Admin outage or unconfigured tenant fails OPEN, except a module absent from the last-known allow-list (kept up to 5 minutes) is still denied. | `src/module-guard.ts` (`decide`, `STALE_IF_ERROR_MS`) |
| BRL-GW-003 | Mode `shadow`: compute the enforce decision, record would-deny, then allow. Exception in per-tenant mode: the legacy decision stays authoritative and a legacy denial still blocks. | `src/module-guard.ts` (`checkModuleEnabledPerTenant`) |
| BRL-GW-004 | Mode `enforce` (composition source only): fail CLOSED. Unmapped route, missing tenant, disabled module and `configured:false` return 403 `MODULE_DISABLED`; admin outage or open breaker returns 503 `MODULE_GUARD_UNAVAILABLE`. | `src/module-guard.ts` |
| BRL-GW-005 | In composition source, a gated route with no tenant context is denied 403 in every mode. In legacy source it is allowed. | `src/module-guard.ts` (`decide`, "missing tenant context") |
| BRL-GW-006 | A tenant seen as `enforce` stays closed during an admin outage via `lastKnownMode`, until `invalidateModuleCache` clears it; a never-seen tenant resolves to `off` on cold-start outage (documented trade-off). Unknown mode values from admin are treated as `off`. | `src/module-guard.ts` (`loadEntry`) |
| BRL-GW-007 | `PLATFORM_ROUTES` are never module-gated in any mode: identity, policy, policy-v1, audit-events, audit, notification, notification-v1, notification-templates, notification-segments, admin, admin-users, install, plugin, theme, tenant and tenant-singular plus the nine `tenant-*` names, sync, devices, queue, locations, geofences, jurisdictions, hierarchy, pincodes, documents, eoffice. | `src/module-guard.ts` (`PLATFORM_ROUTES`) |
| BRL-GW-008 | Edge verify `true` fails closed (401); `audit` and `off` fail open for token validity only. Policy `true` fails closed (503), `audit` and `off` fail open. These two switches are independent of the module-guard mode. | `src/jwt-edge.ts`, `src/policy-check.ts` |
| BRL-GW-009 | The gateway never forwards `x-internal*` or `x-service-secret` from clients and never injects the internal secret into proxied requests. Its own calls to admin, policy and identity build their own headers. | `src/app.ts` (`STRIP_HEADERS`), `src/module-guard.ts` |
| BRL-GW-010 | Registry names that are in neither `ROUTE_TO_MODULE` nor `PLATFORM_ROUTES` are "uncatalogued": ungated in `off` and `shadow` (shadow logs `unmapped_route`), 403 in `enforce`. Thirteen exist today (see Gaps). | `src/registry.ts`, `src/module-guard.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `ServiceRoute` (route map) | `name`, `prefix`, `upstream`, optional `upstreamPath` | 100 entries in `SERVICE_ROUTES`; upstream from `GATEWAY_<NAME>_URL` else loopback port | `services/gateway-service/src/registry.ts` |
| `ROUTE_TO_MODULE` | route name to module key | 54 entries; aliases share a key (`hr`/`hrms`, `courts`/`court`, `eoffice`/`documents`) | `src/module-guard.ts` |
| Service ports | identity 3001, tenant 3002, policy 3003, audit 3004, install 3005, notification 3006, finance 3007, procurement 3008, contract 3009, estab 3010, stock 3011, hrms 3012, payroll 3013, project 3014, asset 3015, report 3016, plugin 3017, theme 3018, grant 3019, citizen 3020, legal 3021, admin 3022, billing 3023, crm 3024, inventory 3025, telephony 3026, helpdesk 3027, knowledge 3028, workflow 3029, queue 3030, analytics 3031, ml 3032, meeting 3033, court 3034, visitor 3035, works 3036, inspection 3037, revenue 3038, metadata 3039, recommendation 3040, ai-agent 3041, catalogue 3044, journey 3045, field 3046, cdp 3047, loyalty 3048, document 3049, shop 3060, trade 3070, building 3071, fire 3072, advertisement 3073, vendor 3074, roadcut 3075, event 3076, refund 3077, sewerage 3078, swm 3079, drainage 3080, parks 3081, animal 3082, crematorium 3083, parking 3084, market 3085, smarttransfer 3086, location 4012 | Defaults only; env override per service | `src/registry.ts` |
| Module cache entry | `modules` set, `mode`, `configured`, `expires` (60 s), `outage`, `lastKnownModules` | In-process maps `moduleCache`, `lastKnownMode`, `lastKnownAllowList`, `moduleGen` | `src/module-guard.ts` |
| Admin projection | `{ configured?, mode?, data: [{name}] }` | Consumed shape from admin; `mode` one of off/shadow/enforce | `src/module-guard.ts` (`loadEntry`) |
| `admin.composition.enforcement_mode_changed` | `tenantId`, `mode`, `previousMode` | Produced by admin consumer, consumed by `gateway-worker` | `src/topics.ts`, `services/admin-service/src/modules/composition/consumer.ts` |
| Metric `module_guard_would_deny_total` | labels `route`, `reason` | Shadow-mode visibility | `src/response-metrics.ts` |
| API catalogue | table in DB `civitas_gateway` | Only when `DATABASE_URL` set; not specified here | `src/modules/catalogue/` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET/POST/PUT/PATCH/DELETE | `/api/*` | Proxy to the upstream resolved by FR-GW-004 | Bearer or API key unless public | `src/app.ts` |
| any | `/api/identity/*` | Auth bootstrap proxy, 10 per minute limit | Public prefix | `src/app.ts`, `packages/types/src/gatewayPublic.ts` |
| POST | `/api/v1/careers/resume` | Public resume upload, body cap 7,000,000 bytes (global default 1 MiB, ceiling 10 MiB) | Public prefix | `src/app.ts` |
| POST | `/api/v1/billing/webhooks/*`, `/api/v1/telephony/webhooks/*` | Raw-body provider callbacks | Provider signature upstream | `src/app.ts` |
| GET | `/api/v1/fire/nocs/verify`, `/api/v1/shop/permits/verify`, `/api/v1/trade/licences/verify` | Anonymous QR verification (exact) | Public exact | `packages/types/src/gatewayPublic.ts` |
| POST | `/api/v1/meetings/minutes/verify` | Anonymous minutes verification (exact) | Public exact | `packages/types/src/gatewayPublic.ts` |
| POST | `/api/v1/visitor/devices/heartbeat` | Device-token route, JWT signature check skipped | `Bearer device_...` | `packages/types/src/gatewayPublic.ts` |
| GET | `/api/v1/search`, `/api/v1/config/screens` | Gateway-local routes | Not specified here | `src/search-route.ts`, `src/screen-manifest.ts` |
| GET/POST | `/api/v1/gateway/catalogue[...]` | API catalogue (registered only with `DATABASE_URL`) | Not specified here | `src/modules/catalogue/routes.ts` |
| GET, PATCH | `/internal/config` | Read, update runtime config | `x-internal-secret` | `src/app.ts` |
| POST | `/internal/module-cache/invalidate` | Drop a tenant's module cache | `x-internal-secret` | `src/app.ts` |
| GET | `/ops/breakers`, `/metrics/prom`, `/metrics/latency` | Diagnostics | Internal secret or `platform_admin` | `src/ops-auth.ts` |
| GET | `/health`, `/ready`, `/metrics` | Liveness, readiness, metrics | Per `registerOpsRoutes` | `src/app.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-GW-001 | security | Auth and routing decisions use one canonical path; encoded traversal and `;` are rejected with 400. | `tests/path-traversal.test.ts`, `tests/sec-path-content-type-hardening.test.ts` |
| NFR-GW-002 | security | Verified claims are authoritative for tenant and actor headers; spoof attempts do not reach upstreams. | `tests/tenant-isolation.test.ts`, `tests/jwt-edge-integration.test.ts` |
| NFR-GW-003 | availability | Module-guard staleness is at most 60 s (cache TTL) unless invalidated; admin calls time out at 2 s with a breaker (3 failures, 10 s recovery). | `tests/module-guard.test.ts`, `tests/module-cache-race-clos3-s5-10.test.ts` |
| NFR-GW-004 | availability | Per-upstream breaker (default 5 failures, 15 s recovery) and 15 s upstream timeout; defaults overridable at runtime within validated ranges. | `src/runtime-config.ts`, `src/upstream-proxy.ts` |
| NFR-GW-005 | performance | Responses are streamed, not buffered; request body capped at 1 MiB by default (ceiling 10 MiB). Latency and throughput targets are not stated in source. ⚠ ASSUMPTION — verify the numeric TPS and p95 target with Platform/Gateway. | `src/app.ts` |
| NFR-GW-006 | audit | Each request carries `x-correlation-id` (client value or generated) to upstreams and in gateway error bodies; credential-bearing query parameters are redacted from access logs. | `src/app.ts` (`genReqId`, `redactedReqSerializer`) |
| NFR-GW-007 | security | CORS fails closed: in production the process refuses to start without `CORS_ORIGIN`. | `src/app.ts` |
| NFR-GW-008 | availability | Rate-limit counters are fleet-wide only when Redis connects; otherwise per-process, with a logged fallback. | `src/app.ts` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept / psu / section8 / msme / education | None in gateway code. Entitlement differences arrive only through each tenant's admin composition data, not gateway logic. (`src/msme-modules.ts` exists; not read, ⚠ ASSUMPTION — verify its role.) | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-GW-001 | Given a path `/api/v1/crm/public/%2e%2e/contacts`, when requested, then the gateway returns 400 `BAD_REQUEST` and nothing is proxied | FR-GW-001 |
| AC-GW-002 | Given `Content-Type: application/x-www-form-urlencoded` on a non-webhook POST, when sent, then 415 | FR-GW-002 |
| AC-GW-003 | Given mode `true` and an expired Bearer, when any non-public route is called, then 401 `TOKEN_INVALID` | FR-GW-003 |
| AC-GW-004 | Given mode `audit` and an invalid Bearer, when called, then the request is not rejected at the edge and the upstream receives no client-supplied `x-tenant-id` | FR-GW-003, BRL-GW-001 |
| AC-GW-005 | Given a valid token with `tid=T`, when the client also sends `x-tenant-id: V`, then the upstream sees `T` | FR-GW-009, BRL-GW-001 |
| AC-GW-006 | Given overlapping prefixes, when `/api/v1/contract/documents/x/extract` is called, then it resolves to the legal upstream | FR-GW-004 |
| AC-GW-007 | Given path `/api/v1/payroll/internal/x`, when called with any credential, then 403 `FORBIDDEN` | FR-GW-005 |
| AC-GW-008 | Given no Authorization and no API key on a non-public route, when called, then 401 `UNAUTHENTICATED` | FR-GW-006 |
| AC-GW-009 | Given a tenant in `enforce` with module `crm` absent, when `/api/v1/crm/...` is called, then 403 `MODULE_DISABLED` | FR-GW-007, BRL-GW-004 |
| AC-GW-010 | Given a tenant in `enforce` and admin-service unreachable, when a gated route is called, then 503 `MODULE_GUARD_UNAVAILABLE` with `retry-after: 5` | FR-GW-007, BRL-GW-004 |
| AC-GW-011 | Given a tenant in `shadow` and a disabled module, when called, then the request proceeds and `module_guard_would_deny_total` increments | FR-GW-007, BRL-GW-003 |
| AC-GW-012 | Given a tenant in `enforce`, when `/api/v1/works/...` is called, then 403 because `works` is unmapped (documents the Gap) | BRL-GW-010 |
| AC-GW-013 | Given a platform route such as `/api/v1/tenants`, when called by an `enforce` tenant, then it is not module-gated | BRL-GW-007 |
| AC-GW-014 | Given an upstream returning 500 five times, when called again, then 503 `SERVICE_UNAVAILABLE` until the recovery window | FR-GW-009 |
| AC-GW-015 | Given `POST /internal/module-cache/invalidate` with a valid secret and UUID, when called, then the next request refetches the allow-list | FR-GW-011 |
| AC-GW-016 | Given a client sending `x-internal-secret`, when proxied, then the header does not reach the upstream | FR-GW-009, BRL-GW-009 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Uncatalogued routes: 13 registry names have no module key and are not platform routes: `admin-operators`, `ai`, `careers`, `catalogue`, `cdp`, `identity-v1`, `journeys`, `loyalty`, `meetings`, `metadata`, `recommendations`, `revenue`, `works`. Ungated in `off`/`shadow`; 403 for every `enforce` tenant. Notes: `careers` is a public prefix and is HRMS-split in composition source; `meetings` is the plural alias of mapped `meeting`; `identity-v1` and `admin-operators` look like platform aliases of `identity` and `admin-users`. | partial | `services/gateway-service/src/registry.ts`, `src/module-guard.ts` (`ROUTE_TO_MODULE`, `PLATFORM_ROUTES`), `src/hrms-subroute-map.ts:232` |
| Gateway cache not reliably invalidated by the enforcement-mode PUT: the admin consumer for `PUT /v1/admin/composition/:tenantId/enforcement-mode` invalidates admin's own cache only and does not call `notifyGatewayModuleCache` (apply-plan and onboard do). Invalidation depends on `gateway-worker` consuming the outbox event and forwarding best-effort; the route comment still says the gateway "expires on its own 60s TTL". A worker outage or failed forward leaves the old mode for up to 60 s, and the sticky `lastKnownMode` outlives the TTL during an admin outage. | partial | `services/admin-service/src/modules/composition/consumer.ts` (lines ~61-115), `services/admin-service/src/modules/composition/routes.ts:301`, `services/gateway-service/src/module-cache-invalidation.ts` |
| Multi-instance invalidation: the invalidate call targets one `GATEWAY_INTERNAL_URL`; the cache is per gateway process, so other replicas rely on the 60 s TTL. ⚠ ASSUMPTION — verify production replica count and routing. | open question | `services/gateway-service/src/module-guard.ts`, `services/gateway-service/src/module-cache-invalidation.ts` |
| Module guard reads tenant from the inbound `x-tenant-id` header before the proxy re-derives identity; with edge verify `off`, or `audit` after a failed verify, that header is client-controlled at decision time (the upstream still receives no tenant). | gap (security-adjacent) | `services/gateway-service/src/module-guard.ts` (`extractTenantId`), `services/gateway-service/src/app.ts` (guard call precedes identity re-derivation) |
| Runtime config fields `rateLimitMax`, `rateLimitTenantMax`, `authRateLimitMax`, `bodyLimitBytes` are accepted by `PATCH /internal/config` but not read by `app.ts`, which uses env values at registration. Only `jwtEdgeVerify`, `upstreamTimeoutMs`, `cbFailureThreshold`, `cbRecoveryMs` take effect, and the breaker thresholds apply only to breakers created after the change. `POLICY_ENFORCE` is read once at import. | stub | `services/gateway-service/src/runtime-config.ts`, `services/gateway-service/src/app.ts`, `services/gateway-service/src/policy-check.ts` |
| Stale comment: `jwt-edge.ts` header says verified claims "are NOT passed as trusted headers", while the code sets `x-tenant-id` and `x-actor-id` from them. | doc drift | `services/gateway-service/src/jwt-edge.ts` |
| Alias handling: `meetings` unmapped while `meeting` maps to `meeting`; module key `contracts` vs route `contract-documents` mapped to `legal`. Consistency of aliases is by hand. | partial | `services/gateway-service/src/module-guard.ts` |
| Legacy source never runs split HRMS keys, so `careers` and HRMS sub-routes are gated by coarse `hrms` or ungated. | by design | `services/gateway-service/src/module-guard.ts` (`decide`) |
| `ecosystem.config.js` port sync with the registry is manual ("Keep ecosystem.config.js in sync"). | open | `services/gateway-service/src/registry.ts` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Throughput and latency targets for the gateway are not in source. | Platform/Gateway | open |
| 2 | Quota plugin (`quotaCheckPlugin`) denial codes and tenant-service quota source not read. | Platform/Gateway | open |
| 3 | Role of `src/msme-modules.ts` not read. | Platform/Gateway | open |
| 4 | Production replica count and whether invalidation reaches every gateway instance. | Platform/Ops | open |
| 5 | Whether the 13 uncatalogued routes are intentional platform routes or missing module keys (needs owner decision per route). | Platform/Gateway with Admin | open |
| 6 | Rate-limit 429 response body shape is delegated to `@fastify/rate-limit`; not verified. | Platform/Gateway | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft |
