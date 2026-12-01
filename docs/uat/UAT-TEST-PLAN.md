---
title: "CivitasOne UAT Test Plan"
doc_type: reference
status: draft
owner: Platform/QA
segments: []
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/uat-report-sprint15.md
  - docs/FINAL-UAT-GAP-REPORT.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/user-manual/00-INDEX.md
  - docs/specs/finance/FRS.md
  - docs/specs/hrms/FRS.md
  - docs/specs/procurement/FRS.md
  - docs/specs/visitor/FRS.md
  - docs/specs/refund/FRS.md
  - docs/specs/municipal-services/FRS.md
  - docs/INSTALLATION-OPERATIONS-GUIDE.md
---

# CivitasOne UAT Test Plan

This plan governs user acceptance testing of CivitasOne. The scenario catalogue is in [UAT-CASES.md](UAT-CASES.md). Past UAT history and fix notes are in [CHANGELOG.md](CHANGELOG.md).

**Nothing in this plan or the catalogue records a pass.** Every case starts as "to execute". A case passes only when a named tester runs it on an approved environment and records evidence.

## 1. Purpose and honest baseline

UAT answers one question: can the people who will use CivitasOne do their real work end to end, and does the system behave as its requirements say?

What earlier work does and does not tell us:

- The Sprint 15 report (`docs/uat-report-sprint15.md`) signs off 41 HRMS and platform-admin screens on unit and integration tests and coverage. That is engineering evidence. It is not a business-user walk-through of cross-module flows.
- The Final UAT Gap Report (`docs/FINAL-UAT-GAP-REPORT.md`) found that the Playwright suite runs against a mock fixture server, so a green run is not proof of live backend behaviour. It also records that no cross-browser or device visual pass had been executed. This plan treats both as open until someone executes them.
- The Consolidated Defect and Remediation Report (`docs/DEFECT-REMEDIATION-REPORT.md`) lists 93 confirmed defects (3 Critical, 33 High, 57 Medium). Several sit directly on UAT flows. The catalogue marks each affected case so it is run on purpose, not skipped and not silently passed.

## 2. Scope

### In scope (domains, with user-manual chapter)

| Domain | Manual chapter | Catalogue prefix |
|---|---|---|
| Finance | 02 | FIN |
| HR and Payroll | 03 | HR |
| Procurement | 04 | PRO |
| Establishment (eOffice, meetings, facilities) | 06 | EST |
| Projects and Grants | 05 | PRJ |
| Citizen and Helpdesk (grievance, RTI, service request, ticket) | 07 | CIT |
| Municipal services, revenue and refunds | 19 | MUN |
| Works | 13 | WRK |
| Visitors | 16 | VIS |
| Contracts and Legal | 17 | CON |
| Cross-cutting (sign-in, approvals, notifications, roles, tenant isolation, accessibility) | 01, 10, 14 | XC |

### Out of scope for this cycle

- Stock and assets (08), small business (09), mobile app (11), inspection (18), documents and knowledge (15): add in a later cycle unless the business owner pulls them in. Cases XC-05 and XC-06 touch the shell of these only.
- Live integrations that the manual states are not live: PFMS treasury (sandbox only), BBPS, e-invoice (mock mode by default), SAML/ePramaan/NIC SSO, video-conference providers, DSC or Aadhaar eSign. Where a flow touches one, the case says what to observe and does not expect real provider behaviour.
- Performance and load (k6) and the CERT-In/STQC penetration test. These are separate pre-production gates named in the Sprint 15 report.
- Infrastructure scaling items (ECS, ALB, RDS, PgBouncer).

## 3. Entry criteria

UAT starts only when all of these hold:

1. A named build is frozen, with its commit SHA recorded in the UAT log. No deploys to the UAT environment during a test cycle except by the defect process in section 9.
2. The target environment (section 5) passes the smoke check: gateway and web health respond, sign-in works for each test persona, and the services under test return 200 on a read.
3. Seed data for the domains under test is loaded and signed off by the business owner as realistic (section 8).
4. Test personas exist for every role a case needs, including distinct maker and checker users per domain (section 6).
5. This plan and the catalogue are reviewed by QA lead and business owner.
6. The known-defect register (section 9.3) is current against `docs/DEFECT-REMEDIATION-REPORT.md` at the frozen SHA.

