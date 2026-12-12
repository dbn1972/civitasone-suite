---
title: "Notification module: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Platform/Notification
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/notification-service/src/app.ts
  - services/notification-service/src/worker.ts
  - services/notification-service/src/topics.ts
  - services/notification-service/src/adapters/index.ts
  - services/notification-service/src/adapters/email.ts
  - services/notification-service/src/adapters/email-transport.ts
  - services/notification-service/src/adapters/sms.ts
  - services/notification-service/src/adapters/whatsapp.ts
  - services/notification-service/src/adapters/push.ts
  - services/notification-service/src/adapters/in_app.ts
  - services/notification-service/src/adapters/pubsub.ts
  - services/notification-service/src/adapters/http-gateway.ts
  - services/notification-service/src/adapters/render.ts
  - services/notification-service/src/adapters/mask.ts
  - services/notification-service/src/modules/deliveries/routes.ts
  - services/notification-service/src/modules/deliveries/commands.ts
  - services/notification-service/src/modules/deliveries/consumer.ts
  - services/notification-service/src/modules/deliveries/channel.ts
  - services/notification-service/src/modules/deliveries/consent-gate.ts
  - services/notification-service/src/modules/deliveries/retry.ts
  - services/notification-service/src/modules/deliveries/sweeper.ts
  - services/notification-service/src/modules/deliveries/role-recipients.ts
  - services/notification-service/src/modules/templates/routes.ts
  - services/notification-service/src/modules/channels/routes.ts
  - services/notification-service/src/modules/domain-events/consumer.ts
  - services/notification-service/src/modules/stream/routes.ts
  - services/notification-service/src/modules/frequency-cap/index.ts
  - services/notification-service/src/shared/pii-crypto.ts
  - services/notification-service/migrations/0001_init.sql
  - services/notification-service/.env.example
  - docs/runbooks/notification.md
  - docs/gap-ledger/notifications.md
---

# Notification module: Functional Requirements Specification

## Purpose

This document specifies what the Notification service does today, taken from the code on main, and where it falls short. It is for product owners, QA, integrators who emit notification events, and operators who configure channel providers. Behaviour claims cite source paths. Anything not confirmed in source is marked "⚠ ASSUMPTION — verify".

## Scope

In scope: the `notification-service` (`services/notification-service`): send API, templates, preferences, channel delivery (email, SMS, push, in-app, WhatsApp, webhook), consent/DND/suppression gating, durable retry, quotas, DLT checks, role/desk fan-out, in-app stream, and the domain-event consumers that turn other services' events into notifications.

Out of scope: the web screens under `/notifications` (tracked in `docs/gap-ledger/notifications.md`), the CRM consent store (owned by crm-service), the audit store, and billing's use of the usage event. Segment-agnostic: no segment-specific code was found, see Segment variations.

Marketing-side modules in the same service (campaigns/bulk, experiments, keyword auto-responses, handoff, inbox/conversations, analytics, segments, i18n, digest, scheduling) are listed under API surface and Data but only summarised; they need their own detail pass (see Gaps).

## Module overview

The service accepts a send command, resolves the recipient's channel from preferences, runs a fail-closed consent gate, calls a channel adapter, and records a delivery row. Every other service reaches it by publishing a command or an event on the queue rather than calling it over HTTP. `services/notification-service/src/app.ts` is the HTTP surface; `services/notification-service/src/worker.ts` registers about 25 queue consumers and the sweepers (retry, schedule, digest flush, DND release, domain-auth).

