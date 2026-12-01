---
title: "CivitasOne Requirements Traceability Matrix (BRD to FRS to Test)"
doc_type: reference
status: draft
owner: QA Lead
segments: []
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/product/CIVITASONE-MASTER-BRD.md
  - docs/specs/*/FRS.md (35 FRS)
  - docs/standards/DOC-STANDARD.md
  - docs/uat-report-sprint9.md
  - docs/uat-report-sprint15.md
  - services/*/tests, services/*/src/**/*.test.ts
  - tests/ (security, architecture, contract, cross-service, cross-service-live, integration, e2e-live, ops, data-integrity, quality-program)
  - apps/web/e2e, apps/web/e2e-uat-live
  - origin/main 0d3bb3d3c
---

# CivitasOne Requirements Traceability Matrix (BRD to FRS to Test)

## 1. Purpose

This matrix lets a reader trace any Master-BRD capability to the functional-requirement IDs that specify it and to the automated tests or UAT artefacts that verify it. Its main value is to expose what is **not** traced: capabilities with no FRS, and requirements with no findable test. QA, module leads and reviewers use it to decide where to add specs or tests.

## 2. Scope

In scope: the capabilities of `docs/product/CIVITASONE-MASTER-BRD.md` (service inventory §3, processes §4, compliance §5, NFRs §6, gaps §7), mapped to the 35 `docs/specs/<module>/FRS.md` files and to test files tracked in git at origin/main `0d3bb3d3c`. Out of scope: line-level coverage, whether tests pass, and per-FR (480+ IDs) to per-test mapping. The grain here is the capability row with FR ID ranges.

## 3. How to read this matrix

**ID schemes found in source.**
- BRD: has **no requirement or capability IDs**; capabilities are prose in §3 tables and §4 processes. The `RTM-xx-nn` IDs in this document are assigned here (⚠ ASSUMPTION, see §9).
- FRS: every FRS uses `FR-<MOD>-nnn` (functional behaviours), `AC-<MOD>-nnn` (acceptance criteria) and `NFR-<MOD>-nnn`. A module can carry several prefixes (for example `hrms` carries `FR-HRMS-*` and `FR-PAY-*`; `legal` carries `FR-LEG-*` and `FR-CRT-*`; `ai-services` carries `FR-AI-*` and `FR-ML-*`; `billing` carries `FR-BIL-001..014` and `FR-BIL-020..027`; `engagement-platform` has per-service headings, not FR IDs).
- Tests: **no test file cites an FR, AC or NFR ID** (`git grep` for `(FR|AC|NFR)-<MOD>-nnn` under `services/*/tests`, `tests/` and `apps/web/e2e*` returned no hits). Test-to-requirement links below are therefore **inferred from directory and file names**, not declared. See §9.

**Test evidence.** 7,007 test/spec files are tracked (`*.test.ts(x)`, `*.spec.ts`). "N test files" is the count under that service directory. UAT evidence is limited to `docs/uat-report-sprint9.md`, `docs/uat-report-sprint15.md` (HRMS sign-off), `docs/FINAL-UAT-GAP-REPORT.md`, UAT-named tests under services (for example `services/finance-service/tests/uat-tperiod-period-year-end.test.ts`) and Playwright suites `apps/web/e2e/**` and `apps/web/e2e-uat-live/hr-payroll-uat.spec.ts`. `docs/uat/` contains only a CHANGELOG, **no per-case UAT register**.

**Status codes.**

| Code | Meaning |
|---|---|
| T | Traced: an FRS section exists and test files were found |
| F | FRS only: spec exists, no automated test found (⚠ gap) |
| S | Tests only: tests exist, but no FRS covers the capability (⚠ gap) |
| P | Partial: spec or tests cover only part of the capability, stated in the row |
| U | Untraced: neither FRS nor test found (⚠ gap) |

Test-evidence cells list up to 3 representative real paths. The service-wide set is the whole directory.

## 4. Traceability matrix

