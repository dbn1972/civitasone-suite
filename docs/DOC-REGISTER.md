---
doc_type: register
title: Documentation Register & Gap Report
status: draft
owner: Platform Docs
version: 0.3.3
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - "ls docs/ (top-level, ~75 entries)"
  - "for d in product compliance architecture api runbooks operations reference design qa audits gap-closure gap-ledger standards; ls docs/$d"
  - "ls *.md (repo root)"
  - "ls docs/{user-manual,specs,steering,security,uat,smarttransfer,prompts}"
  - "ls docs/{BRD,ENTITLE,SEGMENT}* -> no match (v0.1 probe; superseded by the v0.2 git cat-file check below)"
  - "git cat-file -e origin/main:<path> for each path marked merged (v0.2, origin/main d684962a8)"
---

# Documentation Register & Gap Report

## v0.3.3 refresh to signed build `ba7acd11` (2026-12-30) — supersedes blocks below on conflict

This version reconciles the deliverable doc set against the UAT-signed build **`ba7acd11`** (full `ba7acd115ad521549b298d7c71f21b725569d412`, 2026-12-28). Where this block conflicts with any block or table row below, **this block wins**. Grounded in a worktree of `origin/main` @ `f73da12ac` and in repo source (`services/*`, `ecosystem.config.js`, `docs/api/openapi.yaml`).

### Authoritative fleet counts (re-derived from source, 2026-12-30)
- **68** directory entries under `services/` (includes `adapters`, which has no `package.json` — a shared container dir).
- **67** service directories carry a `package.json`.
- **66** DB-backed services = distinct `civitas_*` names in `ecosystem.config.js` (`queue-service` has none).
- ~**134** PM2 processes in the pilot (66 HTTP + 66 workers + queue + web); 1388 Drizzle tables; 1733 migration files.
- Both "67 service directories" and "68 service directories" appear in the docs and are each internally honest (different derivations, each stated at use) — not a contradiction.

### RETRACTION — the 2026-12-02 DEPLOYMENT.md gap note below is now STALE
The note under "Genuinely remaining" saying *"`docs/DEPLOYMENT.md` still carries stale '32 services/databases' counts"* is itself out of date. Verified 2026-12-30: `docs/DEPLOYMENT.md` on `origin/main` already carries accurate counts (67 service dirs / 66 databases / ~134 PM2) plus an explicit fleet-count caveat. That doc-currency follow-up is **CLOSED**.

### This refresh wave (merged to main)
- **#2848** architecture — `docs/architecture/SYSTEM-ARCHITECTURE.md` re-stamped (`last_updated` 2026-12-30, `build_ref: ba7acd11`), status **draft → approved**. Legacy `docs/ARCHITECTURE.md` / `docs/PLATFORM-ARCHITECTURE.md` (no front-matter, already accurate, already superseded-bannered to SYSTEM-ARCHITECTURE.md) and the ADR set (left untouched; statuses range over Accepted / Accepted-partially-implemented, with ADR-0012 a Proposed target).
- **#2850** install + deployment — `docs/DEPLOYMENT.md`, `docs/INSTALLATION.md`, `docs/design/INSTALL-GUIDE.md` re-stamped and moved to **approved**; `docs/INSTALLATION-OPERATIONS-GUIDE.md` re-stamped but left **draft** (it is the legacy guide, superseded by canonical `INSTALLATION.md`). All counts verified already-correct (no numbers changed).
- **#2849** manuals — the 23 `docs/user-manual/` chapters plus `docs/admin-guide/ADMINISTRATOR-GUIDE.md` re-stamped, status **draft → in-review** (NOT approved: these are experiential end-user/admin manuals whose step-by-step accuracy is gated on owner / UAT module sign-off; final approval is owner-gated).
- **#2847** api — `docs/API-GUIDE.md` stale "33 Fastify microservices" / "full suite is 33 services" corrected to the authoritative counts (66 DB-backed across 67 dirs) + a documented-build line; `docs/api/API-REFERENCE.md` re-stamped and moved to **approved** after correcting stale static-scan coverage numbers (it now states 4221 path keys / 5312 operations across 66 services, no request/response schemas). `docs/api/openapi.yaml` left unchanged (recently regenerated, counts accurate, no-schemas limitation already honestly labelled in its `info.description`).

### Approval-pass outcome (register item 4, partially addressed)
- **Moved to `approved`** (source-verified technical deliverables, no unresolved core-claim assumptions): SYSTEM-ARCHITECTURE.md, api/API-REFERENCE.md, INSTALLATION.md, design/INSTALL-GUIDE.md, DEPLOYMENT.md. (Each may carry disclosed, clearly-labelled open assumptions about unbuilt AWS target state; those are scoped and non-blocking.)
- **Moved to `in-review`** (owner/UAT-gated functional accuracy): the 23 user-manual chapters + ADMINISTRATOR-GUIDE.md.
- **Left `draft`**: INSTALLATION-OPERATIONS-GUIDE.md (legacy). **Left untouched**: the ADR set (mixed Accepted / partially-implemented statuses; ADR-0012 is a Proposed target).

