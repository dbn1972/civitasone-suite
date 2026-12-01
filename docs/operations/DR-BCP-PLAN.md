---
title: "Disaster Recovery and Business Continuity Plan"
doc_type: ops_guide
status: draft
owner: SRE Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/DEPLOYMENT.md (Part A current state, Part B target, Part C phases)
  - docs/SELF-HOSTING.md (section 4 Backup and DR)
  - docs/INSTALLATION-OPERATIONS-GUIDE.md (section 8)
  - docs/operations/SLO-SLI-RUNBOOKS.md (sections 1, 4, 6)
  - docs/COMPLIANCE.md (section 3 CERT-In)
  - ecosystem.config.js (piiKey, PII_ENC_KEY, MFA_ENC_KEY, CITIZEN_PII_KEY, CRM_PII_KEY)
  - scripts/ops/backup-databases.sh
  - scripts/ops/restore-drill.sh
  - .github/workflows/dr-drill.yml
---

# Disaster Recovery and Business Continuity Plan

## Purpose

This plan tells SRE and platform operators how CivitasOne data is protected, how fast it must come back, how a restore is rehearsed, and what to do in an incident. It is the single DR/BCP document; before it, backup and DR guidance was split across `docs/SELF-HOSTING.md` section 4, `docs/INSTALLATION-OPERATIONS-GUIDE.md` section 8 and `docs/DEPLOYMENT.md` section 9.3, with inconsistent numbers.

**Read this first: the pilot has no high availability and no disaster recovery today.** The live system is one EC2 host, which is one failure domain (`docs/DEPLOYMENT.md` A.1). What exists today is nightly-style logical backups and a weekly automated restore drill. What is documented as the target (multi-AZ, PITR, per-tier RPO/RTO) is not built.

## Scope

In: Postgres backup and restore, PII/MFA key backup, restore drills, failover posture, incident response and CERT-In reporting, recovery runbook, for the pilot and for the target AWS design. Out: application rollback of a bad release (see `docs/DEPLOYMENT.md` section 9), per-service failure modes (see `docs/runbooks/`), and the choice of AWS services beyond what `docs/DEPLOYMENT.md` Part B already states. All segments.

## 1. Current state versus target

| Area | Pilot today | Target (Part B, not built) |
|---|---|---|
| Failure domain | One EC2 host: host, disk, Docker daemon or PM2 loss stops every tenant and service (`docs/DEPLOYMENT.md` A.1) | Multi-AZ in ap-south-1; cross-region (ap-south-2) is a later roadmap item |
| Database | Docker Postgres on the same host, `:5435`, behind PgBouncer `:6432` | RDS PostgreSQL Multi-AZ; RDS per tenant in the dedicated tier |
| Backups | Logical `pg_dump` via `scripts/ops/backup-databases.sh`; default retention 7 days (script). **Coverage is partial:** the script lists 33 names, 2 of which (`civitas_gateway`, `civitas_queue`) always skip, so at most 31 databases are backed up against 66 DB-backed services (about 35 uncovered; see DR-9 and section 3.1) | Automated RDS snapshots plus PITR; S3 with lifecycle |
| PITR / WAL | Not configured. The repo contains no WAL-archiving config; `docs/SELF-HOSTING.md` 4.1 describes it as an operator step | PITR on RDS |
| Effective RPO | Up to the backup interval (24 h if daily). The 15 min charter RPO is **not met** | 15 min or better |
| Restore proof | Weekly automated drill for Tier-0/Tier-1 databases (`.github/workflows/dr-drill.yml`, Sunday 03:00 UTC) | Same drill plus per-tenant restore tests (Phase 3 exit) |
| Failover | None. Recovery is a manual rebuild | Automatic Multi-AZ failover; manual cross-region |
| Key backup | Key files live in the host home directory; no documented backup (section 3) | Secrets Manager with versioning and replication. ⚠ ASSUMPTION — `docs/DEPLOYMENT.md` B.1 only shows Secrets Manager injecting secrets into EKS; versioning and replication are a proposed design, not documented there |

