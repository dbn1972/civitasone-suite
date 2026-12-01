---
title: "Segregation of Duties, Maker-Checker and Immutable Audit"
doc_type: compliance
status: draft
owner: Security Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/specs/audit/FRS.md
  - docs/specs/workflow/FRS.md
  - docs/specs/finance/FRS.md
  - docs/specs/identity/FRS.md
  - docs/specs/refund/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/compliance/VAPT-ASSESSMENT-2026.md
  - docs/COMPLIANCE.md
  - services/audit-service/migrations/0006_audit_immutability.sql
  - services/audit-service/migrations/0027_immutability_guard_gaps.sql
  - services/audit-service/migrations/0029_events_immutability_trigger_missing_on_partitions.sql
  - services/workflow-service/src/modules/tasks/sod.ts
  - services/finance-service/src/modules/payments/domain.ts
---

# Segregation of Duties, Maker-Checker and Immutable Audit

## Purpose

Documents where the platform enforces separation of duties (SoD) and maker-checker, where it does not, and how far the audit trail can be trusted as tamper-evident evidence. Readers: internal and CAG auditors, GFR reviewers, security reviewers. It corrects `docs/COMPLIANCE.md` sections 4 and 6, which describe both controls more strongly than the code supports.

## Scope

Workflow engine, finance, identity operator changes, refund, project, contract, grant, municipal services, and the audit service. Out: statute and rule numbers (GFR, IT Act s.65B); only the control behaviour is documented. ⚠ ASSUMPTION — verify: the evidentiary use of the audit chain under s.65B needs legal review, and a certificate process is not defined in the repo.

## Part 1: Segregation of duties and maker-checker

### What is built (evidenced)

| Control | Behaviour | Source |
|---|---|---|
| Workflow checker rules | The actor may not have acted on an earlier step of the same instance (`SOD_REPEAT_ACTOR`). For strict reference types (`procurement_indent`, `procurement_po`, `procurement_plan`, `procurement_po_amendment`, `payroll_run`, `meeting_decision`) the initiator can never complete the checker task, even as `super_admin` (`SOD_SELF_APPROVAL`). Overrides are recorded as `sodOverride` in audit | `docs/specs/workflow/FRS.md` FR-WF-004, BRL-WF-005, AC-WF-008, AC-WF-009; `services/workflow-service/src/modules/tasks/sod.ts` |
| Finance | The creator of a sanction, bill, journal or reversal cannot approve it; the officer who passed a bill cannot release its payment. Enforced in the consumer transaction, not only the route | `docs/specs/finance/FRS.md` (SoD section); `services/finance-service/src/modules/payments/domain.ts` (`assertDistinctMakerChecker`, `assertPayerNotPasser`) |
| Platform operator changes | A different `super_admin` must approve operator changes; last active `super_admin` and last tenant admin are protected | `docs/specs/identity/FRS.md` BRL-IDN-008 |
| Workflow self-approval fix | VAPT-003 reported fixed: `completeTask` checks creator differs from approver | `docs/compliance/VAPT-ASSESSMENT-2026.md` |
| Audit roles split | `audit_officer` reads and reveals; `audit_admin` direct-writes and exports PII; `tenant_admin` is excluded from the audit log (Owner Decision 20) | `docs/specs/audit/FRS.md` actors table |
| Break-glass | Time-boxed grants created by `platform_admin`; tenant admins cannot create them | identity FRS actors table; `docs/SECURITY.md` section 3 |

### Gaps (SoD not enforced or not reachable)

| ID | Gap | Severity | Remediation status |
|---|---|---|---|
| DEF-08 | Refund: one `refund_approver` can approve, disburse and stamp reconciliation; `refund_approver` and `refund_admin` are not distinguished; no reversal (refund FRS Gaps) | High | In progress; ⚠ ASSUMPTION — verify |
| DEF-15, DEF-24 | Refund not validated against the original payment; no duplicate guard; payouts never reach the finance ledger | High | Open or in progress; verify |
| DEF-28 | Project fund release is created already approved; no separate approver | High | In progress; verify |
| DEF-36 | Contract approval-level matrix is advisory; amendments need no approval; one admin can change value and expiry | High | Open; verify |
| DEF-35 | Workflow authority (amount) limits are never enforced by the task engine: `/authority/check` exists but completion never calls it | High | Open; verify |
| DEF-27 | Grant approval not checked against requested amount or scheme limit | High | Open; verify |
| DEF-20 | `tenant_admin` can change its own `modules` and `featureFlags` | High | Open; verify |
| DEF-84 | Municipal single-role services (drainage, parks, sewerage, SWM): one role creates and decides | Medium | Open; verify |
| DEF-49 | Inventory legacy physical verification adjusts stock without approval | Medium | Open; verify |
| DEF-85 | Division admin can move any officer's e-office files tenant-wide | Medium | Open; verify |
| DEF-02, DEF-03 | Payments accepted on typed references with no confirmation (a control-failure adjacent to SoD) | Critical | Open; verify |

