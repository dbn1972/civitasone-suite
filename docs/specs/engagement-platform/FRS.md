---
title: "Customer Data & Engagement Platform - Functional Requirements (cdp, loyalty, recommendation, journey)"
doc_type: frs
status: draft
owner: Engagement/CDP domain
segments: []   # segment-agnostic in code; ⚠ ASSUMPTION - verify which segments buy these services (none are catalogued)
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/cdp-service/src/ (modules, topics.ts, worker.ts, shared/pii.ts)
  - services/cdp-service/migrations/0001_cdp_foundation.sql .. 0012_perf008_outbox_schema_version.sql
  - services/loyalty-service/src/ (modules, topics.ts, worker.ts)
  - services/loyalty-service/migrations/0001_redemptions.sql .. 0006_redemptions_fulfilment.sql
  - services/recommendation-service/src/ (modules, topics.ts, worker.ts)
  - services/recommendation-service/migrations/0001_recommendation_foundation.sql .. 0009_perf008_outbox_schema_version.sql
  - services/journey-service/src/ (modules, topics.ts, worker.ts)
  - services/journey-service/migrations/0001_create_journeys.sql .. 0007_perf008_outbox_schema_version.sql
  - services/gateway-service/src/registry.ts:93-102
  - services/gateway-service/src/module-guard.ts:60-113
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:68,81-91
  - docs/specs/crm/FRS.md:343-351
  - docs/gap-ledger/cdp.md, docs/gap-ledger/loyalty.md, docs/gap-ledger/journeys.md, docs/gap-ledger/recommendations.md
---

# Customer Data & Engagement Platform - Functional Requirements

## Purpose

This is one consolidated functional spec for the four customer-experience services: `cdp-service` (customer data platform), `loyalty-service` (points and rewards), `recommendation-service` (next-best-action and account intelligence) and `journey-service` (multi-step customer journeys). It records what each service really does today, how mature it is, and where it is not connected to the rest of the suite. It is for product owners, QA and engineers deciding what to catalogue, wire up or retire.

## Scope

In scope: the four services above, their gateway exposure, their data and events, and the web screens that sit on them (page list only).

Out of scope: `notification-service` internals (journey only hands off to it), the CRM service (it is the one upstream source for cdp), web UI behaviour, and any BRD-level requirement that has no code. No governing BRD is linked here; ⚠ ASSUMPTION - verify which section of the repo-root BRD owns this cluster before moving to in-review.

## Module overview

All four are Fastify services with a CQRS split: routes validate and publish a command, a queue consumer (`worker.ts`) performs the write through a transactional outbox and writes an audit row. This is visible in every service's `src/worker.ts` and `src/modules/*/consumer.ts`. Each service owns its own Postgres schema (`cdp`, `loyalty`, `recommendation`, `journey`) with row-level security enabled (for example `services/loyalty-service/migrations/0002_loyalty_foundation.sql`, `services/cdp-service/migrations/0001_cdp_foundation.sql:56`).

**Maturity summary (re-derived from source, not from earlier audit labels):**

| Service | Maturity | One-line verdict | Evidence (path) |
|---|---|---|---|
| cdp | **full** (service-internal); downstream hand-off **partial** | Largest and deepest: ~8.5k lines in modules, 28 test files, 12 migrations, 7 web pages. Activation stops at an event with no consumer. | `services/cdp-service/src/modules/`, `services/cdp-service/tests/`, `apps/web/src/app/(app)/cdp/` |
| loyalty | **partial** | Money-path ledger (accrue, redeem, void, tiers) is real and tested, but nothing feeds it: accrual is an admin-only call. | `services/loyalty-service/src/modules/accruals/routes.ts:20`, `services/loyalty-service/src/topics.ts` |
| recommendation | **partial** | Deterministic ranking, matrix, health, trigger-rules and measurement are built; no external signal feeds it and its events have no consumer. | `services/recommendation-service/src/modules/nba/ranking-domain.ts`, `services/recommendation-service/src/topics.ts:53` |
| journey | **partial** | Definitions, step dispatch (send, wait, condition, api_call) and wait sweeper are real; automatic trigger firing is not wired. | `services/journey-service/src/modules/steps/dispatch.ts`, `services/journey-service/src/modules/triggers/domain.ts:51-70` |

None is a pure skeleton. The earlier "dark/thin" description fits the **integration**, not the code: each service works against its own database, but the cluster is an island. Across `services/*/src`, a search for these services' event names outside their own folders found no consumer. The one inbound edge is CRM to cdp (`services/cdp-service/src/worker.ts:48-49`), and the one outbound edge is journey to notification (`services/journey-service/src/modules/steps/consumer.ts:42`, topic `notification.send` defined in `services/notification-service/src/topics.ts:6`).

### Entitlement and uncatalogued-route exposure

