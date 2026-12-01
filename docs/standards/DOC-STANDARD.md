---
title: "CivitasOne Documentation Standard & Template"
doc_type: standard
status: draft
owner: Platform Docs
segments: []
version: 0.1.1
last_updated: 2026-12-01
grounded_in:
  - docs/ (directory layout as of origin/main 363327c17)
  - docs/STANDARDS.md
  - docs/design/HLD.md
  - docs/gap-ledger/README.md
  - .github/workflows/ci.yml
---

# CivitasOne Documentation Standard & Template

## 1. Purpose

This is the house standard for every document produced in the CivitasOne documentation campaign. It fixes the doc types, locations, naming, front-matter, lifecycle, section skeleton, grounding rule and review checklist, so documents are uniform, reviewable and trustworthy.

It complements `docs/STANDARDS.md` (engineering standards for code). It does not override `/CLAUDE.md`.

## 2. Scope

Applies to all new docs under `docs/`. Existing docs are not rewritten in bulk; they adopt this standard when next materially edited. Segments referred to throughout: `govt_dept`, `psu`, `section8`, `msme`, `education`.

## 3. Documentation taxonomy

Existing top-level `docs/` subdirectories were inventoried at origin/main `363327c17` (`architecture`, `design`, `compliance`, `runbooks`, `operations`, `user-manual`, `product`, `reference`, `specs`, `security`, `gap-ledger`, `gap-closure`, `audits`, `qa`, `uat`, `steering`, `smarttransfer`). Types map onto them where possible; new subdirs are marked (new).

| Type (`doc_type`) | Purpose | Lives in | Naming |
|---|---|---|---|
| `brd` | Business requirements: why, who, outcomes, constraints | `docs/product/` | `<TOPIC>-BRD.md` |
| `frs` | Per-module functional spec: behaviours, rules, roles, screens, APIs | `docs/specs/<module>/` (new subdirs per module) | `FRS-<MODULE>.md` |
| `catalogue` | Enumerated entitlements, segments, modules and their mapping | `docs/catalogue/` (new) | `CAT-<SUBJECT>.md` (e.g. `CAT-MODULES.md`, `CAT-SEGMENT-ENTITLEMENTS.md`) |
| `architecture` | HLD, LLD, SAD, cloud, data, security, integration architecture | `docs/design/` (existing HLD/LLD/SAD/CLOUD-ARCH/DATA-ARCH/SECURITY-ARCH live here); older notes in `docs/architecture/` | `<KIND>.md` upper-case, e.g. `HLD.md`, `DATA-ARCH.md` |
| `compliance` | Statutory/regulatory mapping and evidence (GIGW, VAPT, DPDP, CAG, etc.) | `docs/compliance/` | `<REGIME>-<SUBJECT>.md` |
| `runbook` | Step-by-step procedure for an operator to handle a specific event or task | `docs/runbooks/` | `<service-or-topic>.md` lower-case, as existing |
| `ops_guide` | Operations guide: install, deploy, monitor, backup, SLOs | `docs/operations/` | `<TOPIC>-OPERATIONS.md` |
| `manual` | End-user manual for a role/module, plain language, task oriented | `docs/user-manual/` | `NN-<MODULE>.md`, numeric prefix as existing |
| `register` | Living tracked list (risks, gaps, assumptions, decisions, backlog) | `docs/registers/` (new); gap ledger stays in `docs/gap-ledger/` | `REG-<SUBJECT>.md` |
| `standard` | Binding rules for how work or docs are done | `docs/standards/` (new); legacy `docs/STANDARDS.md` stays | `<SUBJECT>-STANDARD.md` |

Other existing top-level dirs, outside the typed mapping above: `docs/api/` (API reference, e.g. `openapi.yaml`), `docs/prompts/` (engineering prompts), `docs/screenshots/` (captured UI assets). This inventory is representative, not exhaustive; types without a listed home use the nearest existing dir.

