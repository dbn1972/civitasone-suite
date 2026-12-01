---
title: "Knowledge Base - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Knowledge domain
segments: []   # ⚠ ASSUMPTION — verify: no per-segment branching was found in knowledge-service; treated as segment-agnostic
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/knowledge-service/src/app.ts
  - services/knowledge-service/src/topics.ts
  - services/knowledge-service/src/worker.ts
  - services/knowledge-service/src/modules/documents/ (routes, clearance, validators, queries, consumer)
  - services/knowledge-service/src/modules/policies/ (domain, routes, validators, commands, schema)
  - services/knowledge-service/src/modules/versions/ (commands, consumer, schema)
  - services/knowledge-service/src/modules/categories/ (routes, schema)
  - services/knowledge-service/src/modules/search/ (routes, repo, global-consumer)
  - services/knowledge-service/src/modules/sharing/ (routes, validators, schema)
  - services/knowledge-service/src/modules/retention/ (routes, validators, consumer)
  - services/knowledge-service/src/modules/assistant/ (routes, commands, domain, retention, schema)
  - services/knowledge-service/src/modules/ai/ (routes, prompt-limiter)
  - services/knowledge-service/migrations/ (0001-0019 listed; schema read from Drizzle schema.ts files)
  - services/knowledge-service/tests/ (file names only)
  - services/knowledge-service/.env.example
  - services/gateway-service/src/registry.ts
  - docs/runbooks/knowledge.md
  - docs/gap-ledger/knowledge.md
  - docs/SERVICES.md
---

# Knowledge Base - Functional Requirements Specification

## Purpose

This document specifies what the Knowledge domain does today. It is for product owners, QA, auditors and the Knowledge domain team. Behaviour claims cite code. Anything not built, or not wired to a live caller, is listed under Gaps and is not described as a feature.

## Scope

In scope: `services/knowledge-service` (port 3028, database `civitas_knowledge`; `services/knowledge-service/.env.example`, `docs/SERVICES.md`). Nine route modules are registered in `services/knowledge-service/src/app.ts`: documents, categories, retention, search, versions, sharing, ai, policies, assistant (FAQs, guided flows, virtual assistant).

Out of scope: `services/document-service` is a separate service (modules `bulk-scan`, `files`, `folders`, `sharing`, `workflow` under `services/document-service/src/modules/`). It is not specified here. ⚠ ASSUMPTION — verify: the boundary between a "knowledge document" (metadata row) and a document-service file.

Segments: none branched in code. See Segment variations.

## Module overview

knowledge-service is the organisation's institutional-memory store: a document/article catalogue with access levels and maker-checker publishing, a category tree, version history, a governed policy/SOP/circular lifecycle with employee acknowledgement, retention-policy records, search, sharing records, and a FAQ-driven virtual assistant with escalation to helpdesk (`docs/runbooks/knowledge.md` Purpose).

Gateway route: `/api/v1/knowledge` to the service (`services/gateway-service/src/registry.ts:78`). Most write paths follow the platform pattern: the route validates, publishes a command, and returns 202 Accepted; a worker consumer persists in one transaction with an outbox event and an audit event (`modules/documents/consumer.ts`, `src/worker.ts`). The policies module is the exception: it writes synchronously and enqueues events in the same transaction (`modules/policies/commands.ts`).

Governing BRD: ⚠ ASSUMPTION — verify. No Knowledge-specific BRD was found under `docs/`; requirements below are derived from code and the gap ledger.

## Actors & permissions

