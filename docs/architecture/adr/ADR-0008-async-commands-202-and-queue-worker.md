---
title: "ADR-0008: Asynchronous commands - 202 Accepted with a command id, executed by a queue worker"
doc_type: explanation
status: "Accepted (implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - packages/outbox/src/index.ts
  - services/queue-service/src/bus.ts
  - docs/design/INTEGRATION-ARCH.md
  - docs/API-GUIDE.md
---

# ADR-0008: Asynchronous commands - 202 Accepted with a command id, executed by a queue worker

- **Status:** Accepted (implemented)
- **Related:** [ADR-0003](ADR-0003-transactional-outbox-over-sqs.md)

## Context

Writes span services with separate databases, may call slow external systems (PFMS, GSTN, payment gateways) and must survive restarts. Doing the work inline in the HTTP request ties client latency and correctness to every downstream.

Terminology note: the platform's identifier is `commandId` (the outbox message id), not `task_id`.

## Decision

REST plus CQRS (`INTEGRATION-ARCH.md` I2, API-GUIDE section 3.1):

- `GET` is a query (200, never mutates). `POST`, `PUT`, `PATCH` and `DELETE` are commands that return **`202 {commandId/id, status:"accepted", correlationId}`**.
- The command is published through the outbox (ADR-0003) and executed by the owning service's `*-worker` process, never inline in the HTTP handler.
- The caller resolves the 202 by polling the resource, subscribing to the event, or looking up the outcome by `commandId`. Outcomes are recorded in `_inbox.command_results` by the shared dispatch loop (`onOutcome` hook in `services/queue-service/src/bus.ts`) and read through `getCommandOutcome(tenantId, commandId)` as `succeeded | rejected | failed` (G-ASYNC-1, `packages/outbox/src/index.ts`).
- Process model: each service runs an HTTP process and a worker process (about 134 PM2 processes on the pilot).

## Consequences

Positive: resilient to downstream slowness, retries and DLQ are uniform, maker-checker can be enforced in the consumer (write path) so a bypassed API cannot approve (violations surface as `NonRetryableError` `MAKER_CHECKER_VIOLATION` and a `rejected` outcome).

Known debt:

- Clients and UIs must handle eventual outcomes; not every `202` endpoint wires `onOutcome` plus a status route yet (adopting a service is "one callback and one GET route").
- Several 202 endpoints accept success without confirmation or have no real consumer: payments on client-supplied references (DEF-02, DEF-03), refund disbursement with no ledger consumer (DEF-24). "Maker-checker everywhere" is not uniformly true (SAD Gaps item 3).
- The command-outcome table was added late; outcomes of commands rejected before it are not queryable.
