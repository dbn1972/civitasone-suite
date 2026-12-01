---
title: "CRM and Citizen Engagement - Functional Requirements Spec"
doc_type: frs
status: draft
owner: CRM domain
segments: [govt_dept]   # ⚠ ASSUMPTION - verify: grievance/RTI/CPGRAMS flows are government-specific; lead, deal and loyalty flows may apply to psu/msme
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/crm-service/src/topics.ts
  - services/crm-service/src/worker.ts
  - services/crm-service/src/modules/grievances/grievances-domain.ts
  - services/crm-service/src/modules/grievances/routes.ts
  - services/crm-service/src/modules/service-requests/routes.ts
  - services/crm-service/src/modules/service-requests/overdue.ts
  - services/crm-service/src/modules/leads/lifecycle-routes.ts
  - services/crm-service/src/modules/leads/public-routes.ts
  - services/crm-service/src/modules/leads/public-capture-rate-limit.ts
  - services/crm-service/src/modules/assignment/validators.ts
  - services/crm-service/src/modules/assignment/escalation-domain.ts
  - services/crm-service/src/modules/assignment/routes.ts
  - services/crm-service/src/modules/rti/rti-route.ts
  - services/crm-service/src/shared/pii-reveal.ts
  - services/crm-service/migrations/0079_grievances.sql
  - services/crm-service/migrations/0080_service_requests.sql
  - services/crm-service/migrations/0081_rti_requests.sql
  - services/crm-service/migrations/0082_cpgrams_alignment.sql
  - services/crm-service/migrations/0108_case_status_history.sql
  - services/citizen-service/src/topics.ts
  - services/citizen-service/src/modules/grievance/domain.ts
  - services/citizen-service/src/modules/grievance/routes.ts
  - services/citizen-service/src/modules/requests/routes.ts
  - services/citizen-service/src/modules/appeal/routes.ts
  - services/citizen-service/src/modules/engagement/routes.ts
  - services/citizen-service/src/modules/escalation/routes.ts
  - services/citizen-service/src/modules/sla-sweep/scheduler.ts
  - services/helpdesk-service/src/topics.ts
  - services/helpdesk-service/src/modules/tickets/routes.ts
  - services/helpdesk-service/src/modules/tickets/itil-domain.ts
  - services/helpdesk-service/src/modules/sla-engine/
  - services/helpdesk-service/src/modules/routing/
  - services/gateway-service/src/module-guard.ts
  - services/gateway-service/src/registry.ts
  - services/cdp-service/src/modules/
  - services/loyalty-service/src/modules/
  - services/recommendation-service/src/modules/
  - docs/runbooks/crm.md
  - docs/runbooks/citizen.md
  - docs/runbooks/helpdesk.md
  - docs/gap-ledger/crm.md
  - docs/gap-ledger/cdp.md
---

# CRM and Citizen Engagement - Functional Requirements Spec

## Purpose

This spec describes what the CRM and citizen-engagement services do today, grounded in code, and lists what is not built. It is for product owners, QA, and engineers who change or test the lead-to-case-to-resolution chain. It states behaviour from source; it does not restate the BRD.

## Scope

In scope (service directories):

- `services/crm-service` - contacts and leads, assignment and escalation, grievances, service requests, RTI, citizen feedback and sentiment.
- `services/citizen-service` - citizen profiles, the citizen-facing grievance and service-request portal, appeals, alerts, notices and surveys, and the SLA sweep.
- `services/helpdesk-service` - tickets, ITIL types, SLA engine, routing, CSAT. Covered here only where it forms the case, assignment and SLA chain.
- `services/cdp-service`, `services/loyalty-service`, `services/recommendation-service` - named only to record that they exist and are not module-gated (see Gaps).

Out of scope: deals, pipelines, quotations, price books, products and commissions in `services/crm-service/src/modules/{deals,pipelines,price-books,products,commissions,quotations}` (sales-side CRM; not read for this version), and the citizen-service application, fee, issuance and catalogue modules.

Segments: baseline is `govt_dept`. Per-segment verification has not been done (see Segment variations).

## Module overview

The suite exposes three overlapping case surfaces, each with its own tables, status vocabulary and routes:

| Surface | Service | Prefix | Status vocabulary |
|---|---|---|---|
| Staff-side grievances, service requests, RTI | crm-service | `/v1/crm/...` | Grievance: CPGRAMS `REGISTERED/FORWARDED/ATTENDED/DISPOSED/APPEAL`; service request: `open/in_progress/pending/resolved/closed/cancelled` |
| Citizen-portal grievances and requests | citizen-service | `/v1/citizen/...` | Grievance: `registered/assigned/in_progress/resolved/closed/reopened` |
| IT/ITIL-style tickets | helpdesk-service | `/v1/helpdesk/...` | Incident: `open/assigned/investigating/resolved/closed` (plus problem and change types) |