Naming exception: the one existing file in `docs/operations/` is `SLO-SLI-RUNBOOKS.md`, which does not match `<TOPIC>-OPERATIONS.md`; it adopts the convention on next edit.

Rules: one doc, one type. A doc that mixes types is split. Generated or point-in-time reports (audits, UAT, QA) stay in their existing dirs and use `doc_type: register` or the nearest type; they must still carry front-matter.

## 4. Mandatory front-matter

Every doc starts at line 1 with a YAML block, in this order:

```yaml
---
title: "<Human-readable title>"
doc_type: <brd|frs|catalogue|architecture|compliance|runbook|ops_guide|manual|register|standard>
status: <draft|in-review|approved|superseded>
owner: <role, not a person's name>
segments: [<govt_dept|psu|section8|msme|education>, ...]   # [] if segment-agnostic
version: <semver, e.g. 0.1.0>
last_updated: <YYYY-MM-DD>
grounded_in:
  - <repo path, optionally @commit or #PR>
  - ...
---
```

Field rules:
- `owner` is a role (e.g. "Platform Docs", "Finance Module Lead"), never an individual.
- `segments` lists only segments the doc is specific to; an empty array means applies to all.
- `version`: patch for wording, minor for content additions, major for changed meaning.
- `last_updated` is the date of the last substantive change, ISO 8601.
- `grounded_in` is non-empty for every type except `standard` that is purely procedural. Paths are repo-relative and must exist at the cited commit. Prefer `path` or `path:line`; add `@<short-sha>` when the claim is commit-sensitive.
- When `status: superseded`, add `superseded_by: <path>`.

## 5. Status lifecycle

`draft → in-review → approved → superseded`

| Status | Meaning / gate to enter |
|---|---|
| `draft` | Author is writing. May contain open ⚠ ASSUMPTION markers. Not to be relied on by other docs or by customers. |
| `in-review` | PR open and review requested. Gate: front-matter valid, all sections present, review checklist (section 9) self-checked by author. |
| `approved` | Reviewer sign-off recorded and PR merged. Gate: checklist passes, CI green, no unresolved ⚠ ASSUMPTION markers on load-bearing claims (remaining ones must be listed in "Assumptions & open questions"). |
| `superseded` | Replaced by a newer doc or version. Gate: `superseded_by` set; the file is kept for history, not deleted. |

Status changes are made in the PR that changes the doc, and recorded in the Change log. The author does not approve their own doc.

## 6. Required section skeleton

Every doc uses these H2 sections in this order. Type-specific body sections go in the middle.

1. **Purpose**: what this doc is for and who reads it (2-5 sentences).
2. **Scope**: what is in and explicitly out, including which segments and modules.
3. **Type-specific body** (see below).
4. **Assumptions & open questions**: every ⚠ ASSUMPTION, every unknown, with an owner role where known.
5. **Change log**: table of `version | date | author role | summary`.

