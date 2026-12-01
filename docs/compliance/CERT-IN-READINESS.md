---
title: "CERT-In Readiness: Incident Reporting and Log Retention"
doc_type: compliance
status: draft
owner: Security Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/COMPLIANCE.md
  - docs/SECURITY.md
  - docs/GIGW-COMPLIANCE-CHECKLIST.md
  - docs/compliance/VAPT-ASSESSMENT-2026.md
  - docs/specs/audit/FRS.md
  - docs/runbooks/audit.md
  - docs/design/SECURITY-ARCH.md
  - services/audit-service/migrations/0004_cert_in_audit_fields.sql
  - infra/keycloak/civitasone-realm.json
---

# CERT-In Readiness: Incident Reporting and Log Retention

## Purpose

States what CERT-In-related controls CivitasOne has today, what is missing, and what a deployer must do before claiming alignment. Readers: department CISOs, auditors, the Security Lead.

## Scope

Incident reporting, log retention, time sync, security event audit fields and session and token hygiene. Out: the empanelled-auditor process itself and CERT-In's exact directive text. The requirement figures below (6-hour reporting, 180-day logs, token lifetime at most 30 minutes) are those the repo docs state (src: `docs/SECURITY.md` section 6; `docs/compliance/VAPT-ASSESSMENT-2026.md` VAPT-004). The audit FRS notes no CERT-In directive text is held in the repo (src: `docs/specs/audit/FRS.md` Governing BRD). ⚠ ASSUMPTION — verify: all figures against the current directions.

## Requirement, posture, gaps and conformance needs

| Area | Requirement (as stated in repo docs) | Current posture (built) | Gaps and open items | Needed for conformance |
|---|---|---|---|---|
| Incident reporting | Report cyber incidents to CERT-In within 6 hours | A 6-step response is described in steering (`tech.md`, per the GIGW checklist section 5.3). Prometheus and Alertmanager config exists under `infra/observability`. | No standalone incident-response runbook exists in `docs/runbooks/` (GIGW checklist 5.3, status Partial). `docs/SECURITY.md` section 6 claims reporting is "automated"; `docs/design/SECURITY-ARCH.md` A6 says this is not verified in code. No CERT-In reporting integration or point-of-contact record was found. ⚠ ASSUMPTION — verify | Write and approve an IR runbook (roles, severity classes, 6-hour clock start, report template, PoC); run a tabletop drill; decide manual versus automated reporting and state it truthfully |
| Audit log fields | Capture IP, user agent, old and new values | Audit rows carry `ip_address`, `user_agent`, `old_value`, `new_value`, severity, correlation id (src: `services/audit-service/migrations/0004_cert_in_audit_fields.sql`; FR-AUDIT-001 in the audit FRS) | Rows written before fix V4-G-05 cannot reproduce their hash (audit FRS Gaps) | Document the cut-over date for tenants with legacy rows |
| Log retention | Retain logs at least 180 days | Each audit event gets `retain_until` = occurrence + 180 days (BRL-AUDIT-004). Central log retention at least 180 days is an operational setting (src: `docs/design/SECURITY-ARCH.md` section 8.1 table). | Retention is a column only. No job purges, archives or detaches partitions, so events are kept beyond 180 days by omission, not policy, with no WORM or off-host archive (audit FRS Gaps; DEF-43). Centralised logging not deployed in the VAPT baseline (VAPT-014). ⚠ ASSUMPTION — verify current deployment | Decide the policy beyond 180 days (purge, archive, legal hold); implement the sweep; deploy and evidence the central log store with retention settings |
| Tamper evidence of logs | Logs must be trustworthy | Per-tenant SHA-256 chain; DB triggers block UPDATE, DELETE, TRUNCATE (NFR-AUDIT-002) | The chain is never verified: `verifyTenantChain` has no caller (DEF-06); the runbook's `/ops/hash-chain-status` route and alert do not exist. Trigger coverage on every partition in each environment is unverified (audit FRS Assumption 2) | See [SOD-AND-AUDIT-INTEGRITY.md](./SOD-AND-AUDIT-INTEGRITY.md) |
| Time sync | Accurate NTP time | Stated as a host requirement in `docs/COMPLIANCE.md` section 3. Audit `occurred_at` is made strictly increasing per tenant (BRL-AUDIT-003). | No NTP configuration or monitoring evidence found in this pass. ⚠ ASSUMPTION — verify | Capture host NTP config in the install guide and an alert on clock drift |
| Token and session hygiene | Access token life at most 30 min | Realm `accessTokenLifespan` 1800 s, SSO idle 1800 s, brute-force protection on (src: `infra/keycloak/civitasone-realm.json`; SECURITY-ARCH section 3) | Session idle above 15 min flagged open (VAPT-013). MFA not mandatory for privileged roles (VAPT-010); the identity FRS found no source tying `mfa_enabled` to the Keycloak browser flow. Only TOTP is implemented. Step-up token is never validated (DEF-23) | Run `scripts/ops/configure-mfa-keycloak.sh`, enforce MFA for privileged roles, verify with a sign-in test; set idle timeout to the agreed value |
| Vulnerability management | Regular scanning and VAPT | `.github/workflows/security.yml` runs dependency audit, Trivy, CodeQL, ZAP baseline and gitleaks; VAPT 2026-06-21 done in-house | ZAP baseline runs against a mock gateway and is non-blocking (SECURITY-ARCH section 8.2). No external pen-test yet; the report recommends one before GA | Commission an external VAPT; close the three High findings; publish `security.txt` (VAPT-018) |
| Backup and restore evidence | Resilience, recoverability | Weekly `dr-drill.yml` restores Tier-0/1 databases to ephemeral Postgres (src: `docs/design/CLOUD-ARCH.md` section 7) | No proven restore of production-shaped data (VAPT-011); WAL archiving not configured (SECURITY-ARCH A7); RPO/RTO of 15 min / 4 h are targets | Run and record `scripts/ops/restore-drill.sh` against a representative environment |

## Gaps

1. No incident-response runbook and no evidenced CERT-In reporting path.
2. 180-day retention is marked but not enforced; no archive tier.
3. Audit chain integrity is unmonitored.
4. MFA enforcement and step-up are not proven.
5. Central logging and NTP evidence are not in the repo.

Remediation: DEF-06 and DEF-43 are reported as in progress. ⚠ ASSUMPTION — verify the merge state on main.

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: exact CERT-In directive text and clauses for 6 hours and 180 days (owner: Legal and Compliance).
- ⚠ ASSUMPTION — verify: whether deployments run centralised logging with at least 180 days retention (owner: DevOps).
- ⚠ ASSUMPTION — verify: NTP is configured on every host (owner: DevOps).
- Open: who is the organisation's CERT-In point of contact per deployment (owner: deploying department).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial draft |