Upstream: producers across the suite (see Data & events, producers table). Downstream: audit (`audit.event.record`), billing (`notification.channel.usage`), CRM (marketing consent lookup, timeline events), identity (role-holder lookup for desk fan-out). Governing BRD: ⚠ ASSUMPTION — verify; no notification BRD was found among the files read.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `notification_admin`, `super_admin`, `platform_admin`, `tenant_admin` | Send (`POST /notifications/send`, 30 per minute), read deliveries | n/a | `services/notification-service/src/modules/deliveries/routes.ts:12` |
| `audit_officer` | Read deliveries only | Send | `services/notification-service/src/modules/deliveries/routes.ts:13` |
| `platform_admin`, `super_admin`, `tenant_admin` | Create/update templates, update prefs by id | n/a | `services/notification-service/src/modules/templates/routes.ts:10` |
| `platform_admin`, `super_admin`, `tenant_admin` (as defined per module) | Create/enable channels, test-send, create alert rules | n/a | `services/notification-service/src/modules/channels/routes.ts`, `services/notification-service/src/modules/alerts/routes.ts` |
| Any authenticated user | Read/set own preferences; `notification_admin`/`super_admin` may act for others | Edit another user's prefs | `services/notification-service/src/modules/templates/routes.ts:57-75` |
| Internal service caller | `POST /notifications/publish` (in-app publish) | n/a (route guard `requireInternalOrRoles(ctx, [])`) | `services/notification-service/src/modules/stream/routes.ts:168-170` |
| Other services | Publish `notification.send` command or domain events | n/a | `services/notification-service/src/topics.ts` |

## Functional behaviours

### FR-NOTIFY-001: Accept a send request

- **Trigger / precondition:** Caller holds a send role and posts to `POST /notifications/send` (`templateId`, `recipient` or `recipientId`, optional `channel`, `eventType`, `variables`).
- **Main flow:**
  1. The route checks the role and validates the body.
  2. It publishes `notification.send` with a new `messageId` and returns accepted `{id, status: "accepted", correlationId}`.
- **Alternate / error flows:** Wrong role: forbidden. Over 30 requests per minute per caller: rate-limited. Invalid body: 400.
- **Postcondition:** A command is on the queue; no delivery row yet.
- **Source (path):** `services/notification-service/src/modules/deliveries/routes.ts`, `services/notification-service/src/modules/deliveries/commands.ts`

### FR-NOTIFY-002: Process a send (consumer)

- **Trigger / precondition:** `notification.send` arrives (from the route, a domain-event consumer, or a producer service).
- **Main flow:**
  1. Desk labels are expanded (FR-NOTIFY-007). 
  2. The inbox table dedupes by `messageId` (`markProcessed`); a repeat is ignored.
  3. Template, prefs, suppression and DND are loaded in one transaction.
  4. Channel is resolved (FR-NOTIFY-004), then the consent gate runs (FR-NOTIFY-005).
  5. DLT check (SMS/WhatsApp) and channel quota check run.
  6. The adapter chain runs with fallback; on success the delivery is `delivered`, quota is incremented, and `notification.delivered`, `notification.channel.usage` and an audit event are written to the outbox.
- **Alternate / error flows:** Opt-out or gate refusal: `skipped`, no send. DND: held. DLT or quota failure: `failed` with code `DLT_TEMPLATE_NOT_REGISTERED` or `CHANNEL_QUOTA_EXHAUSTED`. Adapter error: retry (FR-NOTIFY-006).
- **Postcondition:** One delivery row in a terminal or retry-pending state plus outbox events.
- **Source (path):** `services/notification-service/src/modules/deliveries/consumer.ts`

### FR-NOTIFY-003: Channel delivery

Six adapters are registered (`services/notification-service/src/adapters/index.ts`). Provider state, verified from source:

| Channel | Provider code | Real call made? | When not configured | Source (path) |
|---|---|---|---|---|
| email | SMTP via nodemailer, per-tenant registry (`email_smtp`) or env `SMTP_*` | Yes, when driver is `smtp` or a registry row exists | Env driver defaults to `stub`, which returns success without sending anything | `services/notification-service/src/adapters/email.ts:30,80-85`, `email-transport.ts` |
| sms | Twilio REST (`api.twilio.com`), registry `sms_twilio` or env | Yes, when configured | Driver defaults to `stub`; returns `ok:false` "SMS not configured" (fail-closed, no fake success) | `services/notification-service/src/adapters/sms.ts` |
| whatsapp | Meta Graph API, registry `whatsapp_meta` or env | Yes, when configured; text messages only | Same fail-closed error | `services/notification-service/src/adapters/whatsapp.ts` |
| push | Firebase legacy HTTP (`fcm.googleapis.com/fcm/send`) with a server key | Yes, when configured | Same fail-closed error | `services/notification-service/src/adapters/push.ts` |
| in_app | Redis pub/sub on `notifications:{tenantId}:{userId}` | Yes with Redis; `memory` driver is in-process only | Throws if neither `REDIS_URL` nor `memory` driver set | `services/notification-service/src/adapters/in_app.ts`, `pubsub.ts` |
| webhook | Signed HTTP POST with retries | Yes | Error if endpoint URL or secret missing | `services/notification-service/src/adapters/webhook.ts` |

