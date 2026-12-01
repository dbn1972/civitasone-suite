---
title: "CivitasOne Operations Guide"
doc_type: ops_guide
status: draft
owner: SRE Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/DEPLOYMENT.md (A.1, A.2, sections 7-9)
  - docs/INSTALLATION-OPERATIONS-GUIDE.md
  - docs/operations/SLO-SLI-RUNBOOKS.md
  - docs/OPERATIONS_DASHBOARD_RUNBOOK.md
  - docs/runbooks/README.md
  - ecosystem.config.js
  - scripts/ops/
---

# CivitasOne Operations Guide

## Purpose

A consolidated index for operators. It does not replace the detailed documents; it tells you which one to use and states the rules that must not be broken on the live host. Readers: SRE, platform and on-call engineers.

## Scope

In: the pilot runtime (single EC2 host, PM2) and how it maps to the target; deploys, monitoring, runbooks, key management, routine tasks. Out: end-user manuals, install from scratch (see `docs/INSTALLATION-OPERATIONS-GUIDE.md`), and recovery from disaster (see `docs/operations/DR-BCP-PLAN.md`).

## 1. Document map

| Need | Document |
|---|---|
| Disaster recovery, backups, CERT-In | `docs/operations/DR-BCP-PLAN.md` |
| SLOs, SLIs, alert thresholds, service runbook template | `docs/operations/SLO-SLI-RUNBOOKS.md` |
| Per-service failure modes and recovery | `docs/runbooks/` (index `docs/runbooks/README.md`) |
| Pilot vs AWS target, deploy hazards, rollback | `docs/DEPLOYMENT.md` |
| Install, upgrade, day-2 tasks | `docs/INSTALLATION-OPERATIONS-GUIDE.md` |
| Self-hosting sizing, TLS, monitoring | `docs/SELF-HOSTING.md` |
| Operations dashboard | `docs/OPERATIONS_DASHBOARD_RUNBOOK.md` |
| Cross-cutting runbooks | `docs/runbooks/install.md`, `jsonb-encoding-repair.md`, `uat-db-misconfiguration.md`, `launch-undeployed-services.md` |

Known doc drift to be aware of: `docs/INSTALLATION-OPERATIONS-GUIDE.md` and `docs/GOLDEN-PATH-AUDIT.md` still show `--update-env` restarts; `docs/DEPLOYMENT.md` A.2 supersedes them. Fleet counts in older docs (33 services) are stale; the fleet is 67 services (about 134 PM2 processes) per `docs/DEPLOYMENT.md` A.1 and should be re-derived from `scripts/ops/lib/fleet-topology.mjs`.

## 2. Runtime topology (pilot)

One EC2 host runs about 134 PM2 processes defined in `ecosystem.config.js`: each service as an HTTP process plus a `<service>-worker`, plus `web`. Postgres, PgBouncer (`:6432`, transaction mode), Redis (`:6381`), Keycloak and LocalStack run in Docker on the same host. Direct Postgres is `:5435`. Secrets come from the host environment or key files and the config fails closed if missing. There is no HA and no automated CD (`docs/DEPLOYMENT.md` A.1). Target topology is EKS with managed data (Part B), not built.

Service ports: `docs/DEPLOYMENT.md` section 6.3. Health: every service exposes `/health`, `/ready` (503 on DB/Redis/SQS failure), `/metrics` (needs `METRICS_TOKEN` or internal IP), `/openapi.json` (`docs/DEPLOYMENT.md` section 8).

## 3. Deploying (pilot)

Procedure: `docs/DEPLOYMENT.md` A.2. Summary:

1. Work from a reviewed, merged commit. Do builds only for what changed.
2. Run migrations first (`pnpm -r run db:migrate`; expand-only, backward compatible).
3. Restart only the affected processes by name:

   ```bash
   pm2 restart <service> <service>-worker
   pm2 status
   curl -f http://localhost:<port>/ready
   ```

4. Check `/ready`, then the post-change checklist in `docs/DEPLOYMENT.md` 9.4.

Hazards (do not skip):

- **Never `pm2 restart all --update-env`**, nor `--update-env` on a fleet-wide partial restart. It re-reads the invoking shell environment and drops the secret chain (for example `INTERNAL_SERVICE_SECRET` and the per-service PII keys), so processes cannot authenticate to each other.
- **Never kill a `next build` midway.** It corrupts `apps/web/.next` and `web` stops serving; delete `.next`, rebuild, then restart `web`.
- **Do not run ad-hoc builds, `pnpm install` or Docker clean-ups in the live checkout** while the fleet serves. Use a separate git worktree.
- **Memory pressure:** about 134 Node processes share one host. Concurrent heavy jobs (test workers, builds) can exhaust RAM and swap and stall SSH; check memory before disk. ⚠ ASSUMPTION — verify current host sizing against `docs/design/INFRA-NETWORK.md` section 4.
- Migrations are forward-only; never auto-roll back schema. Restore from backup if truly required (`docs/operations/SLO-SLI-RUNBOOKS.md` section 5). Script helpers: `scripts/ops/migrate-rollback.sh` and `scripts/ops/MIGRATION-ROLLBACK.md`.

Rollback of an application release on the pilot: redeploy the previous commit, rebuild the affected services and restart by name. Helm and Compose rollbacks are in `docs/DEPLOYMENT.md` 9.1-9.2.

## 4. Monitoring and SLOs

