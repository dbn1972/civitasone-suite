---
title: "Analytics and Reporting Functional Requirements Specification"
doc_type: frs
status: draft
owner: Analytics domain
segments: []   # segment-agnostic: no segment switch found in analytics-service; sources are domain-specific (finance, grants, procurement, meeting, court, visitor)
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/analytics-service/src/app.ts
  - services/analytics-service/src/worker.ts
  - services/analytics-service/src/topics.ts
  - services/analytics-service/src/shared/roles.ts
  - services/analytics-service/src/modules/facts/consumer.ts
  - services/analytics-service/src/modules/facts/normalize.ts
  - services/analytics-service/src/modules/registry/registry.ts
  - services/analytics-service/src/modules/registry/spec.ts
  - services/analytics-service/src/modules/queries/routes.ts
  - services/analytics-service/src/modules/queries/sweeper.ts
  - services/analytics-service/src/modules/queries/schema.ts
  - services/analytics-service/src/modules/analytics-query/routes.ts
  - services/analytics-service/src/modules/analytics-query/domain.ts
  - services/analytics-service/src/modules/dashboards/routes.ts
  - services/analytics-service/src/modules/dashboards/access.ts
  - services/analytics-service/src/modules/metrics/routes.ts
  - services/analytics-service/src/modules/kpi/routes.ts
  - services/analytics-service/src/modules/kpi/producer.ts
  - services/analytics-service/src/modules/exports/routes.ts
  - services/analytics-service/src/modules/exports/consumer.ts
  - services/analytics-service/src/modules/exports/domain.ts
  - services/analytics-service/src/modules/exports/scheduled-cron.ts
  - services/analytics-service/src/modules/stream/routes.ts
  - services/analytics-service/src/modules/activation/routes.ts
  - services/analytics-service/src/modules/activation/repo.ts
  - services/analytics-service/migrations/0002_hardening.sql
  - services/analytics-service/migrations/0003_rls_tenant_isolation.sql
  - services/analytics-service/migrations/0005_rls_full_tenant_isolation.sql
  - services/analytics-service/migrations/0007_partition_fact_events.sql
  - services/analytics-service/migrations/0013_scheduled_exports.sql
  - services/report-service/src/topics.ts
  - services/report-service/src/modules/jobs/routes.ts
  - services/report-service/src/modules/scheduled/routes.ts
  - services/report-service/src/modules/templates/routes.ts
  - services/report-service/src/modules/dashboard/routes.ts
  - docs/runbooks/analytics.md
  - docs/gap-ledger/analytics.md
---

# Analytics and Reporting Functional Requirements Specification

## Purpose

This document specifies what the CivitasOne analytics capability does today, as built in `services/analytics-service`, and records what is partial or missing. It is for product owners, QA and engineers who need a testable description of event ingestion, dashboards, KPIs, ad-hoc queries and exports. Behaviour claims cite source; intent is not asserted beyond what code shows.

## Scope

In scope: `analytics-service` (fact ingestion, whitelisted query engine, saved queries and schedules, dashboards and sharing, saved metrics, KPIs, exports, SSE stream, activation funnel). The adjacent `report-service` (report jobs, templates, scheduled reports, MIS) is listed in the API surface for orientation only and is not specified in depth here.

Out of scope: the web screens under `apps/web/src/app/(app)/analytics/` (tracked in `docs/gap-ledger/analytics.md`), the ML-insights hub, and any BRD requirement text. ⚠ ASSUMPTION — verify: no analytics BRD was located in `docs/`; requirements below are derived from code, not from a governing BRD.

## Module overview

