---
title: "Incident Response and On-Call Runbook"
doc_type: how-to
status: draft
owner: SRE Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/operations/DR-BCP-PLAN.md (sections 1, 6, 7)
  - docs/operations/OPERATIONS-GUIDE.md (sections 3, 4, 8)
  - docs/operations/SLO-SLI-RUNBOOKS.md (sections 3, 4, 5)
  - docs/OPERATIONS_DASHBOARD_RUNBOOK.md (Required External Alerts)
  - docs/SECURITY.md:58, docs/SECURITY.md:64-65
  - docs/COMPLIANCE.md (section 3)
  - infra/observability/alert.rules.yml
  - infra/observability/alertmanager.yml
  - scripts/ops/notify-alert-channel.mjs
  - docs/runbooks/README.md
---

# Incident Response and On-Call Runbook

## Purpose

This is the incident-response (IR) and on-call layer for CivitasOne. It tells the person holding the pager how to classify, run, close and learn from an incident, and when a security incident starts the CERT-In reporting clock. It sits above, and does not repeat, the recovery procedures in `docs/operations/DR-BCP-PLAN.md` and the per-service runbooks in `docs/runbooks/`. Readers: on-call engineers, SRE lead, incident commanders, security lead.

## Scope

In: severity, rotation model, detection, lifecycle, security branch, comms, postmortem, runbook index. Out: host or database restore steps (`docs/operations/DR-BCP-PLAN.md` section 6), deploy procedure (`docs/DEPLOYMENT.md` A.2), SLO definitions (`docs/operations/SLO-SLI-RUNBOOKS.md`).

## Read this first: what exists and what does not

The pilot is one EC2 host running PM2 processes with Postgres, PgBouncer, Redis, Keycloak and LocalStack in Docker. It has no high availability and no standby (`docs/operations/DR-BCP-PLAN.md` section 1, gap DR-1). Be honest about on-call tooling:

| Capability | State | Evidence |
|---|---|---|
| Prometheus alert rules (DLQ, queue age, latency, tenant rate, errors, outbox, publish) | Defined in the repo | `infra/observability/alert.rules.yml` |
| Alertmanager routing: `severity: critical` to `pagerduty-critical`, `severity: warning` to `ops-email` | Defined in the repo | `infra/observability/alertmanager.yml` lines 24-65 |
| Alertmanager, PagerDuty and email receivers actually running and paging a human on the pilot host | ⚠ ASSUMPTION — verify. Not inspected; treat as proposed until a test page is acknowledged | n/a |
| External uptime monitors (web, gateway, admin, `*-worker` PM2 state, queue, outbox backlog) | Required by `docs/OPERATIONS_DASHBOARD_RUNBOOK.md` ("Required External Alerts"); installation not evidenced. ⚠ ASSUMPTION — verify | n/a |
| Failure notification of the DR drill to Slack or Alertmanager | Script exists | `scripts/ops/notify-alert-channel.mjs` (needs `ALERTMANAGER_SLACK_WEBHOOK` or `ALERTMANAGER_URL`; exits non-zero if neither is set) |
| On-call rotation, schedule tool, escalation phone tree, status page, incident channel | **Proposed in this document only.** Nothing in the repo implements them | this doc |
| Scheduler job-run monitoring | Known instrumentation gap (no shared `job_runs` table) | `docs/OPERATIONS_DASHBOARD_RUNBOOK.md` "Current Instrumentation Gap" |

Practical consequence: until the proposed items are installed and test-paged, detection on the pilot is partly manual (daily `pm2 status`, `/ready` checks, DLQ depth; `docs/operations/OPERATIONS-GUIDE.md` section 7). Closing this gap is items IR-1 to IR-4 in the assumptions table.

## 1. Severity classification

Severity is decided by customer impact, using the levels in `docs/operations/SLO-SLI-RUNBOOKS.md` section 4 (degraded, partial outage, full outage, tenant-specific incident, backlog incident). The per-service runbooks label failure modes P0, P1, P2 (`docs/runbooks/gateway.md`, `docs/runbooks/audit.md`); this document maps Sev1 to P0, Sev2 to P1, Sev3 to P2. Sev4 has no runbook label.

