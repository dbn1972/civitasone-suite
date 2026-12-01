---
title: "Meetings - Functional Requirements Specification"
doc_type: frs
status: draft
owner: Meetings domain
segments: [govt_dept, psu, section8, msme, education]   # ⚠ ASSUMPTION — verify: meeting-service is committee/board generic and not segment-forked; no per-segment test evidence was found (see Segment variations)
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/meeting-service/src/topics.ts
  - services/meeting-service/src/modules/ (meeting-core, committee, agenda, participant, attendance, minutes, decision, voting, action-item, document, calendar, vc-integration, ai-assist, config-registry)
  - services/meeting-service/src/workers/ (action-item-escalation, statutory-frequency-check, tenure-expiry)
  - services/meeting-service/migrations/ (0001-0017)
  - services/meeting-service/docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md
  - services/procurement-service/src/modules/resolution-intake/ (consumer, routes)
  - services/finance-service/src/modules/resolution-intake/consumer.ts
  - services/hrms-service/src/modules/board-intake/consumer.ts
  - services/legal-service/src/modules/board-intake/consumer.ts
  - services/project-service/src/modules/board-intake/consumer.ts
  - docs/runbooks/meeting.md
  - docs/gap-ledger/meeting.md
---

# Meetings - Functional Requirements Specification

## Purpose

This document specifies what the meetings domain does today: scheduling committee and board meetings, agenda, attendance and quorum, minutes, decisions and resolutions, action-item tracking, and the decision callbacks that hand board decisions to other modules. It is for product owners, QA and auditors. Behaviour claims cite code. Anything not built is listed under Gaps and is not described as a feature.

## Scope

In scope: `services/meeting-service` (all modules under `src/modules/`), its three scheduled workers (`src/workers/`), and the receiving end of its decision events in procurement, finance, HRMS, legal and project services.

Out of scope:
- Downstream handling after an intake item is accepted (indent, sanction, HR action, legal matter, project action). Those belong to the receiving module's own FRS.
- The web UI. The meeting web pages are tracked in `docs/gap-ledger/meeting.md` and are not specified here.
- Workflow engine internals (`workflow-service`), notification delivery and audit storage.

Segments: written against the committee/board baseline in the code. ⚠ ASSUMPTION — verify per-segment behaviour (see Segment variations).

## Module overview

Chain: committee constituted -> meeting created (draft) -> scheduled (notice rule) -> participants invited -> agenda proposed, locked -> attendance and quorum -> meeting started -> agenda items decided / votes taken -> adjourned or ended -> minutes drafted, approved, signed, circulated -> decisions and resolutions recorded -> decision events fan out to other modules -> action items assigned, tracked, escalated.

The service listens on port 3033 by default (`services/meeting-service/src/index.ts:12`, `.env.example`) against database `civitas_meeting` with row-level security (`docs/runbooks/meeting.md`, `migrations/0005_meeting_rls_force.sql`). Writes are asynchronous: a route validates, publishes a command from `COMMANDS` and returns 202; a consumer applies it and enqueues events through the transactional outbox (`src/topics.ts`, `src/modules/decision/routes.ts` header). Governing BRD: ⚠ ASSUMPTION — verify; the module comments cite numbered requirements ("Req 22.1" etc.) of a meeting-service requirements document, but no BRD file was located during this pass.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `meeting_admin` | All meeting actions: create, transition, record decisions and resolutions, sign minutes and resolutions; acts tenant-wide without per-committee standing | - | `modules/decision/routes.ts` (`COMMITTEE_SCOPE_BYPASS_ROLES`), `modules/meeting-core/domain.ts:419` |
| `tenant_admin`, `super_admin` (and `admin` in meeting-core and minutes) | Same platform-wide reach; write tenant config | - | `modules/meeting-core/domain.ts:419`, `modules/minutes/routes.ts:72-76` |
| `committee_secretary` | Create and edit meetings, record decisions and resolutions, draft and submit minutes, initiate circulation resolutions; record-held only if the meeting's named secretary or has `secretary` standing on the committee | Sign resolutions; act on a committee where they hold no officer standing | `modules/meeting-core/routes.ts:85`, `modules/decision/routes.ts` (`RECORD_ROLES`, `DECISION_OFFICER_ROLES`), `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md` |
| `committee_chairperson` | Drive meeting transitions, approve and sign minutes, DSC-sign resolutions, initiate votes and circulation resolutions | Record a decision (not in `RECORD_ROLES`) | `modules/meeting-core/routes.ts:87`, `modules/minutes/routes.ts:74`, `modules/decision/routes.ts` (`SIGN_ROLES`) |
| `committee_member` | Cast votes, record dissent, vote on circulation resolutions, read | Record or sign resolutions | `modules/decision/routes.ts` (`DISSENT_ROLES`, `CIRCULATION_VOTE_ROLES`) |
| `observer` | Read effective decisions and resolutions | Any write | `modules/decision/routes.ts` (`READ_ROLES`) |
| Procurement / finance / HRMS / legal / project officers | Review the intake item created from a board decision | Create the downstream record automatically | `services/procurement-service/src/modules/resolution-intake/routes.ts:21-24` |

