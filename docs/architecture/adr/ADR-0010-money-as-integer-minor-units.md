---
title: "ADR-0010: Money as integer minor units (paise), strings on the wire"
doc_type: explanation
status: "Accepted (implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/design/INTEGRATION-ARCH.md
  - docs/smarttransfer/adr/0019-event-contract-policy.md
  - docs/design/SECURITY-ARCH.md
---

# ADR-0010: Money as integer minor units (paise), strings on the wire

- **Status:** Accepted (implemented)
- **Related:** [ADR-0003](ADR-0003-transactional-outbox-over-sqs.md); SmartTransfer ADR-0019 (event-contract policy); `INTEGRATION-ARCH.md` section 2.2.3

## Context

Floating-point money produces rounding differences that fail government audit and reconciliation (GFR 2017 financial precision). JavaScript numbers lose integer precision beyond 2^53.

## Decision

Amounts are stored as integer minor units (bigint paise). On the wire, in events and APIs, money is a **string** field whose name ends in `Minor`, accompanied by a required `currency` (schema v2). Contracts must not carry floats for money.

## Consequences

Positive: exact arithmetic, safe for values at or above 2^53, uniform across services and events.

Known debt:

- The wire rule is enforced by typed `defineContract` schemas, which exist only for SmartTransfer, `ap-intake` and `tenant-lifecycle`. All other topics follow naming convention only, so conformance elsewhere is unproven and was not audited fleet-wide.
- Older payloads and some services may still carry decimal fields; the SAD records the convention, not a fleet-wide scan.