### Still open (owner/engineering-gated)
- **OpenAPI schema enrichment** (register items 1 & 5): `openapi.yaml` remains path/method/tag-only with no request/response schemas. Enrichment is an engineering task (static zod extraction or spec authoring), deferred; the honest limitation label stays in the file.
- **Commercial-pack sign-offs & currency caveats** (register item 5): pricing, CERT-In primary source, on-call tooling liveness, shard provisioning — await their named owners.
- Final owner approval of the user/admin manuals (lift `in-review` → `approved`) pending the UAT sign-off packet.

## v0.3 reconciliation (2026-12-01) — supersedes stale rows below

This version reconciles the register against the merged state on `origin/main` plus the docs-final-wave bundle. Many rows in the tables below (Section A–H) were authored before this documentation campaign's own output merged and are now out of date. **Where a table row conflicts with this block, this block wins.** Each path below was confirmed present on the bundle (`git cat-file -e`).

### Now merged / built (closes the 🔴 rows below)
- **Per-module FRS** — 35 specs at `docs/specs/<module>/FRS.md`, covering ~60 of 68 services. Grouped FRS: `municipal-services` (16 ULB services, incl. telephony/event rows), `engagement-platform` (cdp/loyalty/recommendation/journey). The 8 platform/infra services (adapters, install, location, metadata, plugin, policy, queue, theme) are covered by `docs/specs/platform-infrastructure/FRS.md`. → closes A/"Per-module FRS missing".
- **Compliance pack** — `docs/compliance/`: DPDP, CERT-IN-READINESS, GIGW-WCAG conformance statement (VPAT/accessibility), STQC readiness, DATA-LOCALISATION, SOD-AND-AUDIT-INTEGRITY, index (+ VAPT). → closes C/"compliance pack, privacy policy, accessibility statement missing".
- **Operations/DR** — `docs/operations/DR-BCP-PLAN.md`, `OPERATIONS-GUIDE.md`, `SLO-SLI-RUNBOOKS.md`, and new `INCIDENT-RESPONSE-ONCALL.md`. → closes E/"DR plan, backup-restore, incident-response missing".
- **Per-service API reference** — `docs/api/API-REFERENCE.md`. → closes B/"per-service API ref missing".
- **System Architecture + ADRs** — `docs/architecture/SYSTEM-ARCHITECTURE.md` and the ADR set `docs/architecture/adr/` (README + ADR-0001..0012). → closes B/"ADRs platform-wide missing".
- **User manual + enablement** — `docs/user-manual/` now 20 chapters (00-INDEX..19) plus `TRAINING-CURRICULUM.md`, `ROLE-QUICK-REFERENCE.md`, `IN-APP-HELP-FAQ.md`; `docs/admin-guide/ADMINISTRATOR-GUIDE.md`. → closes F/"user manual stale, role cards, training, in-app help, admin onboarding missing".
- **Traceability matrix** — `docs/qa/TRACEABILITY-MATRIX.md` (BRD→FRS→test). → closes D/"traceability matrix missing".
- **UAT plan + cases** — `docs/uat/UAT-TEST-PLAN.md`, `UAT-CASES.md` (110 scenarios). → closes D/"UAT test plan missing".
- **Commercial pack (draft)** — `docs/product/SLA-SUPPORT-TERMS.md`, `TENANT-ONBOARDING-PLAYBOOK.md`, `PRICING-EDITION-CATALOGUE.md`; all figures are owner-sign-off proposals. → closes H/"SLA, pricing, onboarding missing".
- **Defect remediation report** — `docs/DEFECT-REMEDIATION-REPORT.md` (93 defects).

### Genuinely remaining (true gap list as of 2026-12-01)

> **Update (2026-12-02): cold-start HANDOVER KIT added for an incoming team.** `docs/INSTALLATION.md` (canonical step-by-step install, grounded in the current install.sh), `docs/ONBOARDING-HANDOVER.md` (start-here index + pitfalls), `docs/reference/CONFIGURATION-REFERENCE.md` (68 ports/DBs, ~30 secrets, 11 config footguns; generator `scripts/docs/generate-config-reference.mjs`). The three legacy install docs were reconciled with canonical-path banners. Note: `docs/DEPLOYMENT.md` still carries stale "32 services/databases" counts (current ~66 DBs / 68 service dirs) — a known doc-currency follow-up.

