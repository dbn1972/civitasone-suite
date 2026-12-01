---
title: "Reporting Functional Requirements Specification"
doc_type: frs
status: draft
owner: Reporting domain
segments: []   # segment-agnostic: no segment switch found in report-service
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - services/report-service/src/app.ts
  - services/report-service/src/worker.ts
  - services/report-service/src/topics.ts
  - services/report-service/src/shared/roles.ts
  - services/report-service/src/shared/context.ts
  - services/report-service/src/shared/download.ts
  - services/report-service/src/shared/mask.ts
  - services/report-service/src/shared/watermark.ts
  - services/report-service/src/shared/report-html.ts
  - services/report-service/src/modules/jobs/routes.ts
  - services/report-service/src/modules/jobs/commands.ts
  - services/report-service/src/modules/jobs/consumer.ts
  - services/report-service/src/modules/jobs/schema.ts
  - services/report-service/src/modules/jobs/validators.ts
  - services/report-service/src/modules/render/consumer.ts
  - services/report-service/src/modules/templates/routes.ts
  - services/report-service/src/modules/templates/consumer.ts
  - services/report-service/src/modules/templates/domain.ts
  - services/report-service/src/modules/templates/validators.ts
  - services/report-service/src/modules/templates/execute.ts
  - services/report-service/src/modules/templates/formula-engine.ts
  - services/report-service/src/modules/scheduled/routes.ts
  - services/report-service/src/modules/scheduled/commands.ts
  - services/report-service/src/modules/scheduled/consumer.ts
  - services/report-service/src/modules/scheduled/cron.ts
  - services/report-service/src/modules/scheduled/domain.ts
  - services/report-service/src/modules/scheduled/validators.ts
  - services/report-service/src/modules/kpis/queries.ts
  - services/report-service/src/modules/mis/queries.ts
  - services/report-service/src/modules/dashboard/routes.ts
  - services/report-service/migrations/0003_kpis.sql
  - services/report-service/migrations/0012_report_templates.sql
  - services/report-service/migrations/0013_scheduled_reports.sql
  - services/report-service/migrations/0021_jobs_status_check_validate.sql
  - docs/runbooks/report.md
  - docs/gap-ledger/reports.md
  - docs/specs/analytics/FRS.md
---

# Reporting Functional Requirements Specification

## Purpose

This document specifies what `report-service` does today: report jobs, report templates, scheduled reports, export formats, download and share, and the KPI and MIS read views. It is written for product owners, developers and QA. Behaviour claims cite code. Where a capability is accepted by the API but not really produced, it is listed under Gaps and not described as working.

## Scope

In scope: the `report-service` HTTP API and its worker (`services/report-service/src/app.ts`, `worker.ts`), the `reports` Postgres schema, and the web hub at `apps/web/src/app/(app)/reports`.

Out of scope: analytics fact ingestion, the query engine, saved queries and dashboards (see [Analytics FRS](../analytics/FRS.md)); the rendering library itself (`@civitasone/render`); the notification-service email path.

### Report versus analytics boundary

| Concern | report-service (this FRS) | analytics-service |
|---|---|---|
| Unit of work | A report job producing a downloadable file (pdf, xlsx, csv, html), from an ad-hoc job, a template or a schedule | A query over fact events, saved queries, dashboards, saved metrics |
| "Dashboard" | `GET /v1/reports/dashboards` is a read of the `reports.kpis` table, not a configurable dashboard | Dashboards with widgets and sharing |
| "KPI" | Rows in `reports.kpis` (name, target, current, trend) read via `/v1/reports/kpis` | KPI endpoints over analytics facts |
| Exports and schedules | Report jobs and `reports.scheduled_reports` | Its own exports and scheduled exports |
| Data origin | Template data sources are named in a catalog (`DATA_SOURCE_CATALOG`), one of which is `analytics.fact_events` | Owns `fact_events` |

The two services have separate databases, role vocabularies and schedulers. The analytics FRS lists report-service as adjacent only (`docs/specs/analytics/FRS.md:57`) and raises the ownership question as open (`docs/specs/analytics/FRS.md:291`). This FRS answers it for now: Reporting is its own domain with its own spec. Whether the two should merge or share a scheduler is not decided here.

