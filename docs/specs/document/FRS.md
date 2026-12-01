---
title: "Document Management - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Document domain
segments: []   # ⚠ ASSUMPTION — verify: no per-segment branching was found in document-service; treated as segment-agnostic
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/document-service/src/app.ts
  - services/document-service/src/worker.ts
  - services/document-service/src/topics.ts
  - services/document-service/src/shared/ (context, db, licence, rate-limit, scanner-db)
  - services/document-service/src/modules/files/ (routes, commands, consumer, validators, queries, repo, schema, filing-adapter)
  - services/document-service/src/modules/folders/ (routes, validators)
  - services/document-service/src/modules/sharing/ (routes, validators, consumer)
  - services/document-service/src/modules/workflow/ (routes, validators, consumer)
  - services/document-service/src/modules/bulk-scan/ (routes, files-routes, settings-routes, review-routes, links-routes, http, access, state, magic, scan-strict, ports, providers, validators, retention, limits, pipeline, filing)
  - services/document-service/migrations/ (0001-0009)
  - services/document-service/.env.example
  - services/document-service/package.json
  - packages/storage/src/index.ts
  - services/gateway-service/src/registry.ts
  - docs/gap-ledger/documents.md
  - docs/gap-ledger/docs.md
  - docs/specs/knowledge/FRS.md
---

# Document Management - Functional Requirements Specification

## Purpose

This document specifies what the Document domain does today. It is for product owners, QA, auditors and the Document domain team. Behaviour claims cite code. Anything not built, or not wired to a live caller, is listed under Gaps and is not described as a feature.

## Scope

In scope: `services/document-service` (port 3049, database `civitas_document`; `services/document-service/.env.example`). Five route modules are registered in `services/document-service/src/app.ts`: files, folders, workflow (dak / noting / approval), sharing, and bulk-scan (five route files: batches, settings and profiles, review, links, filed-document access).

Out of scope:

- `services/knowledge-service` is a separate service (see "Document vs knowledge boundary"). It is specified in `docs/specs/knowledge/FRS.md`.
- The web screens under `apps/web/src/app/(app)/documents/` (library, inbox, new). They are consumers; only their gap-ledger items are referenced (`docs/gap-ledger/documents.md`).
- Downstream services that receive scan-links (HR, finance, estab). Only the contract from document-service is described.

Segments: none branched in code. See Segment variations.

## Module overview

document-service is the tenant's file store and e-Office workflow engine. It has four capabilities:

1. A folder tree and file registry (metadata, tags, soft delete, search by name).
2. File sharing records (grant and revoke, audited).
3. e-Office workflow: dak (inward correspondence), notings, approvals with segregation of duties.
4. Bulk scan: a presigned-upload, malware-scan, OCR, review, maker-checker filing and retention pipeline that files scanned documents into the same `document.files` table and links them to HR, finance and eOffice records.

Gateway routes: `/api/v1/documents` to `/v1/documents`, and `/api/v1/eoffice` to the same upstream with `upstreamPath /v1/documents` (`services/gateway-service/src/registry.ts:103-104`).

Most write paths follow the platform pattern: the route validates, publishes a command, and returns 202 Accepted; the worker consumer persists in one transaction with an outbox event and an audit event (`modules/files/commands.ts`, `modules/files/consumer.ts`, `worker.ts`). Reads use a cache with per-tenant keys (`modules/files/queries.ts`). Every tenant table has FORCE row-level security keyed on the `app.tenant_id` GUC (`migrations/0002_rls_tenant_isolation.sql`; bulk-scan tables in `0005`-`0008`).

Governing BRD: ⚠ ASSUMPTION — verify. No Document-specific BRD was found; requirements below are derived from code and the gap ledger.

### Document vs knowledge boundary

| Aspect | document-service (this FRS) | knowledge-service |
|---|---|---|
| Purpose | Files, folders, dak/e-Office workflow, scanned-document ingest | Institutional-memory catalogue: articles, policies/SOPs, FAQs, assistant (`docs/specs/knowledge/FRS.md` Module overview) |
| Bytes | Registers a `storage_key` for object-store content; bulk-scan stores and serves bytes via presigned URLs (`modules/bulk-scan/ports.ts`) | Stores metadata rows with a client-supplied `s3Key` on versions (`docs/specs/knowledge/FRS.md` line 105) |
| Roles | `document_user`, `document_admin`, `super_admin` (`modules/files/routes.ts:10`) | `knowledge_user`, `knowledge_admin` (`docs/specs/knowledge/FRS.md` Actors) |
| Gateway | `/api/v1/documents`, `/api/v1/eoffice` (`services/gateway-service/src/registry.ts:103-104`) | `/api/v1/knowledge` (`services/gateway-service/src/registry.ts:78`) |
| Versioning | `document.file_versions` rows, today written only by bulk-scan filing | Own version table with restore (`docs/specs/knowledge/FRS.md` line 199) |

