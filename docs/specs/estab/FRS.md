---
title: "Establishment (eOffice and Estate Administration) Functional Requirements Specification"
doc_type: frs
status: draft
owner: Establishment domain
segments: [govt_dept]   # ⚠ ASSUMPTION — verify: eFile/DAK/RTI/records logic is government-office specific; quarters eligibility has a private grade-band path (S8-G4) but no segment switch was found in estab-service
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/estab-service/src/app.ts
  - services/estab-service/src/worker.ts
  - services/estab-service/src/topics.ts
  - services/estab-service/src/modules/files/routes.ts
  - services/estab-service/src/modules/files/domain.ts
  - services/estab-service/src/modules/files/consumer.ts
  - services/estab-service/src/modules/linkage/routes.ts
  - services/estab-service/src/modules/linkage/consumer.ts
  - services/estab-service/src/modules/approval-rules/routes.ts
  - services/estab-service/src/modules/approval-rules/resolver.ts
  - services/estab-service/src/modules/approval-rules/bands.ts
  - services/estab-service/src/modules/dfa/routes.ts
  - services/estab-service/src/modules/dfa/domain.ts
  - services/estab-service/src/modules/records/routes.ts
  - services/estab-service/src/modules/records/domain.ts
  - services/estab-service/src/modules/legal/routes.ts
  - services/estab-service/src/modules/legal/domain.ts
  - services/estab-service/src/modules/legal/intake-consumer.ts
  - services/estab-service/src/modules/committee/routes.ts
  - services/estab-service/src/modules/operators/routes.ts
  - services/estab-service/src/modules/operators/eligibility.ts
  - services/estab-service/src/modules/handover/routes.ts
  - services/estab-service/src/modules/esign/routes.ts
  - services/estab-service/src/modules/esign/providers.ts
  - services/estab-service/src/modules/quarters/routes.ts
  - services/estab-service/src/modules/quarters/domain.ts
  - services/estab-service/src/modules/quarters/consumer.ts
  - services/estab-service/src/modules/booking/routes.ts
  - services/estab-service/src/modules/booking/domain.ts
  - services/estab-service/src/modules/citizen-lease/routes.ts
  - services/estab-service/src/modules/spaces/routes.ts
  - services/estab-service/src/modules/fleet/routes.ts
  - services/estab-service/src/modules/assets/routes.ts
  - services/estab-service/src/modules/facilities/routes.ts
  - services/estab-service/src/modules/consumables/routes.ts
  - services/estab-service/src/modules/scan-link/routes.ts
  - services/estab-service/migrations/0001_init.sql
  - services/estab-service/migrations/0035_quarters.sql
  - services/estab-service/migrations/0050_booking.sql
  - services/estab-service/migrations/0061_estab_classification_restricted.sql
  - packages/eoffice-sdk/src/contracts.ts
  - services/hrms-service/src/modules/service-book/routes.ts
  - services/hrms-service/src/modules/seniority/routes.ts
  - services/hrms-service/src/modules/deputation/routes.ts
  - services/hrms-service/src/modules/apar/routes.ts
  - services/hrms-service/src/modules/manpower-planning/routes.ts
  - services/smarttransfer-service/src/topics.ts
  - services/smarttransfer-service/src/modules/movement/routes.ts
  - docs/runbooks/estab.md
  - docs/gap-ledger/estab.md
  - docs/gap-ledger/establishment.md
  - docs/specs/hrms/FRS.md
  - docs/specs/estab-inv-int-go-live/requirements.md
---

# Establishment (eOffice and Estate Administration) Functional Requirements Specification

## Purpose

This document states, from source, what the Establishment module of CivitasOne does today and what it does not do yet. It is for product owners, analysts, QA and reviewers. Behaviour claims cite a path. Anything that has no code is listed under Gaps and is not described as built.

## Scope

**In scope: `estab-service`** (`services/estab-service/`). It owns the government office backbone and the estate-administration features that share its database `civitas_estab`:

- eFile and noting lifecycle, DAK (inward and dispatch), DFA (draft for approval), correspondence, structured references, e-sign, scanned-document linking.
- Cross-module eFile linkage: any module raises an eFile and gets the decision back by callback.
- Approval matrix (amount-banded approval chains), eOffice operators and desks, charge handover, legacy-file migration register.
- Records management: retention category, weed-out, record room, archival, annual review.
- Committees, meetings, resolutions, compliance; court cases and RTI.
- Estate administration: residential quarters, office spaces, vehicles and fleet, guest house, library, consumables, facility booking, citizen property lease.

**Out of scope here, covered elsewhere:**