Doc inconsistency to resolve: `docs/INSTALLATION-OPERATIONS-GUIDE.md` section 8 lists 30-day dump retention and a 02:00 UTC daily schedule; `scripts/ops/backup-databases.sh` defaults `BACKUP_RETENTION_DAYS` to 7. ⚠ ASSUMPTION — verify which schedule and retention the pilot host actually runs (check the host crontab and `/var/backups/civitasone/`).

## 2. Recovery objectives

Platform objectives come from Charter section 28.3 as quoted in `docs/operations/SLO-SLI-RUNBOOKS.md` section 1: RPO of at most 15 minutes and RTO of at most 4 hours for critical data and systems. `docs/SELF-HOSTING.md` 4 notes that other docs quote different figures and are superseded.

**Scope of the "Achievable today" column:** the figures apply ONLY to the databases actually in the backup script list (at most 31 of 66 DB-backed services, section 3.1 and DR-9). For the other databases and for the Keycloak realm there is no scripted backup, so achievable RPO today is unbounded (no recovery point exists) until DR-9 is closed.

Per isolation tier (`docs/DEPLOYMENT.md` B.2). The tier-specific figures below are **proposed**, not approved commitments. ⚠ ASSUMPTION — verify with the SRE Lead and customer contracts.

| Tier | Tenants | Charter baseline | Proposed target | Achievable today |
|---|---|---|---|---|
| 1 Shared pool (RLS) | MSME, Section 8 | RPO 15 min / RTO 4 h | RPO 15 min / RTO 4 h | RPO about 24 h; RTO unproven beyond the drill (hours, manual) |
| 2 Dedicated (namespace + RDS per tenant) | PSU, Govt dept, University | RPO 15 min / RTO 4 h | RPO 5 min / RTO 2 h | Not available; tier does not exist |
| 3 Sovereign (separate account / GI Cloud) | Central govt, strategic PSU | RPO 15 min / RTO 4 h | Set per contract; cross-region replica | Not available; tier does not exist |

Tiering by service criticality (RTO ordering when restoring): Tier-0 gateway, identity, queue; Tier-1 finance, estab, workflow, hrms, payroll, audit; Tier-2 the rest (`docs/operations/SLO-SLI-RUNBOOKS.md` section 3).

## 3. Backup strategy

### 3.1 Postgres (per service)

- Each DB-backed service owns its own database (`civitas_<service>`); there is no shared schema (`docs/DEPLOYMENT.md` section 7). Every database must be backed up; the 66 DB-backed services plus `queue` count is from `docs/DEPLOYMENT.md` A.1. **The script does not do this.** Its `DATABASES=(...)` array (`scripts/ops/backup-databases.sh:35`) holds exactly 33 names, including `civitas_gateway` and `civitas_queue`, which always classify as `skipped` (script header lines 28-34). At most 31 real databases are backed up, so about 35 of the 66 DB-backed services have no scripted backup. The array contains none of `civitas_court`, `civitas_meeting`, `civitas_visitor` or `civitas_works` (grep returns 0), i.e. the databases whose PII keys are in section 3.2 are not covered, and the script has no Keycloak or realm handling (grep returns 0). Treat this as gap DR-9, not as a list to re-derive later.
- Logical: `./scripts/ops/backup-databases.sh [BACKUP_DIR]` (default `/var/backups/civitasone`, host `localhost`, port `5435`). It classifies each database `success`, `failed` or `skipped`; the run fails only if a Tier-0/Tier-1 database fails. `civitas_gateway` and `civitas_queue` are expected to be `skipped`.
- Physical / PITR: required to meet the 15 min RPO. Procedure is in `docs/SELF-HOSTING.md` 4.1 (`wal_level = replica`, `archive_mode = on`, `archive_timeout = 300`, periodic `pg_basebackup`). **Not enabled on the pilot** (⚠ ASSUMPTION — verify on the host). On AWS use RDS automated backups with PITR.
- Off-host copy: backups written to the same host do not survive host loss. A copy to separate storage (S3 in the `civitasone` bucket or another account) is required for any real DR. Pilot status: ⚠ ASSUMPTION — verify; no such job is in the repository other than drill-report publishing (`scripts/ops/publish-drill-report.mjs`).
- Audit database: back up like any other, but never restore it to an earlier state; correct forward with compensating entries (`docs/SELF-HOSTING.md` 4.4, `docs/DEPLOYMENT.md` 9.3).