Roles are checked with `requireRole` in each `routes.ts`. Three roles exist for this service.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `knowledge_user` | Create documents at `public`/`internal`; read documents at `public`/`internal`; search; manage categories, versions, shares, retention policies (route-level role check only); create and submit policies; acknowledge policies; ask the assistant; use AI endpoints | Publish/archive documents; approve/reject/publish/supersede/withdraw policies; create FAQs/guided flows; read `restricted`/`confidential` documents; see unpublished policies of others | `modules/documents/routes.ts:18-20`, `modules/documents/clearance.ts`, `modules/policies/routes.ts:26-33`, `modules/assistant/routes.ts:20-21` |
| `knowledge_admin` | Everything above, plus all access levels, publish/unpublish and archive documents, policy approval lifecycle, acknowledgement reports, FAQ/guided-flow authoring, assistant metrics | Publish a document or approve a policy they authored (maker-checker) | `modules/documents/routes.ts:20-22,159-190`, `modules/policies/domain.ts` (`assertApproverDistinct`), `modules/assistant/routes.ts:125-132` |
| `super_admin` | Same as `knowledge_admin` | Same maker-checker limit | `modules/documents/clearance.ts` (`CLEARANCE_ALL_ROLES`) |

Tenant isolation: every query is tenant-scoped; an RLS tenant GUC is set per request (`src/app.ts`, `createTenantTxHook`) and per consumer message (`src/worker.ts`). Rate limit is 300 requests/min per actor (`src/app.ts`).

## Functional behaviours

### FR-KNW-001: Create a document

- **Trigger / precondition:** Caller has a knowledge role. Body: `title` (1-200, trimmed), optional `category` (max 64), `accessLevel` in `public|internal|restricted|confidential`, default `internal`.
- **Main flow:**
  1. `POST /v1/knowledge/documents` rejects an `accessLevel` above the caller's clearance with 403.
  2. If a live document with the same title exists in the tenant, return 409 `DUPLICATE_TITLE`. The response carries `existingDocumentId` only when the caller can see that document.
  3. Otherwise publish `knowledge.document.create` and return 202 with an id.
  4. The consumer inserts the row (version 1), and emits `knowledge.document.created` plus an audit event in one transaction. A race-losing duplicate is dropped and audited as `rejected / DUPLICATE_TITLE`.
- **Alternate / error flows:** 400 `VALIDATION_FAILED` with field errors; 403 `FORBIDDEN`.
- **Postcondition:** A document exists, not yet in the search engine until indexed. ⚠ ASSUMPTION — verify: initial status is `draft` (schema default in `modules/documents/schema.ts`; the command payload sets `status`, see `modules/documents/commands.ts`).
- **Source (path):** `modules/documents/routes.ts:31-58`, `modules/documents/consumer.ts`, `modules/documents/validators.ts`, migration `0016_documents_unique_title.sql`.

### FR-KNW-002: List, read and summarise documents

- **Main flow:** `GET /v1/knowledge/documents`, `/articles`, `/articles/:id`, `/categories/:id/articles`, `/documents/summary`, `/records` return only documents at access levels the caller is cleared for. The filter is applied in the query, so uncleared documents are absent from the response. A single read of an uncleared document returns 404. Lists are cached per tenant and clearance scope.
- **Source (path):** `modules/documents/routes.ts:60-205`, `modules/documents/clearance.ts`, `modules/documents/queries.ts`; tests `tests/w2-knowledge-clearance-visibility.test.ts`, `tests/w2-knowledge-readpaths-clearance.test.ts`.

### FR-KNW-003: Publish / unpublish a document (maker-checker)

- **Trigger / precondition:** Caller is `knowledge_admin` or `super_admin`.
- **Main flow:** `PATCH /v1/knowledge/articles/:id/publish` with `{published: boolean}` sets status `approved` (publish) or `draft` (unpublish) and writes an audit event in the same transaction.
- **Alternate / error flows:** 403 `MAKER_CHECKER` if the caller authored the document; 404 if missing or uncleared.
- **Source (path):** `modules/documents/routes.ts:159-180`; test `tests/documents-publish-approval.test.ts`.

### FR-KNW-004: Archive a document with a reason

- **Main flow:** `PATCH /v1/knowledge/articles/:id/archive` with `reason` (10-500 chars) sets status `archived`; the reason is stored in the audit event.
- **Alternate / error flows:** 409 `ALREADY_ARCHIVED`; 404.
- **Source (path):** `modules/documents/routes.ts:181-196`, `modules/documents/validators.ts`; test `tests/dec-b27-d6-reject-reason-archive.test.ts`.

