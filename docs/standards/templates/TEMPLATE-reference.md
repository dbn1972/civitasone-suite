---
title: "<Human-readable title>"
doc_type: catalogue
status: draft
owner: <role, not a person's name>
segments: []   # e.g. [govt_dept, psu, section8, msme, education]; [] = segment-agnostic
version: 0.1.0
last_updated: YYYY-MM-DD
grounded_in:
  - <repo-relative path, optionally :line or @short-sha or #PR>
---

# <Title>

<!-- TEMPLATE: Reference (Diátaxis: information-oriented). doc_type is catalogue for enumerated facts (modules, entitlements, config, schema); use architecture only for design docs. Delete all HTML comments and unused placeholders before moving status to in-review.
Rules (docs/standards/DOC-STANDARD.md): cite real repo paths for every claim about system behaviour, mark the unverifiable as "⚠ ASSUMPTION — verify", never invent numbers/URLs/statute sections, no secrets or real personal data (use <REDACTED>, example.gov.in). -->

## Purpose

<!-- 2-5 sentences: what this doc is for and who reads it. -->

## Scope

<!-- What is in and explicitly out, including which segments and modules. -->

## Overview

<!-- One paragraph on what is catalogued and how to read the tables. Neutral, factual, no instruction or opinion. -->

## Entries

<!-- Structure mirrors the thing described (alphabetical or by module). Consistent columns. Every row cites its source path. -->

| ID | Name | Description | Type / default | Segment applicability | Source (path) |
|---|---|---|---|---|---|
| <ID> | <name> | <what it is> | <type, default> | <segments or all> | `<path>` |

## Detail: <entry name>

<!-- Optional per-entry detail: parameters, request/response shape, constraints, errors. -->

| Field | Type | Required | Constraints | Notes |
|---|---|---|---|---|
| <field> | <type> | <yes/no> | <...> | <...> |

```text
<synthetic example only; no real data or secrets>
```

## Mapping rules

<!-- How entries relate (e.g. module to entitlement, config to env var). -->

## Gaps

<!-- Required. Entries that are partial, stubbed, mocked or unwired, or that exist in intent but not in code. Write "none found" only after checking. -->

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