### 4.1 Platform and tenancy (BRD §3.1, §6)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-PL-01 | Edge gateway: JWT verify, routing, rate limit, module guard (§3.1; §7 gap 1) | `docs/specs/gateway/FRS.md` FR-GW-001..012 | `services/gateway-service/tests/jwt-edge.test.ts`; `services/gateway-service/tests/module-guard-tenant-mode.test.ts`; `services/gateway-service/tests/internal-path-deny.test.ts` (59 test files); `tests/contract/gateway.contract.test.ts`; `tests/cross-service-live/module-gating-standalone.live.test.ts` | T |
| RTM-PL-02 | Identity, RBAC, sessions, MFA, break-glass, API keys (§3.1) | `docs/specs/identity/FRS.md` FR-IDN-001..015 | `services/identity-service/tests/apikeys-breakglass.db.test.ts`; `services/identity-service/tests/breakglass.domain.test.ts`; `services/identity-service/tests/authz.test.ts` (75 files); `tests/integration/auth-session.test.ts`; `apps/web/e2e/auth.spec.ts` | T |
| RTM-PL-03 | Tenant lifecycle, plans, subscription, pricing (§3.1; process §4.10) | `docs/specs/tenant/FRS.md` FR-TENANT-001..010; `docs/specs/admin/FRS.md` FR-ADMIN-001..002 | `services/tenant-service/tests/m6-plan-modules-prices.test.ts`; `services/tenant-service/tests/plans-list-rls.test.ts`; `services/tenant-service/tests/gap2-plans-unique.test.ts` (58 files); `tests/contract/tenant-created.contract.test.ts`; `apps/web/e2e/tenant-admin.spec.ts` | T |
| RTM-PL-04 | Profile onboarding, module composition, enablement and enforcement mode, entitlement projection (§3.1; §4.10; §7 gaps 1, 3, 5) | `docs/specs/admin/FRS.md` FR-ADMIN-003..009 | `services/admin-service/tests/composition-domain.test.ts`; `services/admin-service/tests/composition-internal.test.ts` (135 files); `tests/integration/module-enablement.test.ts`; `tests/cross-service-live/module-gating-standalone.live.test.ts`; `docs/uat` fixture `services/admin-service/tests/fixtures/uat-tenant-module-configs.json` | T (BRD §7 says enforcement is off by default and no unified entitlement store: tests prove the code path, not production enablement) |
| RTM-PL-05 | Authorisation policy and entitlements, ABAC (§3.1 `policy-service`) | None dedicated. Only FR-GW-008 (optional ABAC check at the edge) touches it; `FR-ADMIN-008` covers entitlement projection | `services/policy-service/tests/abac-engine.test.ts`; `services/policy-service/tests/abac-fence.test.ts`; `services/policy-service/tests/abac-routes.test.ts` (23 files); `apps/web/e2e/policy.spec.ts` | S (⚠ gap: no FRS for policy-service) |
| RTM-PL-06 | Feature flags and per-tenant settings (§3.1; §1 "flags default off") | `docs/specs/admin/FRS.md` FR-ADMIN-010, FR-ADMIN-012; `docs/specs/tenant/FRS.md` FR-TENANT-009..010 | `packages/feature-flags/tests/evaluate.test.ts`; `tests/integration/feature-flag-resolution.test.ts` | T |
| RTM-PL-07 | Immutable audit trail, hash chain, signed export (§3.1; §6 Auditability) | `docs/specs/audit/FRS.md` FR-AUDIT-001..007 | `services/audit-service/tests/audit-domain.test.ts`; `services/audit-service/tests/exports-routes.test.ts`; `services/audit-service/tests/audit.test.ts` (47 files); `tests/quality-program/L6-security/audit-immutability.test.ts`; `tests/cross-service/flow5-audit-trail.test.ts` | T |
| RTM-PL-08 | Notification dispatch: email, SMS, push, templates, consent, retry (§3.1) | `docs/specs/notification/FRS.md` FR-NOTIFY-001..012 | `services/notification-service/tests/adapters.integration.test.ts`; `services/notification-service/tests/alerts-channels-consumer.test.ts`; `services/notification-service/tests/channel-analytics.test.ts` (102 files); `apps/web/e2e/notifications.spec.ts` | T |
| RTM-PL-09 | Catalogue / product master, price books, eligibility (§3.1 `catalogue-service` †) | `docs/specs/catalogue/FRS.md` FR-CAT-001..013 | `services/catalogue-service/tests/availability-resolution.test.ts`; `services/catalogue-service/tests/catalogue-availability-crosssell-routes.test.ts`; `services/catalogue-service/tests/catalogue-governance-repo.test.ts` (17 files) | T |
| RTM-PL-10 | Document storage, DAK scan, OCR, retention (§3.5 `document-service` †) | `docs/specs/document/FRS.md` FR-DOC-001..014 | `services/document-service/tests/bulk-scan-adapter.test.ts`; `services/document-service/tests/bulk-scan-db.test.ts`; `services/document-service/tests/bulk-scan-contract-clearance.test.ts` (32 files) | T |
| RTM-PL-11 | Report definitions, runs, schedules (§3.5) | `docs/specs/report/FRS.md` FR-REPORT-001..011 | `services/report-service/tests/all-routes.test.ts`; `services/report-service/tests/consumers.test.ts`; `services/report-service/src/modules/scheduled/cron.test.ts` (26 files); `apps/web/e2e/reports.spec.ts` | T |
| RTM-PL-12 | Metrics, dashboards, ad-hoc analytics (§3.5) | `docs/specs/analytics/FRS.md` FR-ANL-001..012 | `services/analytics-service/tests/access-control.test.ts`; `services/analytics-service/tests/activation-funnel-real-db.test.ts`; `services/analytics-service/tests/uat-fq12-dashboard-delete-query-runs.test.ts` (37 files); `apps/web/e2e/analytics.spec.ts` | T |
| RTM-PL-13 | Knowledge base, policy/SOP lifecycle, search (§3.5) | `docs/specs/knowledge/FRS.md` FR-KNW-001..013 | `services/knowledge-service/tests/ai-nl-search.test.ts`; `services/knowledge-service/tests/ai-classify.test.ts` (42 files); `apps/web/e2e/knowledge.spec.ts` | T |
| RTM-PL-14 | Install / bootstrap / seed (§3.1 `install-service`) | Only incidental mention in `docs/specs/tenant/FRS.md`; no `FR-` for install | `services/install-service/tests/b8-onboarding-steps.test.ts`; `services/install-service/tests/domain-pack-activation-record.test.ts` (25 files); `apps/web/e2e/install.spec.ts` | S (⚠ no FRS on origin/main at this commit; `docs/specs/platform-infrastructure/FRS.md` is landing in the same bundle, re-trace once merged) |
| RTM-PL-15 | Plugin registry and per-tenant theme/branding (§3.1 `plugin-service`, `theme-service`) | None found in `docs/specs/*/FRS.md` | `services/plugin-service/tests/event-subscription.test.ts` (19 files); `services/theme-service/tests/brand-apply-preset-db.test.ts` (14 files); `apps/web/e2e/plugins.spec.ts`; `apps/web/e2e/themes.spec.ts` | S (⚠ no FRS on origin/main at this commit; `docs/specs/platform-infrastructure/FRS.md` is landing in the same bundle, re-trace once merged) |
| RTM-PL-16 | SQS transport and outbox relay library (§3.1 `queue-service`) | None found | `services/queue-service/tests/envelope-validation.test.ts` (28 files); `packages/outbox/tests/uat-b10-f83-relay-audit-delivery.test.ts`; `tests/architecture/queue-publish-messageid-guard.test.ts` | S (⚠ no FRS on origin/main at this commit; `docs/specs/platform-infrastructure/FRS.md` is landing in the same bundle, re-trace once merged) |
| RTM-PL-17 | Custom entity/field and business-rule engine (§3.1 `metadata-service`, early-stage scaffold) | None found | `services/metadata-service/tests/composition-domain.test.ts` (21 files) | S (⚠ no FRS on origin/main at this commit; `docs/specs/platform-infrastructure/FRS.md` is landing in the same bundle, re-trace once merged) |
| RTM-PL-18 | Geocoding, admin boundaries, GIS (§3.1 `location-service`) | None found | `services/location-service/tests/cadastral.test.ts` (37 files); `apps/web/e2e/locations.spec.ts` | S (⚠ no FRS on origin/main at this commit; `docs/specs/platform-infrastructure/FRS.md` is landing in the same bundle, re-trace once merged) |
| RTM-PL-19 | Multi-tenancy isolation: pool/silo, RLS (§6 Multi-tenancy; §7) | No dedicated FRS. Per-module `NFR-*` (for example `NFR-TENANT-*`, `NFR-GW-*`) carry fragments | `tests/security/cross-tenant-isolation.test.ts`; `tests/security/rls-guc-enforcement.test.ts`; `tests/data-integrity/rls-no-guc.test.ts`; `tests/architecture/tenant-table-rls-guard.test.ts`; `tests/quality-program/L1-tenant-isolation/tenant-isolation.test.ts` | P (tests strong, spec scattered; BRD notes end-to-end RLS was still V1.1 in progress) |