> **Update (2026-12-01, later same day): items 1–3 below are now CLOSED.**
> - Item 1 (OpenAPI + DATABASE-SCHEMA refresh) — DONE, PR #2694: `docs/api/openapi.yaml` regenerated from source (66 svc / 5312 ops, honestly labelled as static-scanned, no schemas), `docs/DATABASE-SCHEMA.md` regenerated (66 DBs, 1388 tables) via new `scripts/docs/generate-db-schema.mjs`; also corrected the old "gateway owns no DB" claim (it owns `civitas_gateway`).
> - Item 2 (docs-enforcement CI) — DONE, PR #2693: `.github/workflows/docs-lint.yml` (front-matter lint on changed files, staleness + Vale advisory), `.vale.ini` + CivitasOne vocab, docs `CODEOWNERS`. Advisory-only, not a required check.
> - Item 3 (Wave-4 stale-doc triage) — DONE, PR #2692: 27 point-in-time reports marked HISTORICAL SNAPSHOT + 2 architecture docs superseded-pointed to SYSTEM-ARCHITECTURE.md (insert-only, links preserved).
> Only items 4–5 (owner/product decisions: draft→approved review pass; proposal/assumption sign-offs) remain.
1. **OpenAPI + DB schema refresh** — `docs/api/openapi.yaml` and `docs/DATABASE-SCHEMA.md` are stale vs current code/migrations; code-derived, larger effort.
2. **Docs enforcement in CI** — front-matter lint, Vale style gate, `.github/CODEOWNERS` for docs, staleness report are documented as proposals in CONTRIBUTING-DOCS.md but **not installed** (CI/settings work, owner-gated).
3. **Wave-4 stale-doc triage** — archive ~30 point-in-time 2026-06→09 audit/readiness/UAT reports into `docs/archive/` (not yet created) and consolidate overlaps (ARCHITECTURE vs PLATFORM-ARCHITECTURE; PLUGIN-SDK vs PLUGIN-DEVELOPER-GUIDE; two production-readiness reports; two coverage reassessments).
4. **Approval pass** — all new docs carry `status: draft`; a doc-owner review is needed to move them to `approved`, and the commercial-pack figures need product sign-off.
5. **Currency caveats** — proposal/⚠ASSUMPTION markers inside the new docs (CERT-In primary source, on-call tooling liveness, pricing, shard provisioning) await their named owners; this register's "OK/current" judgments on older living docs remain listing-level.



Living tracker for the documentation campaign. Inventory re-derived on 2026-12-01 from a worktree of `origin/main` (363327c17); v0.2 reconciles rows against `origin/main` d684962a8, where Wave 1 and the World-Class Uplift are merged (each path marked merged was confirmed with `git cat-file -e`). Anything not confirmed by the listings is marked "ASSUMPTION - verify".

Legend: Status = ✅ merged (on main, path verified) / OK current / STALE needs-update / MISSING to-build. Filename dates (2026-06 to 2026-09) on point-in-time audit/readiness reports mark them STALE against the current build. Content was not read for currency (listing-level triage only): "OK" means a maintained-looking living doc exists, not that its content was verified (ASSUMPTION - verify).

Observations: `docs/standards/` now exists on main (v0.1 observed it absent); `docs/compliance/` holds only one file; `docs/operations/` only one; `docs/api/` only `openapi.yaml`; `docs/uat/` only `CHANGELOG.md`; `docs/steering/` only an index.

## A. Product & functional

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| Master BRD (whole-platform) | docs/product/CIVITASONE-MASTER-BRD.md | BRD | ✅ merged | P1 | 1 | Platform Docs |
| Universal Service Designer BRD | docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-BRD.md | BRD | ✅ current (ASSUMPTION - verify) | P3 | 4 | Product |
| Universal Service Designer UX | docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-UX.md | UX spec | ✅ current (ASSUMPTION - verify) | P3 | 4 | Product |
| Segment catalogue (govt office / Sec 8 / MSME / PSU) | docs/product/SEGMENT-CATALOGUE.md (source fragments: docs/design/PSU-SEGMENT.md, MSME-COMMERCIAL.md, SECTION8-NONPROFIT-FINANCE.md, TENANT-PROFILE-SWITCH.md) | Catalogue | ✅ merged | P1 | 1 | Platform Docs |
| Entitlement / module catalogue | docs/product/ENTITLEMENT-MODULE-CATALOGUE.md | Catalogue | ✅ merged | P1 | 1 | Platform Docs |
| Per-module FRS (about 40 modules) | - (docs/gap-ledger/<module>.md are gap ledgers, not FRS) | FRS | 🔴 missing-to-build | P1 | 2 | Module owners |
| Services overview | docs/SERVICES.md | Reference | ⚠️ stale-needs-update (ASSUMPTION - verify vs service count) | P2 | 4 | Platform Docs |
| Roadmap | docs/ROADMAP.md | Roadmap | ⚠️ stale-needs-update (ASSUMPTION - verify) | P2 | 4 | Product |
| Works module uplift | docs/WORKS-MODULE-UPLIFT.md | Spec | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Works |
| Inventory/stock unification | docs/INVENTORY-STOCK-UNIFICATION.md | Spec | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Stock |
| Bharat Sampark RTM | docs/BHARAT-SAMPARK-RTM.md | Traceability | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Platform Docs |
| SmartTransfer design pack | docs/smarttransfer/ (README, adr, api-sketch, er-diagram, event-list, state-machines, open-items) | Design pack | ✅ current (ASSUMPTION - verify) | P3 | 4 | Estab |
| Zero-training UX uplift spec | docs/specs/zero-training-ux-uplift | Spec | ✅ current (ASSUMPTION - verify) | P3 | 4 | UX |
| Estab/Inv/Int go-live spec | docs/specs/estab-inv-int-go-live | Spec | ✅ current (ASSUMPTION - verify) | P3 | 4 | Estab |
| UX plain-language review | docs/UX-PLAIN-LANGUAGE-REVIEW.md | Review | ⚠️ stale-needs-update | P3 | 4 | UX |