Per-committee standing: record, update, sign and circulate on a decision require officer standing (`chairperson` or `secretary` in `committee_members`) unless the caller is `meeting_admin`, `tenant_admin` or `super_admin` (`modules/decision/routes.ts`, comment block "Per-committee standing gate").

## Functional behaviours

### FR-MTG-001: Constitute a committee and manage membership
- **Trigger / precondition:** an admin or secretary creates a committee.
- **Main flow:**
  1. `POST /v1/meetings/committees` publishes `meeting.committee.create`; members are added, updated and removed through the member endpoints.
  2. A committee carries a type (`standing`, `ad_hoc`, `statutory`, `board`), a quorum rule (`committees.quorum_rule` JSONB) and an optional `meeting_frequency`.
  3. Membership has a tenure end date; a scheduled sweep expires memberships and emits `meeting.committee.member_expired` and `meeting.committee.tenure_expiring`.
- **Alternate / error flows:** a quorum rule must specify `minMembers` and/or `minPercentage`, else validation fails. An employee separation event from HRMS expires the person's memberships.
- **Postcondition:** committee, members and term history recorded.
- **Source (path):** `modules/committee/routes.ts:100-233`, `modules/committee/domain.ts:34,115-128`, `workers/tenure-expiry.ts`, `src/topics.ts` (`hrmsEmployeeSeparated`)

### FR-MTG-002: Create and schedule a meeting, single or in a series
- **Trigger / precondition:** secretary or admin creates a meeting.
- **Main flow:**
  1. `POST /v1/meetings` creates the meeting in `draft`; a gap-free meeting number is allocated per committee per financial year.
  2. `POST /v1/meetings/:meetingId/transition` with action `schedule` moves it to `scheduled`. Draft-to-scheduled prerequisites and the notice rule are checked.
  3. Recurring meetings: `POST /v1/meetings/series` defines a series and `POST /v1/meetings/series/:seriesId/generate` materialises instances.
  4. Rooms can be booked and availability queried (see FR-MTG-009).
- **Alternate / error flows:** notice shorter than `meeting.notice_period_days` is refused with `MEETING_SHORT_NOTICE` (422) unless a short-notice waiver is supplied. Invalid edges return `MEETING_INVALID_TRANSITION` (422) with the allowed targets. Edits use optimistic locking by `version`.
- **Postcondition:** meeting in `scheduled`; `meeting.meeting.scheduled` emitted.
- **Source (path):** `modules/meeting-core/routes.ts:162-379`, `modules/meeting-core/domain.ts:36-110,266-310`

### FR-MTG-003: Meeting lifecycle state machine
- **Trigger / precondition:** an authorised role calls the transition endpoint.
- **Main flow:** states are `draft`, `scheduled`, `agenda_locked`, `in_progress`, `adjourned`, `minutes_pending`, `minutes_approved`, `closed`, `archived`, `cancelled`. Allowed edges: draft to scheduled or cancelled; scheduled to agenda_locked, cancelled or back to draft; agenda_locked to in_progress, back to scheduled, or cancelled; in_progress to adjourned or minutes_pending; adjourned to in_progress, minutes_pending or cancelled; minutes_pending to minutes_approved (or itself on `revise`); minutes_approved to closed; closed to archived. `archived` and `cancelled` are terminal.
- **Alternate / error flows:** a meeting never regresses below `minutes_approved`. Adjournment requires a recorded reason. Every transition is logged (`GET /v1/meetings/:meetingId/transitions`). A tenant config overlay may add or block edges or require extra approvals but cannot break the terminal-state and monotonic-approval invariants.
- **Postcondition:** state changed, transition row written, matching `meeting.meeting.*` event emitted.
- **Source (path):** `modules/meeting-core/domain.ts:74-110,333-380`, `modules/meeting-core/routes.ts:348-379`, `migrations/0001_meeting_core.sql` (`meeting_state_transitions`)

### FR-MTG-004: Agenda proposal, late requests, lock and agenda book
- **Trigger / precondition:** a meeting in `scheduled`.
- **Main flow:**
  1. Members propose items (`POST /v1/meetings/:meetingId/agenda`); items carry an outcome type (`decision`, `discussion`, `information`, `ratification`) and a status (`proposed`, `accepted`, `deferred`, `withdrawn`, `carried_forward`).
  2. Items are updated, withdrawn and reordered; the chair or secretary locks the agenda (`.../agenda/lock`), moving the meeting to `agenda_locked`; `.../agenda/unlock` reverses it.
  3. The agenda book is generated and circulated (`.../agenda-book/generate`, `.../agenda-book/circulate`).
