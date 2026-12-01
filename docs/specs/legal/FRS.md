---
title: "Legal and Litigation - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Legal domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: RTI Act, Limitation Act and e-Courts coding target government departments; no per-segment branching was found in legal-service or court-service
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/legal-service/src/topics.ts
  - services/legal-service/src/worker.ts
  - services/legal-service/src/app.ts
  - services/legal-service/src/modules/ (cases, hearings, notices, contracts, settlements, opinions, counsel, filings, advocates, attachments, documents, limitations, reminders, rti, ecourts, board-intake, intelligence, dashboard)
  - services/legal-service/migrations/
  - services/court-service/src/topics.ts
  - services/court-service/src/modules/ (case-registry, case-lifecycle, hearing, order, order-issuance, cause-list, filing, scrutiny, notice, compliance, appeal, evidence, party, certified-copy, public-lookup, config-registry, court-registry, case-parcel, court-documents)
  - services/court-service/migrations/
  - services/procurement-service/src/modules/clearance/consumer.ts
  - services/procurement-service/src/topics.ts
  - services/gateway-service/src/registry.ts
  - services/workflow-service/src/modules/case-registry/consumer.ts
  - docs/runbooks/legal.md
  - docs/runbooks/court.md
  - docs/gap-ledger/legal.md
  - docs/gap-ledger/court.md
---

# Legal and Litigation - Functional Requirements Specification

## Purpose

This document specifies what the legal and litigation domain does today. It is for product owners, QA, auditors and the Legal domain team. Behaviour claims cite code. Anything not built, or not wired to a live caller, is listed under Gaps and is not described as a feature.

## Scope

