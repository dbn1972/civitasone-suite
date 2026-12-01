---
title: "CivitasOne Documentation Standard & Template"
doc_type: standard
status: draft
owner: Platform Docs
segments: []
version: 1.0.0
last_updated: 2026-12-01
grounded_in:
  - docs/ (directory layout as of origin/main 363327c17)
  - docs/STANDARDS.md
  - docs/design/HLD.md
  - docs/gap-ledger/README.md
  - .github/workflows/ci.yml
  - docs/standards/STYLE-GUIDE.md
  - docs/standards/CONTRIBUTING-DOCS.md
  - docs/standards/INFORMATION-ARCHITECTURE.md
  - docs/standards/templates/README.md
---

# CivitasOne Documentation Standard & Template

## 1. Purpose

This is the house standard for every document produced in the CivitasOne documentation campaign. It fixes the doc types, locations, naming, front-matter, lifecycle, section skeleton, grounding rule and review checklist, so documents are uniform, reviewable and trustworthy.

It complements `docs/STANDARDS.md` (engineering standards for code). It does not override `/CLAUDE.md`.

This standard is the hub of the documentation standards set. Section 11 lists the companion standards that it points to; where a companion already defines a thing, this standard cites it rather than restating it.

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
| `tutorial` | Learning-oriented lesson that takes a newcomer through a complete, safe exercise | `docs/user-manual/` (end users) or `docs/runbooks/` (operators) | As the host directory |
| `how-to` | Task-oriented steps to achieve one goal for a reader who already knows the basics | `docs/user-manual/` (end users), `docs/runbooks/` (operators) | As the host directory |
| `reference` | Information-oriented, neutral, complete lookup facts (API, config, schema) | `docs/reference/`, `docs/api/` | `<SUBJECT>-REFERENCE.md` or as the host directory |
| `explanation` | Understanding-oriented discussion of concepts, design and decisions (incl. ADRs) | `docs/architecture/`, `docs/design/` | `<TOPIC>.md` upper-case |
| `release-notes` | What changed in a release, for readers deciding whether and how to upgrade | ⚠ ASSUMPTION — verify: location not yet fixed; existing changelogs are `CHANGELOG.md` (root) and `docs/uat/CHANGELOG.md` | `RELEASE-NOTES-<version>.md` |

Other existing top-level dirs, outside the typed mapping above: `docs/api/` (API reference, e.g. `openapi.yaml`), `docs/prompts/` (engineering prompts), `docs/screenshots/` (captured UI assets). This inventory is representative, not exhaustive; types without a listed home use the nearest existing dir.

Naming exception: the one existing file in `docs/operations/` is `SLO-SLI-RUNBOOKS.md`, which does not match `<TOPIC>-OPERATIONS.md`; it adopts the convention on next edit.

### 3.1 Diátaxis content model

The four Diátaxis modes (defined in `docs/standards/templates/README.md`) map onto doc types and templates as follows. Never mix modes in one document; the Diátaxis types are used when a doc is purely one mode, and the original types remain for requirement, specification and governance docs.

| Diátaxis mode | `doc_type` | Template (`docs/standards/templates/`) |
|---|---|---|
| Tutorial | `tutorial` | `TEMPLATE-tutorial.md` |
| How-to | `how-to` | `TEMPLATE-howto.md` |
| Reference | `reference` | `TEMPLATE-reference.md` |
| Explanation | `explanation` | `TEMPLATE-explanation.md` |
| (release communication) | `release-notes` | `TEMPLATE-release-notes.md` |
| (requirements, specification) | `brd`, `frs` | `TEMPLATE-brd.md`, `TEMPLATE-frs.md` |

Types without a dedicated template (`catalogue`, `architecture`, `compliance`, `runbook`, `ops_guide`, `manual`, `register`, `standard`) start from the nearest template and the section skeleton in section 6. `catalogue` is a reference-mode type, `architecture` an explanation-mode type, and `runbook` and `manual` are how-to or tutorial mode depending on content; new docs should prefer the Diátaxis value when the doc is purely one mode.

Rules: one doc, one type. A doc that mixes types is split. Generated or point-in-time reports (audits, UAT, QA) stay in their existing dirs and use `doc_type: register` or the nearest type; they must still carry front-matter.

## 4. Mandatory front-matter