- **Postcondition:** An adapter result `{ok}` or `{ok:false,error}`; recipients are masked in logs (`services/notification-service/src/adapters/mask.ts`).
- **Important:** Whether any tenant or environment actually has live credentials cannot be established from source. See Gaps G-01.

### FR-NOTIFY-004: Channel resolution, preferences and opt-out

- **Trigger / precondition:** Every send.
- **Main flow:**
  1. A caller-specified `channel` is an explicit override (fallback: email).
  2. Otherwise the preference row for `eventType` gives an order: push, in_app, email, sms, whatsapp.
  3. If a pref row exists with every channel off, the recipient is fully opted out: delivery is recorded `skipped` on channel `none`, no fallback to email.
  4. If no pref row exists, the default is email.
- **Alternate / error flows:** The template's own channel is only a default, never an override of an opt-out.
- **Postcondition:** `skipped` delivery plus audit event, or a candidate channel list.
- **Source (path):** `services/notification-service/src/modules/deliveries/channel.ts:29-70`, `services/notification-service/src/modules/deliveries/consumer.ts`

### FR-NOTIFY-005: Consent gate

- **Trigger / precondition:** After channel resolution, before any adapter call.
- **Main flow:** Evaluated in order: suppression list (terminal skip), CRM marketing consent (marketing sends only; unknown fails closed), per-channel consent (SMS/WhatsApp are tri-state), DND window (hold and release later), then send. Only consented channels are used for fallback.
- **Alternate / error flows:** Skips emit `notification.consent_blocked` and an audit event; DND emits `dnd_held` and parks the command in `dnd.held_notifications`.
- **Postcondition:** `skipped` or `queued` (held) delivery; or the cleared channel list.
- **Source (path):** `services/notification-service/src/modules/deliveries/consent-gate.ts`, `services/notification-service/src/modules/deliveries/consumer.ts`

### FR-NOTIFY-006: Durable retry and permanent failure

- **Trigger / precondition:** An adapter returns an error.
- **Main flow:** Up to 3 retries. The row is set `queued` with `next_retry_at` (delays 15 min, 60 min, 240 min) and the original variables/body are persisted. A DB sweeper claims due rows and republishes `notification.send`. After the third retry the delivery is `failed` and `notification.delivery.permanently_failed` and an audit event are emitted.
- **Alternate / error flows:** Candidate-login OTP deliveries are never retried (failed with `retry_not_supported`).
- **Postcondition:** `delivered`, retry-pending, or `failed`.
- **Source (path):** `services/notification-service/src/modules/deliveries/retry.ts`, `services/notification-service/src/modules/deliveries/sweeper.ts`, `services/notification-service/src/modules/deliveries/consumer.ts`

### FR-NOTIFY-007: Desk and role fan-out

- **Trigger / precondition:** Recipient is one of `security_control_room`, `contract_management_desk`, `reception_desk`, `platform_billing_desk`, `all_users`.
- **Main flow:** The consumer expands the label into one send per ACTIVE role holder (tenant or platform scope) or every active tenant user (`all_users`), capped by `NOTIFY_MAX_FANOUT` (default 5000). Each user's own prefs, suppression, DND and consent then apply.
- **Postcondition:** One send per user; an audit record notes truncation.
- **Source (path):** `services/notification-service/src/modules/deliveries/role-recipients.ts`, `services/notification-service/src/modules/deliveries/role-fanout.ts`

### FR-NOTIFY-008: Event-driven notifications