Analytics is an event-sourced read projection. It never reads another service's database; it subscribes to domain events and projects them into its own `analytics.fact_events` table (`services/analytics-service/src/topics.ts`, `modules/facts/consumer.ts`). Users query that projection only through a registry of whitelisted metrics, dimensions and filters (`modules/registry/registry.ts`). The service runs as an HTTP API (`app.ts`) plus a worker (`worker.ts`) that hosts consumers, the outbox relay, the scheduled-query sweeper, the scheduled-export cron and partition maintenance. Writes follow CQRS: routes publish commands and consumers write.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| Reader: `analytics_user`, `analytics_viewer`, `analytics_admin`, `tenant_admin`, `super_admin`, `platform_admin` | List/read dashboards, queries, scheduled queries, saved metrics, KPIs, data-warehouse summary, catalogue; create and download exports | Mutate (unless also in writer set) | `services/analytics-service/src/shared/roles.ts` |
| Writer: `analytics_user`, `analytics_admin`, `report_admin`, `tenant_admin`, `super_admin` | Create/update/delete dashboards, add widgets, share, run queries, schedule queries, save metrics | `analytics_viewer` and `platform_admin` are not in the writer set | `services/analytics-service/src/shared/roles.ts` |
| Dashboard owner | Full control of own dashboard, change sharing | Act on another tenant's dashboard | `services/analytics-service/src/modules/dashboards/access.ts` |
| Dashboard admin: `analytics_admin`, `super_admin` | View/manage any dashboard in the tenant | Cross-tenant access | `services/analytics-service/src/modules/dashboards/access.ts` |
| Share grantee (`view` or `edit`) | View, or edit, a dashboard whose visibility is `shared` | Change sharing/visibility | `services/analytics-service/src/modules/dashboards/access.ts` |
| Advanced-query user: `analytics_user`, `analytics_admin`, `tenant_admin`, `super_admin` | Joins, calculated fields, drill-through | `analytics_viewer` is excluded | `services/analytics-service/src/modules/analytics-query/routes.ts` |
| Stream subscriber: reader set plus `crm_admin` | Open the SSE stream | n/a | `services/analytics-service/src/modules/stream/routes.ts` |
| Any authenticated tenant user | Record and read own office's activation funnel | Read other offices | `services/analytics-service/src/modules/activation/routes.ts` |
| `platform_admin`, `super_admin` | Read platform-wide activation funnel | n/a | `services/analytics-service/src/modules/activation/routes.ts` |

## Functional behaviours

### FR-ANL-001: Ingest domain events into fact_events

- **Trigger / precondition:** One of the 11 inbound events in `INBOUND` is delivered with a tenant-bearing envelope.
- **Main flow:**
  1. The worker wraps every subscription in `runWithTenant(msg.tenantId, ...)` so the RLS GUC is set for the handler.
  2. In one transaction, `markProcessed(messageId)` short-circuits redeliveries.
  3. `normalizeFact` maps the payload to a fact row (source label, implied status, amount as bigint paise, first valid timestamp, strings truncated to 64 chars).
  4. `repo.ingest` writes the row; an `audit.event.record` outbox message (`action: fact_ingest`) is enqueued in the same transaction.
  5. The tenant's `fact_metric` cache resource is invalidated.
- **Alternate / error flows:** Unknown payload shapes degrade to safe defaults, not exceptions. On any other failure the consumer logs and rethrows so the message is redelivered or dead-lettered.
- **Postcondition:** One idempotent fact row per message; audit record queued.
- **Source (path):** `services/analytics-service/src/worker.ts`, `modules/facts/consumer.ts`, `modules/facts/normalize.ts`

### FR-ANL-002: Run a whitelisted ad-hoc query

- **Trigger / precondition:** Writer calls `POST /v1/analytics/queries/run` with a structured spec.
- **Main flow:**
  1. Spec is validated (`.strict()`): one metric, up to 4 dimensions, up to 20 filters, optional `dateFrom`/`dateTo`, `limit` 1 to 1000 (default 100). There is no free-text SQL field.
  2. A `query_runs` projection (status `running`, kind `adhoc`) is created and a command is published; the consumer executes and records the result.
  3. Reader fetches runs via `GET /v1/analytics/queries` and `/queries/:id`.