Every doc starts at line 1 with a YAML block, in this order:

```yaml
---
title: "<Human-readable title>"
doc_type: <brd|frs|catalogue|architecture|compliance|runbook|ops_guide|manual|register|standard|tutorial|how-to|reference|explanation|release-notes>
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
- `doc_type` values `tutorial`, `how-to`, `reference`, `explanation` and `release-notes` were added in v1.0.0 (section 3.1). They resolve the open mapping question in `docs/standards/templates/README.md`.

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

Skeletons for the Diátaxis types and `release-notes` are in their templates under `docs/standards/templates/`; they keep the same Purpose, Scope, body, Assumptions & open questions, Change log order.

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

## 11. Freshness, ownership and metrics

### 11.1 Freshness SLA per doc type

Review intervals are defined in `docs/standards/CONTRIBUTING-DOCS.md` section 7.2; this table restates them for convenience and the companion is authoritative. They carry that doc's own caveat: ⚠ ASSUMPTION — verify, the intervals are proposals the repo does not yet enforce. The new Diátaxis types are not listed there; they inherit the interval of their nearest legacy type, per the "Inherits from" column. ⚠ ASSUMPTION — verify: this inheritance is proposed here, not defined in CONTRIBUTING-DOCS.

| `doc_type` | Review interval (per CONTRIBUTING-DOCS 7.2) | Inherits from |
|---|---|---|
| `catalogue`, `reference` | Quarterly | `reference` content row |
| `architecture`, `explanation` | Quarterly | `architecture` row |
| `frs` | Each release of the module | n/a |
| `brd` | Per release | n/a |
| `compliance` | Per audit cycle or regulation change | n/a |
| `runbook`, `ops_guide`, `how-to` (operators) | Semi-annually, and after each incident or drill that used it | `runbook` row |
| `manual`, `tutorial`, `how-to` (end users) | Per release that changes the UI | `manual` row |
| `release-notes` | Written per release, then not re-reviewed | ⚠ ASSUMPTION — verify; not in CONTRIBUTING-DOCS |
| `register` | Updated with each change to tracked items; checked monthly | n/a |
| `standard` | Annually | n/a |

A doc is stale when `today - last_updated` exceeds its interval (CONTRIBUTING-DOCS 7.2).

### 11.2 Ownership

`owner` is a role (section 4). The CODEOWNERS model for `docs/` lives in `docs/standards/CONTRIBUTING-DOCS.md` section 4.2.

### 11.3 Metrics

Freshness rate, front-matter coverage and docs-versus-modules coverage are defined in `docs/standards/CONTRIBUTING-DOCS.md` section 7.4. They are advisory and do not gate merges.

## 12. Companion standards

This standard is the hub. The companions below own the topics named; do not restate them in other docs.

| Companion | Owns |
|---|---|
| `docs/standards/STYLE-GUIDE.md` | House style: voice, terminology, formatting, dates and currency |
| `docs/standards/templates/` (start at `README.md`) | Fill-in starting points for each doc type and the Diátaxis model |
| `docs/standards/CONTRIBUTING-DOCS.md` | Authoring workflow, ownership and CODEOWNERS model, review SLAs, Vale gate, freshness and metrics |
| `docs/standards/INFORMATION-ARCHITECTURE.md` | Navigation structure and the docs site (proposal: `docs/mkdocs.yml`) |

## Assumptions & open questions

- ⚠ ASSUMPTION — verify: `docs/catalogue/`, `docs/registers/`, `docs/specs/<module>/` and `docs/standards/` are proposed new locations; no existing doc defines them. Owner: Platform Docs.
- ⚠ ASSUMPTION — verify: whether a CI lint for front-matter will be added; today the checklist is enforced by human review only. Owner: Platform Docs.
- Open: whether legacy docs (e.g. `docs/design/HLD.md`, which uses a table header rather than YAML front-matter) are retrofitted in bulk or on next edit. This draft chooses on next edit.

## Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial draft |
| 0.1.1 | 2026-12-01 | Platform Docs | Note api/prompts/screenshots dirs, inventory non-exhaustive, ops naming exception |
| 1.0.0 | 2026-12-01 | Platform Docs | Add Diátaxis `doc_type` values and content model (3.1), freshness SLA table, ownership and metrics pointers (11), companion standards hub (12). Status remains draft pending review |