- Targets: 99.9% core availability, p95 read under 300-500 ms, RPO 15 min, RTO 4 h; per-service table and alert thresholds are in `docs/operations/SLO-SLI-RUNBOOKS.md` sections 1, 3.
- Metrics and alert rules: `infra/observability/alert.rules.yml` (latency, auth p95, noisy-neighbor, consumer/outbox/DLQ failures). The ops route `/ops/*` exposes heartbeat, DLQ and error counts per service.
- Customer-impact levels for incident severity: `docs/operations/SLO-SLI-RUNBOOKS.md` section 4.
- Error-budget review is a monthly activity (same doc, section 6; cadence not yet evidenced, ⚠ ASSUMPTION — verify).

## 5. Per-service runbooks

All live in `docs/runbooks/`. Tier 0: `gateway.md`, `identity.md`, `queue.md`. Tier 1: `finance.md`, `estab.md`, `workflow.md`, `hrms.md`, `payroll.md`, and `audit.md`. Other services: `admin`, `analytics`, `asset`, `billing`, `citizen`, `contract`, `court`, `crm`, `grant`, `helpdesk`, `inspection`, `inventory`, `knowledge`, `legal`, `location`, `meeting`, `metadata`, `ml`, `notification`, `plugin`, `policy`, `procurement`, `project`, `report`, `revenue`, `stock`, `telephony`, `tenant`, `theme`, `visitor`, `works`, each as `docs/runbooks/<name>.md`. The index with purposes is `docs/runbooks/README.md`. Coverage caveat: the README claims 41 services covered while the fleet is 67 services; services without a runbook file need one (⚠ ASSUMPTION — verify by diffing `ecosystem.config.js` against `docs/runbooks/`).

## 6. PII and secret key management

Why it matters: PII is AES-256-GCM encrypted in the application. A lost key makes the stored ciphertext permanently unreadable, even from a perfect database restore. Details and the key table are in `docs/operations/DR-BCP-PLAN.md` section 3.2.

Procedures:

1. **Provision (new host or service):** generate a random secret of at least 16 characters (use at least 32 random bytes encoded; ⚠ ASSUMPTION — verify the KDF input expectations in the service code) and place it either in the secret manager as the env var or in the key file `$HOME/.civitasone-<service>-pii-key` with mode 600, owned by the service user. Production refuses to start without it.
2. **Back up immediately** to a separate custodian from the database backups, with the key fingerprint recorded. Never to the same bucket as dumps.
3. **Access:** key files are readable only by the service user; no key in tickets, chat, logs or git. `requireSecret()` and `piiKey()` in `ecosystem.config.js` keep literals out of the repo.
4. **Apply a change:** edit the key through the controlled injection path, then restart the specific service and its worker by name (both must hold the identical key; the hrms comment in `ecosystem.config.js` notes this). No `--update-env`.
5. **Rotation:** changing a key without re-encrypting existing rows makes old data unreadable. ⚠ ASSUMPTION — verify: no re-encryption or dual-key rotation tool was found in `scripts/ops/`; treat rotation as a planned change needing an engineering migration, and keep old keys for the life of any backup or row encrypted under them. Do not rotate as a routine task until that tool exists.
6. **Compromise:** treat as a security incident (`docs/operations/DR-BCP-PLAN.md` section 7).

## 7. Routine operations

| Cadence | Task | How |
|---|---|---|
| Daily | Confirm backups exist and the backup job passed | `ls -la /var/backups/civitasone/`; backup job outcome per `scripts/ops/backup-databases.sh` |
| Daily | Fleet health: `pm2 status`, `/ready` on Tier-0/Tier-1, DLQ depth zero | `docs/operations/SLO-SLI-RUNBOOKS.md` |
| Weekly | Review the Sunday DR drill report | `.github/workflows/dr-drill.yml` artifacts; `docs/runbooks/README.md` |
| Weekly | Keycloak realm export | `kc.sh export` (installation guide section 8) |
| Monthly | Error-budget review; fleet/runbook coverage diff; log retention check (180 days) | SLO doc; `docs/COMPLIANCE.md` |
| Quarterly | Full manual restore drill; DR plan review | `docs/operations/DR-BCP-PLAN.md` section 4 |
| Per change | Post-deploy checklist | `docs/DEPLOYMENT.md` 9.4 |
| Per incident | Incident log and review | `docs/operations/DR-BCP-PLAN.md` section 7 |

Useful scripts in `scripts/ops/`: `backup-databases.sh`, `restore-drill.sh`, `validate-install.sh`, `check-fleet-dsns.mjs`, `verify-fleet-reconciled.mjs`, `verify-pgbouncer-routing.mjs`, `redeploy-pgbouncer.sh`, `create-future-partitions.sh`, `pm2-systemd-repair.sh`.

## 8. Troubleshooting entry points

- Service not responding or 503 on `/ready`: the service runbook in `docs/runbooks/`, then check `pm2 logs <name>`.
- 401 spike across services: Keycloak/JWKS reachability and `INTERNAL_SERVICE_SECRET` (often caused by an `--update-env` restart).
- SSH banner failures or host load spikes: memory exhaustion from concurrent builds or test workers; reduce load before anything else.
- Process fails to start with "required ... Refusing to start": a missing secret or key file (section 6).
- Whole host or database lost: `docs/operations/DR-BCP-PLAN.md` section 6.

## Assumptions & open questions

- Host sizing, actual backup schedule and off-host copying on the pilot were not inspected; see the ASSUMPTION markers.
- The service-to-runbook coverage gap (section 5) is unquantified.

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial consolidated operations index. |
