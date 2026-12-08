---
title: "Workflow Engine (Approval Routing and Case Registry) Functional Requirements Specification"
doc_type: frs
status: draft
owner: Platform/Workflow
segments: []   # segment-agnostic: no segment switch found in workflow-service; definitions are data (workflow.definitions), not edition-forked
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/workflow-service/src/app.ts
  - services/workflow-service/src/worker.ts
  - services/workflow-service/src/topics.ts
  - services/workflow-service/src/modules/instances/routes.ts
  - services/workflow-service/src/modules/instances/consumer.ts
  - services/workflow-service/src/modules/tasks/routes.ts
  - services/workflow-service/src/modules/tasks/commands.ts
  - services/workflow-service/src/modules/tasks/consumer.ts
  - services/workflow-service/src/modules/tasks/sod.ts
  - services/workflow-service/src/modules/tasks/sweeper.ts
  - services/workflow-service/src/modules/tasks/doc-gate.ts
  - services/workflow-service/src/modules/definitions/routes.ts
  - services/workflow-service/src/modules/delegations/routes.ts
  - services/workflow-service/src/modules/forwarding/routes.ts
  - services/workflow-service/src/modules/forwarding/commands.ts
  - services/workflow-service/src/modules/authority/domain.ts
  - services/workflow-service/src/modules/authority/routes.ts
  - services/workflow-service/src/modules/case-registry/consumer.ts
  - services/workflow-service/src/modules/case-registry/repo.ts
  - services/workflow-service/src/modules/case-registry/routes.ts
  - services/workflow-service/src/modules/case-links/domain.ts
  - services/workflow-service/src/modules/case-links/routes.ts
  - services/workflow-service/src/modules/sla/routes.ts
  - services/workflow-service/src/modules/inbox/routes.ts
  - services/workflow-service/migrations/0001_init.sql
  - services/workflow-service/migrations/0010_deemed_approval_bound.sql
  - services/workflow-service/migrations/0019_check_constraints_status_columns.sql
  - services/workflow-service/migrations/0024_additional_status_type_constraints.sql
  - services/workflow-service/migrations/0026_instances_add_rejected_status.sql
  - services/workflow-service/migrations/0028_workflow_engine_100.sql
  - services/workflow-service/migrations/0030_case_registry.sql
  - services/workflow-service/migrations/0031_case_task_mgmt.sql
  - services/court-service/src/topics.ts
  - services/helpdesk-service/src/topics.ts
  - services/helpdesk-service/src/modules/tickets/consumer.ts
  - services/estab-service/src/modules/files/consumer.ts
  - services/procurement-service/src/modules/indent/consumer.ts
  - services/hrms-service/src/modules/leave/consumer.ts
  - docs/runbooks/workflow.md
  - docs/gap-ledger/workflow.md
---

# Workflow Engine (Approval Routing and Case Registry) Functional Requirements Specification

## Purpose

This document specifies what `workflow-service` does today: the central approval and routing engine (definitions, instances, tasks, delegation, SLA/escalation, maker-checker) and the cross-domain case registry. It is for product owners, domain-service developers who integrate with it, QA and reviewers. Behaviour claims cite code; where the code does not do what the wiring implies, it is recorded under Gaps rather than described as working.

## Scope

In scope: workflow definitions and versioning, instance lifecycle, task completion and routing, assignment, delegation and forwarding, SLA reminders/escalation/deemed approval, authority limits, committee quorum, finalization/reversal, the case registry, case links, deviations, checklists, comments, workbaskets, inbox, DLQ administration.

Out of scope: the domain records being approved (leave, PO, estab file, etc. live in their own services and only receive an approve/reject command), notification delivery (notification-service), audit storage (audit-service), and the web screens (`apps/web`, referenced only via the gap ledger). Segment: baseline for all segments; no segment-specific logic was found.

## Module overview

`workflow-service` has an HTTP app (`services/workflow-service/src/app.ts`) and a queue worker (`services/workflow-service/src/worker.ts`). Writes follow a CQRS pattern: a route validates and enqueues a command (HTTP 202), and a consumer in the worker applies it in one transaction together with outbox events and an inbox-dedup row. Domain services start an approval by sending `workflow.instance.create` (`services/workflow-service/src/topics.ts`; senders include estab, hrms, procurement, asset, meeting and visitor services, found by searching `services/*/src/modules/*/consumer.ts`), and receive a domain-specific approve or reject command when the approval resolves (`DISPATCH` in `topics.ts`). The runbook describes it as a Tier 1 service on port 3029 (`docs/runbooks/workflow.md`). Governing BRD: ⚠ ASSUMPTION — verify (no workflow-specific BRD section was located in this pass).

## Actors & permissions