## 4. Exit criteria

UAT closes for a domain only when all of these hold:

1. Every case in the domain is executed, or explicitly waived in writing by the business owner with a reason.
2. No open Severity 1 or Severity 2 defect in the domain (definitions in section 9).
3. Every case flagged "known-failing / must-verify-after-fix" is either re-run green against a build containing the fix, or carries a signed risk acceptance naming the defect, the interim manual control and an expiry date.
4. The three Critical defects (DEF-01, DEF-02, DEF-03) are fixed and re-verified. Acceptance of a risk is not allowed for these three before any production go-live that holds real citizen data or real money.
5. Evidence (screenshots, request IDs, audit log extracts) is attached for every executed case.
6. The sign-off sheet (section 7) is complete for the domain.

Overall go/no-go is decided by the UAT steering group (section 7) on the domain results.

## 5. Environments

Two environments exist in practice. They are not interchangeable.

| | Pilot | Isolated test stack |
|---|---|---|
| What it is | The running PM2 + docker-infra deployment on cloudsphere-ec2, with the shared pilot database (port 5435) | A throwaway stack brought up for testing, with its own database and queue, torn down afterwards |
| Reads | Allowed: browse screens, lists, reports, detail pages, run health checks | Allowed |
| Writes | **Never.** No create, edit, approve, release, delete or erasure against the pilot database during UAT | Allowed. This is where every write case runs |
| Queue behaviour | Real workers | Event-driven flows need an SQS-compatible queue (LocalStack) and a per-service worker process. The in-memory queue cannot carry events between services, so cross-module chains (for example GRN to finance bill, payroll to ledger) do not complete on a memory-queue stack |
| Data | Seeded pilot data, shared with other users | Seeded for UAT from the project's seed files; reset between cycles |
| Config hazards | Fleet secrets are managed in PM2. Do not restart with `--update-env` | Override every database connection variable explicitly. Several tools fall back to the shared pilot database port by default, which would turn a test write into a pilot write |

Rules:

1. A case marked **Write** in the catalogue runs only on the isolated stack. If the isolated stack is not available, the case stays "to execute" and the cycle's exit criteria are not met. Do not run it on the pilot to catch up.
2. Before the first write case of a session the tester confirms the environment banner or URL, and the lead confirms the database target. This check is recorded in the UAT log.
3. Cases marked **Read** may run on either environment. Running them on the pilot is useful for realistic seeded data.
4. The browser and device pass (Chrome, Firefox, WebKit, tablet, mobile; portrait and landscape) is an explicit UAT activity. It is covered by XC-07. The mock-fixture Playwright suite does not satisfy it.
5. No production data on either environment.

Assumption: the pilot hosts the build the business is shown, and the isolated stack is built from the same commit. Confirm the commit match in the entry check.

## 6. Roles and test personas

Maker-checker rules mean most money flows need at least three distinct users. Create these personas per tenant on the isolated stack. Use names in the style of real officers (section 8), one person per persona, never a shared account.

| Persona | Used for |
|---|---|
| Finance maker (accounts clerk) | Lodge bills, raise sanctions, journals |
| Finance checker (accounts officer) | Pass bills, approve sanctions |
| Finance releaser (a third officer) | Release payments |
| Payroll creator, payroll approver, payroll disburser | Three different users for one payroll run |
| HR officer and an employee | Leave, attendance, service book |
| Procurement indenting officer, approving officer, purchase officer | Indent to PO |
| Store officer | GRN |
| Works engineer, works approving officer | Works flows |
| Revenue officer, revenue approver ("second officer"), counter clerk | Municipal, revenue, refunds |
| Refund approver and refund administrator | Refund cases |
| Grants officer, grants sanctioning authority | Projects and grants |
| Host officer, security administrator, gate guard, protocol officer, office administrator | Visitors |
| Legal officer, contract owner, contract approver | Contracts and legal |
| Helpdesk agent, CRM officer, RTI officer | Citizen and helpdesk |
| Tenant administrator, platform administrator | Admin cases |
| Second-tenant user | Tenant isolation case |

