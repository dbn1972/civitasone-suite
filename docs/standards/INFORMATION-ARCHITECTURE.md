---
doc_type: standard
title: Documentation Information Architecture
status: draft
owner: Platform Docs
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - "ls docs/ and ls -d docs/*/ on a worktree of origin/main (363327c17)"
  - "ls of docs/{api,architecture,audits,compliance,design,gap-closure,operations,product,qa,reference,security,smarttransfer,specs,steering,uat,user-manual,runbooks}"
  - "origin/bundle/docs-w1:docs/DOC-REGISTER.md (Wave-1 register)"
---

# Documentation Information Architecture

How the CivitasOne documentation is organised, navigated and published. Items that are proposals or unverified are marked "⚠ ASSUMPTION — verify". The proposed site config is `docs/mkdocs.yml` (not wired to CI).

## 1. Observed starting point

- `docs/` has about 75 top-level entries, most of them flat UPPER-CASE `.md` files, many of them point-in-time audits and reports (dated 2026-06 to 2026-09).
- Subdirectories that exist today: `api`, `architecture`, `audits`, `compliance`, `design`, `gap-closure`, `gap-ledger`, `operations`, `product`, `prompts`, `qa`, `reference`, `runbooks`, `screenshots`, `security`, `smarttransfer`, `specs`, `steering`, `uat`, `user-manual`.
- `docs/standards/` did not exist before this file. Several subdirectories hold a single file (`api`, `audits`, `compliance`, `operations`, `steering`, `uat`).
- Result: a reader has to know the filename to find anything. This IA fixes that by organising by reader, not by file history.

## 2. Audience-based navigation

The portal top level is one section per reader. A document has exactly one home section and may be cross-linked from others.

| Audience | What they come for | Primary doc types | Today's sources | Planned or missing (see register) |
|---|---|---|---|---|
| Developer | Build, extend, integrate, test | Tutorial, how-to, API reference, architecture, ADR | `DEVELOPMENT.md`, `STANDARDS.md`, `TEST-INFRA.md`, `PLUGIN-SDK.md`, `architecture/`, `design/HLD.md`..`SAD.md`, `api/openapi.yaml`, `smarttransfer/` | Per-service API reference, platform ADRs |
| Operator / SRE | Deploy, run, monitor, recover | Runbook, how-to, reference | `DEPLOYMENT.md`, `INSTALLATION-OPERATIONS-GUIDE.md`, `SELF-HOSTING.md`, `runbooks/` (about 45 files), `operations/SLO-SLI-RUNBOOKS.md`, `architecture/CONNECTION-BUDGET.md` | DR/BCP, backup and restore, incident response |
| Administrator | Configure tenants, roles, modules | How-to, reference | `user-manual/10-ADMIN-SETTINGS.md`, `design/TENANT-PROFILE-SWITCH.md` | Tenant onboarding guide, entitlement/module catalogue, segment catalogue |
| End-user (staff / citizen) | Do daily work in a module | Tutorial, how-to, job aid, glossary | `user-manual/` (00-INDEX, 01..12) | Role quick-reference cards, FAQ/troubleshooting, chapters for uncovered modules |
| Compliance / Auditor | Evidence, controls, posture | Explanation, reference, checklist, policy | `COMPLIANCE.md`, `GIGW-COMPLIANCE-CHECKLIST.md`, `SECURITY.md`, `security/`, `compliance/`, `BANK-FILE-SIGNING.md` | Compliance pack (DPDP, CERT-In, GIGW 3.0, STQC), privacy/retention policy, WCAG/VPAT statement |
| Product | Scope, roadmap, gaps, status | BRD, FRS, roadmap, gap ledger | `product/`, `ROADMAP.md`, `SERVICES.md`, `gap-ledger/`, `gap-closure/`, `specs/` | Master BRD, per-module FRS |

Point-in-time reports (audits, UAT reports, readiness reports) are not audience docs. They go to an "Archive and reports" section reachable from the footer, so they do not pollute primary navigation.

## 3. Taxonomy: Diátaxis modes and doc types

| Mode | Purpose | Doc types | Home directory (existing, unless noted) |
|---|---|---|---|
| Tutorial | Learning by doing | Getting started, first-run walk-through | `user-manual/01-GETTING-STARTED.md`; developer quickstart: `development/` ⚠ ASSUMPTION — verify (new dir) |
| How-to | Achieve a task | Runbook, procedure, install guide, admin task | `runbooks/`, `operations/`, `design/INSTALL-GUIDE.md`, `user-manual/` chapters |
| Reference | Look up facts | OpenAPI, schema, service list, glossary, checklists | `api/`, `reference/`, `DATABASE-SCHEMA.md`, `SERVICES.md`, `user-manual/12-GLOSSARY.md` |
| Explanation | Understand why | Architecture, design, ADR, threat model, BRD | `architecture/`, `design/`, `product/`, `security/`, `smarttransfer/adr/` |