- **Alternate / error flows:** a proposal after the submission deadline needs chairperson approval (`MEETING_PAST_DEADLINE`); a late request is raised, then approved or rejected (`.../agenda/late-requests`, migration `0017_agenda_late_requests.sql`). The deadline is `agenda.submission_deadline_days` (default 7, 0 to 365), resolved committee override, then tenant setting, then default.
- **Postcondition:** locked agenda; `meeting.agenda.locked` and `meeting.agenda_book.*` events.
- **Source (path):** `modules/agenda/routes.ts:187-368`, `modules/agenda/domain.ts:24-28`, `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md`

### FR-MTG-005: Invitations, responses and nominations
- **Trigger / precondition:** participants added to a meeting.
- **Main flow:** participants are added, invited in bulk (`POST .../participants/invite`), respond (`pending`, `accepted`, `tentative`, `declined`) and may nominate a substitute; `GET .../participants/quorum-status` reports whether quorum can be met.
- **Alternate / error flows:** removal and update are role-gated; roles are checked by a DB CHECK (`chk_participants_role`).
- **Postcondition:** participant list and invitation status current; `meeting.participant.*` events emitted.
- **Source (path):** `modules/participant/routes.ts:158-283`, `modules/participant/domain.ts:70`, `migrations/0010_core_lifecycle_constraints.sql`

### FR-MTG-006: Attendance and quorum
- **Trigger / precondition:** meeting `agenda_locked` or `in_progress`.
- **Main flow:**
  1. Members check in and out (`POST .../attendance/check-in`, `.../check-out`), or the secretary marks manually or by QR (`.../attendance/manual`, `.../attendance/qr`). Statuses: `present`, `absent`, `joined_late`, `left_early`, `attending_via_vc`.
  2. Quorum counts only `present` and `joined_late` attendees, against the committee's rule; VC attendees count only if the rule says so; a percentage floor rounds up.
  3. The live view (`GET .../attendance/live`) and the attendance sheet (`.../attendance/sheet`) are served; `meeting.attendance.quorum_established` and `quorum_lost` are emitted when the state flips.
- **Alternate / error flows:** starting the meeting without quorum is refused with `MEETING_QUORUM_NOT_MET` (422).
- **Postcondition:** attendance records and quorum state recorded.
- **Source (path):** `modules/attendance/routes.ts:108-204`, `modules/attendance/domain.ts:47,160`, `modules/committee/domain.ts:64-180`, `modules/meeting-core/domain.ts:316-322`

### FR-MTG-007: Voting
- **Trigger / precondition:** a motion or resolution under vote in an `in_progress` meeting.
- **Main flow:** the chair initiates a vote (`POST .../votes/initiate`); eligible members cast (`.../votes/cast`) or recuse (`.../votes/:resolutionId/recuse`); the chair concludes (`.../conclude`) and the result is computed against the configured majority rule (`simple_majority`, `two_thirds`, `three_fourths`, `unanimous`). Vote types: `show_of_hands`, `roll_call`, `secret_ballot`, `electronic_poll`, `circulation_resolution`.
- **Alternate / error flows:** one vote per member per motion; only eligible voters may vote (`docs/runbooks/meeting.md`). Recusal is recorded and emitted (`meeting.vote.recusal_recorded`).
- **Postcondition:** `meeting.vote.concluded`; resolution passed or rejected.
- **Source (path):** `modules/voting/routes.ts:121-200`, `modules/voting/domain.ts:34`, `modules/decision/domain.ts:59-70`

### FR-MTG-008: Minutes lifecycle
- **Trigger / precondition:** meeting in `minutes_pending` (or recorded as held).
- **Main flow:**
  1. The secretary creates a draft (templates `verbatim`, `summary`, `resolution_only`), edits it, and submits.
  2. The chairperson approves or rejects (`.../minutes/:minutesId/approve`, `.../reject`); rejection returns the draft (migration `0013_minutes_rejection.sql`).
  3. Approved minutes are signed, then circulated. Versions are kept and readable.
  4. Transitions: draft to submitted; submitted to approved or back to draft; approved to signed; signed to circulated.
- **Alternate / error flows:** content is locked once approved. AI drafts enter as `draft` only and are never auto-approved.
- **Postcondition:** `meeting.minutes.approved`, `signed`, `circulated` emitted; meeting may then move to `minutes_approved`.
- **Source (path):** `modules/minutes/routes.ts:142-286`, `modules/minutes/domain.ts:35-126`, `modules/ai-assist/domain.ts:68-75`

### FR-MTG-009: Record an already-held meeting; rooms, calendar, VC, documents
- **Trigger / precondition:** secretariat records a past sitting, or schedules logistics.
- **Main flow:**
  1. `POST /v1/meetings/record-held` (202, `X-Idempotency-Key` required) writes the meeting in `minutes_pending`, participants, manual attendance and a draft minutes in one transaction; no events, invitations or calendar entries are produced.
  2. Calendar: availability, slot suggestion, room CRUD, bookings and an ICS export (`/v1/meetings/calendar/*`, `.../calendar/ics`).
  3. VC: create and end a session, start and stop recording, webhook (`/v1/meetings/:meetingId/vc/*`).
  4. Documents: upload, list, download, version history and soft delete (`/v1/meetings/:meetingId/documents*`, migration `0002_document_soft_delete.sql`).