Evidence: `services/crm-service/src/modules/grievances/grievances-domain.ts:21-27`, `services/crm-service/src/modules/service-requests/routes.ts:25`, `services/citizen-service/src/modules/grievance/domain.ts:1`, `services/helpdesk-service/src/modules/tickets/itil-domain.ts:18-33`.

Gateway routes for all three plus cdp, recommendations and loyalty are registered in `services/gateway-service/src/registry.ts:96-102`. No BRD is linked: no CRM or citizen BRD file was found under `docs/` in this pass. ⚠ ASSUMPTION - verify: the governing BRD is the repo-root BRD referenced by the owner; link it before moving to in-review.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `crm_user` | Register, assign, forward, resolve and escalate grievances; create service requests and move them to `in_progress/pending/resolved`; read masked contact PII | Close or cancel service requests or close grievances; read PII in clear | `services/crm-service/src/modules/service-requests/routes.ts:21-22,397-401`, `services/crm-service/src/modules/grievances/routes.ts:349-351` |
| `crm_admin`, `tenant_admin`, `super_admin` | All of the above plus close/cancel; manage assignment rules, queues, territories, escalation rules | Read PII in clear without an audited reveal (the gap ledger records that reveal is masked-by-default even for these roles) | `services/crm-service/src/modules/service-requests/routes.ts:22`, `services/crm-service/src/shared/pii-reveal.ts:31`, `docs/gap-ledger/crm.md:19` |
| `citizen`, `citizen_officer`, `citizen_admin` | Use the citizen-service grievance and request routes | Access other tenants' data | `services/citizen-service/src/modules/grievance/routes.ts:15` |
| `helpdesk_user` | Work tickets, notes, links | Bulk actions, transfers, SLA policy admin | `services/helpdesk-service/src/modules/tickets/routes.ts:14-15`, `services/helpdesk-service/src/modules/tickets/bulk-routes.ts:8` |
| `helpdesk_admin` | Bulk action, transfer, routing and SLA configuration | - | `services/helpdesk-service/src/modules/tickets/bulk-routes.ts:8`, `services/helpdesk-service/src/modules/tickets/transfer-routes.ts:8` |
| Anonymous public caller | Submit a lead through a published capture form | Anything else; the form must be enabled | `services/crm-service/src/modules/leads/public-routes.ts:212-221` |

Role names above are re-derived from source constants, not from other docs. Whether the issuing identity service grants exactly these names to real users is unverified. ⚠ ASSUMPTION - verify.

## Functional behaviours

### FR-CRM-001: Public lead capture

- **Trigger / precondition:** An unauthenticated POST to a published, enabled capture form.
- **Main flow:**
  1. The form is resolved by `formKey`; a disabled form behaves as not found.
  2. A rate limit is applied before the body is parsed; it is a per-form budget.
  3. The lead is captured through the inbound-capture command.
- **Alternate / error flows:** Limiter cannot answer: request refused with 429 (fail closed). Oversized body: 413 before buffering.
- **Postcondition:** A lead (a contact with a lead status) exists for assignment.
- **Source (path):** `services/crm-service/src/modules/leads/public-routes.ts:205-225`, `services/crm-service/src/modules/leads/public-capture-rate-limit.ts:1-55`, `services/crm-service/src/topics.ts` (`inboundCapture`)

### FR-CRM-002: Inbound lead capture from channels

- **Trigger / precondition:** Authenticated POST from an email, telephony, chatbot, whatsapp or partner_api source.
- **Main flow:** The route enqueues `crm.lead.inbound_capture` and the consumer creates the lead.
- **Source (path):** `services/crm-service/src/modules/leads/inbound-routes.ts:58`, `services/crm-service/src/topics.ts` (`inboundCapture` comment)

### FR-CRM-003: Lead lifecycle transition

- **Trigger / precondition:** A `CRM_ROLES` user posts a target status for an active lead.
- **Main flow:**
  1. Current status is read under tenant RLS.
  2. The target is checked against the allowed map: `new` to `qualified/nurture/disqualified`; `qualified` to `converted/nurture/recycled`; `nurture` to `qualified/disqualified`; `recycled` to `qualified/nurture`; `disqualified` to `new/qualified`.
  3. For `nurture`, `recycled`, `disqualified` a reason code from the per-tenant catalogue is required.
  4. A `crm.lead.transition` command is enqueued.
- **Alternate / error flows:** Missing lead returns 404. Disallowed target is rejected. The exact error code and the full reason-code rules for other targets were not read in this pass. ⚠ ASSUMPTION - verify.
- **Postcondition:** Lead status updated by the consumer.
- **Source (path):** `services/crm-service/src/modules/leads/lifecycle-routes.ts:20-75`

### FR-CRM-004: Lead assignment and acceptance