Interpretation: the workflow engine and finance are the evidenced SoD strongholds. Any module that does not route approvals through the workflow engine or reimplement the finance checks should be treated as having no SoD until shown otherwise. The enforced strict types list is also narrow: ⚠ ASSUMPTION — verify whether refund, grant, contract amendment and fund release register as strict reference types.

### What is needed for conformance

Route refund, fund release, contract amendment, grant approval and stock adjustment through the workflow engine with strict SoD and authority checks; split refund roles; add automated SoD tests per money-moving flow; publish a role-conflict matrix per segment; add periodic access reviews.

## Part 2: Immutable audit trail

### What is built

- Append-only store `events.events`, monthly range partitions, forced RLS with `tenant_isolation` (src: audit FRS Data & events; migrations 0001, 0010, 0014).
- Per-tenant SHA-256 hash chain with advisory-lock serialisation so the chain cannot fork (FR-AUDIT-002, BRL-AUDIT-002); `occurred_at` strictly increasing (BRL-AUDIT-003).
- DB guards: row trigger `trg_events_immutable` (migrations 0005, 0006, 0029) and statement trigger `trg_events_no_truncate` (0011, 0027); REVOKE of UPDATE, DELETE, TRUNCATE from `audit_svc`. The application exposes no update or delete route (BRL-AUDIT-001).
- Signed exports with SHA-256 plus HMAC and a verify route (FR-AUDIT-006); reveal of masked actor and IP is itself audited and fails closed (FR-AUDIT-004); cross-tenant read writes a `critical` audit event.

### Gaps (audit)

| ID | Gap | Severity | Status |
|---|---|---|---|
| DEF-06 | `verifyTenantChain` has no caller: no API, schedule or alert. The runbook `docs/runbooks/audit.md` cites `/ops/hash-chain-status`, the alert `audit_hash_chain_verification_failure` and an `ingest_lag` metric; none exist in source. So tampering would not be detected, and the claim in `docs/COMPLIANCE.md` section 9 that an auditor can "re-walk the chain" holds only as an offline library exercise | High | Reported in progress; verify |
| DEF-43 | No retention enforcement; no external anchoring of chain heads, so a privileged actor who rewrites a tenant's tail and recomputes hashes is undetectable from inside the table | Medium | Open; big build |
| (audit FRS) | Immutability gap window: the row trigger was lost when migration 0014 partitioned the table and was restored by 0029; TRUNCATE guard missed partitions until 0027. Rows written in that window were mutable; whether every environment applied 0027, 0029 and 0038 is unverified | n/a | ⚠ ASSUMPTION — verify per environment |
| (audit FRS) | Owner and superuser bypass REVOKE; `audit_svc` is not the partition owner in some environments, so REVOKE degrades to a warning; only the triggers are authoritative | n/a | Open |
| (audit FRS) | Rows before fix V4-G-05 cannot reproduce their hash; a verifier would flag them as mismatches | n/a | Document cut-over per tenant |
| DEF-68 | Cross-tenant read is audited after the fact, with no break-glass gate or real-time alert; producers have lost committed events (replay tool exists) | Medium | Open |
| DEF-44 | Exports signed with a shared HMAC that falls back to `JWT_SECRET`, stored in `/tmp/audit-exports` by default, 7-day retention | Medium | Open |
| DEF-55 | Tenant config writes return 202, write synchronously and leave no audit event | Medium | Open |
| (audit FRS) | `/metrics` exposure depends on `METRICS_TOKEN` or an internal-IP check on `request.ip` | n/a | Verify per environment |

### What is needed for conformance

1. Expose chain verification (route plus scheduled job plus alert) and record each run; run it before any s.65B-style certificate. 2. Anchor each tenant's chain head externally (WORM store, notarisation or a second system) on a schedule. 3. Prove the immutability triggers exist on every partition in every environment and monitor them. 4. Implement the retention sweep and archive tier. 5. Move export signing to an asymmetric or KMS key and exports to object storage. 6. Reconcile producer delivery so no committed audit event is lost, and make every state-changing config write emit an audit event. 7. Add a break-glass gate for cross-tenant audit reads.

## Honest summary for an auditor

Audit rows are chained and guarded by DB triggers, but nobody checks the chain, early rows are not reproducible, partition coverage is unproven, and there is no external anchor. The chain is therefore a design property and an evidence candidate, not yet a demonstrated control. Treat claims of "tamper-evident" and "s.65B ready" in `docs/COMPLIANCE.md` as pending DEF-06 and DEF-43.

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: remediation states of DEF-06, DEF-08, DEF-28, DEF-36 on main (owner: Platform/QA).
- ⚠ ASSUMPTION — verify: the strict SoD reference-type list includes all money-moving types (owner: Workflow lead).
- ⚠ ASSUMPTION — verify: triggers on every partition in each environment (owner: DBA).
- Open: s.65B certificate procedure and signatory (owner: Legal and Compliance).
- Open: who owns scheduled chain verification and alerting (owner: Platform/Audit, per audit FRS).

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Compliance Documentation Lead | Initial draft |