Role arrays are per route module; the HTTP gate is `requireRole(ctx, <roles>)` from `services/workflow-service/src/shared/context.ts`. Paths in the Source column are under `services/workflow-service/src/`.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `workflow_user` | Create/list/view instances they participate in, view definitions, create delegations, use checklists/comments/closure view, complete tasks whose `roleRef` they hold | Deploy/rollback definitions, manage assignment matrix, authority limits, DLQ | `modules/instances/routes.ts:14`, `modules/definitions/routes.ts:12-13`, `modules/checklists/routes.ts:11` |
| `workflow_admin`, `tenant_admin` | Admin routes: definitions deploy/clone/rollback/import, DMN/decisions, assignment matrix and substitutions, authority limits, DLQ requeue, audit export, role members, analytics | `workflow_admin` cannot reverse a finalized instance (`REVERSAL_ROLES` is `super_admin` and `tenant_admin`) | `modules/admin/routes.ts:16`, `modules/finalization/routes.ts:15` |
| `super_admin` | Break-glass completion of any task and bypass of the assignee lock | Complete a strict-SoD task they initiated (403 `SOD_SELF_APPROVAL`) | `modules/tasks/commands.ts:90-130,217`, `modules/tasks/sod.ts` |
| `case_manager` | Case registry, case links, checklists, closure, deviations | Admin definition routes | `modules/case-registry/routes.ts:9`, `modules/case-links/routes.ts:11`, `modules/closure/routes.ts:8-9` |
| `workflow_worker` | External-task fetch-and-lock / complete / fail / extend-lock | Everything else | `modules/external-tasks/routes.ts:11` |
| `crm_admin` | Nurture-rule routes (alongside `workflow_admin`, `super_admin`) | Other admin routes | `modules/nurture/routes.ts:14` |
| `platform_admin` | Audit history view (`AUDIT_ROLES`) | Mutations | `modules/history/routes.ts:13` |
| Task assignee / role holder | Complete the task bound to their `roleRef` (or claimed by them) | Complete a task assigned to someone else (403 `NOT_ASSIGNEE`) unless admin or delegate | `modules/tasks/commands.ts:100-150` |
| Delegate | Act on a delegator's role during an active, role-scoped, dated delegation | Act if the delegator no longer holds the role (checked at use time) | `modules/tasks/commands.ts:87-130`, `modules/delegations/routes.ts:25-65` |

## Functional behaviours

### FR-WF-001: Start an approval instance

- **Trigger / precondition:** A caller `POST /v1/workflow/instances` (roles `workflow_user`, `workflow_admin`, `super_admin`) or a domain service sends command `workflow.instance.create` with `definitionCode`, `refType`, `refId`.
- **Main flow:**
  1. The route rejects a `definitionCode` that is not configured for the tenant with 422 before enqueueing.
  2. The command is accepted (202); the consumer creates the instance, resolves the definition's first node, creates the first task, and emits `workflow.instance.created`.
  3. Poison messages are routed through the DLQ wrapper (`subscribeWithDlq`).
- **Alternate / error flows:** Unconfigured definition: 422 `WORKFLOW_NOT_CONFIGURED`. A consumer-side missing definition yields a `rejected` instance (status allowed by migration 0026).
- **Postcondition:** Instance `active` with one or more `pending` tasks; `ref_type`/`ref_id` link it to the domain record.
- **Source (path):** `services/workflow-service/src/modules/instances/routes.ts:26-36`, `services/workflow-service/src/modules/instances/consumer.ts:27-135`

### FR-WF-002: Step and level progression

- **Trigger / precondition:** A task is completed with decision `approve`, `reject` or `return` and the instance is `active`.
- **Main flow:**
  1. `reject`: the instance completes as rejected and, per `refType`, a reject command is dispatched to the owning service (leave, procurement plan / PO amendment / indent / PO, estab file).
  2. `return`: work goes back to the immediately prior node (`handleReturn`).
  3. `approve` with a definition: `handleAdvance` resolves matching outgoing edges. `split`/`parallel` source nodes fan out to every matching edge; any other node advances to exactly one successor (lowest `sort_order`). `join` waits until no sibling task is open. `end` completes the instance. `call` spawns a child instance. `message_catch` creates a subscription and a wait task. Valid node types: `task, split, parallel, join, start, end, timer, xor, exclusive, call, message_catch, message_throw, signal_catch, decision`.
  4. No successor, or a terminal node: the domain approve command is dispatched and the instance completes.
  5. For `estab_file`, every approve additionally emits `estab.file.level_approved` so estab records a signed per-level note.
- **Alternate / error flows:** Task already decided: 409 `TASK_ALREADY_DECIDED` (synchronous) or an in-app "decision not applied" notice when the loser of a race is caught inside the consumer. Instance not active: 409 `INSTANCE_NOT_ACTIVE`.
- **Postcondition:** Decision, history row and audit event are written in the same transaction as the outbox dispatch.
- **Source (path):** `services/workflow-service/src/modules/tasks/consumer.ts:240-345,400-445,1295-1330`, `services/workflow-service/src/modules/tasks/commands.ts:150-285`

### FR-WF-003: Role-gated task completion and assignment lock

- **Trigger / precondition:** `POST /v1/workflow/tasks/:id/complete`.
- **Main flow:** Non-super-admin actors must hold the task's `roleRef` or hold an active delegation conveying it. A task with no `roleRef` is completable only by the assignee/delegate or an unrestricted admin role. A task claimed or assigned to a user is completable only by that user, `workflow_admin`, `super_admin` or the assignee's delegate. Bulk completion (`POST /v1/workflow/tasks/bulk-complete`) runs each item through the same gates.
- **Alternate / error flows:** 403 `ROLE_NOT_AUTHORIZED`, 403 `NOT_ASSIGNEE`.
- **Postcondition:** A `workflow.task.complete` command is enqueued with an `authz` snapshot (roles, assignee, delegation ids).
- **Source (path):** `services/workflow-service/src/modules/tasks/commands.ts:79-150,365-392`, `services/workflow-service/src/modules/tasks/routes.ts:81-112`

### FR-WF-004: Maker-checker separation of duties