Types outside the four modes:

- Standards and templates: `standards/` (this file lives here).
- Program and delivery records (gap ledger, closure waves, specs): `gap-ledger/`, `gap-closure/`, `specs/`.
- Point-in-time reports: `audits/`, `qa/`, `uat/` and the dated top-level reports. ⚠ ASSUMPTION — verify: proposed to move into `audits/` or `reports/` in a later wave; this PR moves nothing.
- Agent prompts: `prompts/` (internal; excluded from the published site).

### Naming conventions

- Directories: lower-case, hyphenated (existing practice).
- Files: existing flat docs use `UPPER-CASE.md`; keep for existing files to avoid link breakage. New files: `UPPER-KEBAB.md` for top-level and design docs, `lower-kebab.md` for per-service runbooks (matches `runbooks/crm.md`).
- Point-in-time documents carry an ISO date suffix: `NAME-YYYY-MM-DD.md`. Living documents carry none.
- Every doc starts with the front-matter block used by the register: `doc_type`, `title`, `status`, `owner`, `version`, `last_updated`, `grounded_in`.
- Each directory has a `README.md` or `index.md` landing page. Today only `design/`, `reference/`, `runbooks/`, `smarttransfer/` have a README; `user-manual/` has `00-INDEX.md`; `steering/` has `00-STEERING-INDEX.md`.

## 4. Navigation and discoverability

- Landing pages: one portal home (`docs/index.md`, planned) with six audience cards; one landing page per section that lists its docs by mode (tutorial / how-to / reference / explanation).
- Cross-linking rules:
  1. Use relative Markdown links, never absolute URLs to the repo host.
  2. Every concept doc links to its how-to and reference counterpart ("Related" footer).
  3. Every runbook links up to its service architecture entry and to `SLO-SLI-RUNBOOKS.md`.
  4. A point-in-time report must link to the living doc that supersedes it, or state that none exists.
  5. A link check runs in the site build (see section 5).
- Glossary: single entry point is `user-manual/12-GLOSSARY.md` (plus `smarttransfer/glossary.md` for that domain). ⚠ ASSUMPTION — verify: promote to a top-level `reference/glossary.md` and make module glossaries link to it.
- Search: built-in MkDocs Material search (client-side, no external service). Page `description` or the first paragraph is the snippet, so each doc needs a one-line summary. Search must work on an air-gapped deployment since some tenants are self-hosted (see `SELF-HOSTING.md`).
- Status banners: front-matter `status` (draft / current / stale) renders as a banner on the page. ⚠ ASSUMPTION — verify: requires a small MkDocs hook or macros plugin.

## 5. Publishing layer (docs-as-code)

Recommendation: **MkDocs Material**, generating a static site from the existing Markdown. Reasons: the content is already Markdown with YAML front-matter; no React toolchain is needed in a repo that already carries a large Node workspace; built-in search, tabs, admonitions and versioning (mike). Docusaurus is the alternative if interactive MDX or React components are later wanted; it is not needed for the current content.

High-level flow:

1. Authors edit Markdown in `docs/` through a normal PR (feature branch, review, merge).
2. CI job on the PR: front-matter lint, markdown lint, link check, `mkdocs build --strict` (fails on broken nav entries and links). ⚠ ASSUMPTION — verify: job does not exist yet; to be added in a separate CI PR.
3. On merge to `main`: build and publish the static site to an internal host (Pages-style hosting or object storage behind the existing gateway). ⚠ ASSUMPTION — verify: target host is undecided.
4. Versioned docs per release tag using `mike`. ⚠ ASSUMPTION — verify.
5. Exclusions: `prompts/`, `screenshots/` raw captures, and anything with secrets or tenant data stay out of the published set.

The proposed config is `docs/mkdocs.yml`. It is a proposal only; nothing in CI references it.

## 6. Rollout

| Step | Change | Risk |
|---|---|---|
| 1 | Land this IA and the proposed `mkdocs.yml` (this PR) | None; docs only |
| 2 | Add landing `index.md` per section; front-matter on existing docs (Wave-1 register work) | Low |
| 3 | Add CI docs job (lint, links, strict build) | Medium: existing docs likely have broken links, expect a first-run cleanup |
| 4 | Publish internal site | Needs host decision |
| 5 | Move point-in-time reports to an archive section | Link breakage; needs redirects (mkdocs-redirects) |

## 7. Open questions

- Publishing host and access control for the site (internal-only vs tenant-facing end-user section). ⚠ ASSUMPTION — verify.
- Whether the operator manual (301 screens, Word) is brought into the repo; its location is unconfirmed in the register.
- Hindi / regional-language end-user docs: not assessed here. ⚠ ASSUMPTION — verify.
