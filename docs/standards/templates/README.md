---
title: "Documentation Templates and the Diátaxis Model"
doc_type: standard
status: draft
owner: Platform Docs
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/standards/DOC-STANDARD.md
---

# Documentation Templates and the Diátaxis Model

## Purpose

This directory holds the fill-in-the-blanks templates authors start from. They implement the doc types and mandatory front-matter defined in `docs/standards/DOC-STANDARD.md`, organised by the Diátaxis content model so each document does one job.

## Scope

Applies to new docs under `docs/`. Copy a template, rename it per the naming rule of its type in DOC-STANDARD section 3, fill it in, delete the HTML guidance comments, and follow the status lifecycle and review checklist in that standard.

## Diátaxis in one screen

Diátaxis splits documentation into four modes, by what the reader needs right now. Never mix modes in one document.

| Mode | Reader's need | Voice | Answers |
|---|---|---|---|
| Tutorial | Learn by doing | "We will..." guided lessons | Can you teach me? |
| How-to | Get a task done | Imperative steps | How do I do X? |
| Reference | Look up facts | Neutral, complete, tables | What exactly is X? |
| Explanation | Understand why | Discursive, contextual | Why is it this way? |

## Which template to pick

| I need to... | Diátaxis mode | Template | `doc_type` (per DOC-STANDARD) |
|---|---|---|---|
| Teach a newcomer step by step | Tutorial | `TEMPLATE-tutorial.md` | `manual` |
| Document an operator procedure or end-user task | How-to | `TEMPLATE-howto.md` | `runbook` (operators) or `manual` (end users) |
| List APIs, config, schema, modules, entitlements | Reference | `TEMPLATE-reference.md` | `catalogue` |
| Explain architecture, a concept or a decision (ADR) | Explanation | `TEMPLATE-explanation.md` | `architecture` |
| Capture business requirements | Requirements (intent) | `TEMPLATE-brd.md` | `brd` |
| Specify a module's behaviour | Reference-style spec | `TEMPLATE-frs.md` | `frs` |
| Announce what changed in a release | Reference-style log | `TEMPLATE-release-notes.md` | `register` |

The `doc_type` enum is fixed by DOC-STANDARD section 4 (`brd|frs|catalogue|architecture|compliance|runbook|ops_guide|manual|register|standard`); the Diátaxis modes map onto it as shown. Compliance, ops guide, register and standard docs without a dedicated template start from the nearest one and the section skeleton in DOC-STANDARD section 6.

## Rules every template inherits

- Front-matter at line 1 with the exact fields and order from the standard.
- H2 order: Purpose, Scope, type-specific body, Assumptions & open questions, Change log. A Gaps section is required for frs, catalogue, architecture and compliance.
- Grounding rule: cite real repo paths; absent or partial capability goes under Gaps; unverifiable claims are marked `⚠ ASSUMPTION — verify`.
- No secrets or real personal data.

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Mapping of tutorial, how-to, reference, explanation and release notes onto the existing `doc_type` enum is this README's choice; DOC-STANDARD may later add dedicated values. | Platform Docs | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial templates and README |