The two services do not call each other: no `knowledge` reference exists in `services/document-service/src`, and `docs/specs/knowledge/FRS.md` Gaps carries the open boundary question. ⚠ ASSUMPTION — verify: whether a knowledge document should reference a document-service file id (not built in either service). See Gap G-DOC-10.

## Actors & permissions

Roles are checked with `requireRole` (`services/document-service/src/shared/context.ts`).

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `document_user` | Upload, list, read, tag, move, soft-delete, search files; create/rename/move/list folders; create and revoke shares; create dak, notings, submit approvals; acknowledge/forward dak they hold; decide approvals they are not the submitter of (only if holder of the dak) | Any bulk-scan endpoint (including filed-document download); see dak they neither created nor hold; decide an approval they submitted | `modules/files/routes.ts:10`, `modules/workflow/routes.ts:13-37,116-134`, `modules/bulk-scan/http.ts:6` |
| `document_admin` | Everything above across all dak; all bulk-scan operations: batches, upload URLs, retry/skip, settings change requests, OCR profiles, review (edit/approve/reject), links, filed-document download/search | Approve a settings change they proposed (maker-checker, see BRL-DOC-007) | `modules/workflow/routes.ts:15`, `modules/bulk-scan/http.ts:6`, `modules/bulk-scan/settings-routes.ts:52-64` |
| `super_admin` | Same as `document_admin`; additionally the super-admin override on settings approval | n/a | `modules/bulk-scan/http.ts:6-7`, `modules/bulk-scan/settings-routes.ts:61` |
| Target-record roles (`hr_admin`, `hr_officer`, `finance_officer`, `finance_admin`, `audit_officer`, `estab_officer`, `estab_admin`, `estab_deputy_secretary`) | Download / page-view a FILED document that has an ACTIVE link to a target of their kind | Any other bulk-scan route; reach the document without an active link | `modules/bulk-scan/access.ts:20-26,40-60` |

⚠ ASSUMPTION — verify: role names are issued by the identity service; they were re-derived from the service source, not from a role catalogue.

## Functional behaviours

### FR-DOC-001: Register a file (upload metadata)

- **Trigger / precondition:** `POST /v1/documents/files` by `document_user`, `document_admin` or `super_admin`.
- **Main flow:**
  1. Body is validated: name 1-500 chars, optional folder uuid, mime up to 128 chars, size, at most 20 tags of 64 chars, optional `storageKey` (`modules/files/validators.ts:15-35`).
  2. If `storageKey` is present it must start with `uploads/<tenant>/document/<actor>/` and contain no `..`; otherwise 400 `INVALID_STORAGE_KEY` (`modules/files/commands.ts:13-19`).
  3. A projected view is cached and a `document.file.upload` command is published; the route answers 202 `{id, status: "accepted", correlationId}`.
  4. The worker inserts the row with status `active`, version 1, then enqueues `document.file.uploaded` and an audit event in the same transaction (`modules/files/consumer.ts`).
- **Alternate / error flows:** Executable and script extensions (`exe bat cmd com msi scr js sh ps1`) are rejected with 400 (`modules/files/validators.ts:9-16`); an inbound duplicate command is skipped by the inbox check (`markProcessed`).
- **Postcondition:** a `document.files` row exists with the caller as creator.
- **Source (path):** `modules/files/routes.ts`, `modules/files/commands.ts`, `modules/files/consumer.ts`

### FR-DOC-002: Browse, read and search files

- **Trigger / precondition:** `GET /v1/documents/files[?folderId]`, `GET /v1/documents/files/:id`, `POST /v1/documents/search`.
- **Main flow:** lists are tenant-scoped and paginated (limit 1-500, default 50; `modules/files/routes.ts:14-18`); get returns 404 `NOT_FOUND` when absent; search is a case-insensitive substring match on file name over non-deleted rows (`modules/files/repo.ts:52`).
- **Alternate / error flows:** none beyond validation errors (400).
- **Postcondition:** read-only.
- **Source (path):** `modules/files/routes.ts`, `modules/files/queries.ts`, `modules/files/repo.ts`

### FR-DOC-003: Tag, move and soft-delete a file

- **Trigger / precondition:** `PATCH /v1/documents/files/:id/tags`, `PATCH .../move`, `DELETE /v1/documents/files/:id`.
- **Main flow:** each publishes a command (202). The consumer updates the row. Move and delete emit `document.file.moved` / `document.file.deleted` plus an audit event; a tag change emits an audit event only (no domain event; `modules/files/consumer.ts` tag handler). Delete is soft: `deleted_at` is stamped and status set to `deleted` (`modules/files/repo.ts:67`).
- **Alternate / error flows:** tags are limited to 20 of 64 chars (`modules/files/validators.ts:42`).
- **Postcondition:** row updated or soft-deleted; cache invalidated.
- **Source (path):** `modules/files/routes.ts`, `modules/files/consumer.ts`