Time targets below are ⚠ ASSUMPTION — proposed; the repo defines only the runbook "time to act" values (for example under 2 min for a gateway outage, under 10 min for audit DLQ) and the platform RTO of 4 h.

| Sev | Definition (from SLO doc section 4) | Examples from this repo | Acknowledge | Proposed response |
|---|---|---|---|---|
| Sev1 | Full outage, or confirmed security or data-integrity breach | Gateway down (`probe_success{job="gateway"} == 0`, `docs/runbooks/gateway.md`); identity down so no logins; queue bus down so no writes processed; host or database loss (DR plan section 6); suspected exfiltration or key compromise | 5 min | Page immediately, incident commander (IC) named, comms every 30 min |
| Sev2 | Partial outage or backlog incident | One Tier-1 service down (finance, estab, workflow, hrms, payroll, audit); `DlqDepthCritical` (above 50 messages); `QueueConsumerCritical` (oldest message above 3600 s); `AuditPublishNoSubscribers` (audit events being dropped, compliance gap forming); `AuthP95LatencyHigh` sustained | 15 min | Page, comms every 60 min |
| Sev3 | Degraded: p95 latency 2x target, queue lag 60 s to 5 min, one non-critical (Tier-2) service erroring, single-tenant noisy neighbour | `HttpP95LatencyHigh`; `QueueConsumerStalled` (above 900 s); `DlqDepthHigh`; `TenantRequestRateHigh` and `TenantRequestRateCritical`; `OutboxRelayFailing`; `ConsumerErrorsHigh` | Next business hour | Ticket, warning email, fix in hours |
| Sev4 | No user impact; hygiene | `CapturedErrorsAppearing`, `DlqMessagesAppearing`, `PublishNoSubscribers` on a non-audit topic with no visible impact; one worker restart | Next business day | Ticket |

Escalation rules: raise one level if impact spreads to a second tenant or a Tier-0 service. Any tenant data exposure, auth bypass or tenant-isolation anomaly is Sev1 and also opens the security branch (section 5). Do not downgrade without IC agreement. Note that the repo's own rule files label some of these alerts differently (for example `DlqDepthHigh` is `severity: warning`, `DlqDepthCritical` is `severity: critical`); Alertmanager severity decides who gets paged, the table above decides incident severity.

## 2. On-call rotation (proposed)

⚠ ASSUMPTION — proposed. No rotation exists in the repo. Names are roles; fill in people and numbers in the team's tool, never in this repo.

| Role | Responsibility | Proposed coverage |
|---|---|---|
| Primary on-call | Receives pages, acknowledges, triages, runs mitigation | Weekly rotation, 24x7 for Sev1 and Sev2 |
| Secondary on-call | Takes over if primary does not acknowledge in 10 min; second pair of hands | Weekly rotation, offset one person |
| Incident commander (IC) | Owns the incident, assigns roles, decides severity and comms. Primary by default; hands to SRE Lead on Sev1 | Per incident |
| Ops/comms lead | Writes updates to tenants and stakeholders | Per Sev1/Sev2 |
| Security lead | Owns the security branch and the CERT-In decision (section 5) | On call for security events; ⚠ ASSUMPTION — role not yet staffed |
| Engineering owner of the service | Called by the IC for code-level fixes | From the runbook "Owner/escalation" field; the standard path is "SRE to CTO" (`docs/runbooks/gateway.md` line 5) |

Rules: one handover note per shift change (open incidents, silenced alerts, pending deploys); follow the deploy hazards in `docs/operations/OPERATIONS-GUIDE.md` section 3 at all times; test-page the rotation monthly.

## 3. Detection sources