Suggested body by type:
- `brd`: Stakeholders · Business objectives · Requirements (ID, statement, priority) · Constraints · Success measures.
- `frs`: Roles & permissions · Functional behaviours (ID'd) · Business rules · Data & events · API surface · Segment variations · Gaps.
- `catalogue`: Table of entries (ID, name, description, segment applicability, source path) · Mapping rules · Gaps.
- `architecture`: Context · Components · Data flow · Cross-cutting concerns (tenancy, security, resilience) · Decisions & trade-offs · Gaps.
- `compliance`: Requirement/control list · Mapping to implementation (path) · Evidence · Gaps and remediation.
- `runbook`: Trigger/symptoms · Preconditions · Numbered steps with expected output · Rollback · Escalation · Verification.
- `ops_guide`: Topology · Install/deploy · Monitoring & SLOs · Backup/restore · Routine tasks · Troubleshooting.
- `manual`: Who this is for · Task-by-task how-to (screens, fields, outcomes) · Common errors · Glossary.
- `register`: Table with ID, item, status, owner role, date, source · Update rules.
- `standard`: Rules (MUST/SHOULD) · Rationale · Enforcement · Examples.

A **Gaps** subsection is required in `frs`, `catalogue`, `architecture` and `compliance` docs, even if it states "none found".

## 7. The grounding rule

1. **Cite real paths.** Every factual claim about system behaviour (what the product does, endpoints, tables, events, roles, limits, configs) cites a repo path that exists, e.g. `services/<svc>/src/...` or `db/migrations/...`, with `path:line` or `@sha` where practical. Inline as `(src: <path>)` or in a Sources column.
2. **Gaps, not fiction.** If the product does not do something, or it is partial, stub, mocked or unwired, say so in a Gaps section. Never describe a capability as present because a BRD, roadmap or neighbouring doc says it should be.
3. **Mark the unverifiable.** Anything you could not confirm from the repo or a cited source is written as `⚠ ASSUMPTION — verify` followed by the claim, and is repeated in "Assumptions & open questions".
4. **Distinguish intent from behaviour.** Requirements ("shall") come from BRDs; behaviour ("does") comes from code. Do not blend them.
5. **No invented specifics.** No made-up numbers, SLAs, section/rule numbers of statutes, screen names, URLs, or customer facts. Quote statutes only when you can cite the source.
6. **Segment claims** state which segment they hold for; if only verified for one, say so.

## 8. Content hygiene

- No real secrets, credentials, tokens, keys, connection strings with passwords, or real personal data. Use placeholders such as `<REDACTED>` and `example.gov.in`. Seed or test data shown must be clearly synthetic.
- Docs are written in English, plain, active voice; Indian numbering/currency conventions (INR, lakh/crore) where figures appear; ISO dates.
- Diagrams are Mermaid in the file or files under a sibling `diagrams/` directory.
- Link with repo-relative paths. Do not link to the live environment.

## 9. Review checklist

Reviewers (never the author) confirm each item:

- [ ] Front-matter present at line 1, all mandatory fields valid; `doc_type`, `status`, `owner` (role) conform.
- [ ] File is in the correct directory and follows the naming convention for its type.
- [ ] Required sections present in order; Gaps section present where required.
- [ ] Spot-check at least five claims against the cited paths: they exist and say what the doc says.
- [ ] No fabricated behaviour: absent or partial capabilities appear as gaps.
- [ ] Unverifiable statements carry `⚠ ASSUMPTION — verify` and are listed under open questions.
- [ ] No real secrets, credentials or personal data.
- [ ] Diff is docs-only (no code, config, schema or lockfile changes).
- [ ] CI green on the PR (`.github/workflows/ci.yml`).
- [ ] Change log and `version`/`last_updated` updated.

## 10. Template

Copy, fill and delete guidance in brackets.

```markdown
---
title: "[Title]"
doc_type: [type]
status: draft
owner: [Role]
segments: []
version: 0.1.0
last_updated: [YYYY-MM-DD]
grounded_in:
  - [repo/path]
---

# [Title]

## Purpose
[Why this doc exists and who reads it.]

## Scope
[In / out; segments; modules.]

## [Type-specific body sections]
[Claims cite sources: (src: services/x/src/y.ts:42).]

### Gaps
[What the product does not (fully) do. "None found" if so.]

## Assumptions & open questions
- ⚠ ASSUMPTION — verify: [claim] (owner: [role])

## Change log
| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | [YYYY-MM-DD] | [Role] | Initial draft |
```

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: `docs/catalogue/`, `docs/registers/`, `docs/specs/<module>/` and `docs/standards/` are proposed new locations; no existing doc defines them. Owner: Platform Docs.
- ⚠ ASSUMPTION — verify: whether a CI lint for front-matter will be added; today the checklist is enforced by human review only. Owner: Platform Docs.
- Open: whether legacy docs (e.g. `docs/design/HLD.md`, which uses a table header rather than YAML front-matter) are retrofitted in bulk or on next edit. This draft chooses on next edit.

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial draft |
| 0.1.1 | 2026-12-01 | Platform Docs | Note api/prompts/screenshots dirs, inventory non-exhaustive, ops naming exception |
