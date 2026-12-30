---
title: "CivitasOne API Reference (Consolidated Index)"
doc_type: reference
status: approved
owner: Platform Docs
segments: []
version: 0.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - services/gateway-service/src/registry.ts
  - docs/specs/gateway/FRS.md
  - docs/specs/identity/FRS.md
  - docs/STANDARDS.md
  - docs/API-GUIDE.md
  - docs/api/openapi.yaml
  - docs/specs/*/FRS.md (API surface sections)
---

# CivitasOne API Reference (Consolidated Index)

## Purpose

This is the single entry point for the CivitasOne HTTP API. It states the conventions that apply to every endpoint (base URL, authentication, async writes, errors, pagination, idempotency, rate limits) and indexes each domain by its gateway prefix, purpose and key route families, with a pointer to the functional requirements spec (FRS) that holds the detail. It is written for integrators, front-end engineers and reviewers.

## Scope

In scope: the public gateway surface under `/api/*` and the route families documented in the "API surface" section of each FRS under `docs/specs/`. Out of scope: per-field request and response schemas (see the FRS and `docs/api/openapi.yaml`), service-to-service `internal` routes (blocked at the gateway), and how-to or tutorial material (see `docs/API-GUIDE.md`).

## Overview

Clients call one origin, the API gateway. The gateway authenticates the request, picks an upstream service by longest matching prefix in `SERVICE_ROUTES`, checks tenant module entitlement, and proxies. Each service owns its routes. This document does not repeat every endpoint: route families below are summarised from the FRS API-surface tables, and no route is stated that those tables or the registry do not show. Where a route's full public path cannot be confirmed it is marked "⚠ ASSUMPTION — verify".

Related sources of detail:

| Need | Where |
|---|---|
| Behaviour, rules, acceptance criteria per domain | `docs/specs/<domain>/FRS.md` |
| Walk-through, worked examples, webhooks | `docs/API-GUIDE.md` |
| Machine-readable spec (static-scanned, no schemas) | `docs/api/openapi.yaml` (see section 6) |
| Binding API conventions | `docs/STANDARDS.md` |

## 1. Conventions

### 1.1 Base URL and routing

- All public calls go through the gateway under `/api/`. The registry holds 100 route entries (`services/gateway-service/src/registry.ts`). Most are versioned `/api/v1/<prefix>`; legacy unversioned prefixes exist for `identity`, `policy`, `audit` and `notification`.
- Resolution: routes are sorted by prefix length, longest first; a route matches when the path equals the prefix or starts with `prefix/` (FR-GW-004). No match returns 404 `NOT_FOUND`.
- The upstream path is `upstreamPath` if the registry sets one, otherwise the prefix minus `/api`. Example: `/api/v1/asset/...` is forwarded to the asset service as `/v1/assets/...`.
- Host and port of the gateway are deployment-specific. ⚠ ASSUMPTION — verify the public base URL per environment.
- Paths containing `/internal/` as a segment are blocked with 403 `FORBIDDEN` (FR-GW-005). Malformed, encoded or over-long paths get 400 `BAD_REQUEST` (FR-GW-001).
- Allowed request content types: `application/json`, `text/plain`, `multipart/form-data`; `application/x-www-form-urlencoded` only under billing and telephony webhook prefixes; others get 415 `UNSUPPORTED_MEDIA_TYPE` (FR-GW-002).

### 1.2 Authentication and tenancy

- Send `Authorization: Bearer <access token>`. Tokens are Keycloak-issued JWTs; production accepts RS256 only (identity FRS, BRL-IDN-003). Server-side API-key authentication also satisfies the gate (FR-GW-006).
- The tenant comes from the signed `tid` claim. A client-supplied `x-tenant-id` is not trusted for an RS256 token; in enforce mode the gateway overwrites or deletes `x-tenant-id` and `x-actor-id` from the verified token (BRL-IDN-001, BRL-IDN-002). Do not rely on sending these headers.
- Missing credentials return 401 `UNAUTHENTICATED`; a token that fails edge verification returns 401 `TOKEN_INVALID`.
- Public routes need no token: prefixes `/api/identity/*` and `/api/v1/careers/*`, webhook routes (provider signature checked upstream), and exact verification routes (fire NOC, shop permit, trade licence, meeting-minutes verify). The device heartbeat `POST /api/v1/visitor/devices/heartbeat` uses a `Bearer device_...` token. The authoritative list is `packages/types/src/gatewayPublic.ts`.
- Optional ABAC check on writes (`POLICY_ENFORCE`): 403 `POLICY_DENIED` or 503 `POLICY_UNAVAILABLE` (FR-GW-008). Off by default.
- Module entitlement: a tenant that lacks the module receives 403 `MODULE_DISABLED`; an admin-service outage in enforce mode gives 503 `MODULE_GUARD_UNAVAILABLE` with `retry-after: 5` (FR-GW-007). Platform routes (tenant, identity, admin and similar) are never module-gated.
- Roles and per-route permissions are defined per domain in each FRS "Actors & permissions" section.

### 1.3 Commands and queries (async writes)

- Queries are `GET` and must not mutate. Commands are `POST`, `PUT`, `PATCH`, `DELETE`: the service validates the request, publishes a command, and answers **202 Accepted**; a worker applies it later (STANDARDS section on the CQRS surface; identity FRS).
- Standard 202 body per `docs/STANDARDS.md`: `{ id, status: "accepted", correlationId }`. `docs/API-GUIDE.md` section 3.1 shows `{ commandId, correlationId, status }` instead. ⚠ ASSUMPTION — verify which shape each service emits (see Gaps).
- Reads are eventually consistent: a `GET` right after a 202 may not show the change. Use the returned id or `correlationId` to confirm, and watch for the completion event or webhook.
- There is no verified generic "task_id" polling endpoint. The only command-status route seen in the FRS is `GET /v1/smarttransfer/commands/:commandId` (smarttransfer FRS). ⚠ ASSUMPTION — verify whether other services expose command status.

### 1.4 Error shape

Target envelope (`docs/STANDARDS.md`):

```json
{ "code": "VALIDATION_FAILED", "message": "human readable", "detail": "optional",
  "correlationId": "cor_...", "retryable": false,
  "fieldErrors": [{ "field": "amount", "message": "must be > 0" }] }
```

Canonical codes: `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `VALIDATION_FAILED` 400/422, `CONFLICT` 409, `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429, `INTERNAL` 500 (retryable).

Gateway-originated codes (FR-GW-001 to FR-GW-010): `BAD_REQUEST` 400, `TOKEN_INVALID` 401, `MODULE_DISABLED` 403, `POLICY_DENIED` 403, `UNSUPPORTED_MEDIA_TYPE` 415, `SERVICE_UNAVAILABLE` 503 (circuit open), `UPSTREAM_ERROR` (upstream 5xx; body not passed through), `BAD_GATEWAY` 502, `GATEWAY_TIMEOUT` 504 (default upstream timeout 15000 ms). Upstream 4xx responses pass through unchanged.

### 1.5 Pagination

List responses use `{ data, pagination: { cursor, hasMore, total?, pageSize } }`. In practice most list queries take `limit` and `offset` (default 50, max 500); cursor paging exists on a subset and is the target for new endpoints (`docs/STANDARDS.md`; `docs/API-GUIDE.md` section 3.2).

### 1.6 Idempotency

Every command accepts an idempotency key (defaults to the new resource id); duplicates are de-duplicated by the consumer (`docs/STANDARDS.md`). The gateway forwards the `x-idempotency-key` header (FR-GW-009). Send a stable key on retried writes.

### 1.7 Correlation and forwarded headers

The gateway forwards only an allow-list: `authorization, content-type, accept, x-correlation-id, x-device-id, x-device-trust-token, x-step-up-token, x-tenant-id, x-actor-id, x-idempotency-key, x-queued-at`. `x-correlation-id` defaults to the request id. Internal-secret headers are stripped (FR-GW-009).

### 1.8 Rate limits

Defaults (FR-GW-010; counters in Redis when configured, else per process):

| Tier | Default | Notes |
|---|---|---|
| Global | 1000 per minute | `GATEWAY_RATE_LIMIT_MAX` |
| Per tenant | 1000 per window | verified tenant only |
| Per user | 200 per window | falls back to tenant plus IP, or IP |
| `/api/identity/*` | 10 per minute | keyed by body username or IP |

On excess the response is 429. `docs/API-GUIDE.md` section 4 describes `X-RateLimit-*` and `Retry-After` headers; FR-GW-010 does not verify the 429 body or headers. ⚠ ASSUMPTION — verify header names before clients depend on them.

### 1.9 Gateway-local and operations routes

| Route | Purpose | Source |
|---|---|---|
| `GET /api/v1/search`, `GET /api/v1/config/screens` | Gateway-local search and screen manifest | gateway FRS API surface |
| `GET/POST /api/v1/gateway/catalogue[...]` | API catalogue (only when `DATABASE_URL` is set) | gateway FRS |
| `/health`, `/ready`, `/metrics` | Liveness, readiness, metrics | gateway FRS |
| `/internal/config`, `/internal/module-cache/invalidate`, `/ops/*` | Operator-only (internal secret or `platform_admin`); not for clients | gateway FRS |

## 2. Domain index

Port is the default local upstream from `registry.ts` (override per service with `GATEWAY_<NAME>_URL`). "Route families" are summarised from each FRS API-surface table; many FRS tables list paths relative to the service prefix, so the full public path is `<gateway prefix>` plus the listed path (⚠ ASSUMPTION — verify per domain). Detail lives in the FRS.

### 2.1 Platform and access

| # | Domain | Gateway prefix(es) | Port | Purpose | Key route families | FRS |
|---|---|---|---|---|---|---|
| 1 | API gateway | `/api/*` (proxy), `/api/v1/search`, `/api/v1/config/screens`, `/api/v1/gateway/catalogue` | n/a | Edge auth, routing, module guard, rate limit | Proxy, public verification routes, ops routes | `docs/specs/gateway/FRS.md` |
| 2 | Identity and access | `/api/identity`, `/api/v1/identity`, `/api/v1/admin/users`, `/api/v1/admin/operators`, `/api/v1/sync`, `/api/v1/devices` | 3001 | Users, roles, sessions, MFA, WebAuthn, SAML, SCIM | `/identity/users` (+ roles, bulk, password-setup, status), `/identity/rbac/*`, `/identity/sessions`, MFA, `/v1/identity/webauthn/*`, `/v1/identity/saml/*`, `/v1/identity/scim/*`, `/identity/scim-tokens` | `docs/specs/identity/FRS.md` |
| 3 | Policy (ABAC) | `/api/policy`, `/api/v1/policy` | 3003 | Attribute-based access evaluation | Evaluate endpoint used by the gateway (`/v1/policy/abac/evaluate`); no dedicated FRS in `docs/specs/` | ⚠ ASSUMPTION — verify; see admin FRS |
| 4 | Audit trail | `/api/audit`, `/api/v1/audit` | 3004 | Immutable audit events, export, verification | `/v1/audit/events` (list, count, summary, export, by id, reveal), `/v1/audit/entities/:type/:id`, `/v1/audit/exports` (+ download, verify) | `docs/specs/audit/FRS.md` |
| 5 | Tenant management | `/api/v1/tenants`, `/tenant`, `/plans`, `/subscriptions`, `/quotas`, `/settings`, `/org`, `/code-lists`, `/positions`, `/data-governance`, `/consent` | 3002 | Tenants, plans, subscriptions, quotas, org structure, consent | `/v1/tenants[/:id]` (+ isolation, suspend), `/v1/tenant/onboard`, `/v1/plans`, `/v1/subscriptions` (+ upgrade) | `docs/specs/tenant/FRS.md` |
| 6 | Admin and composition | `/api/v1/admin` | 3022 | Tenant administration, module composition, enforcement mode | `/v1/admin/tenants` (+ approval-policy, lifecycle-requests, suspend, edition), `/v1/admin/composition/*` (registry, onboard, apply-plan, modules enable/disable, plan-applications, enforcement-mode), `/v1/admin/tenant/modules` | `docs/specs/admin/FRS.md` |
| 7 | Billing | `/api/v1/billing` | 3023 | Plans, subscriptions, usage, invoices, payments, e-invoice | `/v1/billing/{plans,subscriptions,usage,invoices,payments,settings}`, `/checkout`, `/webhooks/{razorpay,payu,ccavenue}`, `/invoices/:id/generate-irn` | `docs/specs/billing/FRS.md` |
| 8 | Notification | `/api/notification` (legacy), `/api/v1/notification`, `/api/v1/segments`, `/api/v1/templates` | 3006 | Multi-channel send, templates, campaigns, preferences | `/notifications/send`, `/deliveries`, `/templates`, `/channels`, `/alert-rules`, `/campaigns`, `/stream`; `/v1/notification/{push,in-app,bounces,suppressions}`, `/v1/dnd` | `docs/specs/notification/FRS.md` |
| 9 | Install, plugins, themes | `/api/v1/install`, `/api/v1/plugins`, `/api/v1/themes` | 3005, 3017, 3018 | Installer, plugin and theme management | No FRS API surface found. ⚠ ASSUMPTION — verify (install is referenced from the tenant FRS only) | none |
| 10 | Queue | `/api/v1/queue` | 3030 | Queue service (forwarded to `/v1/queue`) | No FRS found | none |
| 11 | Location and jurisdiction | `/api/v1/locations`, `/geofences`, `/jurisdictions`, `/hierarchy`, `/pincodes` | 4012 | Geography, geofences, jurisdiction hierarchy | No FRS found | none |
| 12 | Metadata | `/api/v1/metadata` | 3039 | Metadata service | No FRS found. Uncatalogued (see 3) | none |

### 2.2 Workflow, documents, knowledge, analytics

| # | Domain | Gateway prefix(es) | Port | Purpose | Key route families | FRS |
|---|---|---|---|---|---|---|
| 13 | Workflow engine | `/api/v1/workflow` | 3029 | Approval routing, tasks, definitions, case registry | `/instances`, `/tasks` (+ claim, assign, forward, complete), `/inbox`, `/definitions`, `/designer/*`, `/delegations`, `/authority/*`, `/committee-decisions`, `/sla/*`, `/cases` | `docs/specs/workflow/FRS.md` |
| 14 | Document management | `/api/v1/documents`, `/api/v1/eoffice` (to `/v1/documents`) | 3049 | Files, folders, shares, dak, bulk scan | `/v1/documents/{files,folders,search,daks,bulk-scan/*}`, shares | `docs/specs/document/FRS.md` |
| 15 | Knowledge base | `/api/v1/knowledge` | 3028 | Articles, categories, policies, retention, assistant | `/documents`, `/articles`, `/categories`, `/search`, `/shares`, `/retention-policies`, `/policies`, `/faqs`, `/assistant/*` | `docs/specs/knowledge/FRS.md` |
| 16 | Analytics | `/api/v1/analytics` | 3031 | Queries, dashboards, KPIs, exports, activation funnel | `/v1/analytics/{catalog,queries,scheduled,exports,dashboards,saved-metrics,kpis,stream,activation/*}` | `docs/specs/analytics/FRS.md` |
| 17 | Reporting | `/api/v1/reports` | 3016 | Report jobs, templates, scheduled reports, MIS | `/v1/reports/{jobs,templates,scheduled,kpis,mis,dashboards,executive-summary}` | `docs/specs/report/FRS.md` |
| 18 | AI services | `/api/v1/ai`, `/api/v1/ml` | 3041, 3032 | Chat, copilot, agents, guardrails; ML models and prediction | `/v1/ai/{chat,copilot,agents,orchestrations,authoring,guardrails,tools,governance}`, `/v1/ml/{predict,models,experiments}` | `docs/specs/ai-services/FRS.md` |

### 2.3 Customer, citizen and engagement

| # | Domain | Gateway prefix(es) | Port | Purpose | Key route families | FRS |
|---|---|---|---|---|---|---|
| 19 | CRM and citizen engagement | `/api/v1/crm`, `/api/v1/citizen` | 3024, 3020 | Leads, grievances, RTI, service requests, appeals, feedback | `/v1/crm/{leads,grievances,service-requests,rti,citizen-feedback,assignment-rules}`, `/v1/citizen/{grievances,requests,appeals,alerts,notices,surveys}`, public `/v1/crm/public/leads/:formKey` | `docs/specs/crm/FRS.md` |
| 20 | Customer data and engagement | `/api/v1/cdp`, `/loyalty`, `/recommendations`, `/journeys` | 3047, 3048, 3040, 3045 | Profiles, events, segments, DSAR, loyalty, next-best-action | `/v1/cdp/{profiles,events,resolve,segments,dsar,steward}`, `/v1/loyalty/{enrol,accrue,redeem,programs}`, `/v1/recommendations/*`; journeys not shown in the FRS API surface (⚠ ASSUMPTION — verify) | `docs/specs/engagement-platform/FRS.md` |
| 21 | Product and service catalogue | `/api/v1/catalogue` | 3044 | Products, versions, rates, eligibility, bundles | `/products` (+ versions, lifecycle, regulatory, availability), `/rates`, `/eligibility/rules`, `/bundles` | `docs/specs/catalogue/FRS.md` |
| 22 | Helpdesk and telephony | `/api/v1/helpdesk`, `/api/v1/telephony` | 3027, 3026 | Helpdesk tickets; telephony webhooks | Webhook prefix `/api/v1/telephony/webhooks/*` (raw body); no dedicated FRS (referenced from CRM and workflow FRS). ⚠ ASSUMPTION — verify | none |
| 23 | Field service | `/api/v1/field` | 3046 | Field tasks, visits, routes, agents | `/v1/field/{tasks,agents,visits,routes,dashboard/kpis}` | `docs/specs/field/FRS.md` |
| 24 | Visitor management | `/api/v1/visitor` | 3035 | Visit requests, passes, check-in, blacklist, evacuation | `/visit-requests`, `/passes`, `/check-ins`, `/blacklist`, `/group-visits`, `/recurring-passes`, `/material-passes`, `/evacuation/*`; device heartbeat (public device token) | `docs/specs/visitor/FRS.md` |
| 25 | Meetings | `/api/v1/meeting`, `/api/v1/meetings` | 3033 | Meetings, agenda, minutes, votes, action items | `/v1/meetings[/:id]` (+ transition, committees, agenda, participants, attendance, minutes, decisions, votes, action-items, calendar, vc, documents); public `POST /minutes/verify` | `docs/specs/meetings/FRS.md` |

### 2.4 Finance, procurement and assets

| # | Domain | Gateway prefix(es) | Port | Purpose | Key route families | FRS |
|---|---|---|---|---|---|---|
| 26 | Finance | `/api/v1/finance` | 3007 | Sanctions, budgets, bills, payments, journals, statements, period close, TDS/GST/PFMS | `/v1/finance/{sanctions,budgets,budget-allocations,bills,payments,journals,statements,periods,year-end,challans,deposits,vendor-tds,gst,pfms}` | `docs/specs/finance/FRS.md` |
| 27 | Procurement | `/api/v1/procurement` | 3008 | Indents, plans, tenders, RFQs, POs, GRNs, three-way match, vendors | `/indents`, `/plans`, `/tenders`, `/rfqs`, `/pos`, `/grns`, `/three-way-match`, `/emd`, `/vendors`, `/gem/*` | `docs/specs/procurement/FRS.md` |
| 28 | Contracts | `/api/v1/contract`, `/api/v1/contract/documents` (routed to legal) | 3009, 3021 | Contract lifecycle, clauses, templates, e-sign, obligations, renewals | `/contracts` (+ approve, activate, amend, milestones, bonds), `/clauses`, `/templates`, `/esign`, `/obligations`, `/renewals`, `/rate-contracts` | `docs/specs/contracts/FRS.md` |
| 29 | Inventory and stores | `/api/v1/inventory`, `/api/v1/stock` | 3025, 3011 | Stock movements, balances, cycle counts, SRN, batches | `/v1/inventory/{receipts,issues,transfers,adjustments,balances,ledger,cycle-counts,items,reservations,srn,batches}`. `stock` prefix: ⚠ ASSUMPTION — verify it maps to this FRS | `docs/specs/inventory/FRS.md` |
| 30 | Fixed assets | `/api/v1/asset`, `/api/v1/assets` | 3015 | Asset register, depreciation, transfer, disposal, verification | `/v1/assets/{categories,assets,depreciation,verifications,condemnation-surveys,auctions}` | `docs/specs/assets/FRS.md` |
| 31 | Grants | `/api/v1/grants`, `/api/v1/grant` | 3019 | Schemes, applications, installments, utilisation certificates | `/v1/grants/{schemes,applications,grants,installments,disbursements,utilization-certs,beneficiaries}` | `docs/specs/grant/FRS.md` |
| 32 | Refunds | `/api/v1/refund` | 3077 | Refund requests, processing, disbursement | `/v1/refund/{requests,processing,disbursements}` | `docs/specs/refund/FRS.md` |
| 33 | Revenue | `/api/v1/revenue` | 3038 | Revenue service | No FRS found (referenced from billing, finance, refund FRS). Uncatalogued (see 3) | none |

### 2.5 Works, projects, legal, establishment, inspection

| # | Domain | Gateway prefix(es) | Port | Purpose | Key route families | FRS |
|---|---|---|---|---|---|---|
| 34 | Projects and schemes | `/api/v1/project`, `/api/v1/projects` | 3014 | Schemes, projects, tasks, milestones, progress, DPR | `/v1/projects/{schemes,fund-releases,uc-statements}`, `/v1/projects/:id/{tasks,milestones,members,dpr,geo-tags}` | `docs/specs/project/FRS.md` |
| 35 | Works | `/api/v1/works` | 3036 | Works proposals, AA/TS approvals, BOQ, tenders, execution | `/proposals`, `/approvals/{aa,ts}`, `/boq`, `/tenders`, `/execution/*`, `/closure` | `docs/specs/works/FRS.md` |
| 36 | Legal and litigation | `/api/v1/legal`, `/api/v1/court`, `/api/v1/courts` | 3021, 3034 | Cases, hearings, orders, notices, opinions, documents | `/v1/legal/{cases,case-types,hearings,notices,contract-reviews,opinions,limitations,documents}`; `court`/`courts` ⚠ ASSUMPTION — verify mapping to legal FRS | `docs/specs/legal/FRS.md` |
| 37 | Establishment and eOffice | `/api/v1/estab`, `/api/v1/establishment` | 3010 | e-files, notings, dak, DFA, committees, quarters, vehicles, booking | `/files`, `/inward`, `/dispatch`, `/dfa`, `/approval-rules`, `/committees`, `/esign/*`, `/quarters`, `/booking/*` | `docs/specs/estab/FRS.md` |
| 38 | Inspection | `/api/v1/inspection` | 3037 | Entities, risk, plans, checklists, findings, CAPA, licences | `/entities`, `/risk/*`, `/plans`, `/checklists/*`, `/inspections`, `/findings`, `/capa`, `/enforcement/*`, `/licences`, `/sync/*`, `/evidence/*` | `docs/specs/inspection/FRS.md` |

### 2.6 People

| # | Domain | Gateway prefix(es) | Port | Purpose | Key route families | FRS |
|---|---|---|---|---|---|---|
| 39 | HRMS and payroll | `/api/v1/hrms`, `/api/v1/hr` (to `/v1/hrms`), `/api/v1/careers`, `/api/v1/payroll` | 3012, 3013 | Employees, recruitment, leave, attendance, service book, payroll runs | `/v1/hrms/{employees,requisitions,applications,offers,lifecycle,service-book,attendance,leave-applications,pay-matrix}`, `/v1/payroll/runs` (+ approve, disburse); public `POST /api/v1/careers/resume` | `docs/specs/hrms/FRS.md` |
| 40 | SmartTransfer | `/api/v1/smarttransfer` | 3086 | Employee transfer cycles | `/v1/smarttransfer/cycles`, `/commands/:commandId` | `docs/specs/smarttransfer/FRS.md` |

### 2.7 Municipal and ULB citizen services

Covered by one consolidated FRS (`docs/specs/municipal-services/FRS.md`) plus the vendor FRS. The FRS API-surface table shows the trade licence family in detail; the other prefixes below are routed by the gateway but their route families are not confirmed here. ⚠ ASSUMPTION — verify each against the consolidated FRS.

| # | Domain | Gateway prefix | Port | Notes |
|---|---|---|---|---|
| 41 | Trade licences | `/api/v1/trade` | 3070 | `/v1/trade/{applications,approvals,licences,renewals}`; public `GET /v1/trade/licences/verify?code=` |
| 42 | Street vendors | `/api/v1/vendor` | 3074 | `/v1/vendor/{registrations,committee,licences}` (own FRS `docs/specs/vendor/FRS.md`) |
| 43 | Shops and permits | `/api/v1/shop` | 3060 | Public `GET /permits/verify` |
| 44 | Fire NOC | `/api/v1/fire` | 3072 | Public `GET /nocs/verify` |
| 45 | Other ULB services | `/api/v1/building` (3071), `/advertisement` (3073), `/roadcut` (3075), `/event` (3076), `/sewerage` (3078), `/swm` (3079), `/drainage` (3080), `/parks` (3081), `/animal` (3082), `/crematorium` (3083), `/parking` (3084), `/market` (3085) | see list | One prefix per service; grouped here because the consolidated FRS covers them together |

Domains indexed: 45 domain rows indexing the gateway's approximately 100 route entries (the 12 prefixes in row 45 and the platform prefixes in row 5 count as one domain each).

## 3. API governance note: uncatalogued routes

Thirteen registry names are in neither `ROUTE_TO_MODULE` nor `PLATFORM_ROUTES` (gateway FRS BRL-GW-010 and Gaps). They are ungated in `off` and `shadow` mode and are denied with 403 for every tenant in `enforce` mode (the FRS states 403; ⚠ ASSUMPTION — verify the error code). Owner decision is open per route (gateway FRS open question 5).

| Registry name | Prefix | Domain row | Note from FRS |
|---|---|---|---|
| `admin-operators` | `/api/v1/admin/operators` | 2 | Looks like a platform alias |
| `ai` | `/api/v1/ai` | 18 | Module key missing |
| `careers` | `/api/v1/careers` | 39 | Public prefix; HRMS-split in composition source |
| `catalogue` | `/api/v1/catalogue` | 21 | Module key missing |
| `cdp` | `/api/v1/cdp` | 20 | Module key missing |
| `identity-v1` | `/api/v1/identity` | 2 | Looks like a platform alias |
| `journeys` | `/api/v1/journeys` | 20 | Module key missing |
| `loyalty` | `/api/v1/loyalty` | 20 | Module key missing |
| `meetings` | `/api/v1/meetings` | 25 | Plural alias of mapped `meeting` |
| `metadata` | `/api/v1/metadata` | 12 | Module key missing |
| `recommendations` | `/api/v1/recommendations` | 20 | Module key missing |
| `revenue` | `/api/v1/revenue` | 33 | Module key missing |
| `works` | `/api/v1/works` | 35 | Module key missing |

Recommended governance action: for each name, decide platform route (add to `PLATFORM_ROUTES`) or module route (add a `ROUTE_TO_MODULE` key), then add a registry test that fails on any new uncatalogued name. Source: `docs/specs/gateway/FRS.md`.

## 4. Mapping rules

- Gateway prefix to FRS: by service ownership (table above). Prefix aliases (for example `asset` and `assets`, `meeting` and `meetings`, `hr` and `hrms`) reach the same upstream; prefer the plural or versioned form shown in each FRS.
- FRS paths: unless a path starts with `/api`, it is upstream-relative. The public path is the gateway prefix plus the path.
- Detail precedence: FRS for behaviour and rules; `docs/api/openapi.yaml` for method/path/tag inventory (it carries no request/response schemas); this document for conventions and routing.

## 5. Machine-readable spec

`docs/api/openapi.yaml` (OpenAPI 3.1.0, info version 0.3.0) is the only machine-readable spec in the repo (`docs/api/` contains this one file). It is auto-generated by static route scanning (`scripts/docs/generate-openapi.mjs`): 4221 path keys / 5312 operations across 66 services, listing method, path, tag and generic 4xx responses only. It has 0 requestBody entries and no request/response schemas, so it is not a complete API contract. It declares Bearer auth and the 202 async write model.

`docs/STANDARDS.md` states that OpenAPI is generated from route and zod schemas, served at `/openapi.json`, and that CI fails on drift. ⚠ ASSUMPTION — verify that the committed file is the generated one and that the drift check covers it.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| `openapi.yaml` is broad but shallow | static-scanned: 4221 path keys / 5312 operations across 66 services (method, path, tag and generic 4xx only); 0 requestBody entries and no request/response schemas, so not a complete API contract; the gateway registry lists 100 route entries (a different, prefix-level count) | `docs/api/openapi.yaml` |
| Municipal ULB prefixes (12 services) | no per-route index in this doc; only trade and vendor families are listed in FRS API surface | `docs/specs/municipal-services/FRS.md` |
| Domains without FRS API surface | policy, install, plugin, theme, queue, location, metadata, helpdesk, telephony, revenue, journeys | `services/gateway-service/src/registry.ts` |
| 202 body shape inconsistent | STANDARDS says `{ id, status, correlationId }`; API-GUIDE says `{ commandId, correlationId, status }` | `docs/STANDARDS.md`, `docs/API-GUIDE.md` |
| Error code naming inconsistent | STANDARDS `VALIDATION_FAILED` with `correlationId`/`fieldErrors`; API-GUIDE `VALIDATION_ERROR` with only `code`/`message` | `docs/STANDARDS.md`, `docs/API-GUIDE.md` |
| Rate-limit headers and 429 body unverified | API-GUIDE documents `X-RateLimit-*`; gateway FRS does not verify them. API-GUIDE also describes a 3-tier model (global, tenant, route class) while the gateway FRS describes global, tenant, user and identity tiers | `docs/API-GUIDE.md`, `docs/specs/gateway/FRS.md` |
| 13 uncatalogued routes | open owner decision | section 3 |
| No generic command-status endpoint | only smarttransfer shows one | `docs/specs/smarttransfer/FRS.md` |
| Two spec folders have no FRS | `estab-inv-int-go-live` and `zero-training-ux-uplift` hold design, requirements and tasks only; no API surface | `docs/specs/` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Public gateway base URL per environment is not documented in the sources read | Platform | open |
| 2 | Which 202 body each service returns (`id` or `commandId`) | Platform / service owners | open |
| 3 | Whether `stock`, `court`, `courts` map to the inventory and legal FRS | Domain owners | open |
| 4 | Whether the 13 uncatalogued routes are platform or module routes | Platform/Gateway with Admin | open |
| 5 | Rate-limit response headers and 429 body | Gateway | open |
| 6 | Whether `openapi.yaml` is generated and drift-checked in CI | Platform | open |
| 7 | Full public paths for FRS tables that list upstream-relative paths | Domain owners | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial consolidated API reference |