| Source | What it tells you | Where |
|---|---|---|
| Prometheus alert rules | `DlqAnyMessage`, `DlqDepthHigh`, `DlqDepthCritical`, `QueueConsumerStalled`, `QueueConsumerCritical`, `HttpP95LatencyHigh`, `AuthP95LatencyHigh`, `TenantRequestRateHigh`, `TenantRequestRateCritical`, `CapturedErrorsAppearing`, `ConsumerErrorsHigh`, `OutboxRelayFailing`, `AuditPublishNoSubscribers`, `PublishNoSubscribers`, `DlqMessagesAppearing` | `infra/observability/alert.rules.yml` |
| SLO burn-rate and heartbeat triggers | Page when availability burn is above 2% of the 30-day budget in 1 h; page if `consumerHeartbeatCheck` is stale above 2x poll window; warn at DLQ depth 1 or more (Tier 0/1), 10 or more (Tier 2) | `docs/operations/SLO-SLI-RUNBOOKS.md` section 3 |
| Service health endpoints | `/health`, `/ready` (503 on DB, Redis or SQS failure), `/metrics` (needs `METRICS_TOKEN` or internal IP) | `docs/operations/OPERATIONS-GUIDE.md` section 2 |
| Ops routes | Heartbeat, DLQ and error counts per service via `/ops/*` | `docs/operations/OPERATIONS-GUIDE.md` section 4; `docs/OPERATIONS_DASHBOARD_RUNBOOK.md` |
| PM2 | Process state; a `*-worker` not `online` | `pm2 status`, `pm2 logs <name>` |
| External monitors | Web, gateway, admin-service, worker, queue, outbox backlog, error spike | `docs/OPERATIONS_DASHBOARD_RUNBOOK.md`; ⚠ ASSUMPTION — installation unverified |
| Audit chain and central logs | Security events; forensic reconstruction | `docs/COMPLIANCE.md` section 3; `docs/runbooks/audit.md` |
| Tenant or user reports | Helpdesk and direct contact | Treat as a detection source; open an incident if the cause is platform-side |
| Daily and weekly checks | `pm2 status`, `/ready` on Tier-0/1, DLQ at zero, backup present; weekly DR drill report | `docs/operations/OPERATIONS-GUIDE.md` section 7; `.github/workflows/dr-drill.yml` |

Warning: the operations dashboard is itself unavailable when the app is down, so it is not a substitute for external alerting (`docs/OPERATIONS_DASHBOARD_RUNBOOK.md`).

## 4. Incident lifecycle

### 4.1 Detect and declare

1. Acknowledge the page or note the report. Record the UTC time (time zero for every clock).
2. Assign severity (section 1). If unsure, pick the higher one.
3. Open an incident record (ticket or doc) with: UTC timeline, severity, IC, affected services and tenants. The DR plan requires an incident log with UTC timestamps (`docs/operations/DR-BCP-PLAN.md` section 7, step 1).
4. Sev1/Sev2: create the incident channel and post the first update (section 6). ⚠ ASSUMPTION — proposed channel tooling.

### 4.2 Triage

1. Check scope from the front: `curl -f http://localhost:<port>/ready` on gateway, identity, queue, then the failing service; `pm2 status`.
2. Check the usual causes first (`docs/operations/OPERATIONS-GUIDE.md` section 8):
   - Service 503 on `/ready` or not responding: service runbook, then `pm2 logs <name>`.
   - 401 spike across services: Keycloak/JWKS reachability and `INTERNAL_SERVICE_SECRET`, often caused by an `--update-env` restart.
   - SSH banner failure or load spike: memory exhaustion from builds or test workers; reduce load first.
   - Start fails with "required ... Refusing to start": missing secret or key file.
3. Ask what changed: recent deploy, migration, key change. Recent change is the most likely cause.
4. Open the service runbook (index in section 8) and follow its Failure Modes table for the matching alert.
5. If the host or database is lost, stop here and switch to `docs/operations/DR-BCP-PLAN.md` section 6.

### 4.3 Mitigate

Prefer the smallest reversible action that restores service; root-cause later.