- **Trigger / precondition:** A consumed domain event arrives (list under Data & events).
- **Main flow:** `registerDomainEventConsumers` subscribes to each topic, renders a notification with its own template/payload mapping, and publishes `notification.send` plus an audit event.
- **Source (path):** `services/notification-service/src/modules/domain-events/consumer.ts`, `services/notification-service/src/topics.ts:327-358`

### FR-NOTIFY-009: In-app inbox and push subscriptions

- **Trigger / precondition:** Internal publish or user action.
- **Main flow:** `POST /notifications/publish` persists a notification and publishes it via Redis for live delivery; `GET /notifications/stream` streams; `mark-read` and `unread` routes exist. Web-push subscriptions and in-app messages are managed under `/v1/notification/push/*` and `/v1/notification/in-app/*`.
- **Source (path):** `services/notification-service/src/modules/stream/routes.ts`, `services/notification-service/src/modules/push/routes.ts`

### FR-NOTIFY-010: Templates and variables

- **Trigger / precondition:** Admin creates or edits a template; sends reference it by id.
- **Main flow:** Bodies use `{{key}}` placeholders; missing variables are left as literal `{{key}}`. MJML compile and `{{> partial}}` inlining (5 levels) exist for email. Templates are versioned and have an approval workflow (submit, approve, reject, publish) and locale variants; system templates are seeded by migration.
- **Source (path):** `services/notification-service/src/adapters/render.ts`, `services/notification-service/src/modules/templates/routes.ts`, `services/notification-service/migrations/0003_system_templates.sql`, `0020_template_extensions.sql`, `0021_template_partials.sql`

### FR-NOTIFY-011: Delivery status inquiry

- **Trigger / precondition:** Send or read role calls `GET /notifications/deliveries` or `/:id`.
- **Main flow:** Returns delivery rows; recipients are masked in the response via `maskRecipient`.
- **Source (path):** `services/notification-service/src/modules/deliveries/routes.ts:25-60`

### FR-NOTIFY-012: Bounces, complaints and suppression

- **Main flow:** Bounce and complaint events are recorded, classified, and added to `bounces.suppression_list` (recipient encrypted at rest with a blind index); the consent gate then refuses to send. Soft-bounce threshold defaults to 5. Admins can list, check, and release suppressions.
- **Source (path):** `services/notification-service/src/modules/bounces/routes.ts`, `services/notification-service/src/shared/pii-crypto.ts`, `services/notification-service/.env.example`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-NOTIFY-001 | Dedupe: a command is processed once per `messageId` (inbox table). | `services/notification-service/src/modules/deliveries/consumer.ts` (`markProcessed`), `migrations/0001_init.sql` |
| BRL-NOTIFY-002 | `POST /notifications/send` is capped at 30 per minute; the service default is 200 per minute per tenant key. | `services/notification-service/src/modules/deliveries/routes.ts:18`, `services/notification-service/src/app.ts` |
| BRL-NOTIFY-003 | A fully opted-out recipient is never sent to on any channel, including the email fallback. | `services/notification-service/src/modules/deliveries/channel.ts` |
| BRL-NOTIFY-004 | The gate is fail-closed for marketing: unknown CRM consent means skip. Transactional sends are not blocked by missing marketing consent, but an explicit opt-out is honoured always. | `services/notification-service/src/modules/deliveries/consent-gate.ts` |
| BRL-NOTIFY-005 | SMS and WhatsApp sends need a matching registered DLT template. | `services/notification-service/src/modules/dlt/guard.ts`, `consumer.ts` |
| BRL-NOTIFY-006 | Per-tenant per-channel daily quota; the counter increments on actual delivery, and usage is emitted to billing. | `services/notification-service/src/modules/channels/quota-guard.ts`, `consumer.ts` |
| BRL-NOTIFY-007 | Retries: max 3, at 15, 60 and 240 minutes, durable in Postgres. | `services/notification-service/src/modules/deliveries/retry.ts` |
| BRL-NOTIFY-008 | PII in logs and audit is masked (`a***@***.in`, last 2 digits of phones). | `services/notification-service/src/adapters/mask.ts`, `consumer.ts` |
| BRL-NOTIFY-009 | Push device tokens/endpoints and inbound auto-response senders are encrypted with AES-256-GCM; the service fails closed if `NOTIFICATION_PII_KEY` is unset. Message bodies and `deliveries.recipient` are NOT covered by this (see Gaps G-07). | `services/notification-service/src/shared/pii-crypto.ts`, `.env.example` |
| BRL-NOTIFY-010 | Desk fan-out is capped (default 5000 users). | `services/notification-service/src/modules/deliveries/role-recipients.ts` |