### 4.2 Finance and revenue (BRD §3.2, §4 processes 1, 2, 7, 8)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-FN-01 | Sanction create/approve (process 2) | `docs/specs/finance/FRS.md` FR-FIN-001 | `services/finance-service/tests/b22-sanction-decision-states.test.ts`; `services/finance-service/tests/b24-sanction-dup.test.ts`; `services/finance-service/tests/budget-sanction-status-map.test.ts` | T |
| RTM-FN-02 | Budget formulation, allocation, distribution, re-appropriation (process 2) | FR-FIN-002 | `services/finance-service/tests/budget-domain.test.ts`; `services/finance-service/tests/budget-allocation-domain.test.ts`; `services/finance-service/tests/distribution-domain.test.ts` | T |
| RTM-FN-03 | Bill lodge, commitment, two-stage pass, 3-way match (process 1) | FR-FIN-003, FR-FIN-004 | `services/finance-service/tests/bill-maker-checker-precheck.test.ts`; `services/finance-service/tests/b3-bill-head-validator.test.ts`; `services/finance-service/tests/integration-procurement-bill.test.ts`; `tests/integration/three-way-match-live.test.ts` | T |
| RTM-FN-04 | Payment release, bank file, PFMS (process 1, 2) | FR-FIN-005 | `services/finance-service/tests/bank-file-generator.test.ts`; `services/finance-service/tests/eft-initiate-tx-scope.test.ts`; `services/finance-service/src/modules/payments/eoffice-rejection-reversal.test.ts` | T (live rails sandbox-first per BRD §5) |
| RTM-FN-05 | Manual journal with maker-checker; double-entry GL (process 2) | FR-FIN-006 | `services/finance-service/tests/dom-024-gl-journal-maker-checker.test.ts`; `services/finance-service/tests/gl-domain.test.ts`; `services/finance-service/tests/integrity/double-entry-gl.test.ts`; `services/finance-service/tests/maker-checker-money.test.ts` | T |
| RTM-FN-06 | Period close/reopen and year-end close (process 2) | FR-FIN-007, FR-FIN-008 | `services/finance-service/tests/period-close-domain.test.ts`; `services/finance-service/tests/period-close-post-journal-race.test.ts`; `services/finance-service/tests/uat-tperiod-period-year-end.test.ts` | T |
| RTM-FN-07 | Treasury, instruments, bank reconciliation, cashbook | FR-FIN-009 | `services/finance-service/tests/bank-recon-domain.test.ts`; `services/finance-service/tests/instruments-domain.test.ts`; `services/finance-service/tests/cashbook-domain.test.ts` | T |
| RTM-FN-08 | Advances and utilisation certificates | FR-FIN-010 | `services/finance-service/tests/advances-uc.test.ts`; `services/finance-service/tests/advances-register-hardening.test.ts` | T |
| RTM-FN-09 | Event-driven postings from other modules (payroll, procurement, inventory, billing) | FR-FIN-011 | `services/finance-service/tests/auto-journal.test.ts`; `services/finance-service/src/modules/revenue-gl/refund-gl.test.ts`; `tests/contract/inventory-gl-post.contract.test.ts`; `tests/contract/payroll-journal-export.contract.test.ts`; `tests/integration/finance-chains.test.ts` | T |
| RTM-FN-10 | Statutory: TDS, GST, PFMS, TRACES (§5 rows TDS/TRACES, GST) | FR-FIN-012 | `services/finance-service/tests/dom-013-tds-route.test.ts`; `services/finance-service/tests/fp03-tds-return-filings.test.ts`; `services/finance-service/tests/gov-rail-traces.test.ts`; `services/finance-service/tests/gov-rail-pfms.test.ts`; `services/finance-service/tests/gst-module.test.ts` | T (BRD §5: TDS/TRACES live status is a BRD ⚠ ASSUMPTION; tests are sandbox/adapter level) |
| RTM-FN-11 | Segment add-ons and MSME order-to-cash: commercial COA, sales invoice, GST output tax, GSTR, commercial statements (process 8; §7 gaps 4, 7) | FR-FIN-013 only (one section for all segment add-ons) | `services/finance-service/tests/msme-m0-settings.test.ts`; `services/finance-service/tests/msme-m2-sales-domain.test.ts`; `services/finance-service/tests/msme-m3a-gst.test.ts`; `services/finance-service/tests/msme-m4-gstr-domain.test.ts`; `services/finance-service/tests/msme-m8-commercial-statements-domain.test.ts`; `services/finance-service/tests/msme-v1-e2e.db.test.ts` | P (⚠ BRD drift: BRD §4.8 and §7.7 say the MSME sales-invoicing flow is **absent**, yet `msme-m2`..`m8` tests exist; either the BRD is stale or the code is behind a flag. FR-FIN-013 is one coarse FR for a multi-milestone feature) |
| RTM-FN-12 | Segment non-regression: no edition forks, golden output (§1, §6) | FR-FIN-013 and `## Segment variations` of finance FRS | `services/finance-service/tests/msme-m0-no-edition-forks-lint.test.ts`; `services/finance-service/tests/finance-profile-activation.test.ts` | P (finance only; no equivalent test found for other services) |
| RTM-FN-13 | Money precision: BigInt paise (§6) | `NFR-FIN-*` in finance FRS | `services/finance-service/tests/bigint-precision.test.ts`; `services/finance-service/tests/integrity/money-bigint-roundtrip.test.ts`; `tests/data-integrity/money-column-types.test.ts` | T |
| RTM-FN-14 | Platform billing: plans, subscription, usage, invoice, collection, dunning, proration, e-invoice (mock), GSTN (§3.2 `billing-service`) | `docs/specs/billing/FRS.md` FR-BIL-001..014 | `services/billing-service/tests/all-routes.test.ts`; `services/billing-service/tests/b22-invoice-pdf-gst-paid.test.ts`; `services/billing-service/tests/closure3-s4-01-einvoice-generate-redelivery.int.test.ts` (58 files); `tests/contract/billing-invoice-paid.contract.test.ts`; `apps/web/e2e/billing.spec.ts` | T (e-invoice is a mock per BRD §5) |
| RTM-FN-15 | Municipal revenue: rate engine, assessee, assessment, demand, bills, receipts, arrears, BBPS (§3.2 `revenue-service`) | `docs/specs/billing/FRS.md` FR-BIL-020..027 (inside the billing FRS) | `services/revenue-service/tests/adjustment-decide-audit.test.ts`; `services/revenue-service/tests/adjustment-movable-cap.test.ts` (86 files) | T (⚠ spec lives in the billing FRS, not a revenue FRS; discoverability risk) |
| RTM-FN-16 | Refunds: request, 2-level approval, disbursement, reconciliation (§3.2 `refund-service` †) | `docs/specs/refund/FRS.md` FR-REF-001..009 | `services/refund-service/tests/http-routes.test.ts`; `services/refund-service/tests/cross-events-integration.test.ts`; `services/refund-service/tests/assert-actionable-integration.test.ts` (13 files) | T |
| RTM-FN-17 | Grants (giving): schemes, eligibility, instalments, UC gate, PFMS reconcile (process 7) | `docs/specs/grant/FRS.md` FR-GRANT-001..013 | `services/grant-service/tests/f3-p0-uc-validation-cqrs.test.ts`; `services/grant-service/tests/b4-installments-grant-status.test.ts`; `tests/integration/project-grant-chains.test.ts`; `apps/web/e2e/grants.spec.ts` (40 files) | T |
| RTM-FN-18 | Grants receiving, fund accounting, FCRA, 12A/80G, CSR, Schedule III (Section 8; §5; §7 gap 6) | None in `docs/specs/*`. Design only in `docs/design/SECTION8-NONPROFIT-FINANCE.md` | None found | U (⚠ gap; consistent with BRD "design only") |
| RTM-FN-19 | PSU overlay: IDA/CDA pay, DPE, PRP, statutory audit, dividend (§5; §7 gap 8) | None in `docs/specs/*`. Design only in `docs/design/PSU-SEGMENT.md` | None found | U (⚠ gap; consistent with BRD "design only") |

