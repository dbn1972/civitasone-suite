---
title: "Project and Scheme Management: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Project domain
segments: [govt_dept]
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/standards/templates/TEMPLATE-frs.md
  - docs/standards/STYLE-GUIDE.md
  - docs/standards/DOC-STANDARD.md
  - docs/runbooks/project.md
  - docs/gap-ledger/projects.md
  - docs/specs/works/FRS.md
  - services/project-service/src/topics.ts
  - services/project-service/src/app.ts
  - services/project-service/src/worker.ts
  - services/project-service/src/shared/context.ts
  - services/project-service/src/shared/licence.ts
  - services/project-service/src/shared/f3-publish.ts
  - services/project-service/src/modules/scheme/
  - services/project-service/src/modules/project/
  - services/project-service/src/modules/progress/
  - services/project-service/src/modules/utilisation/
  - services/project-service/src/modules/scheduling/
  - services/project-service/src/modules/geo/
  - services/project-service/src/modules/evidence/
  - services/project-service/src/modules/board-intake/
  - services/project-service/src/modules/escalation/
  - services/project-service/src/modules/delay-forecast/
  - services/project-service/src/modules/staff-cost/
  - services/project-service/migrations/
  - services/grant-service/src/modules/integration/consumer.ts
  - services/works-service/src/modules/proposal/schema.ts
---

# Project and Scheme Management: Functional Requirements Specification

## Purpose