### FR-KNW-005: Manage the category tree

- **Main flow:** Create, update, delete and reorder categories (`parentId`, `name`, `slug`, `sortOrder`); read one, its children, and its ancestors.
- **Source (path):** `modules/categories/routes.ts`, `modules/categories/schema.ts`, `modules/categories/consumer.ts`.

### FR-KNW-006: Document version history and restore

- **Main flow:**
  1. `POST /v1/knowledge/documents/:documentId/versions` records a version row with a client-supplied `s3Key`, optional size and change note. The next `versionNo` is computed by the producer and re-checked in the consumer (race fix TX-016).
  2. `POST .../versions/:versionId/restore` creates a new version that copies the restored version's `s3Key`. History is append-only.
  3. Both emit events and audit rows.
- **Source (path):** `modules/versions/commands.ts`, `modules/versions/consumer.ts:22-90`, `modules/versions/schema.ts`; tests `tests/tx-016-version-number-race.test.ts`, `tests/uat-g2-23-29-share-expiry-version.test.ts`.

### FR-KNW-007: Search

- **Main flow:** Three entry points. (a) `GET /v1/knowledge/search` queries the search engine (`@civitasone/search`) with `q`, `category`, `tags`, paging, filtered by clearance. (b) `POST /v1/knowledge/search` runs a title match (`ilike`) over the documents table, limit 1-200. (c) `POST /v1/knowledge/ai/search` is natural-language search, feature-gated (FR-KNW-012). Index, reindex and remove run as commands (`knowledge.search.index|reindex|remove-document`). A cross-module index consumer is active only for tenants listed in the `GLOBAL_SEARCH_TENANTS` flag and drops payloads naming another tenant.
- **Source (path):** `modules/search/routes.ts`, `modules/search/repo.ts:58-68`, `modules/documents/repo.ts:213`, `modules/search/global-consumer.ts:1-12`, `src/reindex-search.ts`; test `tests/w2-knowledge-search-engine-contract.test.ts`.

### FR-KNW-008: Governed policy / SOP / circular lifecycle

- **Trigger / precondition:** Document type `sop|policy|circular`.
- **Main flow:**
  1. Any knowledge role creates a draft (`POST /policies`; `title`, `body` up to 200,000 chars, optional `referenceNo`, `reviewDueDate`).
  2. Author submits (`draft -> under_review`), optionally naming a reviewer.
  3. Approver role approves (`under_review -> approved`) or rejects with a reason of at least 10 characters (back to `draft`).
  4. Approver publishes (`approved -> published`) with optional `effectiveDate`, `reviewDueDate` or `reviewMonths`, `supersedesId` and up to 1000 `notifyUserIds`.
  5. Approver can supersede or withdraw a published policy.
  6. Allowed transitions only: draft to under_review/withdrawn; under_review to approved/draft/withdrawn; approved to published/under_review/withdrawn; published to superseded/withdrawn; superseded and withdrawn are terminal.
- **Alternate / error flows:** 409 `INVALID_TRANSITION` / `INVALID_STATE`; 403 `MAKER_CHECKER` when approver equals author; 404.
- **Postcondition:** Each step emits a `knowledge.policy.*` event and an audit event in the same transaction.
- **Source (path):** `modules/policies/domain.ts`, `modules/policies/routes.ts:114-170`, `modules/policies/commands.ts`, `modules/policies/validators.ts`; tests `tests/policies-lifecycle.test.ts`, `tests/reject-endpoint.test.ts`.

### FR-KNW-009: Policy acknowledgement and review-due tracking

- **Main flow:** `POST /policies/:id/acknowledge` records an acknowledgement (optional `employeeId`, `note` max 500). `POST /policies/:id/acknowledgements/report` takes an expected-employee roster (max 10,000) and returns acknowledged, pending and completion rate. `GET /policies/:id/acknowledgements` and the report are limited to approver roles because who acknowledged is personal data. `GET /policies/review-due` lists published policies whose `reviewDueDate` has passed.
- **Source (path):** `modules/policies/domain.ts` (`acknowledgementRollup`, `isReviewDue`, `computeReviewDueDate`), `modules/policies/routes.ts:65-112`, `modules/policies/schema.ts`.