## Module overview

`report-service` is a Fastify API plus a queue worker. HTTP routes only validate and publish commands (HTTP 202); the worker is the only writer to Postgres (`services/report-service/src/modules/jobs/consumer.ts:2`). Four modules register routes (`services/report-service/src/app.ts`): jobs, dashboard, scheduled, templates. The worker registers job, render, scheduled and template consumers and an env-gated scheduler cron (`services/report-service/src/worker.ts`). The runbook describes the intended role: "report generation engine" with PDF/Excel/CSV output and scheduled delivery (`docs/runbooks/report.md:5`). Section Gaps records where the code falls short of that description.

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `report_viewer` | List and read jobs, scheduled reports, KPIs, MIS, dashboards; download own jobs | Create or share jobs; create, change or run schedules; use template routes | `services/report-service/src/shared/roles.ts` |
| `report_user` | Everything a viewer can, plus create and share jobs, create, update, disable and run own scheduled reports; use template routes | See other users' jobs or schedules; export unmasked PII | `services/report-service/src/shared/roles.ts`, `modules/templates/routes.ts` |
| `report_admin` | Tenant-wide visibility of jobs and schedules; the only role allowed to export PII unmasked (with a reason) | none found | `services/report-service/src/shared/roles.ts` |
| `finance_admin`, `admin`, `tenant_admin`, `super_admin` | Tenant-wide read and write on jobs and schedules | Unmasked PII export (only `report_admin`). Of these, template routes accept only `tenant_admin` and `super_admin` | `services/report-service/src/shared/roles.ts`, `modules/templates/routes.ts` |
| Cron system actor | Dispatches due scheduled reports as a fixed system UUID | n/a | `services/report-service/src/modules/scheduled/cron.ts` |

Non-admins see only rows they created; another user's id returns 404, not 403, so existence is not disclosed (`modules/jobs/routes.ts` `assertJobAccess`, `modules/scheduled/routes.ts` `loadAccessible`).

## Functional behaviours

### FR-REPORT-001: Create an ad-hoc report job

- **Trigger / precondition:** `POST /v1/reports/jobs` by a role in `REPORT_JOB_WRITE_ROLES`.
- **Main flow:**
  1. The route validates `name` (1-200), optional `reportType`, optional `parameters` (at most 20 string pairs), and returns 202 with the new job id.
  2. The command is published and a projection is written to cache.
  3. The worker inserts the job (status `queued`, `requested_by` = authenticated actor), emits `reports.job.created` and an audit event, and enqueues a render command through the outbox in the same transaction.
- **Alternate / error flows:** 400 on validation failure; 403 for a role outside the write set; `unmaskPii` without `unmaskReason` (min 10 chars) fails validation; `unmaskPii` by a non-`report_admin` is 403.
- **Postcondition:** a job exists and a render is triggered. The job is created with format pdf: `createJob` hard-codes `format: "pdf"` and the request body has no format field.
- **Source (path):** `modules/jobs/routes.ts`, `modules/jobs/commands.ts`, `modules/jobs/consumer.ts`, `modules/jobs/validators.ts`

### FR-REPORT-002: Render and store a report

- **Trigger / precondition:** a `reports.job.render` command from a job, a template execution, or a schedule.
- **Main flow:**
  1. Mark the job `processing`.
  2. Mask PII columns unless a valid unmask grant is present (BRL-REPORT-005).
  3. Render by format: pdf via `renderPdf` (optional watermark), xlsx via `renderXlsx` (watermark prepended to the title), csv via `renderCsv` (watermark as a `# ` comment line), html as the sandboxed HTML.
  4. Upload to object storage at `reports/{tenantId}/{jobId}.{ext}`.
  5. Set the job `completed`, store the key as `download_url`, `row_count`, a preview of at most 200 rows, and emit `reports.job.completed`.