- **Trigger / precondition:** Any task completion.
- **Main flow:** The actor may not have already acted on a prior step of the same instance (`SOD_REPEAT_ACTOR`). For strict ref types the instance initiator may never complete the task, even as `super_admin` (`SOD_SELF_APPROVAL`). A delegation from the submitter or a prior actor is itself an SoD conflict. A `super_admin` override of a non-strict conflict is recorded as `sodOverride` in the audit payload. The consumer re-checks SoD inside the transaction.
- **Alternate / error flows:** The maker's "correct and resubmit" (return) task is not treated as a checker decision.
- **Postcondition:** Audit event carries `sodOverride` where applicable.
- **Source (path):** `services/workflow-service/src/modules/tasks/sod.ts`, `services/workflow-service/src/modules/tasks/commands.ts:176-230`, `services/workflow-service/src/modules/tasks/consumer.ts:240-250`

### FR-WF-005: Delegation and forwarding

- **Trigger / precondition:** `POST /v1/workflow/delegations`, `POST /v1/workflow/tasks/:id/forward`, `POST /v1/workflow/tasks/:id/recall`.
- **Main flow:** A delegation requires `delegateId`, a non-empty role list, `fromDate` and a mandatory `toDate`; the span may not exceed 90 days; the delegator must hold every role listed (403 `DELEGATION_ROLE_NOT_HELD`). A revoke is refused (with an audit-only command) unless the caller is the delegator or an admin. Revocation of a role in identity-service (`identity.rbac.role.revoked`) is consumed by workflow. Forwarding reassigns a task to another user and records a `task_forwards` row; recall is allowed only to the original forwarder or an admin.
- **Alternate / error flows:** 400 `DELEGATION_BAD_RANGE`, 400 `DELEGATION_TOO_LONG`, 409 `NO_FORWARD`, 403 `FORBIDDEN`.
- **Postcondition:** Delegation row `active`, picked up by `activeForDelegate` at task completion.
- **Source (path):** `services/workflow-service/src/modules/delegations/routes.ts:18-65,120`, `services/workflow-service/src/modules/delegations/consumer.ts:16-103`, `services/workflow-service/src/modules/forwarding/commands.ts:18-140`

### FR-WF-006: Rule-based assignment

- **Trigger / precondition:** A task node is entered.
- **Main flow:** Assignment resolves via role members, a responsibility matrix, substitution rules and assignment cursors; admins maintain them through `/v1/workflow/assignment/*` and `PUT /v1/workflow/role-members`. Unassigned work can be claimed (`POST /v1/workflow/tasks/:id/claim`) or assigned (`POST /v1/workflow/tasks/:id/assign`).
- **Source (path):** `services/workflow-service/src/modules/assignment/routes.ts`, `services/workflow-service/src/modules/assignment/resolver.ts`, `services/workflow-service/src/modules/admin/routes.ts:112-130`, `services/workflow-service/src/modules/tasks/routes.ts:92-111`, `services/workflow-service/migrations/0011_advanced_orchestration.sql`, `services/workflow-service/migrations/0015_advanced_engine.sql`

### FR-WF-007: SLA, reminders, escalation and deemed approval

- **Trigger / precondition:** Sweepers run in the worker: SLA sweeper (default 30 s), timer sweeper (15 s), reminder sweeper (30 s), message-timeout sweeper (30 s); intervals are env-tunable.
- **Main flow:**
  1. Pending tasks past `due_at` and not escalated within the cooldown (default 1 h, `SLA_ESCALATION_COOLDOWN_MS`) are escalated: `escalated_at` and `escalation_count` are updated, and a history row, an escalation event/notification and an audit row are written. The recipient is resolved from the node's `escalate_to_ref`. Escalations are attributed to a fixed system actor, not the task creator.
  2. Pre-breach reminders fire at configured fractions of the SLA window (default `0.5,0.8`) and bump `reminder_count`, not `escalation_count`.
  3. A `timer` node fires when `fire_at` passes and advances through the same engine path; this is "deemed approval" and is honoured only when the node is explicitly opted in (`deemed_approval`, default false, migration 0010). A timer on a suspended instance is left alone.
  4. SLA can be paused/resumed per task (`task_sla_pauses`), against working calendars (`/v1/workflow/calendars`).
- **Postcondition:** Overdue and breach views via `GET /v1/workflow/sla/overdue` and `GET /v1/workflow/sla/breach-report`.
- **Source (path):** `services/workflow-service/src/modules/tasks/sweeper.ts:19-260`, `services/workflow-service/migrations/0010_deemed_approval_bound.sql`, `services/workflow-service/src/modules/sla/routes.ts`, `services/workflow-service/migrations/0028_workflow_engine_100.sql`

### FR-WF-008: Domain dispatch on resolution

- **Trigger / precondition:** An instance resolves (approve or reject).
- **Main flow:** The engine enqueues a domain command keyed by `refType` (table in Data & events). The same transaction commits the decision and the dispatch, so a decision and its downstream command cannot diverge.
- **Source (path):** `services/workflow-service/src/modules/tasks/consumer.ts:1295-1330`, `services/workflow-service/src/topics.ts` (`DISPATCH`)

### FR-WF-009: Definition lifecycle and designer