- **Alternate / error flows:** record-held rejects future dates (`MEETING_DATE_IN_FUTURE`), sittings over 24 hours, dates beyond `MEETING_RECORD_HELD_MAX_PAST_YEARS` (default 10) and duplicates (`MEETING_ALREADY_RECORDED`); a refused call consumes no meeting number.
- **Postcondition:** as above.
- **Source (path):** `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md`, `modules/meeting-core/domain.ts:505-545`, `modules/calendar/routes.ts`, `modules/vc-integration/routes.ts`, `modules/document/routes.ts`

### FR-MTG-010: Record decisions and resolutions
- **Trigger / precondition:** secretary or admin with officer standing on the committee.
- **Main flow:**
  1. `POST /v1/meetings/:meetingId/decisions` records a decision with `type` (`administrative`, `policy`, `procurement`, `financial`, `hr`, `project`, `legal`, `general`), text, optional authority, effective date, responsible officer, deadline and a financial implication.
  2. `POST .../resolutions` records a resolution; the chairperson DSC-signs it (`.../resolutions/:resolutionId/sign`); members may record dissent (`.../dissent`).
  3. A decision can supersede another; the lineage graph must stay acyclic. Status values: `effective`, `superseded`, `withdrawn`.
  4. Circulation resolutions (decided without a sitting) are initiated and voted on through `/v1/meetings/resolutions/circulation*`.
  5. The register is searchable (`GET /v1/meetings/decisions/search`, `GET .../committees/:committeeId/resolution-register`).
- **Alternate / error flows:** money crosses the wire as a base-10 string (bigint paise), never a JS number. A financial decision can open a `meeting_financial_countersignature` workflow instance.
- **Postcondition:** decision row and events (FR-MTG-011); resolution events `meeting.resolution.passed`, `rejected`, `signed`.
- **Source (path):** `modules/decision/routes.ts:181-366`, `modules/decision/domain.ts:38-70,395-440`, `modules/decision/consumer.ts:495-560`

### FR-MTG-011: Decision callbacks to other modules
- **Trigger / precondition:** a decision is recorded (command `meeting.decision.record`).
- **Main flow:**
  1. In one transaction the consumer enqueues the generic `meeting.decision.recorded` event and, for ERP-routable types, a typed event: `procurement` to `meeting.decision.procurement`, `financial` to `meeting.decision.financial`, `hr` to `meeting.decision.hr`, `project` to `meeting.decision.project`, `legal` to `meeting.decision.legal`. Types `administrative`, `policy`, `general` emit only the generic fact.
  2. Typed payload: `{ decisionId, meetingId, text, authority?, effectiveDate?, financialImplication?, currency? }` (financial amount is a string).
  3. Procurement: `resolution-intake` consumer subscribes to `meeting.decision.procurement`, marks the message processed, inserts a `procurement_resolution_indent_intake` row with status `pending_review` deduplicated on `(tenant_id, decision_id)`, and writes an audit event. It does NOT create an indent.
  4. Procurement officers list intake (`GET /v1/procurement/resolution-intake`, default `pending_review`) and accept or reject (`PATCH /v1/procurement/resolution-intake/:id/review`); only `procurement_admin` and `super_admin` may accept (maker-checker).
  5. Finance, HRMS, legal and project each have an equivalent intake consumer (`finance-service/.../resolution-intake`, `hrms-service/.../board-intake`, `legal-service/.../board-intake`, `project-service/.../board-intake`).
- **Alternate / error flows:** a replayed decision with a new message id creates no second intake. A malformed payload without `decisionId` is dropped. A second review returns 409 `ALREADY_REVIEWED`.
- **Postcondition:** a pending review item exists in the receiving module; the meeting-service decision is unchanged.
- **Source (path):** `services/meeting-service/src/modules/decision/domain.ts:431-460`, `services/meeting-service/src/topics.ts:296-306`, `services/procurement-service/src/modules/resolution-intake/consumer.ts`, `services/procurement-service/src/modules/resolution-intake/routes.ts`, `services/procurement-service/src/topics.ts:138-142`

### FR-MTG-012: Action-item tracking and escalation
- **Trigger / precondition:** an action is assigned from a meeting (manually, or suggested by AI).
- **Main flow:**
  1. `POST /v1/meetings/:meetingId/action-items` assigns an item with owner, priority (`critical`, `high`, `medium`, `low`) and deadline.
  2. The owner acknowledges, reports progress, submits evidence; a verifier verifies. Statuses: `assigned`, `acknowledged`, `in_progress`, `evidence_submitted`, `verified`, `completed`, `overdue`, `escalated`, `withdrawn`.
  3. A sweep every 15 minutes escalates overdue, unsettled items: level 1 at deadline plus 24 hours (supervisor), level 2 at plus 72 hours (department head), level 3 at plus 7 days (chairperson). Escalation level never decreases.
  4. Views: my items, overdue items, history and the action-taken report per committee (`/v1/meetings/action-items/*`, `.../committees/:committeeId/atr`).
