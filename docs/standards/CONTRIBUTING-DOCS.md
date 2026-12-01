---
title: "Documentation Contribution & Review Workflow"
doc_type: standard
status: draft
owner: Platform Docs
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/AGENT-GIT-WORKFLOW.md
  - docs/QA-GATES.md
  - CONTRIBUTING.md
  - .github/CODEOWNERS
  - .github/workflows/ci.yml
  - docs/standards/DOC-STANDARD.md@origin/bundle/docs-w1
---

# Documentation Contribution & Review Workflow

## 1. Purpose

This standard is the operational backbone of docs-as-code for CivitasOne: how a document moves from author to published, who owns and reviews it, which gates it passes, how freshness is measured, and how it is retired. It operationalises the doc rules in `docs/standards/DOC-STANDARD.md` (Wave-1 bundle, branch `origin/bundle/docs-w1`) and reuses the repo's existing git and QA conventions rather than inventing new ones.

Legend: items marked **(existing)** are grounded in repo files cited inline. Items marked **(proposed)** are not installed or wired anywhere. They are marked `⚠ ASSUMPTION — verify`.

## 2. Scope

In: all Markdown docs under `docs/`, and root docs (`README.md`, `CONTRIBUTING.md`). Out: code comments, OpenAPI generation, and the doc content rules themselves (see `DOC-STANDARD.md`). Applies to all segments (`govt_dept`, `psu`, `section8`, `msme`, `education`).

## 3. Lifecycle

### 3.1 Flow

author → branch → PR → independent review → merge → publish

| Step | What happens | Source |
|---|---|---|
| Author | Write from the `DOC-STANDARD.md` template; front-matter at line 1; ground claims in repo paths. | DOC-STANDARD §4-7 |
| Branch | Never edit `main`. Create an isolated worktree from `origin/main`: `git fetch origin && git worktree add <root>/<topic> -b docs/<topic> origin/main`. Docs-only branches use the `docs/` prefix. | (existing) `docs/AGENT-GIT-WORKFLOW.md` rules 1-2; `CONTRIBUTING.md` Branch Naming |
| Commit | Conventional Commits, e.g. `docs(<scope>): <description>`. Stage by explicit path, never `git add .`. Commit early, push early. | (existing) `CONTRIBUTING.md` Commit Convention; `AGENT-GIT-WORKFLOW.md` rules 4-5 |
| PR | `git push -u origin docs/<topic>` then `gh pr create --base main`. Read PR numbers from `gh pr list`, never guess. If `gh` is unauthenticated, hand over the compare link. | (existing) `AGENT-GIT-WORKFLOW.md` rules 5-6 |
| Review | An independent reviewer applies section 5. | section 5 |
| Merge | Only after approval; CI green. Merge is by someone other than the author. | (existing) `AGENT-GIT-WORKFLOW.md` rule 5; `CONTRIBUTING.md` Review Process |
| Publish | Merge to `main` is the publication event today: the file in `main` is the published doc. | ⚠ ASSUMPTION — verify: no docs site build or deploy job exists in `.github/workflows/` (ci, dr-drill, nightly, perf-k6, release, security, update-visual-baselines). A rendered site (section 6.3) is proposed. |

### 3.2 Status transitions

`draft → in-review → approved → superseded` (from `DOC-STANDARD.md` §5).

| Transition | Trigger | Who sets it | Where recorded |
|---|---|---|---|
| (new) → `draft` | First commit of the doc | Author | front-matter |
| `draft` → `in-review` | PR opened, review requested, author has self-checked the section 5 checklist | Author | front-matter in the PR |
| `in-review` → `approved` | Reviewer sign-off; CI green; no unresolved load-bearing `⚠ ASSUMPTION` | Reviewer approves; the status edit lands in the merging PR | front-matter + Change log |
| `approved` → `superseded` | A replacement is approved; see section 8 | Author of the replacement | front-matter (`superseded_by`) + Change log |

The author never approves their own doc. A material edit to an `approved` doc re-enters the flow: bump `version`, set `status: in-review` in the PR, and return to `approved` on merge.

### 3.3 Sub-agent rule

Where documents are drafted by delegated agents, the supervising agent owns all git operations; sub-agents get a disjoint file allowlist and do not run `git add`, `commit`, `push`, `stash` or `reset` (existing: `AGENT-GIT-WORKFLOW.md` rule 7). Verify independently rather than trusting a report (rule 8).

## 4. Roles & ownership

### 4.1 Roles

| Role | Responsibility |
|---|---|
| Author | Drafts, self-checks, opens the PR, addresses review comments. Never merges own PR. |
| Reviewer | Independent of the author. Applies the section 5 checklist. Records approval. |
| Doc owner | The role named in front-matter `owner`. Accountable for freshness (section 7) and answers questions. Owner is a role, not a person (DOC-STANDARD §4). |
| Platform Docs | Owns this standard, the template, the lint config and the staleness report. |

