---
title: "<Human-readable title>"
doc_type: frs
status: draft
owner: <role, not a person's name>
segments: []   # e.g. [govt_dept, psu, section8, msme, education]; [] = segment-agnostic
version: 0.1.0
last_updated: YYYY-MM-DD
grounded_in:
  - <repo-relative path, optionally :line or @short-sha or #PR>
---

# <Title>

<!-- TEMPLATE: FRS (per-module functional spec). Behaviour claims cite code; requirements cite the BRD; keep intent and behaviour distinct. Delete all HTML comments and unused placeholders before moving status to in-review.
Rules (docs/standards/DOC-STANDARD.md): cite real repo paths for every claim about system behaviour, mark the unverifiable as "⚠ ASSUMPTION — verify", never invent numbers/URLs/statute sections, no secrets or real personal data (use <REDACTED>, example.gov.in). -->

## Purpose

<!-- 2-5 sentences: what this doc is for and who reads it. -->

## Scope

<!-- What is in and explicitly out, including which segments and modules. -->

## Module overview

<!-- What the module does, its place in the suite, upstream/downstream modules. Link the governing BRD. -->

## Actors & permissions

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| <role> | <...> | <...> | `<path>` |

## Functional behaviours

<!-- One ID per behaviour. Include main flow, alternate flows and error flows. -->

### FR-<MOD>-001: <behaviour name>

- **Trigger / precondition:** <...>
- **Main flow:**
  1. <...>
- **Alternate / error flows:** <...>
- **Postcondition:** <...>
- **Source (path):** `<path>`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-<MOD>-001 | <...> | `<path>` |

## Data & events

<!-- Entities, key fields, state transitions, emitted/consumed events. -->

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| <name> | <fields> | <...> | `<path>` |

## API surface

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| <GET/POST...> | `<route>` | <...> | <role> | `<path>` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-<MOD>-001 | <category> | <sourced figure or ⚠ ASSUMPTION — verify> | <how tested> |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| <govt_dept / psu / section8 / msme / education> | <...> | <yes/no> |

## Acceptance criteria

<!-- Testable, one or more per functional behaviour. -->

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-<MOD>-001 | Given <...>, when <...>, then <...> | FR-<MOD>-001 |

## Gaps

<!-- Required. Behaviours that are partial, stubbed, mocked or unwired, and requirements not yet built. Write "none found" only after checking. -->

| Item | State | Evidence (path) |
|---|---|---|
| <...> | <partial/stub/missing> | `<path>` |

## Assumptions & open questions

<!-- Every "⚠ ASSUMPTION — verify" claim made above, plus each unknown, with an owner role where known. Write "None" if there are none. -->

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | <...> | <role> | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | YYYY-MM-DD | <role> | Initial draft |