Test accounts must be created through the project's seed files or the admin screens on the isolated stack. Credentials are not recorded in this document or in the catalogue.

## 7. Sign-off

Per domain, three sign-offs are required, each recorded with name, date and build SHA:

| Sign-off | Who | Attests |
|---|---|---|
| Business | The domain's business owner (for example Accounts Officer for finance) | The flow works for real work and the data looks right |
| QA | QA lead | Cases executed, evidence attached, defects triaged |
| Security and compliance | Security lead | The domain's known privacy and security defects are fixed or risk-accepted; audit trail verified |

Overall sign-off is by the UAT steering group: business sponsor, QA lead, security lead, platform lead. The group may declare conditional go only with written risk acceptances that meet exit criterion 3.

## 8. Test-data policy

1. Data must look like real government office data. Use real-style officer names, designations, department names, scheme names, vendor names, GL and budget head codes, PO and bill numbers in the office's numbering pattern, rupee amounts with paise where the flow uses them, and valid-format PAN, IFSC and GSTIN values that are clearly not any real person's or entity's.
2. Never use "Test", "Dummy", "Sample", "Lorem", "placeholder" or "UAT" as a display value in a name, title, description or number. Reviewers and business users judge the product by what they see; placeholder text hides layout and truncation defects and makes screens unreadable to the business.
3. Aadhaar, phone, email and bank values must be syntactically valid but synthetic, and must not belong to a real person. Use reserved or invalid-but-well-formed ranges. Never copy production data.
4. Amounts must exercise real boundaries: values at and around approval limits, amounts with paise, values that cross a financial year or accounting period.
5. Each case lists the seed entities it needs by role (for example "a passed bill by a different officer"). Seeds are created through the project seed files so the cycle is repeatable.
6. Where a case depends on a known defect (for example a refund of an amount larger than the original payment), the data is deliberately chosen to expose it.
7. Record seed identifiers used for each executed case in the UAT log so a defect can be reproduced.
8. Reset the isolated stack's data between cycles. Do not carry state from one cycle to the next.

## 9. Defect triage

### 9.1 Severity

| Severity | Meaning | Example |
|---|---|---|
| S1 Critical | Money, legal or privacy harm, or data loss; no workaround | Payment marked paid with no money received; erasure reported done while data remains |
| S2 High | A core flow cannot be completed or gives a wrong result; workaround is manual and risky | Approver can approve their own item |
| S3 Medium | Flow completes but with a wrong or misleading display, or a documented workaround exists | Status shown as success when the command was refused |
| S4 Low | Cosmetic or wording | Label wording, minor alignment |

The register uses Critical/High/Medium/Low. S1 to S4 map one to one.

### 9.2 Workflow