Review count today: documentation requires 1 reviewer (existing: `CONTRIBUTING.md` Review Process). A doc that changes an architecture, security or compliance claim should also be reviewed by the owning team (proposed).

### 4.2 CODEOWNERS model

Existing state: `.github/CODEOWNERS` has a global owner `@civitasone/core-team`, a few platform paths and three service paths (`finance-team`, `hr-team`, `procurement-team`). It has no rules for most of `docs/`. ⚠ ASSUMPTION — verify: the team handles below beyond those already in that file are illustrative; confirm which GitHub teams exist before adopting.

Proposed ownership by `docs/` area (the directories exist at origin/main `363327c17`; the owning teams are assumed):

| Area | Proposed owner |
|---|---|
| `docs/architecture/`, `docs/design/`, `docs/ARCHITECTURE.md` | platform |
| `docs/security/`, `docs/compliance/` | security/compliance |
| `docs/runbooks/`, `docs/operations/` | platform/operations |
| `docs/product/`, `docs/specs/` | product, with the module team per `docs/specs/<module>/` |
| `docs/user-manual/` | docs team |
| `docs/qa/`, `docs/uat/`, `docs/audits/` | QA |
| `docs/standards/` | docs team (Platform Docs) |

Example snippet (illustrative, NOT installed; do not copy to `.github/CODEOWNERS` without confirming teams):

```text
# EXAMPLE ONLY - proposed docs/ ownership. Last matching pattern wins.
/docs/                       @civitasone/docs-team
/docs/architecture/          @civitasone/platform
/docs/design/                @civitasone/platform
/docs/security/              @civitasone/security
/docs/compliance/            @civitasone/security
/docs/runbooks/              @civitasone/platform
/docs/operations/            @civitasone/platform
/docs/user-manual/           @civitasone/docs-team
/docs/standards/             @civitasone/docs-team
```

### 4.3 Independent-reviewer rule

1. The author never self-merges and never self-approves (existing: `AGENT-GIT-WORKFLOW.md` rule 5 "the maker approving its own change"; `DOC-STANDARD.md` §5, §9).
2. Fixes requested in review go back to the original author, not to the reviewer, so nobody reviews their own fix (consistent with the maker/checker rule).
3. Merge only when approved, or when the user has asked for it explicitly (`AGENT-GIT-WORKFLOW.md` rule 5). If `gh` is not authenticated, do not merge by another route.
4. Reviewers verify the PR's identity: head branch matches the topic, and the diff contains no out-of-scope hunks.

## 5. Review SLAs & checklist

### 5.1 Turnaround targets

⚠ ASSUMPTION — verify: no review SLA is defined in the repo. The following are proposed targets, to be ratified by Platform Docs.

| Event | Target (business days) |
|---|---|
| First reviewer response | 2 |
| Review complete (small doc, under ~300 lines) | 3 |
| Review complete (large doc or multi-doc bundle) | 5 |
| Author response to comments | 2 |
| Stale PR (no activity) | Flag after 10; close after 30 with a note |

### 5.2 Reviewer checklist

Extends `DOC-STANDARD.md` §9. Copy into the PR review.

- [ ] **PR identity**: head branch is the intended `docs/<topic>`; no out-of-scope hunks.
- [ ] **Front-matter** at line 1; `doc_type`, `status`, `owner` (a role), `version`, `last_updated`, `grounded_in` valid.
- [ ] **Placement and naming** correct for the doc type.
- [ ] **Sections** present in order; Gaps section present where required.
- [ ] **Grounding**: spot-check at least five claims against the cited paths; they exist and say what the doc says.
- [ ] **No fabricated behaviour**: partial, stubbed or unwired capabilities are listed as gaps; intent (BRD "shall") is not blended with behaviour (code "does").
- [ ] **Unverifiable claims** carry `⚠ ASSUMPTION — verify` and are repeated under "Assumptions & open questions".
- [ ] **No secrets**: no credentials, tokens, keys, connection strings with passwords, or real personal data; placeholders only.
- [ ] **Style-guide conformance**: plain English, active voice, ISO dates, INR / lakh / crore conventions, repo-relative links.
- [ ] **Docs-only**: no code, config, schema or lockfile changes in the diff.
- [ ] **CI green** on the PR (`.github/workflows/ci.yml`); check `gh pr checks`.
- [ ] **Change log**, `version` and `last_updated` updated; status transition valid.
- [ ] For superseding PRs: `superseded_by` set and replacement exists (section 8).

