---
title: "<Human-readable title>"
doc_type: register
status: draft
owner: <role, not a person's name>
segments: []   # e.g. [govt_dept, psu, section8, msme, education]; [] = segment-agnostic
version: 0.1.0
last_updated: YYYY-MM-DD
grounded_in:
  - <repo-relative path, optionally :line or @short-sha or #PR>
---

# <Title>

<!-- TEMPLATE: Release notes. doc_type is register (living, dated list of changes). One file per release. Delete all HTML comments and unused placeholders before moving status to in-review.
Rules (docs/standards/DOC-STANDARD.md): cite real repo paths for every claim about system behaviour, mark the unverifiable as "⚠ ASSUMPTION — verify", never invent numbers/URLs/statute sections, no secrets or real personal data (use <REDACTED>, example.gov.in). -->

## Purpose

<!-- 2-5 sentences: what this doc is for and who reads it. -->

## Scope

<!-- What is in and explicitly out, including which segments and modules. -->

## Release summary

| Field | Value |
|---|---|
| Release | <version / tag> |
| Date | YYYY-MM-DD |
| Build / commit | `<short-sha>` |
| Segments affected | <list or all> |
| Upgrade impact | <none / config change / migration / downtime> |

<!-- 2-4 sentence plain-language summary of the release. -->

## Added

| ID | Change | Module | Source (PR / path) |
|---|---|---|---|
| <ID> | <what users can now do> | <module> | #<PR> |

## Changed

| ID | Change | Module | Source (PR / path) |
|---|---|---|---|
| <ID> | <what behaves differently, and how> | <module> | #<PR> |

## Fixed

| ID | Fix | Module | Source (PR / path) |
|---|---|---|---|
| <ID> | <symptom that no longer occurs> | <module> | #<PR> |

## Deprecated / removed

<!-- Anything going away, with the replacement and the date or version. "None" if none. -->

## Security

<!-- Security-relevant fixes, described without exploit detail. "None" if none. -->

## Upgrade notes

<!-- Migrations, config/env changes, manual steps, rollback considerations. Link the relevant runbook. -->

## Known issues

| ID | Issue | Workaround | Status |
|---|---|---|---|
| <ID> | <...> | <...> | <open/planned> |

## Assumptions & open questions

<!-- Every "⚠ ASSUMPTION — verify" claim made above, plus each unknown, with an owner role where known. Write "None" if there are none. -->

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | <...> | <role> | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | YYYY-MM-DD | <role> | Initial draft |