### 4.3 HR, payroll and establishment (BRD §3.3, §4 processes 3, 4, 5)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-HR-01 | Employee master, create and import (process 3) | `docs/specs/hrms/FRS.md` FR-HRMS-001 | `services/hrms-service/src/__tests__/employee-directory-role-gate.test.ts`; `services/hrms-service/src/__tests__/employee-list-search-order-real-db.test.ts`; `apps/web/e2e/hrms-payroll/employee-lifecycle.spec.ts` (585 files in hrms-service) | T |
| RTM-HR-02 | Recruitment and onboarding | FR-HRMS-002, FR-HRMS-003 | `services/hrms-service/src/__tests__/hrms-recruitment-split-real-db.test.ts`; `services/hrms-service/src/__tests__/onboarding-step-ownership-real-db.test.ts`; `apps/web/e2e/hrms-payroll/recruitment.spec.ts` | T |
| RTM-HR-03 | Confirmation, promotion, transfer, service book | FR-HRMS-004..006 | `services/hrms-service/src/__tests__/confirmation-and-extension-real-db.test.ts`; `services/hrms-service/src/__tests__/lifecycle-promotions-enrichment-real-db.test.ts`; `services/hrms-service/src/__tests__/service-book-list-real-db.test.ts` | T |
| RTM-HR-04 | Attendance, period lock and leave | FR-HRMS-007, FR-HRMS-008 | `services/hrms-service/src/__tests__/attendance-manager-decide-scope-real-db.test.ts`; `services/hrms-service/src/__tests__/leave-allocate-duplicate-real-db.test.ts`; `tests/cross-service/flow1-leave-notify.test.ts`; `apps/web/e2e/hrms-payroll/leave-management.spec.ts` | T |
| RTM-HR-05 | Appraisal (APAR) and discipline | FR-HRMS-009 | `services/hrms-service/src/__tests__/apar-list-detail-real-db.test.ts`; `services/hrms-service/src/__tests__/disciplinary-case-create-readable-real-db.test.ts`; `tests/contract/disciplinary-case-actions-parity.contract.test.ts` | T |
| RTM-HR-06 | Pay setup: profile, pay matrix, structure; 7th CPC (§5) | FR-HRMS-010 | `services/hrms-service/tests/pay-matrix-domain.test.ts`; `services/hrms-service/tests/pay-profile-domain.test.ts`; `services/payroll-service/tests/pay-profiles-golden.test.ts` | T |
| RTM-HR-07 | Monthly payroll run: compute, maker-checker approve, disburse (process 4) | FR-PAY-001 (in `docs/specs/hrms/FRS.md`; no separate payroll FRS) | `services/payroll-service/src/modules/payroll/run-maker-checker.test.ts`; `services/payroll-service/src/modules/payroll/approve-disburse-lifecycle.test.ts`; `services/payroll-service/tests/payroll-run-create-race.test.ts`; `tests/contract/payroll-run-approved.contract.test.ts`; `apps/web/e2e/hrms-payroll/payroll-runs.spec.ts` (242 files) | T |
| RTM-HR-08 | Statutory deductions, tax, EPF/ESI, Form 16, Form 24Q | FR-PAY-002 | `services/payroll-service/tests/form16-pdf-routes.test.ts`; `services/payroll-service/tests/dom-014-tax-precision.test.ts`; `services/payroll-service/tests/b18-ecr-2-0-and-epf-charges.test.ts` | T |
| RTM-HR-09 | Loans, advances, reimbursements, LTC | FR-PAY-003 | `services/payroll-service/tests/f126-loan-emi-repayment-real-db.test.ts`; `services/payroll-service/tests/gap-payroll-loans-02-05-routes.test.ts`; `services/payroll-service/tests/reimbursement-receipt-policy.test.ts` | T |
| RTM-HR-10 | Separation, F&F, gratuity, pension, GPF (process 3) | FR-PAY-004 | `services/payroll-service/tests/fnf-domain.test.ts`; `services/payroll-service/tests/pension-computation-deep.test.ts`; `services/hrms-service/src/__tests__/gpf-money-validation-real-db.test.ts`; `tests/quality-program/L10-domain-correctness/fnf-settlement-mutants.test.ts` | P (BRD §4.3 notes three unreconciled gratuity paths; no test found that asserts reconciliation) |
| RTM-HR-11 | NACH / bank file, signing, returns (process 4; `docs/BANK-FILE-SIGNING.md`) | FRS mentions NACH only twice in `docs/specs/hrms/FRS.md`; no dedicated FR for NACH return or bank-file signing | `services/payroll-service/tests/nach-return-routes.test.ts`; `services/payroll-service/tests/bank-file-signing-real-db.test.ts`; `services/payroll-service/tests/nach-adapter.test.ts` | P (⚠ tests ahead of spec) |
| RTM-HR-12 | HRMS user-acceptance sign-off | n/a (UAT artefact) | `docs/uat-report-sprint15.md`; `docs/uat-report-sprint9.md`; `apps/web/e2e-uat-live/hr-payroll-uat.spec.ts`; `apps/web/e2e/hrms-payroll/rbac.spec.ts` | T (only HRMS has a UAT sign-off report; see §6) |
| RTM-HR-13 | Transfer/posting cycle (SmartTransfer) (§3.3) | `docs/specs/smarttransfer/FRS.md` FR-ST-001..004 delivered; **FR-ST-005..012 marked NOT BUILT** (cycle lifecycle beyond create, requests, eligibility, committee, allocation, orders, posting, appeal) | `services/smarttransfer-service/tests/command-outcome.test.ts`; `services/smarttransfer-service/tests/guards.test.ts`; `tests/cross-service-live/eoffice-smarttransfer-callbacks.test.ts` (8 files) | P (4 of 12 FRs delivered and tested; 8 unbuilt, no tests by definition) |
| RTM-HR-14 | Visitor management: pre-registration, pass, check-in, blacklist, DPDP retention (§3.3) | `docs/specs/visitor/FRS.md` FR-VIS-001..017 | `services/visitor-service/tests/all-routes.test.ts`; `services/visitor-service/tests/active-checkins.integration.test.ts` (121 files) | T |
| RTM-HR-15 | Meetings, minutes, voting, action items (§3.3) | `docs/specs/meetings/FRS.md` FR-MTG-001..013 | `services/meeting-service/tests/action-item-consumer.test.ts`; `services/meeting-service/tests/action-item-domain-deep.test.ts` (105 files) | T |

### 4.4 Establishment, eOffice and workflow (BRD §3.3, §3.5, §4 process 5)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-ES-01 | eFile create/classify; notings with tamper-evident hash chain (process 5; §5 CSMOP, IT Act 65B) | `docs/specs/estab/FRS.md` FR-ESTAB-001, 002, 003 | `services/estab-service/tests/noting-hash-chain.test.ts`; `services/estab-service/tests/file-approve-noting-chain.test.ts`; `services/estab-service/tests/file-classification-clearance.test.ts`; `tests/e2e-live/specs/estab-file-journey.spec.ts` | T |
| RTM-ES-02 | DAK register, open file from DAK, dispatch | FR-ESTAB-004 | `services/estab-service/tests/dak-diary-numbering.test.ts`; `services/estab-service/tests/dak-one-file-real-db.test.ts` | T |
| RTM-ES-03 | Raise eFile from other modules and return decision; approval matrix; DFA (process 5) | FR-ESTAB-005, 006, 007 | `services/estab-service/tests/approval-rules.test.ts`; `services/estab-service/tests/dfa-domain.test.ts`; `services/estab-service/tests/linkage-decision-consumer-guard.test.ts` | T |
| RTM-ES-04 | Operators, desks, handover; e-sign | FR-ESTAB-008, 013 | `services/estab-service/tests/operator-eligibility.test.ts`; `services/estab-service/tests/handover-authz-count.test.ts`; `services/estab-service/tests/esign.test.ts` | T |
| RTM-ES-05 | Records retention, weed-out, archival | FR-ESTAB-009 | `services/estab-service/tests/archival-nai.test.ts` | P (one file found by name; weed-out and record-room not evident by file name) |
| RTM-ES-06 | Committees, resolutions, court cases and RTI inside estab; correspondence | FR-ESTAB-010, 011, 012 | `services/estab-service/tests/committee-meeting-counts.test.ts`; `services/estab-service/tests/correspondence.test.ts` | P (court case and RTI behaviours have no estab-named test; see RTM-CZ-02 and RTM-LG-02) |
| RTM-ES-07 | Quarters, office spaces, fleet, guest house, library, facility booking, citizen lease | FR-ESTAB-014, 015, 016 | `services/estab-service/tests/fleet-domain.test.ts`; `services/estab-service/tests/guesthouse-lifecycle-real-db.test.ts`; `services/estab-service/tests/library.test.ts`; `services/estab-service/tests/booking-citizen-lease-chained.test.ts`; `tests/e2e-live/specs/estab-quarters-journey.spec.ts` | T |
| RTM-ES-08 | Search, register, dashboard, scan-link | FR-ESTAB-017 | `services/estab-service/tests/file-search.test.ts`; `services/estab-service/tests/dashboard-sla-pendency-real-db.test.ts`; `apps/web/e2e/estab.spec.ts` | T |
| RTM-ES-09 | Approval orchestration: maker-checker, SLA, escalation, delegation, authority limits, dead-letter (§3.5; §1 contract) | `docs/specs/workflow/FRS.md` FR-WF-001..016 | `services/workflow-service/tests/authority-domain.test.ts`; `services/workflow-service/tests/advanced-graph-validation.test.ts`; `services/workflow-service/src/modules/sla/lane-compile.test.ts` (131 files); `tests/integration/workflow-sla-chains.test.ts`; `apps/web/e2e/workflow.spec.ts`; `apps/web/e2e/approvals.spec.ts` | T |
| RTM-ES-10 | eOffice integration across modules (process 5; `docs/architecture/EOFFICE-INTEGRATION-ARCHITECTURE.md`) | FR-ESTAB-005; FR-GRANT-009; FR-LEG-008; FR-CON-002; FR-ASSET-011 (spread across five FRS) | `services/estab-service/tests/eoffice-parity.test.ts`; `services/estab-service/tests/linkage-routes-rls.test.ts`; `tests/cross-service-live/eoffice-smarttransfer-callbacks.test.ts` | P (no single requirement owns the cross-module callback contract) |