### FR-KNW-010: Document sharing records

- **Main flow:** `POST /v1/knowledge/shares` with `documentId`, `sharedWith` (user uuid), `permission` `view|edit`, optional `expiresAt`; `DELETE /shares/:id` revokes; list by tenant, by document, or by id. Events `knowledge.share.created|revoked`.
- **Source (path):** `modules/sharing/routes.ts`, `modules/sharing/validators.ts`, `modules/sharing/schema.ts`, `modules/sharing/consumer.ts`.

### FR-KNW-011: Retention policy records

- **Main flow:** Create/update a policy (`name`, optional `categoryId`, `retentionYears` 1-100, `retentionDays`, `action` `archive|destroy`, `notifyBefore`, `reminderMonths` default 3). `POST /retention-policies/:id/apply` queues an apply command. `GET /retention-policies/expiring` and `/retention/due` list expiring items. `GET /records` projects each document's disposal due date from the policy on its category.
- **Source (path):** `modules/retention/validators.ts`, `modules/retention/routes.ts`, `modules/retention/consumer.ts:50-58`, `modules/documents/routes.ts:95-115`. Apply behaviour is limited: see Gaps.

### FR-KNW-012: AI endpoints (feature-gated)

- **Main flow:** `POST /v1/knowledge/ai/prompt|search|summarize|classify`. Prompt, search and summarize return 404 unless `FEATURE_AI_ASSISTANT_ENABLED` is `true`; 503 when the circuit breaker is open. The system prompt is fixed server-side; a client `system` field is ignored. User message max 5000 chars; prompts are rate-limited per actor per minute (`AI_PROMPT_RATE_LIMIT_PER_MIN`). Classify uses the LLM when enabled and a deterministic keyword classifier otherwise. Summarize returns 404 for a document the caller cannot read.
- **Source (path):** `modules/ai/routes.ts:1-60,276-384`, `modules/ai/prompt-limiter.ts`, `modules/ai/classify.ts`; test `tests/v4-b-09-ai-prompt-hardening.test.ts`.

### FR-KNW-013: FAQs, guided flows and the virtual assistant

- **Main flow:** Admin roles create/update/delete FAQs and create/update guided flows; other roles see published items only. `POST /assistant/ask` answers from the knowledge base and records the interaction; the question is PII-redacted (Aadhaar, PAN, phone, email) before storage. `POST /assistant/escalate` stores an escalation with a ticket reference and enqueues `helpdesk.ticket.create` for helpdesk. Interactions expire after 90 days and a worker purge removes them. `GET /assistant/metrics` (admin) reports deflection and escalation rates. Events `knowledge.assistant.answered|escalated`.
- **Source (path):** `modules/assistant/routes.ts`, `modules/assistant/commands.ts:129-194`, `modules/assistant/domain.ts:68-90`, `modules/assistant/retention.ts`, `modules/ai/pii-redact.ts`, `src/worker.ts`.

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-KNW-001 | One live document per title per tenant; a duplicate returns 409 and a new version is only created via the versions endpoint. | `modules/documents/routes.ts:36-52` |
| BRL-KNW-002 | Access levels: `public`, `internal`, `restricted`, `confidential`. Non-admin roles are cleared for `public` and `internal` only. | `modules/documents/clearance.ts` |
| BRL-KNW-003 | A user cannot create a document above their own clearance. | `modules/documents/clearance.ts` (`canSetAccessLevel`) |
| BRL-KNW-004 | The author of a document cannot publish it; the approver of a policy must differ from its author. | `modules/documents/routes.ts:166-169`, `modules/policies/domain.ts` |
| BRL-KNW-005 | Policy status changes follow the transition table; superseded and withdrawn are terminal. | `modules/policies/domain.ts` (`TRANSITIONS`) |
| BRL-KNW-006 | Archive and policy rejection require a reason of at least 10 characters. | `modules/documents/validators.ts`, `modules/policies/validators.ts` |
| BRL-KNW-007 | A policy is "in force" only when published and its effective date is not in the future. | `modules/policies/domain.ts` (`isEffective`) |
| BRL-KNW-008 | Version restore appends a new version; history is never rewritten. | `modules/versions/consumer.ts:61-90` |
| BRL-KNW-009 | Assistant questions are PII-redacted before storage and kept 90 days. | `modules/assistant/commands.ts:129-165`, `modules/assistant/retention.ts:15` |
| BRL-KNW-010 | Non-editors see only published FAQs and guided flows. | `modules/assistant/routes.ts:27-45,72-90` |
| BRL-KNW-011 | Acknowledgement lists are restricted to approver roles (personal data). | `modules/policies/routes.ts:90-105` |

