---
title: "Inspection: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Inspection domain
segments: [govt_dept]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/standards/templates/TEMPLATE-frs.md
  - docs/standards/DOC-STANDARD.md
  - docs/standards/STYLE-GUIDE.md
  - docs/runbooks/inspection.md
  - docs/gap-ledger/inspection.md
  - services/inspection-service/src/topics.ts
  - services/inspection-service/src/app.ts
  - services/inspection-service/src/worker.ts
  - services/inspection-service/src/shared/licence.ts
  - services/inspection-service/src/modules/universe/routes.ts
  - services/inspection-service/src/modules/risk/routes.ts
  - services/inspection-service/src/modules/risk/domain.ts
  - services/inspection-service/src/modules/risk/consumer.ts
  - services/inspection-service/src/modules/planning/routes.ts
  - services/inspection-service/src/modules/planning/domain.ts
  - services/inspection-service/src/modules/planning/consumer.ts
  - services/inspection-service/src/modules/assignment/routes.ts
  - services/inspection-service/src/modules/assignment/domain.ts
  - services/inspection-service/src/modules/assignment/consumer.ts
  - services/inspection-service/src/modules/assignment/tada-integration.ts
  - services/inspection-service/src/modules/checklist/routes.ts
  - services/inspection-service/src/modules/checklist/domain.ts
  - services/inspection-service/src/modules/sync/routes.ts
  - services/inspection-service/src/modules/sync/domain.ts
  - services/inspection-service/src/modules/evidence/routes.ts
  - services/inspection-service/src/modules/evidence/domain.ts
  - services/inspection-service/src/modules/execution/routes.ts
  - services/inspection-service/src/modules/execution/domain.ts
  - services/inspection-service/src/modules/execution/consumer.ts
  - services/inspection-service/src/modules/findings/routes.ts
  - services/inspection-service/src/modules/findings/domain.ts
  - services/inspection-service/src/modules/findings/consumer.ts
  - services/inspection-service/src/modules/capa/routes.ts
  - services/inspection-service/src/modules/capa/domain.ts
  - services/inspection-service/src/modules/enforcement/routes.ts
  - services/inspection-service/src/modules/enforcement/domain.ts
  - services/inspection-service/src/modules/enforcement/consumer.ts
  - services/inspection-service/src/modules/licence/routes.ts
  - services/inspection-service/src/modules/licence/domain.ts
  - services/inspection-service/src/modules/survey/routes.ts
  - services/inspection-service/src/modules/survey/domain.ts
  - services/inspection-service/src/modules/telemetry/routes.ts
  - services/inspection-service/src/modules/reports/routes.ts
  - services/inspection-service/src/modules/reports/domain.ts
  - services/inspection-service/src/modules/encroachment/routes.ts
  - services/inspection-service/src/modules/encroachment/domain.ts
  - services/inspection-service/src/modules/illegal-construction/routes.ts
  - services/inspection-service/src/modules/illegal-construction/domain.ts
  - services/inspection-service/src/modules/dashboard/routes.ts
  - services/inspection-service/migrations/
  - services/field-service/src/modules/
  - apps/web/src/app/(app)/inspection/
---

# Inspection: Functional Requirements Specification

## Purpose