### 4.5 Procurement, contracts, stores, assets, works (BRD §3.4, §4 processes 1, 9)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-PR-01 | Indent, annual procurement plan, GFR mode by value (process 1) | `docs/specs/procurement/FRS.md` FR-PROC-001..004 | `services/procurement-service/tests/indent-deep.test.ts`; `services/procurement-service/tests/gfr-bands.test.ts`; `services/procurement-service/tests/planning-lifecycle.test.ts`; `tests/e2e-live/specs/write-indent.spec.ts` | T |
| RTM-PR-02 | Tendering: two-bid, SoD on award, sealed bidders, tender docs, RFQ, e-auction | FR-PROC-005..009, FR-PROC-019 | `services/procurement-service/tests/tender-lifecycle.test.ts`; `services/procurement-service/tests/bid-evaluation-sealed.test.ts`; `services/procurement-service/tests/dom-011-rfq-lifecycle.test.ts` | P (e-auction / advances / debit notes: no test file name matches `auction`) |
| RTM-PR-03 | PO, amendment, goods receipt, 3-way match (process 1) | FR-PROC-010, 011, 013, 014, 015 | `services/procurement-service/tests/three-way-match-variance.test.ts`; `services/procurement-service/tests/po-amendment-lifecycle.test.ts`; `services/procurement-service/tests/grn-amendment.test.ts`; `tests/cross-service/flow2-grn-threeway-match.test.ts`; `tests/e2e-live/specs/threeway-mismatch.spec.ts`; `tests/e2e-live/specs/procurement-full-chain.spec.ts` | T |
| RTM-PR-04 | EMD and performance security | FR-PROC-016 | `services/procurement-service/tests/d4c-26-security-payment-ref.test.ts` (name suggests security payment refs); `apps/web/src/app/(app)/procurement/emd-bg/EmdBgActions.test.tsx` (UI only) | P (⚠ no backend test explicitly named for EMD/PBG lifecycle; mapping of d4c-26 is inferred from its name) |
| RTM-PR-05 | Vendor master, blacklist, debarment, scorecard (procurement suppliers) | FR-PROC-017, 018 | `services/procurement-service/tests/central-debarment.test.ts`; `services/procurement-service/tests/vendor-scorecard-domain.test.ts`; `services/procurement-service/tests/vendor-pii-access.test.ts` | T |
| RTM-PR-06 | GeM and CPPP/GePNIC integration (§5; §7 gap 10) | FR-PROC-012 (GeM order) | `services/procurement-service/tests/gem-adapter.test.ts`; `services/procurement-service/tests/gem-reconcile-domain.test.ts`; `services/procurement-service/tests/gepnic-adapter.test.ts`; `services/procurement-service/tests/cppp-adapter.test.ts` | P (GePNIC/CPPP adapters have tests but no named FR) |
| RTM-PR-07 | Contract lifecycle, milestones, bonds, clause library, e-sign, rate contracts | `docs/specs/contracts/FRS.md` FR-CON-001..016 | `services/contract-service/tests/approval-matrix-boundary.test.ts`; `services/contract-service/tests/approvals-cqrs.test.ts` (40 files); `tests/cross-service/flow4-contract-expiry-alert.test.ts`; `apps/web/e2e/contracts.spec.ts` | T |
| RTM-PR-08 | Stores ledger: receipt, issue, transfer, cycle count, valuation, SRN, 3-way gate | `docs/specs/inventory/FRS.md` FR-INV-001..014 | `services/inventory-service/tests/cycle-count.test.ts`; `services/inventory-service/tests/costing-valuation-wiring.test.ts` (46 files); `services/stock-service/tests/b4-entry-reason.test.ts` (28 files); `tests/e2e-live/specs/inventory-receipt-journey.spec.ts`; `apps/web/e2e/inventory.spec.ts`; `apps/web/e2e/stock.spec.ts` | T (BRD notes inventory/stock unification in `docs/INVENTORY-STOCK-UNIFICATION.md`; FR-INV-014 covers ledger choice) |
| RTM-PR-09 | Fixed-asset register, depreciation, transfer, disposal, AUC (process 9) | `docs/specs/assets/FRS.md` FR-ASSET-001..012 | `services/asset-service/tests/asset-domain.test.ts`; `services/asset-service/tests/uat-tperiod-ist-period.test.ts`; `tests/integration/asset-depreciation-chains.test.ts`; `apps/web/e2e/assets.spec.ts` (56 files) | T |
| RTM-PR-10 | Works: proposal, AA/TS, BOQ, tender, measurement book, RA bill, closure (§3.4) | `docs/specs/works/FRS.md` FR-WRK-001..013 | `services/works-service/tests/billing-domain.test.ts`; `services/works-service/tests/approval-domain.test.ts`; `services/works-service/tests/all-routes.test.ts` (77 files) | T |
| RTM-PR-11 | Projects: scheme, DPR, tasks, progress, fund release, UC, EVM, delay forecast | `docs/specs/project/FRS.md` FR-PRJ-001..017 | `services/project-service/tests/baselines-evm.test.ts`; `services/project-service/tests/all-routes.test.ts` (46 files); `apps/web/e2e/projects.spec.ts` | T |
| RTM-PR-12 | Inspections: plans, risk, checklists, evidence, findings, CAPA, enforcement | `docs/specs/inspection/FRS.md` FR-INSP-001..023 | `services/inspection-service/src/modules/assignment/domain.test.ts`; `services/inspection-service/src/modules/sync/domain.test.ts` (88 files) | T |
| RTM-PR-13 | Field operations: tasks, geo check-in, routes, offline sync (§3.4 `field-service` †) | `docs/specs/field/FRS.md` FR-FIELD-001..009 | `services/field-service/tests/domain.test.ts`; `services/field-service/tests/field-agent-scope.test.ts` (11 files) | T |
| RTM-PR-14 | Procure-to-pay end to end (process 1) | Spans FR-PROC-*, FR-FIN-003..005, FR-CON-*, FR-INV-* | `tests/integration/procurement-stock-chains.test.ts`; `tests/integration/procurement-asset-chains.test.ts`; `tests/e2e-live/specs/procurement-full-chain.spec.ts` | T (journey-level; no requirement ID for the end-to-end process itself) |