- Service book, seniority, deputation, APAR (the ACR successor), transfer/promotion execution and manpower planning live in `hrms-service`, not `estab-service`. They are specified in `docs/specs/hrms/FRS.md`. This FRS lists them only as linked modules (see [HR linkage](#hr-linkage-what-estab-does-and-does-not-own)).
- SmartTransfer OS (`services/smarttransfer-service/`) is a separate service at milestone M01 (cycle create only). See Gaps.
- Web screens (`apps/web/src/app/(app)/estab/`) were not read for this version.

Segments: written against the government-department baseline. ⚠ ASSUMPTION — verify other segments (see Segment variations).

## Module overview

Establishment is the eOffice spine of the suite. Finance, procurement, HR, grants, assets, legal and contract modules raise an eFile through `POST /v1/estab/files/from-module`. The file moves through notings and an approval chain, and the decision returns to the source module on a per-type callback topic (`packages/eoffice-sdk/src/contracts.ts`, `services/estab-service/src/modules/linkage/consumer.ts`).

The service follows the platform async pattern. Mutating routes validate, publish a command and answer 202. A worker consumer applies the change in a transaction, writes the outbox and audit event (`services/estab-service/src/app.ts`, `services/estab-service/src/worker.ts`, `services/estab-service/src/topics.ts`). Reads are synchronous. Tenant isolation uses a per-request tenant GUC and Postgres row-level security (`services/estab-service/src/app.ts`, migrations `0006_rls_tenant_isolation.sql`, `0029_rls_full_tenant_isolation.sql`, `0044_force_rls_sec_009.sql`).

Operational facts (dependencies, failure modes, dashboards) are in `docs/runbooks/estab.md`. The governing BRD is `docs/product/CIVITASONE-MASTER-BRD.md`. ⚠ ASSUMPTION — verify: no Establishment-specific BRD exists under `docs/product/`, so requirement-to-BRD traceability is not available. The sprint-readiness requirements for go-live are in `docs/specs/estab-inv-int-go-live/requirements.md`.

## Actors & permissions

Role strings are the literals in `requireRole(...)` arrays. Each route module declares its own arrays, so one role has different reach per module. `super_admin` is in nearly every array.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `estab_officer` | Create files, add and submit notings, move, close, recall and reopen files, register DAK and dispatch, draft DFAs, add references and correspondence, run committees, RTI and court cases, book vehicles, rooms and library | Approve or sign a DFA; write approval rules; weed-out (records roles only); change licence-fee rates | `services/estab-service/src/modules/files/routes.ts:78`, `services/estab-service/src/modules/dfa/routes.ts:15` |
| `estab_deputy_secretary` | Same file actions as `estab_officer` on files, correspondence, e-sign and scan-link; approve, return and sign a DFA (in `APPROVER_ROLES` only) | Draft a DFA (not in `DRAFTER_ROLES`); committee, RTI, court case, approval-rule and records routes (not in those arrays) | `services/estab-service/src/modules/files/routes.ts:78`, `services/estab-service/src/modules/dfa/routes.ts:16` |
| `estab_admin` | All estab writes, including approval rules, e-sign configuration, record category and weed-out, licence-fee rates, classified-file access | n/a | `services/estab-service/src/modules/approval-rules/routes.ts:17`, `services/estab-service/src/modules/esign/routes.ts:9`, `services/estab-service/src/modules/quarters/routes.ts:25` |
| `estab_division_admin` | Enrol and update eOffice operators; create charge handovers; migration register; read held-file counts | Open or move files by role (not in the file `ESTAB_ROLES` array) | `services/estab-service/src/modules/operators/routes.ts:13`, `services/estab-service/src/modules/handover/routes.ts:12`, `services/estab-service/src/modules/files/routes.ts:433` |
| `records_officer` | Assign record category, propose and approve weed-out, record-room, archive, NAI transfer | File notings and movement | `services/estab-service/src/modules/records/routes.ts:28` |
| `section_officer` | Read the register and dashboard | Any write | `services/estab-service/src/modules/register/routes.ts:15`, `services/estab-service/src/modules/dashboard/routes.ts:7` |
| `quarter_officer`, `fleet_officer`, `space_officer`, `store_officer` | Domain writes for quarters, fleet, spaces and consumables respectively | Other estab writes | `services/estab-service/src/modules/quarters/routes.ts:18`, `services/estab-service/src/modules/fleet/routes.ts:15`, `services/estab-service/src/modules/spaces/routes.ts:21`, `services/estab-service/src/modules/consumables/routes.ts:15` |
| `audit_officer` | Read-only across files, DFA, records, committees, quarters, fleet, bookings | Any write | `services/estab-service/src/modules/files/routes.ts:79` |
| `employee` | Apply for a quarter; request a space; report a maintenance issue; list and book facilities; request a lease | Allot, occupy or vacate | `services/estab-service/src/modules/quarters/routes.ts:19`, `services/estab-service/src/modules/spaces/routes.ts:22`, `services/estab-service/src/modules/booking/routes.ts:16` |
| `citizen` | Browse and book facilities, own bookings only; view leases and file a lease request | Approve a booking; read others' bookings | `services/estab-service/src/modules/booking/routes.ts:16`, `services/estab-service/src/modules/booking/routes.ts:24`, `services/estab-service/src/modules/citizen-lease/routes.ts:13` |
| `finance_officer`, `finance_admin` | Record payment on a booking; raise a file from the finance module | Approve a booking | `services/estab-service/src/modules/booking/routes.ts:19`, `services/estab-service/src/modules/linkage/routes.ts:17` |
| `hr_officer`, `hr_admin`, `procurement_officer`, `procurement_admin`, `grant_officer`, `grant_admin` | Raise an eFile for their module; read it and its decision log | Operate the file inside estab | `services/estab-service/src/modules/linkage/routes.ts:17` |
| `service_account` | Raise a file on behalf of a source module with a supplied initiator; read classified files | n/a | `services/estab-service/src/modules/linkage/routes.ts:17`, `services/estab-service/src/modules/linkage/routes.ts:29` |
| `tenant_admin` | Read and write approval rules | File operation | `services/estab-service/src/modules/approval-rules/routes.ts:17` |
| `knowledge_admin` | Open and read Confidential and above files | Other estab writes | `services/estab-service/src/modules/files/domain.ts:15` |

⚠ ASSUMPTION — verify: the Keycloak realm role list matches these literals. This FRS does not cross-check identity-service.

## Functional behaviours

### FR-ESTAB-001: Create and classify an eFile

- **Trigger / precondition:** An `estab_officer`, `estab_admin`, `estab_deputy_secretary` or `super_admin` submits a new file.
- **Main flow:**
  1. `POST /v1/estab/files` checks the caller's clearance for the chosen classification, validates and publishes `estab.file.create`; the route answers 202.
  2. The consumer inserts the file, assigns the file number and sets a due date 15 calendar days after creation.
  3. The file holds a file type from `main`, `part`, `volume`, `linked`, `standing_guard`, `ephemeral`. `PATCH /v1/estab/files/:id/type` changes it.
  4. `POST /v1/estab/files/:id/volumes` and `/parts` open child files whose numbers derive from the base number as `<base>/Vol-<roman>` and `<base>(Part-<n>)`.
  5. `POST /v1/estab/files/:id/links` links two files.
- **Alternate / error flows:**
  - A classification the caller may not open returns 403 `FORBIDDEN`.
  - A missing parent returns 404 `PARENT_FILE_NOT_FOUND`; a missing link target returns 404 `TARGET_FILE_NOT_FOUND`.
  - `GET /v1/estab/files/duplicate-check` lets the caller check for a duplicate subject before creating.
- **Postcondition:** A file row exists in `files.estab_files` with status `draft`, `active`, `closed` or `archived`.
- **Source (path):** `services/estab-service/src/modules/files/routes.ts:82`, `services/estab-service/src/modules/files/domain.ts:42`, `services/estab-service/src/modules/files/domain.ts:67`, `services/estab-service/src/modules/files/domain.ts:84`

### FR-ESTAB-002: Write, submit and sign notings with a tamper-evident chain

- **Trigger / precondition:** A file is open (not `closed`, `archived` or `disposed`).
- **Main flow:**
  1. `POST /v1/estab/files/:id/notings` adds a note. Note types are `yellow`, `green`, `remark`, `order`. Statuses are `draft`, `submitted`, `approved`, `rejected`.
  2. `POST /v1/estab/files/:id/submit-for-approval` submits the draft. Only the officer who wrote the draft may submit it.
  3. Each approval on the approval chain emits `estab.file.level_approved`, and the consumer signs the note green. The manual route `POST /v1/estab/files/:id/notings/:notingId/sign` does the same for the current approver.
  4. Signing computes `sha256(notingId:body:officerId:prevHash:signedAtMs)` and stores `dsc_hash`, `prev_hash` and `chain_seq`. Each green note links to the previous green note on the same file.
- **Alternate / error flows:**
  - Any action on a read-only file returns 409 `FILE_READ_ONLY`.
  - A non-author submit returns 403 `NOT_NOTING_AUTHOR`.
  - Signing a note that is not the latest unsigned note returns 409 `NOT_LATEST_UNSIGNED_NOTING`.
  - Signing by an officer who is not the current approver returns 403 `NOT_CURRENT_APPROVER`; if the workflow service cannot confirm, the route returns 503 `WORKFLOW_UNAVAILABLE`.
  - A rejection (`estab.file.reject`) sets the note `rejected` and returns the file to `draft`; a return sets the note back to `draft`.
- **Postcondition:** A signed note is immutable. A database trigger blocks update or delete of a frozen note (migration 0007) and a guard blocks `TRUNCATE` on notings.
- **Source (path):** `services/estab-service/src/modules/files/routes.ts:112`, `services/estab-service/src/modules/files/routes.ts:168`, `services/estab-service/src/modules/files/routes.ts:187`, `services/estab-service/src/modules/files/consumer.ts:27`, `services/estab-service/src/modules/files/consumer.ts:269`, `services/estab-service/src/modules/files/consumer.ts:310`, `services/estab-service/src/modules/files/domain.ts:98`, `services/estab-service/migrations/0011_noting_truncate_guard.sql`

### FR-ESTAB-003: Move, recall, close and reopen a file

- **Trigger / precondition:** An estab role acts on an open file.
- **Main flow:**
  1. `PATCH /v1/estab/files/:id/move` forwards the file to another officer and writes a movement row; `GET /v1/estab/files/:id/movements` returns the trail.
  2. `PATCH .../recall` takes a file back; `PATCH .../close` closes it; `PATCH .../reopen` reopens a closed file.
  3. Closing requires a record category (see FR-ESTAB-009).
- **Alternate / error flows:**
  - A receiver who is not an active eOffice operator returns 422 `NOT_AN_OPERATOR`.
  - A receiver whose clearance is below the file classification returns 422 `INSUFFICIENT_CLEARANCE`.
  - A close with no record category writes an audit event `close_rejected_no_record_category` and leaves the file open (the consumer returns without error).
- **Postcondition:** The file status and custody match the last accepted command.
- **Source (path):** `services/estab-service/src/modules/files/routes.ts:212`, `services/estab-service/src/modules/files/routes.ts:235`, `services/estab-service/src/modules/files/routes.ts:523`, `services/estab-service/src/modules/files/consumer.ts:452`

### FR-ESTAB-004: Register DAK, open a file from DAK, and dispatch

- **Trigger / precondition:** An inward letter arrives, or an officer sends an outward letter.
- **Main flow:**
  1. `POST /v1/estab/inward` registers a DAK entry; the service allocates a DAK number and a barcode of the form `DAK-<dakNo with / replaced by ->`.
  2. `POST /v1/estab/inward/:id/open-file` opens a file from the DAK; `POST /v1/estab/files/:id/attach-receipt` and `POST /v1/estab/inward/detach` attach and detach a DAK.
  3. `POST /v1/estab/inward/:id/reclassify` changes the DAK classification; only the DAK's dealing hand may do it.
  4. `POST /v1/estab/dispatch` creates a dispatch; `POST /v1/estab/dispatch/delivery` records delivery. `GET /v1/estab/inward/:id/movements` shows the DAK trail.
  5. An inward DAK also arrives from the citizen module on `citizen.rti.filed` (see FR-ESTAB-011).
- **Alternate / error flows:** A DAK already linked to a file returns 409 `DAK_ALREADY_LINKED`; an unknown DAK returns 404 `INWARD_NOT_FOUND`; a DAK without a dealing hand returns 409 `NO_DEALING_HAND`; a non-dealing-hand reclassify returns 403 `FORBIDDEN`.
- **Postcondition:** The DAK, its movements and any linked file are consistent.
- **Source (path):** `services/estab-service/src/modules/files/routes.ts:268`, `services/estab-service/src/modules/files/routes.ts:285`, `services/estab-service/src/modules/files/routes.ts:344`, `services/estab-service/src/modules/files/routes.ts:351`, `services/estab-service/src/modules/files/dak-auto.ts:18`

### FR-ESTAB-005: Raise an eFile from another module and return the decision

- **Trigger / precondition:** An officer or service account in a source module needs formal approval.
- **Main flow:**
  1. The source module calls `POST /v1/estab/files/from-module` (rate limit 30 per minute) with a source ref type, ref id, amount, forward-to officer and classification.
  2. For an officer (not a `service_account`), the service takes the initiator from the session and resolves the employee id from HRMS. The forward-to officer must exist in HRMS.
  3. The service resolves the approval chain from the approval matrix (FR-ESTAB-006) and creates the file with `source_ref_type`, `source_ref_id` and the chain.
  4. On the final approval, the consumer signs the green note and emits a decision callback on the type's topic, then writes a row to `files.module_decision_log` with decision, callback topic, noting id, DSC hash and reason code.
  5. `GET /v1/estab/files/by-ref` and `GET /v1/estab/files/:id/decision-log` let the source module read status and decisions.
- **Alternate / error flows:**
  - The initiator cannot be the same person as the forward-to officer: 422 `INITIATOR_EQUALS_APPROVER`.
  - A caller not linked to an employee record: 422 `ACTOR_NOT_EMPLOYEE`. A supplied initiator that is not the caller: 403 `INITIATOR_MISMATCH`.
  - HRMS down: 503 `HRMS_UNAVAILABLE`.
  - Once a tenant has enrolled operators, the forward-to officer must be an active operator (422 `NOT_AN_OPERATOR`) and the initiator must hold initiate rights (422 `CANNOT_INITIATE`).
  - A source type whose decision no module consumes is rejected and an audit event `raise_rejected_no_decision_consumer` is written (fail-closed, R21).
  - The decision may be `approved`, `rejected` or `returned`.
- **Postcondition:** The source module receives exactly one decision per approval, and the decision is logged.
- **Source (path):** `services/estab-service/src/modules/linkage/routes.ts:39`, `services/estab-service/src/modules/linkage/consumer.ts:34`, `services/estab-service/src/modules/linkage/consumer.ts:137`, `packages/eoffice-sdk/src/contracts.ts:45`, `packages/eoffice-sdk/src/contracts.ts:85`

### FR-ESTAB-006: Maintain the approval matrix

- **Trigger / precondition:** An `estab_admin`, `tenant_admin` or `super_admin` defines how a source type routes by amount.
- **Main flow:**
  1. `POST /v1/estab/approval-rules` and `PATCH /v1/estab/approval-rules/:id` write a rule with source type, minimum and maximum amount (minor units), ordered approver steps and priority.
  2. `GET /v1/estab/approval-rules/resolve` returns the rule that applies to a source type and amount.
  3. The resolver picks the matching band. On an overlap it takes the highest minimum, then the lowest priority number. No match returns null and the caller uses the chain it supplied.
- **Alternate / error flows:** A new rule whose band overlaps an active rule of the same source type is refused. A chain naming a role outside the configured catalogue returns 422 `UNKNOWN_APPROVER_ROLE`. The catalogue is a built-in floor (`DEFAULT_APPROVER_ROLES`: `estab_admin`, `estab_deputy_secretary`, `estab_division_admin`) unioned with the tenant's identity RBAC roles; `ESTAB_APPROVER_ROLES`, when set, overrides it outright (`loadApproverRoleCatalogue`). If identity-service cannot answer, the catalogue degrades to the floor.
- **Postcondition:** Rules resolve deterministically; resolved rules are cached for 60 seconds.
- **Source (path):** `services/estab-service/src/modules/approval-rules/routes.ts:60`, `services/estab-service/src/modules/approval-rules/resolver.ts:15`, `services/estab-service/src/modules/approval-rules/bands.ts:12`, `services/estab-service/src/modules/approval-rules/roleCatalogue.ts`

### FR-ESTAB-007: Draft for approval (DFA)

- **Trigger / precondition:** A drafter prepares an outward communication for approval.
- **Main flow:**
  1. `POST /v1/estab/dfa` creates a DFA with a gapless number `DFA/<TYPE>/<year>/<5-digit serial>`; a linked file must exist and the drafter must have clearance for it.
  2. `PATCH /v1/estab/dfa/:id` edits while `draft` or `returned`; each change writes a version (`GET /v1/estab/dfa/:id/versions`).
  3. `POST .../submit` moves to `pending_approval`. An approver calls `.../approve` or `.../return`. An approved DFA is then `.../sign` and `.../dispatch`.
  4. An approval has a modality: `approved`, `approved_with_conditions` or `partially_approved`; the condition text is part of the disposal record.
- **Alternate / error flows:** A drafter approving or signing their own DFA returns 403 `MAKER_CHECKER_VIOLATION`. A missing linked file returns 422 `FILE_NOT_FOUND`.
- **Postcondition:** A DFA follows `draft`, `pending_approval`, `approved` or `returned`, then `signed`, then `dispatched`.
- **Source (path):** `services/estab-service/src/modules/dfa/routes.ts:79`, `services/estab-service/src/modules/dfa/domain.ts:3`, `services/estab-service/src/modules/dfa/domain.ts:57`, `services/estab-service/src/modules/dfa/routes.ts:41`

### FR-ESTAB-008: Operators, desks, handover and legacy migration

- **Trigger / precondition:** A division sets up who may work files, or an officer leaves a post.
- **Main flow:**
  1. `POST /v1/estab/operators` and `PATCH /v1/estab/operators/:id` enrol and update an operator with desks and a clearance level (1 to 4). `GET /v1/estab/operators/eligibility` and `/v1/estab/officers/resolve` answer who may hold or initiate.
  2. Clearance rank maps from classification: `public` and `restricted` 1, `confidential` 2, `secret` 3, `top_secret` 4. An operator's rank is the highest across their active desks.
  3. `POST /v1/estab/handovers` moves a set of files from one officer to another in a batch, one movement per file and one audit event per batch.
  4. `POST /v1/estab/migration` registers a legacy file; `POST /v1/estab/migration/:id/link` links it to a new eFile.
- **Alternate / error flows:** A handover with the same from and to officer returns 400. Operator checks apply only after a tenant has enrolled operators (greenfield tenants are not blocked).
- **Postcondition:** Custody and eligibility are consistent with the operator register.
- **Source (path):** `services/estab-service/src/modules/operators/routes.ts:60`, `services/estab-service/src/modules/operators/eligibility.ts:87`, `services/estab-service/src/modules/handover/routes.ts:29`, `services/estab-service/src/modules/migration/routes.ts:22`

### FR-ESTAB-009: Records retention, weed-out, record room and archival

- **Trigger / precondition:** A file is to be closed, or a closed file reaches review.
- **Main flow:**
  1. `POST /v1/estab/files/:id/record-category` assigns category A to E. The default mapping from classification is `top_secret` A, `secret` B, `confidential` C, anything else D.
  2. Retention is A permanent, B 10 years, C 5, D 3, E 1. The review-due date is the start date plus the retention years.
  3. `POST /v1/estab/weedout` proposes destruction; `.../approve` or `.../reject` decides; `.../destroy` records destruction. Statuses are `proposed`, `approved`, `rejected`, `destroyed`.
  4. `POST /v1/estab/files/:id/transfer-to-record-room`, `/record-requisitions` and `/record-requisitions/return` manage the record room. `POST .../archive` and `.../nai-transfer` archive, and `GET /v1/estab/archival/nai-due` lists files due for National Archives transfer.
  5. `POST /v1/estab/records-officer` names the records officer; `POST /v1/estab/annual-reviews` records the annual review.
- **Alternate / error flows:** Weeding a category A record returns `PERMANENT_RECORD`; no review date returns `NO_REVIEW_DATE`; destruction before the review-due date returns `RETENTION_NOT_ELAPSED`; a weed-out not in the right state returns `INVALID_STATE`.
- **Postcondition:** No file is weeded early and no file is closed without a category.
- **Source (path):** `services/estab-service/src/modules/records/domain.ts:17`, `services/estab-service/src/modules/records/domain.ts:80`, `services/estab-service/src/modules/records/routes.ts:33`, `services/estab-service/src/modules/records/consumer.ts:78`

### FR-ESTAB-010: Committees, meetings, resolutions and compliance

- **Trigger / precondition:** An estab officer runs a committee.
- **Main flow:**
  1. `POST /v1/estab/committees`, `POST /v1/estab/committees/:id/meetings`, `POST /v1/estab/meetings/:id/resolutions`, `PATCH /v1/estab/meetings/:id/minutes` and `POST /v1/estab/meetings/:id/attendance` record the committee cycle.
  2. `PATCH /v1/estab/meetings/:id/governance-link` links or unlinks the meeting-service meeting that carries the minutes of meeting.
  3. `GET /v1/estab/compliance` lists compliance items; `POST /v1/estab/compliance/:id/comply` marks one complied.
- **Alternate / error flows:** Reads need `READER_ROLES`; writes need `ESTAB_ROLES`.
- **Postcondition:** Resolutions emit `estab.resolution.created`.
- **Source (path):** `services/estab-service/src/modules/committee/routes.ts:19`, `services/estab-service/src/modules/committee/routes.ts:52`, `services/estab-service/src/topics.ts:141`

### FR-ESTAB-011: Court cases and RTI

- **Trigger / precondition:** An RTI application is filed in the citizen module or an officer logs one; a court case is registered.
- **Main flow:**
  1. `POST /v1/estab/rti` creates an RTI request; the response deadline is 30 calendar days after creation. `PATCH /v1/estab/rti/:id/respond` records the response. A filing from the citizen module arrives on `citizen.rti.filed`.
  2. `POST /v1/estab/court-cases` registers a case; `PATCH /v1/estab/court-cases/:id/date` sets the next hearing date and emits `estab.court_case.date_set`.
- **Alternate / error flows:** none found beyond role checks.
- **Postcondition:** RTI created and responded events are emitted (`estab.rti.created`, `estab.rti.responded`).
- **Source (path):** `services/estab-service/src/modules/legal/routes.ts:12`, `services/estab-service/src/modules/legal/domain.ts:1`, `services/estab-service/src/modules/legal/intake-consumer.ts:12`

### FR-ESTAB-012: Correspondence, "papers under consideration" and references

- **Trigger / precondition:** An officer adds incoming or outgoing correspondence or marks papers under consideration (PUC) on a file.
- **Main flow:** `POST /v1/estab/files/:id/correspondence` adds an item. `POST /v1/estab/files/:id/puc` marks and `DELETE .../puc/:correspondenceId` unmarks. `POST /v1/estab/references` and `/references/remove` link a note or file to another with a structured reference; reads are under `/v1/estab/files/:fileId/references` and `/v1/estab/notings/:noteId/references`.
- **Alternate / error flows:** none found.
- **Postcondition:** Correspondence and references are listed with the file.
- **Source (path):** `services/estab-service/src/modules/correspondence/routes.ts:15`, `services/estab-service/src/modules/referencing/routes.ts:34`

### FR-ESTAB-013: E-sign

- **Trigger / precondition:** An `estab_admin` sets the sign mode; a signer signs a subject.
- **Main flow:** `PUT /v1/estab/esign/config` sets mode `disabled`, `optional` or `mandatory`. `POST /v1/estab/esign/sign` signs a subject with a method and provider; `GET /v1/estab/esign/:subjectType/:subjectId` reads the signature record.
- **Alternate / error flows:** none found.
- **Postcondition:** A signature row binds the signer and certificate data to the subject hash.
- **Source (path):** `services/estab-service/src/modules/esign/routes.ts:15`, `services/estab-service/src/modules/esign/domain.ts:10`, `services/estab-service/src/modules/esign/providers.ts:1`
- **Note:** The only providers in source are mocks that return a clearly marked fake CMS (see Gaps).

### FR-ESTAB-014: Residential quarters

- **Trigger / precondition:** An employee applies for a quarter; an officer allots it.
- **Main flow:**
  1. `POST /v1/estab/quarters` adds a quarter. `POST /v1/estab/quarter-allotments` lets an employee apply.
  2. Allotment status follows `applied`, `waitlisted`, `allotted`, `occupied`, `vacation_notice`, `vacated`; `cancelled` is reachable from `applied`, `waitlisted` and `allotted`. Routes: `PATCH .../allot`, `.../occupy`, `.../vacation-notice`, `.../vacate`, `.../cancel`.
  3. Eligibility score is pay level times a weight plus seniority months times a weight (defaults 10 and 1; weights come from configuration). A tenant on private grade bands passes a numeric `rank` instead of a pay level.
  4. `POST /v1/estab/quarter-licence-fees` sets an effective-dated licence-fee rate (admin only). On vacate after the due date the consumer computes an overstay penalty as overstay days times the daily rate times a multiplier (default 2) and stores one penalty row.
- **Alternate / error flows:** An approver who is the applicant returns `MAKER_CHECKER_VIOLATION`. An invalid state change returns `INVALID_TRANSITION`. An overlapping rate returns 409 `LICENCE_FEE_OVERLAP`; a range ending before it starts returns 400 `INVALID_RANGE`.
- **Postcondition:** At most one valid status path per allotment; penalties and rates use integer minor units.
- **Source (path):** `services/estab-service/src/modules/quarters/routes.ts:29`, `services/estab-service/src/modules/quarters/domain.ts:21`, `services/estab-service/src/modules/quarters/domain.ts:56`, `services/estab-service/src/modules/quarters/consumer.ts:274`, `services/estab-service/migrations/0035_quarters.sql`

### FR-ESTAB-015: Office spaces, fleet, vehicles, guest house, library, consumables

- **Trigger / precondition:** An estab or domain officer maintains the estate registers.
- **Main flow:**
  1. **Spaces:** buildings, floors, rooms and seats are created under `/v1/estab/spaces/...`. An allotment moves `request`, `allot`, `occupy`, `release` or `cancel`. `GET /v1/estab/spaces/availability` shows free seats. Any reader may report a maintenance request; an estab role updates its status.
  2. **Fleet:** fuel logs, trip logs (create and complete), vehicle documents and a driver roster under `/v1/estab/...`.
  3. **Vehicles:** `POST /v1/estab/vehicles`, `POST /v1/estab/vehicle-bookings`, `PATCH .../return`. A booking overlap emits `estab.vehicle.conflict`.
  4. **Guest house:** guest houses and rooms, room booking with `approve`, `reject`, `checkin`, `checkout`. A room overlap emits `estab.room.conflict`.
  5. **Library:** add, edit and withdraw books; issue, return and renew. A renewal that does not extend the loan is a no-op.
  6. **Consumables:** items and stock transactions; a transaction that takes stock to the reorder level sets a reorder flag and emits `estab.consumable.reorder_required`.
- **Alternate / error flows:** none found beyond role checks and status guards.
- **Postcondition:** Registers reflect the last accepted command.
- **Source (path):** `services/estab-service/src/modules/spaces/routes.ts:26`, `services/estab-service/src/modules/fleet/routes.ts:20`, `services/estab-service/src/modules/assets/routes.ts:16`, `services/estab-service/src/modules/facilities/routes.ts:28`, `services/estab-service/src/modules/consumables/routes.ts:42`, `services/estab-service/src/modules/facilities/consumer.ts:213`

### FR-ESTAB-016: Facility booking and citizen property lease

- **Trigger / precondition:** A citizen or employee books a facility or requests a lease.
- **Main flow:**
  1. An admin creates a facility with `POST /v1/estab/booking/facilities`. A requester creates a booking, checks availability (`GET .../facilities/:id/availability`) and submits it.
  2. Booking status follows `draft`, `submitted`, `approved`, `payment_pending`, `confirmed`, `completed`. `cancelled` leads to `refund_initiated` and `refunded`.
  3. Amount is rate per hour times hours plus a security deposit, in minor units. A cancel refunds the booking amount in full more than 7 days before the event, half from 3 to 7 days, and nothing under 3 days; the security deposit is always refunded.
  4. `POST .../bookings/:id/pay` records payment; only admin and finance roles may.
  5. `POST /v1/estab/citizen-lease/properties`, `/leases`, `/leases/:id/payments`, `/requests` and `.../review` and `.../complete` run the lease and its request cycle.
- **Alternate / error flows:** A slot that overlaps a confirmed booking or a blocked slot is unavailable. Hours outside operating hours fail validation. Citizens see only their own bookings and leases (the query is filtered by actor unless the caller is admin or audit).
- **Postcondition:** Booking numbers come from a database sequence (`BK-YYYY-000123`).
- **Source (path):** `services/estab-service/src/modules/booking/routes.ts:91`, `services/estab-service/src/modules/booking/domain.ts:21`, `services/estab-service/src/modules/booking/domain.ts:87`, `services/estab-service/src/modules/citizen-lease/routes.ts:97`

### FR-ESTAB-017: Search, register, dashboard, notifications and scan-link

- **Trigger / precondition:** An officer searches or reviews the register.
- **Main flow:** `GET /v1/estab/files`, `/files/mine`, `/files/search`, `/dak`, `/notings`, `/dispatch`, `/register`, `/dashboard` and `/notifications` serve lists. Reads of files at Confidential or above need a classified-access role in addition to desk clearance. `GET /internal/v1/scan-link/clearance` and `/lookup` serve the scanning integration; `GET /v1/estab/files/:id/scanned-documents` lists scans.
- **Alternate / error flows:** An attachment download with no stored content returns 409 `NO_CONTENT_REF`; insufficient clearance returns 403 `FORBIDDEN`.
- **Postcondition:** Reads respect classification and tenant.
- **Source (path):** `services/estab-service/src/modules/files/routes.ts:397`, `services/estab-service/src/modules/files/routes.ts:468`, `services/estab-service/src/modules/files/routes.ts:539`, `services/estab-service/src/modules/scan-link/routes.ts:34`, `services/estab-service/src/modules/dashboard/routes.ts:7`

### HR linkage: what estab does and does not own

The topics the user may expect in an Establishment module (service book, posting and transfer, seniority, deputation, ACR/APAR, sanctioned strength) are not owned by `estab-service`. Their location in source:

| Process | Where it lives | Estab involvement | Source (path) |
|---|---|---|---|
| Service book | `hrms-service`: `GET/POST /v1/hrms/employees/:id/service-book`, entry attest | None | `services/hrms-service/src/modules/service-book/routes.ts:46` |
| Transfer, promotion, disciplinary, special leave, recruitment decision | `hrms-service` raises an eFile through estab and consumes `hrms.<type>.file_decided` | Raise and callback (FR-ESTAB-005) | `packages/eoffice-sdk/src/contracts.ts:51` |
| Seniority list and DPC eligibility | `hrms-service`: `/v1/hrms/seniority`, `/v1/hrms/seniority/generate`, `/v1/hrms/dpc/eligibility` | None | `services/hrms-service/src/modules/seniority/routes.ts:118` |
| Deputation | `hrms-service`: `/v1/hrms/employees/:id/deputations`, repatriate, cancel | None | `services/hrms-service/src/modules/deputation/routes.ts:72` |
| APAR (annual performance appraisal report) | `hrms-service`: `/v1/hrms/apar` with self, reporting, reviewing, accept, representation and finalise | None | `services/hrms-service/src/modules/apar/routes.ts:382` |
| Sanctioned versus filled strength | `hrms-service` manpower plan fields `sanctionedStrength`, `filledStrength`, `requiredStrength` | None | `services/hrms-service/src/modules/manpower-planning/routes.ts` |
| Bulk transfer and posting cycles | `smarttransfer-service` (cycle create only) | Raise type `hr_transfer_order` and `hr_posting_cycle` exist but are not consumed on main | `services/smarttransfer-service/src/modules/movement/routes.ts:22`, `services/smarttransfer-service/src/topics.ts` |

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ESTAB-001 | A file in status `closed`, `archived` or `disposed` takes no noting, submission, signing or movement. Reopen is the only way back for a closed file. | `services/estab-service/src/modules/files/domain.ts:32` |
| BRL-ESTAB-002 | Only the author of a draft note may submit it. Only the current approver on the file's approval chain may sign, and only the latest unsigned note. | `services/estab-service/src/modules/files/routes.ts:180`, `services/estab-service/src/modules/files/routes.ts:202` |
| BRL-ESTAB-003 | Each signed green note stores a hash that includes the previous green note's hash, so a rewrite breaks every later link. A signed note and the notings table cannot be changed or truncated. | `services/estab-service/src/modules/files/domain.ts:98`, `services/estab-service/migrations/0011_noting_truncate_guard.sql` |
| BRL-ESTAB-004 | File due date defaults to 15 calendar days from creation (the code notes this simplifies "15 working days"). | `services/estab-service/src/modules/files/domain.ts:84` |
| BRL-ESTAB-005 | Confidential, Secret and Top Secret files can be created or read only by `knowledge_admin`, `estab_admin` or `super_admin`, on top of desk clearance. The default classification is Ordinary (stored `public`). | `services/estab-service/src/modules/files/domain.ts:15`, `services/estab-service/src/modules/linkage/routes.ts:29` |
| BRL-ESTAB-006 | The initiator and the forward-to officer of a module-raised file must be different people; for an officer caller the initiator comes from the session, never the request body. | `services/estab-service/src/modules/linkage/routes.ts:82` |
| BRL-ESTAB-007 | An eFile may be raised only for a source type whose decision a module consumes. Types not consumed on main are `hr_transfer_order` and `hr_posting_cycle`; a deployment can opt them in with `EXTRA_DECISION_CONSUMED_REF_TYPES`. | `packages/eoffice-sdk/src/contracts.ts:85`, `packages/eoffice-sdk/src/contracts.ts:96` |
| BRL-ESTAB-008 | Approval bands are half-open `[min, max)` in minor units. New overlapping bands of one source type are refused; legacy overlaps resolve by highest minimum then lowest priority. | `services/estab-service/src/modules/approval-rules/bands.ts:12`, `services/estab-service/src/modules/approval-rules/resolver.ts:27` |
| BRL-ESTAB-009 | A DFA cannot be approved or signed by its drafter. | `services/estab-service/src/modules/dfa/routes.ts:41` |
| BRL-ESTAB-010 | A quarter allotment approver cannot be the applicant. | `services/estab-service/src/modules/quarters/domain.ts:37` |
| BRL-ESTAB-011 | A file cannot be closed until it has a record category. Category A is never weeded. Destruction waits for the review-due date. | `services/estab-service/src/modules/files/consumer.ts:452`, `services/estab-service/src/modules/records/domain.ts:80` |
| BRL-ESTAB-012 | The RTI response deadline is 30 calendar days from creation. | `services/estab-service/src/modules/legal/domain.ts:1` |
| BRL-ESTAB-013 | Booking refund: more than 7 days before the event 100 percent, 3 to 7 days 50 percent, under 3 days 0; the security deposit is always returned. | `services/estab-service/src/modules/booking/domain.ts:87` |
| BRL-ESTAB-014 | Licence-fee rates for a quarter type must not overlap in time. | `services/estab-service/src/modules/quarters/routes.ts:140`, `services/estab-service/migrations/0049_licence_fee_no_overlap.sql` |
| BRL-ESTAB-015 | Money is held in integer minor units (paise). Overstay and booking amounts use integer or bigint math. | `services/estab-service/src/modules/quarters/domain.ts:84`, `services/estab-service/src/modules/booking/domain.ts:46` |
| BRL-ESTAB-016 | Operator and clearance checks apply only once a tenant has enrolled at least one operator. | `services/estab-service/src/modules/linkage/routes.ts:90` |

## Data & events

Schemas in `civitas_estab`: `files`, `committee`, `assets`, `facilities`, `legal`, `quarters`, `fleet`, `spaces`, `consumables`, `booking`, `citizen_lease`, `_outbox`, `_inbox` (`services/estab-service/migrations/`).

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `files.estab_files` | file no, subject, classification, status, file type, due date, `source_ref_type`, `source_ref_id`, current holder | Status `draft`, `active`, `closed`, `archived`; classification includes `restricted` after migration 0061 | `services/estab-service/migrations/0001_init.sql:14`, `services/estab-service/migrations/0061_estab_classification_restricted.sql` |
| `files.estab_notings` | note type, status, body, `dsc_hash`, `prev_hash`, `chain_seq`, `e_signed` | Immutable once signed | `services/estab-service/migrations/0001_init.sql:34`, `services/estab-service/src/modules/files/consumer.ts:27` |
| `files.estab_inward`, `files.estab_dispatch`, `files.estab_file_movements`, `files.estab_inward_movements` | DAK number, barcode, dealing hand, movement trail | | `services/estab-service/migrations/0001_init.sql:51`, `services/estab-service/migrations/0003_file_movements.sql`, `services/estab-service/migrations/0014_csmop_hardening.sql:38` |
| `files.module_decision_log` | file, source ref, decision, callback topic, noting, DSC hash, reason code | One row per decision callback | `services/estab-service/migrations/0007_module_linkage_immutability.sql:69` |
| `files.estab_approval_rule` | source type, min and max amount, steps, priority, workflow code | | `services/estab-service/migrations/0008_approval_rules.sql:7` |
| `files.estab_dfa`, `estab_dfa_version`, `estab_dfa_template` | DFA no, status, modality, condition text | | `services/estab-service/migrations/0009_dfa_handover_operators.sql:16`, `services/estab-service/migrations/0018_dfa_hardening.sql:16`, `services/estab-service/migrations/0026_eoffice_parity.sql:9` |
| `files.estab_file_operator`, `estab_charge_handover`, `estab_migration_register`, `estab_org_unit` | desks, clearance level, handover batch | `0027_drop_org_unit_use_hrms.sql` moves the org hierarchy to HRMS | `services/estab-service/migrations/0009_dfa_handover_operators.sql:50`, `services/estab-service/migrations/0027_drop_org_unit_use_hrms.sql` |
| `files.estab_file_record`, `estab_weedout`, `estab_record_requisition`, `estab_archival`, `estab_records_officer`, `estab_annual_review` | category, review-due date, weed-out status | | `services/estab-service/migrations/0013_records_retention.sql:10`, `services/estab-service/migrations/0022_record_room.sql:19`, `services/estab-service/migrations/0023_archival_nai.sql:5` |
| `files.estab_sign_config`, `estab_signature` | mode, provider, certificate data | | `services/estab-service/migrations/0016_esign.sql` |
| `legal.estab_rti_requests`, `legal.estab_court_cases`, `legal.estab_case_dates` | RTI deadline, status; next hearing date | | `services/estab-service/migrations/0001_init.sql:289` |
| `quarters.estab_quarters`, `estab_quarter_allotments`, `estab_licence_fee_rates`, `estab_overstay_penalties` | status, vacation due date, rate window, penalty | | `services/estab-service/migrations/0035_quarters.sql` |
| `booking.*`, `citizen_lease.*`, `spaces.*`, `fleet.*`, `consumables.*` | see module tables | | `services/estab-service/migrations/0036_fleet.sql`, `services/estab-service/migrations/0037_spaces.sql`, `services/estab-service/migrations/0041_consumables.sql`, `services/estab-service/migrations/0050_booking.sql`, `services/estab-service/migrations/0051_citizen_lease.sql` |
| Commands (about 130) | `estab.file.create`, `estab.noting.sign`, `estab.quarter.allot`, `estab.dfa.approve` and others | Published by routes, applied by consumers | `services/estab-service/src/topics.ts:3` |
| Events emitted | `estab.file.created`, `estab.file.moved`, `estab.rti.created`, `estab.rti.responded`, `estab.rti.overdue` (emitted by the RTI overdue sweep, `services/estab-service/src/modules/legal/sweep.ts`), `estab.resolution.created`, `estab.court_case.date_set`, `estab.room.conflict`, `estab.vehicle.conflict`, `estab.space.seat.allotted`, `estab.space.seat.released`, `estab.space.maintenance.raised`, `estab.library.returned`, `estab.library.renewed`, `estab.consumable.reorder_required` | | `services/estab-service/src/topics.ts:136` |
| Events consumed | `citizen.rti.filed`, `estab.file.approve`, `estab.file.reject`, `estab.file.level_approved` | Approve, reject and level-approved come from the workflow service ⚠ ASSUMPTION — verify the publisher | `services/estab-service/src/topics.ts:152`, `services/estab-service/src/modules/files/consumer.ts:22` |
| Decision callbacks emitted | `finance.sanction.file_decided`, `finance.payment.file_decided`, `finance.reappropriation.file_decided`, `procurement.award.file_decided`, `procurement.po.file_decided`, `hrms.promotion.file_decided`, `hrms.transfer.file_decided`, `hrms.disciplinary.file_decided`, `hrms.leave_special.file_decided`, `hrms.recruitment.file_decided`, `grant.scheme.file_decided`, `grant.disbursement.file_decided`, `asset.disposal.file_decided`, `legal.opinion.file_decided`, `contract.award.file_decided` | Plus `hrms.transfer_order.file_decided` and `hrms.posting_cycle.file_decided` (not consumed on main) | `packages/eoffice-sdk/src/contracts.ts:45` |
| Audit event | `audit.event.record` | Written for each mutation, including refusals | `services/estab-service/src/modules/files/consumer.ts:19` |

## API surface

All paths are under `/v1/estab` unless noted. Auth is a bearer token resolved by `authPlugin`; roles are listed in Actors & permissions. About 215 route registrations were counted by grep over `routes.ts` files; ⚠ ASSUMPTION — verify the count. The table lists route families; each module's `routes.ts` is the complete list.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/files`, `/files/:id`, `/files/mine`, `/files/search` | Create, read, list and search files | `ESTAB_ROLES` write; `READER_ROLES` read | `services/estab-service/src/modules/files/routes.ts:82` |
| POST | `/files/:id/notings`, `/files/:id/submit-for-approval`, `/files/:id/notings/:notingId/sign` | Notings | `ESTAB_ROLES` | `services/estab-service/src/modules/files/routes.ts:112` |
| PATCH | `/files/:id/move`, `/close`, `/recall`, `/reopen`, `/type` | Custody and status | `ESTAB_ROLES` | `services/estab-service/src/modules/files/routes.ts:212` |
| POST, GET | `/inward`, `/dispatch`, `/dak`, `/inward/:id/open-file`, `/inward/:id/reclassify` | DAK and dispatch | `ESTAB_ROLES` write | `services/estab-service/src/modules/files/routes.ts:344` |
| POST, GET | `/files/from-module`, `/files/by-ref`, `/files/:id/decision-log` | Cross-module linkage | `INITIATOR_ROLES` | `services/estab-service/src/modules/linkage/routes.ts:39` |
| GET, POST, PATCH | `/approval-rules`, `/approval-rules/resolve` | Approval matrix | `ADMIN_ROLES` write | `services/estab-service/src/modules/approval-rules/routes.ts:25` |
| GET, POST, PATCH | `/dfa`, `/dfa/:id/{submit,approve,return,sign,dispatch}`, `/dfa-templates` | DFA | drafter and approver sets | `services/estab-service/src/modules/dfa/routes.ts:46` |
| GET, POST, PATCH | `/operators`, `/operators/eligibility`, `/officers/resolve`, `/handovers`, `/migration` | Operators, handover, migration | `estab_division_admin`, `estab_admin` | `services/estab-service/src/modules/operators/routes.ts:21` |
| POST, GET | `/files/:id/record-category`, `/weedout`, `/record-requisitions`, `/files/:id/archive`, `/records-officer`, `/annual-reviews` | Records | `records_officer`, `estab_admin` | `services/estab-service/src/modules/records/routes.ts:33` |
| POST, GET, PATCH | `/committees`, `/meetings`, `/compliance`, `/rti`, `/court-cases` | Committee and legal | `ESTAB_ROLES` write | `services/estab-service/src/modules/committee/routes.ts:19`, `services/estab-service/src/modules/legal/routes.ts:12` |
| PUT, GET, POST | `/esign/config`, `/esign/sign`, `/esign/:subjectType/:subjectId` | E-sign | `SIGN_ROLES`; config `estab_admin` | `services/estab-service/src/modules/esign/routes.ts:15` |
| POST, GET, PATCH | `/quarters`, `/quarter-allotments`, `/quarter-licence-fees` | Quarters | `ESTAB_ROLES`; rates admin | `services/estab-service/src/modules/quarters/routes.ts:29` |
| POST, GET, PATCH | `/spaces/*`, `/fuel-logs`, `/trip-logs`, `/vehicle-documents`, `/driver-roster`, `/vehicles`, `/vehicle-bookings`, `/guesthouses`, `/room-bookings`, `/library/*`, `/consumables` | Estate registers | per module | `services/estab-service/src/modules/spaces/routes.ts:26` |
| POST, GET, PATCH | `/booking/facilities`, `/booking/bookings`, `/citizen-lease/*` | Booking and lease | `CITIZEN_ROLES`, `ADMIN_ROLES` | `services/estab-service/src/modules/booking/routes.ts:91`, `services/estab-service/src/modules/citizen-lease/routes.ts:81` |
| GET | `/internal/v1/scan-link/clearance`, `/internal/v1/scan-link/lookup` | Scanner integration | internal; role check on supplied roles | `services/estab-service/src/modules/scan-link/routes.ts:34` |
| GET | `/ready`, `/ops/*` | Health and ops | none | `services/estab-service/src/app.ts:57` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-ESTAB-001 | Availability, performance | Tier 1: 99.9 percent availability, p95 read under 500 ms, command commit under 5 s, zero hash-chain breaks (stated in the runbook, not measured here) | Runbook dashboards `estab-overview`, `estab-hashchain` (`docs/runbooks/estab.md:3`) |
| NFR-ESTAB-002 | Security, isolation | Every request sets a tenant GUC; tables use row-level security, forced on the later estate tables | Migrations `0006`, `0029`, `0030`, `0040`, `0044`; `services/estab-service/src/app.ts:48` |
| NFR-ESTAB-003 | Security | Request body capped at 1 MiB; global rate limit 200 per minute; linkage raise 30 per minute | `services/estab-service/src/app.ts:39`, `services/estab-service/src/app.ts:56`, `services/estab-service/src/modules/linkage/routes.ts:39` |
| NFR-ESTAB-004 | Audit, tamper evidence | Noting hash chain per file; every mutation and refusal writes `audit.event.record`; chain failure is a P0 security incident (CERT-In Directions 2022 per runbook) | `docs/runbooks/estab.md:42`, `services/estab-service/src/modules/files/consumer.ts` |
| NFR-ESTAB-005 | Reliability | Outbox with partitioned `_outbox.messages`, inbox idempotency via `markProcessed`, DLQ for failed commands | Migration `0032_partition_outbox.sql`, `services/estab-service/src/modules/files/consumer.ts:269` |
| NFR-ESTAB-006 | Accessibility, i18n | WCAG 2.2 AA and Indian-language coverage for estab screens | ⚠ ASSUMPTION — verify; web app not read for this FRS |
| NFR-ESTAB-007 | Capacity | No capacity target (files, notings, concurrent officers) was found | ⚠ ASSUMPTION — verify; owner to set |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline: eFile, SO, US and DS chain, CSMOP file types, record retention schedule, RTI 30-day deadline, 7th CPC pay level for quarter eligibility | Yes, from source |
| psu, section8, msme, education | No segment switch in `estab-service`. The only variation is the quarters `rank` input for private grade bands (S8-G4). Whether these segments use eOffice or estate features is not stated in files read | No. ⚠ ASSUMPTION — verify |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ESTAB-001 | Given an `estab_officer` without a classified-access role, when they create a Confidential file, then the call returns 403 `FORBIDDEN`. | FR-ESTAB-001, BRL-ESTAB-005 |
| AC-ESTAB-002 | Given a base file `F-12`, when a volume is opened, then its number is `F-12/Vol-I`; a second volume is `F-12/Vol-II`. | FR-ESTAB-001 |
| AC-ESTAB-003 | Given a draft note by officer A, when officer B submits it, then the call returns 403 `NOT_NOTING_AUTHOR`. | FR-ESTAB-002, BRL-ESTAB-002 |
| AC-ESTAB-004 | Given two signed green notes on one file, when the second hash is recomputed from its stored inputs, then it equals `dsc_hash` and its `prev_hash` equals the first note's hash. | FR-ESTAB-002, BRL-ESTAB-003 |
| AC-ESTAB-005 | Given a closed file, when an officer adds a note, then the call returns 409 `FILE_READ_ONLY`. | FR-ESTAB-002, BRL-ESTAB-001 |
| AC-ESTAB-006 | Given a file with no record category, when a close is processed, then the file stays open and an audit event `close_rejected_no_record_category` exists. | FR-ESTAB-003, BRL-ESTAB-011 |
| AC-ESTAB-007 | Given a finance officer raising a file with the same person as initiator and forward-to officer, when the call is made, then it returns 422 `INITIATOR_EQUALS_APPROVER`. | FR-ESTAB-005, BRL-ESTAB-006 |
| AC-ESTAB-008 | Given an eFile raised for `hr_transfer` and then approved, when the final approval is processed, then `hrms.transfer.file_decided` is emitted with the DSC hash and one `module_decision_log` row exists. | FR-ESTAB-005 |
| AC-ESTAB-009 | Given an eFile raised for `hr_transfer_order` on a deployment without `EXTRA_DECISION_CONSUMED_REF_TYPES`, when it is raised, then it is refused and audit `raise_rejected_no_decision_consumer` exists. | FR-ESTAB-005, BRL-ESTAB-007 |
| AC-ESTAB-010 | Given an active rule for `[0, 500000)` paise, when a rule for `[400000, null)` of the same source type is created, then it is refused. | FR-ESTAB-006, BRL-ESTAB-008 |
| AC-ESTAB-011 | Given a DFA drafted by officer A, when A calls approve, then it returns 403 `MAKER_CHECKER_VIOLATION`. | FR-ESTAB-007, BRL-ESTAB-009 |
| AC-ESTAB-012 | Given a category A record, when a weed-out is approved, then it is refused with `PERMANENT_RECORD`. | FR-ESTAB-009 |
| AC-ESTAB-013 | Given a category D record reviewed before its three-year review-due date, when destruction is attempted, then it is refused with `RETENTION_NOT_ELAPSED`. | FR-ESTAB-009 |
| AC-ESTAB-014 | Given an RTI created on 1 January, when the deadline is read, then it is 31 January. | FR-ESTAB-011, BRL-ESTAB-012 |
| AC-ESTAB-015 | Given an employee applicant, when the same user tries to allot their own application, then the call is refused with `MAKER_CHECKER_VIOLATION`. | FR-ESTAB-014, BRL-ESTAB-010 |
| AC-ESTAB-016 | Given a licence-fee rate effective 1 April to 31 March, when a second rate for the same quarter type overlaps, then it returns 409 `LICENCE_FEE_OVERLAP`. | FR-ESTAB-014, BRL-ESTAB-014 |
| AC-ESTAB-017 | Given a booking cancelled 10 days before the event, when the refund is computed, then the booking amount and the security deposit are both returned; at 2 days only the deposit is returned. | FR-ESTAB-016, BRL-ESTAB-013 |
| AC-ESTAB-018 | Given a citizen, when they list bookings, then only their own appear. | FR-ESTAB-016 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Service book, seniority, deputation, APAR and sanctioned strength are not in `estab-service` | Not an estab feature; built in `hrms-service`. There is no estab-owned posting register, establishment control or sanctioned-post register | `services/hrms-service/src/modules/`, `services/estab-service/src/modules/` |
| SmartTransfer OS: transfer orders and posting cycles | Partial. Only cycle create exists; other entities have tables and frozen contracts but no write path; no `smarttransfer.*` event is emitted and no decision consumer exists | `services/smarttransfer-service/src/topics.ts`, `packages/eoffice-sdk/src/contracts.ts:76` |
| `estab.rti.overdue` event and RTI overdue sweep | RESOLVED (DEF-59): hourly worker sweep emits the event once per overdue RTI (migration 0063). Remaining: runbook FM-04 still names the stale table `estab.rti_applications` and an `/ops/rti-sweep-now` endpoint that do not exist. Was: declared, never emitted. The runbook describes a sweep job, `/ops/rti-sweep-now` and a table `estab.rti_applications`; none was found in source (real table is `legal.estab_rti_requests`). Runbook is stale or the job is unbuilt | `services/estab-service/src/topics.ts:143`, `docs/runbooks/estab.md:227` |
| E-sign providers | Mock only. Aadhaar eSign and DSC providers return a marked fake CMS; no CCA-licensed provider is wired | `services/estab-service/src/modules/esign/providers.ts:1` |
| Approver-role catalogue | Built, with an open policy point. A default floor plus identity RBAC roles constrains chains (owner decisions B2 and B22); a role outside it returns 422. Whether the floor and identity list are the right authority for each tenant is not confirmed. `docs/gap-ledger/estab.md:96` (ledger entry for this item) predates B2/B22 and still says the list ships empty, so it is stale and is not cited as current | `services/estab-service/src/modules/approval-rules/roleCatalogue.ts` (`DEFAULT_APPROVER_ROLES`, `loadApproverRoleCatalogue`) |
| Direct sign of a yellow draft | Policy open. Server-side `canSubmit` and `canSign` flags are not on the file read; the ledger asks whether the author, the current approver or any estab officer may sign. The code now enforces current-approver and latest-unsigned checks, so the ledger text may be stale | `docs/gap-ledger/estab.md:738`, `services/estab-service/src/modules/files/routes.ts:187` |
| Classification at DAK registration | Missing by owner decision pending; classification is chosen when the file is opened | `docs/gap-ledger/estab.md:375` |
| Department master | Partial. Department is a pick-list of enrolled operator divisions in the web; the service does not reject a department outside the master; the authoritative master (operator divisions or HRMS departments) is undecided | `docs/gap-ledger/estab.md:864` |
| Division admin handover scope | Partial. Any `estab_division_admin` can move any officer's files tenant-wide | `docs/gap-ledger/estab.md:2745`, `services/estab-service/src/modules/handover/routes.ts:12` |
| Guest house room directory and tariff | Partial. A room-add command and route now exist; the ledger asks who maintains rooms and whether check-out charges come from a tariff. Check-out charges are still entered by the officer | `docs/gap-ledger/estab.md:952`, `docs/gap-ledger/estab.md:1025`, `services/estab-service/src/modules/facilities/routes.ts:58` |
| Restricted classification tier | Ledger says no tier exists; migration 0061 and the clearance map now include `restricted` (rank 1, equal to `public`). Whether that satisfies the owner's intent is open. Ledger entry may be stale | `docs/gap-ledger/estab.md:831`, `services/estab-service/migrations/0061_estab_classification_restricted.sql`, `services/estab-service/src/modules/operators/eligibility.ts:88` |
| File SLA | Simplified. The 15-day due date is calendar days, not working days; no sweep or breach event for overdue files was found | `services/estab-service/src/modules/files/domain.ts:84` |
| Quarters seniority input | Caller supplied. Eligibility score uses `payLevel` and seniority months from the payload; estab does not read them from HRMS | `services/estab-service/src/modules/quarters/domain.ts:56` |
| Establishment sprint-readiness items | Open as per `docs/specs/estab-inv-int-go-live/requirements.md` (E2E 0 percent at assessment time); current status of each item was not re-verified | `docs/specs/estab-inv-int-go-live/requirements.md:1` |
| Gap ledger status | 153 of 164 `GAP-ESTAB-*` items are ticked closed; the 11 others are `[~]` partial or blocked on owner decisions, listed above where they affect behaviour | `docs/gap-ledger/estab.md` |
| Web accessibility and Indian-language coverage | Not assessed in this version | n/a |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No Establishment BRD exists; trace requirements to the master BRD once section numbers are agreed. | Establishment domain | open |
| 2 | Keycloak realm role names match the literals in `requireRole` arrays. | Identity owner | open |
| 3 | `estab.file.approve`, `estab.file.reject` and `estab.file.level_approved` are published by the workflow service (publisher not traced). | Workflow owner | open |
| 4 | The route count (about 215) is a grep of literal registrations, not a runtime count. | Establishment domain | open |
| 5 | The user-expected "Establishment" scope (service book, seniority, deputation, APAR, sanctioned strength) is HR. Should a separate Establishment-control spec exist, or should the HRMS FRS carry it? | Product owner | open |
| 6 | Whether a sanctioned-post register and posting register must be added to estab. | Product owner | open |
| 7 | Whether the RTI overdue sweep is built elsewhere (for example a scheduler service) or unbuilt. | Establishment domain | open |
| 8 | Which segments beyond `govt_dept` use eOffice and estate features. | Product owner | open |
| 9 | No capacity target or p95 measurement exists; the runbook SLO is stated, not verified. | SRE | open |
| 10 | The ledger entries marked partial may be stale against current code (approver-role catalogue at ledger line 96, restricted tier, sign checks, room add); re-verify before closing. | Establishment domain | open |
| 11 | WCAG 2.2 AA and Indian-language coverage of estab screens. | UX lead | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft grounded in estab-service source, eoffice-sdk contracts, runbook and gap ledger |
