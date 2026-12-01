---
title: "ADR-0009: Maker-checker enforced in the consumer (write path)"
doc_type: explanation
status: "Accepted (partially implemented)"
owner: Architecture
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/design/SECURITY-ARCH.md
  - docs/compliance/SOD-AND-AUDIT-INTEGRITY.md
  - packages/outbox/src/index.ts
  - docs/DEFECT-REMEDIATION-REPORT.md
---

# ADR-0009: Maker-checker enforced in the consumer (write path)

- **Status:** Accepted (partially implemented)
- **Related:** [ADR-0008](ADR-0008-async-commands-202-and-queue-worker.md); `docs/design/SECURITY-ARCH.md` section 6.2; GFR 2017 control mapping in `docs/COMPLIANCE.md`

## Context

Government financial and HR controls require segregation of duties: the person who initiates a record cannot approve it. A check only in the HTTP route can be bypassed by anything that publishes the command directly.

## Decision

Maker-checker is a pattern, not a single library, applied across about 30 services. The decisive check runs in the queue consumer that performs the state change, so a bypassed or forged API call cannot approve its own work. A violation throws `NonRetryableError` with code `MAKER_CHECKER_VIOLATION`, the message goes to the DLQ without retry, and the command outcome resolves to `rejected` (see `_inbox.command_results`, ADR-0008).

## Consequences

Positive: the control sits on the single write path and its rejection is visible to the caller.

Known debt:

- **Not uniform.** The claim "maker-checker everywhere" is not true: refund has no separation of duties and no validation against the original payment (DEF-08, DEF-15); project fund release is created already approved (DEF-28); reject of `payroll_run` and `asset_disposal` tasks dispatches no command (DEF-31).
- No shared library, so each service re-implements it and drift is likely.
- Payments accepted on client-supplied references in 16 municipal services and vendor licensing (DEF-02, DEF-03, Critical) show that the pattern is not a substitute for server-side confirmation.