- **Trigger / precondition:** Admin routes under `/v1/workflow/definitions`, `/templates`, `/designer/definitions`, `/dmn/tables`, `/decisions`.
- **Main flow:** Create and deploy a definition; clone a template; list versions, diff two versions, list in-flight instances of a code, roll back, simulate (`/simulate`, `/simulate-compare`), import/export BPMN, and migrate a running instance to another version with an optional node remap.
- **Source (path):** `services/workflow-service/src/modules/definitions/routes.ts:72-192`, `services/workflow-service/src/modules/bpmn/routes.ts`, `services/workflow-service/src/modules/designer/routes.ts`, `services/workflow-service/src/modules/dmn/routes.ts`, `services/workflow-service/src/modules/simulation/routes.ts`, `services/workflow-service/src/modules/instances/routes.ts:130`

### FR-WF-010: Authority limits and approval matrix

- **Trigger / precondition:** An admin creates a limit; a second step approves it; callers query `POST /v1/workflow/authority/check`.
- **Main flow:** A limit has a scope (`role`, `designation`, `user`), a type (`financial`, `administrative`), a paise `bigint` ceiling, an effective date range and an escalate-to scope. The check returns whether the amount is within the actor's authority, the escalation chain and the final covering office.
- **Alternate / error flows:** No office covers the amount: `covered=false`.
- **Source (path):** `services/workflow-service/src/modules/authority/domain.ts:1-60`, `services/workflow-service/src/modules/authority/routes.ts:30-75`, `services/workflow-service/migrations/0032_money_bigint_paise.sql`
- **Note:** this is an advisory check endpoint; see Gaps for enforcement.

### FR-WF-011: Committee decisions and parallel consolidation

- **Trigger / precondition:** `POST /v1/workflow/committee-decisions`, `POST /v1/workflow/committee-decisions/:id/votes`, `POST /v1/workflow/parallel/consolidate`.
- **Main flow:** A committee decision is opened, votes are cast (vote uniqueness is tenant scoped, migration 0043) and a `workflow.committee.decided` event is emitted when settled.
- **Source (path):** `services/workflow-service/src/modules/quorum/routes.ts:15-72`, `services/workflow-service/src/modules/quorum/domain.ts`, `services/workflow-service/migrations/0043_committee_vote_unique_tenant_scoped.sql`

### FR-WF-012: Finalization and reversal

- **Trigger / precondition:** `POST /v1/workflow/instances/:id/finalize`, `/reversal-impact`, `/reverse`, `/guarded-edit`.
- **Main flow:** An instance is finalized (locked); reversal first reports impact, then reverses, restricted to `super_admin` and `tenant_admin`. Emits `workflow.instance.finalized` and `workflow.instance.reversed`.
- **Source (path):** `services/workflow-service/src/modules/finalization/routes.ts:13-85`, `services/workflow-service/src/modules/finalization/consumer.ts:17-39`

### FR-WF-013: Case registry (cross-domain)

- **Trigger / precondition:** A source domain emits a "created" event on a topic listed in `REGISTRATION_MAP`, or an admin calls `POST /v1/workflow/cases`.
- **Main flow:**
  1. The consumer maps the event onto a canonical registry row (`workflow.cases`), taking `sourceRefId = payload.sourceRefId ?? payload.id`; if neither is present the message is silently ignored.
  2. In one transaction it marks the message processed, inserts the case with a sequence-allocated case number and status `open`, and enqueues an audit event. Uniqueness is `(tenant, source_service, source_ref_id)`, so replays return the existing row (`created=false`).
  3. Cases can be listed (merged-away cases are hidden), fetched, given deviation observations, linked, split (at least 2 children) and merged (at least 2 sources into a target). The containment graph (`parent_child`, `split_from`, `merged_from`) must stay acyclic.
- **Alternate / error flows:** HTTP create returns 201 when created, 200 when it already existed.
- **Postcondition:** `workflow.cases` row, FORCE-RLS tenant scoped.
- **Source (path):** `services/workflow-service/src/modules/case-registry/consumer.ts:21-60`, `services/workflow-service/src/modules/case-registry/repo.ts:41-70`, `services/workflow-service/src/modules/case-registry/routes.ts:13-70`, `services/workflow-service/src/modules/case-links/domain.ts`, `services/workflow-service/migrations/0030_case_registry.sql`

### FR-WF-014: Inbox, history, analytics and case-management support

- **Main flow:** Unified approvals inbox with counts, cross-module reference summaries and per-task decision context; instance history and tenant audit history; analytics (summary, bottlenecks, cycle time, automation rate, SLA compliance, version comparison, assignment recommendations); workbaskets, checklists (templates and instances), comments, closure/reopen/archive, deviations (raise/review/revoke) and nurture rules.
- **Source (path):** `services/workflow-service/src/modules/inbox/routes.ts:54-110`, `services/workflow-service/src/modules/history/routes.ts`, `services/workflow-service/src/modules/analytics/routes.ts`, `services/workflow-service/src/modules/workbaskets/routes.ts`, `services/workflow-service/src/modules/checklists/routes.ts`, `services/workflow-service/src/modules/comments/routes.ts`, `services/workflow-service/src/modules/closure/routes.ts`, `services/workflow-service/src/modules/deviations/routes.ts`, `services/workflow-service/src/modules/nurture/routes.ts`

### FR-WF-015: Mandatory-document gate for citizen application tasks

- **Trigger / precondition:** Approve on a task whose `refType` contains "application" and has a `nodeKey` and `refId`.
- **Main flow:** The server asks citizen-service for the lane document checklist and refuses approval if mandatory documents are missing. It fails closed (an unreachable or malformed checklist is "unavailable", not a pass). Reject and return are never gated.
- **Source (path):** `services/workflow-service/src/modules/tasks/doc-gate.ts`