In scope: `legal-service` (the department's own litigation desk: cases, hearings, orders, notices, contract review, settlements, opinions, counsel briefs, filings, limitation, documents, RTI, e-Courts sync, board-decision intake).

Also covered, as a separate bounded context: `court-service` (the court/registry side: case registry by CNR, scrutiny, cause-list, hearings and outcomes, order issuance with maker-checker and DSC, notices, compliance, appeals, evidence, parties, certified copies, public case-status lookup).

**Structural note: two services, no direct link.** They have different owners, ports, databases and role vocabularies (`docs/runbooks/legal.md` Purpose; `docs/runbooks/court.md` Purpose):

| Aspect | legal-service | court-service |
|---|---|---|
| Perspective | A department litigating or advising | A court or tribunal administering matters |
| Port / DB | 3021 / `civitas_legal` | 3034 / `civitas_court` |
| Roles | `legal_officer`, `legal_admin`, `rti_pio`, `rti_appellate`, `audit_officer` | `registrar`, `judge`, `court_clerk`, `court_admin`, `bailiff`, `advocate` |
| Gateway prefix | `/api/v1/legal` | `/api/v1/court` and `/api/v1/courts` |
| Cross-calls | None to court-service | None to legal-service; `CONSUMED_EVENTS` is empty |

Evidence: `services/gateway-service/src/registry.ts:64,84-85`; `services/court-service/src/topics.ts` (`CONSUMED_EVENTS = {}`); grep of `services/legal-service/src` finds no court-service client. The overlapping concepts (case, hearing, order, notice, appeal) are therefore modelled twice with different schemas. See Gaps G-LEG-01.

Out of scope: finance posting of legal fees or settlements; eOffice approval chain internals (estab-service); contract authoring (contract-service); notification delivery internals.

## Module overview

legal-service chain: case registered -> hearings scheduled and adjourned -> court orders recorded (with compliance fields) -> case disposed. Alongside: legal notices, contract reviews that emit a clearance event, settlements, opinions that go through eOffice approval, counsel briefs, filings, limitation rules, matter documents with legal hold, RTI applications and appeals, and an optional e-Courts CNR sync (`services/legal-service/src/topics.ts`, `src/worker.ts`).

court-service chain: case registered -> scrutiny and defects -> registered -> admitted -> pending -> hearings and cause-list -> orders drafted, approved and issued -> certified copies and public lookup (`services/court-service/src/modules/case-registry/domain.ts`, `order-issuance/domain.ts`).

Both services follow the suite rule that writes are asynchronous: a route validates and publishes a command from `COMMANDS`, returns 202, and a consumer applies it inside a transaction with an inbox check (`markProcessed`) and outbox events (`services/legal-service/src/modules/hearings/consumer.ts`; `services/court-service/src/topics.ts` header). Governing BRD: ⚠ ASSUMPTION — verify; no legal or court BRD was located during this pass.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `legal_officer` | Create and dispose cases; record hearings, orders, notices, contract reviews, opinions, filings, documents, limitations, affidavits; triage board intake; read cases | Create case types; create empanelled advocates | `services/legal-service/src/modules/cases/routes.ts:16-19`, `advocates/routes.ts:16-17` |
| `legal_admin` (legal head) | All officer actions; manage case types and advocate master; sees every privileged case | - | `cases/routes.ts:19`, `cases/access.ts` (`LEGAL_HEAD_ROLES`) |
| `super_admin` | Same as `legal_admin` | - | `cases/routes.ts:16-19` |
| `audit_officer` | Read cases, documents, opinions, counsel briefs, board intake, RTI | Any write; open affidavits | `cases/routes.ts:17`, `attachments/routes.ts:9,24` |
| `rti_pio` | Receive, transfer, consult, charge fee, respond to RTI applications | Decide appeals | `modules/rti/routes.ts:16` |
| `rti_appellate` | Record appeal orders; read applications | Act as PIO | `modules/rti/routes.ts:17,24` |
| `registrar` (court) | Register cases and filings, scrutiny, cause-list, parties, certified copies | Rule on evidence; approve and issue orders | `services/court-service/src/modules/cause-list/routes.ts:9`, `filing/routes.ts:9`, `scrutiny/routes.ts` |
| `judge` (court) | Draft orders, approve and issue them, rule on evidence, see unmasked PII | - | `court-service/src/modules/order/routes.ts` (`ORDER_WRITE_ROLES`), `order-issuance/routes.ts` (`ISSUANCE_CHECK_ROLES`), `evidence/routes.ts` (`EVIDENCE_RULE_ROLES`) |
| `court_admin` | Config, court and bench master, public directory; privileged PII | - | `court-service/src/modules/config-registry/routes.ts:13`, `court-registry/routes.ts:30` |
| `court_clerk`, `bailiff`, `advocate` | Clerk: read, certified-copy request; bailiff: notices and service; advocate: submit and read evidence | Issue orders | `certified-copy/routes.ts:12-16`, `notice/routes.ts:12`, `evidence/routes.ts:9` |
| Anonymous public | Establishment list and case-status lookup (OTP, captcha or open, configurable) | Everything else | `court-service/src/modules/public-lookup/routes.ts:47-126` |

Paths in the table are under `services/legal-service/src/modules/` or `services/court-service/src/modules/` unless stated.

## Functional behaviours

### FR-LEG-001: Register a legal case (legal-service)

- **Trigger / precondition:** `legal_officer`, `legal_admin` or `super_admin` posts `/v1/legal/cases`.
- **Main flow:**
  1. Reject a duplicate `(tenant, caseNo)` with 409 `DUPLICATE_CASE_NO`.
  2. Reject an unknown `caseTypeId` (400), unknown court code (400), unknown empanelled advocate (400).
  3. Resolve the court from the master list (verified) or accept "Other" free text (unverified).
  4. Require `departmentId` to exist in the org hierarchy (422; 503 if the org service is down).
  5. Require every named assigned officer to exist in the employee directory (422).
  6. Publish `legal.case.create`; return 202.
- **Alternate / error flows:** a privileged case always keeps its creator among the assigned officers. Org or officer directory outage fails closed (503).
- **Postcondition:** case row with status `pending`.
- **Source (path):** `services/legal-service/src/modules/cases/routes.ts:78-141`

### FR-LEG-002: Privileged case visibility

- **Trigger / precondition:** a case is flagged `privileged`.
- **Main flow:** only assigned officers and the legal head see it; everyone else gets 404, on the case, its sub-resources and lists.
- **Postcondition:** existence is not revealed to other roles.
- **Source (path):** `services/legal-service/src/modules/cases/access.ts`, `migrations/0034_case_privileged.sql`

### FR-LEG-003: Schedule and adjourn hearings

- **Trigger / precondition:** `POST /v1/legal/cases/:id/hearings`; `PATCH .../hearings/:hId/adjourn`.
- **Main flow:** creating a hearing inserts it as `scheduled` and sets the case `next_date`. Adjourning requires status `scheduled` or `adjourned`, stores `previous_date`, sets `adjourned`, updates the case next date, emits `legal.case.date_set` and a notification.
- **Alternate / error flows:** adjourning from any other status raises `INVALID_STATUS`.
- **Postcondition:** hearing and case next date consistent in one transaction.
- **Source (path):** `services/legal-service/src/modules/hearings/consumer.ts:12-75`, `hearings/domain.ts`

### FR-LEG-004: Record a court order and compliance duty

- **Trigger / precondition:** `POST /v1/legal/cases/:id/orders`.
- **Main flow:** order stored with `orderType`, `direction`, `summary`, `orderDate`. If `complianceRequired` is not stated, a non-empty `direction` implies it. A `complianceDeadline` may be stored.
- **Postcondition:** order appears in `/v1/legal/court-orders`.
- **Source (path):** `services/legal-service/src/modules/hearings/consumer.ts:78-103`, `migrations/0027_order_compliance_fields.sql`

### FR-LEG-005: Dispose a case

- **Trigger / precondition:** `PATCH /v1/legal/cases/:id/dispose` with case access.
- **Main flow:** allowed only from `pending`, `appealed` or `stayed`.
- **Alternate / error flows:** other states raise `INVALID_STATUS`.
- **Postcondition:** status `disposed` with disposition text.
- **Source (path):** `services/legal-service/src/modules/cases/domain.ts`, `cases/routes.ts:143`, `migrations/0023_case_disposition.sql`

### FR-LEG-006: Legal notices

- **Trigger / precondition:** `POST /v1/legal/notices`, `POST /v1/legal/notices/:id/respond`.
- **Main flow:** a notice is `open`; a response is accepted only while `open`.
- **Source (path):** `services/legal-service/src/modules/notices/domain.ts`, `notices/routes.ts`

### FR-LEG-007: Contract review and clearance

- **Trigger / precondition:** `POST /v1/legal/contract-reviews`, `PATCH .../:id/clear`.
- **Main flow:** a review is created `pending` with `valueMinor` in paise. Clearing is allowed only from `pending`; it inserts a clearance row, sets `cleared`, and emits `legal.contract_review.cleared` with `reviewId`, `contractRef`, `valueMinor` (exact base-10 string).
- **Postcondition:** procurement-service caches the clearance for 24 hours (see FR-LEG-013 and G-LEG-02).
- **Source (path):** `services/legal-service/src/modules/contracts/consumer.ts:13-55`, `contracts/domain.ts`, `services/procurement-service/src/modules/clearance/consumer.ts`

### FR-LEG-008: Legal opinion with eOffice approval

- **Trigger / precondition:** seek, draft, issue or submit-for-approval via `/v1/legal/opinions`.
- **Main flow:** `sought` -> `drafted` -> `issued`. Alternatively an opinion is submitted into eOffice; the callback `legal.opinion.file_decided` moves it to `issued` (emits `legal.opinion.issued`) or `rejected`; `returned` only writes an audit record. The callback is applied only while status is `pending_approval` or `drafted`, and only when the tenant matches.
- **Alternate / error flows:** malformed callbacks are dropped.
- **Source (path):** `services/legal-service/src/modules/opinions/domain.ts`, `opinions/eoffice-consumer.ts:22-60`

### FR-LEG-009: Statutory limitation tracking

- **Trigger / precondition:** `POST /v1/legal/limitations` with `matterId`, `ruleType`, `startDate`, `periodDays`.
- **Main flow:** deadline = start + `periodDays` calendar days (must be positive). Alert dates at 30, 15 and 7 days before the deadline are computed; only future dates are kept; one notification per alert date is enqueued.
- **Alternate / error flows:** non-positive period raises `INVALID_PERIOD`.
- **Postcondition:** rule stored `active` with a `notifications` JSON.
- **Source (path):** `services/legal-service/src/modules/limitations/domain.ts`, `limitations/consumer.ts:15-75`, `migrations/0017_limitation_rules.sql`. Behaviour is partial; see G-LEG-03.

### FR-LEG-010: Hearing reminders

- **Main flow:** a worker sweep runs every 5 minutes and flips due, unsent reminders with a guarded write so two sweepers cannot both send; notifications go via the outbox. `GET /v1/legal/hearings/upcoming` lists upcoming hearings.
- **Source (path):** `services/legal-service/src/modules/reminders/dispatcher.ts:1-143`, `src/worker.ts`, `migrations/0031_reminder_dispatch.sql`, `src/cron/hearing-reminders.ts`

### FR-LEG-011: RTI application lifecycle

- **Trigger / precondition:** `/v1/legal/rti/applications` by `rti_pio` or legal roles.
- **Main flow:** status `received` -> `transferred` / `third_party_consult` / `responded` / `rejected` -> `closed`, enforced by a transition table. Response deadline is 30 days from receipt, 40 days with third-party consultation. Transfer sets a fresh 30-day window for the receiving PIO. First appeal window is 30 days; second appeal window 90 days; first-appeal disposal deadline 30 days. An appeal order must be passed by a different actor from the one who recorded the appeal (maker-checker). A disclosure log is kept.
- **Alternate / error flows:** illegal transitions raise `INVALID_TRANSITION`; same actor raises `MAKER_CHECKER_VIOLATION`.
- **Source (path):** `services/legal-service/src/modules/rti/domain.ts:18-168`, `rti/routes.ts`, `migrations/0019_rti.sql`, `0020_rti_appeal_disposal_deadline.sql`

### FR-LEG-012: e-Courts CNR lookup and cause-list sync

- **Main flow:** `GET /v1/legal/ecourts/cases/:cnr` looks up a CNR. A worker polling loop (default 60 minutes, clamped 5 minutes to 24 hours) updates hearing dates and downloads order PDFs up to 50 MB, with 3 retries and backoff, then skips.
- **Alternate / error flows:** fails closed unless `ECOURTS_ENABLED=true`; calls sit behind a circuit breaker.
- **Source (path):** `services/legal-service/src/modules/ecourts/adapter.ts`, `ecourts/sync-consumer.ts`, `migrations/0015_cause_list_syncs.sql`, `0029_hearings_ecourts_sync_unique.sql`

### FR-LEG-013: Contract clearance hand-off to procurement

- **Main flow:** procurement-service consumes `legal.contract_review.cleared` and stores `{reviewId, contractRef, valueMinor, clearedAt}` in cache for 86400 seconds, with an audit event.
- **Postcondition:** a cached record only. See G-LEG-02: no enforcement caller was found.
- **Source (path):** `services/procurement-service/src/modules/clearance/consumer.ts`, `services/procurement-service/src/topics.ts:132`

### FR-LEG-014: Board decision intake

- **Main flow:** `meeting.decision.legal` opens a pending-review intake item, idempotent per `(tenant, decisionId)`. It never auto-creates a matter. Officers accept or reject at `/v1/legal/board-intake/:id/accept|reject`.
- **Source (path):** `services/legal-service/src/modules/board-intake/consumer.ts`, `board-intake/routes.ts`, `migrations/0018_board_decision_intake.sql`

### FR-LEG-015: Matter documents, legal hold, affidavits

- **Main flow:** versioned documents; a document under legal hold cannot be deleted or have content modified. Affidavits are uploaded in two steps and downloaded through a short-lived, audited URL restricted to legal roles.
- **Source (path):** `services/legal-service/src/modules/documents/domain.ts`, `documents/routes.ts`, `attachments/routes.ts`, `migrations/0016_matter_documents.sql`, `0032_case_attachments.sql`

### FR-LEG-016: Counsel briefs, empanelled advocates, filings, settlements

- **Main flow:** counsel briefs (`/v1/legal/counsel-briefs`), the empanelled-advocate master (`/v1/legal/advocates`, admin write), filings (`/v1/legal/filings`) and settlements (`POST /v1/legal/settlements`) are recorded and listed. Counsel brief and filing events are emitted (`legal.counsel_brief.assigned`, `legal.filing.recorded`).
- **Source (path):** `services/legal-service/src/modules/counsel/`, `advocates/`, `filings/`, `settlements/`, `src/topics.ts`

### FR-LEG-017: Contract document extraction (advisory ML)

- **Main flow:** `POST /v1/contract/documents/:id/extract` (gateway routes this sub-tree to legal-service) extracts clauses and obligations. It is gated by `FEATURE_ML_ENABLED`, returns 503 when the breaker is open or the feature is off and 413 above 100 KB, and redacts PII before the call.
- **Source (path):** `services/legal-service/src/modules/intelligence/routes.ts`, `intelligence/pii-redact.ts`, `services/gateway-service/src/registry.ts:49`

### FR-CRT-001: Register a court case (court-service)

- **Main flow:** CNR is normalised (separators stripped, uppercased) and must be 16 alphanumerics. New cases start `filed`. Case type must be in the tenant's configured `case_type` set when one exists, else module defaults.
- **Source (path):** `services/court-service/src/modules/case-registry/domain.ts:19-60`, `case-registry/routes.ts:36`

### FR-CRT-002: Case lifecycle state machine

- **Main flow:** `filed` -> `registered` -> `admitted` -> `pending`; `pending` -> `part_heard`, `reserved`, `disposed`; `part_heard` -> `reserved`, `pending`, `disposed`; `reserved` -> `disposed`, `part_heard`; `disposed` -> `appealed`; `appealed` -> `pending`.
- **Alternate / error flows:** other moves raise `INVALID_TRANSITION`.
- **Source (path):** `services/court-service/src/modules/case-registry/domain.ts:43-60`, `case-lifecycle/domain.ts`, `case-lifecycle/routes.ts`

### FR-CRT-003: Scrutiny and defects

- **Main flow:** registrar records scrutiny of a filing, raises and resolves defects, and resolves the scrutiny.
- **Source (path):** `services/court-service/src/modules/scrutiny/`, `migrations/0002_court_scrutiny.sql`

### FR-CRT-004: Hearings, outcomes and cause-list

- **Main flow:** schedule, adjourn and record outcome of hearings; generate a cause-list per court per day (id deterministic on tenant, court and date, so regeneration is idempotent); list cases onto it; render PDF.
- **Source (path):** `services/court-service/src/modules/hearing/`, `cause-list/domain.ts`, `cause-list/routes.ts`, `court-documents/routes.ts:35`

### FR-CRT-005: Order issuance with maker-checker and DSC

- **Main flow:** `draft` -> `pending_approval` -> `issued`; the checker may send it back to `draft`; an `issued` order may be `recalled` (terminal). The approver must differ from the maker, compared case-insensitively; a blank id is a violation. DSC verification is available at `/v1/court/orders/:id/verify-dsc`, rate limited to 10 per minute.
- **Alternate / error flows:** `INVALID_ISSUANCE_TRANSITION`; maker-checker violation.
- **Source (path):** `services/court-service/src/modules/order-issuance/domain.ts`, `order-issuance/routes.ts:22-68`, `order-issuance/dsc-verify.ts`, `migrations/0020_court_order_dsc_verification.sql`

### FR-CRT-006: Recorded orders are insert-only

- **Main flow:** the order repository exposes insert, list and get; no update or delete function exists.
- **Source (path):** `services/court-service/src/modules/order/repo.ts`

### FR-CRT-007: Notices, compliance, appeals, evidence, parties, certified copies

- **Main flow:** notices with service-of-process records and status transitions; compliance directions and updates; appeal filed, registered, decided or withdrawn; evidence with SHA-256 content hash; parties with PII encrypted at rest and masked for non-privileged roles (`judge`, `court_admin`, `super_admin` see unmasked); certified copy requests with payment proof and status transitions; land parcels linked to a case.
- **Source (path):** `services/court-service/src/modules/notice/`, `compliance/`, `appeal/`, `evidence/domain.ts`, `party/domain.ts`, `shared/pii-crypto.ts`, `certified-copy/`, `case-parcel/`

### FR-CRT-008: Public case-status lookup

- **Main flow:** anonymous callers look up status under a configurable access mode (`otp`, `captcha`, `open`). OTP is a 6-digit code stored only as a salted SHA-256 hash, compared in constant time, never logged or returned. In production `COURT_OTP_PEPPER` is required.
- **Source (path):** `services/court-service/src/modules/public-lookup/domain.ts`, `public-lookup/routes.ts:47-126`, `migrations/0014_court_otp_hardening.sql`

### FR-CRT-009: Config and court master

- **Main flow:** tenant-scoped config namespaces with presets and deactivation; court and bench master data.
- **Source (path):** `services/court-service/src/modules/config-registry/`, `court-registry/`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-LEG-001 | Case number unique per tenant | `services/legal-service/migrations/0001_init.sql:25-40` |
| BRL-LEG-002 | Case status in `pending`, `disposed`, `appealed`, `stayed`, `settled` | `migrations/0001_init.sql`, `migrations/0024_fix_case_status_check_drift.sql` |
| BRL-LEG-003 | Dispose only from `pending`, `appealed`, `stayed` | `src/modules/cases/domain.ts` |
| BRL-LEG-004 | Contract review clears only from `pending` | `src/modules/contracts/domain.ts` |
| BRL-LEG-005 | Opinion drafts from `sought`, issues from `drafted` | `src/modules/opinions/domain.ts` |
| BRL-LEG-006 | Documents under legal hold cannot be deleted or content-modified | `src/modules/documents/domain.ts` |
| BRL-LEG-007 | Privileged case hidden (404) from non-assigned, non-head roles | `src/modules/cases/access.ts` |
| BRL-LEG-008 | RTI windows: 30 days normal, 40 days third-party, appeals 30 and 90 days | `src/modules/rti/domain.ts:29-38` |
| BRL-LEG-009 | RTI appeal order by a different actor than the recorder | `src/modules/rti/domain.ts:146` |
| BRL-LEG-010 | Limitation alerts at 30, 15, 7 days before deadline | `src/modules/limitations/domain.ts` |
| BRL-LEG-011 | Money stored as bigint paise | `migrations/0021_money_bigint_paise.sql` |
| BRL-CRT-001 | CNR is 16 alphanumerics after normalisation | `services/court-service/src/modules/case-registry/domain.ts:28-37` |
| BRL-CRT-002 | Case lifecycle follows the transition table | `case-registry/domain.ts:43-52` |
| BRL-CRT-003 | Order issuer must differ from order maker (fail closed on blank) | `order-issuance/domain.ts` |
| BRL-CRT-004 | Only one cause-list per court per date | `cause-list/domain.ts` |
| BRL-CRT-005 | Party PII encrypted at rest; unmasked only for `judge`, `court_admin`, `super_admin` | `party/domain.ts`, `shared/pii-crypto.ts`, `party/routes.ts:24` |
| BRL-CRT-006 | Public OTP stored hashed, constant-time compare | `public-lookup/domain.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `cases.legal_cases` | `case_no`, `court`, `status`, `next_date`, `privileged`, `assigned_officer_ids` | Unique `(tenant_id, case_no)` | `services/legal-service/migrations/0001_init.sql`, `0033`, `0034` |
| `hearings.legal_hearings`, `hearings.legal_orders` | `hearing_date`, `status`, `previous_date`; `order_type`, `direction`, compliance fields | Orders gain compliance columns in 0027 | `migrations/0001_init.sql`, `0027_order_compliance_fields.sql` |
| `notices.legal_notices`, `legal_notice_responses` | status `open` | - | `migrations/0001_init.sql` |
| `contracts.legal_contract_reviews`, `legal_clearances` | `value_minor`, `status`, `cleared_at` | - | `migrations/0001_init.sql` |
| `settlements.legal_settlements`, `legal_lok_adalat` | - | Lok Adalat table exists; no route found (G-LEG-06) | `migrations/0001_init.sql` |
| `opinions.legal_opinions` | `status`, `eoffice_file_id` | Two earlier tables exist: `hearings.legal_opinions` (0002) and `opinions.legal_opinions` (0005) | `migrations/0002`, `0005`, `0035_opinion_addressee.sql` |
| `counsel.legal_counsel_briefs`, `counsel.empanelled_advocates` | - | - | `migrations/0006`, `0036` |
| `filings.legal_filings`, `reminders.legal_reminders` | - | - | `migrations/0007`, `0003`, `0030`, `0031` |
| `documents.matter_documents`, `document_versions` | hold flag, version | - | `migrations/0016` |
| `limitations.limitation_rules` | `start_date`, `period_days`, `deadline`, `notifications` | - | `migrations/0017` |
| `rti.rti_applications` and 6 child tables | status, deadlines | - | `migrations/0019`, `0020` |
| `cases.legal_board_decision_intake` | `decision_id` unique per tenant | - | `migrations/0018` |
| `_outbox.messages`, `_inbox.processed` | partitioned outbox | - | `migrations/0012` |
| legal events | `legal.case.date_set`, `legal.contract_review.cleared`, `legal.opinion.issued`, `legal.counsel_brief.assigned`, `legal.filing.recorded`, `legal.rti.transferred`, `legal.rti.responded` | Produced | `services/legal-service/src/topics.ts` |
| legal consumed | `legal.opinion.file_decided`, `meeting.decision.legal` | - | `services/legal-service/src/topics.ts` |
| court tables | cases, hearings, orders, filings, scrutiny, notices, compliance, appeals, evidence, parties, certified copies, parcels, config, public directory | 21 migrations | `services/court-service/migrations/0001`-`0021` |
| court events | `court.case.registered`, `court.case.status_changed`, `court.hearing.scheduled`, `court.hearing.adjourned`, `court.order.recorded`, `court.order.issued`, `court.causelist.generated`, `court.filing.submitted`, `court.notice.issued` and others | Produced; no consumed events | `services/court-service/src/topics.ts` |

## API surface

Gateway prefixes: `/api/v1/legal` to port 3021 and `/api/v1/court` to port 3034 (`services/gateway-service/src/registry.ts:64,84`). All routes below are relative to the service. Roles per Actors table.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/v1/legal/cases`, `/v1/legal/cases/:id` | Register, list, read case | legal; readers incl. `audit_officer` | `legal-service/src/modules/cases/routes.ts:78,152,162` |
| PATCH | `/v1/legal/cases/:id/dispose` | Dispose case | legal | `cases/routes.ts:143` |
| GET, POST | `/v1/legal/case-types`, `/v1/legal/case-types/seed-defaults` | Case type master | admin write | `cases/routes.ts:24-43` |
| GET | `/v1/legal/courts`, `/officers`, `/departments` | Lookup masters | readers | `cases/routes.ts:50-71` |
| POST, PATCH, GET | `/v1/legal/cases/:id/hearings`, `.../adjourn`, `/v1/legal/hearings` | Hearings | legal | `hearings/routes.ts:20-54` |
| POST, GET | `/v1/legal/cases/:id/orders`, `/v1/legal/court-orders` | Orders | legal | `hearings/routes.ts:38,63` |
| POST, GET | `/v1/legal/notices`, `/:id/respond` | Notices | legal | `notices/routes.ts` |
| POST, PATCH | `/v1/legal/contract-reviews`, `/:id/clear` | Contract review | legal | `contracts/routes.ts` |
| POST | `/v1/legal/settlements` | Settlements | legal | `settlements/routes.ts:12` |
| POST, PATCH, GET | `/v1/legal/opinions`, `/:id/draft`, `/issue`, `/submit-approval` | Opinions | legal | `opinions/routes.ts` |
| POST, GET | `/v1/legal/counsel-briefs`, `/v1/legal/filings`, `/v1/legal/advocates` | Briefs, filings, advocates | legal | `counsel/`, `filings/`, `advocates/routes.ts` |
| POST, GET, PATCH, DELETE | `/v1/legal/limitations` | Limitation rules | legal | `limitations/routes.ts` |
| POST, GET, PATCH, DELETE | `/v1/legal/documents`, `/:id/hold`, `/:id/versions` | Documents and hold | legal | `documents/routes.ts` |
| POST, GET | `/v1/legal/cases/:id/affidavits` (+ `/complete`, `/:aid/download`) | Affidavits | legal only | `attachments/routes.ts` |
| GET, POST | `/v1/legal/rti/applications` (+ transfer, third-party-consult, additional-fee, respond, appeals, disclosures) | RTI | `rti_pio`, `rti_appellate` | `rti/routes.ts` |
| GET | `/v1/legal/ecourts/cases/:cnr` | CNR lookup | legal | `ecourts/routes.ts:17` |
| GET, POST | `/v1/legal/board-intake` (+ accept, reject) | Board intake | legal | `board-intake/routes.ts` |
| GET | `/v1/legal/dashboard`, `/v1/legal/hearings/upcoming` | Dashboard, reminders | legal | `dashboard/routes.ts`, `reminders/routes.ts` |
| POST | `/v1/contract/documents/:id/extract` | Advisory extraction | legal | `intelligence/routes.ts:49` |
| POST, GET, PATCH | `/v1/court/cases`, `/:id`, `/:id/status`, `/overdue`, `/analytics`, `/pendency` | Court registry and lifecycle | court roles | `court-service/src/modules/case-registry/routes.ts`, `case-lifecycle/routes.ts` |
| POST, GET, PATCH | `/v1/court/cases/:id/hearings`, `/v1/court/hearings/:id/adjourn`, `/outcome` | Hearings | court roles | `hearing/routes.ts` |
| POST, GET | `/v1/court/cause-lists`, `/:id/items`, `/:id/pdf` | Cause-list | registrar, court_admin | `cause-list/routes.ts`, `court-documents/routes.ts:35` |
| POST, GET | `/v1/court/cases/:id/orders`, `/v1/court/orders/:id` | Record orders | judge, court_admin | `order/routes.ts` |
| PATCH, POST | `/v1/court/orders/:id/submit-for-approval`, `/approve-issue`, `/send-back`, `/recall`, `/verify-dsc` | Issuance | per Actors | `order-issuance/routes.ts:22-68` |
| POST, GET, PATCH | `/v1/court/cases/:id/scrutiny`, `/defects`, `/filings`, `/notices`, `/compliance`, `/evidence`, `/parties`, `/parcels`, `/certified-copies`, `/v1/court/appeals` | Court sub-resources | court roles | respective `routes.ts` |
| POST, GET | `/v1/court/config`, `/v1/court/courts`, `/benches`, `/public-directory` | Master and config | `court_admin` | `config-registry/routes.ts`, `court-registry/routes.ts`, `public-lookup/routes.ts:38` |
| GET, POST | `/v1/court/public/establishments`, `/public/case-status/otp`, `/public/case-status` | Anonymous lookup | public | `public-lookup/routes.ts:47-126` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-LEG-001 | availability | Tier 2, 99.9% availability, p95 read under 300 ms, DLQ zero (stated target in runbook) | `docs/runbooks/legal.md` header; ⚠ ASSUMPTION — verify measured |
| NFR-LEG-002 | availability | court-service Tier 1, same availability and p95 targets | `docs/runbooks/court.md` header; ⚠ ASSUMPTION — verify measured |
| NFR-LEG-003 | security | Tenant isolation by row-level security on both services | `legal-service/migrations/0008`, `0010`; `court-service/migrations/0015` |
| NFR-LEG-004 | security | Rate limit 300 requests per minute per actor on legal-service | `legal-service/src/app.ts:48` |
| NFR-LEG-005 | audit | Every mutation enqueues `audit.event.record` through the outbox | `legal-service/src/modules/contracts/consumer.ts:63-70`; `hearings/consumer.ts:105-110` |
| NFR-LEG-006 | reliability | Commands idempotent via inbox `markProcessed`; outbox published rows purged after 7 days | `legal-service/src/worker.ts`, `shared/outbox.ts` |
| NFR-LEG-007 | security | PII in court parties encrypted at rest; OTP hashed; PII redacted before ML call | `court-service/src/shared/pii-crypto.ts`; `legal-service/src/modules/intelligence/pii-redact.ts` |
| NFR-LEG-008 | resilience | e-Courts calls behind a circuit breaker (5 failures, 30 s open) | `legal-service/src/modules/ecourts/adapter.ts` |
| NFR-LEG-009 | accessibility, i18n | Not specified in the legal or court services; web screens tracked in gap ledger | `docs/gap-ledger/legal.md`, `docs/gap-ledger/court.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline: RTI Act windows, org-hierarchy department check, eOffice opinion approval | no (no segment tests found) |
| psu / section8 / msme / education | No segment-specific branching found in either service. ⚠ ASSUMPTION — verify RTI applicability to PSU and Section 8 bodies | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-LEG-001 | Given an existing case number, when a case is posted again, then the API returns 409 `DUPLICATE_CASE_NO` | FR-LEG-001 |
| AC-LEG-002 | Given a privileged case and a non-assigned `legal_officer`, when the case is read or listed, then it is 404 and absent | FR-LEG-002 |
| AC-LEG-003 | Given a `disposed` case, when dispose is requested again, then `INVALID_STATUS` | FR-LEG-005 |
| AC-LEG-004 | Given a hearing in `scheduled`, when adjourned to a new date, then the hearing is `adjourned`, case `next_date` updated and `legal.case.date_set` emitted | FR-LEG-003 |
| AC-LEG-005 | Given a `pending` contract review, when cleared, then `legal.contract_review.cleared` is emitted with exact paise string; clearing again fails | FR-LEG-007 |
| AC-LEG-006 | Given an opinion `pending_approval`, when eOffice sends approved, then status `issued` and `legal.opinion.issued` emitted | FR-LEG-008 |
| AC-LEG-007 | Given a limitation with a deadline 20 days away, when created, then only 15 and 7 day alerts are scheduled | FR-LEG-009 |
| AC-LEG-008 | Given an RTI application with third-party consult, then the response deadline is 40 days from receipt | FR-LEG-011 |
| AC-LEG-009 | Given an appeal recorded by actor A, when A passes the order, then `MAKER_CHECKER_VIOLATION` | FR-LEG-011 |
| AC-LEG-010 | Given a document under legal hold, when delete is requested, then it is refused | FR-LEG-015 |
| AC-CRT-001 | Given a `filed` case, when moved directly to `pending`, then `INVALID_TRANSITION` | FR-CRT-002 |
| AC-CRT-002 | Given an order `pending_approval` made by user X, when X approves, then the maker-checker violation is raised | FR-CRT-005 |
| AC-CRT-003 | Given the same court and date, when a cause-list is generated twice, then one list exists | FR-CRT-004 |
| AC-CRT-004 | Given a CNR of only 10 characters, when a case is registered, then `INVALID_CNR` | FR-CRT-001 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| G-LEG-01: Case, hearing, order, notice and appeal are modelled in both services with no link or shared id; no court-to-legal event or API exists. A department's legal case cannot be tied to the court's registry record except through the CNR text and the optional e-Courts adapter | structural / missing | `services/court-service/src/topics.ts` (`CONSUMED_EVENTS = {}`); `services/legal-service/src/modules/cases/routes.ts` (no court-service client) |
| G-LEG-02: `legal.contract_review.cleared` is consumed by procurement and cached for 24 h, but `getLegalClearance` has no caller in procurement-service, so no high-value PO gate reads it. The consumer comment says it is used by the PO consumer; the grep shows otherwise. Also `docs/runbooks/legal.md` says contract-service activation is blocked on clearance; contract-service has no consumer of the event | partial / unwired | `services/procurement-service/src/modules/clearance/consumer.ts`; grep of `services/` for `contract_review` finds only legal and procurement |
| G-LEG-03: Limitation alerts are all enqueued once at creation (no scheduled-send time on the outbox message). No periodic limitation sweep exists in the worker, and the `/ops/limitation-sweep-now`, `/ops/heartbeat` and `alert_sent` column described in the runbook were not found in source or migrations. Whether notification-service honours `alertDate` is ⚠ ASSUMPTION — verify | partial / runbook drift | `services/legal-service/src/modules/limitations/consumer.ts:63-136`; `src/worker.ts`; `docs/runbooks/legal.md` FM-01 |
| G-LEG-04: Court topic mismatch. workflow-service listens to `court.case.created`, but court-service emits `court.case.registered` | broken wiring (⚠ verify no other emitter) | `services/workflow-service/src/modules/case-registry/consumer.ts:29`; `services/court-service/src/topics.ts` |
| G-LEG-05: Court events consumed by analytics are `court.case.registered`, `status_changed`, `hearing.scheduled`; other court events have no found consumer | partial | `services/analytics-service/src/topics.ts:45-47` |
| G-LEG-06: `legal_lok_adalat` table exists; no route, command or consumer references it. No settlement list or read route exists | stub | `services/legal-service/migrations/0001_init.sql`; `src/modules/settlements/routes.ts` (one POST only) |
| G-LEG-07: Legal limitation rule master (statutory periods) not found; `periodDays` is caller-supplied | missing | `services/legal-service/src/modules/limitations/validators.ts` ⚠ ASSUMPTION — verify |
| G-LEG-08: Duplicate opinions tables in migrations 0002 (`hearings` schema) and 0005 (`opinions` schema) | schema drift risk | `services/legal-service/migrations/0002_opinions.sql`, `0005_opinions.sql` |
| G-LEG-09: Runbook ops endpoints (`/ops/circuit-breakers`, `/ops/dlq/peek`, `/ops/consumer-status`) not individually verified in source | ⚠ ASSUMPTION — verify | `docs/runbooks/legal.md`, `docs/runbooks/court.md` |
| G-LEG-10: Court runbook says order recording is "legally immutable"; only the repo layer lacks update paths. A database-level guard was not found | partial | `services/court-service/src/modules/order/repo.ts`; `services/court-service/migrations/` |
| G-LEG-11: Gap ledgers list 52 legal and 35 court web-screen items; none found open in the ledger text; BACKEND-VERIFY items not re-checked here | not re-verified | `docs/gap-ledger/legal.md`, `docs/gap-ledger/court.md` |
| G-LEG-12: No BRD located for legal or court | missing source | repo search of `docs/` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Segments: baseline is government department | Product owner | open |
| 2 | Is a legal-to-court link (CNR join) intended, or are the two services deliberately independent? | Legal domain owner | open |
| 3 | Where should the legal clearance be enforced (procurement PO gate or contract activation)? | Procurement and Legal owners | open |
| 4 | Is a scheduled limitation sweep required, as the runbook describes? | Legal domain owner | open |
| 5 | Measured SLO values vs the runbook targets | SRE | open |
| 6 | Statutory limitation periods master and RTI applicability for non-government segments | Legal domain owner | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer (Legal domain) | Initial draft grounded in legal-service and court-service source |