## Data & events

Entities (Postgres `civitas_notification`, schemas per module; RLS tenant isolation added in 0006/0007/0042):

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `templates.templates` | tenant_id, channel, name, subject, body, status | System templates seeded; versioned | `migrations/0001_init.sql`, `0003`, `0020` |
| `templates.prefs` | user_id, event_type, in_app, email, push, sms, whatsapp | sms/whatsapp tri-state (null = no choice) | `migrations/0001_init.sql`, `0029`, `0031` |
| `deliveries.deliveries` | template_id, recipient, recipient_id, channel, status, error, retry_count, next_retry_at | Statuses seen in code: queued, sending, delivered, failed, skipped | `migrations/0004`, `0022`, `0052`; `deliveries/consumer.ts` |
| `_inbox.processed` | message_id | Dedupe | `migrations/0001_init.sql` |
| `_outbox.messages` | topic, payload, published_at | Partitioned, transactional outbox | `migrations/0009_partition_outbox.sql` |
| `bounces.suppression_list` | recipient (encrypted), blind index | Read by the consent gate | `migrations/0032`, `bounces/` |
| `dnd.dnd_windows`, `dnd.held_notifications` | window, hold_until | Held commands republished by sweeper | `migrations/0017_dnd_schema.sql` |
| `dlt.dlt_templates`, `channels.channel_quotas`, `notification.contact_frequency` | | DLT registry, quotas, frequency counter | `migrations/0036b`, `0037`, `0038` |
| `stream.notifications`, `push.push_subscriptions`, `push.in_app_messages` | | In-app inbox and push | `migrations/0012`, `0026` |

Events emitted (`EVENTS` in `services/notification-service/src/topics.ts`): `notification.delivered`, `notification.failed`, `notification.delivery.permanently_failed`, `notification.consent_blocked`, `notification.dnd_held`, `notification.channel.usage`, template/channel/campaign/schedule/DLT events, and `audit.event.record`.

Events consumed (`CONSUMED_EVENTS`, `services/notification-service/src/topics.ts:327-358`): HRMS leave applied/approved; finance sanction approved, payment made, bill passed; procurement GRN accepted; helpdesk ticket created/escalated; citizen request created; audit para issued; contract expiry alert; tenant subscription downgrade requested/rejected; workflow delegation created/revoked; `notification.broadcast.send`; four ML prediction events; five visitor security events.