### 3.2 PII and MFA encryption keys (backup them with the data)

Sensitive fields are encrypted at the application layer with AES-256-GCM. **If the key is lost, the ciphertext in the database is permanently unrecoverable, and a perfect database restore still yields unreadable PII.** A database backup is therefore incomplete without its key.

Keys resolve in `ecosystem.config.js` in this order: environment variable (at least 16 characters), then an on-host key file in the service owner's home directory, then, outside production only, a dev fallback. In production the process refuses to start without a key (fail closed).

| Key | Env var | Key file (under `$HOME`) | Defined at |
|---|---|---|---|
| HRMS PII | `PII_ENC_KEY` | `.civitasone-hrms-pii-key` | `ecosystem.config.js:240` |
| Identity MFA (TOTP) | `MFA_ENC_KEY` | `.civitasone-identity-mfa-key` | `ecosystem.config.js:290` |
| Citizen PII | `CITIZEN_PII_KEY` | `.civitasone-citizen-pii-key` | `ecosystem.config.js:307` |
| CRM PII | `CRM_PII_KEY` | `.civitasone-crm-pii-key` | `ecosystem.config.js:323` |
| Court, meeting, visitor, procurement, finance, payroll, works | `<SERVICE>_PII_KEY` | `.civitasone-<service>-pii-key` | `piiKey()` at `ecosystem.config.js:346` onward |

Rules:

1. Back up every key file and secret-manager value separately from, and with at least the same retention as, the database backups. Do not store keys in the same bucket or archive as the dumps (a stolen backup must not also yield the key).
2. Keep at least two independent copies with different custodians (for example Secrets Manager plus an offline sealed copy). ⚠ ASSUMPTION — verify custody policy with the Security lead.
3. A restore drill that touches encrypted columns must use the key that was current when the backup was taken. When keys are rotated, retain old keys for as long as any backup encrypted under them is retained.
4. Record key fingerprints (never the key) at backup time so a restore can confirm the right key is in place.
5. Never paste keys into tickets, chat or logs. The `requireSecret()` and `piiKey()` paths exist so that none are in the repository.
6. Also back up the fleet secrets that the processes need to start (`INTERNAL_SERVICE_SECRET`, `JWT`/signing keys, `ID_CARD_QR_SECRET`, `VISITOR_TENANT_SIGNING_KEY_PEM`) via the same channel; losing them forces re-issue and invalidates signed artefacts.

Status today: key files sit in the host home directory with no documented backup. This is the highest-consequence gap after the single failure domain.

### 3.3 Other stores

| Store | Treatment | Source |
|---|---|---|
| Redis | Cache and short-lived state; never the source of truth; cold start is acceptable | `docs/SELF-HOSTING.md` 4.2 |
| Queue (SQS/LocalStack on pilot) | Messages in flight can be lost on a pilot host loss; the outbox relay is idempotent, so replay from the service databases | `docs/SELF-HOSTING.md` 4.3; `docs/operations/SLO-SLI-RUNBOOKS.md` section 5 |
| Keycloak realm | Weekly realm export (`kc.sh export`) per `docs/INSTALLATION-OPERATIONS-GUIDE.md` section 8. ⚠ ASSUMPTION — verify it is scheduled | |
| Object storage (S3) | Versioning and cross-region replication per the installation guide; pilot status ⚠ ASSUMPTION — verify | |
| Deployment config | `ecosystem.config.js` and the Helm chart are in git; the host-injected environment is not and must be backed up with the secrets | |

## 4. Restore drills

Automated: `.github/workflows/dr-drill.yml` runs `scripts/ops/backup-databases.sh` then `scripts/ops/restore-drill.sh --all-tier01` every Sunday 03:00 UTC and on demand. It restores each Tier-0/Tier-1 backup into a scratch database and checks table count (minimum `MIN_TABLE_COUNT`, default 5) and a sample row. Failures alert through `scripts/ops/notify-alert-channel.mjs`. Reports are kept in GitHub Actions artifacts (400 days) and the `civitasone` bucket under `dr-drills/` (`docs/runbooks/README.md`, section on Drill_Report retrieval).