- **Alternate / error flows:** any thrown error marks the job `failed` and invalidates cache; no failure event is published and no reason is stored (Gaps G-REPORT-06).
- **Postcondition:** a stored file and a completed job row.
- **Source (path):** `modules/render/consumer.ts`, `shared/download.ts`

### FR-REPORT-003: List and read report jobs

- **Trigger / precondition:** `GET /v1/reports`, `/v1/reports/jobs`, `/v1/reports/report-jobs`, `/v1/reports/report-jobs/:id`, `/v1/reports/jobs/:id` by a read role.
- **Main flow:** non-admins get only their own jobs; admins get the tenant. The screen-contract endpoints map DB status `processing` to `running` and unknown formats to `pdf`. Detail returns parameters, result columns and up to 200 preview rows. `meta.total` on `/v1/reports` is a true count.
- **Alternate / error flows:** 404 for a missing or another user's job.
- **Postcondition:** none (read only).
- **Source (path):** `modules/jobs/routes.ts`

### FR-REPORT-004: Download a completed report

- **Trigger / precondition:** `GET /v1/reports/jobs/:id/download`.
- **Main flow:**
  1. Check ownership; require status `completed`.
  2. Mint a fresh presigned URL that expires in 15 minutes from the deterministic key.
  3. Publish an audit event, then 302 redirect.
- **Alternate / error flows:** 409 `NOT_READY` if not completed; 404 if not accessible. Job payloads never expose the storage URL, only this route path.
- **Postcondition:** an audit record per hand-out.
- **Source (path):** `modules/jobs/routes.ts`, `shared/download.ts`

### FR-REPORT-005: Manage report templates

- **Trigger / precondition:** `POST/GET/PATCH/DELETE /v1/reports/templates[/:id]` by `report_user`, `report_admin`, `super_admin` or `tenant_admin`.
- **Main flow:** create validates the data source against the catalog and the limits in BRL-REPORT-001 to 003, then publishes a command (202). Update uses optimistic locking on `version`. Delete is a soft delete. All writes happen in the worker and emit template events and an audit event.
- **Alternate / error flows:** 404 for archived or missing templates; a version mismatch makes the update a silent no-op (no event is emitted and the 202 has already been returned).
- **Postcondition:** a template row in `reports.report_templates`.
- **Source (path):** `modules/templates/routes.ts`, `modules/templates/consumer.ts`, `modules/templates/commands.ts`

### FR-REPORT-006: Execute a template

- **Trigger / precondition:** `POST /v1/reports/templates/:id/execute` with optional parameters and an output format of pdf, xlsx or csv.
- **Main flow:** the worker creates a job named after the template (`report_type` is the data source id) and enqueues a render command carrying the template watermark and PII columns. Returns 202 with a job id.
- **Alternate / error flows:** a template archived between the route check and the worker is logged and skipped; no job is created.
- **Postcondition:** a queued job. The rendered content is a placeholder, not template data (Gaps G-REPORT-01).
- **Source (path):** `modules/templates/consumer.ts`, `shared/report-html.ts`

### FR-REPORT-007: Schedule a report

- **Trigger / precondition:** `POST /v1/reports/scheduled` with `templateId`, `cadence` (hourly, daily, weekly, monthly), 1-20 recipient emails, format pdf, xlsx or csv.
- **Main flow:** the route computes `nextRunAt` from now and cadence and publishes a command; the worker inserts the row, emits `reports.scheduled.created` and an audit event. `PATCH` (optimistic lock), `DELETE` (disable) and `GET` list and detail follow the same pattern.
- **Alternate / error flows:** 404 for another user's schedule. Lists show only enabled schedules.
- **Postcondition:** an enabled schedule.
- **Source (path):** `modules/scheduled/routes.ts`, `modules/scheduled/commands.ts`, `modules/scheduled/consumer.ts`

### FR-REPORT-008: Run a schedule manually