This document specifies what `project-service` does today for government schemes and projects: scheme setup, project planning, DPR review, milestones, progress tracking, fund releases and utilisation certificates. Product owners, testers and integrators read it to see what is built, what is partial and what is missing. Every behaviour claim cites source; anything unbuilt is listed under [Gaps](#gaps).

## Scope

In scope: everything served by `services/project-service` (port 3014 per `docs/runbooks/project.md`): schemes and components, fund releases, utilisation certificates (UC), projects, tasks, milestones, members, DPRs, physical and financial progress, geo-tags and site photos, milestone evidence, baselines, dependencies, WBS roll-up and critical path, EVM, risks, RA bills, time extensions, penalties, resources, escalations, board-decision intake, delay forecast and project staff-cost totals.

Out of scope: tenders, BOQ, measurement books, contractor billing and agreements (see `works-service`), grant award and disbursement (see `grant-service`), general ledger posting (see `finance-service`). Segment: the runbook and role names are written for government departments; other segments are not verified (see [Segment variations](#segment-variations)).

## Module overview

`project-service` is a CQRS service: routes validate input and publish a command to the queue (HTTP 202), and a worker consumer applies the change in one transaction with an outbox event and an audit event (`services/project-service/src/app.ts`, `services/project-service/src/worker.ts`, `services/project-service/src/shared/f3-publish.ts`). All amounts are whole paise (bigint). Tenant isolation uses Postgres row-level security keyed on the authenticated tenant (`services/project-service/src/app.ts`, `services/project-service/migrations/0008_rls_tenant_isolation.sql`).

**Boundary with works-service.** The two services are separate and do not call each other.
- `project-service` owns the programme view: schemes, scheme components, fund releases against a component allocation, UCs, and the planning and progress view of a project (tasks, milestones, DPR, physical and financial percentage, RAG).
- `works-service` owns the execution and contracting chain: proposal, approval, BOQ, tender, execution, measurement and billing (`docs/specs/works/FRS.md`).
- The only code link found is a soft `schemeId` and `programId` on a works proposal (`services/works-service/src/modules/proposal/schema.ts`). It is a plain column. No code in project-service reads works data and no works-service code reads project-service tables. The works FRS flagged the scheme-to-works link as unconfirmed; this spec confirms that no event or API link exists today (see Gaps).
- project-service also holds contractor-style records (RA bills, penalties, time extensions) under `world-class-routes.ts`. These overlap works-service billing in concept; the overlap is not reconciled (see Gaps).

Upstream: `meeting-service` (board decisions), `payroll-service` (project cost totals), `hrms-service` (employee check), `ml-service` (delay risk). Downstream: `grant-service` consumes `project.milestone.completed`.

## Actors & permissions

Roles are checked by `requireRole` against fixed lists in each route file (`services/project-service/src/shared/context.ts`). Coarse roles only; there is no per-record ownership check except for staff cost (see FR-PRJ-014).

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| project_manager | Create schemes, components, fund releases, disburse, submit UC; create and update projects, tasks, milestones, members; review, approve or return a DPR; act on escalations | Disburse a fund release it created | `services/project-service/src/modules/scheme/routes.ts`, `.../progress/routes.ts`, `.../escalation/routes.ts` |
| project_officer | Create and update projects, tasks, milestones, progress, DPR submission, board-intake accept or reject | Create schemes or fund releases; review a DPR; act on escalations | `services/project-service/src/modules/project/routes.ts`, `.../progress/routes.ts` |
| finance_officer | Create schemes, components, fund releases, disburse, submit UC; read projects and progress | Create projects or record progress | `services/project-service/src/modules/scheme/routes.ts`, `.../utilisation/routes.ts` |
| field_engineer | Add geo-tags and site photos | Anything else in project-service | `services/project-service/src/modules/geo/routes.ts` |
| audit_officer | Read schemes, projects, progress, UC, geo-tags | Any write | `services/project-service/src/modules/scheme/routes.ts` |
| project_admin | Attach and read milestone evidence; read list projections | Other writes | `services/project-service/src/modules/evidence/routes.ts`, `.../project/mock-elimination-routes.ts` |
| super_admin | Every action above | Disburse its own fund release (separation of duties) | all route files above |

Project member roles (stored per project, separate from user roles): project_manager, project_officer, engineer, finance_officer, viewer (`services/project-service/src/modules/project/validators.ts`).

## Functional behaviours

### FR-PRJ-001: Scheme setup

- **Trigger / precondition:** Caller holds project_manager, finance_officer or super_admin.
- **Main flow:**
  1. `POST /v1/projects/schemes` with code, name, type (`css`, `state`, `central`), funding pattern, total outlay in paise, optional sanction reference, nodal officer, department, beneficiaries, start and end date.
  2. Route returns 202; the consumer inserts the scheme and emits `project.scheme.created` plus an audit event.
  3. `POST /v1/projects/schemes/:id/components` adds a component with allocation (paise) and weight percent.
- **Alternate / error flows:** Validation failure returns 400 `VALIDATION_FAILED`. Optional display fields are stored as NULL when absent.
- **Postcondition:** Scheme `status` defaults to `active`; released and utilised totals start at 0.
- **Source (path):** `services/project-service/src/modules/scheme/routes.ts`, `.../scheme/validators.ts`, `.../scheme/consumer.ts`

### FR-PRJ-002: Project setup and scheme linkage

- **Trigger / precondition:** project_manager, project_officer or super_admin.
- **Main flow:**
  1. `POST /v1/projects` with code, name, optional `schemeId`, agency reference, DPR cost, sanctioned amount, sanction reference, dates, finance cost centre.
  2. Consumer inserts the project (status `planned`, RAG `green`) and emits `project.project.created`.
  3. `PATCH /v1/projects/:id` updates name, dates, amounts, status or cost centre; body is strict (unknown keys rejected).
- **Alternate / error flows:** `schemeId` is a soft reference. ⚠ ASSUMPTION — verify: the create path does not check that the scheme exists or belongs to the tenant (no such check seen in `project/routes.ts`).
- **Postcondition:** Project exists with zero physical and financial percentage.
- **Source (path):** `services/project-service/src/modules/project/routes.ts`, `.../project/validators.ts`, `.../project/consumer.ts`, `.../project/schema.ts`

### FR-PRJ-003: DPR submission and review

- **Trigger / precondition:** project exists; submit needs project_manager, project_officer or super_admin; review needs project_manager or super_admin.
- **Main flow:**
  1. `POST /v1/projects/:id/dpr` with DPR number, date, free-form content and optional estimated cost (paise). Status starts `submitted`.
  2. `PATCH /v1/projects/:id/dpr/:dprId/transition` with action `review` (submitted to under_review), `approve` (under_review to approved) or `return` (under_review to revision). A return requires a reason.
  3. Consumer applies the move with an optimistic version guard, emits `project.dpr.transitioned`, and audits it.
- **Alternate / error flows:** A transition from the wrong source status is silently ignored by the consumer (no event, no error to the caller). One DPR per project per date is intended; a duplicate date is checked by lookup in the submit consumer.
- **Postcondition:** DPR carries reviewer, review time and reason.
- **Source (path):** `services/project-service/src/modules/progress/routes.ts`, `.../progress/validators.ts`, `.../progress/consumer.ts`, `services/project-service/migrations/0024_dpr_review_workflow.sql`

### FR-PRJ-004: Tasks, dependencies and schedule analysis

- **Trigger / precondition:** project exists; writes need project_manager, project_officer or super_admin.
- **Main flow:**
  1. `POST /v1/projects/:id/tasks` creates a task (optional parent, weight, planned dates).
  2. `PATCH /v1/projects/:id/tasks/:taskId/status` moves a task: pending to in_progress or blocked; in_progress to completed, blocked or pending; blocked to pending or in_progress; completed is final. Completing sets progress to 100 unless given.
  3. `POST /v1/projects/:projectId/dependencies` and `DELETE .../dependencies/:id` manage links; `POST .../wbs/rollup` and `.../wbs/delay-analysis` compute roll-up and delay; `GET /v1/projects/:id/gantt` returns the chart data; critical path is computed in `scheduling/critical-path.ts`.
- **Alternate / error flows:** Invalid status move raises `INVALID_TRANSITION`.
- **Postcondition:** Task progress feeds delay-risk re-computation via `project.task.updated`.
- **Source (path):** `services/project-service/src/modules/project/domain.ts`, `.../project/consumer.ts`, `.../scheduling/routes.ts`, `.../scheduling/wbs-routes.ts`, `.../scheduling/critical-path.ts`

### FR-PRJ-005: Milestones and evidence

- **Trigger / precondition:** project exists.
- **Main flow:**
  1. `POST /v1/projects/:id/milestones` with name, planned date and optional payment amount (paise).
  2. `PATCH /v1/projects/:id/milestones/:mId/complete` completes a pending milestone, stamps the actual date as today, and emits `project.milestone.completed`.
  3. `POST /v1/projects/milestones/:id/evidence` attaches evidence (file name, URL, type) to a milestone; `GET` lists it.
- **Alternate / error flows:** Completing a milestone that is not `pending` raises `MILESTONE_NOT_PENDING`. Evidence on an unknown milestone returns 404.
- **Postcondition:** `grant-service` releases any installment gated on that milestone.
- **Source (path):** `services/project-service/src/modules/project/consumer.ts`, `.../project/domain.ts`, `.../evidence/routes.ts`, `services/grant-service/src/modules/integration/consumer.ts`

### FR-PRJ-006: Physical and financial progress

- **Trigger / precondition:** project exists; project_manager, project_officer or super_admin.
- **Main flow:**
  1. `POST /v1/projects/:id/physical-progress` with period date and percent 0 to 100; the consumer takes the latest cumulative percent and writes it to the project.
  2. `POST /v1/projects/:id/financial-progress` with period date and expenditure (paise); the consumer recomputes financial percent as total expenditure over sanctioned amount in basis-point arithmetic, capped at 100.
  3. `GET /v1/projects/:id/progress` returns the history.
- **Alternate / error flows:** If sanctioned amount is 0 the financial percent stays 0.00.
- **Postcondition:** Project `physical_pct` and `financial_pct` updated; `project.physical_progress.recorded` emitted for physical records.
- **Source (path):** `services/project-service/src/modules/progress/consumer.ts`, `.../progress/validators.ts`

### FR-PRJ-007: RAG status and delay flag

- **Trigger / precondition:** The worker runs a scheduled sweep of active projects across tenants.
- **Main flow:** For each project the sweep computes RAG: red (and `delayed`) if any open milestone is past its planned date, the end date has passed with physical progress under 100, or financial percent exceeds physical percent by more than 25 points; amber if the gap is over 10 points; green otherwise. A delayed project keeps status `delayed`; a recovered one returns to `active`.
- **Alternate / error flows:** A re-entrancy guard stops a slow sweep from overlapping the next.
- **Postcondition:** Project `rag` and status persisted.
- **Source (path):** `services/project-service/src/modules/project/rag.ts`, `services/project-service/migrations/0019_project_scanner_role.sql`, `services/project-service/src/shared/scanner-db.ts`

### FR-PRJ-008: Fund release against a component allocation

- **Trigger / precondition:** scheme and component exist; project_manager, finance_officer or super_admin.
- **Main flow:**
  1. `POST /v1/projects/schemes/:id/fund-releases` with release number, component, amount (paise, positive), recipient (`state` or `agency`) and optional PFMS reference.
  2. The consumer locks the component row, checks released-so-far plus the new amount does not exceed the allocation, inserts the release with status `pending` (maker), and reserves the amount against the component's released total. No approved event is emitted.
  3. A DIFFERENT actor holding finance_officer or super_admin calls `PATCH /v1/projects/schemes/:id/fund-releases/:rId/approve` (sets `approved`, stamps sanctioned_by/at, emits `project.fund_release.approved`) or `.../return` with a mandatory reason (sets `returned`, gives back the reserved allocation, emits `project.fund_release.returned`).
- **Alternate / error flows:** If the component is missing or the allocation would be exceeded, the consumer inserts nothing and emits `project.fund_release.allocation_exceeded`. The HTTP caller already received 202, so the rejection is visible only through the event (see Gaps).
- **Maker-checker:** the approver/returner may not be the requester (403 `SOD_VIOLATION`, re-checked in the consumer which emits `project.fund_release.sod_violation` and changes nothing). Only `pending` releases can be decided (409 `FUND_RELEASE_NOT_PENDING`). The state change is a conditional `UPDATE ... WHERE status='pending'`, so concurrent approve/return attempts have exactly one winner; losers are idempotent no-ops (no event, no allocation change).
- **Postcondition:** Release `pending` until decided; then `approved` or `returned`; component released total reflects pending and approved releases.
- **Source (path):** `services/project-service/src/modules/scheme/consumer.ts`, `.../scheme/domain.ts`, `.../scheme/commands.ts`

### FR-PRJ-009: Fund disbursement with separation of duties

- **Trigger / precondition:** release is `approved`; caller holds a scheme role and did not create the release.
- **Main flow:**
  1. `PATCH /v1/projects/schemes/:id/fund-releases/:rId/disburse` with optional PFMS reference and reason.
  2. The route returns 403 `SOD_VIOLATION` if the caller created the release; otherwise publishes the command with a deterministic message id so a retry is deduplicated.
  3. The consumer repeats the creator check, sets status `disbursed`, stamps the time, adds the amount to the scheme's released total, and emits `project.fund_release.disbursed`.
- **Alternate / error flows:** A creator match in the consumer emits `project.fund_release.sod_violation` and an audit entry, and changes nothing. A release not `approved` raises `FUND_RELEASE_NOT_APPROVED`.
- **Postcondition:** Release `disbursed`; audit event carries the reason.
- **Source (path):** `services/project-service/src/modules/scheme/commands.ts`, `.../scheme/consumer.ts`, `.../scheme/domain.ts`

### FR-PRJ-010: Utilisation certificate (UC)

- **Trigger / precondition:** scheme exists; project_manager, finance_officer or super_admin.
- **Main flow:**
  1. `POST /v1/projects/schemes/:id/uc-statements` with UC number, period, released and expenditure totals and at least one per-component item.
  2. The consumer rejects expenditure above released; otherwise inserts the UC, computes the balance, adds expenditure to the scheme and component utilised totals, and emits `project.uc.submitted`.
- **Alternate / error flows:** Expenditure above released emits `project.uc.expenditure_exceeded` and stores nothing; the caller still received 202.
- **Postcondition:** Scheme and component utilised totals increased.
- **Source (path):** `services/project-service/src/modules/utilisation/consumer.ts`, `.../utilisation/domain.ts`, `.../utilisation/validators.ts`

### FR-PRJ-011: Geo-tags and site photos

- **Trigger / precondition:** project exists; project_manager, project_officer, field_engineer or super_admin.
- **Main flow:** `POST /v1/projects/:id/geo-tags` records latitude (-90 to 90) and longitude (-180 to 180). `POST /v1/projects/:id/site-photos` returns an upload target only when object storage is configured.
- **Alternate / error flows:** With no storage configured the photo command reports that and does not return a fake upload URL.
- **Postcondition:** Geo-tag stored and listable by `GET /v1/projects/:id/geo-tags`.
- **Source (path):** `services/project-service/src/modules/geo/commands.ts`, `.../geo/domain.ts`, `.../geo/routes.ts`

### FR-PRJ-012: Board-decision intake

- **Trigger / precondition:** `meeting-service` publishes `meeting.decision.project`.
- **Main flow:**
  1. The consumer opens a `pending_review` intake item, deduplicated on tenant and decision id.
  2. An officer lists items (`GET /v1/projects/board-intake`) and accepts or rejects (`POST .../:id/accept`, `.../:id/reject`; reject needs a note).
- **Alternate / error flows:** The consumer never creates a project. Accepting only marks the item `accepted`.
- **Postcondition:** Item reviewed with actor and note, audited.
- **Source (path):** `services/project-service/src/modules/board-intake/consumer.ts`, `.../board-intake/routes.ts`

### FR-PRJ-013: Escalations

- **Trigger / precondition:** project_manager or super_admin.
- **Main flow:** `GET /v1/projects/escalations` lists delayed or on-hold projects with any saved action state. `POST /v1/projects/:id/escalation/acknowledge`, `/reassign`, `/clear` record an action (clear needs a reason); the first action seeds the row.
- **Alternate / error flows:** Unknown project returns 404.
- **Postcondition:** Action state saved and audited; `project.escalation.actioned` is declared in `topics.ts`. ⚠ ASSUMPTION — verify that the escalation consumer emits it.
- **Source (path):** `services/project-service/src/modules/escalation/routes.ts`, `.../escalation/consumer.ts`, `.../project/mock-elimination-routes.ts`

### FR-PRJ-014: Members and project staff cost

- **Trigger / precondition:** project exists.
- **Main flow:**
  1. `POST /v1/projects/:id/members` adds a member by login, HRMS employee, or both. An employee id is checked against hrms-service; if hrms is unreachable the route returns 503.
  2. Only the project's existing manager or a super admin may appoint a project manager, and no one may change their own role.
  3. `GET /v1/projects/:id/staff-cost` returns monthly cost totals fed by `payroll.project_cost.posted`; a project manager sees totals only, never individual pay.
- **Alternate / error flows:** A member without a login cannot be project manager. Duplicate member returns 409.
- **Postcondition:** Membership recorded; staff-cost totals readable by tenant-wide finance and audit roles and by the project's manager member.
- **Source (path):** `services/project-service/src/modules/project/routes.ts`, `.../project/validators.ts`, `.../staff-cost/routes.ts`, `.../staff-cost/consumer.ts`, `services/project-service/src/shared/hrms-client.ts`

### FR-PRJ-015: Planning extras (baselines, EVM, risks, resources, extensions, penalties, RA bills)

- **Trigger / precondition:** project exists; writes need project_manager, project_officer or super_admin.
- **Main flow:** Baselines (`POST/GET /v1/projects/:id/baselines`), EVM compute and read, risk register, resource allocation, time extensions with approve, penalties, RA bills with approve, and a budget read all use `world-class-routes.ts`. Writes go through a generic `project.f3.route_write` command.
- **Alternate / error flows:** The F3 consumer is marked `@ts-nocheck` and silently returns for an unknown operation.
- **Postcondition:** Rows stored in project-service tables.
- **Source (path):** `services/project-service/src/modules/project/world-class-routes.ts`, `.../project/f3-consumer.ts`, `.../scheduling/baselines.ts`, `.../scheduling/evm.ts`, `.../project/risk-score.ts`

### FR-PRJ-016: Delay forecast

- **Trigger / precondition:** A task update event or `GET /v1/projects/:projectId/delay-forecast`.
- **Main flow:** The consumer loads the project's tasks and asks ml-service for a delay simulation; on ml failure it falls back to a local risk computation. A task risk score above 0.80 emits `ml.prediction.task_high_risk`.
- **Alternate / error flows:** A project with no tasks is skipped.
- **Postcondition:** Forecast stored; advisory only, it does not change status or RAG.
- **Source (path):** `services/project-service/src/modules/delay-forecast/consumer.ts`, `.../delay-forecast/routes.ts`, `.../delay-forecast/adapter.ts`

### FR-PRJ-017: Project closure

No dedicated closure flow exists. A project can be moved to `completed`, `cancelled` or `on_hold` by `PATCH /v1/projects/:id`, and a scheme has a `completed` or `cancelled` status value, but nothing sets the scheme status and no closure checks run (see Gaps).
- **Source (path):** `services/project-service/src/modules/project/validators.ts`, `.../project/consumer.ts`, `services/project-service/migrations/0010_check_constraints_status_columns.sql`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-PRJ-001 | A fund release may not push a component's released total above its allocation; the check runs on a locked row. | `services/project-service/src/modules/scheme/domain.ts`, `.../scheme/consumer.ts` |
| BRL-PRJ-002 | The creator of a fund release may not disburse it; enforced in the route and again in the consumer. | `services/project-service/src/modules/scheme/domain.ts`, `.../scheme/commands.ts` |
| BRL-PRJ-003 | Only an `approved` release can be disbursed. | `services/project-service/src/modules/scheme/domain.ts` |
| BRL-PRJ-004 | UC expenditure may not exceed UC released amount. | `services/project-service/src/modules/utilisation/domain.ts` |
| BRL-PRJ-005 | Task status moves follow the fixed table in FR-PRJ-004; a completed task is final. | `services/project-service/src/modules/project/domain.ts` |
| BRL-PRJ-006 | Only a `pending` milestone can be completed. | `services/project-service/src/modules/project/domain.ts` |
| BRL-PRJ-007 | Physical percent must be 0 to 100; latitude -90 to 90; longitude -180 to 180. | `services/project-service/src/modules/progress/domain.ts`, `.../geo/domain.ts` |
| BRL-PRJ-008 | DPR moves only submitted to under_review to approved or revision; a return needs a reason. | `services/project-service/src/modules/progress/consumer.ts`, `.../progress/routes.ts` |
| BRL-PRJ-009 | RAG thresholds: red on overdue milestone, passed end date, or financial lead over 25 points; amber over 10 points. | `services/project-service/src/modules/project/rag.ts` |
| BRL-PRJ-010 | A project manager is appointed only by that project's manager or a super admin; no self role change; manager needs a login. | `services/project-service/src/modules/project/routes.ts`, `.../project/validators.ts` |
| BRL-PRJ-011 | Staff cost shows totals only; a global project_manager role is not enough without membership. | `services/project-service/src/modules/staff-cost/routes.ts` |
| BRL-PRJ-012 | Money is whole paise; consumers are idempotent through a processed-message inbox. | `services/project-service/src/modules/scheme/consumer.ts`, `services/project-service/src/shared/outbox.ts` |
| BRL-PRJ-013 | A board decision never creates a project by itself; it opens a review item. | `services/project-service/src/modules/board-intake/consumer.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| scheme.project_schemes | code, name, type, funding_pattern, total_outlay_minor, released_minor, utilised_minor, status | Status `active`, `completed`, `cancelled` | `services/project-service/src/modules/scheme/schema.ts` |
| scheme.project_scheme_components | scheme_id, allocation_minor, released_minor, utilised_minor, weight_pct, physical_pct | `physical_pct` has no write path found (see Gaps) | `services/project-service/src/modules/scheme/schema.ts` |
| scheme.project_fund_releases | release_no, component_id, amount_minor, status, to_entity, pfms_ref | Status `pending`, `approved`, `disbursed`, `returned` | `services/project-service/src/modules/scheme/schema.ts` |
| utilisation UC statement and items | uc_no, period, released_minor, expenditure_minor, balance_minor | Per-component items | `services/project-service/src/modules/utilisation/schema.ts` |
| project.project_projects | code, scheme_id, sanctioned_minor, dpr_cost_minor, physical_pct, financial_pct, rag, status, cost_center_id | Status includes `delayed` after migration 0006 | `services/project-service/src/modules/project/schema.ts` |
| project.project_tasks, project_milestones, project_members | weights, planned and actual dates, payment_minor, employee_id | Milestone `payment_minor` is stored, not enforced | `services/project-service/src/modules/project/schema.ts` |
| progress.project_dprs | dpr_no, dpr_date, status, content, estimated_cost_minor, reviewed_by | States submitted, under_review, approved, revision | `services/project-service/src/modules/progress/schema.ts` |
| board decision intake, project escalations | decision_id, status, note; project_id, severity, status | Intake states pending_review, accepted, rejected | `services/project-service/src/modules/board-intake/repo.ts`, `.../escalation/repo.ts` |
| Events produced | `project.scheme.created`, `project.project.created`, `project.task.created`, `project.task.status_updated`, `project.task.updated`, `project.milestone.completed`, `project.fund_release.approved`, `.allocation_exceeded`, `.disbursed`, `.sod_violation`, `.returned`, `project.physical_progress.recorded`, `project.dpr.submitted`, `project.dpr.transitioned`, `project.uc.submitted`, `project.uc.expenditure_exceeded`, `project.geo.tagged`, `project.escalation.actioned` | Plus `audit.event.record` on mutations | `services/project-service/src/topics.ts` |
| Events consumed | `meeting.decision.project`, `payroll.project_cost.posted`, task updates for forecast | Licence guard lists `meeting.decision.project` | `services/project-service/src/topics.ts`, `services/project-service/src/shared/licence.ts` |

## API surface

All paths are under `/v1/projects` and need authentication. Writes return 202 with a correlation id.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/v1/projects/schemes`, `/v1/projects/schemes/:id` | Create, list, read scheme | project_manager, finance_officer, super_admin (read adds audit_officer) | `services/project-service/src/modules/scheme/routes.ts` |
| POST | `/v1/projects/schemes/:id/components` | Add component | scheme roles | `services/project-service/src/modules/scheme/routes.ts` |
| POST, GET | `/v1/projects/schemes/:id/fund-releases`, `/v1/projects/fund-releases` | Create release, list releases | scheme roles | `services/project-service/src/modules/scheme/routes.ts` |
| PATCH | `/v1/projects/schemes/:id/fund-releases/:rId/disburse` | Disburse | scheme roles, not creator | `services/project-service/src/modules/scheme/routes.ts` |
| POST, GET | `/v1/projects/schemes/:id/uc-statements` | Submit and list UC | UC roles | `services/project-service/src/modules/utilisation/routes.ts` |
| POST, GET, PATCH | `/v1/projects`, `/v1/projects/:id` | Create, list, read, update project | project roles | `services/project-service/src/modules/project/routes.ts` |
| POST, GET, PATCH | `/v1/projects/:id/tasks`, `.../tasks/:taskId`, `.../tasks/:taskId/status` | Tasks | project roles | `services/project-service/src/modules/project/routes.ts` |
| POST, GET, PATCH | `/v1/projects/:id/milestones`, `.../milestones/:mId/complete` | Milestones | project roles | `services/project-service/src/modules/project/routes.ts` |
| GET, POST, PATCH, DELETE | `/v1/projects/:id/members[/:memberId]` | Members | project roles | `services/project-service/src/modules/project/routes.ts` |
| POST, GET | `/v1/projects/:id/physical-progress`, `.../financial-progress`, `.../progress` | Progress | project roles | `services/project-service/src/modules/progress/routes.ts` |
| POST, PATCH | `/v1/projects/:id/dpr`, `.../dpr/:dprId/transition` | DPR submit, review | project roles; review manager only | `services/project-service/src/modules/progress/routes.ts` |
| POST, GET | `/v1/projects/:id/geo-tags`, `.../site-photos` | Geo and photos | project roles plus field_engineer | `services/project-service/src/modules/geo/routes.ts` |
| POST, GET | `/v1/projects/milestones/:id/evidence` | Evidence | project roles | `services/project-service/src/modules/evidence/routes.ts` |
| GET, POST | `/v1/projects/board-intake`, `.../board-intake/:id`, `.../:id/accept`, `.../:id/reject` | Intake | project roles | `services/project-service/src/modules/board-intake/routes.ts` |
| POST | `/v1/projects/:id/escalation/acknowledge`, `/reassign`, `/clear` | Escalation action | project_manager, super_admin | `services/project-service/src/modules/escalation/routes.ts` |
| POST, GET, DELETE | `/v1/projects/:projectId/dependencies`, `.../wbs/rollup`, `.../wbs/delay-analysis`, `.../baselines`, `.../delay-forecast`; GET `/v1/projects/:id/gantt` | Scheduling and forecast | project roles | `services/project-service/src/modules/scheduling/routes.ts`, `.../scheduling/wbs-routes.ts`, `.../scheduling/baselines.ts`, `.../delay-forecast/routes.ts` |
| GET, POST | `/v1/projects/:id/risks`, `/evm`, `/ra-bills`, `/time-extensions`, `/penalties`, `/resources`, `/budget` | Planning extras | project roles | `services/project-service/src/modules/project/world-class-routes.ts` |
| GET | `/v1/projects/dashboard`, `/milestones`, `/projects`, `/escalations`, `/beneficiaries`, `/dprs`, `/wbs`, `/delay-analysis`, `/costing-index`; `/v1/projects/:id/staff-cost` | List projections and dashboard | reader roles | `services/project-service/src/modules/dashboard/routes.ts`, `.../project/mock-elimination-routes.ts`, `.../staff-cost/routes.ts` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-PRJ-001 | security | Row-level security isolates tenants; the service runs as a restricted database role; the RAG sweep uses a separate read-only scanner role. | `services/project-service/tests/rls-isolation.test.ts` |
| NFR-PRJ-002 | security | Request body capped at 1 MiB; per-user rate limit 300 requests per minute. | `services/project-service/src/app.ts` |
| NFR-PRJ-003 | audit | Every mutating consumer writes an `audit.event.record` in the same transaction. | `services/project-service/src/modules/scheme/consumer.ts` |
| NFR-PRJ-004 | availability | Runbook SLO: 99.5 percent availability, p95 read under 400 ms, fund-release integrity 100 percent. Stated in the runbook; no load test was found. | `docs/runbooks/project.md` |
| NFR-PRJ-005 | integrity | Money is bigint paise; message handling is idempotent; the money-out disburse uses a deterministic message id. | `services/project-service/src/modules/scheme/commands.ts` |
| NFR-PRJ-006 | accessibility, i18n | ⚠ ASSUMPTION — verify: UI accessibility and language support live in `apps/web` and were not read for this spec. | Web review |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline: schemes, PFMS reference, UC, sanction reference and role names assume a government department. | yes (code is written for it) |
| psu, section8, msme, education | ⚠ ASSUMPTION — verify: no segment switch was found in project-service. | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-PRJ-001 | Given a finance_officer, when they POST a scheme with valid body, then the response is 202 and a `project.scheme.created` event and audit event are written. | FR-PRJ-001 |
| AC-PRJ-002 | Given a project_officer, when they POST a scheme, then the response is 403. | FR-PRJ-001 |
| AC-PRJ-003 | Given a component with allocation 100 and released 80 paise, when a release of 30 is processed, then no release row is created and `allocation_exceeded` is emitted. | FR-PRJ-008 |
| AC-PRJ-004 | Given a release created by user A, when A calls disburse, then the response is 403 `SOD_VIOLATION`. | FR-PRJ-009 |
| AC-PRJ-005 | Given an approved release created by A, when B disburses, then status becomes `disbursed` and the scheme released total rises by the amount. | FR-PRJ-009 |
| AC-PRJ-006 | Given released 100 and expenditure 150, when a UC is submitted, then no UC row is stored and `uc.expenditure_exceeded` is emitted. | FR-PRJ-010 |
| AC-PRJ-007 | Given a DPR in `submitted`, when a manager sends `approve`, then nothing changes; when sent `review` then `approve`, status is `approved`. | FR-PRJ-003 |
| AC-PRJ-008 | Given a `return` with no reason, then the route rejects it. | FR-PRJ-003 |
| AC-PRJ-009 | Given a completed task, when moved to `in_progress`, then `INVALID_TRANSITION` is raised. | FR-PRJ-004 |
| AC-PRJ-010 | Given a pending milestone, when completed, then status is `completed` and `project.milestone.completed` is emitted; completing again raises `MILESTONE_NOT_PENDING`. | FR-PRJ-005 |
| AC-PRJ-011 | Given sanctioned 1,000 paise and expenditure 250, when progress is recorded, then financial percent is 25.00. | FR-PRJ-006 |
| AC-PRJ-012 | Given an open milestone past its planned date, when the sweep runs, then RAG is red and status `delayed`. | FR-PRJ-007 |
| AC-PRJ-013 | Given a `meeting.decision.project` message delivered twice, then one intake item exists and no project is created. | FR-PRJ-012 |
| AC-PRJ-014 | Given a project_manager role without membership, when they read `staff-cost`, then access is denied. | FR-PRJ-014 |
| AC-PRJ-015 | Given tenant B, when it reads tenant A's scheme id, then the response is 404 or empty. | NFR-PRJ-001 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| No project closure flow (no closure checklist, completion check against milestones, final UC, or scheme completion) | missing | `services/project-service/src/modules/project/consumer.ts` |
| Scheme `status` has no code path that moves it from `active` | missing | `services/project-service/src/modules/scheme/consumer.ts` |
| No link between works-service and project-service: a works proposal keeps `schemeId` as a plain column; no events, no API calls either way | missing | `services/works-service/src/modules/proposal/schema.ts` |
| RA bills, penalties, time extensions in project-service overlap works-service billing and are not reconciled | partial | `services/project-service/src/modules/project/world-class-routes.ts` |
| Runbook says `project.fund_release.approved` and `.disbursed` go to finance; no finance-service consumer of these topics was found, so no GL posting from project events | unverified or missing | `docs/runbooks/project.md`, `services/finance-service/src/modules/gl/funds.ts` |
| Fund release and UC rejections (allocation exceeded, expenditure exceeded, component missing) return 202 to the caller; the user sees the failure only as an event | partial | `services/project-service/src/modules/scheme/consumer.ts`, `.../utilisation/consumer.ts` |
| Fund release creation now inserts `pending` and requires a distinct approver (DEF-28, closed); no web UI approve/return button yet and no consumer for `sod_violation` | partial | `services/project-service/src/modules/scheme/consumer.ts` |
| Component `physical_pct` is read by a weighted-progress helper but no write path was found; helper not wired to project progress | partial | `services/project-service/src/modules/scheme/domain.ts` |
| Illegal DPR transitions are dropped silently in the consumer | partial | `services/project-service/src/modules/progress/consumer.ts` |
| Project update validator allows status `archived`, which is not in the status CHECK lists read; `delayed` is added in 0006 but 0010 re-creates the check without it. Needs a database check | unverified | `services/project-service/src/modules/project/validators.ts`, `services/project-service/migrations/0006_rag_delayed_status.sql`, `services/project-service/migrations/0010_check_constraints_status_columns.sql` |
| Escalation list is a synthetic projection of delayed or on-hold projects, not a stored escalation workflow | partial | `services/project-service/src/modules/project/mock-elimination-routes.ts` |
| `f3-consumer.ts` is `@ts-nocheck` and returns silently on an unknown op | partial | `services/project-service/src/modules/project/f3-consumer.ts` |
| Site photo upload works only with storage configured; no photo verification or geo-fence check | partial | `services/project-service/src/modules/geo/commands.ts` |
| Project `schemeId` is not validated on create | unverified | `services/project-service/src/modules/project/routes.ts` |
| Milestone payment amount is stored but linked to nothing except the milestone event | partial | `services/project-service/src/modules/project/schema.ts` |
| Web gap ledger shows the projects items as closed (84 ticked, none open); ledger is provisional per its own notes | informational | `docs/gap-ledger/projects.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Does the project create path check scheme existence and tenant? Not seen in routes. | Project domain | open |
| 2 | Which migration last defines the project status CHECK, and does it allow `delayed` and `archived`? | Project domain | open |
| 3 | Should works-service proposals link to project-service schemes by event or API, and who owns the programme-to-works view? | Works domain, Project domain | open |
| 4 | Should finance-service post fund releases to the GL? The runbook says so; code does not. | Finance domain | open |
| 5 | Are the runbook SLO figures measured? | SRE | open |
| 6 | UI accessibility and language behaviour of the project screens were not read. | Web domain | open |
| 7 | Segment support beyond govt_dept. | Product | open |
| 8 | Does the escalation consumer emit `project.escalation.actioned`? | Project domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft from project-service source |