### 4.6 Governance and legal (BRD §3.5)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-LG-01 | Legal cases, hearings, orders, notices, opinions, limitation, e-Courts | `docs/specs/legal/FRS.md` FR-LEG-001..017 | `services/legal-service/src/modules/ecourts/sync-consumer-download.test.ts`; `services/legal-service/tests/b10-schema-drift-migration.test.ts` (53 files); `apps/web/e2e/legal.spec.ts` | P (⚠ the two sampled files are consumer and migration tests; hearing/opinion behaviours not evident by filename in legal-service) |
| RTM-LG-02 | Court case tracking: lifecycle, scrutiny, hearings, orders with DSC, public lookup | `docs/specs/legal/FRS.md` FR-CRT-001..009 | `services/court-service/tests/case-lifecycle-domain.test.ts`; `services/court-service/tests/hearing-domain.test.ts`; `services/court-service/tests/case-order-hearing-precheck.e2e.test.ts` (76 files) | T (⚠ court-service spec lives inside the legal FRS) |
| RTM-LG-03 | Contract clearance hand-off from legal to procurement | FR-LEG-007, FR-LEG-013 | `services/procurement-service/tests/comp-007-clearance-consumer.test.ts`; `services/document-service/tests/bulk-scan-contract-clearance.test.ts` | P (producer-side test in legal-service not located by name) |

### 4.7 Municipal operations and citizen services (BRD §3.6, §4 process 6)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-MU-01 | Municipal licensing/permit/operations family: building, drainage, sewerage, SWM, road-cut, crematorium, animal, fire, parks, parking, market, trade, shop, advertisement (§3.6 †) | `docs/specs/municipal-services/FRS.md` FR-ULB-001..006 (one FRS for 14 services) | `services/building-service/src/modules/permits/consumer.test.ts`; `services/fire-service/tests/applications.test.ts`; `services/roadcut-service/tests/applications.test.ts`; `services/swm-service/tests/collection.test.ts`; `services/market-service/src/modules/allotments/routes.test.ts` (110 test files across the 14 services; smallest is parking-service with 5) | P (⚠ coarse: 6 FRs for 14 services; thin test depth per service) |
| RTM-MU-02 | Street-vendor licensing (Street Vendors Act 2014) (§3.4 `vendor-service`) | `docs/specs/vendor/FRS.md` FR-VEND-001..013 | `services/vendor-service/tests/committee-decisions.test.ts`; `services/vendor-service/tests/licences.test.ts` (12 files) | T |
| RTM-MU-03 | Event management and fee challans (§3.6 `event-service` †) | `docs/specs/municipal-services/FRS.md` line 45 (in scope) and line 201 (event row: public event permission, NOC requests, permit, deposit decision, post-event inspection); shared FR-ULB-001..006 set, no event-specific FR IDs | `services/event-service/tests/applications.test.ts`; `services/event-service/tests/municipal-fee-challan-integration.test.ts` (9 files) | P (covered by the shared FR-ULB set; no event-specific FR IDs) |
| RTM-CZ-01 | Grievance registration, tracking, SLA auto-escalation, appeals (process 6) | `docs/specs/crm/FRS.md` FR-CRM-006..008, FR-CRM-012, FR-CRM-013 | `services/citizen-service/tests/grievance-domain-deep.test.ts`; `services/citizen-service/src/modules/appeal/domain.test.ts`; `services/crm-service/tests/grievance-assigned-at.test.ts`; `tests/integration/citizen-escalation-chains.test.ts`; `apps/web/e2e/citizen.spec.ts` | T |
| RTM-CZ-02 | RTI: registration, 30-day deadline, appeal (process 6) | FR-CRM-011; FR-LEG-011; FR-ESTAB-011 (three FRS own RTI) | `services/crm-service/tests/comp-007-rti-smoke.test.ts` (smoke only); no RTI-named test in `services/citizen-service` or `services/legal-service` found | P (⚠ RTI is specified in three places, with one smoke test; 30-day deadline test not found by name) |
| RTM-CZ-03 | Citizen service requests, certificates, fee payments (§3.6 `citizen-service`) | FR-CRM-009, FR-CRM-010 (service request). No FR found for certificates or fee payments | `services/citizen-service/tests/grievance-consumer-integration.test.ts`; `services/citizen-service/src/modules/application/intake-consent.test.ts` (113 files) | P (⚠ certificates/fee-payment spec not found in FRS) |
| RTM-CZ-04 | Helpdesk tickets, SLA, routing, agent capacity (§3.5) | FR-CRM-014, FR-CRM-015 | `services/helpdesk-service/tests/automation.test.ts`; `tests/cross-service/flow3-citizen-ticket.test.ts`; `tests/integration/helpdesk-chains.test.ts`; `apps/web/e2e/helpdesk.spec.ts` (52 files) | T |
| RTM-CZ-05 | Configurable services via Universal Service Designer (§4 process 11) | No FRS in `docs/specs/`. Separate BRD `docs/product/CIVITASONE-UNIVERSAL-SERVICE-DESIGNER-BRD.md` | `services/journey-service/tests/domain.test.ts` (7 files; journey-service is described as a "service journey", not confirmed to be the designer) | U (⚠ gap: no FRS, no test confirmed for the designer; ⚠ ASSUMPTION on journey-service relevance) |
| RTM-CZ-06 | Citizen engagement: alerts, notices, surveys, feedback and sentiment | FR-CRM-016, FR-CRM-017 | `services/crm-service/tests` (202 files; no file name clearly maps to alerts/surveys by name) | P (⚠ test mapping unconfirmed) |

