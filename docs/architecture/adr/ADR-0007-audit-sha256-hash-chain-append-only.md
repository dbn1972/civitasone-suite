---
title: "ADR-0007: Append-only audit log with a per-tenant SHA-256 hash chain"
doc_type: explanation
status: "Accepted (partially implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - services/audit-service/src/modules/events/domain.ts
  - services/audit-service/src/modules/events/repo.ts
  - services/audit-service/migrations/0006_audit_immutability.sql
  - services/audit-service/migrations/0029_events_immutability_trigger_missing_on_partitions.sql
  - docs/compliance/SOD-AND-AUDIT-INTEGRITY.md
  - docs/DEFECT-REMEDIATION-REPORT.md
---

# ADR-0007: Append-only audit log with a per-tenant SHA-256 hash chain

- **Status:** Accepted (partially implemented)
- **Related:** [ADR-0003](ADR-0003-transactional-outbox-over-sqs.md); `docs/compliance/SOD-AND-AUDIT-INTEGRITY.md` Part 2

## Context

Government audit and CERT-In expectations need tamper-evident records: an insider or a compromised service must not be able to alter history unnoticed.

## Decision

- **Single writer.** Services emit `audit.event.record` through the outbox; `audit-service` consumes it (the topic is published with `requireSubscribers`, so a missing subscriber fails loudly).
- **Append-only store.** `events.events` is range-partitioned, FORCE-RLS, with no update or delete route.
- **Per-tenant hash chain.** `eventHash` is SHA-256 over id, tenant, type, `prevHash`, time and a content digest (`computeHash`, `domain.ts:65`). Writes take `pg_advisory_xact_lock(hashtext(tenantId))` so the chain cannot fork (`repo.ts:252`); `occurred_at` is strictly increasing. `verifyTenantChain` re-walks the chain and reports link breaks and hash mismatches.
- **DB guards.** Row trigger `trg_events_immutable` (migrations 0005, 0006, 0029) and statement trigger `trg_events_no_truncate` (0011, 0027), plus REVOKE of UPDATE, DELETE and TRUNCATE from `audit_svc`.

## Consequences

Known debt (do not over-claim "tamper-proof"):

- **Immutability gap window.** Migration 0014 partitioned the table by creating a new relation with no triggers; the row trigger was absent from the live table until 0029. Rows written between 0014 and 0029 were mutable, and the TRUNCATE guard missed partitions until 0027. Whether every environment applied 0027, 0029 and 0038 is unverified.
- **Early rows are not reproducible.** Rows before fix V4-G-05 cannot reproduce their hash; a verifier flags them as mismatches. A per-tenant cut-over must be documented.
- **The chain is never verified in operation (DEF-06, High).** `verifyTenantChain` has no production caller: no API, schedule or alert, and the runbook's `/ops/hash-chain-status` and `audit_hash_chain_verification_failure` do not exist. Claims of "tamper-evident" and "s.65B ready" in `docs/COMPLIANCE.md` are pending this.
- **No external anchor (DEF-43).** A privileged actor who rewrites a tenant's tail and recomputes hashes is undetectable from inside the table. No retention enforcement.
- Owner and superuser bypass REVOKE, and `audit_svc` is not the partition owner in some environments, so REVOKE degrades to a warning; only the triggers are authoritative.
- Separate but related: eOffice notings have their own chain and a DB trigger blocking changes to frozen notings (`services/estab-service/migrations/0007_module_linkage_immutability.sql`).