### FR-DOC-004: Folder tree management

- **Trigger / precondition:** `POST /v1/documents/folders`, `GET /folders`, `GET /folders/:id`, `GET /folders/:id/children`, `PATCH /folders/:id/rename`, `PATCH /folders/:id/move`.
- **Main flow:** the route performs a synchronous plan check and rejects before publishing: 404 `NOT_FOUND`, 422 `PARENT_NOT_FOUND`, 422 `FOLDER_CYCLE` (move into itself or a descendant), 422 `PATH_TOO_LONG` (`modules/folders/routes.ts:12-19`). The consumer re-checks under a tree lock (comment at `modules/folders/routes.ts:70`). Malformed ids answer 400 `VALIDATION_FAILED`.
- **Alternate / error flows:** as above.
- **Postcondition:** folder row with materialised `path` (varchar 2000; `migrations/0001_document_foundation.sql`).
- **Source (path):** `modules/folders/routes.ts`, `modules/folders/repo.ts`

### FR-DOC-005: Share a file with a user

- **Trigger / precondition:** `POST /v1/documents/shares` with `fileId`, `sharedWith` (user uuid), `permission` in `read|edit|admin` (default `read`).
- **Main flow:** 202; the consumer inserts a `file_shares` row and writes an audit event `share_create` carrying document id, target and permission, ids only (`modules/sharing/consumer.ts`). `DELETE /shares/:id` stamps `revoked_at` and audits `share_revoke`; a revoke that matches nothing is audited as failure. `GET /files/:fileId/shares` lists shares; `GET /shared-with-me` lists shares addressed to the caller.
- **Alternate / error flows:** a revoke for an unknown share is recorded with outcome `failure`, not dropped.
- **Postcondition:** share record exists or is revoked. NOTE: the files read routes do not consult shares (see Gap G-DOC-05).
- **Source (path):** `modules/sharing/routes.ts`, `modules/sharing/validators.ts`, `modules/sharing/consumer.ts`

### FR-DOC-006: Dak (inward correspondence) lifecycle

- **Trigger / precondition:** `POST /v1/documents/daks`, `GET /daks`, `GET /inbox`, `GET /daks/:id`, `POST /daks/:id/forward`, `POST /daks/:id/acknowledge`.
- **Main flow:** create takes subject (1-500), optional body (5000), optional `fileId`, priority `low|normal|high|urgent`, optional assignee and due date (`modules/workflow/validators.ts`). Non-admins see only dak they created or hold; admins see all (`modules/workflow/routes.ts:17-37,51`). Forward and acknowledge are allowed to the holder or an admin (`routes.ts:31-33`). Topics `document.dak.created|forwarded|acknowledged` are emitted (`topics.ts`).
- **Alternate / error flows:** a dak the caller may not read answers 404 (existence not disclosed).
- **Postcondition:** dak status changes (`pending`, `forwarded`, acknowledged; default `pending` in `migrations/0001_document_foundation.sql`).
- **Source (path):** `modules/workflow/routes.ts`, `modules/workflow/consumer.ts`

### FR-DOC-007: Notings and approvals

- **Trigger / precondition:** `GET|POST /v1/documents/daks/:id/notings`, `POST /daks/:id/approval`, `POST /approvals/:id/decide`.
- **Main flow:** a noting is free text up to 5000 chars. Submitting for approval creates a pending approval. Deciding takes `approved|returned|rejected` plus optional remarks (2000). Only an admin or the current holder (`assignedTo ?? createdBy`) may decide; the submitter may never decide (403 `FORBIDDEN`); an already decided approval answers 409 `CONFLICT` (`modules/workflow/routes.ts:116-134`).
- **Alternate / error flows:** a decision rejected at consume time (stale holder, self-approval, already decided) is audited as denied (`modules/workflow/consumer.ts:15,91`).
- **Postcondition:** approval status and decision recorded with `decided_by`.
- **Source (path):** `modules/workflow/routes.ts`, `modules/workflow/consumer.ts`, `modules/workflow/validators.ts`

### FR-DOC-008: Bulk-scan batch and presigned upload

- **Trigger / precondition:** `document_admin|super_admin` calls `POST /v1/documents/bulk-scan/batches`, then `POST /batches/:id/files/upload-urls`.
- **Main flow:**
  1. The route resolves effective settings (tenant settings, optionally an OCR profile) and checks limits: file size (default 50 MiB, max 500 MiB), files per batch (default 500, max 5,000), batch bytes (default 5 GiB) (`modules/bulk-scan/limits.ts`, `validators.ts:101-103`); violations answer 422 `FILE_TOO_LARGE|TOO_MANY_FILES|BATCH_TOO_LARGE`.
  2. A server-chosen storage key is generated per file and a presigned PUT URL is returned; the file row is `pending_upload` (`modules/bulk-scan/routes.ts:69-92`, `state.ts`).
  3. After the client uploads, `POST /batches/:id/files/complete` triggers verification: HEAD, content sniffing, sha256, duplicate policy (`modules/bulk-scan/consumer.ts:383-391`).