Limits of the automated drill, stated plainly: it proves dumps are readable, not that the PII keys are present, not that PITR works (not configured), not the RTO of a full rebuild, and not Tier-2 databases.

Manual full-recovery drill, quarterly (this is the real RTO test):

1. Declare the drill, record the start time, and pick a scratch host or namespace. Do not run it on the live checkout or the live Postgres container.
2. Provision a clean Postgres, restore the Tier-0 and Tier-1 databases from the latest backup (`pg_restore` of the `-Fc` dumps per `docs/SELF-HOSTING.md` 4.1).
3. Install the keys from the key backup (section 3.2). Confirm fingerprints.
4. Start PgBouncer, Redis, Keycloak (import the latest realm export), then the services (section 6).
5. Verify (section 6, step 8). Record the data-loss window (time of last restored change versus time of failure) as measured RPO, and elapsed time as measured RTO.
6. File the result against the section 2 targets and open gaps for any miss.

## 5. Failover and availability

- **Pilot:** none. There is no standby, no replica and no automatic restart across hosts. PM2 restarts crashed processes on the same host only. Recovery from host loss is a rebuild (section 6).
- **Target:** Multi-AZ RDS and EKS across three AZs, ALB across AZs, Secrets Manager (`docs/DEPLOYMENT.md` B.1). Cross-region DR (ap-south-2) is roadmap (`docs/design/CLOUD-ARCH.md` section 7.4, as cited by `docs/DEPLOYMENT.md`).
- **Sequencing:** Phase 0 of `docs/DEPLOYMENT.md` Part C already requires "backup/restore proof" before migrating; Phase 3 requires per-tenant restore tests; Phase 5 requires backups retained per policy at decommission.
- **Sovereign tier:** failover design depends on the chosen platform (separate AWS account or GI Cloud / MeghRaj). ⚠ ASSUMPTION — verify region and service parity before committing RPO/RTO.

## 6. Recovery runbook (host or database loss)

Trigger: host unreachable, data volume lost or corrupted, or Postgres container unrecoverable. Preconditions: access to off-host backups and to the key backup; an incident commander named; a new host sized per `docs/SELF-HOSTING.md` section 1.

1. Declare an incident and start the incident log (section 7). Note the last known good time.
2. Provision the replacement host (or EKS namespace); install Docker, Node, PM2 per `docs/INSTALLATION-OPERATIONS-GUIDE.md`.
3. Restore secrets and keys from backup: key files into the service user's home, or inject through the secret manager. Production start-up fails closed without them (`ecosystem.config.js`).
4. Start Postgres and restore databases in tier order: identity, then the rest of Tier-0/Tier-1, then Tier-2. With PITR configured, replay WAL to the target time (`docs/SELF-HOSTING.md` 4.5 step 2); without it, restore the latest dump and accept the data-loss window.
5. Do not restore `audit` to an earlier state than the other databases without recording it; correct forward with compensating entries (`docs/SELF-HOSTING.md` 4.4).
6. Run migrations only if the restored schema is behind the deployed code (`pnpm -r run db:migrate`; expand-only per `docs/DEPLOYMENT.md` section 7).
7. Start PgBouncer, Redis, Keycloak, then services and workers by name: `pm2 restart <name> <name>-worker`. Never `pm2 restart all --update-env`, and never interrupt a web build (`docs/DEPLOYMENT.md` A.2).
8. Verify: `/ready` returns 200 on every service, gateway `:8080` health and JWKS verification succeed, queue consumers are draining with DLQ not growing, error rate back under SLO (`docs/DEPLOYMENT.md` 9.4). Spot-check decryption of one PII record per key in section 3.2.
9. Reopen traffic, record measured RPO and RTO, and run the post-incident review.

Rollback: if the restore is wrong (wrong point in time or wrong key), stop the services, keep the restored data for forensics, and repeat from step 4 with the correct inputs. Do not delete the failed volume until the review is done.