## 6. Automated quality gates (all proposed, none wired)

Context: `docs/QA-GATES.md` defines the repo's gate model, in which a change cannot merge unless the gates pass, and is candid that some gates are "Exists, not wired". It also records that fake or unwired gates are worse than none. Docs gates below follow the same honesty: **none of them exist today**; today the review checklist is enforced by human review only. ⚠ ASSUMPTION — verify.

### 6.1 Vale style-lint gate (proposed)

Lint prose in `docs/**/*.md` against the Microsoft and Google style packages. Start in non-blocking (warning) mode, as other gates in `QA-GATES.md` ratchet from non-blocking to blocking; tune rules to the house style (INR, lakh/crore, "⚠ ASSUMPTION" markers) before promoting to blocking.

Example `.vale.ini` (illustrative, NOT installed; ⚠ ASSUMPTION — verify package names and versions at adoption):

```ini
# EXAMPLE ONLY - proposed .vale.ini for docs-as-code. Not installed.
StylesPath = .vale/styles
MinAlertLevel = warning

# Fetch with `vale sync`
Packages = Microsoft, Google

[docs/**/*.md]
BasedOnStyles = Microsoft, Google
# House conventions that the generic guides would flag
Google.Headings = NO
Microsoft.Headings = NO
Google.WordList = warning
# Skip generated and point-in-time material
TokenIgnores = (`[^`]+`), (⚠ ASSUMPTION — verify)
BlockIgnores = (?s)(```.*?```)
```

A project vocabulary (`.vale/styles/config/vocabularies/CivitasOne/accept.txt`) would hold product and acronym terms (for example module and service names). ⚠ ASSUMPTION — verify.

### 6.2 Front-matter and link-check gates (proposed)

| Gate | Checks | Mode |
|---|---|---|
| Front-matter lint | Line 1 is `---`; all mandatory fields from `DOC-STANDARD.md` §4 present; `doc_type` and `status` in the allowed enums; `owner` is not a personal name (heuristic); `last_updated` is ISO 8601; `superseded_by` set when `status: superseded`. | Start non-blocking; legacy docs without front-matter exempt until next edit (per DOC-STANDARD) |
| `grounded_in` path check | Each cited repo path exists in the PR's tree (strip `:line`, `@sha`, `#PR`). | Blocking on new and changed docs |
| Link check | Repo-relative links resolve; external links checked on a schedule rather than per PR to avoid flaky failures. | Relative: blocking; external: nightly (`.github/workflows/nightly.yml` is the existing nightly slot) |
| Secret scan | Existing pre-commit secret scan already applies (`QA-GATES.md` gate 0). Confirm it covers `docs/`. | ⚠ ASSUMPTION — verify |
| Docs-only diff | PRs on `docs/*` branches must not touch non-doc paths (bypass label for exceptions). | Proposed |

### 6.3 Publish (proposed)

⚠ ASSUMPTION — verify: a rendered docs site (static site generator) is not defined anywhere; options include building from `docs/` on merge to `main`. Until decided, Markdown in `main` is the published form.

## 7. Freshness & metrics

### 7.1 Inputs

Every doc carries `last_updated` and `owner` in front-matter (DOC-STANDARD §4), which are sufficient to compute staleness without extra metadata. `last_updated` is the date of the last substantive change, so wording-only or link-only fixes do not reset the clock.

### 7.2 Freshness SLA per doc type

⚠ ASSUMPTION — verify: all intervals below are proposals; the repo defines none.

| `doc_type` | Review interval | Trigger-based review |
|---|---|---|
| `reference` content (`catalogue`, API/data reference) | Quarterly | Any change to the thing catalogued |
| `architecture` | Quarterly | Any ADR or boundary change |
| `frs` | Each release of the module | Module behaviour change |
| `brd` | Per release | Scope change |
| `compliance` | Per audit cycle or regulation change | New or amended statute or guideline |
| `runbook`, `ops_guide` | Semi-annually, and after each incident or drill that used it | Infrastructure change; DR drill (`.github/workflows/dr-drill.yml`) |
| `manual` | Per release that changes the UI | Screen or workflow change |
| `register` | Updated with each change to the tracked items; checked monthly | n/a |
| `standard` | Annually | Process change |

A doc is **stale** when `today - last_updated` exceeds its interval. A review that finds the doc still correct updates `last_updated` and adds a Change log row ("reviewed, no change"); this counts as a substantive confirmation, not a wording fix.

### 7.3 Staleness report (proposed)

A scheduled job (⚠ ASSUMPTION — verify: could run in `nightly.yml` or a new workflow) walks `docs/**/*.md`, parses front-matter, and emits a table: path, `doc_type`, `owner`, `last_updated`, interval, days overdue. Output goes to a report file or issue, grouped by owner role. Legacy docs without front-matter are counted separately as "unmanaged".

