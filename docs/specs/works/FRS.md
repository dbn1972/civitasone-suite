---
title: "Works and Projects: Functional Requirements Specification"
doc_type: frs
status: draft
owner: Works domain
segments: [govt_dept]
version: 0.1.0
last_updated: 2026-12-01
grounded_in:
  - docs/standards/templates/TEMPLATE-frs.md
  - docs/standards/DOC-STANDARD.md
  - docs/standards/STYLE-GUIDE.md
  - docs/WORKS-MODULE-UPLIFT.md
  - docs/runbooks/works.md
  - docs/gap-ledger/works.md
  - services/works-service/src/topics.ts
  - services/works-service/src/app.ts
  - services/works-service/src/shared/context.ts
  - services/works-service/src/shared/licence.ts
  - services/works-service/src/modules/proposal/routes.ts
  - services/works-service/src/modules/proposal/domain.ts
  - services/works-service/src/modules/approval/routes.ts
  - services/works-service/src/modules/approval/domain.ts
  - services/works-service/src/modules/boq/routes.ts
  - services/works-service/src/modules/boq/domain.ts
  - services/works-service/src/modules/boq/consumer.ts
  - services/works-service/src/modules/tender/routes.ts
  - services/works-service/src/modules/tender/domain.ts
  - services/works-service/src/modules/tender/consumer.ts
  - services/works-service/src/modules/execution/routes.ts
  - services/works-service/src/modules/execution/domain.ts
  - services/works-service/src/modules/execution/consumer.ts
  - services/works-service/src/modules/billing/routes.ts
  - services/works-service/src/modules/billing/domain.ts
  - services/works-service/src/modules/billing/consumer.ts
  - services/works-service/src/modules/contractor/routes.ts
  - services/works-service/src/modules/contractor/rating-policy.ts
  - services/works-service/src/modules/masters/routes.ts
  - services/works-service/src/modules/reporting/routes.ts
  - services/works-service/migrations/
  - services/project-service/src/modules/scheme/
---

# Works and Projects: Functional Requirements Specification

## Purpose

This spec states what the Works module does today, taken from the source of `works-service`. It is for product owners, testers and engineers who need to know each behaviour, rule and role in the public-works lifecycle. It separates what is built from what is not. The unbuilt items are in [Gaps](#gaps). No requirement here is invented; each claim cites a path.

## Scope

In scope: work proposals, administrative approval (AA) and technical sanction (TS), bill of quantities (BoQ), pre-tender, quotation and award, execution tracking, measurement books (MB), running-account (RA) bills, physical completion, work closure with asset handover, contractors and masters. All of it lives in `services/works-service` (`services/works-service/src/modules/`).

Out of scope:

- The scheme and project management service (`services/project-service`) is a separate domain. See [Module overview](#module-overview) for what is and is not linked.
- The web screens (`apps/web/src/app/(app)/works/**`) are described only where `docs/WORKS-MODULE-UPLIFT.md` states behaviour.
- Finance posting is described only from the works side. The finance consumer is not read in this draft.

Segment: written for `govt_dept` (PWD/CPWD-style works). Behaviour for other segments is not verified (see [Segment variations](#segment-variations)).

## Module overview

`works-service` takes a work from proposal to closure. Writes are asynchronous: a route validates the request, publishes a command and returns 202. A consumer applies the change in one transaction and emits events through an outbox (`services/works-service/src/topics.ts`, `services/works-service/src/shared/outbox.ts`). Read routes query the tenant-scoped database directly.

Main chain, as built:

1. Proposal (`draft`), then DAO finalization (`dao_finalized`).
2. AA, then TS. TS needs a DAO-finalized proposal.
3. BoQ, then recapitulation. BoQ needs a finalized TS.
4. Pre-tender, quotations, award, DAO finalization, DO finalization.
5. Execution: scopes, monthly progress, photos, issues.
6. MB issue, measurements, MB finalization chain.
7. RA bill, bill finalization chain, finance hand-off on the DO step.
8. Physical completion certificate, then work closure. A completion closure emits the asset hand-over event.

Neighbours:

- Finance: works emits `finance.bill.create` when the DO finalizes a bill and consumes `finance.bill.rejected` (`services/works-service/src/topics.ts`, `services/works-service/src/modules/billing/consumer.ts`).
- Asset: works emits `works.asset.handover` (`services/works-service/src/modules/execution/consumer.ts`). The asset-service consumer is not read here.
- Scheme: a proposal stores an optional `schemeId` and `programId` (`services/works-service/src/modules/proposal/schema.ts`). No code in works-service reads project-service. The runbook line about "scheme-to-works linkage" is not confirmed by code (see Gaps).
- Governing BRD: none found for Works under `docs/product/`. ⚠ ASSUMPTION — verify.

## Actors & permissions

Roles are plain strings checked by `requireRole` (`services/works-service/src/shared/context.ts:24`). Role lists are declared per module.

| Role | Can | Cannot | Source (path) |
|---|---|---|---|
| works_admin, super_admin | Everything below. Only these two roles may create or edit master data. Each can override a finalization step. | Finalize their own created bill or MB (maker-checker applies to any actor) | `services/works-service/src/modules/masters/routes.ts:10`, `services/works-service/src/modules/billing/domain.ts` |
| works_operator | Create proposals, AA, TS, BoQ, tenders, quotations, awards, execution records, MB, bills, contractors | Hold any bill or MB finalize step. Read unmasked contractor PAN. | `services/works-service/src/modules/billing/routes.ts:23`, `services/works-service/src/modules/contractor/routes.ts:15` |
| works_viewer | Read lists and details. Sees bid amounts redacted. | Any write | `services/works-service/src/modules/tender/domain.ts` |
| section_officer (SO) | Create proposals, BoQ, execution records, bills. Finalize the SO step of an MB and bill. | DAO finalization. Close work. | `services/works-service/src/modules/billing/domain.ts`, `services/works-service/src/modules/proposal/routes.ts:19` |
| sdo | As SO. Finalize the SDO step. Record physical completion. Create AA, TS, tenders. | Close work. DAO finalize a proposal. | `services/works-service/src/modules/execution/routes.ts:291`, `services/works-service/src/modules/tender/routes.ts:13` |
| estimator | Write BoQ. Create bills and MBs. Finalize the estimator step of an MB. | Create proposals. Create tenders. | `services/works-service/src/modules/boq/routes.ts:22`, `services/works-service/src/modules/billing/routes.ts:23` |
| auditor | Read billing. Finalize the auditor step of a bill. | Any other write route | `services/works-service/src/modules/billing/routes.ts:24-27` |
| dao | DAO-finalize proposals and awards. Finalize the DAO step of a bill. Close work. Approve a closure with open issues or progress under 100%. Set deduction rates. Reveal contractor PAN. Compile accounts. | Finalize its own created record | `services/works-service/src/modules/proposal/routes.ts:141`, `services/works-service/src/modules/execution/routes.ts:280` |
| do | DO-finalize awards and the DO step of an MB and bill. Close work. Set deduction rates. Reveal PAN. Compile accounts. | Approve a closure with blockers (that needs `dao` or `super_admin`) | `services/works-service/src/modules/execution/routes.ts:229`, `services/works-service/src/modules/billing/routes.ts:389` |

Permission keys other than roles: `requirePermissionKey` exists in `services/works-service/src/shared/context.ts:30`. Which routes use it was not checked. ⚠ ASSUMPTION — verify.

## Functional behaviours

### FR-WRK-001: Create a work proposal

- **Trigger / precondition:** A caller with a proposal write role posts a proposal.
- **Main flow:**
  1. `POST /v1/works/proposals` validates the body and publishes `works.proposal.create`.
  2. The consumer inserts the proposal in status `draft` with a work number, category (`regular`, `deposit` or `salary`), estimated cost in paise, work type, location fields and optional `schemeId` / `programId`.
  3. `works.proposal.created` is emitted.
- **Alternate / error flows:** `GET /v1/works/proposals/duplicate-check` warns about a likely duplicate within the same Indian financial year (1 April to 31 March, IST). A draft proposal may be edited with `PATCH /v1/works/proposals/:id`; other statuses are refused.
- **Postcondition:** A `draft` proposal exists.
- **Source (path):** `services/works-service/src/modules/proposal/routes.ts`, `services/works-service/src/modules/proposal/consumer.ts:17`, `services/works-service/src/modules/proposal/domain.ts`, `services/works-service/src/modules/proposal/schema.ts`

### FR-WRK-002: DAO finalization of a proposal

- **Trigger / precondition:** Proposal is `draft`, has a description and work type, and an estimated cost above zero.
- **Main flow:**
  1. `POST /v1/works/proposals/:id/dao-finalize` (roles `dao`, `works_admin`, `super_admin`) checks the proposal.
  2. The route publishes `works.proposal.dao_finalize` and returns 202.
  3. The consumer sets status `dao_finalized` and records the finalizer and time.
- **Alternate / error flows:** Failed checks return 422 `FINALIZATION_BLOCKED` with the reason. A non-draft proposal fails.
- **Postcondition:** Proposal is `dao_finalized`; TS entry becomes possible.
- **Source (path):** `services/works-service/src/modules/proposal/routes.ts:139`, `services/works-service/src/modules/proposal/domain.ts` (`canDaoFinalize`), `services/works-service/src/modules/proposal/consumer.ts:106`

### FR-WRK-003: Split a work, map offices and map chart of accounts

- **Trigger / precondition:** An existing proposal; a proposal write role.
- **Main flow:**
  1. `POST /v1/works/proposals/split` creates a child split with a generated split number.
  2. `POST /v1/works/proposals/office-mapping` maps a work to a division and marks the nodal office.
  3. `POST /v1/works/proposals/coa` maps the work to heads of account.
- **Alternate / error flows:** A chart-of-accounts mapping needs a 4-digit major head; sub-major head is 2 digits and minor head 3 digits when given. A closed split or a split with dependents cannot be deleted by the domain rule.
- **Postcondition:** Split, office or COA mapping rows exist (`work_splits`, `work_office_mappings`, `work_coa_mappings`).
- **Source (path):** `services/works-service/src/modules/proposal/routes.ts:108-130`, `services/works-service/src/modules/proposal/domain.ts` (`validateCoa`, `generateSplitNumber`), `services/works-service/src/modules/proposal/consumer.ts:152-218`

### FR-WRK-004: Administrative approval and technical sanction

- **Trigger / precondition:** AA: a work exists. TS: the proposal is `dao_finalized` or `ts_eligible`.
- **Main flow:**
  1. `POST /v1/works/approvals/aa` and `POST /v1/works/approvals/ts` create a `draft` record. The first approval for a work is typed `original`; later ones `revised`.
  2. `POST /v1/works/approvals/aa/:id/finalize` and `.../ts/:id/finalize` move a `draft` record to final.
- **Alternate / error flows:** TS on a proposal in any other status is refused (BR-011 gate). Finalizing a non-draft record fails. The creator of a record cannot finalize it (422 `SELF_APPROVAL_FORBIDDEN`).
- **Postcondition:** A finalized TS lets the work proceed to BoQ and pre-tender.
- **Source (path):** `services/works-service/src/modules/approval/routes.ts:88-140`, `services/works-service/src/modules/approval/domain.ts`, `services/works-service/src/modules/approval/consumer.ts`

### FR-WRK-005: Bill of quantities and recapitulation

- **Trigger / precondition:** The work has a finalized TS. No tender details exist for the work.
- **Main flow:**
  1. `POST /v1/works/boq` adds a line (item code or description, unit, rate in paise, quantity, optional scope and schedule-of-rates item).
  2. `PATCH /v1/works/boq/:id` and `DELETE /v1/works/boq/:id` change or remove a line.
  3. `POST /v1/works/boq/recapitulate` stores the recapitulation. `GET /v1/works/boq/:workId/recapitulation` returns a per-component rupee breakdown.
- **Alternate / error flows:** No finalized TS gives `TS_REQUIRED`. Once tender details exist the BoQ is frozen (`BOQ_FROZEN`). A duplicate line (same item code, or same description when there is no code) for the same work is rejected.
- **Postcondition:** BoQ lines and a recapitulation row exist for the work.
- **Source (path):** `services/works-service/src/modules/boq/routes.ts`, `services/works-service/src/modules/boq/consumer.ts:35-260`, `services/works-service/src/modules/boq/domain.ts`

### FR-WRK-006: Pre-tender, quotation and award

- **Trigger / precondition:** The work has a finalized TS.
- **Main flow:**
  1. `POST /v1/works/tenders/pre-tender` creates a pre-tender. The tender type, when given, must be an active tender-type master.
  2. `POST /v1/works/tenders/quotation` adds a quotation, either as an amount (`item_rate`) or as a percentage above, below or at par (`percentage_rate`).
  3. `POST /v1/works/tenders/award` creates an award for a registered contractor.
  4. `POST /v1/works/tenders/award/:id/dao-finalize`, then `.../do-finalize`, take the award from `draft` to `dao_finalized` to `do_finalized`.
- **Alternate / error flows:** Pre-tender without a finalized TS gives 422 `TS_REQUIRED`. A reused reference number gives 409 `DUPLICATE_REFERENCE`. A quotation or award naming a contractor that is not registered, or whose name does not match the contractor ID, is refused. Readers without bid-detail roles see quotation amounts and bidder names redacted. The DO level needs a different person from both the award creator and the DAO finalizer.
- **Postcondition:** An award in `do_finalized` is the agreement that billing, physical completion and closure check against.
- **Source (path):** `services/works-service/src/modules/tender/routes.ts:130-252`, `services/works-service/src/modules/tender/domain.ts`, `services/works-service/src/modules/tender/consumer.ts`

### FR-WRK-007: Execution tracking

- **Trigger / precondition:** The work exists in the tenant.
- **Main flow:**
  1. `POST /v1/works/execution/scopes` adds a work scope with an optional target.
  2. `POST /v1/works/execution/progress` records a monthly progress delta against a scope.
  3. `POST /v1/works/execution/photos` registers a photo with an upload key, and optional latitude and longitude supplied together.
  4. `POST /v1/works/execution/issues` raises an issue; `POST /v1/works/execution/issues/:id/close` closes it.
- **Alternate / error flows:** Cumulative progress above the scope target gives 422 `PROGRESS_EXCEEDS_TARGET`. A second ordinary entry for the same scope and month gives 409 `DUPLICATE_PROGRESS_PERIOD`. A negative delta needs a `correctionReason`. A photo file key must be under the tenant's own upload prefix.
- **Postcondition:** Progress, photo and issue rows exist for the work.
- **Source (path):** `services/works-service/src/modules/execution/routes.ts:126-225`, `services/works-service/src/modules/execution/domain.ts`, `services/works-service/src/modules/execution/validators.ts`

### FR-WRK-008: Measurement book and measurements

- **Trigger / precondition:** An award exists for the work.
- **Main flow:**
  1. `POST /v1/works/billing/mb` issues an MB with a number unique within the work.
  2. `POST /v1/works/billing/measurements` records a measurement against a BoQ item while the MB is `draft`. Optional number, length, breadth and depth values are stored with the measured quantity.
  3. `POST /v1/works/billing/mb/:id/finalize` advances the MB one step at a time: `so_finalized`, `sdo_finalized`, `estimator_finalized`, `do_finalized`.
- **Alternate / error flows:** A measurement on a non-draft MB gives 409 `MB_NOT_OPEN`. A BoQ item from another work gives 422 `BOQ_WORK_MISMATCH`. Cumulative measured quantity above the BoQ quantity gives 422 `BOQ_QUANTITY_EXCEEDED`. Skipping a step gives 422 `INVALID_STEP`. Repeating the step the MB is already at returns 200 with `alreadyApplied` and publishes nothing.
- **Postcondition:** A `do_finalized` MB is the measured value a bill is checked against.
- **Source (path):** `services/works-service/src/modules/billing/routes.ts:138-200`, `services/works-service/src/modules/billing/routes.ts:337-385`, `services/works-service/src/modules/billing/domain.ts`

### FR-WRK-009: Running-account bill and finance hand-off

- **Trigger / precondition:** A `do_finalized` MB for the same work and award exists.
- **Main flow:**
  1. `POST /v1/works/billing/bills` creates a bill (mode `abstract` or `e_mb`) with gross amount, optional deduction lines and a bill number unique within the work.
  2. `POST /v1/works/billing/bills/:id/finalize` advances the bill one step at a time: `so_finalized`, `sdo_finalized`, `auditor_finalized`, `dao_finalized`, `do_finalized`.
  3. On `do_finalized` the consumer sets finance status `sent` and enqueues `finance.bill.create` for the award's contractor.
  4. If finance refuses, `finance.bill.rejected` is consumed. The bill records finance status `rejected` with the code and reason, and an audit event is written.
- **Alternate / error flows:** Creation is refused for an award from another work (`AWARD_WORK_MISMATCH`), an MB not `do_finalized` (`MB_NOT_ELIGIBLE`), an MB from another work or award (`MB_WORK_MISMATCH`), a gross that takes cumulative billing on the MB above the measured value (`MEASURED_VALUE_EXCEEDED`), a duplicate bill number (`DUPLICATE_BILL_NUMBER`), cumulative gross above the award amount (`AWARD_CEILING_EXCEEDED`), and deduction lines that disagree with the stated total (`DEDUCTIONS_MISMATCH`) or exceed the gross (`DEDUCTIONS_EXCEED_GROSS`). The DO step is refused when the award has no contractor (`AWARD_NO_CONTRACTOR`). The bill creator cannot finalize any step.
- **Postcondition:** A DO-finalized bill has a finance hand-off message in the outbox.
- **Source (path):** `services/works-service/src/modules/billing/routes.ts:195-326`, `services/works-service/src/modules/billing/consumer.ts:138-480`, `services/works-service/src/modules/billing/domain.ts`

### FR-WRK-010: Statutory deductions on a bill

- **Trigger / precondition:** A bill is being prepared.
- **Main flow:**
  1. `GET /v1/works/billing/deduction-rates` returns the rates in force. A division's own rate wins over the tenant default, which wins over the built-in default.
  2. `PUT /v1/works/billing/deduction-rates` (roles `works_admin`, `super_admin`, `dao`, `do`) sets a division or tenant rate.
  3. `GET /v1/works/billing/deduction-preview` computes the five deduction lines for a gross amount.
  4. `GET /v1/works/billing/bills/:id/recoveries` lists the stored lines.
- **Alternate / error flows:** The set of heads is fixed: security deposit, income-tax TDS, GST TDS, labour cess, retention. The maker may still adjust each amount, as long as the lines sum to the stated deductions.
- **Postcondition:** The bill carries one recovery line per head.
- **Source (path):** `services/works-service/src/modules/billing/routes.ts:405-455`, `services/works-service/src/modules/billing/domain.ts` (`DEDUCTION_HEADS`, `BUILT_IN_RATE_BPS`, `computeDeductionLines`), `services/works-service/migrations/0028_bill_deduction_rates.sql`

### FR-WRK-011: Physical completion and work closure

- **Trigger / precondition:** Physical completion needs a finalized award (`dao_finalized` or `do_finalized`). Closure needs no earlier closure of the same work.
- **Main flow:**
  1. `POST /v1/works/execution/physical-complete` (roles `dao`, `do`, `sdo`, `works_admin`, `super_admin`) records the certificate.
  2. `POST /v1/works/execution/close` (roles `dao`, `do`, `works_admin`, `super_admin`) closes the work as `completion`, `closed` or `dropped`.
  3. On a `completion` closure the consumer enqueues `works.asset.handover` with the work number, name and acquisition cost.
- **Alternate / error flows:**
  - A work with no finalized award can be closed as `closed` or `dropped`. A work with an award and no physical completion can only be dropped. A work with an award and a completion certificate closes as `completion`.
  - A second close gives 409 `ALREADY_CLOSED`. A parent work cannot close while any split is open (`SPLITS_NOT_CLOSED`).
  - A `completion` closure with open issues or progress under 100% gives 422 `CLOSURE_BLOCKED`. A `closed` or `dropped` closure with those blockers needs a written reason and the `dao` or `super_admin` role.
- **Postcondition:** A closure row exists; a completion closure has emitted the hand-over event.
- **Source (path):** `services/works-service/src/modules/execution/routes.ts:227-301`, `services/works-service/src/modules/execution/consumer.ts:229-380`, `services/works-service/src/modules/execution/domain.ts`

### FR-WRK-012: Contractors and ratings

- **Trigger / precondition:** A contractor write role.
- **Main flow:**
  1. `POST /v1/works/contractors` registers a contractor. PAN is encrypted at rest.
  2. `PATCH /v1/works/contractors/:id/rate` records a rating from 1 to 5. `GET .../rating-history` lists past ratings.
  3. `POST /v1/works/contractors/:id/reveal-pan` returns the clear PAN to `works_admin`, `super_admin`, `dao` or `do`.
- **Alternate / error flows:** A second rating of the same contractor by the same officer inside the cooling-off period gives 409 `RATING_COOLDOWN`. The default is 90 days, set by `WORKS_CONTRACTOR_RATING_COOLDOWN_DAYS`; a value of 0 turns it off.
- **Postcondition:** Contractor and rating-history rows are stored.
- **Source (path):** `services/works-service/src/modules/contractor/routes.ts`, `services/works-service/src/modules/contractor/rating-policy.ts`, `services/works-service/src/shared/pii-crypto.ts`, `services/works-service/migrations/0020_contractor_pan_encryption.sql`

### FR-WRK-013: Masters, reports and dashboard

- **Trigger / precondition:** A read role. Master writes need `works_admin` or `super_admin`.
- **Main flow:**
  1. `/v1/works/masters/:prefix` lists, creates and updates reference data, one route set per master type. Typeahead routes exist for schedule-of-rates items and divisions.
  2. `GET /v1/works/reports/summary`, `.../status`, `.../works` and `GET /v1/works/dashboard` return tenant counts and the works register.
  3. `POST /v1/works/billing/account-compile` (roles `dao`, `do`, `works_admin`, `super_admin`) records a monthly account compilation.
- **Alternate / error flows:** None specific.
- **Postcondition:** Master rows and compilation rows are stored.
- **Source (path):** `services/works-service/src/modules/masters/routes.ts`, `services/works-service/src/modules/masters/registry.ts`, `services/works-service/src/modules/reporting/routes.ts`, `services/works-service/src/modules/billing/consumer.ts:568`

## Business rules

| ID | Rule | Source (path) |
|---|---|---|
| BRL-WRK-001 | A proposal can be DAO-finalized only from `draft`, with a description, a work type and an estimated cost above zero. | `services/works-service/src/modules/proposal/domain.ts` |
| BRL-WRK-002 | TS entry needs a proposal in `dao_finalized` or `ts_eligible` (BR-011, allow-list). | `services/works-service/src/modules/approval/domain.ts` |
| BRL-WRK-003 | The first approval of a work is `original`, later ones `revised` (BR-009 / BR-012). | `services/works-service/src/modules/approval/domain.ts` |
| BRL-WRK-004 | Two-person rule: whoever creates an AA, TS, award, MB or bill cannot finalize it. A DO-level award finalization also excludes the DAO finalizer. | `services/works-service/src/modules/approval/domain.ts`, `services/works-service/src/modules/tender/domain.ts`, `services/works-service/src/modules/billing/domain.ts` |
| BRL-WRK-005 | BoQ lines need a finalized TS (BR-013), cannot change once tender details exist (BR-015), and may not repeat for a work (BR-016). | `services/works-service/src/modules/boq/domain.ts`, `services/works-service/src/modules/boq/consumer.ts:54-61` |
| BRL-WRK-006 | BoQ line amount is rate x quantity in paise using bigint with four-decimal quantity scaling. | `services/works-service/src/modules/boq/domain.ts` (`calculateBoqAmount`) |
| BRL-WRK-007 | Recapitulation grand total is the work amount plus contingency, turnover tax, work charge, quality control and centage (each a percentage of the work amount, not compounded) plus other charges. | `services/works-service/src/modules/boq/domain.ts` (`calculateRecapitulation`) |
| BRL-WRK-008 | A pre-tender needs a finalized TS. An award names a registered contractor. An award has two finalizations, DAO then DO. | `services/works-service/src/modules/tender/routes.ts:130-200`, `services/works-service/src/modules/tender/domain.ts` |
| BRL-WRK-009 | Quotation deviation is the signed percentage against the work estimate, to two decimals, using exact bigint arithmetic. | `services/works-service/src/modules/tender/domain.ts` (`deviationPercent`) |
| BRL-WRK-010 | Bid amounts and bidder names are redacted for roles outside `works_admin`, `works_operator`, `super_admin`, `dao`, `do`, `sdo`. | `services/works-service/src/modules/tender/domain.ts` (`canViewBidDetails`) |
| BRL-WRK-011 | Cumulative measured quantity on a BoQ item cannot exceed the BoQ quantity (FR-BIL-011). Measurements are recorded only while the MB is `draft`. | `services/works-service/src/modules/billing/domain.ts` |
| BRL-WRK-012 | MB steps run in order SO, SDO, estimator, DO. Bill steps run in order SO, SDO, auditor, DAO, DO. Each step needs its own officer role, or `works_admin` / `super_admin`. | `services/works-service/src/modules/billing/domain.ts` (`eMbFinalizationSequence`, `billFinalizationSequence`, `finalizeStepRoles`) |
| BRL-WRK-013 | Three-way match: a bill needs a `do_finalized` MB of the same work and award. Cumulative gross billed on one MB cannot exceed the measured value (sum of quantity x BoQ rate). Cumulative gross on the work cannot exceed the award amount. | `services/works-service/src/modules/billing/routes.ts:195-285`, `services/works-service/src/modules/billing/domain.ts` |
| BRL-WRK-014 | Default deduction rates in basis points of gross: security deposit 500, income-tax TDS 200, GST TDS 200, labour cess 100, retention 0. They are editable per division. Amounts round half-up in paise. | `services/works-service/src/modules/billing/domain.ts` (`BUILT_IN_RATE_BPS`, `computeDeductionLines`) |
| BRL-WRK-015 | Net payable is gross less deductions. | `services/works-service/src/modules/billing/domain.ts` (`calculateNetPayable`) |
| BRL-WRK-016 | A progress entry cannot take cumulative achievement past the scope target. One ordinary entry is allowed per scope per month. A negative entry is a correction and needs a reason. | `services/works-service/src/modules/execution/domain.ts`, `services/works-service/src/modules/execution/routes.ts:134-180` |
| BRL-WRK-017 | Physical completion needs a finalized award (BR-035). Closure type follows eligibility (BR-029 to BR-034); a parent cannot close until all splits are closed (BR-032). | `services/works-service/src/modules/execution/domain.ts` |
| BRL-WRK-018 | A closure with open issues or progress under 100% is blocked for `completion`. For `closed` or `dropped` it needs a reason and DAO approval. | `services/works-service/src/modules/execution/domain.ts` (`closureBlockers`), `services/works-service/src/modules/execution/routes.ts:262-282` |
| BRL-WRK-019 | A bill's DO finalization needs an award with a contractor, because finance pays that contractor. | `services/works-service/src/modules/billing/routes.ts:310-320` |
| BRL-WRK-020 | All money is stored as paise in `bigint`. | `services/works-service/src/modules/proposal/schema.ts`, `services/works-service/src/modules/billing/schema.ts` |

## Data & events

| Entity / event | Key fields | Notes | Source (path) |
|---|---|---|---|
| `works.work_proposals` | work number, category, estimated cost (paise), work type, scheme, program, status (`draft`, `dao_finalized`, `ts_eligible`), version | Root record of a work | `services/works-service/src/modules/proposal/schema.ts` |
| `works.work_splits`, `work_office_mappings`, `work_coa_mappings` | parent work, division, nodal flag, heads of account | Created from FR-WRK-003 | `services/works-service/migrations/0002_work_proposal_coa_split.sql` |
| `works.administrative_approvals`, `works.technical_sanctions` | work, number, date, amount, type, status | `draft` then final | `services/works-service/migrations/0003_approvals_aa_ts.sql` |
| `works.boq_items`, `works.recapitulation`, `works.schedule_a_items`, `works.sr_items` | work, item code, unit, rate, quantity; recap percentages | Frozen once tender exists | `services/works-service/migrations/0004_boq_schedule_recapitulation.sql` |
| `works.pre_tenders`, `works.tenders`, `works.quotations`, `works.quotation_items`, `works.awards` | reference number, tender type, quoted amount or percentage, accepted amount, contractor, award status | Award: `draft`, `dao_finalized`, `do_finalized` | `services/works-service/migrations/0005_tender_pretender_quotation_award.sql` |
| `works.work_scopes`, `works.scopes`, `works.scope_progress`, `works.work_photos`, `works.work_issues` | target, monthly achievement, entry kind, photo key and coordinates, issue resolution | One ordinary progress row per scope and month | `services/works-service/migrations/0006_execution_scope_progress_issues.sql`, `services/works-service/migrations/0030_scope_progress_period_unique.sql` |
| `works.physical_completions`, `works.work_closures` | work, closure type, remarks | One closure per work | `services/works-service/src/modules/execution/schema.ts` |
| `works.measurement_books`, `works.measurements` | work, award, MB number, status; BoQ item, quantity, number, length, breadth, depth | MB status runs to `do_finalized` | `services/works-service/migrations/0007_billing_mb_bills_accounts.sql` |
| `works.bills`, `works.bill_items`, `works.bill_recoveries`, `works.deduction_rates` | work, award, MB, bill number, gross, deductions, status, finance status and rejection code | Finance status: `sent`, `rejected` | `services/works-service/migrations/0007_billing_mb_bills_accounts.sql`, `services/works-service/migrations/0154_bill_finance_status.sql`, `services/works-service/migrations/0028_bill_deduction_rates.sql` |
| `works.account_compilations` | month, year, status, submitted to | Status default `draft`; consumer inserts `compiled` | `services/works-service/src/modules/billing/schema.ts`, `services/works-service/src/modules/billing/consumer.ts:568` |
| `works.contractors`, `works.contractor_ratings` | name, encrypted PAN, class, licence, rating 1 to 5 | PAN encrypted with AES-256-GCM | `services/works-service/migrations/0015_contractors.sql`, `services/works-service/migrations/0016_contractor_rating_history.sql`, `services/works-service/src/shared/pii-crypto.ts` |
| Master tables (authorities, divisions, work types, tender types, schemes, programs and others) | code, name, active | Written by `works_admin` or `super_admin` | `services/works-service/migrations/0001_works_masters.sql`, `services/works-service/migrations/0009_masters_remaining_tables.sql` |
| Events emitted | `works.proposal.*`, `works.aa.*`, `works.ts.*`, `works.boq.*`, `works.pre_tender.created`, `works.quotation.added`, `works.award.*`, `works.scope.added`, `works.progress.recorded`, `works.photo.uploaded`, `works.issue.*`, `works.physical.completed`, `works.work.closed`, `works.mb.*`, `works.measurement.recorded`, `works.bill.*`, `works.account.compiled`, `works.contractor.updated`, `works.asset.handover` | Written through a transactional outbox | `services/works-service/src/topics.ts`, `services/works-service/src/shared/outbox.ts` |
| Events and commands to other services | `finance.bill.create` (out), `finance.bill.rejected` (in) | Payload built from the shared contract `@civitasone/events/contracts` | `services/works-service/src/modules/billing/consumer.ts:4-30` |

State transitions, as coded:

- Proposal: `draft` to `dao_finalized`. The value `ts_eligible` is accepted by the TS gate; no code in works-service was found that sets it. ⚠ ASSUMPTION — verify.
- AA and TS: `draft` to final.
- Award: `draft` to `dao_finalized` to `do_finalized`.
- MB: `draft` to `so_finalized` to `sdo_finalized` to `estimator_finalized` to `do_finalized`.
- Bill: `draft` to `so_finalized` to `sdo_finalized` to `auditor_finalized` to `dao_finalized` to `do_finalized`.

## API surface

All paths start with `/v1/works`. Write routes return 202 and process asynchronously unless noted.

| Method | Path | Purpose | Auth / role | Source (path) |
|---|---|---|---|---|
| GET | `/proposals`, `/proposals/:id`, `/proposals/duplicate-check`, `/work-orders` | List, detail, duplicate warning, work orders | Proposal read roles | `services/works-service/src/modules/proposal/routes.ts:28-89` |
| POST | `/proposals`, `/proposals/split`, `/proposals/coa`, `/proposals/office-mapping` | Create, split, map COA, map office | Proposal write roles | `services/works-service/src/modules/proposal/routes.ts:99-130` |
| POST | `/proposals/:id/dao-finalize` | DAO finalization | dao, works_admin, super_admin | `services/works-service/src/modules/proposal/routes.ts:139` |
| PATCH | `/proposals/:id` | Edit a draft | Proposal write roles | `services/works-service/src/modules/proposal/routes.ts:168` |
| GET | `/approvals/aa`, `/approvals/ts`, `/approvals/aa/:id`, `/approvals/ts/:id` | List and detail | Approval read roles | `services/works-service/src/modules/approval/routes.ts:36-77` |
| POST | `/approvals/aa`, `/approvals/ts`, `/approvals/aa/:id/finalize`, `/approvals/ts/:id/finalize` | Create and finalize | Approval write roles | `services/works-service/src/modules/approval/routes.ts:88-140` |
| GET | `/boq`, `/boq/:workId`, `/boq/:workId/recapitulation` | BoQ index, lines, recap breakdown | BoQ read roles | `services/works-service/src/modules/boq/routes.ts:27-76` |
| POST, PATCH, DELETE | `/boq`, `/boq/recapitulate`, `/boq/:id` | Add, recapitulate, edit, delete lines | works_admin, works_operator, super_admin, estimator, sdo, section_officer | `services/works-service/src/modules/boq/routes.ts:115-182` |
| GET | `/tenders`, `/tenders/:tenderId`, `/tenders/:tenderId/quotations`, `/tenders/:tenderId/award`, `/tenders/award/:id` | Tender register, detail, quotations, award | Tender read roles | `services/works-service/src/modules/tender/routes.ts:18-109` |
| POST | `/tenders/pre-tender`, `/tenders/quotation`, `/tenders/award` | Create pre-tender, quotation, award | works_admin, works_operator, super_admin, dao, do, sdo | `services/works-service/src/modules/tender/routes.ts:130-178` |
| POST | `/tenders/award/:id/dao-finalize`, `/tenders/award/:id/do-finalize` | Two-level award finalization | See source | `services/works-service/src/modules/tender/routes.ts:215-234` |
| GET | `/execution/progress`, `/execution/issues`, `/closure`, `/execution/:workId/scopes`, `/execution/:workId/issues` | Execution lists and closure register | Execution read roles | `services/works-service/src/modules/execution/routes.ts:49-117` |
| POST | `/execution/scopes`, `/execution/progress`, `/execution/photos`, `/execution/issues`, `/execution/issues/:id/close` | Record execution data | Execution write roles | `services/works-service/src/modules/execution/routes.ts:126-205` |
| POST | `/execution/physical-complete`, `/execution/close` | Completion certificate, closure | dao, do, sdo (completion only), works_admin, super_admin | `services/works-service/src/modules/execution/routes.ts:227-289` |
| GET | `/billing/:workId/bills`, `/billing/:workId/mbs`, `/billing/:workId/awards`, `/billing/bills`, `/billing/mb/:mbId/measurements`, `/billing/mb/:mbId/measured-value`, `/billing/bills/:id/recoveries` | Billing reads | Billing read roles | `services/works-service/src/modules/billing/routes.ts:66-125` |
| POST | `/billing/mb`, `/billing/measurements`, `/billing/bills` | Issue MB, record measurement, create bill | Billing write roles | `services/works-service/src/modules/billing/routes.ts:138-337` |
| POST | `/billing/mb/:id/finalize`, `/billing/bills/:id/finalize` | One finalization step | Per-step officer role | `services/works-service/src/modules/billing/routes.ts:161-285` |
| GET, PUT | `/billing/deduction-rates`; GET `/billing/deduction-preview` | Read, set rates; preview deduction lines | PUT: works_admin, super_admin, dao, do | `services/works-service/src/modules/billing/routes.ts:405-437` |
| GET, POST | `/billing/account-compile` | List, record a monthly account | dao, do, works_admin, super_admin | `services/works-service/src/modules/billing/routes.ts:387-403` |
| GET, POST, PATCH | `/contractors`, `/contractors/:id`, `/contractors/:id/rating-history`, `/contractors/:id/rate`, `/contractors/:id/reveal-pan` | Contractor register and ratings | See FR-WRK-012 | `services/works-service/src/modules/contractor/routes.ts` |
| GET, POST, PATCH | `/masters/:prefix`, `/masters/:prefix/:id`, `/masters/sr-items/search`, `/masters/divisions/search` | Reference data | Write: works_admin, super_admin | `services/works-service/src/modules/masters/routes.ts` |
| GET | `/reports/summary`, `/reports/status`, `/reports/works`, `/dashboard` | Counts and register | Read roles | `services/works-service/src/modules/reporting/routes.ts` |

## Non-functional requirements

| ID | Category (performance, security, audit, availability, accessibility, i18n) | Requirement | Verification |
|---|---|---|---|
| NFR-WRK-001 | security | Every works table is tenant-isolated with forced row-level security and a `tenant_isolation_policy`. | Review `services/works-service/migrations/0010_rls_tenant_isolation.sql`; DB test |
| NFR-WRK-002 | security | Contractor PAN is encrypted at rest and shown in clear only to the PAN-reveal roles. | `services/works-service/tests/contractor-pan-encryption.test.ts` |
| NFR-WRK-003 | audit | Consumers enqueue an audit event in the same transaction as the state change. | Read `services/works-service/src/modules/billing/consumer.ts:568-600` and tests |
| NFR-WRK-004 | integrity | Commands are processed once: each consumer calls `markProcessed` on the message ID before it changes data. | `services/works-service/src/modules/billing/consumer.ts`; `services/works-service/tests/consumers.test.ts` |
| NFR-WRK-005 | integrity | Money is held as paise in `bigint`, with no floating-point rounding on amounts. | `services/works-service/tests/billing-money.consumer.test.ts` |
| NFR-WRK-006 | availability | 99.5% availability and p95 read latency under 400 ms. | `docs/runbooks/works.md` states the target; no measurement was checked. ⚠ ASSUMPTION — verify |
| NFR-WRK-007 | security | Cross-module consumers honour the module licence guard. | `services/works-service/src/shared/licence.ts` |
| NFR-WRK-008 | accessibility, i18n | Not verified for the Works screens. | ⚠ ASSUMPTION — verify; see `docs/gap-ledger/works.md` |

## Segment variations

| Segment | Difference from baseline | Verified for segment? |
|---|---|---|
| govt_dept | Baseline described here (AA/TS, DAO/DO, SO/SDO officer chain, RA bills). | Yes, from source |
| psu, section8, msme, education | No segment-specific works code was found in `services/works-service/src`. Whether these segments use the module is not stated in the files read. | No. ⚠ ASSUMPTION — verify |

## Acceptance criteria

| ID | Given / When / Then | Covers |
|---|---|---|
| AC-WRK-001 | Given a draft proposal with description, work type and cost above zero, when a DAO finalizes it, then status becomes `dao_finalized` and 202 is returned. | FR-WRK-002 |
| AC-WRK-002 | Given a proposal in `draft`, when a TS is entered, then the request is refused until the proposal is DAO-finalized. | FR-WRK-004 |
| AC-WRK-003 | Given a work with no finalized TS, when a BoQ line or pre-tender is submitted, then the request is refused with `TS_REQUIRED`. | FR-WRK-005, FR-WRK-006 |
| AC-WRK-004 | Given a work with tender details, when a BoQ line is added, edited or deleted, then the change is refused as `BOQ_FROZEN`. | FR-WRK-005 |
| AC-WRK-005 | Given an award created by user A, when user A tries to DAO-finalize it, then the response is 422 `SELF_APPROVAL_FORBIDDEN`. | FR-WRK-006 |
| AC-WRK-006 | Given a viewer without bid-detail roles, when quotations are listed, then amounts and bidder names are redacted. | FR-WRK-006 |
| AC-WRK-007 | Given a scope with a target, when a progress entry would pass the target, then the response is 422 `PROGRESS_EXCEEDS_TARGET`. | FR-WRK-007 |
| AC-WRK-008 | Given an MB at `so_finalized`, when a measurement is recorded, then the response is 409 `MB_NOT_OPEN`. | FR-WRK-008 |
| AC-WRK-009 | Given an MB in `draft`, when the DO step is requested, then the response is 422 `INVALID_STEP`. | FR-WRK-008 |
| AC-WRK-010 | Given an MB that is not `do_finalized`, when a bill is created, then the response is 409 `MB_NOT_ELIGIBLE`. | FR-WRK-009 |
| AC-WRK-011 | Given an MB already billed up to its measured value, when another bill is created on it, then the response is 422 `MEASURED_VALUE_EXCEEDED`. | FR-WRK-009 |
| AC-WRK-012 | Given a bill at `dao_finalized` and an award with a contractor, when a different DO finalizes it, then a `finance.bill.create` message is queued and finance status is `sent`. | FR-WRK-009 |
| AC-WRK-013 | Given finance rejects the bill, when `finance.bill.rejected` arrives, then finance status becomes `rejected` with the code and reason, and an audit event is written. | FR-WRK-009 |
| AC-WRK-014 | Given a gross amount, when deduction lines are previewed with no division rate set, then each head is gross x built-in basis points, rounded half-up in paise. | FR-WRK-010 |
| AC-WRK-015 | Given a work with open issues, when it is closed as `completion`, then the response is 422 `CLOSURE_BLOCKED`. | FR-WRK-011 |
| AC-WRK-016 | Given a work with open issues, when a non-DAO closes it as `dropped` with a reason, then the response is 403 `DAO_APPROVAL_REQUIRED`. | FR-WRK-011 |
| AC-WRK-017 | Given a work with a physical completion certificate and a finalized award, when it is closed as `completion`, then `works.asset.handover` is queued. | FR-WRK-011 |
| AC-WRK-018 | Given a contractor rated by an officer within the cooling-off period, when the same officer rates again, then the response is 409 `RATING_COOLDOWN`. | FR-WRK-012 |

## Gaps

| Item | State | Evidence (path) |
|---|---|---|
| Full `tender` creation: the command `works.tender.create` and event `works.tender.created` exist, but no route or consumer uses them. Only pre-tender is created. | missing | `services/works-service/src/topics.ts:31`, `services/works-service/src/modules/tender/consumer.ts` (no subscription) |
| Pre-tender finalize: command `works.pre_tender.finalize` and `canFinalizePreTender` exist, with no route or consumer. | missing | `services/works-service/src/topics.ts:30`, `services/works-service/src/modules/tender/domain.ts` |
| Approving-authority tiers by tender value (`resolveApprovingAuthority`) are defined but not called. No value-based approval routing exists. | stub | `services/works-service/src/modules/tender/domain.ts` |
| Dimension-based quantity (`calculateFromDimensions`, N x L x B x D) is not called outside its own file. Measurement quantity is supplied by the caller; the dimensions are stored but do not drive the quantity. | partial | `services/works-service/src/modules/boq/domain.ts`, `services/works-service/src/modules/billing/validators.ts:17-26` |
| Runbook claims that progress photos are "geo-tagged and timestamped (tamper evidence)". Code stores optional coordinates and a capture date; no tamper-evidence mechanism was found. | partial | `services/works-service/src/modules/execution/schema.ts:61-62`, `docs/runbooks/works.md` |
| Runbook says DAO finalization works from `draft` or `submitted`. Code allows `draft` only. The runbook is stale. | doc drift | `services/works-service/src/modules/proposal/domain.ts`, `docs/runbooks/works.md` |
| Runbook says BoQ edits are versioned and that a closure needs `completed` status with `physicalComplete = true`. Neither was found in code. | unverified | `docs/runbooks/works.md` |
| Runbook says `project-service` provides scheme-to-works linkage and `procurement-service` links to tenders. works-service holds only a `schemeId` column and imports neither service. | unverified | `services/works-service/src/modules/proposal/schema.ts`, `docs/runbooks/works.md` |
| Runbook alerts (billing DLQ, physical completion without close over 30 days) were not checked against any alert rule. | unverified | `docs/runbooks/works.md` |
| PWD/CPWD norms that this spec does not cover because no code was found: price escalation, extra and deviation items, liquidated damages, EMD and performance guarantee handling, rate analysis, e-tender portal integration. | missing | no matching paths in `services/works-service/src` |
| Contractor phone and email are returned unmasked to every read role. This gap is open in the ledger. | open | `docs/gap-ledger/works.md` (GAP-WORKS-CONTRACTORS-API-PII-01) |
| The gap ledger marks 194 Works items closed and 1 open. Closures are marked PROVISIONAL in the ledger and were not re-verified here. | unverified | `docs/gap-ledger/works.md` |
| Works RA-bill posting to the finance ledger beyond the draft vendor bill (payment, GL entries) is not visible from works-service. | unverified | `services/works-service/src/modules/billing/consumer.ts:415-460` |

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | No governing Works BRD was located in `docs/product/`. Confirm whether one exists. | Works domain | open |
| 2 | Which Works routes use permission keys (`requirePermissionKey`) in addition to roles. | Works domain | open |
| 3 | Where, if anywhere, a proposal moves to `ts_eligible`. | Works domain | open |
| 4 | Whether `psu`, `section8`, `msme` and `education` segments use the Works module. | Product | open |
| 5 | The 99.5% availability and 400 ms p95 targets come from the runbook and are not measured here. | SRE | open |
| 6 | The asset-service consumer of `works.asset.handover` and the finance consumer of `finance.bill.create` were not read. | Works domain | open |
| 7 | The `project-service` scheme and project modules (`services/project-service/src/modules/scheme`, `.../project`) were only listed, not read, so their relation to works is unconfirmed. | Works domain | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft from works-service source |
