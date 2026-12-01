---
title: "ADR-0003: Transactional outbox over SQS for cross-service events"
doc_type: explanation
status: "Accepted (implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/design/INTEGRATION-ARCH.md
  - docs/smarttransfer/adr/0019-event-contract-policy.md
  - packages/outbox/src/index.ts
  - services/queue-service/src/bus.ts
  - services/audit-service/migrations/0024_outbox_messages_drop_rls.sql
---

# ADR-0003: Transactional outbox over SQS for cross-service events

- **Status:** Accepted (implemented)
- **Related:** [ADR-0001](ADR-0001-per-service-postgres-force-rls.md), [ADR-0008](ADR-0008-async-commands-202-and-queue-worker.md); SmartTransfer ADR-0019 (event-contract policy, `docs/smarttransfer/adr/`); source principle I3 in `INTEGRATION-ARCH.md`

## Context

Sixty-six independently deployable databases cannot share a transaction. Publishing to the bus directly from a request handler creates a dual-write: the row can commit and the publish fail (lost event), or the publish succeed and the commit roll back (phantom event).

## Decision

HTTP for reads, bus for writes, with outbox and inbox:

- **Producer.** The business change and an `_outbox.messages` row commit in one transaction. A relay (`startRelay`, `packages/outbox/src/index.ts:640`) publishes with bounded concurrency and sets `published_at` only after a successful publish. Audit topics publish with `requireSubscribers: true`.
- **Bus.** SQS-backed (`services/queue-service/src/bus.ts`): each subscribing service gets its own queue per topic (fan-out without SNS), a `-dlq` companion, and redrive after `SQS_MAX_RECEIVE_COUNT` (default 5) receives.
- **Consumer.** Runs in each service's `*-worker`, calls `markProcessed` for idempotent inbox dedupe, and records outcomes in `_inbox.command_results` (see ADR-0008). A malformed envelope (envelopes carry `tenantId`) is dead-lettered before any handler runs; `NonRetryableError` goes straight to DLQ.

Alternatives (distributed transactions, synchronous cross-service writes) were not recorded in source; they are rejected here only by the constraint above (SAD assumption 7).

## Consequences

Positive: reliable at-least-once delivery, visible command outcomes, services stay decoupled.

Known debt:

- **Eventual consistency; no ordering across topics** (FIFO only on `.fifo` topics).
- **Orphaned events.** 35 topics are emitted but never consumed, baselined at an orphan ratchet of 946 (`docs/ORPHAN-EVENTS-FOLLOWUP.md`). Examples: refund disbursement never reaches the ledger (DEF-24), municipal posting gaps (DEF-25), `court.case.created` vs `court.case.registered` (DEF-16), dead legal clearance gate (DEF-32). Correctness depends on every emitted topic having a real consumer.
- **Contracts are mostly convention.** Typed `defineContract` schemas exist for SmartTransfer, `ap-intake` and `tenant-lifecycle` only.
- **Relay fragility.** `_outbox.messages` has RLS dropped by design (ADR-0001) and regressed on a pilot database, silently stalling the relay for days; a relay backlog-age alarm is still advisable.
- Kafka adapter in `queue-service` is a stub; SQS/LocalStack is the only working bus. Only workflow-service has an application-level DLQ admin and requeue API.
- Topic counts (616 topics) are from an audit snapshot and were not re-derived.