- **Trigger / precondition:** A lead needs an owner.
- **Main flow:** Rules of type `territory`, `round_robin`, `score_threshold`, `product`, `segment`, `language`, `capacity` route the lead; the assignee accepts via `POST /v1/crm/leads/:id/accept`; each assignment is logged in `crm.lead_assignment_log`.
- **Source (path):** `services/crm-service/src/modules/assignment/validators.ts:4-12`, `services/crm-service/src/modules/assignment/routes.ts:201-219`, `services/crm-service/migrations/0044_assignment_rules.sql:47`
- **Note:** Rule evaluation order and tie-breaking were not read. ⚠ ASSUMPTION - verify.

### FR-CRM-005: Lead escalation for unaccepted or unattended leads

- **Trigger / precondition:** An enabled escalation rule with trigger `unaccepted` or `unattended` and a threshold in minutes.
- **Main flow:** A worker-side interval scheduler evaluates leads: `unaccepted` = assigned but never accepted past the threshold; `unattended` = no activity (falling back to assigned time) past the threshold. Matches are escalated to a recipient role or user and may be reassigned.
- **Alternate / error flows:** A duplicate rule (same trigger, threshold and recipient) is rejected with 409 `DUPLICATE_RULE`.
- **Source (path):** `services/crm-service/src/modules/assignment/escalation-domain.ts:1-60`, `services/crm-service/src/modules/assignment/scheduler.ts`, `services/crm-service/src/modules/assignment/routes.ts:127-150`, `services/crm-service/src/worker.ts:13`

### FR-CRM-006: Register a grievance (staff side)

- **Trigger / precondition:** A `CRM_ROLES` user submits citizen name, category, subject, optional contact, phone, email, priority (default `normal`) and due date.
- **Main flow:**
  1. A reference number `<MINISTRY_CODE>/<year>/<6-digit seq>` is drawn from `crm.grievance_ref_seq`; `MINISTRY_CODE` defaults to `DARPG`.
  2. The row is inserted with status `REGISTERED`.
  3. A register event and an audit record are written in the same transaction; the payload carries no citizen PII.
- **Postcondition:** 201 with the new row.
- **Source (path):** `services/crm-service/src/modules/grievances/routes.ts:82-126`, `services/crm-service/src/modules/grievances/grievances-domain.ts:30-44`, `services/crm-service/migrations/0082_cpgrams_alignment.sql`

### FR-CRM-007: Assign, forward, resolve, close a grievance

- **Trigger / precondition:** Existing grievance.
- **Main flow:** `assign`, `forward` (to a department or office, free text up to 200 chars), `resolve` (resolution text required), `close` (admin roles only). Each is a PATCH under `/v1/crm/grievances/:id/`.
- **Alternate / error flows:** Optimistic concurrency through an `If-Match` version; a stale version yields a conflict, otherwise 404.
- **Source (path):** `services/crm-service/src/modules/grievances/routes.ts:232-387`
- **Note:** Mapping of these actions to `FORWARDED/ATTENDED/DISPOSED` was read for escalate only; the other handlers' target statuses were not verified. ⚠ ASSUMPTION - verify.

### FR-CRM-008: Appeal a grievance

- **Trigger / precondition:** Grievance is not `DISPOSED`.
- **Main flow:** `PATCH .../escalate` or `.../first-appeal` sets status `APPEAL`, priority `urgent`, stores the appeal reason and `escalated_at`, bumps `version`, emits an appeal audit event.
- **Alternate / error flows:** Already disposed or missing: 404 (or conflict when `If-Match` was sent).
- **Source (path):** `services/crm-service/src/modules/grievances/routes.ts:389-470`
- **Note:** The two routes have identical bodies; there is no separate second-appeal step for grievances (RTI has one, FR-CRM-011).

### FR-CRM-009: Create a service request

- **Trigger / precondition:** A `CRM_ROLES` user supplies citizen name, service type, subject, optional intake channel (`walk_in`, `phone`, `portal`, `email`, `letter`), priority, due date, optional related account.
- **Main flow:** The request gets a reference from `nextServiceRequestRef`, is inserted `open`, and writes a status-history row.
- **Alternate / error flows:** A duplicate check (`POST .../duplicate-check`, body not query string because it carries phone or email) reports an existing open request for the same citizen.
- **Source (path):** `services/crm-service/src/modules/service-requests/routes.ts:27-103,106,211`, `services/crm-service/src/shared/reference-numbers.ts`
- **Note:** The exact path of the duplicate-check route (line 211) was not printed; verify. ⚠ ASSUMPTION - verify.

### FR-CRM-010: Service-request status, resolution and citizen notification

- **Trigger / precondition:** `PATCH /v1/crm/service-requests/:id/status` with a target status.
- **Main flow:**
  1. `closed` and `cancelled` require an admin role.
  2. Update runs only while the row is not already `closed`/`cancelled`; an optional `version` gives 409 on a stale write.
  3. `resolved_at` and `closed_at` are stamped once.
  4. On `resolved` or `closed`, the notification channel is recorded (email first, else SMS) or `no_contact` when neither exists.
  5. A status-history row and an audit event are written in the same transaction.
  6. A consumer sends the citizen notification and records the outcome.
