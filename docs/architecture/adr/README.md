---
title: "CivitasOne Platform Architecture Decision Records"
doc_type: explanation
status: "Accepted"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/architecture/SYSTEM-ARCHITECTURE.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/compliance/SOD-AND-AUDIT-INTEGRITY.md
---

# Platform Architecture Decision Records

These ADRs record platform-wide decisions that are already made and, to the stated extent, implemented. Each was checked against source at the time of writing. Each Consequences section lists known gaps; "Accepted (implemented)" means the decision is in code, not that every debt is closed. The consolidated picture is in `docs/architecture/SYSTEM-ARCHITECTURE.md`.

Scope note: SmartTransfer keeps its own domain ADR series in `docs/smarttransfer/adr/` (for example ADR-0019, event-contract policy). Those numbers are a separate namespace. Platform ADRs here use the `ADR-NNNN-kebab-title.md` filename (a deliberate exception to the `<TOPIC>.md` doc-standard convention, so numbers sort) and use the `ADR-NNNN` prefix in this directory; when citing, write the path for SmartTransfer ones.

## Index

| ADR | Decision | Status |
|---|---|---|
| [ADR-0001](ADR-0001-per-service-postgres-force-rls.md) | Per-service PostgreSQL database with FORCE row-level security | Accepted (implemented) |
| [ADR-0002](ADR-0002-three-axis-tenancy-pool-silo-shard.md) | Three-axis tenancy (pool, silo, shard) behind one tenant router | Accepted (partially implemented) |
| [ADR-0003](ADR-0003-transactional-outbox-over-sqs.md) | Transactional outbox over SQS for cross-service events | Accepted (implemented) |
| [ADR-0004](ADR-0004-rs256-jwt-tid-claim-and-internal-service-secret.md) | RS256 JWT with `tid` claim; shared secret for service-to-service | Accepted (implemented) |
| [ADR-0005](ADR-0005-gateway-module-guard-off-shadow-enforce.md) | Gateway module guard: off, shadow, enforce | Accepted (partially implemented) |
| [ADR-0006](ADR-0006-pii-encryption-enc-v2-and-hmac-blind-index.md) | Field-level PII encryption (`enc:v2`) and HMAC blind index | Accepted (partially implemented) |
| [ADR-0007](ADR-0007-audit-sha256-hash-chain-append-only.md) | Append-only audit log with per-tenant SHA-256 hash chain | Accepted (partially implemented) |
| [ADR-0008](ADR-0008-async-commands-202-and-queue-worker.md) | Asynchronous commands: 202 plus command id, queue worker | Accepted (implemented) |
| [ADR-0009](ADR-0009-maker-checker-enforced-in-the-consumer.md) | Maker-checker enforced in the consumer | Accepted (partially implemented) |
| [ADR-0010](ADR-0010-money-as-integer-minor-units.md) | Money as integer minor units, strings on the wire | Accepted (implemented) |
| [ADR-0011](ADR-0011-pgbouncer-transaction-pooling-and-connection-budget.md) | PgBouncer transaction pooling and connection budget | Accepted (implemented) |
| [ADR-0012](ADR-0012-one-image-three-isolation-tiers.md) | One image, three target isolation tiers | Proposed (target, not built) |

## Process

1. **When to write one.** Any decision that is hard to reverse, crosses service boundaries, or changes a security, tenancy, data or integration invariant.
2. **Number and name.** Next free `ADR-NNNN`, file `ADR-NNNN-kebab-title.md`. Numbers are never reused.
3. **Format.** Front-matter (`doc_type: explanation`, `status`, `grounded_in`), then Status, Context, Decision, Consequences. Consequences must state known gaps and debt honestly, with evidence paths or defect ids.
4. **Verify against code** before marking a status. Use `Accepted (implemented)`, `Accepted (partially implemented)`, `Proposed`, `Superseded by ADR-NNNN` or `Deprecated`.
5. **Review.** Raise through a PR reviewed by the Architecture owner; security-relevant ADRs also need a Security reviewer.
6. **Change by superseding.** Do not rewrite history: add a new ADR, mark the old one superseded and link both ways. Corrections of fact (for example a gap closed) may edit Consequences in place and bump `last_updated`.
7. **Keep in sync.** When the SAD's Decisions section changes, update or add the matching ADR.
