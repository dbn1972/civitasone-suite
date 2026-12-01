---
title: "<Human-readable title>"
doc_type: runbook
status: draft
owner: <role, not a person's name>
segments: []   # e.g. [govt_dept, psu, section8, msme, education]; [] = segment-agnostic
version: 0.1.0
last_updated: YYYY-MM-DD
grounded_in:
  - <repo-relative path, optionally :line or @short-sha or #PR>
---

# <Title>

<!-- TEMPLATE: How-to / runbook (Diátaxis: task-oriented). doc_type is runbook for operator procedures; use manual for end-user task guides. Delete all HTML comments and unused placeholders before moving status to in-review.
Rules (docs/standards/DOC-STANDARD.md): cite real repo paths for every claim about system behaviour, mark the unverifiable as "⚠ ASSUMPTION — verify", never invent numbers/URLs/statute sections, no secrets or real personal data (use <REDACTED>, example.gov.in). -->

## Purpose

<!-- 2-5 sentences: what this doc is for and who reads it. -->

## Scope

<!-- What is in and explicitly out, including which segments and modules. -->

## Trigger / symptoms

<!-- When to use this procedure: alert name, symptom, or the task being requested. -->

## Preconditions

<!-- Access/roles needed, tools, environment (never the live primary checkout unless the procedure is explicitly for it), required approvals, maintenance window. -->

- [ ] <precondition>

## Steps

<!-- Numbered, imperative, one action per step. Show the exact command in a code block with placeholders, and the expected output. Do not explain theory here; link to an explanation doc. -->

1. <Action.>

   ```bash
   <command with <PLACEHOLDERS>>
   ```

   *Expected output:* <...>

2. <Action.>

## Verify

<!-- How to confirm success: command/query/screen and the expected result. -->

## Rollback

<!-- How to undo, step by step, and when to stop and roll back instead of pressing on. State clearly if a step is irreversible. -->

1. <Rollback action.>

## Escalation

<!-- Who (role) to contact and what information to bring if the procedure fails. -->

## Related

<!-- Links to reference and explanation docs. -->

## Assumptions & open questions

<!-- Every "⚠ ASSUMPTION — verify" claim made above, plus each unknown, with an owner role where known. Write "None" if there are none. -->

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | <...> | <role> | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | YYYY-MM-DD | <role> | Initial draft |