- **Alternate / error flows:** Assignment is not accepted on this route; it has its own manager-only, audited route.
- **Postcondition:** Request terminal state with timeline and notify outcome.
- **Source (path):** `services/crm-service/src/modules/service-requests/routes.ts:396-470`, `services/crm-service/src/modules/service-requests/notify-consumer.ts`, `services/crm-service/src/shared/case-status-history.ts`

### FR-CRM-011: RTI request lifecycle

- **Trigger / precondition:** RTI intake with a received date.
- **Main flow:** Register; forward; respond; first appeal; decide first appeal; second appeal; dispose. The 30-day statutory clock is a generated `due_at` column running from the received date; a future received date is refused with 422.
- **Source (path):** `services/crm-service/src/modules/rti/rti-route.ts:9,50-104,192-294`, `services/crm-service/migrations/0081_rti_requests.sql`
- **Note:** A parallel RTI and CPIO-directory implementation also exists in citizen-service (`citizen.rti.*` commands). Which one is the system of record was not determined. See Gaps.

### FR-CRM-012: Citizen-portal grievance (citizen-service)

- **Trigger / precondition:** `POST /v1/citizen/grievances` by a `CITIZEN_ROLES` user.
- **Main flow:** The register consumer creates the grievance already `assigned` to a department inferred from the category (water, electric, health, road/transport, otherwise general) and infers priority (corruption, safety, emergency to urgent; water, electricity, health to high; else normal). Officers then assign, act, resolve, escalate, reopen.
- **Alternate / error flows:** Transitions are enforced: `registered` to `assigned`; `assigned` to `in_progress/resolved`; `in_progress` to `resolved/closed`; `resolved` to `closed/reopened`; `closed` to `reopened`; `reopened` to `assigned/in_progress`. An officer assign on an already `assigned` grievance is a re-assignment, not a transition. Violations throw `INVALID_TRANSITION`.
- **Source (path):** `services/citizen-service/src/modules/grievance/domain.ts:1-45`, `services/citizen-service/src/modules/grievance/routes.ts:29-115`
- **Note:** The keyword-to-department and keyword-to-priority maps are hard-coded in code, not configurable. See Gaps.

### FR-CRM-013: SLA sweep and auto-escalation (citizen-service)

- **Trigger / precondition:** A periodic tick (default every 5 minutes, enabled unless `SLA_SWEEP_ENABLED=false`).
- **Main flow:** The sweep scans every tenant's open grievances, applications, tickets and RTIs past deadline and publishes a `*SlaCheck` command with a deterministic message id per entity, so a given overdue item fires one breach across repeated ticks. A grievance still `assigned` after 7 days (`GRIEVANCE_ESCALATION_SLA_DAYS`) is auto-escalated unless a per-message `slaDays` overrides.
- **Alternate / error flows:** A failing tenant is caught and skipped.
- **Source (path):** `services/citizen-service/src/modules/sla-sweep/scheduler.ts:1-45`, `services/citizen-service/src/modules/grievance/domain.ts:3,56-61`, `services/citizen-service/src/modules/grievance/consumer.ts:201`, `docs/runbooks/citizen.md` (FM-01)

### FR-CRM-014: Ticket handling and SLA (helpdesk-service)

- **Trigger / precondition:** A `HELPDESK_ROLES` user creates and works a ticket.
- **Main flow:** Create, assign, transition (type-aware: a typeless ticket is treated as an incident; legacy `assigned`/`in_progress` map to `investigating`), notes (internal or public), links, transfer, reopen, bulk action (max 50). SLA: per-priority response and resolution minutes with an escalate-after threshold; calendars, pause, resume, extend; breach list and metrics; CSAT and CES surveys.
- **Alternate / error flows:** Incident transitions: `open/assigned` to `investigating`; `investigating` to `resolved`; `resolved` to `closed`. An unclassifiable typeless ticket gets 422 `NO_TICKET_TYPE`.
- **Source (path):** `services/helpdesk-service/src/modules/tickets/routes.ts:18-95`, `services/helpdesk-service/src/modules/tickets/itil-domain.ts:18-38`, `services/helpdesk-service/src/modules/sla-engine/`, `services/helpdesk-service/src/topics.ts`

### FR-CRM-015: Helpdesk routing and agent capacity

- **Trigger / precondition:** New or re-queued ticket.
- **Main flow:** Routing rules (create, update, delete, validate, evaluate), per-agent capacity, hold queue enqueue and dequeue, and a failures log.
- **Source (path):** `services/helpdesk-service/src/modules/routing/` (routes at lines 89-317), `services/helpdesk-service/migrations/0023_routing_rules.sql`, `0024_agent_capacity.sql`, `0025_hold_queue.sql`, `0026_routing_failures.sql`
- **Note:** Rule matching semantics not read. ⚠ ASSUMPTION - verify.

### FR-CRM-016: Citizen engagement - alerts, notices, surveys