- **Alternate / error flows:** A non-whitelisted metric, dimension or filter raises `RegistryError` (`UNKNOWN_METRIC`, `UNKNOWN_DIMENSION`, `UNKNOWN_FILTER`). Failure emits `analytics.query.run.failed`.
- **Postcondition:** A tenant-scoped `query_runs` row with status `completed` or `failed`.
- **Source (path):** `modules/queries/routes.ts`, `modules/queries/commands.ts`, `modules/registry/spec.ts`, `modules/registry/registry.ts`

### FR-ANL-003: Query with joins, calculated fields and drill-through

- **Trigger / precondition:** Advanced-query user calls `POST /v1/analytics/query` or `GET /v1/analytics/drill-through/:reportId/:cellId`.
- **Main flow:**
  1. Calculated fields use a structured expression tree (operators add, subtract, multiply, divide), max 10 fields, depth 5, 500 serialised characters, whitelisted columns only, no eval.
  2. Results are capped at 1000 rows; drill-through returns detail rows capped at 200 with `limit`/`offset`, tenant-scoped.
- **Alternate / error flows:** `CalcFieldError`, `JoinError`, `RegistryError` map to HTTP 400; `REPORT_NOT_FOUND` to 404; `REPORT_NOT_READY` to 409.
- **Postcondition:** Read-only; nothing persisted.
- **Source (path):** `modules/analytics-query/routes.ts`, `modules/analytics-query/domain.ts`

### FR-ANL-004: Schedule a query and re-run it on cadence

- **Trigger / precondition:** Writer calls `POST /v1/analytics/scheduled`.
- **Main flow:** The worker's sweeper polls every 60 s, selects enabled scheduled queries whose `lastRunAt` is null or older than the cadence (hourly 60, daily 1440, weekly 10080, monthly 43200 minutes), at most 100 per cadence per tick, and publishes a `runQuery` command as the system actor.
- **Alternate / error flows:** Sweep errors are logged and the next tick retries.
- **Postcondition:** A `kind: scheduled` query run per due schedule.
- **Source (path):** `modules/queries/sweeper.ts`, `modules/queries/routes.ts`

### FR-ANL-005: Manage dashboards, widgets and sharing

- **Trigger / precondition:** Reader lists/gets/embeds; writer creates, patches, adds widgets, shares, deletes.
- **Main flow:** CQRS commands emit `analytics.dashboard.created|updated|shared|deleted` and `analytics.widget.added`. Access decisions come from pure functions: tenant mismatch is always denied, then owner, then admin, then an explicit share row when visibility is `shared`.
- **Alternate / error flows:** Only the owner or an admin may change sharing; an `edit` share is required to edit.
- **Postcondition:** Dashboard, widget and share rows persisted, tenant-scoped.
- **Source (path):** `modules/dashboards/routes.ts`, `modules/dashboards/access.ts`, `topics.ts`

### FR-ANL-006: Save metric definitions

- **Trigger / precondition:** Writer calls `POST /v1/analytics/saved-metrics`; readers list via `GET`.
- **Main flow:** The definition is stored per tenant; emits `analytics.metric.saved`. A saved metric whose `metric_key` equals a KPI key can carry `spec.target` and `spec.owner`, which override the KPI target/owner.
- **Source (path):** `modules/metrics/routes.ts`, `modules/kpi/routes.ts`

### FR-ANL-007: Compute KPIs from facts

- **Trigger / precondition:** Reader calls `GET /v1/analytics/kpis`.
- **Main flow:** Facts are aggregated over the current 30-day and prior 30-day windows (future-dated events excluded); `buildKpis` returns value, unit (paise, percent, count, days), target, direction (`up_good`/`down_good`), owner, trend percentage and status (`on_target`, `off_target`, `no_target`). KPIs defined: finance payments (value, count), grants disbursed (value, count), PO value and count, meetings completed, attendance, court cases registered, disposals per registration, hearings scheduled, visitor check-ins, visitor overstay rate.
- **Alternate / error flows:** A KPI with no underlying signal or a zero-denominator ratio is omitted, never shown as 0.
- **Postcondition:** Read-only.
- **Source (path):** `modules/kpi/producer.ts`, `modules/kpi/routes.ts`