## B. Architecture & technical

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| Architecture overview | docs/ARCHITECTURE.md | Architecture | ⚠️ stale-needs-update (ASSUMPTION - verify; platform now 100+ services) | P1 | 1 (deployment refresh) | Platform Docs |
| Platform architecture | docs/PLATFORM-ARCHITECTURE.md | Architecture | ⚠️ stale-needs-update (ASSUMPTION - verify; overlaps ARCHITECTURE.md) | P2 | 4 | Platform Docs |
| HLD / LLD / SAD | docs/design/HLD.md, LLD.md, SAD.md | Design | ✅ current (ASSUMPTION - verify) | P2 | 4 | Architecture |
| Cloud / Data / Infra-network / Integration / Security architecture | docs/design/CLOUD-ARCH.md, DATA-ARCH.md, INFRA-NETWORK.md, INTEGRATION-ARCH.md, SECURITY-ARCH.md | Design | ✅ current (ASSUMPTION - verify) | P2 | 4 | Architecture |
| Install guide (design) | docs/design/INSTALL-GUIDE.md | Guide | ✅ current (installer fixed PR #2610; ASSUMPTION - verify) | P2 | 1 | Platform Docs |
| ERP high-level architecture | docs/architecture/ERP-HIGH-LEVEL-ARCHITECTURE.md | Architecture | ✅ current (ASSUMPTION - verify) | P3 | 4 | Architecture |
| Multi-tenancy, hierarchy model, connection budget | docs/architecture/MULTI-TENANCY.md, HIERARCHY-MODEL.md, CONNECTION-BUDGET.md | Architecture | ✅ current (ASSUMPTION - verify) | P2 | 4 | Architecture |
| Platform review 2026-06 | docs/architecture/PLATFORM-REVIEW-2026-06.md | Point-in-time review | ⚠️ stale (June 2026) | P3 | 4 | Architecture |
| eOffice integration architecture/review/gap | docs/architecture/EOFFICE-*.md (4 files) | Architecture | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Architecture |
| MSME edition design | docs/architecture/MSME-EDITION-DESIGN.md | Design | ✅ current (ASSUMPTION - verify) | P3 | 4 | Architecture |
| Section 8 / PSU / tenant-profile design | docs/design/SECTION8-NONPROFIT-FINANCE.md, S8-G1-CTC.md, S8-G2-COMPONENTS.md, PSU-SEGMENT.md, TENANT-PROFILE-SWITCH.md | Design | ✅ current (ASSUMPTION - verify) | P2 | 1 (feeds segment catalogue) | Architecture |
| Database schema | docs/DATABASE-SCHEMA.md | Reference | ⚠️ stale-needs-update (ASSUMPTION - verify vs migrations) | P1 | 3 | Data |
| Missing-tables findings | docs/FINDINGS-MISSING-TABLES.md | Point-in-time finding | ⚠️ stale | P3 | 4 | Data |
| OpenAPI (platform-wide) | docs/api/openapi.yaml | API spec | ⚠️ stale-needs-update (ASSUMPTION - verify coverage across services) | P1 | 3 | Platform Docs |
| API guide | docs/API-GUIDE.md | Guide | ⚠️ stale-needs-update (ASSUMPTION - verify) | P2 | 3 | Platform Docs |
| Per-service API reference | - | API ref | 🔴 missing-to-build | P2 | 3 | Service owners |
| Plugin SDK / developer guide | docs/PLUGIN-SDK.md, docs/architecture/PLUGIN-DEVELOPER-GUIDE.md | Guide | ✅ current (ASSUMPTION - verify; two overlapping docs) | P3 | 4 | Platform |
| Development guide, standards, test infra | docs/DEVELOPMENT.md, STANDARDS.md, TEST-INFRA.md | Guide | ✅ current (ASSUMPTION - verify) | P2 | 1 | Platform Docs |
| Documentation standard (front-matter, lifecycle, doc types, freshness SLAs); v1.0 upgrade in PR | docs/standards/DOC-STANDARD.md | Standard | ✅ merged (draft status; v1.0 in review) | P1 | 1 | Platform Docs |
| Documentation style guide | docs/standards/STYLE-GUIDE.md | Standard | ✅ merged (draft status) | P1 | Uplift | Platform Docs |
| Documentation templates and Diátaxis model | docs/standards/templates/ (README + 7 templates: brd, frs, tutorial, howto, reference, explanation, release-notes) | Templates | ✅ merged (draft status) | P1 | Uplift | Platform Docs |
| Contributing to docs (workflow, ownership, review SLAs, Vale gate, freshness) | docs/standards/CONTRIBUTING-DOCS.md | Standard | ✅ merged (draft status; teams, SLAs and intervals are marked proposals inside) | P1 | Uplift | Platform Docs |
| Documentation information architecture and docs site proposal | docs/standards/INFORMATION-ARCHITECTURE.md, docs/mkdocs.yml (proposed site config, not wired to CI) | Standard | ✅ merged (draft status; site config is a proposal) | P1 | Uplift | Platform Docs |
| Mobile docs | docs/MOBILE.md, COMP-008-MOBILE-PARITY-ROADMAP.md, MOBILE-APP-REVIEW.md, MOBILE-UX-AUDIT.md | Mixed | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Mobile |
| ADRs (platform-wide) | - (only docs/smarttransfer/adr) | ADR | 🔴 missing-to-build | P3 | 4 | Architecture |

## C. Compliance & assurance

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| Compliance overview | docs/COMPLIANCE.md | Compliance | ⚠️ stale-needs-update (ASSUMPTION - verify) | P1 | 3 | Compliance |
| GIGW checklist | docs/GIGW-COMPLIANCE-CHECKLIST.md | Checklist | ⚠️ stale-needs-update (ASSUMPTION - verify) | P2 | 3 | Compliance |
| Security policy / overview | docs/SECURITY.md, SECURITY.md (root) | Policy | ✅ current (ASSUMPTION - verify) | P2 | 3 | Security |
| Security review | docs/SECURITY-REVIEW.md | Review | ⚠️ stale-needs-update (ASSUMPTION - verify) | P2 | 3 | Security |
| Threat model | docs/security/THREAT-MODEL.md | Threat model | ⚠️ stale-needs-update (ASSUMPTION - verify) | P1 | 3 | Security |
| SAST findings / remediation (2026-06) | docs/security/SAST-FINDINGS-2026-06.md, SAST-REMEDIATION-2026-06.md | Point-in-time | ⚠️ stale (June 2026) | P3 | 3 | Security |
| VAPT assessment 2026 | docs/compliance/VAPT-ASSESSMENT-2026.md | Assessment | ⚠️ stale (ASSUMPTION - verify date) | P2 | 3 | Security |
| Bank file signing | docs/BANK-FILE-SIGNING.md | Spec | ✅ current (ASSUMPTION - verify) | P3 | 3 | Finance |
| RLS posture / engagement | docs/TX-012-test-role-rls-posture.md, docs/architecture/RLS-ENGAGEMENT-RUNBOOK.md | Technical control | ✅ current (ASSUMPTION - verify) | P3 | 3 | Data |
| Charter conformance 2026-06-30 | docs/CHARTER-CONFORMANCE-2026-06-30.md | Point-in-time | ⚠️ stale (June 2026) | P3 | 3 | Compliance |
| Compliance pack (DPDP, CERT-In, GIGW 3.0, STQC, MeitY mapping, evidence index) | - | Compliance pack | 🔴 missing-to-build | P1 | 3 | Compliance |
| Data protection / privacy / retention policy | - | Policy | 🔴 missing-to-build | P1 | 3 | Compliance |
| Accessibility conformance statement (WCAG 2.2 / VPAT) | - | Statement | 🔴 missing-to-build | P2 | 3 | UX / Compliance |

## D. Quality & test

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| Test strategy | docs/TEST-STRATEGY.md | Strategy | ✅ current (ASSUMPTION - verify) | P2 | 4 | QA |
| QA gates | docs/QA-GATES.md | Process | ✅ current (ASSUMPTION - verify) | P2 | 4 | QA |
| Quality scorecard | docs/QUALITY-SCORECARD.md | Scorecard | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | QA |
| QA findings backlog | docs/QA-FINDINGS-BACKLOG.md | Backlog | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | QA |
| QA regression summary 2026-08-02 | docs/qa-regression-summary-2026-08-02.md | Point-in-time | ⚠️ stale (Aug 2026) | P3 | 4 | QA |
| Form validation matrix/report | docs/qa/QA_FORM_VALIDATION_MATRIX.md, QA_FORM_VALIDATION_REPORT.md | Matrix/report | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | QA |
| Integration test gap / readiness | docs/INTEGRATION-TEST-GAP-REPORT-2026-07-01.md, INTEGRATION-TEST-READINESS-REPORT.md | Point-in-time | ⚠️ stale (July 2026) | P3 | 4 | QA |
| Production readiness reports | docs/PRODUCTION-READINESS-REPORT.md, PRODUCTION-READINESS-REPORT-2026-06-30.md | Point-in-time | ⚠️ stale (June 2026) | P2 | 4 | Platform |
| Coverage reassessment July 2026 (v1, v2) | docs/COVERAGE-REASSESSMENT-JULY-2026.md, -v2.md | Point-in-time | ⚠️ stale (July 2026) | P3 | 4 | QA |
| Audits 2026-07-01 (AI, product, performance, query) | docs/AI-PROACTIVE-AUDIT-2026-07-01.md, PRODUCT-AUDIT-2026-07-01.md, PERFORMANCE-AUDIT-2026-07-01.md, QUERY-ANALYSIS-2026-07-01.md | Point-in-time | ⚠️ stale (July 2026) | P3 | 4 | various |
| Enterprise gap report 2026-09-07 | docs/ENTERPRISE-GAP-REPORT-2026-09-07.md | Point-in-time | ⚠️ stale (Sep 2026) | P2 | 4 | Platform |
| UAT reports sprint 9 / 15, final UAT gap report, Sprint 24 sign-off | docs/uat-report-sprint9.md, uat-report-sprint15.md, FINAL-UAT-GAP-REPORT.md, STAGING-SIGN-OFF-SPRINT24.md | Point-in-time | ⚠️ stale | P3 | 4 | QA |
| Performance / scalability | docs/PERFORMANCE.md, SCALABILITY-AUDIT-REPORT.md, SCALE-TO-1-LAKH-ANALYSIS.md | Mixed | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Platform |
| Gap ledger (per-module) | docs/gap-ledger/ (INDEX, PRIORITY_QUEUE, ~40 module files) | Living ledger | ✅ current (moved into repo #1995) | P2 | - | Gap program |
| Gap closure plan / waves | docs/gap-closure/ (CLOSURE-PLAN, WAVE0-TASKS, w0-*, wave1-backlog) | Program | ✅ current | P2 | - | Gap program |
| UAT test cases / UAT plan | - (docs/uat/ only has CHANGELOG.md) | Test plan | 🔴 missing-to-build | P2 | 3 | QA |
| Traceability matrix (BRD to FRS to test) | - | RTM | 🔴 missing-to-build | P2 | 3 | QA |

## E. Operations & SRE

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| Deployment guide | docs/DEPLOYMENT.md | Guide | ✅ merged (refreshed for pilot vs AWS/K8s target, commit 36c9a4db8) | P1 | 1 (deployment refresh) | Platform Ops |
| Installation & operations guide | docs/INSTALLATION-OPERATIONS-GUIDE.md | Guide | ⚠️ stale-needs-update (ASSUMPTION - verify; installer changed PR #2610) | P1 | 1 | Platform Ops |
| Self-hosting | docs/SELF-HOSTING.md | Guide | ⚠️ stale-needs-update (ASSUMPTION - verify) | P2 | 1 | Platform Ops |
| Per-service runbooks | docs/runbooks/ (about 40 service files + README, install, launch-undeployed-services, jsonb-encoding-repair; ls truncated at 40) | Runbook | ✅ current (ASSUMPTION - verify; service count vs runbook coverage unconfirmed) | P2 | 3 | Service owners |
| SLO/SLI runbooks | docs/operations/SLO-SLI-RUNBOOKS.md | Runbook | ✅ current (ASSUMPTION - verify) | P2 | 3 | SRE |
| Operations dashboard runbook | docs/OPERATIONS_DASHBOARD_RUNBOOK.md | Runbook | ✅ current (ASSUMPTION - verify) | P3 | 3 | SRE |
| Disaster recovery / BCP plan | - | DR plan | 🔴 missing-to-build | P1 | 3 | SRE |
| Backup & restore runbook | - | Runbook | 🔴 missing-to-build | P1 | 3 | SRE |
| Incident response / on-call | - | Runbook | 🔴 missing-to-build | P2 | 3 | SRE |
| Capacity & DB connection planning | docs/architecture/CONNECTION-BUDGET.md (partial) | Reference | ✅ current (ASSUMPTION - verify; PG max_conn risk noted) | P2 | 3 | SRE |
| Queue/event audit, orphan events | docs/audits/QUEUE-EVENT-AUDIT.md, docs/ORPHAN-EVENTS-FOLLOWUP.md | Audit | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Platform |
| Release notes / changelog | CHANGELOG.md (root), docs/uat/CHANGELOG.md | Changelog | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |

## F. End-user & training

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| User manual (13 chapters: getting started, finance, HR-payroll, procurement, projects-grants, establishment, citizen-helpdesk, stock-assets, small business, admin, mobile, glossary) | docs/user-manual/ | User manual | ⚠️ stale-needs-update (ASSUMPTION - verify; no chapters for CRM, Works, Legal, Court, Meeting, Analytics, SmartTransfer, etc.) | P1 | 3 | Platform Docs |
| Operator manual (301 screens, Word) | - not in repo listing (ASSUMPTION - verify; exists per program records, location unconfirmed) | User manual | ⚠️ ASSUMPTION - verify | P2 | 3 | Platform Docs |
| Role-based quick-reference cards | - | Job aid | 🔴 missing-to-build | P2 | 3 | Platform Docs |
| Training curriculum / course decks | - | Training | 🔴 missing-to-build | P2 | 3 | Training |
| In-app help / FAQ / troubleshooting | - (docs/gap-ledger/help.md is a gap ledger) | Help | 🔴 missing-to-build | P2 | 3 | Platform Docs |
| Golden path usability plan | docs/USABILITY-TEST-PLAN-GOLDEN-PATH.md, GOLDEN-PATH-AUDIT.md | Plan/audit | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | UX |
| Admin / tenant onboarding guide | - (partial in user-manual/10-ADMIN-SETTINGS.md) | Guide | 🔴 missing-to-build | P2 | 3 | Platform Docs |
| eOffice reference manual | docs/reference/ (PDF + extract) | Reference | ✅ current (external reference) | P3 | - | - |

## G. Program & delivery

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| This register (documentation standard tracked in B) | docs/DOC-REGISTER.md | Register | ✅ merged (this file, v0.2 reconcile in PR) | P1 | 1 | Platform Docs |
| Contributing / code of conduct / agents | CONTRIBUTING.md, CODE_OF_CONDUCT.md, AGENTS.md, CLAUDE.md, README.md (root) | Process | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |
| Agent git workflow | docs/AGENT-GIT-WORKFLOW.md | Process | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |
| Steering index | docs/steering/00-STEERING-INDEX.md | Index | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |
| Human review backlog | docs/HUMAN-REVIEW-BACKLOG.md | Backlog | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Program |
| Handoff / verification checklists | HANDOFF-508-543.md, ERP-HRMS-ATS-Functional-Verification-Checklist.md (root) | Point-in-time | ⚠️ stale (ASSUMPTION - verify) | P3 | 4 | Program |
| HRMS payroll remediation, test-debt | docs/HRMS-PAYROLL-REMEDIATION-REPORT.md, HRMS_TEST_DEBT_TASKLIST.md | Point-in-time | ⚠️ stale | P3 | 4 | HR |
| Design vs implementation / gap reviews | docs/DESIGN-GAP-REVIEW-LATEST.md, DESIGN-VS-IMPLEMENTATION-COMPARISON.md, CROSS-SERVICE-INTEGRATION-AUDIT.md, EOFFICE-GOI-PROCEDURE-GAP-ANALYSIS-2026-06-30.md, FUNCTIONAL-REVIEW-DIC-TRIAL.md | Point-in-time | ⚠️ stale | P3 | 4 | Program |
| Master prompts / generators | docs/prompts/ (DOCUMENTATION-GENERATOR etc.), docs/INTEGRATION-TEST-MASTER-PROMPT.md, docs/architecture/ENTERPRISE-PRODUCTION-READINESS-MASTER-PROMPT.md, docs/architecture/WORLD-CLASS-TESTING-MASTER-PROMPT.md | Prompts | ✅ current (ASSUMPTION - verify) | P3 | - | Platform Docs |
| Documentation lifecycle / ownership (CODEOWNERS for docs) | docs/standards/CONTRIBUTING-DOCS.md (model documented; ⚠ ASSUMPTION - verify that `.github/CODEOWNERS` rules for docs are installed, the doc says they are illustrative and not installed) | Process | ⚠️ partial: documented, not enforced | P2 | 1 | Platform Docs |

## H. SaaS / commercial

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| MSME commercial design | docs/design/MSME-COMMERCIAL.md | Commercial design | ✅ current (ASSUMPTION - verify) | P2 | 1 (feeds entitlement catalogue) | Product |
| Edition / entitlement / pricing catalogue | - | Catalogue | 🔴 missing-to-build | P1 | 1 | Product / Platform Docs |
| SLA & support terms | - | Commercial | 🔴 missing-to-build | P2 | 3 | Product |
| Tenant provisioning & onboarding playbook | - (docs/runbooks/tenant.md, billing.md are service runbooks) | Playbook | 🔴 missing-to-build | P2 | 3 | Platform Ops |
| Billing/metering reference | docs/runbooks/billing.md | Runbook | ✅ current (ASSUMPTION - verify) | P3 | 3 | Billing |
| Customer-facing release/roadmap communication | - | Comms | 🔴 missing-to-build | P3 | 4 | Product |

## Priority gaps (top 5)

The v0.1 gaps 1 (documentation standard), 3 (entitlement and segment catalogues) and the master BRD half of 2 are closed on main. Remaining top gaps:

1. Per-module FRS: none exist yet (the whole-platform BRD is merged; only the Service Designer BRD and gap ledgers sit beside it). Wave 2.
2. Installation and self-hosting docs (INSTALLATION-OPERATIONS-GUIDE.md, SELF-HOSTING.md) and ARCHITECTURE.md: ⚠ ASSUMPTION - verify whether the Wave-1 deployment refresh covered them; only DEPLOYMENT.md is confirmed refreshed.
3. Docs enforcement: front-matter lint, Vale gate, CODEOWNERS for docs and the staleness report are documented as proposals in CONTRIBUTING-DOCS.md, not installed.
4. DR/BCP, backup-restore and the compliance pack (DPDP, CERT-In, GIGW 3.0, STQC): no files exist. Wave 3.

## Campaign waves

**Wave 1 - Foundation: ✅ merged.** On `origin/main` (verified):
- Documentation standard `docs/standards/DOC-STANDARD.md`, this register, Master BRD `docs/product/CIVITASONE-MASTER-BRD.md`, entitlement/module catalogue `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`, segment catalogue `docs/product/SEGMENT-CATALOGUE.md`, and the refreshed `docs/DEPLOYMENT.md`.
- Not confirmed: whether INSTALLATION-OPERATIONS-GUIDE.md, SELF-HOSTING.md and ARCHITECTURE.md were refreshed in the deployment refresh. ⚠ ASSUMPTION - verify; their rows stay stale-needs-update.

**World-Class Uplift: ✅ merged.** `docs/standards/STYLE-GUIDE.md`, `docs/standards/templates/` (README plus 7 templates), `docs/standards/CONTRIBUTING-DOCS.md`, `docs/standards/INFORMATION-ARCHITECTURE.md` and the proposed `docs/mkdocs.yml`. The standard v1.0 upgrade (Diátaxis doc types, freshness SLAs, companion hub) is in review in the same PR as this reconcile.

**Next waves - queued, not started** (no files for these exist on main):
- **Wave 2 - Per-module FRS.** One FRS per module, using `docs/standards/templates/TEMPLATE-frs.md`, seeded from docs/gap-ledger/<module>.md, docs/runbooks/<service>.md and service code; ordered by P1 modules (finance, HRMS/payroll, procurement, estab).
- **Wave 3a - Compliance pack.** DPDP, CERT-In, GIGW 3.0, STQC, MeitY mapping and evidence index; privacy and retention policy; threat model refresh; accessibility conformance statement.
- **Wave 3b - End-user manual, DR and per-service API.** User-manual expansion and role cards, training, DR/BCP, backup-restore, incident response, per-service API reference plus OpenAPI and DATABASE-SCHEMA refresh, UAT plan, traceability matrix, SLA and tenant onboarding.
- **Wave 4 - Stale-doc triage.** Review every STALE point-in-time report (2026-06 to 2026-09 audits, readiness and UAT reports): archive into `docs/archive/` (does not exist yet), or supersede with a current-state doc; consolidate overlaps (ARCHITECTURE vs PLATFORM-ARCHITECTURE, PLUGIN-SDK vs PLUGIN-DEVELOPER-GUIDE, two production-readiness reports, two coverage reassessments).

The "Wave" column in the tables above keeps the v0.1 numbering (3 covers both 3a and 3b; "Uplift" marks the World-Class Uplift).

## Method notes and limits
- Inventory is from directory listings only (`ls`); document contents were not opened, so "current" is a listing-level judgment.
- Listings were capped at 40 entries per directory (`head -40`); docs/runbooks and docs/gap-ledger have more files than shown.
- Top-level `docs/` listing was complete for the first ~75 entries as shown.
- Owners are proposed roles, not confirmed assignees.