- Restart only the affected process and its worker by name: `pm2 restart <service> <service>-worker`, then `curl -f http://localhost:<port>/ready`.
- **Never `pm2 restart all --update-env`**, nor `--update-env` on a fleet partial restart; it drops the secret chain and causes platform-wide 401s (`docs/operations/OPERATIONS-GUIDE.md` section 3).
- **Never kill a `next build` midway**; it corrupts `apps/web/.next`.
- Do not build, `pnpm install` or clean Docker on the live checkout while it serves.
- Bad release: redeploy the previous commit, rebuild affected services, restart by name (`docs/DEPLOYMENT.md` 9.1-9.2).
- Schema: migrations are forward-only. Do not auto-roll back; restore from backup only if truly required (`scripts/ops/migrate-rollback.sh`, `scripts/ops/MIGRATION-ROLLBACK.md`).
- DLQ filling: stop the cause first, then redrive per the service runbook; do not purge a Tier-0/1 DLQ without IC approval.
- Never rewrite or alter the audit chain; remediate forward with compensating entries (`docs/COMPLIANCE.md` section 3).

### 4.4 Resolve

1. Confirm recovery with `/ready`, the alert clearing, and the post-change checklist (`docs/DEPLOYMENT.md` 9.4).
2. Watch for at least one full alert evaluation window plus 30 min before declaring resolved. ⚠ ASSUMPTION — proposed hold time.
3. Post the resolution update; record the UTC resolve time, measured impact, data-loss window (measured RPO) and elapsed time (measured RTO), as the DR plan asks.
4. File follow-up tickets for the root cause and close the record.

### 4.5 Postmortem

Required for every Sev1 and Sev2, and any Sev3 that repeated or breached an SLO. Hold within 5 business days (⚠ ASSUMPTION — proposed). Blameless: describe system and process causes, never individuals. Use the template in section 7. Feed results back into the service runbook, `alert.rules.yml`, and the DR gap register where relevant.

## 5. Security-incident branch (CERT-In clock)

Open this branch in parallel with the normal lifecycle whenever there is suspected unauthorised access, data exposure or exfiltration, tenant-isolation failure, auth or JWT bypass, malware, a leaked or compromised key or secret, or tampering with the audit chain. The DR plan flow is: detect, contain, investigate, report, remediate forward (`docs/operations/DR-BCP-PLAN.md` section 7; `docs/COMPLIANCE.md` section 3).

**The 6-hour clock.** The repository states a 6-hour CERT-In incident-reporting obligation: `docs/SECURITY.md:58` ("CERT-In **6-hour incident reporting** automated") and `docs/SECURITY.md:65` (compliance table: "6-hour incident report, 180-day logs, NTP"). `docs/COMPLIANCE.md` section 3 says only "within the mandated window" and does not state the figure.

⚠ ASSUMPTION — pending Legal. No repo document names the primary CERT-In Directions (28 April 2022) or the exact trigger, scope or start of the clock. The 6-hour figure is repo-internal here (`docs/operations/DR-BCP-PLAN.md` section 7, step 4 says the same). Legal must confirm the governing text, which incident types are reportable, the reporting channel, and whether the clock starts at occurrence or at noticing. Until then, use the conservative rule: **treat the moment the incident is first noticed as T0 and file the first report within 6 hours of T0.**

Also note: `docs/SECURITY.md:58` calls CERT-In reporting "automated". ⚠ ASSUMPTION — verify. Nothing inspected shows an automated filing path on the pilot; plan for manual filing and a named owner.