### FR-ANL-008: Data-warehouse summary

- **Trigger / precondition:** Reader calls `GET /v1/analytics/data-warehouse`.
- **Main flow:** Returns fact counts summarised by source module, cached per tenant; `lastRefresh` is the latest event time clamped to now, not a refresh time.
- **Source (path):** `modules/kpi/routes.ts` (`formatLatestEventTime`)

### FR-ANL-009: Export a completed query run

- **Trigger / precondition:** Reader calls `POST /v1/analytics/exports` with `queryRunId`, `format`, optional `watermark`, `piiColumns`.
- **Main flow:**
  1. Route verifies the source run exists and is `completed`; otherwise 422 `SOURCE_QUERY_UNAVAILABLE`. It returns 202 with status `pending`.
  2. The consumer builds CSV or JSON, optionally masks `piiColumns` (always masked, no allowed roles), prepends a watermark comment (csv/json only), enforces a 50 MB cap, uploads to `exports/{tenantId}/{exportId}.{ext}` and presigns a 24-hour URL.
  3. `GET /v1/analytics/exports/:id` returns 302 to the URL when completed, 409 `EXPORT_IN_PROGRESS` or `EXPORT_FAILED`, 404 if absent.
- **Alternate / error flows:** Oversize or generation errors mark the job `failed` with a truncated error. Consumer is the only writer of `export_jobs`; idempotent via inbox.
- **Postcondition:** Audit event queued; job row persisted.
- **Source (path):** `modules/exports/routes.ts`, `modules/exports/consumer.ts`, `modules/exports/domain.ts`

### FR-ANL-010: Recurring export dispatch

- **Trigger / precondition:** `ANALYTICS_SCHEDULER_ENABLED=true`; a `scheduled_exports` row is enabled with `next_run_at <= now`.
- **Main flow:** Every 60 s the cron selects up to 100 due rows, publishes `analytics.export.create` as the system actor, then advances `lastRunAt`/`nextRunAt` by cadence.
- **Alternate / error flows:** Env var unset: cron does not start. Each tick is wrapped with scheduled-job metrics.
- **Source (path):** `modules/exports/scheduled-cron.ts`, `migrations/0013_scheduled_exports.sql`

### FR-ANL-011: Real-time stream

- **Trigger / precondition:** Stream subscriber opens `GET /v1/analytics/stream` (SSE).
- **Main flow:** Emits `dashboard_update` events for the caller's tenant with a 30 s heartbeat, from an in-process EventEmitter.
- **Source (path):** `modules/stream/routes.ts`

### FR-ANL-012: Activation funnel