### FR-WF-016: Dead-letter administration

- **Main flow:** Admins list the DLQ and requeue entries, and export audit. Consumers are wrapped so a failing message is recorded in `workflow.dead_letters` rather than blocking the stream.
- **Source (path):** `services/workflow-service/src/modules/admin/routes.ts:28-80`, `services/workflow-service/src/modules/dlq/`, `services/workflow-service/migrations/0011_advanced_orchestration.sql`

## Business rules

Paths are under `services/workflow-service/`.

| ID | Rule | Source (path) |
|---|---|---|
| BRL-WF-001 | Instance statuses are `active`, `completed`, `suspended`, `cancelled`, `rejected`; task statuses are `pending`, `completed`. | `migrations/0019_check_constraints_status_columns.sql`, `migrations/0026_instances_add_rejected_status.sql` |
| BRL-WF-002 | Task decisions are `approve`, `reject`, `return`. | `src/modules/tasks/commands.ts:79-84` |
| BRL-WF-003 | A task cannot be completed unless its instance is `active`. | `src/modules/tasks/commands.ts:165` |
| BRL-WF-004 | Non-super-admin completers must hold the task `roleRef` or an active delegation conveying that role. | `src/modules/tasks/commands.ts:100-110` |
| BRL-WF-005 | An actor may not act twice in one instance; for `procurement_indent`, `procurement_po`, `procurement_plan`, `procurement_po_amendment`, `payroll_run`, `meeting_decision` the initiator can never complete the task, including `super_admin`. | `src/modules/tasks/sod.ts`, `src/modules/tasks/commands.ts:207-217` |
| BRL-WF-006 | Delegation must be role-scoped, dated, at most 90 days, and the delegator must hold each conveyed role at creation and at use time. | `src/modules/delegations/routes.ts:18-65`, `src/modules/tasks/commands.ts:87-110` |
| BRL-WF-007 | Deemed approval via timer applies only to nodes opted in with `deemed_approval=true`. | `migrations/0010_deemed_approval_bound.sql` |
| BRL-WF-008 | An exclusive node advances to exactly one successor; only split/parallel nodes fan out. | `src/modules/tasks/consumer.ts:409-420` |
| BRL-WF-009 | Escalation re-fires only after the cooldown (default 1 h) and reminders do not count as escalations. | `src/modules/tasks/sweeper.ts:26-28,105-113` |
| BRL-WF-010 | Money in authority limits is paise held as `bigint`. | `src/modules/authority/domain.ts:1-12` |
| BRL-WF-011 | Case registration is idempotent on `(tenant, source_service, source_ref_id)`. | `src/modules/case-registry/repo.ts:56-66` |
| BRL-WF-012 | The case containment graph must stay acyclic; a split needs at least 2 children, a merge at least 2 sources. | `src/modules/case-links/domain.ts:1-20,146-173` |
| BRL-WF-013 | Every consumer write is tenant scoped (FORCE RLS; `workflow_svc` is NOBYPASSRLS). Outbox relay/purge uses a separate BYPASSRLS scanner DSN, mandatory in production. | `src/worker.ts:34-75`, `migrations/0042_force_rls_sec_009.sql` |
| BRL-WF-014 | Reversal of a finalized instance is limited to `super_admin` and `tenant_admin`. | `src/modules/finalization/routes.ts:15` |

## Data & events

Tables (schema `workflow`): `instances`, `tasks`, `definitions`, `definition_nodes`, `definition_edges`, `transition_history`, `workflow_delegations`, `task_forwards`, `role_members`, `assignment_cursors`, `responsibility_matrix`, `substitution_rules`, `message_subscriptions`, `signal_subscriptions`, `decision_tables`, `dmn_tables`, `designer_definitions`, `authority_limits`, `committee_decisions`, `committee_votes`, `working_calendars`, `task_sla_pauses`, `instance_finalizations`, `cases`, `case_deviations`, `case_links`, `deviation_requests`, `entity_comments`, `workbaskets`, `checklist_templates`, `checklist_instances`, `entity_closures`, `nurture_rules`, `consumer_attempts`, `dead_letters`; plus `_outbox.messages` (partitioned) and `_inbox.processed`. Source: `services/workflow-service/migrations/0001` to `0036`.

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `workflow.instances` | `definition_id`, `ref_type`, `ref_id`, `status`, `current_node`, `context`, `created_by` | `ref_type` is CHECK-constrained; migration 0024 lists six values. ⚠ ASSUMPTION — verify later migrations 0048 and 0050 widened it to all dispatch types | `services/workflow-service/migrations/0001_init.sql`, `migrations/0024_additional_status_type_constraints.sql`, `migrations/0048_procurement_plan_amendment_ref_types.sql`, `migrations/0050_meeting_decision_employee_ref_types.sql` |
| `workflow.tasks` | `instance_id`, `node_key`, `role_ref`, `assignee_id`, `status`, `decision`, `due_at`, `escalated_at`, `escalation_count`, `reminder_count`, `escalate_to_ref`, `is_call`, `child_instance_id`, `version` | optimistic `version` | `services/workflow-service/src/modules/tasks/schema.ts`, `src/modules/tasks/consumer.ts:895-940` |
| `workflow.cases` | `case_number`, `title`, `case_type`, `status` (default `open`), `priority`, `source_service`, `source_ref_id`, `parent_case_id`, `merged_into_case_id`, `version` | unique on tenant + source + ref | `services/workflow-service/migrations/0030_case_registry.sql` |
| Events emitted | `workflow.instance.created/cancelled/rejected/suspended/resumed/finalized/reversed`, `workflow.task.assigned/completed`, `workflow.committee.decided`, `workflow.authority.escalated`, `workflow.message.*`, `workflow.signal.*`, definition/DMN/assignment/delegation/authority/case/checklist/comment events | `EVENTS` map | `services/workflow-service/src/topics.ts` |
| `workflow.task.escalated`, `workflow.task.reminder` | task and escalation detail | emitted by sweepers using literal topic strings, not declared in `EVENTS` | `services/workflow-service/src/modules/tasks/sweeper.ts:19,185` |