## Data & events

Tables in schema `knowledge` (Drizzle `schema.ts` per module; migrations `0001`-`0019`). All carry `tenant_id`; RLS added in `0003`/`0004`/`0010`.

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `documents` | id, title(200), category(64), status, tags[], access_level, file_type, file_size, author, version | Status check constraint (`0013`); unique live title (`0016`) | `modules/documents/schema.ts` |
| `policy_documents` | doc_type, reference_no, title, body, status, author_id, reviewer_id, approver_id, effective_date, review_due_date, supersedes_id, published_at, reject_reason | Lifecycle table | `modules/policies/schema.ts` |
| `policy_acknowledgements` | policy_id, employee_id, acknowledged_at, note | | `modules/policies/schema.ts` |
| `categories` | parent_id, name, slug, sort_order | Hierarchy | `modules/categories/schema.ts` |
| `document_versions` | document_id, version_no, s3_key, size_bytes, change_note | Append-only | `modules/versions/schema.ts` |
| `document_shares` | document_id, shared_with, permission, expires_at | | `modules/sharing/schema.ts` |
| `retention_policies` | category_id, retention_years, action, notify_before, reminder_months | | `modules/retention/schema.ts` |
| `search_index` | per-document index row | | `modules/search/schema.ts` |
| `faqs`, `guided_flows`, `assistant_interactions` | status, answered, escalated, ticket_ref, expires_at | 90-day expiry (`0017`) | `modules/assistant/schema.ts` |
| Commands | `knowledge.document.create`; `knowledge.category.create/update/delete/reorder`; `knowledge.retention-policy.create/update/apply`; `knowledge.search.index/reindex/remove-document`; `knowledge.version.create/restore`; `knowledge.share.create/revoke` | | `src/topics.ts` |
| Events | `knowledge.document.created`; category, retention-policy, search, version, share events mirroring commands; `knowledge.policy.created/submitted/approved/rejected/published/superseded/withdrawn/acknowledged`; `knowledge.assistant.answered/escalated` | Audit via `audit.event.record` | `src/topics.ts` |
| Outbound command | `helpdesk.ticket.create` | On assistant escalation | `modules/assistant/commands.ts:24` |

## API surface