- **Trigger / precondition:** Officer drafts, then publishes or withdraws; a citizen answers surveys.
- **Main flow:** Create and publish/withdraw alerts and notices; create, publish and close surveys; citizen posts a response and reads their own (`/responses/mine`); staff read all responses. Reads and writes carry separate rate limits.
- **Source (path):** `services/citizen-service/src/modules/engagement/routes.ts:35-207`, `services/citizen-service/migrations/0041_citizen_engagement.sql`

### FR-CRM-017: Citizen feedback and sentiment

- **Trigger / precondition:** Feedback posted; sentiment derived.
- **Main flow:** `POST /v1/crm/citizen-feedback`, summary and list reads; sentiment list and summary reads. Interaction sentiment is stored (`0035_interaction_sentiments.sql`).
- **Source (path):** `services/crm-service/src/modules/sentiment/feedback-routes.ts:34-49`, `services/crm-service/src/modules/sentiment/routes.ts:79-89`
- **Note:** How sentiment is computed (rules or model) was not read. ⚠ ASSUMPTION - verify.

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-CRM-001 | Grievance reference is `<MINISTRY_CODE>/<year>/<6-digit sequence>`; ministry code defaults to `DARPG`. | `services/crm-service/src/modules/grievances/grievances-domain.ts:30-44` |
| BRL-CRM-002 | Legacy statuses map to CPGRAMS: open to REGISTERED, assigned to FORWARDED, in_progress to ATTENDED, resolved and closed to DISPOSED, escalated to APPEAL. | `services/crm-service/src/modules/grievances/grievances-domain.ts:54-61` |
| BRL-CRM-003 | An appeal sets priority `urgent` and is refused on a `DISPOSED` grievance. | `services/crm-service/src/modules/grievances/routes.ts:389-410` |
| BRL-CRM-004 | Only admin roles may close a grievance or close/cancel a service request. | `services/crm-service/src/modules/grievances/routes.ts:349-351`, `services/crm-service/src/modules/service-requests/routes.ts:401-403` |
| BRL-CRM-005 | A `closed` or `cancelled` service request is immutable through the status route. | `services/crm-service/src/modules/service-requests/routes.ts:445-447` |
| BRL-CRM-006 | Service-request assignment is a separate, manager-only, audited, active-user-checked route; the status PATCH ignores `assignedTo`. | `services/crm-service/src/modules/service-requests/routes.ts:64-72,89-95` |
| BRL-CRM-007 | Resolving or closing a service request records the citizen notify channel (email, else SMS, else `no_contact`). | `services/crm-service/src/modules/service-requests/routes.ts:415-431` |
| BRL-CRM-008 | A service request is overdue only if its due date is past and it is still workable; one shared definition drives list filter and web pill. | `services/crm-service/src/modules/service-requests/overdue.ts:1-12` |
| BRL-CRM-009 | RTI statutory deadline is receipt date plus 30 days; a future receipt date is refused. | `services/crm-service/src/modules/rti/rti-route.ts:50-54,102-104` |
| BRL-CRM-010 | Lead status moves only along the allowed map; `nurture/recycled/disqualified` require a catalogue reason code. | `services/crm-service/src/modules/leads/lifecycle-routes.ts:20-37` |
| BRL-CRM-011 | Duplicate escalation rules (trigger, threshold, recipient) are rejected. | `services/crm-service/src/modules/assignment/routes.ts:127-150` |
| BRL-CRM-012 | Citizen-portal grievance transitions follow the fixed map in FR-CRM-012; self-transitions are invalid except officer re-assign. | `services/citizen-service/src/modules/grievance/domain.ts:5-30` |
| BRL-CRM-013 | Grievance still `assigned` after 7 days is auto-escalated; one breach per entity per sweep identity. | `services/citizen-service/src/modules/grievance/domain.ts:3,56-61`, `services/citizen-service/src/modules/sla-sweep/scheduler.ts:20-36` |
| BRL-CRM-014 | Default helpdesk SLA (when no tenant config): critical 30/240/60, high 60/480/120, medium 240/1440/480, low 480/2880/1440 minutes (response / resolution / escalate-after). | `services/helpdesk-service/src/modules/sla-engine/` (defaults near lines 72-75 of the SLA config route file) |
| BRL-CRM-015 | Unauthenticated lead capture fails closed when its rate limiter cannot answer. | `services/crm-service/src/modules/leads/public-capture-rate-limit.ts:14-31` |
| BRL-CRM-016 | PII on grievance, service-request and RTI reads is masked by default; clear values need an audited reveal. | `services/crm-service/src/shared/pii-reveal.ts`, `services/crm-service/src/modules/service-requests/routes.ts:9`, `docs/gap-ledger/crm.md:19` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `crm.grievances` | reference_no, category, status, priority, due_at, appeal_reason, escalated_at, version | CPGRAMS statuses from 0082 | `services/crm-service/migrations/0079_grievances.sql`, `0082_cpgrams_alignment.sql` |
| `crm.service_requests` | service type, status, assigned_to, due_at, resolved_at, closed_at, status_note, citizen_notify_*, version | Intake channel and related account added later | `services/crm-service/migrations/0080_service_requests.sql` |
| `crm.rti_requests` | received date, generated due_at | 30-day clock | `services/crm-service/migrations/0081_rti_requests.sql` |
| `crm.case_status_history` | resource type, resource id, from/to status, note, actor | Shared timeline for service requests (and other cases) | `services/crm-service/migrations/0108_case_status_history.sql` |
| `crm.assignment_rules`, `crm.lead_assignment_log`, `crm.escalation_rules` | rule type, thresholds, recipient | Lead routing and escalation | `services/crm-service/migrations/0016_assignment_rules.sql`, `0044_assignment_rules.sql`, `0047_lead_escalation.sql` |
| Citizen grievance, requests, appeals, alerts, notices, surveys | see tables in the citizen-service migrations | Not column-level read | `services/citizen-service/migrations/0001_init.sql`, `0031_citizen_service_requests.sql`, `0041_citizen_engagement.sql` |
| Helpdesk tickets, notes, links, SLA policies and pauses, routing rules, CSAT/CES | see helpdesk-service migrations | Not column-level read | `services/helpdesk-service/migrations/0001_init.sql` to `0039_add_investigating_status.sql` |
| Commands (examples) | `crm.lead.transition`, `crm.lead.convert`, `citizen.grievance.register`, `citizen.grievance.escalate`, `helpdesk.ticket.transition`, `helpdesk.ticket.sla_pause` | Naming `{service}.{entity}.{action}` | `services/crm-service/src/topics.ts`, `services/citizen-service/src/topics.ts`, `services/helpdesk-service/src/topics.ts` |
| Events (examples) | `crm.lead.escalated`, `crm.rti.disposed`, `crm.service_request.citizen_notified`, `crm.task.escalated` | Audit events are written in the same transaction as the change | `services/crm-service/src/topics.ts:453-525`, `services/crm-service/src/shared/route-audit.ts` |