| Step | Action | Target (from T0) | Owner |
|---|---|---|---|
| 1 | Declare Sev1, name an IC and the security lead, write T0 (UTC) in the log | 0 to 15 min | Primary on-call |
| 2 | Contain: isolate the affected service zone; rotate affected secrets by the controlled path (never `--update-env`); revoke sessions or keys; keep the host up unless told otherwise, to preserve evidence | 15 to 60 min | IC |
| 3 | Preserve evidence: logs (retain 180 days per `docs/COMPLIANCE.md` section 3), the audit hash chain (do not alter), host snapshot; record UTC and `correlationId` | in parallel | Security lead |
| 4 | Decide whether reportable: security lead plus Legal. When in doubt, report | by T0 + 3 h (⚠ ASSUMPTION — proposed internal deadline) | Security lead, Legal |
| 5 | File the CERT-In report with what is known; follow with updates | by T0 + 6 h | Security lead |
| 6 | Where personal data is involved, assess DPDP Act 2023 notification. `docs/SECURITY.md:64` records "breach notice ≤72h". ⚠ ASSUMPTION — verify the Rules in force and who the data fiduciary is | per Legal | Security lead, Legal |
| 7 | Notify affected tenants through their nominated contacts | per Legal | Ops/comms lead |
| 8 | Remediate forward; postmortem with a security section; update the threat model | after containment | IC |

Keep the report factual: what is known, what is not, and the time of each. Never wait for a full root cause to report.

If the incident is key loss or key compromise: PII is AES-256-GCM encrypted in the application and a lost key makes the data unrecoverable even from a perfect restore (`docs/operations/DR-BCP-PLAN.md` section 3.2, `docs/operations/OPERATIONS-GUIDE.md` section 6). Rotation without re-encryption breaks old data; involve engineering before rotating.

## 6. Communications and escalation

| Audience | When | Channel | Content |
|---|---|---|---|
| On-call team | Sev1/Sev2 declared | Incident channel (⚠ ASSUMPTION — proposed) | Severity, IC, scope, next update time |
| Engineering owner of the service | Triage cannot resolve in 15 min (Sev1) or 30 min (Sev2) | Phone or page | Alert name, runbook step reached, what was tried |
| SRE Lead, then CTO | Sev1 declared, or any Sev2 over 2 h | Phone | Impact, ETA, decisions needed (path from `docs/runbooks/gateway.md`: SRE to CTO) |
| Affected tenants | Sev1 and visible Sev2 | Tenant nominated contact | Plain-language impact, workaround, next update time. No internal detail, no speculation |
| Legal and security lead | Any security or data-exposure signal | Phone | Facts only; starts section 5 |
| Status page | Sev1/Sev2 | ⚠ ASSUMPTION — proposed; none exists in repo | Same as tenant update |

Update cadence: Sev1 every 30 min, Sev2 every 60 min, even if "no change" (⚠ ASSUMPTION — proposed). Every update states what is affected, what we know, what we are doing, and when the next update comes. Post a final resolved message with the UTC resolve time. Do not post secrets, tenant data or personal data in any channel or ticket.

## 7. Blameless postmortem template

Copy into the incident record. Keep it under two pages.

```markdown
# Postmortem: <short title> (<Sev>, <YYYY-MM-DD>)

Status: draft | reviewed | actions-tracked
Incident commander: <role>   Authors: <roles>   Review date: <date>

## Summary
<2-3 sentences: what broke, who/what was affected, how long.>

## Impact
- Tenants and services affected: <...>
- Duration (UTC): detected <T0>, mitigated <T1>, resolved <T2>
- Data loss window (measured RPO) / recovery time (measured RTO): <...>
- SLO and error-budget effect: <...>
- Security or compliance angle (CERT-In / DPDP reportable? filed at <time>): <...>

## Timeline (UTC)
| Time | Event | Source (alert, log, person-role) |
|---|---|---|

## Detection
<How we found out. Which alert fired, or why none did. Time from onset to page.>

## Root cause and contributing factors
<System, process and tooling causes. No individual blame. Ask "why" repeatedly.>

## What went well / what went badly / where we got lucky
- ...

## Action items
| # | Action | Type (prevent / detect / mitigate) | Owner role | Due | Ticket |
|---|---|---|---|---|---|

## Doc and alert updates
- Service runbook updated: <path>
- Alert rule added or tuned: <alert name>
- DR gap register entry: <DR-n or none>
```

## 8. Index of per-service runbooks

Full index and coverage statement: `docs/runbooks/README.md`. Each has a Failure Modes table with severity, time-to-act and alert. Tier ordering also sets restore order (`docs/operations/DR-BCP-PLAN.md` section 2).