1. Tester records the case ID, build SHA, environment, persona, steps, expected, actual, evidence and request ID.
2. QA lead confirms within one working day: valid defect, duplicate, or not a defect (expected behaviour per the manual's "Not yet available or limited" section).
3. Valid defects that match a register entry are linked to that DEF ID. New ones get a new ID and enter the register.
4. Platform lead assigns an owner. S1 and S2 are fixed before exit; S3 fixed or accepted with a manual control; S4 backlog.
5. A fix is verified by re-running the failing case and its neighbours on a build containing the fix. The case history keeps every run.
6. A defect is never closed on the developer's say-so alone. QA re-executes.

### 9.3 Known open defects that UAT must call out

The catalogue column "Known defect" links cases to the register. Defects marked **Covered** below have at least one catalogue case. Defects marked **Register-only** are named here so the steering group sees them, but no case covers them this cycle; they are not tested by this catalogue and need cases added before the relevant module is accepted.

Covered cases must be run as "known-failing / must-verify-after-fix": the expected result in the catalogue is the **required** behaviour, and the tester records what the build actually does. Until the fix is deployed they are expected to fail, and a failure is recorded as a confirmed known defect, not a new one. They must never be marked pass because a screen shows a success message.

| Defect | Severity | What UAT must show |
|---|---|---|
| DEF-01 | Critical | Visitor erasure by phone number actually erases; no "accepted" SMS when nothing was erased |
| DEF-02 | Critical | Municipal fee and BBPS payments are not accepted on a typed reference alone |
| DEF-03 | Critical | Street vendor licence not issued without confirmed fee payment |
| DEF-04 | High | Register-only: engagement (cdp) DSAR erasure should remove the profile and events and tell downstream services. No case this cycle |
| DEF-08, DEF-15, DEF-24, DEF-83 | High/Medium | Covered (MUN-11 to MUN-13): refund separation of duties, validation against original payment, ledger posting, reversal |
| DEF-10, DEF-13, DEF-22 | High | Covered (MUN-06, VIS-06 to VIS-08): vendor Aadhaar masked; consent-log and photo purge. DEF-11 (Aadhaar in other municipal services) and DEF-12 (refund applicant name and phone) are register-only |
| DEF-05, DEF-20, DEF-21, DEF-35, DEF-36 | High | Covered (XC-06, XC-09, MUN-06, XC-04, CON-03, CON-04): tenant and role boundaries; authority limits. DEF-34 (document and knowledge share access) is register-only |
| DEF-18 | High | Covered (XC-05): no fake "delivered" status. DEF-07 (fabricated plan-upgrade order id), DEF-19 (mock e-invoice IRN) and DEF-17 (adapters returning fixed "verified") are register-only |
| DEF-25, DEF-26, DEF-27, DEF-28 | High | Covered (MUN-08, PRJ-03 to PRJ-08): posting, approval limits, maker-checker |
| DEF-31, DEF-32, DEF-16, DEF-33 | High | Covered (XC-03, PRO-07, CON-10, CON-11, CIT-09): workflow reject propagation, legal clearance gate, case registry events |
| Medium defects named in the catalogue | Medium | Run, record, accept or fix per exit criterion 3 |

The Critical rows above are covered by MUN-02, MUN-03, MUN-04 and VIS-05.

If a defect is fixed and merged before the cycle, the catalogue case is run as a normal regression and the "Known defect" entry is updated at the next register refresh.

## 10. Execution, evidence and reporting

1. Each case is run by someone who did not build the feature, using the persona and steps in the catalogue, through the web UI. API-only checks are noted as such.
2. Case status values: **To execute** (default), **Pass**, **Fail**, **Blocked** (environment, data or a defect outside the case), **Known-failing confirmed**, **Waived**. Only a named run with evidence sets Pass.
3. Evidence per run: screenshots of the key screens, the audit-log entry for any write, the request ID of any failure, and the seed identifiers used.
4. A daily status note lists executed, pass, fail, blocked and open defects by severity per domain.
5. The UAT log and per-run results are kept with the build SHA. The catalogue file itself is not edited to show results; results live in the run log so the catalogue stays a clean source.
6. Visual and responsive checks are run on a real browser and device matrix (XC-07), not inferred from code.

## 11. Risks to the UAT itself

- Cross-module event chains cannot be proven on a memory-queue stack. Mitigation: use the LocalStack queue and workers, or mark the chain "Blocked: environment".
- Writes accidentally hitting the pilot database. Mitigation: section 5 rules and the lead's database-target check.
- Several features the screens advertise are not built (see manual "Not yet available" sections). Testers must read the limits for their chapter first so expected behaviour is not confused with defects.
- Statutory master data (GST, TDS rates; 7th CPC pay matrix) is unverified or a stand-in. Calculation cases (FIN-08, HR-07) verify mechanics against figures a domain expert supplies, not against the stored tables.

## 12. Assumptions to confirm before the cycle

- The isolated stack can be built from the frozen SHA with a queue that carries cross-service events.
- Seed files cover the personas and entities in section 6, or business owners accept adding them.
- The business owner confirms which tenant type (government department, municipal, PSU) each domain is tested under. The catalogue assumes a government department or municipal tenant.
- The pilot's current build is the same commit as the isolated stack.