- **Trigger / precondition:** `POST /v1/analytics/activation/events` with a step from the fixed list (signin, wizard_opened, org-profile, branches, departments, people, modules, first_transaction).
- **Main flow:** Tenant comes from the session, never the body. The first occurrence wins (check-then-insert in one transaction, `dedupe_key = activation:<step>`), stored in `fact_events` with `source=activation`. Office funnel via `GET .../funnel`; all offices via `GET .../funnel/platform` (platform admins only).
- **Source (path):** `modules/activation/routes.ts`, `modules/activation/repo.ts`, `migrations/0018_fact_events_activation_event_types.sql`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-ANL-001 | Users never supply SQL: only registry keys for metrics (`event_count`, `amount_sum`, `amount_avg`, `amount_max`, `amount_min`), dimensions (`source`, `event_type`, `category`, `status`), filters and operators (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`); values are bound parameters | `services/analytics-service/src/modules/registry/registry.ts` |
| BRL-ANL-002 | Registry lookups use own-property checks so `__proto__`/`constructor` keys are rejected | `services/analytics-service/src/modules/registry/registry.ts` |
| BRL-ANL-003 | Analytics reads only its own projection; cross-domain data enters only via events | `services/analytics-service/src/topics.ts` |
| BRL-ANL-004 | Money is stored as integer paise (bigint); fractional inbound amounts are treated as rupees and multiplied by 100 | `services/analytics-service/src/modules/facts/normalize.ts`, `migrations/0004_money_bigint.sql` |
| BRL-ANL-005 | Ingestion is idempotent by inbox `messageId` | `services/analytics-service/src/modules/facts/consumer.ts` |
| BRL-ANL-006 | A KPI with no signal is omitted, not faked as zero | `services/analytics-service/src/modules/kpi/producer.ts` |
| BRL-ANL-007 | Export size capped at 50 MB; download URL TTL 24 hours | `services/analytics-service/src/modules/exports/domain.ts` |
| BRL-ANL-008 | Dashboard access: tenant match, then owner, then admin, then share; only owner/admin change sharing | `services/analytics-service/src/modules/dashboards/access.ts` |
| BRL-ANL-009 | Activation steps: earliest occurrence is kept | `services/analytics-service/src/modules/activation/repo.ts` |
| BRL-ANL-010 | Export PII columns requested are always masked in the consumer | `services/analytics-service/src/modules/exports/consumer.ts` |

## Data & events

Tables in schema `analytics` (all `ENABLE` + `FORCE ROW LEVEL SECURITY` with a tenant policy on `app.tenant_id`; see `migrations/0003_rls_tenant_isolation.sql`, `0005_rls_full_tenant_isolation.sql`):

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `dashboards`, `dashboard_widgets`, `dashboard_shares` | tenant_id, owner, visibility, access (`view`/`edit`) | Shares only effective when visibility is `shared` | `migrations/0001_init.sql`, `0002_hardening.sql` |
| `query_runs` | status (running, completed, failed), kind, spec, result | Dashboard FK is `SET NULL` on delete | `migrations/0020_query_runs_dashboard_fk_set_null.sql` |
| `scheduled_queries` | spec, cadence, enabled, last_run_at | Cadence hourly/daily/weekly/monthly | `modules/queries/schema.ts` |
| `saved_metrics` | metric_key, spec | spec may hold target/owner | `migrations/0002_hardening.sql` |
| `fact_events` | tenant_id, source, event_type, category, status, amount (bigint), occurred_at, dedupe_key | Range-partitioned by `ingested_at`; monthly partitions created 3 months ahead daily; event_type allow-list CHECK extended in 0014, 0018, 0022 | `migrations/0007_partition_fact_events.sql`, `worker.ts` |
| `export_jobs` | format, status, file_key, download_url, expires_at, file_size_bytes, error | Status CHECK in 0021 | `migrations/0010_export_jobs_enhancement.sql` |
| `scheduled_exports` | query_run_id, format (csv/json), cadence, recipients, next_run_at | See Gaps | `migrations/0013_scheduled_exports.sql` |
| Consumed events | `finance.payment.made`, `grant.disbursement.completed`, `procurement.po.approved`, `meeting.attendance.marked`, `meeting.vote.concluded`, `meeting.meeting.completed`, `court.case.registered`, `court.case.status_changed`, `court.hearing.scheduled`, `visitor.checked_in`, `visitor.overstay.alerted` | Mapped to sources finance, grants, procurement, meeting, court, visitor | `services/analytics-service/src/topics.ts` |
| Emitted events | `analytics.query.run.completed`, `.failed`, `analytics.scheduled.created`, `analytics.export.created`, `analytics.dashboard.created|updated|shared|deleted`, `analytics.widget.added`, `analytics.metric.saved`, plus `audit.event.record` | Via transactional outbox | `services/analytics-service/src/topics.ts` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET | `/v1/analytics/catalog` | Metric/dimension/filter catalogue | Reader | `modules/queries/routes.ts` |
| POST | `/v1/analytics/queries/run` | Run ad-hoc query | Writer | `modules/queries/routes.ts` |
| GET | `/v1/analytics/queries`, `/v1/analytics/queries/:id` | List/get runs | Reader | `modules/queries/routes.ts` |
| POST, GET | `/v1/analytics/scheduled` | Create/list scheduled queries | Writer / Reader | `modules/queries/routes.ts` |
| GET | `/v1/analytics/exports` | List export jobs | Reader | `modules/queries/routes.ts` |
| POST | `/v1/analytics/query` | Joins and calculated fields | Advanced-query set | `modules/analytics-query/routes.ts` |
| GET | `/v1/analytics/drill-through/:reportId/:cellId` | Detail rows | Advanced-query set | `modules/analytics-query/routes.ts` |
| GET, POST, PATCH, DELETE | `/v1/analytics/dashboards[/:id]`, `/:id/widgets`, `/:id/shares`, `/:id/embed` | Dashboard CRUD, widgets, sharing, embed | Reader (GET, embed) / Writer | `modules/dashboards/routes.ts` |
| GET, POST | `/v1/analytics/saved-metrics` | Saved metric definitions | Reader / Writer | `modules/metrics/routes.ts` |
| GET | `/v1/analytics/kpis`, `/data-warehouse`, `/ai-insights` | KPIs, warehouse summary, insights | Reader | `modules/kpi/routes.ts` |
| POST, GET | `/v1/analytics/exports`, `/v1/analytics/exports/:id` | Create export; download (302) | Reader set | `modules/exports/routes.ts` |
| GET | `/v1/analytics/stream` | SSE dashboard updates | Reader + `crm_admin` | `modules/stream/routes.ts` |
| POST, GET | `/v1/analytics/activation/events`, `/activation/funnel`, `/activation/funnel/platform` | Activation funnel | Authenticated / `platform_admin`, `super_admin` | `modules/activation/routes.ts` |
| (adjacent) | `/v1/reports/jobs`, `/reports/templates`, `/reports/scheduled`, `/reports/kpis`, `/reports/mis`, `/reports/dashboards`, `/reports/executive-summary` | Report-service: jobs, templates, scheduled reports, MIS | Report reader vocabulary | `services/report-service/src/modules/*/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-ANL-001 | security | Tenant isolation by RLS (FORCE) on every analytics table plus an always-on tenant predicate in the query builder | RLS migrations; cross-tenant query test |
| NFR-ANL-002 | security | Per-user rate limit 300 requests per minute keyed by actor id; health/ready/metrics excluded (`app.ts`) | Load test |
| NFR-ANL-003 | security | Body limit 1 MiB; forwarded-for trusted only from internal peers | `app.ts` review |
| NFR-ANL-004 | performance | Query result cap 1000 rows; drill-through 200; sweeper and cron batch 100 per tick | Unit tests |
| NFR-ANL-005 | audit | Fact ingestion and exports enqueue `audit.event.record` in the same transaction | Outbox inspection |
| NFR-ANL-006 | availability | Outbox relay, hourly purge of published messages older than 7 days, daily partition creation | `worker.ts` |
| NFR-ANL-007 | performance | Ingestion lag alert `analytics_ingestion_lag_seconds > 60` for 5 min (runbook P1); ⚠ ASSUMPTION — verify the alert exists in monitoring | `docs/runbooks/analytics.md` |
| NFR-ANL-008 | i18n/accessibility | Not specified in service source; web concerns tracked in the gap ledger. ⚠ ASSUMPTION — verify | `docs/gap-ledger/analytics.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept / psu / section8 / msme / education | None found in analytics-service; KPIs are limited to the six event sources above, so segments without those modules produce no KPIs (omitted, not zero) | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-ANL-001 | Given the same `finance.payment.made` message is delivered twice, when consumed, then exactly one fact row exists and one audit message is queued | FR-ANL-001 |
| AC-ANL-002 | Given tenant A and B facts, when tenant A runs any query, then no tenant B row appears | FR-ANL-002, FR-ANL-003 |
| AC-ANL-003 | Given a spec with metric `__proto__`, when posted, then 400 `UNKNOWN_METRIC` and no SQL runs | FR-ANL-002 |
| AC-ANL-004 | Given a query returning 5000 groups, when run with limit 1000, then at most 1000 rows return | FR-ANL-002, FR-ANL-003 |
| AC-ANL-005 | Given an enabled weekly schedule last run 8 days ago, when the sweeper ticks, then one scheduled run is published | FR-ANL-004 |
| AC-ANL-006 | Given a private dashboard owned by user X, when user Y (non-admin) requests it, then access is denied; when shared with `view`, Y can read but not edit | FR-ANL-005 |
| AC-ANL-007 | Given no fact events from a source in 60 days, when KPIs are fetched, then that source's KPIs are absent | FR-ANL-007 |
| AC-ANL-008 | Given an incomplete query run, when an export is requested, then 422 `SOURCE_QUERY_UNAVAILABLE` | FR-ANL-009 |
| AC-ANL-009 | Given a completed export with `piiColumns`, when downloaded, then those columns are masked | FR-ANL-009 |
| AC-ANL-010 | Given `ANALYTICS_SCHEDULER_ENABLED` unset, when the worker starts, then no scheduled-export cron runs | FR-ANL-010 |
| AC-ANL-011 | Given an `analytics_viewer`, when posting a dashboard, then 403 | FR-ANL-005 |
| AC-ANL-012 | Given activation step posted twice, when listed, then one event with the earliest timestamp | FR-ANL-012 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Real-time stream has no producer: `emitDashboardUpdate` is defined but no caller was found, so SSE clients receive only heartbeats | stub | `services/analytics-service/src/modules/stream/routes.ts` |
| AI insights endpoint always returns `[]`; no producer exists (gated by `FEATURE_AI_ASSISTANT_ENABLED` per comment) | stub | `services/analytics-service/src/modules/kpi/routes.ts` |
| `pdf` and `xlsx` are accepted export formats but generation produces CSV or JSON only, and the file key extension is `.json` for non-csv | partial | `services/analytics-service/src/modules/exports/domain.ts` |
| No route creates a `scheduled_exports` row (only the cron reads it); `recipients` is stored but no delivery code was found | missing | `services/analytics-service/src/modules/exports/scheduled-cron.ts`, `migrations/0013_scheduled_exports.sql` |
| Scheduled-export format CHECK allows only csv/json | partial | `migrations/0013_scheduled_exports.sql` |
| Metric registry covers only `fact_events` (count, sum, avg, min, max of amount); no cross-fact joins beyond self-join patterns, no per-domain measures | partial | `services/analytics-service/src/modules/registry/registry.ts` |
| Only 11 inbound events from six domains; HRMS, estab, works, CRM, inventory and others are not consumed | missing | `services/analytics-service/src/topics.ts` |
| Runbook lists inbound `finance.payment.released` and `grants.release.processed`, which differ from code (`finance.payment.made`, `grant.disbursement.completed`); runbook appears stale | doc drift | `docs/runbooks/analytics.md`, `services/analytics-service/src/topics.ts` |
| SSE bus is in-process; multi-instance fan-out is not supported (code comment says Redis pub/sub in production) | partial | `services/analytics-service/src/modules/stream/routes.ts` |
| Activation funnel read for an office has no role gate beyond authentication | by design, verify | `services/analytics-service/src/modules/activation/routes.ts` |
| Per-module role filtering of AI insights awaits an owner decision | open | `docs/gap-ledger/analytics.md` (GAP-ANALYTICS-AI-INSIGHTS-01) |
| `analytics/query` role set excludes `analytics_viewer` and `report_admin`, unlike the canonical reader set | inconsistency | `services/analytics-service/src/modules/analytics-query/routes.ts` |
| ML-insights hub is web-side; no ML endpoints found in analytics-service source | out of this service | `docs/gap-ledger/analytics.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No governing analytics BRD located; requirements derived from code | Product owner | open |
| 2 | Alerts and Grafana dashboards named in the runbook exist | SRE | open |
| 3 | Whether report-service is part of the Analytics domain or its own FRS | Analytics domain owner | open |
| 4 | Whether the `emitDashboardUpdate` caller lives elsewhere (grep of analytics-service src found none) | Analytics engineer | open |
| 5 | Segment applicability (no segment switch found) | Product owner | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft grounded in analytics-service source |