- **Trigger / precondition:** `POST /v1/reports/scheduled/:id/run`.
- **Main flow:** the route generates a job id and publishes `reports.scheduled.run`. The worker stamps `last_run_at`, emits `reports.scheduled.generated`, and enqueues a render command with `templateId`, `format` and `scheduledReportId` through the outbox.
- **Postcondition:** a render command is issued. It carries no `templateHtml`, rows or columns, and no job row is inserted for that job id (Gaps G-REPORT-03).
- **Source (path):** `modules/scheduled/commands.ts`, `modules/scheduled/consumer.ts`

### FR-REPORT-009: Run due schedules (cron)

- **Trigger / precondition:** `REPORT_SCHEDULER_ENABLED=true`; ticks every 60 seconds by default.
- **Main flow:**
  1. Read up to 100 due enabled schedules across tenants through the BYPASSRLS scanner pool.
  2. Claim each with a compare-and-set that pushes `next_run_at` out by a 15-minute lease.
  3. Publish a render command, then publish one `NOTIFICATION_SEND` email event per recipient with up to 3 attempts and 1, 2, 4 second backoff.
  4. Set `last_run_at` and the next `next_run_at` by cadence.
- **Alternate / error flows:** a failed dispatch is logged and the lease expires, so the report is retried; overlapping ticks in one process are skipped.
- **Postcondition:** notification events are queued. The email carries only report name, format and job id, not the file or a link (Gaps G-REPORT-03).
- **Source (path):** `modules/scheduled/cron.ts`, `modules/scheduled/domain.ts`, `shared/scanner-db.ts`

### FR-REPORT-010: Share a completed report

- **Trigger / precondition:** `POST /v1/reports/jobs/:id/share` with 1-50 recipient emails and an optional message of at most 500 chars.
- **Main flow:** requires a completed owned job, mints a 15-minute link and publishes `reports.job.share` (202).
- **Alternate / error flows:** 409 if the job is not completed.
- **Postcondition:** a command is published. No consumer subscribes to it (Gaps G-REPORT-04).
- **Source (path):** `modules/jobs/routes.ts`, `modules/jobs/commands.ts`

### FR-REPORT-011: KPI, MIS and dashboard views