All paths are under `/v1/knowledge`; all require a knowledge role unless noted.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/documents` | Create document (202) | any knowledge role | `modules/documents/routes.ts:31` |
| GET | `/documents`, `/documents/summary`, `/records`, `/articles`, `/articles/:id`, `/categories/:id/articles` | Clearance-filtered reads | any knowledge role | `modules/documents/routes.ts:60-205` |
| PATCH | `/articles/:id/publish`, `/articles/:id/archive` | Publish / archive | `knowledge_admin`, `super_admin` | `modules/documents/routes.ts:159,181` |
| GET, POST, PUT, DELETE | `/categories`, `/categories/:id`, `/children`, `/ancestors`, `/categories/reorder` | Category tree | any knowledge role | `modules/categories/routes.ts` |
| GET, POST | `/documents/:documentId/versions`, `/:versionId`, `/:versionId/restore` | Versions | any knowledge role | `modules/versions/routes.ts` |
| GET, POST | `/search` (GET and POST) | Engine / title search | any knowledge role | `modules/search/routes.ts`, `modules/documents/routes.ts:128` |
| GET, POST, DELETE | `/shares`, `/shares/document/:documentId`, `/shares/:id` | Share records | any knowledge role | `modules/sharing/routes.ts` |
| GET, POST, PUT | `/retention-policies`, `/expiring`, `/:id`, `/:id/apply`, `/retention/due` | Retention | any knowledge role | `modules/retention/routes.ts` |
| GET, POST | `/policies`, `/review-due`, `/:id`, `/:id/submit`, `/approve`, `/reject`, `/publish`, `/supersede`, `/withdraw`, `/acknowledge`, `/acknowledgements`, `/acknowledgements/report` | Policy lifecycle | approve/reject/publish/supersede/withdraw/reports: admin roles; others: any role | `modules/policies/routes.ts` |
| GET, POST, PUT, DELETE | `/faqs`, `/guided-flows` | FAQ / flow authoring | write: admin roles | `modules/assistant/routes.ts:25-107` |
| POST, GET | `/assistant/ask`, `/assistant/escalate`, `/assistant/metrics` | Assistant | metrics: admin roles | `modules/assistant/routes.ts:110-132` |
| POST | `/ai/prompt`, `/ai/search`, `/ai/summarize`, `/ai/classify` | AI helpers | any knowledge role; flag-gated | `modules/ai/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-KNW-001 | Availability / performance | SLO 99.5% availability, p95 search under 500 ms (stated in the runbook). | `docs/runbooks/knowledge.md` header; ⚠ ASSUMPTION — verify that dashboards measure it |
| NFR-KNW-002 | Security | Tenant isolation by RLS plus app-level tenant filter; request body cap 1 MiB; 300 requests/min per actor. | `tests/rls-isolation.test.ts`; `src/app.ts` |
| NFR-KNW-003 | Security | Clearance filtering applied in the query, not the UI. | `tests/w2-knowledge-clearance-visibility.test.ts` |
| NFR-KNW-004 | Audit | Mutations emit `audit.event.record` in the same transaction as the change. | `modules/documents/consumer.ts`, `modules/policies/commands.ts:41-60` |
| NFR-KNW-005 | Privacy (DPDP) | PII redaction before assistant storage; 90-day purge; acknowledgement data restricted. | `modules/assistant/commands.ts`, `modules/assistant/retention.ts` |
| NFR-KNW-006 | Reliability | Idempotent consumers (`markProcessed`), outbox relay, hourly outbox purge of messages older than 7 days. | `src/worker.ts`, `modules/documents/consumer.ts` |
| NFR-KNW-007 | Freshness | Search index lag alert at over 5 minutes. | `docs/runbooks/knowledge.md` Key dashboards; ⚠ ASSUMPTION — verify the alert exists |
| NFR-KNW-008 | Accessibility / i18n | Not specified in this service. | ⚠ ASSUMPTION — verify in `apps/web` knowledge pages |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | None found in `services/knowledge-service/src` | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-KNW-001 | Given a `knowledge_user`, when they create a document with `accessLevel` `confidential`, then the API returns 403. | FR-KNW-001 |
| AC-KNW-002 | Given a live document titled "X", when another create uses title "X", then the API returns 409 `DUPLICATE_TITLE`. | FR-KNW-001 |
| AC-KNW-003 | Given a `restricted` document, when a `knowledge_user` lists or reads it, then it is absent from lists and a direct read returns 404. | FR-KNW-002 |
| AC-KNW-004 | Given a document authored by an admin, when the same admin publishes it, then the API returns 403 `MAKER_CHECKER`. | FR-KNW-003 |
| AC-KNW-005 | Given a document, when archived with a reason under 10 characters, then the API returns 400; with a valid reason it becomes `archived`, and a second archive returns 409. | FR-KNW-004 |
| AC-KNW-006 | Given a document with versions 1-3, when version 1 is restored, then a version 4 exists with version 1's `s3Key` and versions 1-3 remain. | FR-KNW-006 |
| AC-KNW-007 | Given a draft policy, when approve is called before submit, then the API returns 409 `INVALID_TRANSITION`. | FR-KNW-008 |
| AC-KNW-008 | Given a policy authored by user A, when A approves it, then the API returns 403 `MAKER_CHECKER`. | FR-KNW-008 |
| AC-KNW-009 | Given a published policy and a 10-person roster with 4 acknowledgements, when the report runs, then it shows 4 acknowledged, 6 pending, rate 40. | FR-KNW-009 |
| AC-KNW-010 | Given `FEATURE_AI_ASSISTANT_ENABLED` is not `true`, when `/ai/prompt` is called, then the API returns 404. | FR-KNW-012 |
| AC-KNW-011 | Given an assistant question containing a phone number, when asked, then the stored question has the number redacted. | FR-KNW-013 |
| AC-KNW-012 | Given an interaction older than 90 days, when the worker purge runs, then the row is deleted. | FR-KNW-013 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Retention "apply" does not archive or destroy anything; the consumer only emits `knowledge.retention-policy.applied` and an audit event. No scheduled sweep for documents was found (the only worker timers are outbox purge and assistant purge). | stub | `modules/retention/consumer.ts:50-58`, `src/worker.ts` |
| Runbook says documents under legal hold must not be purged; no legal-hold check exists in source (a search for "legal hold" in the service returned nothing). | missing | `docs/runbooks/knowledge.md` failure modes; `services/knowledge-service/src` |
| Share records are not consulted by any read path. Reads use clearance by role only, so a share does not grant access and `expiresAt` is not enforced. | partial / unwired | `modules/sharing/` (only module referencing `document_shares`) |
| No document update route (edit title/tags/category) and no content upload route; `file_type`, `file_size`, `tags` are never set on create, and a version's `s3Key` is client-supplied. The runbook describes S3/MinIO upload. | missing | `modules/documents/routes.ts`, `modules/documents/validators.ts` |
| Document status `under_review` is accepted in the list response schema but no document route moves a document into it; the document publish flow is draft to approved only. The full lifecycle exists only for policies. | partial | `modules/documents/routes.ts:70-72,164`, `modules/policies/domain.ts` |
| Document `POST /search` is a title substring match; excerpt and relevance score are returned as `undefined`. | partial | `modules/documents/routes.ts:128-143` |
| Version and share routes need only a knowledge role; no per-document ownership check was found. | partial | `modules/versions/routes.ts`, `modules/sharing/routes.ts` |
| `/articles` returns `meta.total` as the page length, not the true total. | partial | `modules/documents/routes.ts:117-125` |
| Policy publish accepts `notifyUserIds`, but no notification command was found in the policies module; delivery is unverified. | unverified | `modules/policies/validators.ts`, `modules/policies/commands.ts` |
| Worker registers consumers for 7 modules only; policies and assistant write synchronously, so they have no worker command path. | by design | `src/worker.ts` |
| Gap ledger: 57 ACTION and 12 BACKEND-VERIFY items at authoring; many later marked closed by W0 as PROVISIONAL. | partial | `docs/gap-ledger/knowledge.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Segment-agnostic: no segment branching was found. | Knowledge domain | open |
| 2 | No Knowledge BRD located; confirm the governing BRD. | Product owner | open |
| 3 | Boundary between knowledge documents and `document-service` files. | Architect | open |
| 4 | Whether SLO and index-lag alerts in the runbook exist as configured. | SRE | open |
| 5 | Accessibility and i18n requirements for the Knowledge screens. | UX lead | open |
| 6 | Intended behaviour of retention apply (archive vs destroy) and legal-hold integration. | Knowledge domain | open |
| 7 | Initial document status on create (`draft` assumed). | Knowledge domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft |
