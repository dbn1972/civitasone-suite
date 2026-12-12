---
title: "HRMS and Payroll Functional Requirements Specification"
doc_type: frs
status: draft
owner: HR domain
segments: [govt_dept, psu, section8, msme, education]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - services/hrms-service/src/topics.ts
  - services/hrms-service/src/modules/employee/routes.ts
  - services/hrms-service/src/modules/employee/engagement-policy.ts
  - services/hrms-service/src/modules/lifecycle/routes.ts
  - services/hrms-service/src/modules/lifecycle/validators.ts
  - services/hrms-service/src/modules/recruitment/edition-policy.ts
  - services/hrms-service/src/modules/recruitment/offer-routes.ts
  - services/hrms-service/src/modules/service-book/routes.ts
  - services/hrms-service/src/modules/attendance/routes.ts
  - services/hrms-service/src/modules/attendance/commands.ts
  - services/hrms-service/src/modules/leave/routes.ts
  - services/hrms-service/src/modules/leave/domain.ts
  - services/hrms-service/src/modules/pay-matrix/generate.ts
  - services/hrms-service/src/modules/pay-matrix/routes.ts
  - services/hrms-service/src/modules/pay-profile/domain.ts
  - services/hrms-service/src/modules/pension/engine.ts
  - services/hrms-service/src/modules/disciplinary/routes.ts
  - services/hrms-service/src/modules/apar/routes.ts
  - services/hrms-service/src/modules/reservation/routes.ts
  - services/hrms-service/src/modules/seniority/routes.ts
  - services/hrms-service/migrations/0005_configurable_leave_policies.sql
  - services/hrms-service/migrations/0025_employee_status_contract.sql
  - services/payroll-service/src/topics.ts
  - services/payroll-service/src/modules/payroll/domain.ts
  - services/payroll-service/src/modules/payroll/run-maker-checker.ts
  - services/payroll-service/src/modules/payroll/routes.ts
  - services/payroll-service/src/modules/integration/consumer.ts
  - services/payroll-service/migrations/0006_da_rates.sql
  - services/payroll-service/migrations/0047_fix_payroll_status_check_constraints.sql
  - services/payroll-service/migrations/0170_pay_components_ctc_ready.sql
  - services/estab-service/src/modules/linkage/consumer.ts
  - services/admin-service/migrations/0025_module_composition.sql
  - docs/runbooks/hrms.md
  - docs/runbooks/payroll.md
  - docs/runbooks/estab.md
  - docs/gap-ledger/hr.md
  - docs/gap-ledger/payroll.md
  - docs/gap-ledger/recruitment.md
  - docs/product/SEGMENT-CATALOGUE.md
  - docs/design/PSU-SEGMENT.md
---

# HRMS and Payroll Functional Requirements Specification

## Purpose

This document specifies, from source, what the HR and Payroll modules of CivitasOne do today and what they do not do yet. It follows the hire-to-retire chain: recruitment, onboarding, service book, attendance and leave, payroll, and separation. It is for product owners, analysts, QA, and reviewers who need a requirement set that matches the code. Behaviour claims cite a path. Intent that has no code is listed under Gaps, not described as built.

## Scope

In scope:

- `hrms-service` (`services/hrms-service/`): employee master, recruitment and assessment, onboarding, lifecycle (confirmation, promotion, transfer, separation), service book, attendance, leave, appraisal (APAR), disciplinary, pension, GPF/NPS/CPF accounts, claims, loans and advances, seniority, reservation roster, manpower planning.
- `payroll-service` (`services/payroll-service/`): pay structures and components, monthly runs, statutory deductions, tax, loans, full-and-final (F&F), pensioner payroll, Form 16, bank files and NACH.
- The HR-facing edge of `estab-service` only: the eOffice file linkage that approves HR transfers, promotions and disciplinary actions (`services/estab-service/src/modules/linkage/consumer.ts`).

Out of scope: the estab file, DAK, RTI, fleet, quarters and booking features (they need their own FRS); finance GL posting; the web screens (the UI is covered by `docs/gap-ledger/hr.md` and `docs/gap-ledger/payroll.md`).

Segments: all five are named in the front-matter because the code is tenant-profile driven, but only the govt and Section 8 paths are exercised in depth. See Segment variations.

## Module overview

HRMS owns the person and the service record. Payroll owns the money. HRMS tells payroll about people through events (`hrms.employee.created`, `hrms.employee.separated`, `hrms.leave.approved`, `hrms.attendance.marked`) and payroll calls HRMS back for attendance and leave loss-of-pay facts (`services/payroll-service/src/modules/integration/consumer.ts`, `services/payroll-service/src/shared/hrms-client.ts`). Both services are asynchronous: mutating routes validate and publish a command, answer 202, and a consumer applies the change (`services/hrms-service/src/topics.ts`, `services/payroll-service/src/topics.ts`). Both own separate databases and tenant-scoped tables with row-level security (`services/hrms-service/migrations/0026_rls_tenant_isolation.sql`, `services/payroll-service/migrations/0015_rls_tenant_isolation.sql`).

Operational facts (ports, dependencies, failure modes) are in `docs/runbooks/hrms.md`, `docs/runbooks/payroll.md` and `docs/runbooks/estab.md`. The governing BRD is `docs/product/CIVITASONE-MASTER-BRD.md`; ⚠ ASSUMPTION — verify: no HR-specific BRD exists under `docs/product/`, so requirement-to-BRD traceability is not available.

## Actors & permissions

Role strings below are the literals found in `requireRole(...)` constants. Each module declares its own arrays, so the same role can mean different reach per module.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| `hr_admin` | Everything an `hr_officer` can, plus admin-only actions: employee login-link, holds, BGV/property policy, pension-scheme changes, leave policy admin, HR admin lifecycle actions | Run or approve payroll runs (payroll roles only) | `services/hrms-service/src/modules/lifecycle/routes.ts:39`, `services/hrms-service/src/modules/employee/routes.ts:65` |
| `hr_officer` | Create and edit employees, confirm, separate, run onboarding, mark attendance, recruitment operations | Admin-only actions (`HR_ADMIN_ROLES` is `hr_admin`, `super_admin`) | `services/hrms-service/src/modules/employee/routes.ts:28`, `services/hrms-service/src/modules/lifecycle/hold-routes.ts:25` |
| `manager` | Read employees, attendance, appraisals; approve team leave; act as reporting officer | HR writes (employee create/confirm/separate) | `services/hrms-service/src/modules/employee/routes.ts:29`, `services/hrms-service/src/modules/attendance/routes.ts:49` |
| `employee` | Self-service: own profile, leave balance, attendance, leave applications, service book, payslips | Read other employees; see another person's pay | `services/hrms-service/src/modules/self-service/routes.ts`, `services/hrms-service/src/modules/service-book/routes.ts:19`, `services/payroll-service/src/modules/payroll/routes.ts` (`/v1/payroll/slips/mine`) |
| `vigilance_officer` | Conflict-of-interest declarations and vigilance reads alongside HR roles | General HR writes | `services/hrms-service/src/modules/disciplinary/coi-routes.ts:26` |
| `payroll_admin`, `payroll_officer` | Create payroll runs, structures, components, loans, tax setup, F&F compute; read UAN/directory | Approve a run they created; disburse a run they approved | `services/payroll-service/src/modules/payroll/fin03-routes.ts:31`, `services/payroll-service/src/modules/payroll/run-maker-checker.ts` |
| `finance_officer` | Read payroll runs, claims and loans; finance-side F&F approval; HR claims and CPF/GPF reads | Create runs | `services/payroll-service/src/modules/payroll/gap-routes.ts:43`, `services/hrms-service/src/modules/claims/routes.ts:33` |
| `competent_authority`, `legal_officer` | Approve recruitment offers (known approver set with `hr_admin`, `finance_officer`) | General HR operation | `services/hrms-service/src/modules/recruitment/offer-routes.ts:37` |
| `super_admin` | Included in nearly every role array | n/a | all route files above |
| `audit_admin` | Read AI fraud-detection output alongside `hr_admin` | HR writes | `services/hrms-service/src/modules/ai-fraud/routes.ts:20` |

Other role strings that occur (`it_admin`, `security_admin`, `admin`) are used in narrow routes only (bulk import, device trust). ⚠ ASSUMPTION — verify: the Keycloak realm role list matches these literals; this FRS does not cross-check identity-service.

## Functional behaviours

### FR-HRMS-001: Create and import employees

- **Trigger / precondition:** An `hr_admin` or `hr_officer` submits a new employee, or `hr_admin`/`super_admin`/`admin` uploads a bulk batch.
- **Main flow:**
  1. `POST /v1/hrms/employees` validates and publishes `hrms.employee.create`; a consumer inserts the record and emits `hrms.employee.created`.
  2. `POST /v1/hrms/employees/bulk` records a batch and its pending rows, then fans out one create command per row.
  3. The employee type (`hrms_employee_types`) decides pay route, statutory eligibility and default probation (see BRL-HRMS-005).
- **Alternate / error flows:** Rows that never reach the queue are compensated by `hrms.employee.bulk_import.not_queued`, so a half-published batch ends `completed` with named failures, not stuck in `processing`.
- **Postcondition:** An employee row exists in `employee.hrms_employees` with a status from the allowed set (BRL-HRMS-001).
- **Source (path):** `services/hrms-service/src/topics.ts`, `services/hrms-service/src/modules/employee/routes.ts`, `services/hrms-service/src/modules/bulk-import/routes.ts`

### FR-HRMS-002: Recruitment from requisition to hire

- **Trigger / precondition:** A vacancy exists. Tenants on the govt edition must source every public vacancy from an approved requisition.
- **Main flow:**
  1. Requisition: create, submit, approve, return, hold, publish, close, reopen, clone, cancel (`/v1/hrms/requisitions...`).
  2. Candidate registers, verifies by OTP, fills education, employment, references, resume, and submits an application; an application fee can be assessed and paid.
  3. Eligibility is evaluated against qualification requirements; screening decisions and overrides are recorded (screening override is maker-checker).
  4. Assessments: blueprint, question bank, schedule, attempt (identity verification, accommodation, submit), result and disposition.
  5. Interviews: schedule, panel with recusal and conflict-of-interest scan, scores, consolidation, outcome.
  6. Selection list: entries, approve, publish, expire; reservation roster applies category points.
  7. Offer: create, submit, approve (known approver roles), release, accept or decline, revise, withdraw, expire, joining extension.
  8. `POST /v1/hrms/applications/:id/hire` converts the accepted candidate into an employee and emits `hrms.recruitment.position_filled` for manpower-plan requisitions.
- **Alternate / error flows:** Offer expiry, candidate decline and joining-extension reject return the position to the pool; rejection notices carry a disclosure policy (migration 0094).
- **Postcondition:** Application is hired; employee exists in `probation` (default; see BRL-HRMS-005).
- **Source (path):** `services/hrms-service/src/modules/recruitment/` (route files), `services/hrms-service/src/modules/recruitment/offer-routes.ts`, `services/hrms-service/src/modules/recruitment/edition-policy.ts`, `services/hrms-service/migrations/0073_recruitment_requisitions.sql` through `0098_application_fee.sql`

### FR-HRMS-003: Onboarding

- **Trigger / precondition:** An employee has been created or hired.
- **Main flow:**
  1. HR applies an onboarding template (`/v1/hrms/employees/:id/onboarding/apply-template`) to create tasks.
  2. Mandatory documents are marked received and verified per document type.
  3. Background-verification checks, property issue and return, and policy acknowledgements are recorded.
  4. A buddy is assigned; tasks are completed one by one.
- **Alternate / error flows:** HR can place a hold on an employee (`/v1/hrms/employees/:id/holds`), approved or rejected by `hr_admin` and released later.
- **Postcondition:** Onboarding tasks and documents are closed; data is held in `lifecycle.hrms_onboarding_tasks` and `lifecycle.hrms_onboarding_documents`.
- **Source (path):** `services/hrms-service/src/modules/lifecycle/onboarding-routes.ts`, `services/hrms-service/src/modules/lifecycle/bgv-property-policy-routes.ts`, `services/hrms-service/src/modules/lifecycle/hold-routes.ts`

### FR-HRMS-004: Confirmation and probation

- **Trigger / precondition:** Employee is in `probation`.
- **Main flow:**
  1. The reporting manager may record a recommendation (`POST /v1/hrms/employees/:id/confirmation-recommendation`).
  2. `hr_admin`/`hr_officer` confirms (`PATCH /v1/hrms/employees/:id/confirm`) with a confirmation date.
  3. A command `hrms.employee.confirm` is published; the consumer moves status to `confirmed`.
- **Alternate / error flows:** Confirming a non-probation employee returns 409 `INVALID_STATUS_TRANSITION`; a confirmation date before joining or in the future is refused; probation can be extended (`PATCH .../probation-extension`, audited).
- **Postcondition:** Status `confirmed`; service-book entry written.
- **Source (path):** `services/hrms-service/src/modules/employee/routes.ts:171`, `services/hrms-service/src/topics.ts`

### FR-HRMS-005: Promotion, transfer and posting

- **Trigger / precondition:** HR initiates a promotion or transfer for a serving employee.
- **Main flow:**
  1. HR creates the promotion or transfer (`/v1/hrms/lifecycle/promotions`, `/v1/hrms/lifecycle/transfers`) and may submit it for approval (`.../submit-approval`).
  2. Estab raises an eFile with `source_ref_type` `hr_transfer` or `hr_promotion`; the decision returns as `hrms.transfer.file_decided` or `hrms.promotion.file_decided`.
  3. On approval a transfer order is issued, the employee is relieved and then joins (`issue-order`, `relieve`, `join`).
  4. A completed transfer publishes a signal for downstream consumers.
- **Alternate / error flows:** A rejected eFile leaves the record unapplied. Posting events for payroll and smarttransfer are behind `HRMS_POSTING_EVENTS_ENABLED` and are not advertised as wired.
- **Postcondition:** Posting and designation updated; service-book entry added.
- **Source (path):** `services/hrms-service/src/modules/lifecycle/routes.ts`, `services/hrms-service/src/modules/lifecycle/eoffice-consumer.ts`, `services/hrms-service/src/modules/lifecycle/promotion-eoffice-consumer.ts`, `services/estab-service/src/modules/linkage/consumer.ts`, `services/hrms-service/src/topics.ts` (comment near line 287)

### FR-HRMS-006: Service book

- **Trigger / precondition:** Any lifecycle event, or an HR entry.
- **Main flow:** Entries are written for events (joining, confirmation, promotion, transfer, increments); HR can add and edit entries; the employee or officer attests (`POST /v1/hrms/service-book/entries/:entryId/attest`); a PDF export is available. Employees read their own via `GET /v1/hrms/service-book/me`.
- **Alternate / error flows:** Reads are limited to `HR_ROLES`, `manager` and `employee` (own record).
- **Postcondition:** An attested, dated service record in `lifecycle.hrms_service_book_entries` and `employee.hrms_service_book`.
- **Source (path):** `services/hrms-service/src/modules/service-book/routes.ts`, `services/hrms-service/src/modules/service-book/pdf-routes.ts`

### FR-HRMS-007: Attendance and period lock

- **Trigger / precondition:** Employee works under an attendance mode set by the engagement type (`muster_lop` default).
- **Main flow:**
  1. Attendance is marked (`POST /v1/hrms/attendance`), by geo check-in, face verification, shift roster or regularisation.
  2. Regularisation requests are approved or rejected with event emission.
  3. HR locks a month (`POST /v1/hrms/attendance/locks`) which publishes `hrms.attendance.period_locked`; unlock publishes `period_unlocked`.
  4. Payroll reads attendance-derived loss of pay (LOP) for the period.
- **Alternate / error flows:** WFH requests are limited by a weekly day cap and gazetted-officer rule; overtime and shift-change requests have their own tables.
- **Postcondition:** Period locked; further edits to that month are refused.
- **Source (path):** `services/hrms-service/src/modules/attendance/routes.ts`, `services/hrms-service/src/modules/attendance/commands.ts`, `services/hrms-service/migrations/0083b_attendance_period_lock.sql`, `services/payroll-service/src/modules/integration/lop-math.ts`

### FR-HRMS-008: Leave

- **Trigger / precondition:** Leave types and tenant policy exist.
- **Main flow:**
  1. HR configures leave types and per-employee-type policy rules (max days, carry-forward, encashable, service months, gender restriction, medical certificate, sandwich rule).
  2. HR or auto-credit allocates balances; the employee applies (`POST /v1/hrms/leave-applications` or `/leave-requests`); a preview endpoint shows the effect first.
  3. Approver approves or rejects; `hrms.leave.approved` is published and payroll converts unpaid leave into LOP.
  4. Year-end preview shows carry-forward and lapse.
- **Alternate / error flows:** Half-day and short leave are allowed only as `CL` (`HALF_DAY_NOT_ALLOWED`). Creating or deactivating organisation-defined leave types goes through a change-request and decide workflow.
- **Postcondition:** Balance updated; leave application status terminal.
- **Source (path):** `services/hrms-service/src/modules/leave/routes.ts`, `services/hrms-service/src/modules/leave/domain.ts:58`, `services/hrms-service/src/modules/leave/type-admin-routes.ts`, `services/hrms-service/migrations/0005_configurable_leave_policies.sql`

### FR-HRMS-009: Appraisal (APAR) and discipline

- **Trigger / precondition:** An APAR cycle is opened for an employee type eligible for appraisal.
- **Main flow:** APAR moves through self-appraisal, reporting officer, reviewing officer, accept, representation, finalise (`/v1/hrms/apar/:id/...`). Disciplinary cases move through charge memo, inquiry, finding, penalty, appeal, appeal decision and close or drop, with suspensions and subsistence review. Penalty submission goes to eOffice for approval (`hrms.disciplinary.file_decided`).
- **Alternate / error flows:** ICC (POSH) complaints and hearings are a separate table set with annual reports.
- **Postcondition:** Finalised APAR or closed case; entries feed the service book and seniority/DPC eligibility.
- **Source (path):** `services/hrms-service/src/modules/apar/routes.ts`, `services/hrms-service/src/modules/disciplinary/routes.ts`, `services/hrms-service/src/modules/disciplinary/state-machine.ts`, `services/hrms-service/src/modules/seniority/routes.ts`

### FR-HRMS-010: Pay setup (profile, matrix, structure)

- **Trigger / precondition:** An employee needs a pay basis.
- **Main flow:**
  1. HRMS holds a per-employee pay profile (`govt_scale`, `deputation_parent_scale`, `deputation_post_scale`, `ctc_contract`, `consolidated_contract`), maker-checker approved.
  2. For govt scale, the 7th CPC pay matrix lookup and annual increment use a generated matrix.
  3. Payroll holds the structure and components (earning, deduction, employer cost) with effective-dated rules.
- **Alternate / error flows:** The live annual increment returns 409 while `PAY_MATRIX_OFFICIAL` is not `true` (see Gaps). HRMS refuses a pay-profile change that starts on or before the payroll-locked month (`/v1/payroll/internal/locked-through`).
- **Postcondition:** Employee has an effective pay profile; payroll uses it at the next run.
- **Source (path):** `services/hrms-service/src/modules/pay-profile/domain.ts`, `services/hrms-service/src/modules/pay-matrix/routes.ts:48`, `services/hrms-service/src/modules/pay-matrix/generate.ts`, `services/payroll-service/src/modules/payroll/routes.ts:73`, `services/payroll-service/migrations/0170_pay_components_ctc_ready.sql`

### FR-PAY-001: Monthly payroll run

- **Trigger / precondition:** Attendance period locked (operationally), pay profiles in place, DA rate effective for the month.
- **Main flow:**
  1. A payroll maker creates a run (`POST /v1/payroll/runs`; `payroll.run.create`); optional `GET /v1/payroll/runs/preflight` and `POST /v1/payroll/runs/:id/simulate`.
  2. The consumer computes one slip per eligible employee (status `processing` then `computed`); slips with negative net are `exception`.
  3. A different person approves (`PATCH /v1/payroll/runs/:id/approve`); arrears and TDS reviews must be acknowledged.
  4. A person other than the approver disburses (`PATCH .../disburse`); a bank file is generated and optionally signed; NACH returns are processed.
- **Alternate / error flows:** `revert` is allowed only from `failed`; `reject` sends a computed run back; `fail-stuck` recovers a stuck run. Duplicate runs for the same period are guarded (migrations 0007, 0013, 0084).
- **Postcondition:** Run `disbursed`; run and slips are paid or held; journal export or GL post follows (ledger mode).
- **Source (path):** `services/payroll-service/src/modules/payroll/routes.ts`, `services/payroll-service/src/modules/payroll/domain.ts:1417`, `services/payroll-service/src/modules/payroll/run-maker-checker.ts`, `services/payroll-service/src/modules/ledger-export/`

### FR-PAY-002: Statutory deductions and tax

- **Trigger / precondition:** A slip is being computed.
- **Main flow:** The slip engine applies PF, EPS, ESI, professional tax (versioned slabs, gender aware), labour welfare fund, TDS under s.192 with old and new regime, perquisites, Form 12BA, and monthly TDS capped by a deduction-share rule. Employees file tax declarations with proofs; Form 16 is generated singly or in bulk and can be verified.
- **Alternate / error flows:** Unrecorded months in the financial year are estimated and flagged `UNRECORDED_FY_MONTHS_ESTIMATED`; a TDS shortfall is flagged `TDS_SHORTFALL_UNRECOVERABLE`.
- **Postcondition:** Slip carries itemised statutory lines; challan and return filings can be generated.
- **Source (path):** `services/payroll-service/src/modules/payroll/domain.ts` (`computeSlip`, `s192MonthlyTds`, `DEFAULT_STATUTORY_CONFIG`), `services/payroll-service/src/modules/statutory/`, `services/payroll-service/src/modules/tax/`, `services/payroll-service/src/modules/form16-pdf/`

### FR-PAY-003: Loans, advances and reimbursements

- **Main flow:** HR-side loans and salary advances are requested and approved in HRMS; payroll-side loans have a ceiling per tenant, a schedule, disbursement and EMI recovery inside the run. Reimbursement claims with attachments are approved or rejected by payroll roles and `hr_admin`; only approved claims are paid.
- **Source (path):** `services/hrms-service/src/modules/employee/loans-routes.ts`, `services/payroll-service/src/modules/loans/`, `services/payroll-service/src/modules/payroll/fin03-routes.ts`, `services/payroll-service/migrations/0172_loan_ceilings.sql`

### FR-PAY-004: Separation, F&F, pension and retirement benefits

- **Trigger / precondition:** An exit is initiated (`PATCH /v1/hrms/employees/:id/separate`) for resignation, retirement, termination, VRS or death.
- **Main flow:**
  1. HRMS publishes `hrms.employee.separated`; a checklist is tracked (`/v1/hrms/separations/:id/checklist`); a PPO can be issued for retirement.
  2. Payroll consumes the event, drafts an F&F settlement (`payroll.fnf.draft_created`), computing gratuity by rule (`pog_act` or `ccs_dcrg`), leave encashment, LTC and other exemptions.
  3. The settlement moves submit, finance approve, disburse (or reject); death cases pay the nominee.
  4. For government retirees HRMS computes pension, DCRG, commutation and family pension; payroll runs a monthly pensioner payroll.
- **Alternate / error flows:** Separating an already-exited employee returns 409.
- **Postcondition:** Employee status `separated`/`retired`/`terminated`; settlement and pension records created.
- **Source (path):** `services/hrms-service/src/modules/employee/routes.ts:301`, `services/hrms-service/src/modules/lifecycle/validators.ts:65`, `services/hrms-service/src/modules/pension/engine.ts`, `services/payroll-service/src/modules/integration/consumer.ts`, `services/payroll-service/src/modules/fnf/`, `services/payroll-service/src/modules/gratuity-rules/`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-HRMS-001 | Employee status is one of `probation`, `confirmed`, `on_leave`, `suspended`, `deputation`, `retired`, `separated`, `terminated`, enforced by a CHECK. | `services/hrms-service/migrations/0025_employee_status_contract.sql` |
| BRL-HRMS-002 | Only an employee in `probation` can be confirmed; confirmation date cannot precede joining or be in the future. | `services/hrms-service/src/modules/employee/routes.ts:187` |
| BRL-HRMS-003 | Separation type is one of `resignation`, `retirement`, `termination`, `vrs`, `death`. | `services/hrms-service/src/modules/lifecycle/validators.ts:65` |
| BRL-HRMS-004 | Govt-edition tenants may create public vacancies only through an approved requisition; PSU and small-office default to direct creation; a per-tenant override exists. | `services/hrms-service/src/modules/recruitment/edition-policy.ts` |
| BRL-HRMS-005 | The engagement type decides leave, payroll, appraisal eligibility, payment route, pay mode, tax section, PF/ESI/NPS, gratuity, bonus, leave encashment, attendance mode and default probation months; a tenant row overrides the global catalogue of 5 types. | `services/hrms-service/src/modules/employee/engagement-policy.ts` |
| BRL-HRMS-006 | Half-day and short leave are Casual Leave only; leave policy rules are per tenant, leave type and employee type. | `services/hrms-service/src/modules/leave/domain.ts:58`, `services/hrms-service/migrations/0005_configurable_leave_policies.sql` |
| BRL-HRMS-007 | The pay profile is one of `govt_scale`, `deputation_parent_scale`, `deputation_post_scale`, `ctc_contract`, `consolidated_contract`; `govt_scale` is the default when no approved profile exists; a profile change cannot start in a payroll-locked month. | `services/hrms-service/src/modules/pay-profile/domain.ts`, `services/payroll-service/src/modules/payroll/routes.ts:73` |
| BRL-HRMS-008 | Pay matrix: 18 levels, entry pay per level, each next cell is previous plus 3 percent rounded to the nearest Rs 100; a live increment is blocked unless `PAY_MATRIX_OFFICIAL=true`. | `services/hrms-service/src/modules/pay-matrix/generate.ts`, `services/hrms-service/src/modules/pay-matrix/routes.ts:48` |
| BRL-HRMS-009 | CCS pension: minimum 10 years qualifying service, flat 50 percent of average emoluments, up to 40 percent commutation, DCRG capped at 16.5 times emoluments and Rs 20,00,000, family pension 30 percent (enhanced 50 percent). | `services/hrms-service/src/modules/pension/engine.ts` |
| BRL-PAY-001 | Run states: `draft` to `processing` to `computed` (or `failed`), `computed` to `approved`, `approved` to `disbursed`, `failed` back to `draft`. The DB also allows `paid` and `cancelled`. | `services/payroll-service/src/modules/payroll/domain.ts:1417`, `services/payroll-service/migrations/0047_fix_payroll_status_check_constraints.sql` |
| BRL-PAY-002 | Maker-checker: the approver of a run cannot be its creator; the disburser cannot be its approver; there is no override. | `services/payroll-service/src/modules/payroll/run-maker-checker.ts` |
| BRL-PAY-003 | Slip status is one of `computed`, `approved`, `paid`, `held`, `exception`; a negative net pay is `exception`. | `services/payroll-service/migrations/0047_fix_payroll_status_check_constraints.sql` |
| BRL-PAY-004 | All money is integer paise (bigint); amounts are rounded to the rupee by `roundRupee`. | `services/payroll-service/src/modules/payroll/domain.ts:550`, `docs/runbooks/payroll.md` |
| BRL-PAY-005 | DA is an effective-dated per-tenant rate in basis points, unique on tenant and effective date. | `services/payroll-service/migrations/0006_da_rates.sql` |
| BRL-PAY-006 | HRA percent is by city class X/Y/Z and DA tier (below 25 percent, 25 percent, 50 percent), for example X 24/27/30. | `services/payroll-service/src/modules/payroll/domain.ts:560` |
| BRL-PAY-007 | Platform statutory defaults: PF 12 percent on a Rs 15,000 wage ceiling, EPS 8.33 percent, ESI employee 0.75 percent and employer 3.25 percent on a Rs 21,000 ceiling, 80C cap Rs 1,50,000; tenant rows override by effective date. | `services/payroll-service/src/modules/payroll/domain.ts:372` |
| BRL-PAY-008 | Pay components carry `calc` (`pct_of_ctc`, `pct_of_basic`, `fixed`, `balancing`), employer cost class and wage-base flags; a structure used by a run is locked and changes need a new version. | `services/payroll-service/migrations/0170_pay_components_ctc_ready.sql` |
| BRL-PAY-009 | Gratuity is computed by a per-tenant rule, `pog_act` or `ccs_dcrg`; the default is `pog_act`. | `services/payroll-service/src/modules/gratuity-rules/rules.ts`, `docs/design/PSU-SEGMENT.md` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `employee.hrms_employees` | status, employee type, basic (paise), joining date, pay level, encrypted PII | Field-level AES-256-GCM on bank account and similar | `services/hrms-service/migrations/0001_init.sql`, `docs/runbooks/hrms.md` |
| `employee.hrms_employee_types`, `employee.engagement_type_catalogue` | category, payment route, tax section, statutory flags | Tenant master over global catalogue | `services/hrms-service/src/modules/employee/engagement-policy.ts` |
| `lifecycle.hrms_promotions`, `hrms_transfers`, `hrms_separations`, `hrms_service_book_entries` | effective date, order ref, status | Lifecycle record | `services/hrms-service/migrations/0023b_service_book.sql` |
| `attendance.hrms_attendance`, `hrms_attendance_locks`, `hrms_attendance_regularisations` | date, status, period lock | Lock drives payroll cut-off | `services/hrms-service/migrations/0083b_attendance_period_lock.sql` |
| `leave.hrms_leave_types`, `hrms_leave_policy_rules`, `hrms_leave_allocs`, `hrms_leave_apps` | type, balance, status | Policy per employee type | `services/hrms-service/migrations/0005_configurable_leave_policies.sql` |
| `candidate.*`, `assessment.*`, `manpower.requisitions` | candidate, application, offer | Recruitment tables | `services/hrms-service/migrations/0073_recruitment_requisitions.sql` onward |
| `payroll.payroll_runs`, `payroll_slips`, `payroll_structures`, `payroll_components` | period, status, created_by, approved_by, components | Run FSM above | `services/payroll-service/migrations/0001_init.sql`, `0170_pay_components_ctc_ready.sql` |
| `payroll.dearness_allowance_rates` | tenant, effective_from, rate_bps | DA table | `services/payroll-service/migrations/0006_da_rates.sql` |
| Event `hrms.employee.created` / `updated` / `separated` | employee id, profile | Consumed by payroll | `services/hrms-service/src/topics.ts:240` |
| Event `hrms.leave.approved`, `hrms.attendance.marked`, `hrms.attendance.period_locked` | employee, dates | LOP inputs | `services/hrms-service/src/topics.ts:240`, `services/payroll-service/src/topics.ts:174` |
| Event `hrms.claim.approved` | LTC claim | Consumed by payroll as `ltcClaimApproved` | `services/payroll-service/src/topics.ts:174` |
| Event `payroll.run.approved` / `disbursed`, `payroll.fnf.computed` | run id, totals | Published by payroll | `services/payroll-service/src/topics.ts:132` |
| Event `hrms.transfer.file_decided`, `hrms.promotion.file_decided`, `hrms.disciplinary.file_decided`, `hrms.leave_special.file_decided` | file decision | eOffice callbacks from estab | `services/hrms-service/src/topics.ts:298` |
| Event `payroll.run.disbursed` to finance | journal | `finance.gl.post` and `finance.payment.made` | `services/payroll-service/src/topics.ts:188` |

## API surface

The HRMS service exposes about 796 route registrations under `/v1/hrms/` (counted by grep of `app.<method>("/v1/hrms/...`). The table lists the main families, not every route. The full list is in each module's `routes.ts`.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET/POST | `/v1/hrms/employees` | List and create employees | HR roles; `manager` read | `services/hrms-service/src/modules/employee/routes.ts` |
| PATCH | `/v1/hrms/employees/:id/confirm` | Confirm after probation | HR roles | `services/hrms-service/src/modules/employee/routes.ts:171` |
| PATCH | `/v1/hrms/employees/:id/separate` | Initiate separation | HR roles | `services/hrms-service/src/modules/employee/routes.ts:301` |
| POST | `/v1/hrms/requisitions`, `/:id/submit`, `/:id/approve`, `/:id/publish` | Requisition lifecycle | HR roles | `services/hrms-service/src/modules/recruitment/` |
| POST | `/v1/hrms/applications`, `/:id/hire` | Apply and hire | candidate / HR roles | `services/hrms-service/src/modules/recruitment/` |
| POST | `/v1/hrms/offers/:offerId/approve`, `/accept` | Offer approval and acceptance | approver set; candidate | `services/hrms-service/src/modules/recruitment/offer-routes.ts` |
| POST | `/v1/hrms/lifecycle/transfers`, `/promotions` | Transfer and promotion | HR roles | `services/hrms-service/src/modules/lifecycle/routes.ts` |
| GET/POST | `/v1/hrms/service-book`, `/employees/:id/service-book` | Service book | HR, manager, employee | `services/hrms-service/src/modules/service-book/routes.ts` |
| POST | `/v1/hrms/attendance`, `/attendance/locks` | Mark and lock | HR roles | `services/hrms-service/src/modules/attendance/routes.ts` |
| POST | `/v1/hrms/leave-applications`, `/leave-requests` | Apply for leave | employee, HR | `services/hrms-service/src/modules/leave/routes.ts` |
| GET | `/v1/hrms/pay-matrix`, POST `/annual-increment` | Pay matrix | HR, finance read | `services/hrms-service/src/modules/pay-matrix/routes.ts` |
| POST | `/v1/hrms/employees/:id/pay-profile` | Set pay profile (maker-checker) | HR roles | `services/hrms-service/src/modules/pay-profile/routes.ts` |
| POST | `/v1/payroll/runs` | Create run | payroll roles | `services/payroll-service/src/modules/payroll/routes.ts` |
| PATCH | `/v1/payroll/runs/:id/approve`, `/disburse`, `/revert`, `/reject` | Run lifecycle | payroll roles, distinct actors | `services/payroll-service/src/modules/payroll/routes.ts` |
| GET | `/v1/payroll/slips/mine`, `/slips/:id` | Payslips | employee own; payroll roles | `services/payroll-service/src/modules/payroll/routes.ts` |
| POST | `/v1/payroll/fnf/compute`, `/fnf/settlements/:id/:action` | F&F | payroll, finance | `services/payroll-service/src/modules/fnf/` |
| POST | `/v1/payroll/tax/form16/bulk-generate` | Form 16 | payroll roles | `services/payroll-service/src/modules/form16-pdf/` |
| GET/POST | `/v1/payroll/da-rates` | DA table | payroll roles | `services/payroll-service/src/modules/da-rates/` |

## Non-functional requirements

| ID | Category | Requirement | Verification |
|---|---|---|---|
| NFR-HRMS-001 | availability | hrms-service Tier 1: 99.9 percent availability, p95 read under 500 ms, DLQ = 0 (`docs/runbooks/hrms.md`) | Grafana HRMS Overview and DLQ dashboards named in the runbook |
| NFR-PAY-001 | availability | payroll-service Tier 1: 99.9 percent, p95 read under 500 ms, payroll run within SLA window, DLQ = 0 (`docs/runbooks/payroll.md`) | Grafana Payroll Overview and Run Progress |
| NFR-HRMS-002 | security | Employee sensitive fields encrypted at rest with AES-256-GCM, key ring versioned (`enc:v1`, `enc:v2`); never remove old keys | `/ops/health-deep` PII check per runbook |
| NFR-HRMS-003 | security | Every table is tenant-scoped with row-level security; PII reveals and exports are audited (`/v1/hrms/pii/reveal`, loan and device exports) | `services/hrms-service/migrations/0034_rls_full_tenant_isolation.sql`, `services/hrms-service/src/modules/employee/pii-reveal.ts` |
| NFR-PAY-002 | security | Segregation of duties on runs (BRL-PAY-002); bank files can be digitally signed; bank account reveal is a separate audited action | `services/payroll-service/src/modules/bank-file-signing/`, `services/payroll-service/src/modules/disbursement-transfers/` |
| NFR-PAY-003 | audit | Money precision: bigint paise, idempotent disbursement keyed to prevent double spend | `docs/runbooks/payroll.md` (FM-01) |
| NFR-HRMS-004 | architecture | Mutations are CQRS: publish command, 202, idempotent consumer; routes do not write to Postgres directly | `services/hrms-service/src/topics.ts`, `services/hrms-service/tests/f3-leftover-hrms-cqrs.test.ts` |
| NFR-HRMS-005 | accessibility | WCAG 2.2 AA and Indian-language support on HR screens | ⚠ ASSUMPTION — verify: this FRS did not read the web app; see `docs/gap-ledger/hr.md` for I18N and ROLEGATE items |
| NFR-HRMS-006 | performance | Test depth: hrms 271 tests and payroll 184 tests per the runbooks; no load-test figure was found | ⚠ ASSUMPTION — verify: no capacity or run-duration target for a payroll of N employees |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Requisition-first recruitment; `govt_scale` pay (central DA plus 7th CPC HRA); CCS pension, DCRG, GPF/NPS; eOffice-approved transfers, promotions and disciplinary actions; reservation roster and seniority/DPC. | Yes for the code paths cited; rule-pack label is decorative (see Gaps). |
| psu | Direct vacancy creation by default; admin profile carries labels `ida_cda`, `pms_prp`, `epf_gratuity_superann`. No IDA scale exists in payroll; DA is govt-CPC only. | No — design only (`docs/design/PSU-SEGMENT.md`). |
| section8 | `ctc_contract` pay profile; CTC structures and templates (percent of CTC, balancing component, employer cost class); per-tenant leave types and rules. | Partly: engine is built (`services/payroll-service/src/modules/ctc/runtime.ts`); the starter template is not loaded anywhere. |
| msme | Is the relabelled `small_office` profile; still carries Section 8 labels in admin data. Direct recruitment. | No — see `docs/product/SEGMENT-CATALOGUE.md` line 74. |
| education | No UGC or education pay scale, and no code that selects one, was found. | No. ⚠ ASSUMPTION — verify: education tenants would run `govt_scale` or `ctc_contract` today. |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-HRMS-001 | Given an `hr_officer`, when a valid employee is POSTed, then the response is 202 and an employee appears in `probation` or the type's initial status after the consumer runs. | FR-HRMS-001 |
| AC-HRMS-002 | Given a govt-edition tenant with no override, when a vacancy is created directly, then it is refused; when it is published from an approved requisition, then it is accepted. | FR-HRMS-002, BRL-HRMS-004 |
| AC-HRMS-003 | Given an employee in `confirmed` status, when `PATCH .../confirm` is called, then the response is 409 `INVALID_STATUS_TRANSITION`. | FR-HRMS-004, BRL-HRMS-002 |
| AC-HRMS-004 | Given an eFile decision event `hrms.transfer.file_decided` with approval, when consumed, then the transfer can be ordered, relieved and joined, and posting updates. | FR-HRMS-005 |
| AC-HRMS-005 | Given a locked month, when attendance is edited for that month, then the edit is refused. | FR-HRMS-007 |
| AC-HRMS-006 | Given leave type `EL`, when a half-day is requested, then the response is `HALF_DAY_NOT_ALLOWED`; for `CL` it is accepted where enabled. | FR-HRMS-008, BRL-HRMS-006 |
| AC-HRMS-007 | Given `PAY_MATRIX_OFFICIAL` unset, when an annual increment is run, then it returns 409 and dry-run figures carry the computed-not-official notice. | FR-HRMS-010, BRL-HRMS-008 |
| AC-PAY-001 | Given run R created by user A, when A approves it, then the call is refused with `MAKER_CHECKER_VIOLATION`; when user B approves and A disburses, it succeeds; when B disburses, it is refused. | FR-PAY-001, BRL-PAY-002 |
| AC-PAY-002 | Given a run in `draft`, when approve is called, then it is refused with `RUN_NOT_READY_FOR_APPROVAL`. | FR-PAY-001, BRL-PAY-001 |
| AC-PAY-003 | Given DA 50 percent and a class X city, when a slip is computed, then HRA is 30 percent of basic. | FR-PAY-001, BRL-PAY-006 |
| AC-PAY-004 | Given an employee with a negative computed net pay, when the run is computed, then the slip is `exception` and the run does not fail. | FR-PAY-001, BRL-PAY-003 |
| AC-PAY-005 | Given a `hrms.employee.separated` event, when consumed, then a draft F&F settlement exists with gratuity per the tenant rule. | FR-PAY-004, BRL-PAY-009 |
| AC-PAY-006 | Given a retiree with 9 years of qualifying service, when pension is computed, then no superannuation pension is produced. | FR-PAY-004, BRL-HRMS-009 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Pay rule packs (`7th_cpc`, `ida_cda`, `ctc`, UGC and others) are display labels; nothing reads them to decide pay | Decorative; payroll behaviour comes from stored per-tenant settings and the employee pay profile | `services/admin-service/migrations/0025_module_composition.sql:105`, `docs/product/SEGMENT-CATALOGUE.md:96`, `docs/design/PSU-SEGMENT.md:25` |
| IDA scale for PSU pay | Missing; DA is government CPC only | `docs/design/PSU-SEGMENT.md:26` |
| UGC / education pay scale | Missing; no code or table found | grep of `services/payroll-service/src` and `services/hrms-service/src` returned no UGC logic |
| Official 7th CPC pay matrix | Stub: generated by 3 percent compounding, labelled NOT OFFICIAL; live annual increment blocked by default | `services/hrms-service/src/modules/pay-matrix/generate.ts`, `services/hrms-service/src/modules/pay-matrix/routes.ts:48` |
| 6th CPC or other scale versions | Missing; only the 7th CPC matrix and HRA slab exist | `services/payroll-service/src/modules/payroll/domain.ts:560` |
| Posting events to payroll and smarttransfer | Not wired; behind `HRMS_POSTING_EVENTS_ENABLED`, consumers absent on main | `services/hrms-service/src/topics.ts` (comment near line 287) |
| Section 8 CTC starter template | Built as data only; not loaded by any migration or runtime | `services/payroll-service/src/modules/ctc/dic-starting-template.ts` |
| Payroll run status set | Resolved (DEF-51): FSM and DB CHECK both have 7 states; `cancelled` is reachable (draft/failed, `PATCH /v1/payroll/runs/:id/cancel`), run-level `paid` removed (payment is per slip; a disbursed run is reported as paid) | `services/payroll-service/src/modules/payroll/domain.ts:1417`, `services/payroll-service/migrations/0047_fix_payroll_status_check_constraints.sql` |
| Three unreconciled gratuity paths (payroll rule engine, HRMS F&F route, estab) | Partial; consolidation designed, not built | `docs/design/PSU-SEGMENT.md:27` |
| MSME profile still carries Section 8 labels | Legacy mislabel | `docs/product/SEGMENT-CATALOGUE.md:74` |
| Outbox row-level security recurrence on `_outbox.messages` | Known drift; a re-drop migration exists (HRMS 0105, payroll 0034) | `services/hrms-service/migrations/0105_outbox_messages_drop_rls.sql`, `services/payroll-service/migrations/0034_outbox_messages_drop_rls.sql` |
| HR gap ledger | 526 of 528 hr, 250 of 259 payroll, 85 of 85 recruitment items are ticked closed; the few not closed are `[~]` blocked or obsolete | `docs/gap-ledger/hr.md`, `docs/gap-ledger/payroll.md`, `docs/gap-ledger/recruitment.md` |
| HR BRD traceability | Missing: no HR BRD under `docs/product/` | `docs/product/` listing |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No HR-specific BRD exists; requirements should be traced to the master BRD once section numbers are agreed. | HR domain | open |
| 2 | Keycloak realm role names match the literals in `requireRole` arrays. | Identity owner | open |
| 3 | The notified 7th CPC pay matrix will be loaded by HR/Finance and `PAY_MATRIX_OFFICIAL` set per deployment. | HR domain, Finance | open |
| 4 | Education tenants run `govt_scale` or `ctc_contract` today; UGC scales need a design. | HR domain | open |
| 5 | WCAG 2.2 AA and Indian-language coverage on HR screens (web app not read for this FRS). | UX lead | open |
| 6 | No capacity target (employees per run, run duration) was found; one is needed. | Payroll domain | open |
| 7 | The 796-route count is a grep of literal registrations, not a runtime count; template-literal routes (for example `/${action}`) are counted once. | HR domain | open |
| 8 | Statutory figures in BRL-PAY-007 are platform defaults in code, not a statement of current law; Finance and legal confirm before go-live. | Payroll domain, Legal | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft grounded in hrms-service, payroll-service and estab linkage source |
