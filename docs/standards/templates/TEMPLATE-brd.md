---
title: "<Human-readable title>"
doc_type: brd
status: draft
owner: <role, not a person's name>
segments: []   # e.g. [govt_dept, psu, section8, msme, education]; [] = segment-agnostic
version: 0.1.0
last_updated: YYYY-MM-DD
grounded_in:
  - <repo-relative path, optionally :line or @short-sha or #PR>
---

# <Title>

<!-- TEMPLATE: BRD (business requirements: why, who, outcomes, constraints). Requirements state intent ("shall"); do not describe current behaviour. Delete all HTML comments and unused placeholders before moving status to in-review.
Rules (docs/standards/DOC-STANDARD.md): cite real repo paths for every claim about system behaviour, mark the unverifiable as "⚠ ASSUMPTION — verify", never invent numbers/URLs/statute sections, no secrets or real personal data (use <REDACTED>, example.gov.in). -->

## Purpose

<!-- 2-5 sentences: what this doc is for and who reads it. -->

## Scope

<!-- What is in and explicitly out, including which segments and modules. -->

## Background & problem statement

<!-- The business problem or opportunity, in business language. -->

## Stakeholders

| Stakeholder (role) | Interest / concern | Involvement |
|---|---|---|
| <role> | <...> | <sponsor / approver / user / consulted> |

## Business objectives

<!-- Numbered, measurable where possible. Only state figures you can source. -->

1. <objective>

## Requirements

| ID | Statement ("The business shall ...") | Priority (MUST/SHOULD/MAY) | Segments | Rationale |
|---|---|---|---|---|
| BR-001 | <...> | MUST | <all or list> | <...> |

## Constraints

<!-- Regulatory, budget, timeline, technology, data-residency, organisational. Cite statutes only with a source. -->

## Dependencies & risks

| ID | Item | Impact | Mitigation | Owner role |
|---|---|---|---|---|
| R-001 | <...> | <...> | <...> | <role> |

## Success measures

| Measure | Target | How measured |
|---|---|---|
| <KPI> | <target, sourced or marked ⚠ ASSUMPTION — verify> | <method> |

## Assumptions & open questions

<!-- Every "⚠ ASSUMPTION — verify" claim made above, plus each unknown, with an owner role where known. Write "None" if there are none. -->

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | <...> | <role> | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | YYYY-MM-DD | <role> | Initial draft |