| Tier | Services and runbooks |
|---|---|
| Tier 0 (99.95% SLO) | [gateway](../runbooks/gateway.md), [identity](../runbooks/identity.md), [queue](../runbooks/queue.md) |
| Tier 1 (99.9% SLO) | [finance](../runbooks/finance.md), [estab](../runbooks/estab.md), [workflow](../runbooks/workflow.md), [hrms](../runbooks/hrms.md), [payroll](../runbooks/payroll.md), [audit](../runbooks/audit.md) |
| Tier 2, business-critical | [citizen](../runbooks/citizen.md), [notification](../runbooks/notification.md), [billing](../runbooks/billing.md), [procurement](../runbooks/procurement.md) |
| Other services | [admin](../runbooks/admin.md), [analytics](../runbooks/analytics.md), [asset](../runbooks/asset.md), [contract](../runbooks/contract.md), [court](../runbooks/court.md), [crm](../runbooks/crm.md), [grant](../runbooks/grant.md), [helpdesk](../runbooks/helpdesk.md), [inspection](../runbooks/inspection.md), [inventory](../runbooks/inventory.md), [knowledge](../runbooks/knowledge.md), [legal](../runbooks/legal.md), [location](../runbooks/location.md), [meeting](../runbooks/meeting.md), [metadata](../runbooks/metadata.md), [ml](../runbooks/ml.md), [plugin](../runbooks/plugin.md), [policy](../runbooks/policy.md), [project](../runbooks/project.md), [report](../runbooks/report.md), [revenue](../runbooks/revenue.md), [stock](../runbooks/stock.md), [telephony](../runbooks/telephony.md), [tenant](../runbooks/tenant.md), [theme](../runbooks/theme.md), [visitor](../runbooks/visitor.md), [works](../runbooks/works.md) |
| Cross-cutting | [install](../runbooks/install.md), [jsonb-encoding-repair](../runbooks/jsonb-encoding-repair.md), [uat-db-misconfiguration](../runbooks/uat-db-misconfiguration.md), [launch-undeployed-services](../runbooks/launch-undeployed-services.md) |

Related: [DR and BCP plan](./DR-BCP-PLAN.md), [Operations guide](./OPERATIONS-GUIDE.md), [SLO/SLI runbooks](./SLO-SLI-RUNBOOKS.md), [Operations dashboard runbook](../OPERATIONS_DASHBOARD_RUNBOOK.md), [Security](../SECURITY.md), [Compliance](../COMPLIANCE.md).

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| IR-1 | On-call rotation, secondary and escalation phone tree do not exist; section 2 is a proposal | SRE Lead | open |
| IR-2 | Alertmanager, PagerDuty and ops-email receivers are configured in the repo but not verified live on the pilot; run a test page | SRE Lead | open |
| IR-3 | External uptime monitors from `docs/OPERATIONS_DASHBOARD_RUNBOOK.md` not verified as installed | SRE Lead | open |
| IR-4 | No incident channel, status page or tenant notification list evidenced | Ops lead | open |
| IR-5 | Severity acknowledge times, hold times and update cadences are proposed, not from a repo source | SRE Lead | open |
| IR-6 | CERT-In: primary Directions (28 Apr 2022) not named in any repo doc; confirm 6-hour scope, trigger, start of clock and reporting channel | Legal, Security lead | open |
| IR-7 | `docs/SECURITY.md:58` says CERT-In reporting is "automated"; no automated path found | Security lead | open |
| IR-8 | DPDP 72-hour breach notice (`docs/SECURITY.md:64`) needs Legal confirmation of the Rules in force | Legal | open |
| IR-9 | Runbook files cite Grafana URLs (for example `grafana.internal`); existence on the pilot unverified | SRE Lead | open |
| IR-10 | `doc_type` uses `how-to`, the value allowed by `docs/standards/DOC-STANDARD.md`, not `howto` | Platform Docs | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial incident-response and on-call runbook. |