Producers of `notification.send` (grep of `services/*/src`, not exhaustive): admin, audit, billing, citizen, contract, court, document, estab, grant, helpdesk, hrms, and the municipal services (advertisement, animal, building, crematorium, drainage, event, fire). ⚠ ASSUMPTION — verify the full list; the grep output was truncated at 40 files.

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/notifications/send` | Queue a send (30/min) | send roles | `modules/deliveries/routes.ts:18` |
| GET | `/notifications/deliveries`, `/:id` | List/read deliveries | read roles | `modules/deliveries/routes.ts:25,53` |
| POST/GET/PATCH | `/notifications/templates[/:id]`, `/:id/versions` | Template CRUD | admin | `modules/templates/routes.ts` |
| POST/GET | `/notifications/preferences/:userId` | Own/other prefs | self or admin | `modules/templates/routes.ts:57-75` |
| POST/PATCH/GET | `/notifications/channels[/:id][/test-send]` | Channel config | admin | `modules/channels/routes.ts` |
| POST/PATCH/GET | `/notifications/alert-rules[...]` | Alert rules | admin | `modules/alerts/routes.ts` |
| POST/GET/PATCH | `/notifications/campaigns[...]` | Bulk campaigns | see source | `modules/bulk/routes.ts` |
| GET/POST | `/notifications/stream`, `/publish`, `/stream/mark-read`, `/stream/unread` | In-app inbox | user; publish internal | `modules/stream/routes.ts` |
| POST/GET/DELETE | `/v1/notification/push/*`, `/v1/notification/in-app/*` | Push and in-app | see source | `modules/push/routes.ts` |
| POST/GET/DELETE | `/v1/notification/bounces`, `/complaints`, `/suppressions[...]` | Bounce handling | see source | `modules/bounces/routes.ts` |
| POST/GET/PATCH/DELETE | `/v1/dnd[/:id]` | DND windows | see source | `modules/dnd/routes.ts` |
| various | quotas, DLT templates, inbox/conversations, experiments, segments, i18n, digest, schedule, webhook, analytics, attachments | Marketing and omnichannel | see source | `app.ts` route registrations |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-NOTIFY-001 | availability / performance | Runbook states 99.9% availability, delivery p95 under 5 s, DLQ 0 for critical channels. These are targets in a runbook, not enforced in code. ⚠ ASSUMPTION — verify | `docs/runbooks/notification.md:3`; load/SLO dashboard |
| NFR-NOTIFY-002 | security | Tenant isolation by RLS plus app-layer filter; tenant taken from the verified token | `services/notification-service/src/app.ts`, `migrations/0006`, `0007` |
| NFR-NOTIFY-003 | security / privacy | Request body capped at 1 MiB; PII encrypted at rest for push tokens and suppression; masked in logs | `services/notification-service/src/app.ts`, `shared/pii-crypto.ts` |
| NFR-NOTIFY-004 | reliability | At-least-once delivery with inbox dedupe; retries survive restarts | `deliveries/sweeper.ts`, `_inbox.processed` |
| NFR-NOTIFY-005 | audit | Every send outcome emits `audit.event.record` | `deliveries/consumer.ts` |
| NFR-NOTIFY-006 | i18n | Locale variants are stored in `i18n.locale_variants`; supported language list not verified. ⚠ ASSUMPTION — verify | `migrations/0018_i18n_schema.sql` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | No segment-specific branching found in the files read. Municipal templates exist (`0044_municipal_templates.sql`). | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-NOTIFY-001 | Given a user with a send role, when they post a valid `/notifications/send`, then the response is accepted with an id and a `notification.send` command is queued | FR-NOTIFY-001 |
| AC-NOTIFY-002 | Given the same `messageId` delivered twice, when the consumer runs, then only one delivery row exists | FR-NOTIFY-002, BRL-NOTIFY-001 |
| AC-NOTIFY-003 | Given a recipient whose pref row has every channel off, when a send arrives, then the delivery is `skipped` on channel `none` and no adapter is called | FR-NOTIFY-004 |
| AC-NOTIFY-004 | Given an address on the suppression list, when a send arrives, then the delivery is `skipped` and `notification.consent_blocked` is emitted | FR-NOTIFY-005 |
| AC-NOTIFY-005 | Given a marketing send with CRM consent unknown, when processed, then it is skipped | BRL-NOTIFY-004 |
| AC-NOTIFY-006 | Given SMS with no Twilio credentials, when a send is attempted, then the adapter returns an error (not success) and the retry path starts | FR-NOTIFY-003, FR-NOTIFY-006 |
| AC-NOTIFY-007 | Given an adapter failing four times, when the sweeper runs after each delay, then the fourth failure sets `failed` and emits `permanently_failed` | FR-NOTIFY-006 |
| AC-NOTIFY-008 | Given recipient `security_control_room`, when processed, then one send is created per active `security_admin` | FR-NOTIFY-007 |
| AC-NOTIFY-009 | Given a recipient inside a DND window, when processed, then the delivery is `queued` and a held row exists until the window closes | FR-NOTIFY-005 |
| AC-NOTIFY-010 | Given an SMS body with no registered DLT template, when processed, then the delivery fails with `DLT_TEMPLATE_NOT_REGISTERED` | BRL-NOTIFY-005 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| G-01 Channel providers are config-gated, not provably live. Email defaults to `stub`, which reports success WITHOUT sending (the only adapter that fakes success). SMS, WhatsApp and push default to `stub` and fail closed with "not configured". Live status per environment is unknown. | partial / config-dependent | `services/notification-service/src/adapters/email.ts:80-85`, `sms.ts:57-62`, `whatsapp.ts`, `push.ts` |
| G-02 Email "stub success" marks a delivery `delivered` and counts quota and billing usage for a message never sent. Consider failing closed like the others. | defect risk | `services/notification-service/src/adapters/email.ts:80-85`, `deliveries/consumer.ts` |
| G-03 Runbook names SES, MSG91 and Kaleyra and `/ops/channel-health`; code implements SMTP and Twilio only, and the `/ops/channel-health` route was not found in `app.ts`. Runbook and code disagree. | doc/code drift | `docs/runbooks/notification.md:7,23-25`, `services/notification-service/src/adapters/sms.ts` |
| G-04 Indian SMS providers (MSG91, Kaleyra, NIC SMS gateway) are not implemented; Twilio is the only SMS driver. ⚠ ASSUMPTION — verify the intended provider | missing | `services/notification-service/src/adapters/sms.ts:45` |
| G-05 Push uses the FCM legacy HTTP endpoint with a server key; web-push/APNs are not part of the push adapter. | partial | `services/notification-service/src/adapters/push.ts` |
| G-06 (DEF-77, closed) Per-contact frequency cap now enforced in the send consumer for marketing/campaign sends (default 3 per contact per channel per day, `MAX_PER_CONTACT_PER_DAY`); over-cap sends are recorded `skipped` with an audit `frequency_capped`. Transactional sends are exempt. | closed | `services/notification-service/src/modules/frequency-cap/index.ts` |
| G-07 (DEF-41, closed) `deliveries.recipient` is sealed (0054); message content (`deliveries.retry_payload`, `dnd.held_notifications.delivery_payload`, `push.in_app_messages.body`, `stream.notifications.body`) is now sealed enc:v2. Hourly retention sweep scrubs recipient + content past `NOTIFICATION_RETENTION_DAYS` (default 90). Legacy plaintext rows read back until purged. | closed | `migrations/0001_init.sql`, `shared/pii-crypto.ts` |
| G-08 (DEF-77, closed) `POST /v1/notification/receipts` ingests provider status callbacks into `deliveries.delivery_receipts` and folds them monotonically into `deliveries.status` (delivered/read/failed). Provider-signature verification is the gateway callback relay's job; the route is authenticated. | closed | `services/notification-service/src/adapters/http-gateway.ts` (returns ok on 2xx only) |
| G-09 DLQ: the runbook describes a DLQ on `notification.send`; no dead-letter handling for the delivery consumer was found in this service, and bulk code notes the platform has no DLQ on the outbox path. Poison-message behaviour is a platform queue matter. ⚠ ASSUMPTION — verify | unverified | `docs/runbooks/notification.md:138`, `services/notification-service/src/modules/bulk/consumer.ts:34` |
| G-11 Marketing/omnichannel sub-modules (campaigns, experiments, keyword replies, handoff, conversations, segments, digest, scheduling, analytics, i18n, attachments) are only summarised here and need their own FRS pass. | not specified | `services/notification-service/src/app.ts` |
| G-12 Web UI gaps for `/notifications` are tracked in the gap ledger (45 ACTION items; many marked closed by W0 PROVISIONAL). | see ledger | `docs/gap-ledger/notifications.md` |
| G-13 No notification-specific BRD was located. | missing | n/a |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Which channels are live (non-stub) in UAT and production, and with which providers per tenant (registry vs env)? | Platform/Notification | open |
| 2 | Is Twilio acceptable for Indian government SMS, or must an Indian gateway with TRAI DLT sender IDs be used? | Product owner | open |
| 3 | Is there a platform DLQ for `notification.send`, and who monitors it? | SRE | open |
| 4 | SLO figures in the runbook are targets; confirm sources. | SRE | open |
| 5 | Retention period and purge for delivery rows and message bodies. | Data protection officer | open |
| 6 | Complete list of producer services (grep was capped). | Platform/Notification | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft from source on main (ea81d172d) |