### 7.4 Metrics

| Metric | Definition | Notes |
|---|---|---|
| Front-matter coverage | Docs with valid front-matter / all docs under `docs/` | Baseline is low because legacy docs adopt on next edit |
| Freshness rate | Non-stale docs / managed docs | Per owner and per type |
| Status mix | Count by `draft`, `in-review`, `approved`, `superseded` | Long-lived `draft` or `in-review` indicates stalled work |
| Review turnaround | PR open to approval (days) vs section 5.1 | From GitHub PR data |
| Open assumptions | Count of `⚠ ASSUMPTION` markers in `approved` docs | Should trend toward zero on load-bearing claims |
| **Coverage (docs vs modules)** | Modules with at least one `approved` doc of each required type (FRS, user manual, runbook) / total modules | Module list from `services/` (68 entries at `363327c17` incl. non-module dirs, ⚠ ASSUMPTION — verify the definition of "module"); module-to-doc mapping from `docs/specs/<module>/`, `docs/user-manual/`, `docs/runbooks/` |

Metrics are advisory, to direct effort; they do not gate merges.

## 8. Deprecation & superseding

1. Never delete a replaced doc; keep it for history (DOC-STANDARD §5).
2. In the **replacement** PR: the new doc cites the old one in `grounded_in` or its Purpose, and lists what changed.
3. In the **same PR** edit the old doc's front-matter:

```yaml
status: superseded
superseded_by: docs/<path-to-replacement>.md
```

4. Add a one-line banner under the title of the old doc: "Superseded by `<path>` on <date>." Add a Change log row.
5. Update inbound links and indexes to the replacement (a link check, section 6.2, finds the stragglers).
6. Retiring a doc with no replacement: set `status: superseded`, point `superseded_by` at the doc that now covers the topic, or at this standard's "retired" note if none. ⚠ ASSUMPTION — verify: no `retired` status exists in the standard; this draft reuses `superseded` and does not add a fifth status.
7. Deletion from the repo is reserved for content that must not be retained (for example an accidentally committed secret), and then follows the incident process, not this one.

## 9. Translation & localization workflow (stub)

Status: stub. ⚠ ASSUMPTION — verify everything in this section; the repo defines no docs localization process. Check `apps/web` i18n assets before choosing tooling.

- **Source of truth**: English (DOC-STANDARD §8). Translations are derived and never merged before the English source is `approved`.
- **Target languages**: Hindi first, then regional languages by customer need. Which regional languages and in what order is an open question for Product.
- **Candidates**: `manual` (end-user) docs and user-facing notices first; architecture, compliance and runbooks stay English.
- **Layout (proposed)**: `docs/user-manual/<lang>/NN-<MODULE>.md` with ISO 639-1 codes (`hi`, `bn`, `ta`, ...).
- **Front-matter additions (proposed)**: `lang: hi` and `translation_of: <path of English source>@<source version>`; the translation's `status` follows the same lifecycle.
- **Sync rule**: when the English source's `version` changes in major or minor, translations become stale until re-reviewed. The staleness report (7.3) compares `translation_of` version to the source version.
- **Review**: a fluent reviewer who is not the translator signs off, plus the normal docs reviewer for structure. Machine translation may produce a first draft only if labelled and human-reviewed.
- **Terms**: a glossary per language for domain terms (for example statutory and finance vocabulary) kept alongside the translations.

## 10. Assumptions & open questions

- ⚠ ASSUMPTION — verify: `DOC-STANDARD.md` is read from `origin/bundle/docs-w1` and may change or not merge as written; this doc tracks it. Owner: Platform Docs.
- ⚠ ASSUMPTION — verify: Vale, front-matter lint, link check, docs-only gate, staleness report and docs site are all proposals; none is wired in `.github/workflows/`. Owner: Platform Docs.
- ⚠ ASSUMPTION — verify: CODEOWNERS teams for docs areas, and whether the GitHub teams exist. Owner: Platform Docs.
- ⚠ ASSUMPTION — verify: review SLAs and freshness intervals. Owner: Platform Docs.
- ⚠ ASSUMPTION — verify: whether branch protection enforces "required CODEOWNER review" for `docs/`. Not inspected. Owner: Platform / repo admin.
- Open: when `DOC-STANDARD.md` is merged to `main`, should it and this doc cross-link by repo-relative path (currently cited by branch). Owner: Platform Docs.
- Open: whether the 1-reviewer rule for documentation (`CONTRIBUTING.md`) should rise to 2 for `compliance` and `security` docs.

## 11. Change log

| Version | Date | Author role | Summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Platform Docs | Initial draft |