- **Alternate / error flows:** batch cancelled answers 409 `BATCH_CANCELLED`; storage not configured answers 503 `STORAGE_UNAVAILABLE` (`modules/bulk-scan/http.ts`). `POST .../files/:fileId/upload-url` re-issues a URL; `.../retry` and `.../skip` operate on failed files (`routes.ts:126-160`). Stuck uploads are swept (`modules/bulk-scan/upload-sweep.ts`).
- **Postcondition:** file row in `uploaded` state (or `failed` with a reason code).
- **Source (path):** `modules/bulk-scan/routes.ts`, `modules/bulk-scan/consumer.ts`, `modules/bulk-scan/limits.ts`

### FR-DOC-009: Content validation, malware scan, OCR

- **Trigger / precondition:** the `files/complete` command, then pipeline steps `document.bulkscan.step.scan` and `.ocr` (`topics.ts`).
- **Main flow:**
  1. Content sniffing trusts bytes, never extension or declared mime. Only PDF, TIFF, JPEG and PNG are accepted; reject reasons `EMPTY_FILE`, `EXECUTABLE_CONTENT`, `SVG_NOT_ALLOWED`, `UNSUPPORTED_FILE_TYPE`, `ENCRYPTED_PDF`, `MIME_MISMATCH` (`modules/bulk-scan/magic.ts`).
  2. The scan step posts the object to the ClamAV REST endpoint (`CLAMAV_URL`, `CLAMAV_TIMEOUT_MS`, default 10 s) and answers `clean` only when the reply explicitly says so. Any non-200, empty, unexpected or network failure is `error`, which leaves the file in `scan_pending` (fail closed, retried) (`modules/bulk-scan/scan-strict.ts`, `state.ts`).
  3. An `infected` verdict moves the file to `quarantined` with reason `MALWARE_DETECTED` and a quarantine copy (`modules/bulk-scan/pipeline.ts:86-92`).
  4. OCR runs through `@civitasone/ocr` with a configured provider chain (default `tesseract`), languages (default `eng`, `hin`), 300 dpi, preprocessing (rotate, deskew, grayscale, contrast), review threshold 0.8 (`modules/bulk-scan/validators.ts:73-77`). Provider availability is read from admin-service and falls back to tesseract-only on any failure (`modules/bulk-scan/providers.ts`).
  5. Classification by doc type and PII detection run per tenant settings (`validators.ts:84-96`).
- **Alternate / error flows:** state machine in `modules/bulk-scan/state.ts` governs all transitions (15 states, mirrored by a CHECK constraint in `migrations/0005_bulk_scan_core.sql`); failed files retry up to `maxAttempts` (default 5; `validators.ts:120`).
- **Postcondition:** file is `needs_review` or `ready_to_file`, or terminal (`quarantined`, `failed`, `skipped_duplicate`).
- **Source (path):** `modules/bulk-scan/pipeline.ts`, `modules/bulk-scan/magic.ts`, `modules/bulk-scan/scan-strict.ts`, `modules/bulk-scan/state.ts`

### FR-DOC-010: Review, maker-checker filing and versioned renditions

- **Trigger / precondition:** a file in `needs_review` / `ready_to_file`; `document_admin|super_admin` calls the review routes (`GET /review-queue`, `GET .../review`, `POST .../review/edit|approve|reject`).
- **Main flow:** `filingMakerChecker` defaults to `true` (`validators.ts:107`). On approval the filing port creates a `document.files` row (version 1, status `active`) and `document.file_versions` rows, one per rendition `kind` (`original`, `searchable_pdf`, `ocr_text`, `structured_json`), idempotent through ON CONFLICT DO NOTHING and the unique index `(file_id, version, kind)` (`modules/files/filing-adapter.ts`, `migrations/0009_document_file_version_kind.sql`). Domain, audit and search-index events are emitted (`modules/bulk-scan/filing.ts`).
- **Alternate / error flows:** a reject sends the file to `skipped`; a file may return to review (`document.bulkscan.file.returned_to_review`).
- **Postcondition:** the file is `filed`.
- **Source (path):** `modules/bulk-scan/review-routes.ts`, `modules/bulk-scan/filing.ts`, `modules/files/filing-adapter.ts`

### FR-DOC-011: Download, page view and search of filed documents

