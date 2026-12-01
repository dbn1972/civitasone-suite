---
title: "<Human-readable title>"
doc_type: architecture
status: draft
owner: <role, not a person's name>
segments: []   # e.g. [govt_dept, psu, section8, msme, education]; [] = segment-agnostic
version: 0.1.0
last_updated: YYYY-MM-DD
grounded_in:
  - <repo-relative path, optionally :line or @short-sha or #PR>
---

# <Title>

<!-- TEMPLATE: Explanation (Diátaxis: understanding-oriented). doc_type is architecture for HLD/LLD/ADR-style docs. Delete all HTML comments and unused placeholders before moving status to in-review.
Rules (docs/standards/DOC-STANDARD.md): cite real repo paths for every claim about system behaviour, mark the unverifiable as "⚠ ASSUMPTION — verify", never invent numbers/URLs/statute sections, no secrets or real personal data (use <REDACTED>, example.gov.in). -->

## Purpose

<!-- 2-5 sentences: what this doc is for and who reads it. -->

## Scope

<!-- What is in and explicitly out, including which segments and modules. -->

## Context

<!-- The problem, background and forces at play. Why this topic matters. -->

## Concept / design

<!-- Explain how it works and why it is shaped this way. Discursive prose is fine here; do not turn it into steps (how-to) or tables of facts (reference). -->

```mermaid
flowchart LR
  A[<component>] --> B[<component>]
```

## Components

<!-- Each component and its responsibility, with source path. -->

| Component | Responsibility | Source (path) |
|---|---|---|
| <name> | <...> | `<path>` |

## Data flow

<!-- How data and events move through the components. -->

## Cross-cutting concerns

<!-- Tenancy, security, resilience, observability, compliance as relevant. -->

## Decisions & trade-offs

<!-- ADR-style records. Keep intent (decided) separate from behaviour (observed in code). -->

### Decision <N>: <title>

- **Status:** <proposed | accepted | superseded>
- **Context:** <forces>
- **Decision:** <what was chosen>
- **Alternatives considered:** <options and why rejected>
- **Consequences:** <positive and negative>

## Gaps

<!-- Required. Where code diverges from this design: partial, stubbed, mocked, unwired. -->

## Further reading

<!-- Links to related tutorials, how-tos and reference docs. -->

## Assumptions & open questions

<!-- Every "⚠ ASSUMPTION — verify" claim made above, plus each unknown, with an owner role where known. Write "None" if there are none. -->

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | <...> | <role> | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | YYYY-MM-DD | <role> | Initial draft |