### 4.8 CRM, engagement and intelligence (BRD §3.7)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-EN-01 | Leads: capture, lifecycle, assignment, escalation; contacts, accounts | `docs/specs/crm/FRS.md` FR-CRM-001..005 | `services/crm-service/tests/closure3-s4-12-lead-scored-emit.test.ts`; `services/crm-service/tests/account-merge-gap-accounts-05.test.ts`; `services/crm-service/tests/contacts-clear-leadstatus-export-segment.test.ts` (202 files); `tests/contract/crm-link-integrity.contract.test.ts`; `apps/web/e2e/crm.spec.ts` | T |
| RTM-EN-02 | Customer data platform (§3.7 `cdp-service` †) | `docs/specs/engagement-platform/FRS.md` section "cdp-service" (headings, no FR IDs; `FR-CDP-*` referenced in text) | `services/cdp-service/tests/cdp-activations.test.ts`; `services/cdp-service/tests/cdp-aadhaar-ingest-refusal.test.ts` (29 files) | T |
| RTM-EN-03 | Loyalty (§3.7 `loyalty-service` †) | `docs/specs/engagement-platform/FRS.md` section "loyalty-service (maturity: partial)" | `services/loyalty-service/tests/domain.test.ts`; `services/loyalty-service/tests/closure3-s5-03-accrual-balance-ledger-consistency.test.ts` (10 files) | T |
| RTM-EN-04 | Recommendations (§3.7 `recommendation-service` †) | same FRS, section "recommendation-service (maturity: partial)" | `services/recommendation-service/tests/cross-sell-measurement.test.ts`; `services/recommendation-service/tests/account-intelligence.test.ts` (19 files) | T |
| RTM-EN-05 | Telephony: call logging, IVR, click-to-call (§3.7) | `docs/specs/municipal-services/FRS.md` lines 26-27 (grounded_in), 45 (in-scope list), 49 (scoping note: CTI platform, not a ULB regulatory service) and 200 (telephony row). No dedicated FRS file and no dedicated `FR-` IDs | `services/telephony-service/tests/carrier-adapter-timeout.test.ts`; `services/telephony-service/tests/ch11-voice-broadcast.test.ts` (29 files); `apps/web/e2e/telephony.spec.ts` | P (⚠ covered as a row in the municipal-services FRS only; no telephony-specific FR IDs) |
| RTM-EN-06 | ML: feature store, model registry, predictions advisory only (§1 never-break; §3.7) | `docs/specs/ai-services/FRS.md` FR-ML-001..006 | `services/ml-service/tests/anomaly-detection.test.ts`; `services/ml-service/tests/comp-007-purge-consumer.test.ts` (32 files) | T (BRD §1 "ML advisory only": no test found asserting that predictions cannot affect score or money paths) |
| RTM-EN-07 | AI agent: chat, copilot, guardrails, tool catalogue (§3.7 `ai-agent-service` †) | `docs/specs/ai-services/FRS.md` FR-AI-001..010 | `services/ai-agent-service/tests/chat-copilot.test.ts`; `services/ai-agent-service/tests/agent-authoring.test.ts`; `services/ai-agent-service/tests/ai-agent-routes.test.ts` (14 files); `apps/web/e2e/ai.spec.ts` | T |
| RTM-EN-08 | Journey service (§3.6 `journey-service` †) | `docs/specs/engagement-platform/FRS.md` section "journey-service (maturity: partial)" | `services/journey-service/tests/journey-list-contract.test.ts`; `services/journey-service/tests/journey-cache-regression.test.ts` (7 files) | T |

### 4.9 Compliance and non-functional (BRD §5, §6)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-CP-01 | DPDP Act 2023: consent, erasure, PII encryption (§5; §6) | Fragments: FR-VIS-017, FR-NOTIFY-005, FR-PROC-007; no DPDP-wide FRS | `tests/data-integrity/pii-at-rest.test.ts`; `services/procurement-service/tests/pii-encryption.property.test.ts`; `services/visitor-service/tests` (FR-VIS-017) | P (no consolidated erasure/consent requirement; erasure test not found by name outside visitor) |
| RTM-CP-02 | GFR maker-checker and sanction discipline (§5) | FR-FIN-001, 004, 006; FR-WF-004; FR-PROC-006 | `services/finance-service/tests/maker-checker-money.test.ts`; `tests/quality-program/L10-domain-correctness/finance-guards-mutants.test.ts` | T |
| RTM-CP-03 | CERT-In audit retention, IT Act 65B hash chain (§5) | FR-AUDIT-002, FR-ESTAB-002 | `services/estab-service/tests/noting-hash-chain.test.ts`; `tests/quality-program/L6-security/audit-immutability.test.ts` | P (≥180-day retention requirement: no test found) |
| RTM-CP-04 | GIGW 3.0 and WCAG 2.2 AA accessibility (§5; §6) | None in FRS; owned by `docs/GIGW-COMPLIANCE-CHECKLIST.md` | `apps/web/e2e/hrms-payroll/accessibility.spec.ts`; `apps/web/e2e/hrms-payroll/keyboard-nav.spec.ts`; `tests/e2e-live/specs/chart-alt-tables.spec.ts` | P (⚠ accessibility specs found for HRMS only; BRD says manual assistive-tech testing and STQC are open) |
| RTM-CP-05 | Security: IDOR, internal-bypass, authz matrix, VAPT (§5; §6) | `NFR-*` per FRS; no security FRS | `tests/security/idor.test.ts`; `tests/security/x-internal-bypass.test.ts`; `tests/quality-program/L2-authz-bola/authz-matrix.test.ts`; `docs/compliance/VAPT-ASSESSMENT-2026.md` | P (tests exist; no requirement IDs) |
| RTM-CP-06 | Availability, DR drill, backup/restore (§6) | `NFR-*` per Tier-1 FRS (finance, hrms, estab); targets in runbooks | `tests/ops/restore-drill.test.ts`; `tests/ops/backup-databases.test.ts`; `tests/ops/publish-drill-report.test.ts` | P (BRD ⚠: targets not confirmed as measured in production; no SLO-measurement test) |
| RTM-CP-07 | Scale and performance (§6; `docs/SCALE-TO-1-LAKH-ANALYSIS.md`) | `NFR-*` per FRS | `tests/infra/helm-autoscaling.test.ts`; `tests/integration/perf-001-pgbouncer-pooling.test.ts`; `services/payroll-service/tests/perf-005-n-plus-one.test.ts` | P (no load-test result file located) |
| RTM-CP-08 | Cross-module event contracts (§4 processes; §6) | Spread across FRS "Data & events" sections | `tests/contract/cross-service-events.contract.test.ts`; `tests/contract/command-result.contract.test.ts`; `tests/contract/route-existence.contract.test.ts` | T |

### 4.10 Segments with no built capability (BRD §2, §7)

| ID | BRD capability | FRS doc and requirement section | Test / UAT evidence | Status |
|---|---|---|---|---|
| RTM-SG-01 | Education / University: student master, admissions, academics, exams, fee collection, `education` profile (§2.1; §7 gap 9) | None. BRD itself says "BUILD GAP" | None found | U (⚠ gap; consistent with BRD) |
| RTM-SG-02 | Tenant profile catalogue: `psu`, `section8`, `ngo`, `cooperative`, `private` placeholders (§7 gap 5) | `docs/specs/admin/FRS.md` FR-ADMIN-003/004 (mechanism only); segment designs in `docs/design/*` | `services/admin-service/tests/composition-domain.test.ts`; `services/finance-service/tests/finance-profile-activation.test.ts` | P (mechanism tested; placeholder profiles have no behaviour to test) |
| RTM-SG-03 | Rule packs (`ida_cda`, `pms_prp`, `cag_dpe`, `fcra_12a_80g`) (§7 gap 2) | None | None found | U (⚠ BRD says "decorative", no consumer) |
| RTM-SG-04 | Per-tenant account determination / posting-rule engine (§7 gap 4) | None | None found | U (⚠ BRD ⚠ ASSUMPTION unverified) |

## 5. Coverage summary

Counts below are computed from the Status column of section 4 and are **row-level**, not FR-level.