- **Trigger / precondition:** `GET /v1/documents/bulk-scan/files/:documentId/download`, `.../pages/:n/image`, `GET /bulk-scan/search`.
- **Main flow:** access is `document_admin|super_admin`, or a target-record role matching an ACTIVE link (`modules/bulk-scan/access.ts`). Every caller with an active eOffice link must also pass estab's classification-clearance check; failure answers 403 `CLEARANCE_DENIED` or 503 `CLEARANCE_UNAVAILABLE` (fail closed). One audit event is written BEFORE the presigned GET URL is minted; if the audit publish fails, no URL is issued (`modules/bulk-scan/audit-read.ts`, `files-routes.ts:81-100`). Download and page-image routes are rate-limited more tightly than the global limit (`shared/rate-limit.ts`). Search runs over the masked snippet of FILED documents only; the audit event records actor, purpose, route and result count, never the query text (`files-routes.ts:104-120`).
- **Alternate / error flows:** purged or non-filed document answers 404; absent rendition answers 404 `VARIANT_UNAVAILABLE`.
- **Postcondition:** time-limited URL returned (TTL constant `DOWNLOAD_TTL_S`); read audited.
- **Source (path):** `modules/bulk-scan/files-routes.ts`, `modules/bulk-scan/access.ts`

### FR-DOC-012: Link filed documents to HR / finance / eOffice records

- **Trigger / precondition:** link routes under `/v1/documents/bulk-scan/links` and `/link-lookup`; consumer topics `document.bulkscan.link.approve|reject|unlink` (`topics.ts`).
- **Main flow:** a link is requested for an allowed target (`hr_employee`, `finance_payment`, `finance_voucher`, `finance_bill`, `eoffice_file`; tenant setting `allowedLinkTargets`), approved or rejected by a human, and unlinked on request. Target lookups go through the module-licence check (`modules/bulk-scan/lookup-client.ts:62`). Events `document.bulkscan.link.requested|linked|unlinked`.
- **Alternate / error flows:** a refused or lost unlink stays `unlink_requested`, never back to `linked` (`modules/bulk-scan/retention.ts` header).
- **Postcondition:** link state recorded; downloads gated by active links.
- **Source (path):** `modules/bulk-scan/links-routes.ts`, `modules/bulk-scan/link-flow.ts`, `modules/bulk-scan/access.ts`

### FR-DOC-013: Retention sweep

- **Trigger / precondition:** worker-only scheduler (`worker.ts`), discovery through the read-only BYPASSRLS `document_scanner` role (migration 0007).
- **Main flow:** per tenant and doc type, FILED documents older than `retentionDaysByType[type]` (absent = keep forever; 1-36,500 days) have the original and every derivative deleted from the object store, then in one transaction the file is stamped purged, the document soft-deleted through the filing port, a search-index removal and unlink requests (reason `RETENTION_EXPIRED`) are emitted, and audit plus domain event written. Non-filed terminal files are purged after `nonFiledRetentionDays` (default 30) (`modules/bulk-scan/retention.ts`, `validators.ts:109-115`).
- **Alternate / error flows:** a failed object delete leaves the row for the next sweep; the purge stamp is a conditional UPDATE so concurrent workers are safe.
- **Postcondition:** content gone, metadata and `file_events` retained.
- **Source (path):** `modules/bulk-scan/retention.ts`

### FR-DOC-014: Tenant bulk-scan settings and OCR profiles (maker-checker)