Escalation: SRE Lead, then Platform Architecture, then the customer's nominated authority for tenant-impacting outages.

## 7. Incident response and CERT-In reporting

Severity follows the customer-impact levels in `docs/operations/SLO-SLI-RUNBOOKS.md` section 4: degraded, partial outage, full outage, tenant-specific incident, backlog incident.

Flow (from `docs/COMPLIANCE.md` section 3): detect (alerts in `infra/observability/alert.rules.yml`) then contain (isolate the affected service zone) then investigate (audit chain and central logs) then report to CERT-In within the mandated window then remediate forward.

1. Detect and triage; assign an incident commander; open an incident log with UTC timestamps.
2. Contain. For a suspected breach, rotate affected secrets by the controlled path (section 3.2 and the Operations Guide), not with `--update-env`.
3. Preserve evidence: logs (retain at least 180 days per `docs/COMPLIANCE.md`), the audit hash chain, and host snapshots. Do not alter the audit chain.
4. Determine whether it is a reportable cyber incident. `docs/SECURITY.md` (lines 58 and 65) states a 6-hour CERT-In incident-reporting window; `docs/COMPLIANCE.md` section 3 only says "within the mandated window" and supports the 180-day log retention, not the 6-hour figure. ⚠ ASSUMPTION — the 6-hour figure is repo-internal and not tied to a primary source here; verify against the CERT-In Directions of 28 April 2022 with Legal before relying on it. The platform document describes reporting as automated through SIEM, but ⚠ ASSUMPTION — verify that any automated CERT-In submission is actually wired; none was found in this audit, so treat reporting as a manual step with a named owner until proven otherwise.
5. Where personal data is involved, assess DPDP Act 2023 notification duties with the customer's data fiduciary contact. ⚠ ASSUMPTION — verify the Rules and timelines in force; this plan does not state statutory periods beyond those already cited in `docs/COMPLIANCE.md`.
6. Notify affected tenants through their nominated contacts.
7. Close with a post-incident review and update this plan.

## 8. Business continuity

- During an outage tenants fall back to their own manual and paper procedures for statutory deadlines. ⚠ ASSUMPTION — verify whether customer contracts define the continuity obligations.
- Writes use CQRS with asynchronous processing (`docs/operations/SLO-SLI-RUNBOOKS.md` section 1); commands accepted but not yet processed at the moment of failure may need to be re-submitted. Check queue depth and the outbox before declaring recovery complete.
- Communication: status updates at a fixed interval during Sev-1; contact list maintained by the SRE Lead (not in repo).

## 9. Gap register (what must be built)

| ID | Gap | Needed for | Priority |
|---|---|---|---|
| DR-1 | No standby or second failure domain | RTO 4 h on host loss | High |
| DR-2 | No WAL archiving or PITR | RPO 15 min | High |
| DR-3 | Key files not backed up (documented) | Any restore of encrypted data | Critical |
| DR-4 | Backups kept on the same host; off-host copy not evidenced | Host loss | Critical |
| DR-5 | Drill covers dump readability only, not keys, PITR or full-rebuild RTO | Evidence of RTO | Medium |
| DR-6 | Schedule/retention mismatch between docs and script | Accuracy | Low |
| DR-7 | CERT-In reporting automation unverified | Statutory duty | High |
| DR-8 | Per-tier RPO/RTO not approved | Customer commitments | Medium |
| DR-9 | Backup script covers at most 31 of 66 DB-backed services (33-name list incl. always-skipped gateway/queue; no court/meeting/visitor/works DBs) and has no Keycloak realm export | Any restore of the uncovered services or of identity | Critical |

## Assumptions & open questions

- Every item marked ASSUMPTION above. Principal owners: SRE Lead (host schedule, off-host copy, Keycloak export), Security lead (key custody, CERT-In wiring), Product (per-tier objectives, contract obligations).
- The pilot host was not inspected for this document; statements about its configuration come from the repository only.

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial DR/BCP plan; documents the absence of HA/DR on the pilot and the target. |