| Measure | Count | Notes |
|---|---|---|
| Capability rows in this matrix | 109 | Assigned IDs `RTM-*`; BRD has no native IDs |
| Rows traced to an FRS section | 96 of 109 | T (70) plus P (26 of 27; RTM-CP-04 has no FRS). Two of these (RTM-PL-19, RTM-CP-05) trace only to scattered `NFR-*` fragments. RTM-EN-05 and RTM-MU-03 count here as rows in `docs/specs/municipal-services/FRS.md` |
| Rows with no FRS | 13 of 109 | 6 tests-only (S): policy, install, plugin/theme, queue, metadata, location (these are now documented in `docs/specs/platform-infrastructure/FRS.md`, landing in the same bundle; not on origin/main at this commit); 6 untraced (U): Section 8, PSU, Education, Service Designer, rule packs, account determination; plus RTM-CP-04 (GIGW/WCAG) |
| Rows with at least one test file found | 103 of 109 | T + P + S |
| Rows with no test found | 6 of 109 | All U rows: RTM-FN-18, FN-19, CZ-05, SG-01, SG-03, SG-04 |
| Fully traced (T: FRS and tests) | 70 | About 64% of rows |
| Partially traced (P) | 27 | See the note in each row |
| Tests only, spec missing (S) | 6 | |
| Untraced (U) | 6 | |
| FRS documents | 35 | `docs/specs/*/FRS.md`; plus 2 spec folders without an FRS (`estab-inv-int-go-live`, `zero-training-ux-uplift`: design/requirements/tasks only) |
| FRS requirement IDs | 480 `### FR-` headings (498 unique `FR-` IDs including in-text references) | 6 to 26 per module |
| FRS that cite a test path in their own text | 23 of 35 | None link FR IDs to tests one for one |
| Test files that cite an FR/AC/NFR ID | 0 | Verified by `git grep` |
| Test and spec files tracked | 7,007 | At origin/main `0d3bb3d3c` |

Row counts are not FR counts: a "T" row may hide untested FRs inside its range. A per-FR matrix would need the ID convention proposed in section 7.

Biggest traceability gaps, in order:
1. **No ID linkage between tests and requirements.** Zero test files cite an FR/AC/NFR ID, so every "T" is inferred from names. Requirement-level verification (all 530+ FRs) cannot be proven from this repo today.
2. **No UAT case register.** `docs/uat/` holds only a CHANGELOG. The only sign-off reports are HRMS (sprint 9, sprint 15). Finance, procurement, estab and citizen have no per-case UAT evidence file.
3. **Services with no dedicated FRS:** policy, install, plugin, theme, queue, metadata, location (RTM-PL-05, 14..18). These are now documented in `docs/specs/platform-infrastructure/FRS.md`, landing in the same bundle (not on origin/main at this commit). telephony and event are covered as rows in `docs/specs/municipal-services/FRS.md` (lines 45, 49, 200, 201) but have no dedicated FRS file or dedicated `FR-` IDs (RTM-EN-05, MU-03).
4. **Unbuilt but specified:** SmartTransfer FR-ST-005..012 (8 of 12 FRs marked NOT BUILT); Section 8, PSU and Education have neither spec nor tests.
5. **Coarse specs for large scopes:** one FR-ULB set (6 FRs) for 14 municipal services; one FR-FIN-013 for all segment add-ons although `msme-m0..m8` tests show a multi-milestone build; payroll and NACH specified inside the HRMS FRS.
6. **BRD drift:** BRD §4.8/§7.7 says MSME sales invoicing is absent, but `services/finance-service/tests/msme-m2-sales-domain.test.ts` and siblings exist.

## 6. UAT artefacts located

| Artefact | Path | Covers |
|---|---|---|
| HRMS UAT sign-off, sprint 15 | `docs/uat-report-sprint15.md` | HRMS and payroll (RTM-HR-01..12) |
| UAT report, sprint 9 | `docs/uat-report-sprint9.md` | Earlier wave (not re-read in detail) |
| Final UAT gap report | `docs/FINAL-UAT-GAP-REPORT.md` | Gap listing, not a case register |
| UAT-named service tests | for example `services/admin-service/tests/uat-w5b-admin.test.ts`, `services/procurement-service/tests/uat-g4-db-defects.test.ts`, `services/asset-service/tests/uat-db-defects.test.ts` | Defect-regression tests derived from UAT |
| Live UAT browser suite | `apps/web/e2e-uat-live/hr-payroll-uat.spec.ts` | HR and payroll only |
| Journey specs on live stack | `tests/e2e-live/specs/*.spec.ts` (estab, finance, HR, inventory, procurement, three-way match) | Procure-to-pay, eFile, quarters, inventory |
| UAT prompts | `.claude/headless-prompts/uat/` | Prompts, not evidence (gitignored dot-dir tooling) |

## 7. Gaps

- **Requirement-to-test IDs:** adopt a convention (for example a `// covers: FR-FIN-004` header or `describe('FR-FIN-004 ...')`) so this matrix can be generated instead of hand-inferred. Owner: QA Lead.
- **Per-module UAT case registers** (`docs/uat/<module>.md`) for finance, procurement, estab, citizen, assets, works. Owner: QA Lead with module leads.
- **FRS to be written or split out:** dedicated FRS (with `FR-` IDs) for telephony-service and event-service, and the Universal Service Designer. policy/install/plugin/theme/queue/metadata/location are addressed by `docs/specs/platform-infrastructure/FRS.md` (pending merge).
- **Splitting coarse FRS:** municipal-services (14 services), FR-FIN-013 (segment add-ons), a payroll FRS separate from hrms, a revenue FRS separate from billing, a court FRS separate from legal.
- **Thin tests flagged by name:** RTI (one smoke test), e-auction, EMD/PBG backend lifecycle, ≥180-day audit retention, HR gratuity-path reconciliation, "ML advisory only" invariant, DPDP erasure outside visitor, accessibility outside HRMS.
- **Segments:** Section 8, PSU, Education stay U until a pilot or LOI (BRD §8).

## 8. Maintenance

Regenerate on each BRD or FRS version bump. Quarterly, per `docs/standards/DOC-STANDARD.md` §11 cadence for `reference` docs. Re-run the test inventory with `git ls-files 'services/*' | grep -E '\.test\.tsx?$'` and re-check the zero-ID-citation finding with `git grep -nE '\b(FR|AC|NFR)-[A-Z]+-[0-9]{3}' -- 'services/*/tests' tests apps/web/e2e`.

## 9. Assumptions & open questions

- ⚠ ASSUMPTION: BRD capability IDs. The BRD has none, so `RTM-<domain>-nn` rows are this document's own decomposition of BRD §3 tables, §4 processes, §5, §6 and §7. A different split would change the counts in §5. Owner: Product.
- ⚠ ASSUMPTION: test-to-requirement links are inferred from directory and file names. File contents were **not read**, so a test whose name matches may not assert the stated behaviour, and tests with unrelated names may cover a requirement. Owner: QA Lead.
- ⚠ ASSUMPTION: "N test files" counts files matching `*.test.ts(x)`, `*.spec.ts`, `*.test.mjs` under the service directory, including `src/` co-located tests; it does not measure behavioural coverage or pass/fail.
- ⚠ ASSUMPTION: the FRS requirement-ID counts come from unique `FR-` headings and in-text IDs per file; `engagement-platform` has no FR-numbered headings, so its per-service sections are treated as one requirement block each.
- ⚠ ASSUMPTION: `journey-service` is not confirmed to implement the Universal Service Designer (RTM-CZ-05).
- ⚠ ASSUMPTION: `docs/uat-report-sprint9.md`, `docs/FINAL-UAT-GAP-REPORT.md` were not read in full; only presence and the head of sprint 15 were checked.
- Open: does `docs/gap-ledger/` (75 files, 4,676 observations per BRD §7) count as requirement evidence? It is treated here as a defect backlog, not a requirement source.
- Open: whether `docs/specs/estab-inv-int-go-live/` and `docs/specs/zero-training-ux-uplift/` (design/requirements/tasks, not FRS) should be traced in a later version. Owner: QA Lead.
- Open: BRD §7 and the MSME test suite disagree on MSME sales invoicing status (see RTM-FN-11). Owner: Finance Module Lead.

## 10. Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | QA Lead | First draft: 109 capability rows, BRD to FRS to test, at origin/main `0d3bb3d3c` |