This spec states what the Inspection module does today, taken from the source of `inspection-service`. It is for product owners, testers and engineers who need each behaviour, rule and role of the regulatory-inspection lifecycle in one place. It separates what is built from what is not; unbuilt or partly built items are in [Gaps](#gaps). Each claim cites a path. No requirement is invented.

## Scope

In scope: all 18 modules under `services/inspection-service/src/modules/`: universe (regulated entities, inspection types, provisions, vocabularies), risk, planning, assignment (assignment, tour plans, geo-attendance), checklist, sync, evidence, execution, findings, CAPA, enforcement, licence, survey, telemetry, reports, encroachment, illegal-construction and dashboard.

Out of scope:

- `services/field-service` is a separate service for field-agent tasks, routes, visits and sync (`services/field-service/src/modules/`: `tasks`, `routes`, `visits`, `sync`). It has no code link to inspection-service in the files read, so it is not specified here. ⚠ ASSUMPTION — verify that no cross-call exists.
- The web screens (`apps/web/src/app/(app)/inspection/`) are named only to show which API routes have a UI today (see [Gaps](#gaps)).
- Mobile (Flutter) client behaviour. Only the server contract is described (`services/inspection-service/src/modules/checklist/mobile-contract.ts`, `mobile-sync-adapter.ts` exist; their contents were not read in this draft).

Segment: written for `govt_dept` (inspector, penalty, encroachment and illegal-construction flows are government-regulator shaped). Other segments are not verified (see [Segment variations](#segment-variations)).

## Module overview

`inspection-service` owns the `civitas_inspection` database (`docs/runbooks/inspection.md`). Writes follow the platform pattern: an HTTP route validates with zod, publishes a command and returns 202; a worker consumer writes inside a transaction and emits events through the transactional outbox (`services/inspection-service/src/topics.ts`, header comment; `services/inspection-service/src/worker.ts`). The HTTP app registers 18 route modules (`services/inspection-service/src/app.ts`). Reads are served directly by the routes.

Lifecycle, end to end:

1. Universe: entities subject to inspection, inspection types and legal provisions are set up.
2. Risk and planning: risk scores and an approved plan choose who to inspect.
3. Assignment: inspectors are assigned; tour plans and geo-attendance support field visits.
4. Checklist and execution: a versioned template becomes a checklist instance bound to an inspection; the inspection moves through its state machine.
5. Findings, evidence, CAPA, enforcement, licence: violations are recorded, notices issued and followed up.
6. Reports: a reviewable inspection report with observations.

Upstream and downstream:

- workflow-service decides plan approval (consumed `inspection.plan.approval_decided`; `topics.ts`).
- hrms-service supplies leave periods over HTTP and consumes the TA/DA claim command (`services/inspection-service/src/modules/assignment/consumer.ts:78-100`, `tada-integration.ts`).
- Governing BRD: ⚠ ASSUMPTION — verify. No inspection BRD was found in `docs/`; the code cites requirement numbers ("Req 4.1", "SVC-106") from a spec that was not located.

## Actors & permissions

Roles are string checks via `requireRole` in each `routes.ts`. `tenant_admin` and `super_admin` appear in every list.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `inspector` | Read assignments, tour plans, inspections, findings, CAPA; start/complete assigned inspections; create findings and reports; upload evidence; mark geo-attendance; submit tour plans; sync | Create inspections, assign inspectors, approve tour plans, finalize, create templates, plans or penalty rates | `modules/execution/routes.ts:49-64`, `modules/assignment/routes.ts:44-50`, `modules/findings/routes.ts:43-49` |
| `supervising_officer` | Create inspections; assign inspectors; generate tour plans; approve tour plans; read inspections and reports | Conduct or finalize inspections; no access to findings, CAPA or evidence routes | `modules/execution/routes.ts:49`, `modules/assignment/routes.ts:44`, `modules/reports/routes.ts:24` |
| `reviewing_officer` | Submit for review; finalize inspections; verify evidence; approve or reject reports; write CAPA, enforcement, licence, encroachment, illegal-construction records | Conduct (start/complete) an inspection; finalize one he conducted (maker-checker) | `modules/execution/routes.ts:52-61`, `modules/reports/routes.ts:23`, `modules/execution/domain.ts` (`assertMakerCheckerForFinalization`) |
| `planning_officer` | Create, edit and submit inspection plans | Not in any other route list read, except risk scoring (`PLANNING_ROLES` in `modules/risk/routes.ts`; list contents not read) | `modules/planning/routes.ts:47-50` |
| `inspection_admin` | Template create/publish; risk model config; penalty rates; encroachment removals; illegal-construction confirm/actions; override conducting | n/a | `modules/checklist/routes.ts:55`, `modules/enforcement/routes.ts:37`, `modules/encroachment/routes.ts:49`, `modules/execution/domain.ts` (`CONDUCT_OVERRIDE_ROLES`) |
| `audit_officer` | Read evidence and chain of custody | Upload or verify evidence | `modules/evidence/routes.ts:49-52` |
| `tenant_admin`, `super_admin` | All of the above role lists | n/a | each `routes.ts` |

Tenant isolation is by an `app.tenant_id` GUC per request plus row-level security (`services/inspection-service/src/app.ts` RLS hooks; migrations `0016_force_rls_inspection_domain.sql`, `0029_sec_002_rls_isolation.sql`, `0030_force_rls_sec_009.sql`).

## Functional behaviours

Every write returns 202 after validation; state is applied asynchronously by the consumer of the same module.

### FR-INSP-001: Maintain the inspection universe and legal basis

- **Trigger / precondition:** Admin-capable role calls the universe write routes.
- **Main flow:**
  1. Create or patch a regulated entity (`POST/PATCH /v1/inspection/entities`); patch uses optimistic locking on `version` (`topics.ts` `entityUpdate`).
  2. Create inspection types with `applicableEntityTypes`, `requiredCompetencies`, `defaultTemplateIds`, `regulatoryBasis` (`inspectionTypeCreate`).
  3. Create provisions (`actReference`, `sectionNumber`, `penaltyClause`, `severityClassification`) and upsert controlled vocabularies by category+code.
- **Alternate / error flows:** Stale `version` on patch is rejected (⚠ ASSUMPTION — verify exact error code in `modules/universe/consumer.ts`).
- **Postcondition:** `entityCreated` / `entityUpdated` events emitted.
- **Source (path):** `modules/universe/routes.ts:159-253`, `modules/universe/domain.ts`, `migrations/0001_universe_schema.sql`

### FR-INSP-002: Risk model and score

- **Trigger / precondition:** `inspection_admin` configures a model; planning-capable role triggers compute.
- **Main flow:**
  1. Configure a model of weighted factors; weights must sum to 1.0 within 0.001 (`INVALID_WEIGHT_SUM`).
  2. Compute a score for one entity (`POST /v1/inspection/risk/scores/compute`); score = round(sum of weight x raw score). Previous score is kept for trend.
  3. `riskScoreComputed` is emitted.
- **Alternate / error flows:** A missing raw score counts as 0 (`risk/domain.ts`).
- **Postcondition:** Score persisted in `risk.risk_scores`.
- **Source (path):** `modules/risk/domain.ts`, `modules/risk/consumer.ts:140-160`, `migrations/0002_risk_schema.sql`
- **Note:** The raw score for every factor is currently a constant 50. See [Gaps](#gaps).

### FR-INSP-003: Inspection plan with approval

- **Trigger / precondition:** `planning_officer` creates a plan (name, period, risk threshold, last-inspection-before, mandatory frequency, optional entity list).
- **Main flow:**
  1. Plan starts `draft`; only drafts are editable (`PLAN_NOT_MODIFIABLE`).
  2. Submit moves it to `pending_approval` and publishes a workflow submission to workflow-service.
  3. The workflow decision event moves it to `active` (approved) or back to `draft` (rejected); `planApproved` is emitted on approval.
  4. Entity selection includes an entity if it meets any active criterion, optionally filtered by risk category (`selectEntitiesByCriteria`).
- **Alternate / error flows:** Illegal transition gives `INVALID_PLAN_TRANSITION`. `active` is terminal.
- **Postcondition:** Active plan referenced by `execution.inspections.plan_id`.
- **Source (path):** `modules/planning/domain.ts:14-22`, `modules/planning/consumer.ts:175-230,318-380`, `modules/planning/routes.ts:98-160`

### FR-INSP-004: Schedule an inspection

- **Trigger / precondition:** `supervising_officer` or admin posts `POST /v1/inspection/inspections` with `entityId`, `inspectionTypeId`, optional `planId`, `assignedInspectors`.
- **Main flow:**
  1. The route checks that the entity, type and plan exist for the tenant (404 `NOT_FOUND` otherwise).
  2. The command is published; the consumer creates the inspection in state `scheduled`.
- **Alternate / error flows:** Missing references give 404 before any publish.
- **Postcondition:** Inspection exists; history row written (`execution.inspection_history`).
- **Source (path):** `modules/execution/routes.ts:112-139`, `migrations/0008_execution_schema.sql`

### FR-INSP-005: Assign an inspector

- **Trigger / precondition:** Supervising role posts `POST /v1/inspection/assignments`.
- **Main flow:**
  1. Competency check: inspector must hold all competencies the inspection type requires (`INSUFFICIENT_COMPETENCY`).
  2. Conflict-of-interest check against the inspector declared conflicts (`CONFLICT_OF_INTEREST`), unless `conflictCheckBypass` is set.
  3. Daily capacity check against `inspector_capacity.dailyLimit` (`DAILY_CAPACITY_EXCEEDED`).
  4. `inspectorAssigned` is emitted.
- **Alternate / error flows:** Each check fails with its domain error code.
- **Postcondition:** Row in `assignment.inspection_assignments`.
- **Source (path):** `modules/assignment/domain.ts:51-135`, `modules/assignment/consumer.ts:200-215`, `migrations/0004_assignment_schema.sql`

### FR-INSP-006: Tour plan, leave awareness and TA/DA

- **Trigger / precondition:** Supervisor generates a tour plan for an inspector over a period; inspector submits; supervisor approves.
- **Main flow:**
  1. Generation fetches leave periods from hrms-service (`/v1/hrms/internal/leave-periods`), drops leave days, groups sites by geography with nearest-neighbour sequencing, and honours `maxDailyInspections`.
  2. Tour plan states: `draft -> submitted -> approved | rejected`; `rejected -> draft`.
  3. Approval requires approver different from creator (`MAKER_CHECKER_VIOLATION`).
  4. On approval a `ta_da` claim command is published to hrms-service with `amountMinor: 0` (amount computed by HRMS rules).
- **Alternate / error flows:** If HRMS is down, its circuit breaker is open, the module is not licensed, or `INTERNAL_SERVICE_SECRET` is unset, the plan is generated without leave data (logged warning).
- **Postcondition:** `tourPlanSubmitted` / `tourPlanApproved` / `tadaClaimPublished` events.
- **Source (path):** `modules/assignment/consumer.ts:78-100,300-400`, `modules/assignment/domain.ts:209-265,320-400`, `modules/assignment/tada-integration.ts`

### FR-INSP-007: Geo-attendance

- **Trigger / precondition:** `inspector` posts `POST /v1/inspection/geo-attendance` with GPS, `deviceId`, timestamp and `geofenceRadius` (positive integer metres).
- **Main flow:** The consumer computes Haversine distance to the entity location, stores distance and a `locationMismatch` flag, and raises a supervisor notification when outside the radius.
- **Postcondition:** Row in `assignment.geo_attendance`.
- **Source (path):** `modules/assignment/consumer.ts:660-735`, `modules/assignment/routes.ts:92,173`, `modules/assignment/domain.ts:137-200`

### FR-INSP-008: Checklist template and instance

- **Trigger / precondition:** `inspection_admin` creates a template of sections and questions; inspector generates an instance for an inspection.
- **Main flow:**
  1. Question field types: text, number, boolean, select, multi_select, photo, signature, geo_point.
  2. Question ids must be unique across sections (`DUPLICATE_QUESTION_IDS`).
  3. Publish assigns a version and makes the template immutable (`TEMPLATE_IMMUTABLE`, `TEMPLATE_NOT_DRAFT`).
  4. Generating an instance deep-copies the template version into the inspection.
  5. Responses are patched in; scores are computed server-side: section score = answered weight / total weight of required questions x 100; overall = section-weighted average. Conditional show/hide rules and section prerequisites are evaluated.
- **Postcondition:** Instance holds structure, responses, scores.
- **Source (path):** `modules/checklist/domain.ts`, `modules/checklist/routes.ts:127-203`, `migrations/0005_checklist_schema.sql`

### FR-INSP-009: Conduct an inspection (state machine)

- **Trigger / precondition:** An assigned inspector (or admin override) starts the inspection.
- **Main flow:**
  1. States: `scheduled -> in_progress -> (paused <-> in_progress) -> completed -> under_review -> finalized`; `under_review -> in_progress` is the return-for-revision edge. `finalized` is terminal.
  2. Start and complete need the actor to be on `assignedInspectors` or hold an admin role (403 `NOT_ASSIGNED`).
  3. Wrong current state gives 409 `INVALID_TRANSITION`.
  4. `inspectionStarted` and `inspectionCompleted` events carry the checklist score where present.
- **Postcondition:** Every transition is written to `execution.inspection_history`.
- **Source (path):** `modules/execution/domain.ts:14-50,128-158`, `modules/execution/routes.ts:112-258`, `modules/execution/consumer.ts:137-230`

### FR-INSP-010: Review and finalize

- **Trigger / precondition:** Inspection is `completed`; reviewer assigned.
- **Main flow:**
  1. Submit for review requires state `completed` and a reviewer who is not one of the assigned inspectors.
  2. Finalize is by `reviewing_officer` or admin, who also must not be an assigned inspector (`MAKER_CHECKER_VIOLATION`).
  3. Finalize generates a report reference, locks data and emits `inspectionFinalized`.
- **Source (path):** `modules/execution/consumer.ts:295-330,440-490`, `modules/execution/domain.ts:111-127`

### FR-INSP-011: Capture and protect evidence

- **Trigger / precondition:** Inspector requests a presigned URL, uploads to object storage, then registers the artifact.
- **Main flow:**
  1. Allowed MIME types by default: image/jpeg, image/png, application/pdf, video/mp4, image/heic; default maximum 25 MB; both can be overridden per tenant/upload (`INVALID_MIME_TYPE`, `FILE_TOO_LARGE`).
  2. Registration stores SHA-256, capture time, optional GPS and device id.
  3. Integrity verification recomputes the hash: `valid`, `tampered` (emits `evidenceTampered`) or `unverified` when the object cannot be retrieved.
  4. A chain-of-custody log is readable by audit officers.
- **Source (path):** `modules/evidence/domain.ts:23-147`, `modules/evidence/routes.ts:100-250`, `migrations/0007_evidence_schema.sql`

### FR-INSP-012: Offline sync

- **Trigger / precondition:** Inspector requests a sync package, works offline, uploads.
- **Main flow:**
  1. Package generation bundles checklists, entities and optional map tiles; a manifest and checksum are available.
  2. Upload is idempotent by `sequenceNumber`; sequence is validated as process, skip or gap (`INVALID_SEQUENCE_NUMBER`).
  3. Chunked evidence upload and partial response save are separate routes.
  4. Conflict rule: the record with the later device timestamp wins; ties use server timestamp; full ties keep the existing record.
- **Source (path):** `modules/sync/domain.ts:78-135`, `modules/sync/routes.ts:114-228`, `migrations/0006_sync_schema.sql`

### FR-INSP-013: Record findings and compliance notices

- **Trigger / precondition:** Inspector posts a finding for an inspection and a provision.
- **Main flow:**
  1. Severity is derived from the provision severity class: critical, major, minor, observation (`INVALID_SEVERITY`).
  2. Number is `FND-{YYYY}-{SEQ:6}` from a per-tenant sequence.
  3. States: `open -> notice_issued | closed`; `notice_issued -> overdue | closed`; `overdue -> closed`.
  4. A compliance notice sets due date, required action and responsible party and moves the finding to `notice_issued`.
  5. Verifying resolution closes the finding, optionally with verification evidence ids.
  6. Soft-delete is refused once the parent inspection is `under_review` or `finalized` (`DELETION_PROTECTED`).
- **Source (path):** `modules/findings/domain.ts`, `modules/findings/consumer.ts:60-240`, `migrations/0009_findings_schema.sql`, `0017_findings_verification_evidence.sql`

### FR-INSP-014: Overdue detection

- **Trigger / precondition:** Hourly timer in the worker.
- **Main flow:** For each tenant with candidates, findings in `notice_issued` past due are moved to `overdue` and `findingOverdue` is emitted. Tenant ids are found by a scoped platform read; rows are processed under that tenant context.
- **Source (path):** `worker.ts:124-174`, `modules/findings/overdue.ts`, `modules/findings/repo.ts:340-370`

### FR-INSP-015: CAPA

- **Trigger / precondition:** Inspector or reviewer creates a corrective or preventive action against a finding (manual).
- **Main flow:**
  1. States: `open -> in_progress | overdue`; `in_progress -> completed | overdue`; `overdue -> in_progress | completed`; `completed -> verified`.
  2. `/start` is required before `/complete` (no `open -> completed` edge).
  3. Completion needs at least one evidence-of-closure item (`INSUFFICIENT_EVIDENCE`).
  4. Verify requires a different user from the creator (`MAKER_CHECKER_VIOLATION`).
  5. `trigger-reinspection` publishes `capaReinspectionTriggered`.
- **Source (path):** `modules/capa/domain.ts:12-110`, `modules/capa/routes.ts:80-170`, `topics.ts` (capaStart comment), `migrations/0011_capa_schema.sql`

### FR-INSP-016: Enforcement: show-cause, penalty, prosecution

- **Trigger / precondition:** Reviewer or inspector issues a show-cause notice on a finding.
- **Main flow:**
  1. Show-cause states: `issued -> response_received -> closed`; the respondent text is recorded.
  2. Penalty rates are dated; the effective rate is the one with `effectiveFrom <= date < effectiveTo`.
  3. A penalty order is created as `draft`, issued by a different user (maker-checker), then `paid`, `waived` or `appealed`.
  4. Amounts are positive bigint in paise.
  5. Prosecution referral records a referral and emits `prosecutionReferred`.
- **Source (path):** `modules/enforcement/domain.ts:13-131`, `modules/enforcement/routes.ts:87-195`, `modules/enforcement/consumer.ts:331-390`, `migrations/0012_enforcement_schema.sql`

### FR-INSP-017: Licence register and lifecycle

- **Trigger / precondition:** Role in licence `WRITE_ROLES` registers a licence for an entity.
- **Main flow:**
  1. States: `active -> expired | suspended | revoked | pending_renewal`; `expired -> pending_renewal`; `suspended -> active | revoked`; `pending_renewal -> active`; `revoked` is terminal.
  2. Renewal is allowed only from `active` or `expired` (`RENEWAL_NOT_ALLOWED`).
  3. `GET /v1/inspection/licences/expiring` lists licences by `valid_to` within N days.
- **Source (path):** `modules/licence/domain.ts:13-116`, `modules/licence/routes.ts:77-170`, `modules/licence/repo.ts:112-130`

### FR-INSP-018: Survey and sampling

- **Trigger / precondition:** Survey created `draft`, activated with an entity pool and a seed.
- **Main flow:** Activation selects a sample by `random`, `stratified` or `systematic` method using a seeded PRNG so selection is reproducible. States: `draft -> active -> closed`. Responses are submitted per entity; aggregation computes per-question mean, mode and distribution.
- **Source (path):** `modules/survey/domain.ts:15-296`, `modules/survey/routes.ts:95-215`, `migrations/0014_survey_schema.sql`

### FR-INSP-019: Telemetry devices, readings and alerts

- **Trigger / precondition:** Device registered; readings ingested; alert rules defined (device type, reading type, operator, threshold, severity).
- **Main flow:** Readings that breach a rule raise an alert (`alertTriggered`); an alert can be acknowledged or converted into a finding (`alertCreateFinding`).
- **Source (path):** `modules/telemetry/routes.ts:126-250`, `modules/telemetry/domain.ts`, `topics.ts`, `migrations/0015_telemetry_schema.sql`
- **Note:** The runbook describes this module as inspector GPS breadcrumbs; the code models IoT devices and readings. See [Gaps](#gaps).

### FR-INSP-020: Inspection report

- **Trigger / precondition:** Inspector or reviewer creates a report and adds observations.
- **Main flow:** States `draft -> submitted -> approved | rejected`; `rejected -> submitted` after revision. Observations may be added in draft, submitted or rejected. A rejection reason of 5 to 2000 characters is required. The approver must differ from the inspector, author and submitter.
- **Source (path):** `modules/reports/domain.ts:1-101`, `modules/reports/routes.ts:60-171`, `migrations/0025_reports.sql`, `0034_reports_submitted_by.sql`, `0035_reports_rejection.sql`

### FR-INSP-021: Encroachment case

- **Trigger / precondition:** Complaint received.
- **Main flow:** Complaint states: `received -> under_verification -> verified -> notice_issued -> hearing_scheduled -> hearing_done -> removal_ordered -> removed`, with `dismissed` from early states and `appealed` from `hearing_done`. Notices: `issued -> served -> response_received | expired`. Removals: `ordered -> team_assigned -> in_progress -> completed`, with `stayed`. Ordering or assigning a removal team needs an admin role.
- **Source (path):** `modules/encroachment/domain.ts:24-101`, `modules/encroachment/routes.ts:129-280`, `migrations/0026_encroachment_schema.sql`, `0028_encroachment_illegal_construction_number_sequences.sql`

### FR-INSP-022: Illegal-construction case

- **Trigger / precondition:** Case reported.
- **Main flow:** `reported -> inspected -> violation_confirmed -> notice_issued -> hearing_done -> stop_work_ordered | sealed | demolition_ordered | regularized | dismissed`; `demolition_ordered -> demolished`. Confirm-violation, issuing and enforcing actions, and regularize need an admin role. Action states: issued, enforced, complied, appealed, stayed.
- **Source (path):** `modules/illegal-construction/domain.ts:24-65`, `modules/illegal-construction/routes.ts:90-189`, `migrations/0027_illegal_construction_schema.sql`

### FR-INSP-023: Dashboard

- **Trigger / precondition:** Any inspection role calls `GET /v1/inspection/dashboard`.
- **Main flow:** Returns summary data for the inspection home. Contents not read in this draft.
- **Source (path):** `modules/dashboard/routes.ts:17-63`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-INSP-001 | Inspection states and edges are fixed: scheduled, in_progress, paused, completed, under_review, finalized | `modules/execution/domain.ts:14-50` |
| BRL-INSP-002 | Only an assigned inspector or an admin role may start or complete an inspection; the reviewer return edge is exempt | `modules/execution/domain.ts` (`mayConduct`) |
| BRL-INSP-003 | A finalizer or reviewer may not be an inspector who conducted the inspection | `modules/execution/domain.ts` (`assertMakerCheckerForFinalization`) |
| BRL-INSP-004 | Risk model factor weights sum to 1.0 within 0.001 | `modules/risk/domain.ts:70-85` |
| BRL-INSP-005 | Only draft plans are editable | `modules/planning/domain.ts:90-105` |
| BRL-INSP-006 | An inspector must hold every competency required by the inspection type | `modules/assignment/domain.ts:51-75` |
| BRL-INSP-007 | An inspector may not be assigned to an entity they declared a conflict with | `modules/assignment/domain.ts:81-105` |
| BRL-INSP-008 | An inspector cannot exceed the daily assignment limit | `modules/assignment/domain.ts:110-130` |
| BRL-INSP-009 | A tour plan approver must differ from its creator | `modules/assignment/domain.ts:251-265` |
| BRL-INSP-010 | Published checklist templates are immutable; question ids are unique | `modules/checklist/domain.ts:113-145,287-320` |
| BRL-INSP-011 | Finding severity comes from the provision class; number format `FND-{YYYY}-{SEQ:6}` | `modules/findings/domain.ts` |
| BRL-INSP-012 | Findings cannot be deleted once the inspection is under_review or finalized | `modules/findings/domain.ts` (`assertDeletionAllowed`) |
| BRL-INSP-013 | A CAPA cannot complete without closure evidence, and its effectiveness verifier differs from its creator | `modules/capa/domain.ts:64-110` |
| BRL-INSP-014 | A penalty order issuer differs from its creator; amounts are positive paise | `modules/enforcement/domain.ts:79-131` |
| BRL-INSP-015 | A report approver differs from inspector, author and submitter | `modules/reports/domain.ts` (`reportMakers`) |
| BRL-INSP-016 | Evidence needs allowed MIME type and size; hash mismatch is flagged tampered | `modules/evidence/domain.ts` |
| BRL-INSP-017 | Sync conflicts: later device timestamp wins, ties go to server timestamp | `modules/sync/domain.ts:78-103` |
| BRL-INSP-018 | Surveys sample deterministically from a seed | `modules/survey/domain.ts:54-90` |

## Data & events

Postgres schemas, one per module, all with row-level security, created by `services/inspection-service/migrations/0001` to `0035`.

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `universe.regulated_entities`, `inspection_types`, `provisions`, `vocabularies` | registration no., entity type, jurisdiction, risk category, version | Entity patch is optimistic-locked | `migrations/0001_universe_schema.sql` |
| `risk.risk_models`, `risk_scores` | factors, weights, score, previous score | Raw factor input is constant today | `migrations/0002_risk_schema.sql` |
| `planning.inspection_plans` | name, period, status, criteria | draft / pending_approval / active | `migrations/0003_planning_schema.sql`, `0019_tour_plan_approval_workflow.sql` |
| `assignment.inspection_assignments`, `conflict_declarations`, `tour_plans`, `geo_attendance`, `inspector_capacity` | inspector, daily limit, distance, `location_mismatch` | | `migrations/0004_assignment_schema.sql` |
| `checklist.checklist_templates`, `checklist_instances` | version, sections, responses, scores | | `migrations/0005_checklist_schema.sql` |
| `sync.sync_packages`, `sync_uploads`, `sync_cursors` | sequence number, checksum | | `migrations/0006_sync_schema.sql` |
| `evidence.evidence_artifacts`, `chain_of_custody`, `digital_signatures` | sha256, storage path, GPS, device | | `migrations/0007_evidence_schema.sql` |
| `execution.inspections`, `inspection_history` | state, assigned inspectors, plan id, version | | `migrations/0008_execution_schema.sql` |
| `findings.findings`, `compliance_notices`, `finding_sequences` | finding number, severity, status, due date | | `migrations/0009_findings_schema.sql` |
| `capa.corrective_actions` | type, status, owner, due date | | `migrations/0011_capa_schema.sql` |
| `enforcement.penalty_rates`, `show_cause_notices`, `penalty_orders`, `prosecution_referrals` | amount (paise), status | | `migrations/0012_enforcement_schema.sql` |
| `licence.licences`, `licence_conditions` | licence no., valid from/to, status | | `migrations/0013_licence_schema.sql` |
| `survey.survey_definitions`, `sampling_frames`, `survey_responses`, `survey_aggregations` | method, sample percent, answers | | `migrations/0014_survey_schema.sql` |
| `telemetry.devices`, `telemetry_readings`, `telemetry_alerts`, `alert_rules` | reading type, value, threshold | | `migrations/0015_telemetry_schema.sql` |
| `reports.inspection_reports`, `observations` | status, rejection reason, submitted_by | | `migrations/0025_reports.sql` |
| `encroachment.*` (complaints, notices, hearings, removals); `illegal_construction.*` (cases, actions) | state, numbers from sequences | | `migrations/0026`, `0027`, `0028` |
| `_outbox.messages`, `_inbox.processed`, `processed_messages` | message id | Idempotent consumers | `migrations/0010`, `0020`, `0023`, `0024` |
| Commands (about 70, `inspection.<entity>.<verb>`) | | Published by routes | `topics.ts` (`COMMANDS`) |
| Events (about 45, `inspection.<entity>.<past-tense>`) | | Via outbox | `topics.ts` (`EVENTS`) |
| Consumed `inspection.plan.approval_decided` | workflowInstanceId, outcome | From workflow-service | `topics.ts` (`CONSUMED_EVENTS`) |
| Consumed `hrms.leave.approved` | employeeId, dates | Invalidates cached tour plans | `topics.ts`, `modules/assignment/consumer.ts:755-810` |

Event name lists are in `topics.ts`; this spec does not repeat them. The encroachment and illegal-construction commands are listed in `COMMANDS` but are unannotated there.

## API surface

All routes are prefixed `/v1/inspection`. Writes return 202. Roles are in [Actors & permissions](#actors--permissions).

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, PATCH, GET | `/entities`, `/entities/:id` | Entity register | universe write/read roles | `modules/universe/routes.ts:159-200` |
| POST, GET | `/types`, `/provisions`, `/vocabularies` | Types, provisions, vocabularies | universe write/read roles | `modules/universe/routes.ts:202-255` |
| POST, GET | `/risk/models`, `/risk/scores/compute`, `/risk/scores/:entityId` | Risk | admin / planning / read | `modules/risk/routes.ts:55-95` |
| POST, PATCH, GET | `/plans`, `/plans/:id`, `/plans/:id/submit` | Plans | `planning_officer` write | `modules/planning/routes.ts:98-160` |
| POST, GET | `/assignments`, `/tour-plans/generate`, `/tour-plans/:inspectorId`, `/tour-plans/:id/submit`, `/tour-plans/:id/approve`, `/geo-attendance` | Assignment and tours | supervising / inspector | `modules/assignment/routes.ts:125-200` |
| POST, GET | `/checklists/templates`, `/templates/:id/publish`, `/checklists/instances`, PATCH `/instances/:id` | Checklists | admin / inspector | `modules/checklist/routes.ts:127-203` |
| POST, GET | `/sync/packages`, `/sync/upload`, `/sync/upload/chunked`, `/sync/responses/partial`, `/sync/status/:inspectorId`, `/sync/packages/:id/manifest` | Offline sync | sync roles | `modules/sync/routes.ts:114-228` |
| POST, GET | `/evidence/presign`, `/evidence`, `/evidence/:id`, `/evidence/:id/verify`, `/evidence/:id/custody` | Evidence | upload / verify / custody roles | `modules/evidence/routes.ts:100-250` |
| POST, GET | `/inspections`, `/inspections/:id`, `/start`, `/complete`, `/transition`, `/submit-review`, `/finalize`, `/history` | Execution | see roles | `modules/execution/routes.ts:112-258` |
| POST, GET, DELETE | `/findings`, `/findings/:id`, `/compliance-notice`, `/verify` | Findings | inspector / notice roles | `modules/findings/routes.ts:94-196` |
| POST, PATCH, GET | `/capa`, `/capa/:id`, `/start`, `/complete`, `/verify`, `/trigger-reinspection` | CAPA | CAPA roles | `modules/capa/routes.ts:80-170` |
| POST, GET | `/enforcement/penalty-rates`, `/show-cause` (+respond), `/penalty-orders` (+issue, prosecution) | Enforcement | admin / write | `modules/enforcement/routes.ts:87-195` |
| POST, PATCH, GET | `/licences`, `/licences/:id`, `/renew`, `/suspend`, `/revoke`, `/licences/expiring` | Licences | licence roles | `modules/licence/routes.ts:77-170` |
| POST, PATCH, GET | `/surveys`, `/surveys/:id`, `/activate`, `/close`, `/responses`, `/aggregate`, `/aggregation` | Surveys | survey roles | `modules/survey/routes.ts:95-215` |
| POST, PATCH, GET | `/telemetry/devices`, `/readings`, `/alert-rules`, `/alerts`, `/alerts/:id/acknowledge`, `/create-finding` | Telemetry | telemetry roles | `modules/telemetry/routes.ts:126-250` |
| POST, GET | `/reports`, `/reports/:id`, `/observations`, `/submit`, `/approve`, `/reject` | Reports | inspector / reviewer | `modules/reports/routes.ts:60-171` |
| POST, GET | `/encroachment/complaints`, `/notices`, `/hearings`, `/removals` (+actions) | Encroachment | write / admin | `modules/encroachment/routes.ts:129-280` |
| POST, GET | `/illegal-construction/cases`, `/actions` (+actions) | Illegal construction | write / admin | `modules/illegal-construction/routes.ts:90-189` |
| GET | `/dashboard` | Summary | all inspection roles | `modules/dashboard/routes.ts:23` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-INSP-001 | availability / performance | Runbook SLO: 99.5% availability, p95 read under 400 ms, mobile sync reliability 100% (runbook figures; not measured here) | `docs/runbooks/inspection.md:3` |
| NFR-INSP-002 | security | Per-user rate limit 300 requests per minute keyed by actor; request body cap 1 MiB | `services/inspection-service/src/app.ts` (`registerRateLimit`, `bodyLimit`) |
| NFR-INSP-003 | security | Tenant isolation by RLS and `app.tenant_id` GUC; every route uses `resolveContext` and `requireRole` | `app.ts`, `migrations/0016`, `0029`, `0030` |
| NFR-INSP-004 | security | Fail-fast startup if `DATABASE_URL`, `QUEUE_DRIVER`, `S3_BUCKET_NAME` or `HRMS_SERVICE_URL` is missing | `app.ts` (`REQUIRED_ENV_VARS`) |
| NFR-INSP-005 | audit | Maker-checker on finalize, report approval, tour-plan approval, CAPA verify, penalty issue; execution history table; outbox events | domain files cited in BRL table |
| NFR-INSP-006 | availability | Idempotent consumers via `processed_messages` and `_inbox.processed`; transactional outbox with relay | `migrations/0010`, `0020`; `worker.ts` |
| NFR-INSP-007 | integrity | Evidence SHA-256 and verify; sync checksums | `modules/evidence/domain.ts`, `modules/sync/domain.ts` |
| NFR-INSP-008 | availability | HRMS call has a 10 s timeout and circuit breaker; leave data is optional | `modules/assignment/consumer.ts:76-100` |
| NFR-INSP-009 | accessibility, i18n | No inspection-specific requirement found. ⚠ ASSUMPTION — verify against web design standards | n/a |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline. Penalty orders, show-cause, encroachment and illegal-construction cases are regulator concepts | no (source read only) |
| psu, section8, msme, education | None found in inspection code. `docs/design/PSU-SEGMENT.md` names government inspection-para tracking as present and PSU statutory audit as absent (line 29) | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-INSP-001 | Given risk factors with weights summing to 0.9, when the model is configured, then it is rejected with `INVALID_WEIGHT_SUM` | FR-INSP-002 |
| AC-INSP-002 | Given a draft plan, when it is submitted, then it becomes `pending_approval` and edits are refused with `PLAN_NOT_MODIFIABLE` | FR-INSP-003 |
| AC-INSP-003 | Given an inspector missing a required competency, when assigned, then `INSUFFICIENT_COMPETENCY` is returned | FR-INSP-005 |
| AC-INSP-004 | Given an inspector at the daily limit, when assigned again, then `DAILY_CAPACITY_EXCEEDED` is returned | FR-INSP-005 |
| AC-INSP-005 | Given a tour plan created by user A, when A approves it, then `MAKER_CHECKER_VIOLATION` is returned | FR-INSP-006 |
| AC-INSP-006 | Given GPS outside the geofence radius, when attendance is marked, then `locationMismatch` is true | FR-INSP-007 |
| AC-INSP-007 | Given a published template, when edited, then `TEMPLATE_IMMUTABLE` is returned | FR-INSP-008 |
| AC-INSP-008 | Given a user not assigned to an inspection, when they call `/start`, then 403 `NOT_ASSIGNED` is returned | FR-INSP-009 |
| AC-INSP-009 | Given a `completed` inspection, when an assigned inspector tries to finalize it, then `MAKER_CHECKER_VIOLATION` is returned | FR-INSP-010 |
| AC-INSP-010 | Given a PDF over 25 MB, when evidence is validated, then `FILE_TOO_LARGE` is returned | FR-INSP-011 |
| AC-INSP-011 | Given a stored hash that differs from the recomputed hash, when integrity is verified, then the status is `tampered` and `evidenceTampered` is emitted | FR-INSP-011 |
| AC-INSP-012 | Given an uploaded sync sequence already processed, when it is uploaded again, then it is skipped (idempotent) | FR-INSP-012 |
| AC-INSP-013 | Given a finding on a `finalized` inspection, when it is deleted, then `DELETION_PROTECTED` is returned | FR-INSP-013 |
| AC-INSP-014 | Given a finding in `notice_issued` past its due date, when the hourly job runs, then it becomes `overdue` | FR-INSP-014 |
| AC-INSP-015 | Given an `open` CAPA, when completed, then `INVALID_TRANSITION` is returned until `/start` | FR-INSP-015 |
| AC-INSP-016 | Given a draft penalty order created by A, when A issues it, then `MAKER_CHECKER_VIOLATION` is returned | FR-INSP-016 |
| AC-INSP-017 | Given a revoked licence, when renewed, then `RENEWAL_NOT_ALLOWED` is returned | FR-INSP-017 |
| AC-INSP-018 | Given the same pool and seed, when a survey is activated twice, then the same sample is selected | FR-INSP-018 |
| AC-INSP-019 | Given a rejected report, when rejection reason has fewer than 5 characters, then it is refused | FR-INSP-020 |
| AC-INSP-020 | Given a report submitted by A, when A approves it, then it is refused | FR-INSP-020 |

These are derived from the domain code. ⚠ ASSUMPTION — verify that each has a passing automated test; only `modules/assignment/domain.test.ts`, `modules/sync/domain.test.ts` and `modules/reports/message-id.test.ts` were seen in the module listing.

## Gaps

Verified against current main. The inspection gap ledger has no open items (`docs/gap-ledger/inspection.md`: zero unchecked `Status` lines), so the items below are code-level findings, not ledger entries.

| Item | State | Evidence (path) |
|---|---|---|
| Risk scoring uses a constant raw score of 50 for every factor; data sources (`violation_history` etc.) are not read | stub | `modules/risk/consumer.ts:140-160,248-256` |
| Batch risk compute does nothing unless `entityIds` is given; `riskCategoryFilter` is not resolved | partial | `modules/risk/consumer.ts:244-249` |
| Checklist completeness (mandatory answers, minimum evidence count) has no production caller: `validateCompletion` is defined but `/complete` and `submit-review` do not call it | missing enforcement | `modules/checklist/domain.ts:258`, `modules/execution/domain.ts:107`, grep of `src` finds no other caller |
| No automatic CAPA creation from findings; the runbook describes "findings-to-CAPA automation rules" and severity thresholds, but only the manual `capaCreate` command exists | missing | `docs/runbooks/inspection.md` (CAPA bullet), `modules/capa/consumer.ts:43`, `modules/findings/` has no `capaCreate` use |
| Runbook says sync "server wins for assignment changes, client wins for findings"; code resolves by later device timestamp only | doc/code mismatch | `docs/runbooks/inspection.md` (Dependencies), `modules/sync/domain.ts:93-103` |
| Runbook lists 14 modules; code has 18 (adds reports, encroachment, illegal-construction, dashboard) | doc stale | `docs/runbooks/inspection.md:6`, `src/modules/` |
| Runbook describes telemetry as inspector GPS breadcrumbs; code models IoT devices, readings and alert rules | doc/code mismatch | `modules/telemetry/routes.ts`, `migrations/0015_telemetry_schema.sql` |
| Licences are never moved to `expired` automatically; `isExpired` / `isExpiringSoon` exist, no scheduler in the worker calls them (worker timers are outbox relay, partitions, overdue findings) | missing | `modules/licence/domain.ts:79-100`, `worker.ts:104-174` |
| CAPA `overdue` state has a transition but no sweep that sets it was found (only findings have an hourly sweep) | missing | `modules/capa/domain.ts:20-26`, `worker.ts` |
| Prosecution referral is recorded and an event is emitted; no call to legal-service was found in the consumer | partial | `modules/enforcement/consumer.ts:331-390`, `topics.ts` (`prosecutionRefer` comment) |
| Penalty order has no link to finance posting or payment collection; `paid` is a state set by command | not wired | `modules/enforcement/domain.ts:13-24`, no finance topic in `topics.ts` |
| `planning_officer` role is the only plan writer; no route turns an active plan into scheduled inspections (inspections are created one at a time) | missing | `modules/planning/routes.ts:47`, `modules/execution/routes.ts:115` |
| Inspector tour plan TA/DA claim is created with `amountMinor: 0` and relies on HRMS rules | partial | `modules/assignment/tada-integration.ts:41,96` |
| Web UI covers home, assignments, CAPA, inspections and reports only; no screens found for universe, planning, risk, checklist authoring, findings, evidence, enforcement, licence, survey, telemetry, encroachment or illegal-construction | partial | `apps/web/src/app/(app)/inspection/` listing |
| Event contracts for encroachment and illegal-construction are not documented in `topics.ts` EVENTS | doc gap | `topics.ts` (`COMMANDS` tail) |
| `docs/runbooks/inspection.md` alert thresholds (sync queue depth over 100, CAPA overdue over 30 days) have no matching code found | unverified | `docs/runbooks/inspection.md` (Key dashboards) |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No governing inspection BRD was found in `docs/`; the requirement numbers cited in code ("Req 4.1", "SVC-106") point to a spec not located | Inspection domain owner | open |
| 2 | `field-service` is a separate domain with no calls into inspection-service | Inspection domain owner | open |
| 3 | The exact error code for a stale entity `version` was not read in `modules/universe/consumer.ts` | Inspection engineer | open |
| 4 | Role list for `PLANNING_ROLES` in `modules/risk/routes.ts` and the roles of survey, telemetry, universe and sync routes were not read in full | Inspection engineer | open |
| 5 | Which acceptance criteria already have passing automated tests | QA | open |
| 6 | Whether the Flutter mobile client implements the sync contract in `modules/checklist/mobile-contract.ts` (file not read) | Mobile owner | open |
| 7 | NFR-INSP-009: accessibility and i18n requirements for the inspection screens | Product owner | open |
| 8 | Segment applicability beyond `govt_dept` | Product owner | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer (Inspection domain) | Initial draft from `inspection-service` source |