Ongoing consumers and schedulers in crm-service worker: escalation scheduler, task escalation scheduler, document alert scheduler, outbox purge (`services/crm-service/src/worker.ts:13-40`).

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/crm/public/leads/:formKey` | Public lead capture | public (rate limited) | `services/crm-service/src/modules/leads/public-routes.ts:212` |
| POST | `/v1/crm/leads/inbound` | Channel lead capture | `CRM_ROLES` | `services/crm-service/src/modules/leads/inbound-routes.ts:58` |
| POST | `/v1/crm/leads/:id/transition` | Lead status change | `CRM_ROLES` | `services/crm-service/src/modules/leads/lifecycle-routes.ts:50` |
| POST | `/v1/crm/leads/:id/assign`, `/accept` | Assign and accept | `CRM_ROLES` (⚠ ASSUMPTION - verify: role list not read) | `services/crm-service/src/modules/assignment/routes.ts:201-209` |
| GET/POST/PUT/DELETE | `/v1/crm/assignment-rules`, `/assignment-queues`, `/territories`, `/partners`, `/branches`, `/escalation-rules` | Routing configuration | admin (⚠ ASSUMPTION - verify) | `services/crm-service/src/modules/assignment/routes.ts:155-396` |
| POST/GET | `/v1/crm/grievances`, `/stats`, `/:id`, `/export` | Register, list, read, export | `CRM_ROLES` | `services/crm-service/src/modules/grievances/routes.ts:82-197`, `export-routes.ts:70` |
| PATCH | `/v1/crm/grievances/:id/{assign,forward,resolve,close,escalate,first-appeal}` | Grievance actions | `CRM_ROLES`; close is admin | `services/crm-service/src/modules/grievances/routes.ts:232-430` |
| POST/GET/PATCH | `/v1/crm/service-requests`, `/:id`, `/:id/history`, `/:id/status`, `/export` | Service requests | `CRM_ROLES`; close/cancel admin | `services/crm-service/src/modules/service-requests/routes.ts:106-555` |
| POST/GET/PATCH | `/v1/crm/rti`, `/authorities`, `/:id/{forward,respond,first-appeal,first-appeal/decide,second-appeal,dispose}` | RTI | `CRM_ROLES` (⚠ ASSUMPTION - verify) | `services/crm-service/src/modules/rti/rti-route.ts:91-294` |
| POST/GET | `/v1/crm/citizen-feedback`, `/summary`; GET `/v1/crm/sentiment`, `/summary` | Feedback and sentiment | `CRM_ROLES` (⚠ ASSUMPTION - verify) | `services/crm-service/src/modules/sentiment/` |
| POST/PATCH/GET | `/v1/citizen/grievances`, `/:id/{assign,actions,resolve,escalate,reopen}` | Citizen-service grievances | `CITIZEN_ROLES` | `services/citizen-service/src/modules/grievance/routes.ts:29-115` |
| POST/GET/PATCH | `/v1/citizen/requests`, `/:id`, `/:id/status`, `/:id/routing` | Citizen service requests | citizen roles (⚠ ASSUMPTION - verify) | `services/citizen-service/src/modules/requests/routes.ts:17-54`, `routing/routes.ts:109` |
| POST/GET | `/v1/citizen/appeals` and `/:id/{assign,transfer-records,hearings,hearings/record,order/prepare,order/issue}` | RTI-style appeals | per route (not read) | `services/citizen-service/src/modules/appeal/routes.ts:17-81` |
| GET/POST | `/v1/citizen/alerts`, `/notices`, `/surveys` and publish/withdraw/close/responses | Engagement | rate limited; roles not read | `services/citizen-service/src/modules/engagement/routes.ts:35-207` |
| POST/GET | `/v1/citizen/tickets/:id/escalate`, `/sla/breaches` | Escalation and breach list | not read | `services/citizen-service/src/modules/escalation/routes.ts:22-34` |
| POST/GET/PATCH/DELETE | `/v1/helpdesk/tickets` family (assign, transition, notes, links, transfer, reopen, bulk, views) | Tickets | `helpdesk_user`; admin for bulk, transfer | `services/helpdesk-service/src/modules/tickets/` |
| GET/POST/PATCH | `/v1/helpdesk/sla/*`, `/v1/helpdesk/csat*` | SLA and satisfaction | admin for config | `services/helpdesk-service/src/modules/sla/`, `sla-engine/` |
| GET/POST/PATCH/DELETE | `/v1/helpdesk/routing/*` | Routing | admin for config (⚠ ASSUMPTION - verify) | `services/helpdesk-service/src/modules/routing/` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-CRM-001 | security | Tenant isolation: RLS applied across crm tables; every query also filters by tenant id. | Migrations `0007_rls_tenant_isolation.sql`, `0009_rls_full_tenant_isolation.sql`; test with a second tenant |
| NFR-CRM-002 | audit | State changes emit a domain and audit event in the same transaction as the write; payload carries no citizen PII. | `services/crm-service/src/shared/route-audit.ts`; assert one audit row per transition |
| NFR-CRM-003 | security | Citizen PII is encrypted at rest and masked on read by default (DPDP). | `services/crm-service/migrations/0005_pii_encryption.sql`, `services/crm-service/src/shared/pii-reveal.ts` |
| NFR-CRM-004 | security | Public lead capture is rate limited per form on an atomic counter, and fails closed. | `services/crm-service/src/modules/leads/public-capture-rate-limit.ts` |
| NFR-CRM-005 | availability | SLA sweep is idempotent per entity and tolerates a failing tenant. | `services/citizen-service/src/modules/sla-sweep/scheduler.ts`; `docs/runbooks/citizen.md` FM-01 |
| NFR-CRM-006 | availability | Recovery steps and RPO/RTO are in the runbooks. Numeric RPO/RTO figures were not extracted. ⚠ ASSUMPTION - verify | `docs/runbooks/crm.md`, `docs/runbooks/citizen.md` |
| NFR-CRM-007 | performance | List endpoints are paged; the staff grievance list previously truncated silently at 50 rows. Ledger marks it closed. | `docs/gap-ledger/crm.md:3018-3040` |
| NFR-CRM-008 | accessibility, i18n | WCAG and Hindi/regional-language targets for these screens were not read. ⚠ ASSUMPTION - verify | Gap-ledger per-page items |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline: CPGRAMS-aligned grievances, RTI with 30-day clock | no (code-read only; no deployment test in this pass) |
| psu, section8, msme, education | Unknown; no segment switch was found in the files read | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-CRM-001 | Given an enabled capture form, when an anonymous POST arrives, then a lead is created; given a disabled form, then the response is 404; given the limiter is down, then 429. | FR-CRM-001 |
| AC-CRM-002 | Given a lead in `new`, when a transition to `converted` is requested, then it is rejected; when to `nurture` without a reason code, then it is rejected. | FR-CRM-003 |
| AC-CRM-003 | Given two escalation rules with the same trigger, threshold and recipient, when the second is created, then the response is 409 `DUPLICATE_RULE`. | FR-CRM-005 |
| AC-CRM-004 | Given a registered staff grievance, then its reference matches `^[A-Z]+/\d{4}/\d{6}$` and its status is `REGISTERED`. | FR-CRM-006 |
| AC-CRM-005 | Given a `DISPOSED` grievance, when `first-appeal` is called, then 404; given an open one, then status `APPEAL` and priority `urgent`. | FR-CRM-008 |
| AC-CRM-006 | Given a stale `version`, when a service-request status PATCH is sent, then 409 and no history row is added. | FR-CRM-010 |
| AC-CRM-007 | Given a `crm_user`, when closing a service request, then 403; given `crm_admin`, then it closes and `closed_at` is set once. | FR-CRM-010 |
| AC-CRM-008 | Given a citizen with neither email nor phone, when the request is resolved, then `citizen_notify_outcome` is `no_contact`. | FR-CRM-010 |
| AC-CRM-009 | Given an RTI with a future received date, when it is registered, then 422. | FR-CRM-011 |
| AC-CRM-010 | Given a citizen-portal grievance in `registered`, when moved to `resolved`, then `INVALID_TRANSITION`. | FR-CRM-012 |
| AC-CRM-011 | Given a grievance `assigned` more than 7 days with the sweep running twice, then exactly one escalation fires. | FR-CRM-013 |
| AC-CRM-012 | Given a typeless ticket in status `assigned`, when transitioned to `resolved` through `investigating`, then it succeeds as an incident; given an unclassifiable status, then 422 `NO_TICKET_TYPE`. | FR-CRM-014 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| `cdp-service`, `loyalty-service`, `recommendation-service` routes are not in the gateway module map (`ROUTE_TO_MODULE` has `crm`, `citizen`, `helpdesk` but no `cdp`, `loyalty` or `recommendations`) although they are registered in the gateway registry. Under `enforce` mode the guard header says an unmapped route fails closed; under `off` it is ungated. Which mode production runs was not checked. | missing (uncatalogued) | `services/gateway-service/src/module-guard.ts:60-113` and header lines 12-22; `services/gateway-service/src/registry.ts:96-102` |
| Three parallel grievance implementations (crm-service CPGRAMS, citizen-service, and helpdesk tickets) with different status vocabularies and no mapping between them. | partial (design gap) | `services/crm-service/src/modules/grievances/grievances-domain.ts:21-27`, `services/citizen-service/src/modules/grievance/domain.ts:1` |
| Two RTI implementations (crm-service `/v1/crm/rti`, citizen-service `citizen.rti.*` and `/v1/citizen/appeals`); system of record undefined. | partial | `services/crm-service/src/modules/rti/rti-route.ts`, `services/citizen-service/src/topics.ts` |
| Citizen-service grievance department and priority inference is keyword-based and hard-coded; no tenant-configurable routing for it (helpdesk has configurable routing). | partial | `services/citizen-service/src/modules/grievance/domain.ts:31-52` |
| Staff grievance has no explicit SLA engine: only a free-form `dueAt`; automatic SLA escalation exists in citizen-service and helpdesk only. ⚠ ASSUMPTION - verify (crm grievance scheduler not exhaustively searched). | partial | `services/crm-service/src/modules/grievances/grievances-domain.ts:65-75`, `services/crm-service/src/worker.ts:13-15` |
| Grievance `escalate` and `first-appeal` routes are duplicates; no second appeal step for grievances. | partial | `services/crm-service/src/modules/grievances/routes.ts:389-470` |
| CRM gap ledger: 343 ACTION, 16 BACKEND-VERIFY and 1 CANNOT-VERIFY items over 56 pages; 336 items carry a ticked Status and none are unticked in the file. A ticked item records "closed", so the open set is whatever the Counts line minus ticked items implies; not reconciled here. | needs reconciliation | `docs/gap-ledger/crm.md:5,7` |
| CDP ledger lists 27 ACTION, 8 BACKEND-VERIFY items; not read in detail. | not assessed | `docs/gap-ledger/cdp.md:5` |
| Behaviour of cdp events, identity stitching, DSAR, segments, activations, loyalty accrual/redemption and recommendation NBA is not specified in this version. | not assessed | `services/cdp-service/src/modules/`, `services/loyalty-service/src/modules/`, `services/recommendation-service/src/modules/` |
| Sales-side CRM (deals, pipelines, quotations, campaigns) not specified here. | out of scope for 0.1 | `services/crm-service/src/modules/deals/` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Governing BRD for CRM and citizen engagement is not linked; no BRD found under `docs/`. | CRM domain | open |
| 2 | Role names (`crm_user`, `helpdesk_admin`, `citizen_officer`, and so on) are the names the identity service really issues. | Platform | open |
| 3 | Segment applicability beyond `govt_dept` is unknown. | CRM domain | open |
| 4 | Reason-code rules for lead targets other than `nurture/recycled/disqualified`, and exact error codes. | CRM domain | open |
| 5 | Rule evaluation order and tie-breaking for lead assignment and helpdesk routing. | CRM domain | open |
| 6 | Which RTI and which grievance implementation is the system of record. | Product owner | open |
| 7 | Gateway module-guard mode in production, which decides whether cdp, loyalty and recommendations are reachable un-gated. | Platform | open |
| 8 | How sentiment is computed (rule or model); advisory only if a model. | CRM domain | open |
| 9 | Numeric RPO/RTO and accessibility targets for these screens. | Platform | open |
| 10 | Roles on assignment, RTI, feedback, appeal, engagement and escalation routes were not printed. | CRM domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft from code read of crm, citizen, helpdesk services |