- The gateway registers all four prefixes: `/api/v1/cdp`, `/api/v1/journeys`, `/api/v1/recommendations`, `/api/v1/loyalty` (`services/gateway-service/src/registry.ts:96-102`).
- `ROUTE_TO_MODULE` (`services/gateway-service/src/module-guard.ts:60`) has no entry for `cdp`, `loyalty`, `journeys` or `recommendations`, and `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:81-91` lists them as uncatalogued, with no module a tenant can buy or be denied.
- Effect: in `off` mode the guard fails open, so these APIs are reachable by any authenticated tenant; in `enforce` mode an unmapped route fails closed (`services/gateway-service/src/module-guard.ts:8-22`). Which mode production runs is not verified here. ⚠ ASSUMPTION - verify.
- The web has `ModuleGate` keys `cdp`, `loyalty`, `journey`, `recommendation` that match no catalogue module (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:68,87`), so the screen can close while the API stays open.
- The only access control left is each service's own role check (see Actors). The owner decision "catalogue the CX services or declare them platform" is still open (`docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:91`).

## Actors & permissions

Roles are checked per route with `requireRole`. They are service-local role names; ⚠ ASSUMPTION - verify that identity/Keycloak provisions `cdp_*`, `loyalty_*`, `recommendation_admin`, `journey_admin` and `marketing_admin`.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `cdp_user` | Read/ingest profiles, events, segments, devices; sees PII masked | Merge, delete, taxonomy writes, activate | `services/cdp-service/src/modules/profiles/routes.ts:12-13` |
| `cdp_steward` | Steward queue, quality, DSAR read/write, approve taxonomy | Segment writes | `services/cdp-service/src/modules/steward/routes.ts:7`, `services/cdp-service/src/modules/dsar/routes.ts:12-13` |
| `cdp_admin`, `tenant_admin` | Taxonomy writes, segment compute, activation, cleartext PII | - | `services/cdp-service/src/modules/activations/routes.ts:13-14`, `services/cdp-service/src/shared/pii.ts:22` |
| `ml_service` | Write profile scores (cdp) and predictive scores (recommendation) | Anything else | `services/cdp-service/src/modules/profiles/scores-routes.ts:15`, `services/recommendation-service/src/modules/predictive/routes.ts:18` |
| `loyalty_user` | Read programmes, enrolments, balances, tiers, redemptions | Any write | `services/loyalty-service/src/modules/programs/routes.ts:8-9` |
| `loyalty_admin` | Create programmes, enrol, accrue, redeem, void, fulfil, reject | - | `services/loyalty-service/src/modules/accruals/routes.ts:20` |
| `recommendation_admin` | Matrix, trigger-rule, health recompute writes | - | `services/recommendation-service/src/modules/matrix/routes.ts:18-19` |
| `crm_user`, `sales_user` | Read and use recommendations; `sales_user` also writes feedback/collateral | Matrix and trigger-rule admin | `services/recommendation-service/src/modules/collateral/routes.ts:9-10` |
| `journey_admin`, `marketing_admin` | All journey, trigger, step and execution routes | - | `services/journey-service/src/modules/journeys/routes.ts:9` |
| `super_admin` | All of the above, except loyalty accrual | - | each routes file above |

Note: loyalty accrual is restricted to `loyalty_admin` only (`super_admin` is excluded), which is stricter than the other loyalty write routes (`services/loyalty-service/src/modules/accruals/routes.ts:20`).

## Functional behaviours

Behaviours are grouped per service. Each cites the file that implements it.

### cdp-service (maturity: full service-internally)

#### FR-CDP-001: Profile lifecycle and merge

- **Trigger / precondition:** an authorised caller creates, updates, lists or merges profiles.
- **Main flow:** the route validates and publishes `cdp.profile.create|update|merge`; the consumer writes the profile and emits `cdp.profile.created|updated|merged`. Profile reads return summary, timeline, lineage, scores and quality.
- **Alternate / error flows:** non-admin callers get PII attributes masked.
- **Postcondition:** profile row and audit entry exist; summary and profile caches are invalidated.
- **Source (path):** `services/cdp-service/src/modules/profiles/routes.ts:63-162`, `services/cdp-service/src/modules/profiles/consumer.ts:25-83`

#### FR-CDP-002: Event ingest and taxonomy

- **Trigger / precondition:** a source posts events singly, in a batch, or through near-real-time ingest-batch.
- **Main flow:** the ingest route only publishes (`cdp.event.ingest_batch`); the consumer performs the event-store write. Events validate against an approved, versioned event taxonomy (create, approve, activate, deprecate versions).
- **Alternate / error flows:** a refusal test covers Aadhaar numbers in ingest.
- **Postcondition:** rows in `cdp.event_store`; `cdp.event.ingested` emitted.
- **Source (path):** `services/cdp-service/src/modules/events/ingest-routes.ts:28`, `services/cdp-service/src/modules/events/consumer.ts:144-147`, `services/cdp-service/src/modules/events/taxonomy-version-routes.ts:61-199`, `services/cdp-service/tests/cdp-aadhaar-ingest-refusal.test.ts`

#### FR-CDP-003: Identity resolution and stitching

- **Trigger / precondition:** a caller resolves an identifier, links a device, registers an anonymous visitor, or CRM publishes a contact event.
- **Main flow:** deterministic resolve, phonetic name matching, probabilistic resolve, anonymous-visitor stitch, device-token linking. Uncertain pairs go to a merge queue that a steward decides (`/v1/cdp/steward/decide`).
- **Alternate / error flows:** a CRM contact already stitched is a logged no-op.
- **Postcondition:** identity-graph rows and merge decisions with audit.
- **Source (path):** `services/cdp-service/src/modules/identity/routes.ts:28-102`, `services/cdp-service/src/modules/identity/visitor-routes.ts:72-149`, `services/cdp-service/src/modules/identity/crm-consumer.ts:155,464`, `services/cdp-service/src/modules/steward/routes.ts:22-31`

#### FR-CDP-004: Segments and materialised membership

- **Trigger / precondition:** `cdp_admin` creates a segment with criteria and requests a compute.
- **Main flow:** criteria are validated (field/operator/value conditions on `attributes.*` or `profileType`); the compute route returns 202 and publishes an F3 write; the F3 consumer materialises `cdp.segment_memberships`.
- **Alternate / error flows:** an invalid stored criteria returns 422 `INVALID_CRITERIA`.
- **Postcondition:** `cdp.segment.computed` emitted; member list readable at `/v1/cdp/segments/:id/members`.
- **Source (path):** `services/cdp-service/src/modules/segments/compute-routes.ts:21-55`, `services/cdp-service/src/modules/segments/domain.ts`, `services/cdp-service/src/modules/f3-consumer.ts:43`

#### FR-CDP-005: DSAR handling

- **Trigger / precondition:** a steward or admin raises an access, erasure, rectification or portability request for a profile.
- **Main flow:** raise publishes `cdp.dsar.raise`; the consumer records the request, moves it to `in_progress`, and for `erasure` deletes the data principal's device tokens, identity links, segment memberships, event-store rows, name keys, scores, anonymous-visitor rows and steward merge candidates (for the golden profile, every profile merged into it and its stitched anonymous shells), irreversibly anonymises the profile rows (`profile_type='erased'`, attributes and lineage emptied; the row stays because the DSAR register references it) and publishes `cdp.profile.erased`, which loyalty-service and recommendation-service consume to purge their own copies. For `rectification` it deletes segment memberships. Completion is a separate call; for `erasure` it re-runs the sweep, verifies no cdp-owned row remains, and refuses to report `completed` (the transaction rolls back, the request stays `in_progress`) otherwise.
- **Alternate / error flows:** the purge covers only the three cdp tables named above; it does not delete the profile row or its event-store rows (see Gaps).
- **Postcondition:** DSAR row, `cdp.dsar.in_progress|completed` events, audit with purge counts.
- **Source (path):** `services/cdp-service/src/modules/dsar/consumer.ts:46-110`, `services/cdp-service/src/modules/dsar/domain.ts:5-28`

#### FR-CDP-006: Segment activation

- **Trigger / precondition:** `cdp_admin` activates a segment to channel `sms|whatsapp|push|email|umang`.
- **Main flow:** the consumer inserts a `cdp.activations` row, sets `completed` immediately (or `pending` if scheduled) and emits `cdp.activation.requested` and, if immediate, `cdp.activation.dispatched`.
- **Alternate / error flows:** none handled for delivery failure, because delivery is not performed here.
- **Postcondition:** an activation record. No message is sent by this service.
- **Source (path):** `services/cdp-service/src/modules/activations/consumer.ts:33-96`, `services/cdp-service/src/modules/activations/domain.ts:6-9`

### loyalty-service (maturity: partial)

#### FR-LOY-001: Programme definition and lifecycle

- **Trigger / precondition:** `loyalty_admin` creates a programme with earn ratio, expiry days and tier config.
- **Main flow:** programmes move `draft` to `active` to `suspended` to `archived` under a transition table; edits are limited by `canEdit`; tier thresholds are validated.
- **Source (path):** `services/loyalty-service/src/modules/programs/domain.ts:6-67`, `services/loyalty-service/src/modules/programs/routes.ts:66-133`

#### FR-LOY-002: Enrolment

- **Trigger / precondition:** a member profile id is enrolled into an active programme.
- **Main flow:** enrolment row with status; the profile id is held as a reference and shown masked, with an audited reveal endpoint.
- **Source (path):** `services/loyalty-service/src/modules/enrolments/routes.ts:33-118`, `services/loyalty-service/src/topics.ts` (`revealEnrolmentProfile`), `services/loyalty-service/tests/profile-ref-privacy.test.ts`

#### FR-LOY-003: Points accrual and balance ledger

- **Trigger / precondition:** `loyalty_admin` posts an accrual of type `purchase|bonus|referral|promotion|adjustment` with an amount in paise.
- **Main flow:** points = amount x programme earn ratio (bigint arithmetic); expiry date computed from `expiry_days`; balance recalculated in the same transaction as the ledger row.
- **Source (path):** `services/loyalty-service/src/modules/accruals/domain.ts:7-70`, `services/loyalty-service/src/modules/accruals/routes.ts:41-105`, `services/loyalty-service/tests/closure3-s5-03-accrual-balance-ledger-consistency.test.ts`

#### FR-LOY-004: Redemption, void, fulfil, reject

- **Trigger / precondition:** an active enrolment redeems points.
- **Main flow:** valid only if enrolment is active, points are positive, within balance and above any minimum; a redemption starts `pending`, then is fulfilled, rejected or voided; void and reject return points to the balance.
- **Alternate / error flows:** insufficient balance and inactive enrolment are rejected with a message; rollback behaviour is tested.
- **Source (path):** `services/loyalty-service/src/modules/redemptions/domain.ts:6-66`, `services/loyalty-service/src/modules/redemptions/routes.ts:38-135`, `services/loyalty-service/tests/closure3-s5-02-redeem-void-adjust-balance-rollback.test.ts`

#### FR-LOY-005: Tier evaluation

- **Trigger / precondition:** `POST /v1/loyalty/tiers/evaluate` for an enrolment.
- **Main flow:** the highest tier whose threshold is at or below lifetime points is chosen; upgrade or downgrade is recorded with history and `loyalty.tier.changed` is emitted. Grace period and tier expiry helpers exist.
- **Alternate / error flows:** with no tier definitions the result is "base", level 0, unchanged.
- **Source (path):** `services/loyalty-service/src/modules/tiers/domain.ts:25-94`, `services/loyalty-service/src/modules/tiers/routes.ts:79`

### recommendation-service (maturity: partial)

#### FR-REC-001: Next-best-action ranking

- **Trigger / precondition:** a rep asks for ranked actions for a profile.
- **Main flow:** candidates come from the cross-sell matrix; eligibility filters apply (channels, segments, consent, minimum health score, suppression); a weighted sum of affinity, propensity, value and urgency ranks them. Ranking is pure and deterministic (4 dp rounding, `priority DESC` then `id ASC`). `generate` does not persist; serving is recorded by `POST /v1/recommendations`.
- **Alternate / error flows:** the caller supplies the signals; none are pulled from cdp.
- **Source (path):** `services/recommendation-service/src/modules/nba/ranking-domain.ts:1-25`, `services/recommendation-service/src/modules/nba/ranking-routes.ts:27-204`

#### FR-REC-002: Served, accept, reject, feedback

- **Main flow:** served recommendations are logged, then accepted or rejected with reason codes; a rejection summary report is available.
- **Source (path):** `services/recommendation-service/src/modules/nba/routes.ts:115-167`, `services/recommendation-service/src/modules/feedback/reason-routes.ts:21`

#### FR-REC-003: Cross-sell matrix, trigger rules, health, intelligence, measurement

- **Main flow:** matrix rules are admin-managed with effective-dated weights; trigger rules are evaluated on request (`/trigger-rules/evaluate`) and raise recommendations; account health scores are stored with history and an at-risk list; account intelligence and predictive scores are written (predictive by `ml_service`); exposure and attribution produce attach-rate and uplift reports; collateral links attach to a recommendation.
- **Alternate / error flows:** trigger rules never fire themselves; evaluation is an API call.
- **Source (path):** `services/recommendation-service/src/modules/triggers/routes.ts:185`, `services/recommendation-service/src/modules/health/scoring-routes.ts:53-73`, `services/recommendation-service/src/modules/measurement/routes.ts:106-252`, `services/recommendation-service/src/modules/matrix/routes.ts:101-209`

### journey-service (maturity: partial)

#### FR-JRN-001: Journey definition lifecycle

- **Main flow:** create, update (draft only), activate, pause, archive (soft delete); steps are stored as jsonb on `journey.journeys`.
- **Source (path):** `services/journey-service/src/modules/journeys/routes.ts:33-165`, `services/journey-service/migrations/0001_create_journeys.sql`

#### FR-JRN-002: Step dispatch

- **Trigger / precondition:** a step is executed for an enrolled profile.
- **Main flow:** `planStep` validates config per step type (`send_notification`, `wait`, `condition_check`, `api_call`) and decides the effect. `send_notification` enqueues `notification.send` through the outbox (category defaults to marketing so the notification consent gate applies); `wait` parks the row until `resumeAt`; `api_call` runs outside the DB transaction with a 100 ms to 30 s timeout and is SSRF-guarded by `assertUrlAllowed` (checked at plan time and again before the call): it fails closed with a terminal, non-retryable error when `JOURNEY_API_CALL_ALLOWED_HOSTS` is empty; accepts https only unless `JOURNEY_API_CALL_ALLOW_INSECURE=true`; always blocks literal loopback, `localhost`, link-local (including the 169.254 cloud-metadata range), RFC1918 and IPv6 loopback/link-local/unique-local hosts, even if allowlisted; and requires the host to match the allowlist (exact, or `.domain` for subdomains). Each call carries an `Idempotency-Key` header set to the queue message id. 429 and 5xx responses and transport errors are retryable; other statuses are terminal.
- **Alternate / error flows:** an unknown or invalid step is a terminal `failed` step (codes in `FAILURE_CODES`), never a recorded success; temporary failures retry through the queue.
- **Source (path):** `services/journey-service/src/modules/steps/dispatch.ts:1-110`, `services/journey-service/src/modules/steps/consumer.ts:94-233`, `services/journey-service/tests/step-dispatch.test.ts`

#### FR-JRN-003: Wait sweeper and execution advance

- **Main flow:** a sweeper in the worker finds elapsed waits and publishes `journey.step.wait_resume` with a deterministic message id; after a terminal step the run advances to the next step. A scanner DB role is used for the sweep.
- **Source (path):** `services/journey-service/src/modules/steps/sweeper.ts`, `services/journey-service/src/worker.ts:12,42`, `services/journey-service/src/shared/scanner-db.ts`, `services/journey-service/migrations/0006_journey_scanner_role.sql`

#### FR-JRN-004: Triggers and enrolment

- **Main flow:** trigger definitions of type `event_based`, `time_based` or `segment_entry` can be created and managed. Enrolment of a profile into an active journey happens through `POST /v1/journeys/executions/enroll`.
- **Alternate / error flows:** nothing consumes events to fire a trigger (see Gaps).
- **Source (path):** `services/journey-service/src/modules/triggers/domain.ts:11,51-70`, `services/journey-service/src/modules/executions/routes.ts:61`, `services/journey-service/src/topics.ts:71`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ENG-001 | Reads of cdp profiles mask email, phone, PAN, Aadhaar-like and DOB values unless the caller is `cdp_admin`, `super_admin` or `tenant_admin`. | `services/cdp-service/src/shared/pii.ts:1-22` |
| BRL-ENG-002 | Event ingest refuses Aadhaar numbers. | `services/cdp-service/tests/cdp-aadhaar-ingest-refusal.test.ts` |
| BRL-ENG-003 | Events are validated against an approved taxonomy version before they are accepted. | `services/cdp-service/src/modules/events/taxonomy-version-routes.ts:199` |
| BRL-ENG-004 | Loyalty points are computed in integer (bigint) arithmetic from paise; balance and ledger change in one transaction. | `services/loyalty-service/src/modules/accruals/domain.ts:17` |
| BRL-ENG-005 | A redemption needs an active enrolment, positive points, sufficient balance and any minimum threshold. | `services/loyalty-service/src/modules/redemptions/domain.ts:11-34` |
| BRL-ENG-006 | Only `pending` or `fulfilled` redemptions can be voided. | `services/loyalty-service/src/modules/redemptions/domain.ts:36` |
| BRL-ENG-007 | NBA ranking is pure and reproducible: no I/O, no clock, no randomness. | `services/recommendation-service/src/modules/nba/ranking-domain.ts:2-12` |
| BRL-ENG-008 | The ranking path is deterministic and rule-based; ML scores are inputs written by `ml_service`, not computed in the service. | `services/recommendation-service/src/modules/predictive/routes.ts:18` |
| BRL-ENG-009 | A journey step that cannot be honoured is recorded as failed, never as completed. | `services/journey-service/src/modules/steps/dispatch.ts:2-9` |
| BRL-ENG-010 | Journey notification sends default to category `marketing` so the notification consent gate applies. | `services/journey-service/src/modules/steps/dispatch.ts:56-62` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `cdp.profiles`, `cdp.identity_graph`, `cdp.event_store`, `cdp.segments`, `cdp.merge_queue` | tenant, profile type, attributes jsonb, criteria jsonb | Foundation tables | `services/cdp-service/migrations/0001_cdp_foundation.sql` |
| `cdp.event_taxonomy`, `cdp.event_taxonomy_versions` | event name, schema version, status | Versioned taxonomy | `services/cdp-service/migrations/0002_cdp_event_taxonomy.sql`, `0010_cdp_event_taxonomy_versions.sql` |
| `cdp.segment_memberships`, `cdp.device_tokens`, `cdp.profile_scores`, `cdp.dsar_requests`, `cdp.activations`, `cdp.profile_templates`, `cdp.profile_name_keys`, `cdp.anonymous_visitors` | see each migration | One migration each | `services/cdp-service/migrations/0003..0011` |
| `loyalty.programs`, `enrolments`, `accruals`, `tier_definitions`, `tier_assignments`, `redemptions` | earn_ratio, expiry_days, tier_config, version | RLS forced | `services/loyalty-service/migrations/0001_redemptions.sql`, `0002_loyalty_foundation.sql` |
| `recommendation.recommendations`, `cross_sell_matrix`, `health_scores`, `recommendation_feedback`, `predictive_scores`, `collateral_links`, `account_intelligence`, `trigger_rules`, `cross_sell_exposures`, `cross_sell_attributions` | see each migration | | `services/recommendation-service/migrations/0001..0008` |
| `journey.journeys`, `step_executions`, `triggers`, `journey_executions` | steps jsonb, status, resumeAt | | `services/journey-service/migrations/0001..0005` |
| cdp events | `cdp.event.ingested`, `cdp.identity.resolved`, `cdp.profile.created\|updated\|merged`, `cdp.segment.created\|updated\|deleted\|computed`, `cdp.dsar.raised\|in_progress\|completed`, `cdp.activation.requested\|dispatched` | Published; no consumer outside cdp found | `services/cdp-service/src/topics.ts:44-82` |
| cdp consumed | `crm.contact.created`, `crm.contact.updated` | Only inbound edge in the cluster | `services/cdp-service/src/topics.ts:189-195`, `services/cdp-service/src/worker.ts:48-49` |
| loyalty events | `loyalty.member.enrolled`, `points.accrued`, `points.redeemed`, `redemption.voided`, `tier.changed`, `program.*`, `enrolment.status_changed` | No consumer found; consumes nothing | `services/loyalty-service/src/topics.ts` |
| recommendation events | `recommendation.nba.served\|accepted\|rejected`, `health.updated`, `matrix.*`, `feedback.recorded` | `CONSUMED_EVENTS = {}` | `services/recommendation-service/src/topics.ts:37-53` |
| journey events | `journey.journey.created\|updated\|started\|paused\|archived`, step completed | `CONSUMED_EVENTS = {}`; emits command `notification.send` | `services/journey-service/src/topics.ts:71`, `services/journey-service/src/modules/steps/consumer.ts:42` |

State machines: loyalty programme `draft|active|suspended|archived` (`services/loyalty-service/src/modules/programs/domain.ts:6`); redemption `pending|fulfilled|cancelled|voided|rejected` (`services/loyalty-service/src/modules/redemptions/domain.ts:6`); DSAR `pending|in_progress|completed|rejected` (`services/cdp-service/src/modules/dsar/domain.ts:8`); activation `pending|running|completed|failed` (`services/cdp-service/src/modules/activations/domain.ts:9`).

## API surface

Only representative routes are listed to keep this spec proportional. Route totals counted from source by `app.<verb>("/` in each service's `src`: cdp 58, loyalty 26, recommendation 44, journey 17.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET/POST/PATCH | `/v1/cdp/profiles`, `/v1/cdp/profiles/:id` | Profile list, create, update | `cdp_user`; write `cdp_admin` | `services/cdp-service/src/modules/profiles/routes.ts:63-141` |
| POST | `/v1/cdp/profiles/merge` | Merge profiles | admin | `services/cdp-service/src/modules/profiles/routes.ts:141` |
| POST | `/v1/cdp/events`, `/events/batch`, `/events/ingest-batch` | Event ingest (publish only) | `cdp_user` | `services/cdp-service/src/modules/events/routes.ts:37-57` |
| POST | `/v1/cdp/resolve`, `/identity/resolve-probabilistic` | Identity resolve | `cdp_user` | `services/cdp-service/src/modules/identity/routes.ts:28` |
| GET/POST | `/v1/cdp/segments`, `/segments/:id/compute`, `/segments/:id/activate` | Segment CRUD, compute, activate | `cdp_admin` | `services/cdp-service/src/modules/segments/routes.ts:37-123` |
| POST/GET | `/v1/cdp/dsar`, `/dsar/:id/complete` | DSAR | `cdp_steward` and up | `services/cdp-service/src/modules/dsar/routes.ts:35-68` |
| GET/POST | `/v1/cdp/steward/queue`, `/steward/decide` | Merge review | `cdp_steward` | `services/cdp-service/src/modules/steward/routes.ts:22-31` |
| POST | `/v1/loyalty/enrol`, `/accrue`, `/redeem` | Enrol, accrue, redeem | `loyalty_admin` | `services/loyalty-service/src/modules/enrolments/routes.ts:33`, `accruals/routes.ts:41`, `redemptions/routes.ts:38` |
| POST | `/v1/loyalty/redemptions/:id/void\|fulfil\|reject` | Redemption decisions | `loyalty_admin` | `services/loyalty-service/src/modules/redemptions/routes.ts:70-118` |
| GET | `/v1/loyalty/enrolments/:id/balance`, `/tiers/:enrolmentId` | Balance and tier reads | `loyalty_user` | `services/loyalty-service/src/modules/accruals/routes.ts:105`, `tiers/routes.ts:44` |
| POST | `/v1/loyalty/programs`, `/programs/:id/activate`, `/tiers/evaluate` | Programme and tier admin | `loyalty_admin` | `services/loyalty-service/src/modules/programs/routes.ts:66-113` |
| POST/GET | `/v1/recommendations/nba/generate`, `/recommendations/:profileId`, `/:id/accept`, `/:id/reject` | NBA | `crm_user`, `sales_user` | `services/recommendation-service/src/modules/nba/ranking-routes.ts:132`, `nba/routes.ts:82-167` |
| GET/POST/PATCH/DELETE | `/v1/recommendations/matrix`, `/trigger-rules` | Rules admin | `recommendation_admin` | `services/recommendation-service/src/modules/matrix/routes.ts:72-264` |
| GET/POST | `/v1/recommendations/health/*`, `/measurement/*`, `/predictive/*` | Health, uplift, scores | role per route | `services/recommendation-service/src/modules/health/routes.ts:33-66` |
| POST/GET/PATCH/DELETE | `/v1/journeys`, `/:id/activate`, `/:id/pause` | Journey lifecycle | `journey_admin`, `marketing_admin` | `services/journey-service/src/modules/journeys/routes.ts:33-165` |
| POST/GET | `/v1/journeys/executions/enroll`, `/executions`, `/steps/execute`, `/triggers` | Runs, steps, triggers | same | `services/journey-service/src/modules/executions/routes.ts:28-61`, `steps/routes.ts:49`, `triggers/routes.ts:32-116` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-ENG-001 | security | Tenant isolation by row-level security enabled on the service tables. | `services/cdp-service/migrations/0001_cdp_foundation.sql:56`, `services/loyalty-service/migrations/0002_loyalty_foundation.sql`, `services/recommendation-service/migrations/0001_recommendation_foundation.sql`, `services/journey-service/migrations/0002_journey_foundation.sql` (policy correctness not reviewed) |
| NFR-ENG-002 | security | PII masked server-side for non-admin roles; DSAR erasure purges cdp device tokens, identity links and memberships (the profile row is anonymised rather than deleted and event-store rows are deleted; loyalty and recommendation purge on `cdp.profile.erased`). | `services/cdp-service/tests/pii-mask.test.ts`, `services/cdp-service/tests/cdp-dsar.test.ts` |
| NFR-ENG-003 | audit | State changes write an audit row inside the same transaction. | `services/cdp-service/src/shared/audit.ts`, `services/loyalty-service/src/shared/audit.ts`, `services/journey-service/src/shared/audit.ts`, `services/recommendation-service/src/shared/audit.ts` |
| NFR-ENG-004 | availability | Queue consumers are idempotent through an inbox table keyed by message id. | `services/cdp-service/src/modules/activations/consumer.ts:41` |
| NFR-ENG-005 | performance | No sourced latency or throughput figures exist for these services. ⚠ ASSUMPTION - verify. | N+1 regression tests exist at `services/cdp-service/tests/perf-005-tranche2-n-plus-one.test.ts` |
| NFR-ENG-006 | security | Outbound `api_call` steps run outside the DB transaction with a 100 ms to 30 s timeout. SSRF controls are implemented: fail-closed when `JOURNEY_API_CALL_ALLOWED_HOSTS` is empty, https-only unless `JOURNEY_API_CALL_ALLOW_INSECURE`, literal loopback/link-local/RFC1918/metadata hosts blocked, host-allowlist match, non-retryable error class, `Idempotency-Key` header. Residual risk: only literal hosts are checked (see Gaps). | `services/journey-service/src/modules/steps/dispatch.ts:316-470` (`assertUrlAllowed`, `performApiCall`) |
| NFR-ENG-007 | i18n | Not assessed in this version. | - |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | `umang` is an activation channel, which suggests a government citizen-reach use case (`services/cdp-service/src/modules/activations/domain.ts:6`) | no |
| psu / section8 / msme / education | No segment-specific code found in the four services | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ENG-001 | Given a `cdp_user`, when they read a profile with an email attribute, then the value is masked; given a `cdp_admin`, it is cleartext. | FR-CDP-001, BRL-ENG-001 |
| AC-ENG-002 | Given an approved taxonomy version, when an event with a non-conforming payload is validated, then it is rejected. | FR-CDP-002 |
| AC-ENG-003 | Given a segment with valid criteria, when `compute` is called, then 202 is returned and membership appears after the consumer runs. | FR-CDP-004 |
| AC-ENG-004 | Given an erasure DSAR, when it is processed, then the profile's device tokens, identity links, memberships and event-store rows are deleted, the profile is anonymised, `cdp.profile.erased` is published, and the counts are audited. | FR-CDP-005 |
| AC-ENG-005 | Given a `loyalty_admin` and an active enrolment, when an accrual is posted, then points follow the earn-ratio formula and balance equals the ledger sum. | FR-LOY-003 |
| AC-ENG-006 | Given a balance below the request, when a redemption is posted, then it is refused with "insufficient points balance". | FR-LOY-004 |
| AC-ENG-007 | Given the same candidates and signals, when NBA is generated twice, then the order is identical. | FR-REC-001 |
| AC-ENG-008 | Given an unsupported step type, when the step runs, then the step is `failed` with `UNKNOWN_STEP_TYPE` and no success event is emitted. | FR-JRN-002 |
| AC-ENG-009 | Given a `send_notification` step, when it runs, then a `notification.send` command with category `marketing` is enqueued. | FR-JRN-002 |
| AC-ENG-010 | Given a tenant without entitlement to these services, when it calls a `/api/v1/cdp` route in `enforce` mode, then the gateway denies it. | Not met until catalogued (see Gaps) |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| cdp, loyalty, journeys, recommendations are absent from `ROUTE_TO_MODULE` and the module catalogue, so they are ungated in `off`/`shadow` mode | missing (uncatalogued) | `services/gateway-service/src/module-guard.ts:60`, `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:81-91` |
| Web `ModuleGate` keys for these four match no catalogue module | partial | `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md:68,87` |
| cdp activation records `completed` and emits `cdp.activation.dispatched`, but nothing consumes it and no message is sent | stub (hand-off unwired) | `services/cdp-service/src/modules/activations/consumer.ts:41-84` |
| Loyalty accrual has no automatic source (no consumer of invoice, payment or order events); points exist only if `loyalty_admin` posts them | partial | `services/loyalty-service/src/worker.ts:31-35`, `services/loyalty-service/src/modules/accruals/routes.ts:20` |
| Loyalty `tier.changed` and points events have no downstream consumer; tier evaluation is an API call, not event-driven | partial | `services/loyalty-service/src/topics.ts` |
| Recommendation consumes no events, so signals, health and trigger rules never update on their own; callers pass signals in | partial | `services/recommendation-service/src/topics.ts:53`, `services/recommendation-service/src/modules/nba/ranking-routes.ts:42-58` |
| Recommendation does not read cdp segments or scores; the ML score path is only a write endpoint for `ml_service` | missing | `services/recommendation-service/src/modules/predictive/routes.ts:63` |
| Journey triggers cannot fire: `matchesEvent` and `matchesSegmentEntry` are called only from tests, `CONSUMED_EVENTS` is empty, and the only sweeper handles waits; `time_based` and `segment_entry` triggers have no scheduler or cdp link | missing | `services/journey-service/src/modules/triggers/domain.ts:51-70`, `services/journey-service/src/topics.ts:71`, `services/journey-service/tests/domain.test.ts:282` |
| Journey enrolment is manual by API only | partial | `services/journey-service/src/modules/executions/routes.ts:61` |
| ~~DSAR erasure does not delete the profile row or event-store rows; downstream services (loyalty enrolments, recommendations) are not told~~ closed by DEF-04 (profile anonymised, events deleted, `cdp.profile.erased` consumed by loyalty and recommendation) | closed | `services/cdp-service/src/modules/dsar/consumer.ts:75-110` |
| Cross-service chain cdp segment to journey enrolment to notification, and loyalty or recommendation as journey steps, is not implemented (journey step types are only the four listed) | missing | `services/journey-service/src/modules/steps/domain.ts:15` |
| Journey `api_call` SSRF check validates the literal hostname only. No DNS-resolution check is visible, so an allowlisted or public-looking name that resolves to a private IP (DNS rebinding) is not caught, and `performApiCall` calls `fetch` with default options, so redirects appear to be followed without re-checking the target. ⚠ ASSUMPTION - verify (transport or egress controls may mitigate) | partial (residual risk) | `services/journey-service/src/modules/steps/dispatch.ts:337-352,427-440` |
| Open ledger items for the four modules | not assessed here | `docs/gap-ledger/cdp.md:5` (27 ACTION, 8 BACKEND-VERIFY), `docs/gap-ledger/loyalty.md`, `docs/gap-ledger/journeys.md`, `docs/gap-ledger/recommendations.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Which gateway enforcement mode (`off`/`shadow`/`enforce`) production runs, and so whether these four are currently reachable by every tenant. | Platform / entitlement owner | open |
| 2 | Whether to catalogue the four as sellable modules or declare them platform (owner decision recorded in the catalogue). | Product owner | open |
| 3 | Role names `cdp_*`, `loyalty_*`, `recommendation_admin`, `journey_admin`, `marketing_admin` are provisioned in the identity service. | Identity owner | open |
| 4 | Governing BRD section for this cluster. | Engagement/CDP domain | open |
| 5 | Journey `api_call` SSRF controls are implemented (see NFR-ENG-006); open item is only the residual DNS-resolution and redirect risk listed in Gaps. | Security owner | open (residual risk) |
| 6 | Whether production has any live caller of these services (web pages exist, usage was not checked). | Engagement/CDP domain | open |
| 7 | Maturity ratings use source reading and test-file presence; the tests were not run in this pass. | Engagement/CDP domain | open |
| 8 | Whether the recommendation service writes audit rows (its `shared/audit.ts` was listed but not read). | Engagement/CDP domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial consolidated draft |