Dispatch to domain services (`DISPATCH`, mapping in `dispatchDomainApprove` and the reject branch of `tasks/consumer.ts`):

| `refType` | Approve command | Reject command | Subscriber found | Source (path) |
|---|---|---|---|---|
| `leave_app` | `hrms.leave.approve` | `hrms.leave.reject` | hrms-service | `services/hrms-service/src/modules/leave/consumer.ts:354,423` |
| `payroll_run` | `payroll.run.approve` | none dispatched | payroll-service (approve only) | `services/payroll-service/src/modules/payroll/consumer.ts:1187` |
| `procurement_indent` | `procurement.indent.approve` | `procurement.indent.reject` | procurement-service | `services/procurement-service/src/modules/indent/consumer.ts:83,106` |
| `procurement_po` | `procurement.po.approve` | `procurement.po.reject` | procurement-service | `services/procurement-service/src/modules/po/consumer.ts:315,395` |
| `procurement_plan` | `procurement.plan.approve` | `procurement.plan.reject` | procurement-service | `services/procurement-service/src/modules/planning/consumer.ts:118,146` |
| `procurement_po_amendment` | `procurement.po_amendment.approve` | `procurement.po_amendment.reject` | procurement-service | `services/procurement-service/src/modules/po/amendment-consumer.ts:56,118` |
| `estab_file` | `estab.file.approve` (plus `estab.file.level_approved` per level) | `estab.file.reject` | estab-service | `services/estab-service/src/modules/files/consumer.ts:269,310` |
| `asset_disposal` | `asset.dispose.approve` | none dispatched | asset-service (approve only) | `services/asset-service/src/modules/enterprise/consumer.ts:22` |

Events consumed by workflow: `tenant.tenant.created` (provisioning of seed definitions), `identity.rbac.role.revoked` (delegation invalidation), its own COMMANDS, and the case-registration topics in FR-WF-013 (`services/workflow-service/src/topics.ts` `CONSUMED_EVENTS`, `src/modules/provisioning/consumer.ts:24`, `src/modules/delegations/consumer.ts:80`).

Services that start instances (send `workflow.instance.create` or call the instances route): asset, estab, hrms (leave, contracts, recruitment), meeting, procurement (indent, planning, PO, PO amendment), visitor. Also referenced from the identity-service sync feeder, the ml-service platform integration and `packages/schemas/src/web.ts` (not examined in detail). Source: search of `services/*/src/modules/*/consumer.ts`.

## API surface

All routes are under `/v1/workflow`. Roles are those in the route module constants (see Actors). Route files are under `services/workflow-service/src/modules/`.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST/GET | `/instances`, `/instances/:id`, `/instances/search` | Start, list, view, search | `workflow_user`+ | `instances/routes.ts` |
| POST | `/instances/:id/cancel`, `/suspend`, `/resume`, `/migrate` | Lifecycle, version migration | admin roles | `instances/routes.ts:103-130` |
| GET | `/tasks`, `/inbox`, `/inbox/counts`, `/inbox/tasks/:id/context`, `/ref-summaries` | Work queues and context | `workflow_user`+ | `tasks/routes.ts`, `inbox/routes.ts` |
| POST | `/tasks/:id/complete`, `/claim`, `/assign`, `/forward`, `/recall`, `/tasks/bulk-complete` | Decide and route | task gates; `FORWARD_ROLES` | `tasks/routes.ts`, `forwarding/routes.ts` |
| POST | `/internal/open-task-refs`, `/internal/ref-decisions`, `/internal/definition-configured` | Service-to-service lookups | ⚠ ASSUMPTION — verify internal-secret guard | `tasks/routes.ts:72`, `history/routes.ts:33,51` |
| POST/GET | `/definitions`, `/definitions/:id/deploy`, `/definitions/code/:code/versions`, `/diff`, `/in-flight`, `/rollback`, `/templates`, `/templates/:id/clone` | Definition lifecycle | admin to write | `definitions/routes.ts` |
| POST/GET | `/designer/definitions`, `/dmn/tables`, `/decisions`, `/definitions/import`, `/definitions/:id/bpmn`, `/definitions/:id/simulate` | Designer, DMN, BPMN, simulation | admin to write | `designer/routes.ts`, `dmn/routes.ts`, `decisions/routes.ts`, `bpmn/routes.ts`, `simulation/routes.ts` |
| POST/GET/DELETE | `/delegations` | Delegation | `workflow_user`+ | `delegations/routes.ts` |
| POST/GET/DELETE | `/assignment/matrix`, `/assignment/substitutions`; PUT/GET `/role-members` | Assignment config | admin | `assignment/routes.ts`, `admin/routes.ts` |
| POST/GET/DELETE | `/authority/limits`, `/authority/limits/:id/approve`, `/authority/check` | Authority matrix | admin to write; `workflow_user`+ to check | `authority/routes.ts` |
| POST/GET | `/committee-decisions`, `/committee-decisions/:id/votes`, `/parallel/consolidate` | Quorum | `workflow_user`+ | `quorum/routes.ts` |
| POST/GET | `/calendars`, `/sla/preview`, `/sla/ageing`, `/tasks/:id/sla/pause`, `/tasks/:id/sla/resume`, `/sla/overdue`, `/sla/breach-report` | SLA | `workflow_user`+ | `sla/routes.ts` |
| POST/GET | `/instances/:id/finalize`, `/finalization`, `/reversal-impact`, `/reverse`, `/guarded-edit` | Finalization | admin; reverse: `super_admin`, `tenant_admin` | `finalization/routes.ts` |
| GET/POST | `/cases`, `/cases/:id`, `/cases/:id/deviations`, `/cases/:id/links`, `/cases/:id/split`, `/cases/merge` | Case registry and links | `case_manager`, admin | `case-registry/routes.ts`, `case-links/routes.ts` |
| various | `/deviations`, `/workbaskets`, `/checklist-templates`, `/checklists`, `/comments`, `/closure`, `/timeline`, `/nurture-rules`, `/messages/deliver`, `/signals/broadcast`, `/external-tasks/*` | Case-management support and messaging | per module | the matching `routes.ts` |
| GET | `/dlq`, `/audit/export`, `/history/*`, `/analytics/*` | Operations | admin / view roles | `admin/routes.ts`, `history/routes.ts`, `analytics/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-WF-001 | security | Per-user rate limit 300 req/min keyed by actor id; request body cap 1 MiB. `services/workflow-service/src/app.ts:55-70` | Load/limit test |
| NFR-WF-002 | security | Tenant isolation by RLS (`app.tenant_id` GUC) on reads and writes; scanner role required in production. `services/workflow-service/src/app.ts:72-86`, `src/worker.ts:34-75`, migrations 0013/0018/0020/0042 | Cross-tenant read test |
| NFR-WF-003 | audit | Every consumer decision enqueues `audit.event.record` in the same transaction; escalations are audited. `services/workflow-service/src/modules/tasks/consumer.ts:240`, `src/modules/tasks/sweeper.ts:162` | Audit row assertion |
| NFR-WF-004 | availability | Idempotent consumers via `_inbox.processed`; poison messages go to the DLQ. `services/workflow-service/src/modules/instances/consumer.ts:27` | Replay test |
| NFR-WF-005 | performance | Runbook SLO: 99.9% availability, p95 read under 300 ms, task assignment under 5 s, DLQ = 0. Documented target, not measured here. `docs/runbooks/workflow.md:3` | Monitoring |
| NFR-WF-006 | availability | Outbox is partitioned and future partitions are ensured daily. `services/workflow-service/src/worker.ts:107-125`, `migrations/0022_partition_outbox.sql` | Partition check |
| NFR-WF-007 | i18n | The web shows the late-decision message in en/hi; ⚠ ASSUMPTION — verify server-side message localization. `services/workflow-service/src/modules/tasks/commands.ts:63-68` | Manual |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept / psu / section8 / msme / education | None found in workflow-service; definitions are tenant data (seeded at tenant creation via `services/workflow-service/src/modules/provisioning/`). ⚠ ASSUMPTION — verify per-segment seed definition sets. | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-WF-001 | Given an unconfigured `definitionCode`, when `POST /v1/workflow/instances`, then 422 `WORKFLOW_NOT_CONFIGURED` and nothing is enqueued. | FR-WF-001 |
| AC-WF-002 | Given a configured definition, when a domain service sends `workflow.instance.create` with `refType`/`refId`, then an `active` instance and a `pending` first task exist and `workflow.instance.created` is emitted. | FR-WF-001 |
| AC-WF-003 | Given a `leave_app` instance at its last node, when the checker approves, then `hrms.leave.approve` is enqueued in the same transaction and the instance is `completed`. | FR-WF-002, FR-WF-008 |
| AC-WF-004 | Given an `estab_file` task, when approved, then `estab.file.level_approved` is enqueued, and `estab.file.approve` is enqueued on the final node. | FR-WF-002, FR-WF-008 |
| AC-WF-005 | Given a rejected `procurement_indent` task with no reason, then `procurement.indent.reject` carries a fallback reason. | FR-WF-002 |
| AC-WF-006 | Given a user without the task `roleRef` and no delegation, when completing, then 403 `ROLE_NOT_AUTHORIZED`. | FR-WF-003 |
| AC-WF-007 | Given a task assigned to user A, when user B (not admin or delegate) completes it, then 403 `NOT_ASSIGNEE`. | FR-WF-003 |
| AC-WF-008 | Given the initiator of a `procurement_po` instance who is `super_admin`, when completing the checker task, then 403 `SOD_SELF_APPROVAL`. | FR-WF-004 |
| AC-WF-009 | Given an actor who completed an earlier step, when completing a later step, then 403 `SOD_REPEAT_ACTOR`. | FR-WF-004 |
| AC-WF-010 | Given a delegation of 91 days, then 400 `DELEGATION_TOO_LONG`; given a role the delegator does not hold, then 403 `DELEGATION_ROLE_NOT_HELD`. | FR-WF-005 |
| AC-WF-011 | Given a pending task past `due_at`, when the SLA sweeper runs twice within the cooldown, then `escalation_count` increments once. | FR-WF-007 |
| AC-WF-012 | Given a timer node without `deemed_approval`, when `fire_at` passes, then it does not auto-approve. ⚠ ASSUMPTION — verify exact non-opt-in behaviour in `sweepTimerTasks`. | FR-WF-007 |
| AC-WF-013 | Given a decided task, when a second checker completes it, then 409 `TASK_ALREADY_DECIDED` naming the decider. | FR-WF-002 |
| AC-WF-014 | Given a registration event delivered twice with the same `sourceRefId`, then one `workflow.cases` row exists. | FR-WF-013 |
| AC-WF-015 | Given a registration event with neither `sourceRefId` nor `id`, then no case is created and no error is raised. | FR-WF-013 |
| AC-WF-016 | Given a case split into fewer than 2 children, or a link that would create a containment cycle, then it is rejected. | FR-WF-013 |
| AC-WF-017 | Given a citizen application task with missing mandatory documents or an unreachable checklist, when approving, then approval is refused. | FR-WF-015 |
| AC-WF-018 | Given a `workflow_admin` (not `super_admin` or `tenant_admin`), when reversing a finalized instance, then 403. | FR-WF-012 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Court case registration is dead-wired: workflow subscribes to `court.case.created`, but court-service emits `court.case.registered` (its related topics are the `court.case.register` command, the `court.case.registered` event and `court.case.status_changed`). Court cases never enter the registry via events. Confirmed from both sides. | fixed (DEF-16, PR #2718): workflow subscribes to `court.case.registered`; court payload carries `id`/`sourceRefId`/`title` | `services/workflow-service/src/modules/case-registry/consumer.ts:29`, `services/court-service/src/topics.ts:26,98,100` |
| `legal.matter.created` and `workflow.case.create` have no emitter anywhere in `services/*/src`; only workflow references them. | fixed (DEF-33, PR #2718): `legal.matter.created` is emitted by legal-service case create; `workflow.case.create` is retired (nothing ever emitted it) | `services/workflow-service/src/modules/case-registry/consumer.ts:28,30` |
| `citizen.request.created` has no emitter in `services/*/src` (helpdesk and notification only consume it). | fixed (DEF-33, PR #2718): citizen-service emits `citizen.request.created` on service-request submit | `services/workflow-service/src/modules/case-registry/consumer.ts:32`, `services/helpdesk-service/src/topics.ts:122` |
| `helpdesk.ticket.created` is emitted with `ticketId` (no `id` or `sourceRefId`); the registry reads `sourceRefId ?? id` and silently returns when absent, so helpdesk tickets are not registered although the topic name matches. Derived from the two code paths; ⚠ ASSUMPTION — verify the `emit` helper adds no `id` field. | fixed (DEF-33, PR #2718): every `helpdesk.ticket.created` carries `id` and `sourceRefId` | `services/helpdesk-service/src/modules/tickets/consumer.ts:230,272`, `services/workflow-service/src/modules/case-registry/consumer.ts:39-40` |
| Net effect: the working registry entry paths are manual `POST /v1/workflow/cases`; the `workflow.case.deviation` consumer has no known emitter either. | partial | `services/workflow-service/src/modules/case-registry/routes.ts:30`, `src/modules/case-registry/consumer.ts:61` |
| Authority limits are not enforced by the task engine: `POST /authority/check` exists and `workflow.authority.escalated` is declared, but no reference to authority was found in the `tasks/` or `instances/` completion paths. Amount-based routing must be modelled in definitions or DMN instead. | missing enforcement | `services/workflow-service/src/modules/authority/routes.ts:74`, `services/workflow-service/src/modules/tasks/commands.ts` |
| Reject of `payroll_run` and `asset_disposal` tasks completes the instance but dispatches no reject command to the owning service. | missing | `services/workflow-service/src/modules/tasks/consumer.ts:278-312` |
| Sweeper topics `workflow.task.escalated` and `workflow.task.reminder` are not declared in `EVENTS`, so registries keyed on `topics.ts` will not see them. | partial | `services/workflow-service/src/modules/tasks/sweeper.ts:19,185`, `services/workflow-service/src/topics.ts` |
| `estab.file.level_approved` is emitted only for `estab_file`; no other multi-level domain gets a per-level callback. | limited by design | `services/workflow-service/src/modules/tasks/consumer.ts:340-360` |
| Web-UI gaps are tracked in the ledger (44 items, all marked closed in the file); backend-verify items were not re-checked here. | tracked | `docs/gap-ledger/workflow.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Governing BRD section for workflow not located. | Platform/Workflow | open |
| 2 | Whether the `instances.ref_type` CHECK list was widened to every dispatch type by migrations 0048/0050 (0024 lists only six). | Platform/Workflow | open |
| 3 | Guard on `/internal/*` routes not read in detail. | Platform/Workflow | open |
| 4 | Non-opt-in timer behaviour in `sweepTimerTasks`. | Platform/Workflow | open |
| 5 | Per-segment seeded definition sets. | Platform/Workflow | open |
| 6 | Fix for the court topic mismatch: change the workflow subscription to `court.case.registered` or rename the court emit; owner decision. | Platform/Workflow, Court | open |
| 7 | Server-side localization of workflow messages. | Platform/Workflow | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft grounded in `services/workflow-service` at origin/main ea81d172d |