- **Trigger / precondition:** `GET|PUT /v1/documents/bulk-scan/settings`, `/settings/change-requests[/:id/approve|reject]`, `/profiles` CRUD.
- **Main flow:** a settings change is proposed then approved by a different admin; `super_admin` is the override (`modules/bulk-scan/settings-routes.ts:52-64`). Profile changes use `document.bulkscan.profile.change.propose` (`topics.ts`). Events `document.bulkscan.settings.change_requested|changed`.
- **Alternate / error flows:** see BRL-DOC-007.
- **Postcondition:** settings versioned through approval.
- **Source (path):** `modules/bulk-scan/settings-routes.ts`, `modules/bulk-scan/settings.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-DOC-001 | All data is tenant-isolated: tenant id from the verified context; FORCE RLS on `document.*` tables via `current_tenant_id()`. | `migrations/0002_rls_tenant_isolation.sql`, `src/shared/context.ts` |
| BRL-DOC-002 | A client-supplied `storageKey` must be under the caller's own `uploads/<tenant>/document/<actor>/` prefix. | `modules/files/commands.ts:13-19` |
| BRL-DOC-003 | Executable/script extensions cannot be registered as documents; bulk-scan accepts only PDF, TIFF, JPEG, PNG by content, never by name. | `modules/files/validators.ts:9`, `modules/bulk-scan/magic.ts` |
| BRL-DOC-004 | Malware scan is fail-closed: anything other than an explicit clean verdict never proceeds. `malwareFailClosed` defaults to true. | `modules/bulk-scan/scan-strict.ts`, `validators.ts:98` |
| BRL-DOC-005 | Scanned documents may hold HR/finance PII: bulk-scan reads need `document_admin|super_admin`; generic `document_user` is deliberately excluded. | `modules/bulk-scan/access.ts:3-9` |
| BRL-DOC-006 | PII policy per tenant: default Aadhaar is masked; PAN, bank account, phone, email are flagged; search returns masked text only; search/download audits never carry query text or content. | `modules/bulk-scan/validators.ts:93-96`, `files-routes.ts:104-120` |
| BRL-DOC-007 | Segregation of duties: a settings change and a filing need a second person (`filingMakerChecker` default true); an approval cannot be decided by its submitter. | `modules/bulk-scan/settings-routes.ts:52-64`, `modules/workflow/routes.ts:128-130`, `validators.ts:107` |
| BRL-DOC-008 | Every mutation emits an audit event in the same transaction as the write; access changes (share/revoke) are audited including failures. | `modules/files/consumer.ts`, `modules/sharing/consumer.ts` |
| BRL-DOC-009 | Retention is per doc type, opt-in (absent = keep forever); non-filed terminal files expire after 30 days by default; no legal-hold source exists in this module. | `modules/bulk-scan/retention.ts`, `validators.ts:109-115` |
| BRL-DOC-010 | A read of a filed document is audited BEFORE any URL is released; a failed audit publish blocks the release. | `modules/bulk-scan/audit-read.ts:8`, `files-routes.ts:81-90` |
| BRL-DOC-011 | A document linked to an eOffice file is additionally subject to estab's classification clearance for every caller. | `modules/bulk-scan/files-routes.ts:35-58` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `document.files` | id, tenant_id, folder_id, name, mime_type, size_bytes, storage_key, tags text[], status (default `active`), version (int, default 1), deleted_at | Soft delete; indexes by tenant+folder/status/updated | `migrations/0001_document_foundation.sql` |
| `document.file_versions` | file_id, version, storage_key, size_bytes, kind (`original|searchable_pdf|ocr_text|structured_json`) | Unique `(file_id, version, kind)`; written only by bulk-scan filing | `migrations/0009_document_file_version_kind.sql`, `modules/files/filing-adapter.ts:28-34` |
| `document.folders` | parent_id, name, path (2000) | Path materialised | `migrations/0001_document_foundation.sql` |
| `document.file_shares` | file_id, shared_with, permission (`read|edit|admin`), revoked_at | Record only | `migrations/0001_document_foundation.sql` |
| `document.daks`, `notings`, `approvals` | status, priority, assigned_to, due_date; decision, decided_by | e-Office workflow | `migrations/0001_document_foundation.sql` |
| `bulk_scan.*` tables | batches, files (15-state machine), settings, profiles, links, file_events | FORCE RLS; scanner role BYPASSRLS read-only | `migrations/0005`-`0008` |
| Commands | `document.file.upload|delete|move|tag`, `document.folder.*`, `document.dak.*`, `document.share.*`, `document.bulkscan.*` | Queue topics | `src/topics.ts` |
| Events emitted | `document.file.uploaded|deleted|moved`, `document.folder.created`, `document.dak.created|forwarded|acknowledged`, `document.bulkscan.batch.*`, `.file.quarantined|extracted|failed|filed|returned_to_review|retention_deleted`, `.link.*`, `.settings.*` | Via `_outbox.messages`; plus `audit.event.record` | `src/topics.ts`, `modules/files/consumer.ts` |
| Events consumed | Link results and notifications from HR/finance/estab services | ⚠ ASSUMPTION — verify the producing topic names; consumers are `link-consumer.ts` and `notify-consumer.ts` | `modules/bulk-scan/link-consumer.ts`, `notify-consumer.ts` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/v1/documents/files` | Register / list files | document_user, document_admin, super_admin | `modules/files/routes.ts` |
| GET, DELETE | `/v1/documents/files/:id` | Read / soft-delete | same | `modules/files/routes.ts` |
| PATCH | `/v1/documents/files/:id/move`, `/tags` | Move, retag | same | `modules/files/routes.ts` |
| POST | `/v1/documents/search` | Name search | same | `modules/files/routes.ts` |
| POST, GET, PATCH | `/v1/documents/folders[...]` | Folder tree | same | `modules/folders/routes.ts` |
| GET, POST, DELETE | `/v1/documents/files/:fileId/shares`, `/shared-with-me`, `/shares[/:id]` | Shares | same | `modules/sharing/routes.ts` |
| POST, GET | `/v1/documents/daks[/:id[/forward|acknowledge|notings|approval]]`, `/inbox`, `/inbox/summary`, `/approvals/:id/decide` | Dak workflow | same (holder / admin scoped) | `modules/workflow/routes.ts` |
| POST, GET | `/v1/documents/bulk-scan/batches[...]` incl. `files/upload-urls`, `files/complete`, `retry`, `skip`, `cancel` | Ingest | document_admin, super_admin | `modules/bulk-scan/routes.ts` |
| GET, PUT, POST, DELETE | `/v1/documents/bulk-scan/settings`, `settings/change-requests[...]`, `profiles[...]`, `providers` | Settings, OCR profiles | document_admin, super_admin | `modules/bulk-scan/settings-routes.ts`, `files-routes.ts:122` |
| GET, POST | `/v1/documents/bulk-scan/review-queue`, `batches/:batchId/files/:fileId/review[/edit|approve|reject]` | Review | document_admin, super_admin | `modules/bulk-scan/review-routes.ts` |
| GET, POST | `/v1/documents/bulk-scan/links[...]`, `link-lookup` | Linking | document_admin, super_admin | `modules/bulk-scan/links-routes.ts` |
| GET | `/v1/documents/bulk-scan/files/:documentId/download`, `.../pages/:n/image`, `/search` | Filed-document access | admin or active-link target role | `modules/bulk-scan/files-routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-DOC-001 | security (tenancy) | FORCE RLS on tenant tables; tenant GUC set per request and per consumer | `migrations/0002_rls_tenant_isolation.sql`; RLS integration test (⚠ ASSUMPTION — verify test exists) |
| NFR-DOC-002 | security (input) | Request body cap 1 MiB; CORS closed by default (`CORS_ORIGIN` unset = false) | `src/app.ts` |
| NFR-DOC-003 | performance (abuse control) | Global per tenant+user rate limit; stricter limits on download and page-image routes; allow-list defaults to empty | `src/app.ts`, `src/shared/rate-limit.ts` |
| NFR-DOC-004 | audit | Every file/share/dak mutation and every filed-document read produces an `audit.event.record` | `modules/files/consumer.ts`, `modules/bulk-scan/audit-read.ts` |
| NFR-DOC-005 | availability | Idempotent consumers (inbox `markProcessed`), crash-resumable pipeline steps with leases; external I/O outside DB transactions | `modules/bulk-scan/pipeline.ts:1-8`, `modules/bulk-scan/lease.ts` |
| NFR-DOC-006 | security (object store) | Presigned URLs with expiry; optional server-side encryption via `BULK_SCAN_S3_SSE` (`AES256` or `aws:kms`) | `modules/bulk-scan/ports.ts:62-73` |
| NFR-DOC-007 | i18n | OCR languages default English and Hindi (max 4 per profile) | `modules/bulk-scan/validators.ts:74` |
| NFR-DOC-008 | availability | Worker refuses to start unless the scanner pool role bypasses RLS | `src/worker.ts`, `src/shared/scanner-guard.ts` |
| NFR-DOC-009 | performance | ⚠ ASSUMPTION — verify: no latency, throughput or availability targets were found for document-service | n/a |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept / psu / section8 / msme / education | None found in code; link targets are the only segment-adjacent knob (`allowedLinkTargets`) | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-DOC-001 | Given a `document_user`, when they POST a file named `x.exe`, then 400 is returned and no command is published | FR-DOC-001 |
| AC-DOC-002 | Given a `storageKey` outside the caller's upload prefix, when registering a file, then 400 `INVALID_STORAGE_KEY` | FR-DOC-001, BRL-DOC-002 |
| AC-DOC-003 | Given a valid upload, when the worker consumes it, then a `files` row exists, a `document.file.uploaded` event and an audit event are enqueued in one transaction | FR-DOC-001 |
| AC-DOC-004 | Given tenant A and tenant B, when B requests A's file id, then 404 | FR-DOC-002, BRL-DOC-001 |
| AC-DOC-005 | Given a folder with a descendant, when moved under that descendant, then 422 `FOLDER_CYCLE` | FR-DOC-004 |
| AC-DOC-006 | Given a share is revoked, when the consumer runs, then `revoked_at` is set and a `share_revoke` audit event exists; a revoke of an unknown id is audited as failure | FR-DOC-005 |
| AC-DOC-007 | Given a user who submitted an approval, when they decide it, then 403; given an already decided approval, then 409 | FR-DOC-007, BRL-DOC-007 |
| AC-DOC-008 | Given an upload with a `.pdf` name but PE-executable bytes, when completed, then the file is failed with `EXECUTABLE_CONTENT` | FR-DOC-009 |
| AC-DOC-009 | Given the scanner returns a non-clean or unparseable body, when the scan step runs, then the file is `scan_pending` and not queued for OCR | FR-DOC-009, BRL-DOC-004 |
| AC-DOC-010 | Given an infected verdict, when scanned, then the file is `quarantined` with `MALWARE_DETECTED` | FR-DOC-009 |
| AC-DOC-011 | Given a batch limit breach, when requesting upload URLs, then 422 with the limit code | FR-DOC-008 |
| AC-DOC-012 | Given a `document_user` (no admin role), when calling a bulk-scan route, then 403 | FR-DOC-008, BRL-DOC-005 |
| AC-DOC-013 | Given the audit publish fails, when requesting a download, then no presigned URL is returned | FR-DOC-011, BRL-DOC-010 |
| AC-DOC-014 | Given a filed document with a retention period elapsed, when the sweep runs, then objects are deleted, the file stamped purged and an unlink request sent | FR-DOC-013 |
| AC-DOC-015 | Given the proposer of a settings change, when they approve it without super_admin, then it is refused | FR-DOC-014, BRL-DOC-007 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| G-DOC-01 Direct file upload does not persist bytes: `content` (base64) is accepted by the validator but never read in commands or consumer; only metadata and an optional presigned `storageKey` are stored. Bytes are stored only through bulk-scan. | partial | `modules/files/validators.ts:23-24`; no `content` use in `modules/files/commands.ts`, `consumer.ts` |
| G-DOC-02 No download endpoint for files registered via `POST /files` (no presign GET in `modules/files`); download exists only for bulk-scan filed documents. | missing | `modules/files/routes.ts` |
| G-DOC-03 Malware scan and content sniffing apply to bulk-scan only; files registered through `POST /v1/documents/files` are not scanned (extension deny-list only). | partial | `modules/files/validators.ts:9`, `modules/bulk-scan/pipeline.ts` |
| G-DOC-04 Versioning is partial: `files.version` is fixed at 1 on every path and `file_versions` is written only by bulk-scan filing; no API to upload a new version, list versions or restore. | partial | `modules/files/consumer.ts` (version: 1), `modules/files/filing-adapter.ts`, `modules/files/routes.ts` |
| G-DOC-05 Share records are not enforced: `GET /files`, `/files/:id`, `/search` filter by tenant only, any `document_user` in a tenant can read any file's metadata, and `permission` (`read|edit|admin`) is never evaluated. | partial | `modules/files/routes.ts:34-58`, `modules/files/queries.ts`, `modules/sharing/repo.ts` |
| G-DOC-06 No per-file or per-folder ACL, classification level or confidentiality field on `document.files`. | missing | `migrations/0001_document_foundation.sql` |
| G-DOC-07 Retention exists only for bulk-scan filed documents; plain files have no retention, legal hold or records-schedule. `packages/data-governance` is deliberately not used and no legal-hold source exists. | partial | `modules/bulk-scan/retention.ts` header |
| G-DOC-08 No e-signature capability (no sign, DSC/eSign or Aadhaar-eSign flow); `approvals` is a workflow decision record, not a digital signature. | missing | grep of `services/document-service/src` finds no e-sign module |
| G-DOC-09 Preview: page-image presigned URLs exist for bulk-scanned documents only; no thumbnail or preview generation for ordinary files. | partial | `modules/bulk-scan/files-routes.ts:93-100` |
| G-DOC-10 No link between document-service files and knowledge-service documents; boundary open. | missing | `docs/specs/knowledge/FRS.md` open question 3 |
| G-DOC-11 Metadata is limited to name, mime, size, tags and folder; no custom metadata schema, document type or full-text search of plain files (substring name match only). | partial | `modules/files/repo.ts:52` |
| G-DOC-12 Storage backend is the shared S3 client only (`@civitasone/storage`; LocalStack in dev). `.env.example` has no storage variables; documented env lives in the package header. No local-disk backend. | stub (config) | `packages/storage/src/index.ts:12-17`, `services/document-service/.env.example` |
| G-DOC-13 Inbox summary loads up to 500 rows and counts in memory. | partial | `modules/workflow/routes.ts:138-152` |
| G-DOC-14 Web UI items: the ledger records Inbox and Library actions and loading states as closed (W0, PR #1928) except items marked open there; re-check before relying on screens. | partial | `docs/gap-ledger/documents.md` |
| G-DOC-15 No runbook for document-service: `docs/runbooks/` has no document or bulk-scan runbook. | missing | `docs/runbooks/` listing |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No Document BRD found; requirements derived from code. | Product owner | open |
| 2 | Segment-agnostic behaviour (no segment branching found). | Architect | open |
| 3 | Boundary and cross-reference between document-service files and knowledge-service documents. | Architect | open |
| 4 | Whether plain `POST /files` is meant to be scanned and downloadable, or is superseded by bulk-scan. | Product owner | open |
| 5 | Intended share enforcement semantics (G-DOC-05). | Security lead | open |
| 6 | Statutory retention periods and records schedule per doc type (not stated in code). | Compliance owner | open |
| 7 | Role names issued by identity service match those in code. | Identity owner | open |
| 8 | Latency/throughput targets (NFR-DOC-009). | Engineering lead | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft |
