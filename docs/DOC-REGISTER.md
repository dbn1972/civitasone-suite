---
doc_type: register
title: Documentation Register & Gap Report
status: draft
owner: Platform Docs
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - "ls docs/ (top-level, ~75 entries)"
  - "for d in product compliance architecture api runbooks operations reference design qa audits gap-closure gap-ledger standards; ls docs/$d"
  - "ls *.md (repo root)"
  - "ls docs/{user-manual,specs,steering,security,uat,smarttransfer,prompts}"
  - "ls docs/{BRD,ENTITLE,SEGMENT}* -> no match"
---

# Documentation Register & Gap Report

Living tracker for the documentation campaign. Inventory re-derived on 2026-12-01 from a worktree of `origin/main` (363327c17). Anything not confirmed by the listings is marked "ASSUMPTION - verify".

Legend: Status = OK current / STALE needs-update / MISSING to-build. Filename dates (2026-06 to 2026-09) on point-in-time audit/readiness reports mark them STALE against the current build. Content was not read for currency (listing-level triage only): "OK" means a maintained-looking living doc exists, not that its content was verified (ASSUMPTION - verify).

Observations: `docs/standards/` does not exist (the `standards` probe returned nothing); `docs/compliance/` holds only one file; `docs/operations/` only one; `docs/api/` only `openapi.yaml`; `docs/uat/` only `CHANGELOG.md`; `docs/steering/` only an index.

## A. Product & functional

| Document | Repo path | Type | Status | Priority | Wave | Owner |
|---|---|---|---|---|---|---|
| Master BRD (whole-platform) | - | BRD | 🔴 missing-to-build | P1 | 1 | Platform Docs |
| Universal Service Designer BRD | docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-BRD.md | BRD | ✅ current (ASSUMPTION - verify) | P3 | 4 | Product |
| Universal Service Designer UX | docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-UX.md | UX spec | ✅ current (ASSUMPTION - verify) | P3 | 4 | Product |
| Segment catalogue (govt office / Sec 8 / MSME / PSU) | - (fragments: docs/design/PSU-SEGMENT.md, MSME-COMMERCIAL.md, SECTION8-NONPROFIT-FINANCE.md, TENANT-PROFILE-SWITCH.md) | Catalogue | 🔴 missing-to-build | P1 | 1 | Platform Docs |
| Entitlement / module catalogue | - | Catalogue | 🔴 missing-to-build | P1 | 1 | Platform Docs |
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
| Documentation standard (templates, front-matter, lifecycle) | - (docs/standards/ absent; docs/prompts/DOCUMENTATION-GENERATOR.md is a prompt, not a standard) | Standard | 🔴 missing-to-build | P1 | 1 | Platform Docs |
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
| Deployment guide | docs/DEPLOYMENT.md | Guide | ⚠️ stale-needs-update (ASSUMPTION - verify vs PM2 + docker-infra pilot runtime) | P1 | 1 (deployment refresh) | Platform Ops |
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
| This register (documentation standard tracked in B, in flight) | docs/DOC-REGISTER.md | Register | ✅ this file (draft); standard in flight | P1 | 1 | Platform Docs |
| Contributing / code of conduct / agents | CONTRIBUTING.md, CODE_OF_CONDUCT.md, AGENTS.md, CLAUDE.md, README.md (root) | Process | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |
| Agent git workflow | docs/AGENT-GIT-WORKFLOW.md | Process | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |
| Steering index | docs/steering/00-STEERING-INDEX.md | Index | ✅ current (ASSUMPTION - verify) | P3 | - | Platform |
| Human review backlog | docs/HUMAN-REVIEW-BACKLOG.md | Backlog | ⚠️ stale-needs-update (ASSUMPTION - verify) | P3 | 4 | Program |
| Handoff / verification checklists | HANDOFF-508-543.md, ERP-HRMS-ATS-Functional-Verification-Checklist.md (root) | Point-in-time | ⚠️ stale (ASSUMPTION - verify) | P3 | 4 | Program |
| HRMS payroll remediation, test-debt | docs/HRMS-PAYROLL-REMEDIATION-REPORT.md, HRMS_TEST_DEBT_TASKLIST.md | Point-in-time | ⚠️ stale | P3 | 4 | HR |
| Design vs implementation / gap reviews | docs/DESIGN-GAP-REVIEW-LATEST.md, DESIGN-VS-IMPLEMENTATION-COMPARISON.md, CROSS-SERVICE-INTEGRATION-AUDIT.md, EOFFICE-GOI-PROCEDURE-GAP-ANALYSIS-2026-06-30.md, FUNCTIONAL-REVIEW-DIC-TRIAL.md | Point-in-time | ⚠️ stale | P3 | 4 | Program |
| Master prompts / generators | docs/prompts/ (DOCUMENTATION-GENERATOR etc.), docs/INTEGRATION-TEST-MASTER-PROMPT.md, docs/architecture/ENTERPRISE-PRODUCTION-READINESS-MASTER-PROMPT.md, docs/architecture/WORLD-CLASS-TESTING-MASTER-PROMPT.md | Prompts | ✅ current (ASSUMPTION - verify) | P3 | - | Platform Docs |
| Documentation lifecycle / ownership (CODEOWNERS for docs) | - | Process | 🔴 missing-to-build | P2 | 1 | Platform Docs |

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

1. Documentation standard (docs/standards/ does not exist): without it, every other doc diverges. Wave 1.
2. Master BRD plus per-module FRS: no whole-platform BRD or FRS exists; only the Service Designer BRD and gap ledgers. Waves 1 and 2.
3. Entitlement catalogue and segment catalogue: edition/module/tenant-type facts are scattered across design/ fragments and not authoritative. Wave 1.
4. Deployment and installation docs (DEPLOYMENT.md, INSTALLATION-OPERATIONS-GUIDE.md, SELF-HOSTING.md): not confirmed against the current PM2 + docker-infra runtime and the fixed installer. Wave 1.
5. DR/BCP, backup-restore and the compliance pack (DPDP, CERT-In, GIGW 3.0, STQC): no files exist. Wave 3.

## Campaign waves

**Wave 1 - Foundation** (in flight where marked)
- Documentation standard (`docs/standards/`): in flight (ASSUMPTION - verify; in-flight status provided by campaign lead, not visible in the tree).
- This register (`docs/DOC-REGISTER.md`): in flight (this PR).
- Master BRD: in flight (ASSUMPTION - verify).
- Entitlement catalogue: in flight (ASSUMPTION - verify).
- Segment catalogue: in flight (ASSUMPTION - verify).
- Deployment refresh (DEPLOYMENT, INSTALLATION-OPERATIONS-GUIDE, SELF-HOSTING, ARCHITECTURE): in flight (ASSUMPTION - verify).
None of the in-flight docs other than this register exists on `origin/main` as of 2026-12-01.

**Wave 2 - Per-module FRS.** One FRS per module, seeded from docs/gap-ledger/<module>.md, docs/runbooks/<service>.md and service code; ordered by P1 modules (finance, HRMS/payroll, procurement, estab).

**Wave 3 - Assurance, operations, end-user, API.** Compliance pack, DPDP/privacy policy, threat model refresh, DR/BCP and backup-restore, incident response, per-service API reference plus OpenAPI refresh, DATABASE-SCHEMA refresh, user-manual expansion and role cards, training, UAT plan, traceability matrix, SLA and tenant onboarding.

**Wave 4 - Stale-doc triage.** Review every STALE point-in-time report (2026-06 to 2026-09 audits, readiness and UAT reports): archive into `docs/archive/`, or supersede with a current-state doc; consolidate overlaps (ARCHITECTURE vs PLATFORM-ARCHITECTURE, PLUGIN-SDK vs PLUGIN-DEVELOPER-GUIDE, two production-readiness reports, two coverage reassessments).

## Method notes and limits
- Inventory is from directory listings only (`ls`); document contents were not opened, so "current" is a listing-level judgment.
- Listings were capped at 40 entries per directory (`head -40`); docs/runbooks and docs/gap-ledger have more files than shown.
- Top-level `docs/` listing was complete for the first ~75 entries as shown.
- Owners are proposed roles, not confirmed assignees.