- **Trigger / precondition:** `GET /v1/reports/kpis`, `/mis`, `/dashboards`, `/executive-summary` by a read role.
- **Main flow:** reads rows of `reports.kpis` through a 60-second cache; computes `achievementPct = current / target`; MIS groups KPIs by module; dashboards list KPI items with trend direction; executive summary returns the first 5 of up to 10. No period-over-period change is invented: `change` and `changePct` are omitted.
- **Postcondition:** none (read only).
- **Source (path):** `modules/kpis/queries.ts`, `modules/mis/queries.ts`, `modules/dashboard/routes.ts`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-REPORT-001 | A template has at most 20 filters, 4 groups and 20 parameters. | `modules/templates/domain.ts` |
| BRL-REPORT-002 | A tenant has at most 50 templates. | `modules/templates/domain.ts` |
| BRL-REPORT-003 | A template data source must be in the whitelisted catalog of 32 sources. | `modules/templates/domain.ts` |
| BRL-REPORT-004 | A schedule has 1-20 recipients; cadence is hourly, daily, weekly or monthly; monthly clamps to the last day of the next month. | `modules/scheduled/domain.ts`, `modules/scheduled/validators.ts` |
| BRL-REPORT-005 | PII columns are masked by default (first 2 chars, `***`, last char; shorter values `***`). Unmasked export needs a `report_admin`, a reason of 10+ chars, and a grant naming the same actor. It is audited (`pii_unmask_requested`, `export_unmasked`). | `shared/mask.ts`, `shared/roles.ts`, `modules/render/consumer.ts`, `modules/jobs/validators.ts` |
| BRL-REPORT-006 | Download links expire in 15 minutes; no presigned URL is stored; every download is audited. | `shared/download.ts`, `modules/jobs/routes.ts` |
| BRL-REPORT-007 | Non-admins act only on rows they created; legacy rows with null `requested_by` are admin-only. | `shared/roles.ts` |
| BRL-REPORT-008 | Job statuses are queued, processing, completed, failed. | `modules/render/consumer.ts`, `migrations/0021_jobs_status_check_validate.sql` |
| BRL-REPORT-009 | Render HTML is sandboxed with a CSP that allows no network, no script and no file loads; interpolated values are HTML-escaped. | `shared/report-html.ts` |
| BRL-REPORT-010 | Formula expressions are at most 500 chars and at most 20 per template; output types number, percentage, currency. | `modules/templates/validators.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `reports.jobs` | id, tenant_id, name, report_type, status, format, row_count, requested_by, download_url (stores the object key), parameters, result_columns, result_rows | RLS tenant isolation | `modules/jobs/schema.ts` |
| `reports.report_templates` | name, data_source_id, filters, groups, aggregations, parameters, formulas, chart_config, output_format, status (active, draft, archived), watermark, pii_columns, version | Optimistic locking; soft delete | `migrations/0012_report_templates.sql`, `migrations/0016_template_formulas_chart_config.sql`, `migrations/0019_template_watermark_pii.sql` |
| `reports.scheduled_reports` | template_id, cadence, recipients, format, enabled, last_run_at, next_run_at, version | Partial index on due, enabled rows | `migrations/0013_scheduled_reports.sql` |
| `reports.kpis` | kpi_name, module, target_value, current_value, unit, period, trend, status | Read only from the API | `migrations/0003_kpis.sql` |
| Commands | `reports.job.create`, `.share`, `.render`; `reports.template.create/update/delete/execute`; `reports.scheduled.create/update/disable/run/generate` | | `topics.ts` |
| Events | `reports.job.created/completed/failed`; `reports.template.created/updated/deleted/executed`; `reports.scheduled.created/updated/disabled/generated/delivered/failed` | Published through the transactional outbox | `topics.ts` |
| Used from other services | `audit.event.record` (audit); `NOTIFICATION_SEND` (notification-service) | | `modules/render/consumer.ts`, `modules/scheduled/cron.ts` |

Job state transitions: `queued` to `processing` to `completed` or `failed` (`modules/render/consumer.ts`).

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| POST | `/v1/reports/jobs` | Create job | write roles | `modules/jobs/routes.ts` |
| GET | `/v1/reports`, `/v1/reports/jobs` | List jobs | read roles | `modules/jobs/routes.ts` |
| GET | `/v1/reports/report-jobs`, `/v1/reports/report-jobs/:id` | Screen-contract list and detail | read roles | `modules/jobs/routes.ts` |
| GET | `/v1/reports/jobs/:id` | Job by id | read roles | `modules/jobs/routes.ts` |
| POST | `/v1/reports/jobs/:id/share` | Share link by email | write roles | `modules/jobs/routes.ts` |
| GET | `/v1/reports/jobs/:id/download` | 302 to a 15-minute link | read roles | `modules/jobs/routes.ts` |
| GET | `/v1/reports/kpis`, `/v1/reports/mis` | KPI and MIS views | read roles | `modules/jobs/routes.ts` |
| GET | `/v1/reports/dashboards`, `/v1/reports/executive-summary` | KPI dashboard and summary | read roles | `modules/dashboard/routes.ts` |
| POST, GET, GET, PATCH, DELETE | `/v1/reports/templates`, `/v1/reports/templates/:id` | Template CRUD (delete is soft) | report_user, report_admin, tenant_admin, super_admin | `modules/templates/routes.ts` |
| POST | `/v1/reports/templates/:id/execute` | Run template | same | `modules/templates/routes.ts` |
| POST, GET, GET, PATCH, DELETE | `/v1/reports/scheduled`, `/v1/reports/scheduled/:id` | Schedule CRUD (delete disables) | read or write roles | `modules/scheduled/routes.ts` |
| POST | `/v1/reports/scheduled/:id/run` | Manual run | write roles | `modules/scheduled/routes.ts` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-REPORT-001 | performance | Report generation p95 under 30 seconds and 99.5% availability are stated in the runbook (`docs/runbooks/report.md:3`); the scheduled generation timeout constant is 120 seconds (`modules/scheduled/domain.ts`). Nothing in code enforces the 30-second target. | Not verified; ⚠ ASSUMPTION — verify metrics exist |
| NFR-REPORT-002 | security | Per-user rate limit of 300 requests per minute keyed by actor; request body cap 1 MiB (`app.ts`). | Route tests; ⚠ ASSUMPTION — verify |
| NFR-REPORT-003 | security | Tenant isolation through RLS with the tenant set per request and per queue message; the worker role is NOBYPASSRLS, and only the cron discovery read uses the scanner pool (`app.ts`, `shared/tenant-queue.ts`, `shared/scanner-db.ts`, `migrations/0014_report_scanner_role.sql`). | Integration tests |
| NFR-REPORT-004 | audit | Every mutation, download and PII export emits `audit.event.record` (`modules/*/consumer.ts`, `modules/jobs/routes.ts`). | `tests/gap-reports-list-04-download.test.ts` |
| NFR-REPORT-005 | availability | Commands are idempotent through an inbox (`markProcessed`); render triggers from jobs, templates and manual runs go through the outbox. Outbox purge runs hourly for published rows older than 7 days (`shared/outbox.ts`, `worker.ts`). | `tests/consumers.test.ts` |
| NFR-REPORT-006 | accessibility, i18n | Not assessed for exported files. ⚠ ASSUMPTION — verify | n/a |
| NFR-REPORT-007 | retention | The runbook says rendered outputs should be deleted after a retention period; no retention code exists in the service (Gaps G-REPORT-11). | n/a |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept, psu, section8, msme, education | No segment switch found in `services/report-service`. The template data-source catalog is the same for all tenants. | no |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-REPORT-001 | Given a `report_user`, when they POST a job, then the response is 202 with an id and the job later appears in their list with status queued, running or completed | FR-REPORT-001, FR-REPORT-003 |
| AC-REPORT-002 | Given a `report_viewer`, when they POST a job, then the response is 403 | FR-REPORT-001 |
| AC-REPORT-003 | Given two `report_user` accounts in one tenant, when one requests the other's job id, then the response is 404 | FR-REPORT-003 |
| AC-REPORT-004 | Given a render command for csv with PII columns and no grant, when it completes, then PII cells are masked and the audit action is `export` | FR-REPORT-002 |
| AC-REPORT-005 | Given a `report_user` sending `unmaskPii`, when the request is made, then it is 403; given a `report_admin` without a reason, then it is 400 | FR-REPORT-001 |
| AC-REPORT-006 | Given a completed job, when the owner downloads it, then the response is a 302 to a link valid for 15 minutes and an audit event is published; given a queued job, then 409 | FR-REPORT-004 |
| AC-REPORT-007 | Given a template with a source outside the catalog or 21 filters, when created, then it is rejected | FR-REPORT-005 |
| AC-REPORT-008 | Given a stale `version` on a template PATCH, when processed, then the template is unchanged | FR-REPORT-005 |
| AC-REPORT-009 | Given two cron ticks racing on one due schedule, when both run, then only one dispatches | FR-REPORT-009 |
| AC-REPORT-010 | Given a monthly schedule created on 31 January, when next run is computed, then it is 28 or 29 February | FR-REPORT-007 |
| AC-REPORT-011 | Given a template execution, when rendering completes, then the output contains the template's data rows (not yet met, see G-REPORT-01) | FR-REPORT-006 |

Existing automated tests that touch these areas are in `services/report-service/tests/` (for example `cron-claim.integration.test.ts`, `formula-engine.test.ts`, `uat-d-reports-pii-export-routes.test.ts`). Their pass state was not run for this document.

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| G-REPORT-01: Generated reports carry no real data. Job and template renders use a placeholder HTML (title, type or data source, timestamp). Nothing in the service fetches rows from the data-source catalog (no HTTP client or DB read of other domains); the render payload for a job or template has no `rows` or `columns`, so xlsx and csv output are empty and pdf is a title page. | stub | `shared/report-html.ts`, `modules/templates/consumer.ts`, `modules/jobs/consumer.ts` |
| G-REPORT-02: Formula engine and chart config are defined, validated and tested but not wired. `executeWithFormulas` has no caller outside tests. Template filters, groups and aggregations are stored but never applied. | partial | `modules/templates/execute.ts`, `modules/templates/formula-engine.ts` |
| G-REPORT-03: Scheduled path is incomplete. Cron and manual-run render commands carry only `templateId` and format, with no HTML. For pdf and html the render consumer would throw on the missing `templateHtml`; for xlsx and csv it would write an empty file. No job row is inserted for the schedule's job id, so status updates match zero rows. Cron emails recipients immediately after publishing the render command, with report name, format and job id only, and no link or attachment. Events `reports.scheduled.delivered` and `.failed` are declared but not published by the service; a recipient failure is only logged. ⚠ ASSUMPTION — verify by running a schedule end to end on a non-production stack. | stub / broken | `modules/scheduled/cron.ts`, `modules/scheduled/consumer.ts`, `modules/render/consumer.ts`, `topics.ts` |
| G-REPORT-04: Share has no consumer. `reports.job.share` is published; nothing subscribes (the worker registers job, render, scheduled and template consumers only), so no email is sent after the 202. | missing | `modules/jobs/commands.ts`, `worker.ts` |
| G-REPORT-05: Export formats. Create-job has no format input (always pdf). Templates and schedules accept pdf, xlsx, csv; html is reachable only through an internal payload. In a real PDF the watermark is appended as comment metadata, not drawn on the page. The runbook mentions DSC signing; none is called in this service. | partial | `modules/jobs/commands.ts`, `shared/watermark.ts`, `docs/runbooks/report.md:5` |
| G-REPORT-06: `reports.job.failed` is declared and never published. Failed jobs store no error reason, and there is no retry. | partial | `topics.ts`, `modules/render/consumer.ts` |
| G-REPORT-07: No KPI writer. `reports.kpis` has no insert path in the service or API, so KPI, MIS and dashboard views show data only if rows are seeded. Nothing feeds the table from analytics. | missing | `modules/kpis/repo.ts`, `migrations/0003_kpis.sql` |
| G-REPORT-08: Template list `meta.total` is the page length, not a count, and the list has no ownership scoping (scheduled and job lists were fixed to use counts). | partial | `modules/templates/routes.ts` |
| G-REPORT-09: A template update with a stale version returns 202 and silently does nothing; the caller cannot learn of the conflict. | partial | `modules/templates/consumer.ts` |
| G-REPORT-10: Role vocabularies differ: template routes use a local list that excludes `report_viewer`, `finance_admin` and `admin`, unlike the shared sets. | partial | `modules/templates/routes.ts`, `shared/roles.ts` |
| G-REPORT-11: Runbook claims not found in code: Redis rate limiting for on-demand generation beyond the global 300 per minute, report retention and S3 lifecycle, a 60-second generation timeout alert, template versioning for rollback, DSC signing, webhook delivery. | missing | `docs/runbooks/report.md` |
| G-REPORT-12: Ad-hoc `watermarkText` on download is appended as a query parameter to the storage link only; the stored file is not re-rendered. | stub | `modules/jobs/routes.ts` |
| G-REPORT-13: The schedule `run` route returns 202 without checking the schedule is enabled. ⚠ ASSUMPTION — verify. | partial | `modules/scheduled/commands.ts` |
| Gap ledger: all 38 items in the reports gap ledger are ticked closed; they concern the web screens, not the backend gaps above. | closed | `docs/gap-ledger/reports.md` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Whether Reporting and Analytics remain separate services with separate schedulers, or share a scheduler. | Reporting and Analytics domain owners | open |
| 2 | Where template data should come from (gateway read APIs per the runbook, or analytics facts). The code has neither. | Reporting domain | open |
| 3 | Scheduled-report behaviour (G-REPORT-03) is derived by reading code; it was not run. | QA lead | open |
| 4 | Accessibility and language needs for exported files (NFR-REPORT-006). | Reporting domain | open |
| 5 | Whether the 30-second p95 and 99.5% targets are measured anywhere. | SRE | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1 | 2026-12-01 | Documentation writer | Initial draft from `services/report-service` on main |