- **Alternate / error flows:** `completed`, `verified` and `withdrawn` items are never overdue. Departing employees' open items are reassigned on `hrms.employee.separated` (stated in the event contract).
- **Postcondition:** `meeting.action_item.assigned`, `overdue`, `escalated`, `completed`, `evidence_submitted` events.
- **Source (path):** `modules/action-item/routes.ts:122-237`, `modules/action-item/domain.ts:37-122`, `workers/action-item-escalation.ts`, `src/topics.ts:372-413`

### FR-MTG-013: Statutory frequency compliance and AI assist
- **Trigger / precondition:** daily sweep; AI endpoints called by secretariat.
- **Main flow:** a daily worker finds active committees with a `meeting_frequency` that are overdue and emits `meeting.compliance.statutory_overdue` and notifies the secretary; `GET .../committees/:committeeId/compliance` gives the same report on demand. AI assist (transcribe, draft minutes, extract actions, suggest agenda, knowledge-base search) uses a vendor-neutral provider behind a circuit breaker and degrades to the manual workflow when unavailable.
- **Alternate / error flows:** AI is advisory only and env-gated (`AI_SUMMARY_ENABLED`).
- **Postcondition:** overdue alert emitted; AI output stored as draft.
- **Source (path):** `workers/statutory-frequency-check.ts`, `modules/committee/routes.ts:223`, `modules/ai-assist/adapter.ts`, `modules/ai-assist/routes.ts:70-154`, `docs/runbooks/meeting.md`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-MTG-001 | The meeting cannot start (`agenda_locked` to `in_progress`) unless quorum is established. | `modules/meeting-core/domain.ts:316-322` |
| BRL-MTG-002 | Quorum counts only `present` and `joined_late`; VC attendees count only if the committee rule allows; percentage floor rounds up. | `modules/attendance/domain.ts:160`, `modules/committee/domain.ts:155-180` |
| BRL-MTG-003 | Meeting state never regresses below `minutes_approved`; `archived` and `cancelled` are terminal. | `modules/meeting-core/domain.ts:109,375` |
| BRL-MTG-004 | Adjournment needs a recorded reason. | `modules/meeting-core/domain.ts:333` |
| BRL-MTG-005 | Meeting notice shorter than `meeting.notice_period_days` (default 0, not enforced) is refused unless a waiver is recorded; a committee override cannot weaken it. | `modules/meeting-core/domain.ts:296-310`, `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md` |
| BRL-MTG-006 | Agenda proposals after the deadline (`agenda.submission_deadline_days`, default 7) need chairperson approval. | `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md` |
| BRL-MTG-007 | Minutes content is immutable after approval; only sign and circulate follow. | `modules/minutes/domain.ts:116-126` |
| BRL-MTG-008 | Recording or signing a resolution requires officer standing on that committee unless the caller is `meeting_admin`, `tenant_admin` or `super_admin`. | `modules/decision/routes.ts` (per-committee standing gate) |
| BRL-MTG-009 | Decision supersession must keep the lineage graph acyclic. | `modules/decision/domain.ts:395-420` |
| BRL-MTG-010 | Decisions and votes are immutable governance records; transitions move forward only. | `docs/runbooks/meeting.md` (Rollback) |
| BRL-MTG-011 | A board decision never creates a downstream record by itself; the receiver opens a pending-review item and a human accepts it. Procurement acceptance is restricted to `procurement_admin` and `super_admin`. | `services/procurement-service/src/modules/resolution-intake/consumer.ts`, `routes.ts:24` |
| BRL-MTG-012 | Action-item escalation is monotonic and skips settled items. | `modules/action-item/domain.ts:59,110-122` |
| BRL-MTG-013 | AI output is advisory: AI-drafted minutes start as `draft`. | `modules/ai-assist/domain.ts:68` |
| BRL-MTG-014 | A recorded-held meeting must be fully in the past and is numbered in the financial year of the held date. | `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `meeting.meetings`, `meeting_types`, `meeting_series`, `meeting_state_transitions` | status, type, scheduled/actual times, committee, chair, secretary, version, confidentiality level | CHECK on status and type; unique meeting number (0014) and unique recorded-held (0016) | `migrations/0001_meeting_core.sql:54-125`, `migrations/0010_core_lifecycle_constraints.sql`, `migrations/0014_meeting_number_uniqueness.sql`, `migrations/0016_recorded_held_unique.sql` |
| `committees`, `committee_members`, `committee_terms_history` | type, quorum_rule, meeting_frequency, member role, tenure end | Tenure sweep expires members | `migrations/0001_meeting_core.sql:138-180` |
| `agenda_items`, `agenda_late_requests` | status, outcome_type, category, order | Late requests added in 0017 | `migrations/0001_meeting_core.sql:192`, `migrations/0017_agenda_late_requests.sql` |
| `participants`, `attendance_records` | invitation_status, role, mode, check-in/out, method | Check-out must not precede check-in | `migrations/0001_meeting_core.sql:221-244`, `migrations/0010_core_lifecycle_constraints.sql` |
| `minutes`, `minutes_versions` | status, template, content, version | Rejection added in 0013 | `migrations/0001_meeting_core.sql:266-291`, `migrations/0013_minutes_rejection.sql` |
| `decisions`, `resolutions`, `votes` | type, status, financial_implication, currency, supersedes, vote_type, result | Vote-type column widened in 0004 | `migrations/0001_meeting_core.sql:304-400`, `migrations/0004_widen_resolution_vote_type.sql` |
| `action_items`, `action_progress` | status, priority, deadline, escalation level, next_escalation_at | Status column widened in 0003 | `migrations/0001_meeting_core.sql:360-388`, `migrations/0003_action_item_status_widen.sql` |
| `vc_sessions`, `meeting_documents`, `rooms`, `room_bookings` | provider ids, version chain, booking window | Document soft delete (0002) and previous-version FK (0009) | `migrations/0001_meeting_core.sql:414-481` |
| `_outbox.messages`, `_inbox.processed` | message id, topic, schema version | Outbox plus idempotent consumer | `migrations/0001_meeting_core.sql:503-519`, `migrations/0011_perf008_outbox_schema_version.sql` |
| Meeting lifecycle events | `meeting.meeting.created`, `scheduled`, `agenda_locked`, `started`, `adjourned`, `completed`, `closed`, `cancelled`, `archived` | Outbox-published | `src/topics.ts:212-228` |
| Governance events | `meeting.attendance.quorum_established`, `quorum_lost`, `meeting.minutes.approved`, `signed`, `meeting.resolution.passed`, `rejected`, `signed`, `meeting.vote.concluded` | Consumers such as analytics are named in the runbook | `src/topics.ts:276-332`, `docs/runbooks/meeting.md` |
| Decision events | `meeting.decision.recorded`, `.procurement`, `.financial`, `.hr`, `.project`, `.legal` | See FR-MTG-011 | `src/topics.ts:296-306` |
| Action and compliance events | `meeting.action_item.assigned`, `overdue`, `escalated`, `completed`, `meeting.compliance.statutory_overdue`, `meeting.committee.meeting_overdue` | Worker-emitted | `src/topics.ts:318-326,362-364` |
| Consumed events | `tenant.tenant.created`, `workflow.task.completed`, `workflow.task.assigned`, `hrms.employee.updated`, `hrms.employee.separated` | Idempotent, tolerate extra fields | `src/topics.ts:372-413` |

## API surface

All routes sit under `/v1/meetings` and follow resolve context, role check, zod parse, publish command, 202 (reads return 200). Route counts per module are from the route files; the list below names the groups, not every path.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST, GET | `/v1/meetings`, `/v1/meetings/:meetingId` | Create, list, read a meeting | `WRITE_ROLES` / `READ_ROLES` | `modules/meeting-core/routes.ts:85-322` |
| POST | `/v1/meetings/record-held` | Record a held meeting | admin roles or secretary with standing | `modules/meeting-core/routes.ts:178` |
| POST | `/v1/meetings/:meetingId/transition` | Lifecycle transition | `TRANSITION_ROLES` | `modules/meeting-core/routes.ts:348` |
| POST, GET, PATCH, DELETE | `/v1/meetings/committees...` | Committees, members, health, compliance | admin, secretary, chair | `modules/committee/routes.ts:100-233` |
| POST, GET, PATCH, DELETE | `/v1/meetings/:meetingId/agenda...`, `agenda-book/*` | Agenda and agenda book | secretary, chair, members | `modules/agenda/routes.ts:187-368` |
| POST, GET, PATCH, DELETE | `/v1/meetings/:meetingId/participants...` | Participants and quorum status | secretary, admin | `modules/participant/routes.ts:158-283` |
| POST, GET | `/v1/meetings/:meetingId/attendance...` | Check-in, manual, QR, live, sheet | `CHECKIN_ROLES`, `SECRETARY_ROLES` | `modules/attendance/routes.ts:108-204` |
| POST, GET, PATCH | `/v1/meetings/:meetingId/minutes...` | Minutes lifecycle and versions | `SECRETARY_ROLES`, `CHAIR_ROLES` | `modules/minutes/routes.ts:142-286` |
| POST, GET, PATCH | `/v1/meetings/:meetingId/decisions`, `resolutions`, `/v1/meetings/resolutions/circulation*`, `/v1/meetings/decisions/search` | Decisions, resolutions, register, circulation | `RECORD_ROLES`, `SIGN_ROLES`, `READ_ROLES` | `modules/decision/routes.ts:181-366` |
| POST, GET | `/v1/meetings/:meetingId/votes...` | Initiate, cast, conclude, recuse, results | chair, members | `modules/voting/routes.ts:121-200` |
| POST, GET, PATCH | `/v1/meetings/:meetingId/action-items`, `/v1/meetings/action-items/*` | Action items | secretary, owner, verifier | `modules/action-item/routes.ts:122-237` |
| POST, GET, DELETE | `/v1/meetings/calendar/*`, `/v1/meetings/:meetingId/calendar/ics` | Availability, rooms, bookings, ICS | secretary, admin | `modules/calendar/routes.ts:88-231` |
| POST, GET | `/v1/meetings/:meetingId/vc/*` | Video-conference session and recording | secretary, chair | `modules/vc-integration/routes.ts:94-176` |
| POST, GET, DELETE | `/v1/meetings/:meetingId/documents*` | Meeting documents | secretary, members | `modules/document/routes.ts:106-207` |
| POST | `/v1/meetings/:meetingId/ai/*`, `/v1/meetings/search/knowledge-base` | AI assist | secretary | `modules/ai-assist/routes.ts:70-154` |
| POST, GET, PATCH | `/v1/meetings/config*`, `.../committees/:committeeId/agenda-notice` | Tenant and committee settings, presets | `tenant_admin`, `super_admin` | `modules/config-registry/routes.ts:30-92` |
| GET, PATCH | `/v1/procurement/resolution-intake`, `/v1/procurement/resolution-intake/:id/review` | Procurement side of the decision callback | procurement roles; accept needs `procurement_admin` or `super_admin` | `services/procurement-service/src/modules/resolution-intake/routes.ts:28,46` |
| GET | `/v1/meetings/dashboard/leadership`, `secretariat`, `participant` | Role dashboards | per route | `modules/meeting-core/routes.ts:283-301` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-MTG-001 | availability / performance | Service SLO 99.9% availability, read p95 under 300 ms (runbook target, Tier 2). | Runbook SLO dashboards; ⚠ ASSUMPTION — verify the SLO is measured in production |
| NFR-MTG-002 | security | Tenant isolation by Postgres RLS, forced on all meeting tables. | `migrations/0005_meeting_rls_force.sql`; cross-tenant read test |
| NFR-MTG-003 | security | Participant contact PII is encrypted at rest and the worker does not run fail-open on PII. | `src/shared/pii-crypto.ts`, `src/worker.ts` header; ⚠ ASSUMPTION — verify field coverage |
| NFR-MTG-004 | audit | State changes are recorded in `meeting_state_transitions` and in audit events; minutes keep versions; decisions and votes are not rewritten. | `migrations/0001_meeting_core.sql`, `docs/runbooks/meeting.md` |
| NFR-MTG-005 | reliability | All writes via transactional outbox; consumers are idempotent on `messageId` (`markProcessed` first). | `src/shared/outbox.ts`, `modules/decision/consumer.ts` |
| NFR-MTG-006 | reliability | AI and VC providers sit behind a circuit breaker (5 failures, 30 s open); the meeting proceeds without them. | `modules/ai-assist/adapter.ts` header, `docs/runbooks/meeting.md` |
| NFR-MTG-007 | recovery | Restore from at most 15 minute backup, then replay outbox and verify no decisions lost. | `docs/runbooks/meeting.md` (Recovery) |
| NFR-MTG-008 | data integrity | Money is bigint paise, serialised as string. | `modules/decision/routes.ts` header |
| NFR-MTG-009 | accessibility / i18n | Not specified in the service code. | ⚠ ASSUMPTION — verify; see Gaps |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Statutory committees with `meeting_frequency` (the worker cites GFR Rule 89 for a finance committee example); DSC signing of resolutions; ATR (action-taken report) per committee. | no |
| psu, section8, msme, education | No separate behaviour found in meeting-service; committee types `board` and `statutory` and configurable presets (`POST /v1/meetings/config/presets/:preset`) are the only variation levers. | no |

Source: `workers/statutory-frequency-check.ts`, `modules/committee/domain.ts:34`, `modules/config-registry/presets.ts`, `modules/config-registry/routes.ts:83`. ⚠ ASSUMPTION — verify that presets map to segments.

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-MTG-001 | Given a committee with a quorum rule lacking `minMembers` and `minPercentage`, when it is created, then validation fails (400). | FR-MTG-001 |
| AC-MTG-002 | Given a draft meeting and `meeting.notice_period_days` = 7, when it is scheduled 3 days ahead without waiver, then 422 `MEETING_SHORT_NOTICE`. | FR-MTG-002, BRL-MTG-005 |
| AC-MTG-003 | Given a meeting in `archived`, when any transition is requested, then 422 `MEETING_INVALID_TRANSITION`. | FR-MTG-003 |
| AC-MTG-004 | Given a meeting in `minutes_approved`, when a transition to `in_progress` is requested, then it is refused. | FR-MTG-003, BRL-MTG-003 |
| AC-MTG-005 | Given an agenda proposal after the deadline, when submitted, then it requires chairperson approval (`MEETING_PAST_DEADLINE`). | FR-MTG-004 |
| AC-MTG-006 | Given 3 of 7 required members present and quorum of 4, when the chair starts the meeting, then 422 `MEETING_QUORUM_NOT_MET`. | FR-MTG-006, BRL-MTG-001 |
| AC-MTG-007 | Given a VC attendee and a rule where VC does not count, when quorum is evaluated, then that attendee is excluded. | FR-MTG-006, BRL-MTG-002 |
| AC-MTG-008 | Given approved minutes, when an edit is attempted, then it is refused. | FR-MTG-008, BRL-MTG-007 |
| AC-MTG-009 | Given a `record-held` request with a future end time, when posted, then 400/422 and no meeting number consumed. | FR-MTG-009, BRL-MTG-014 |
| AC-MTG-010 | Given a secretary with no standing on committee C, when she records a resolution for C, then 403. | FR-MTG-010, BRL-MTG-008 |
| AC-MTG-011 | Given a decision of type `procurement` is recorded, when the consumer commits, then `meeting.decision.recorded` and `meeting.decision.procurement` are both in the outbox; for type `general` only the first. | FR-MTG-011 |
| AC-MTG-012 | Given `meeting.decision.procurement` delivered twice (same `decisionId`, different `messageId`), when procurement consumes both, then exactly one `pending_review` intake row exists and no indent is created. | FR-MTG-011, BRL-MTG-011 |
| AC-MTG-013 | Given a pending intake, when a `procurement_officer` sends review `accepted`, then 403; when `procurement_admin` sends it, then status becomes accepted; a second review returns 409. | FR-MTG-011 |
| AC-MTG-014 | Given an unsettled action item 25 hours past deadline, when the sweep runs, then it is `escalated` at level 1 and `meeting.action_item.escalated` is emitted; a `verified` item is skipped. | FR-MTG-012, BRL-MTG-012 |
| AC-MTG-015 | Given an active statutory committee with no meeting in its frequency window, when the daily sweep runs, then `meeting.compliance.statutory_overdue` is emitted. | FR-MTG-013 |

Existing tests for several of these: `services/meeting-service/tests/decision-consumer.test.ts`, `services/meeting-service/tests/decision-domain.property.test.ts`, `services/procurement-service/tests/resolution-intake-consumer.test.ts`. Test names were not matched one-to-one to the criteria above; ⚠ ASSUMPTION — verify coverage.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Video-conference providers return stub join URLs, PINs and dial-in numbers; the real provider calls are not wired | stub | `services/meeting-service/src/modules/vc-integration/adapter.ts:22,215-217,247-256,305-308` |
| Decision events for `hr`, `project`, `legal`, `financial` have consumers, but their downstream handling after intake acceptance was not traced in this pass | unverified | `services/hrms-service/src/modules/board-intake/`, `services/legal-service/src/modules/board-intake/`, `services/project-service/src/modules/board-intake/`, `services/finance-service/src/modules/resolution-intake/` |
| Accepting a procurement intake does not create an indent; an officer must start the normal indent flow by hand (by design, no hook wired) | partial | `services/procurement-service/src/modules/resolution-intake/routes.ts:9-10` |
| Procurement consumer tolerates `committeeId` but meeting-service does not emit it, so intake rows carry no committee | partial | `services/procurement-service/src/modules/resolution-intake/consumer.ts` (payload note), `services/meeting-service/src/modules/decision/consumer.ts:517-525` |
| Web UI gaps: 34 gap-ledger items for the meeting pages (28 ACTION, 5 BACKEND-VERIFY, 1 REFUTED); the sampled ones are marked closed provisionally and need re-confirmation | partial | `docs/gap-ledger/meeting.md` |
| Notice period `meeting.notice_period_days` defaults to 0 (not enforced); no statutory minimum is encoded | partial | `docs/AGENDA-NOTICE-AND-HELD-MEETINGS.md` |
| The `workflow.task.completed` and `workflow.task.assigned` consumers drive minutes and resolution approval per the event contract; whether minutes approval is run through workflow-service or directly by the chair endpoint was not confirmed | unverified | `services/meeting-service/src/topics.ts:372-400`, `modules/minutes/routes.ts:201` |
| No BRD located for the meeting module | missing | `docs/` (search for meeting BRD returned runbook, gap ledger and screenshots only) |
| Accessibility and i18n requirements for meeting outputs (agenda book, minutes, ICS) are not specified in the service | missing | no source found |
| Per-segment verification (PSU, Section 8, MSME, education) | missing | no segment tests found |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Governing BRD and requirement numbering ("Req 22.1" etc.) exist outside the repo paths searched. | Meetings domain owner | open |
| 2 | Segment list in the front matter is inherited from the generic board/committee design, not verified per segment. | Product owner | open |
| 3 | The 99.9% SLO and p95 300 ms figure from the runbook are targets, not measured values. | SRE | open |
| 4 | Coverage of PII encryption fields in participant data. | Security officer | open |
| 5 | Mapping of config presets to segments. | Meetings domain owner | open |
| 6 | Whether the finance, HRMS, legal and project intake items have the same maker-checker restrictions as procurement. | Finance, HRMS, Legal, Project domain owners | open |
| 7 | Acceptance criteria are not mapped one-to-one to existing tests. | QA lead | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft |
