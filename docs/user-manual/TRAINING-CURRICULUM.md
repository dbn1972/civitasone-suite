---
title: "CivitasOne Training Curriculum"
doc_type: tutorial
status: in-review
owner: Platform Docs
segments: []
version: 1.0.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/user-manual/00-INDEX.md
  - docs/user-manual/01-GETTING-STARTED.md through 19-MUNICIPAL-REVENUE-REFUNDS.md
  - docs/admin-guide/ADMINISTRATOR-GUIDE.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - services/identity-service/src/modules/users/grantable-roles.ts
  - services/workflow-service/src/modules/tasks/sod.ts
  - apps/web/src/lib/auth/workRoles.ts
---

# CivitasOne Training Curriculum

> A role-based learning path for office staff. Each path lists modules in order, what to read in the user manual, what to practise, and which limits of the current release the trainer must say out loud.

## Purpose and audience

This curriculum is for **trainers and training coordinators** running onboarding for a CivitasOne office, and for **staff learning on their own**. It does not replace the user manual. Every module points at the chapter that holds the screens and steps.

You will be able to:

- pick the learning path for each person's role;
- run each module in a practice office with the right chapter, exercise and "say this out loud" caveat;
- check that a trainee can do the work and knows what the system does **not** do for them.

## Conventions

- **Duration** figures are **proposals**, not measured. They assume a small group, a practice office with sample data and a trainer. Adjust after the first cohort. ⚠ ASSUMPTION: no timing has been validated with real trainees.
- **Role names** are the real realm role names found in code (for example `finance_officer`). Sources are cited in [ROLE-QUICK-REFERENCE.md](./ROLE-QUICK-REFERENCE.md). Where a person's title (for example "municipal clerk") has no matching role in code, the path says so and marks it ⚠ ASSUMPTION.
- Chapter links use the file names in this folder.
- "**Say this out loud**" lines are known limitations that a trainee could otherwise mistake for working features. They come from each chapter's "Not yet available or limited" section and from [DEFECT-REMEDIATION-REPORT.md](../DEFECT-REMEDIATION-REPORT.md) (DEF-nn). Re-check them against the current report before each cohort, because fixes will remove some of them.

## Before you train anyone

1. **Use a practice office, never the live one.** Trainees will create, approve and reject records. ⚠ ASSUMPTION: your platform operator can provide a practice (training) office; confirm with them.
2. **Create at least two practice users per role.** Almost every approval needs a second, different person (maker and checker). One trainee cannot practise approving their own work, and that is the point (see Module C3).
3. **Give each practice user only the roles for the path.** Office administrators assign roles in **Admin → User Management → Edit Roles** (chapter [10](./10-ADMIN-SETTINGS.md)). An administrator cannot change their own roles, and cannot grant platform roles such as `tenant_admin` or `super_admin` (`grantable-roles.ts`). Ask the platform operator for those.
4. **Sign-in is the standard CivitasOne sign-in.** Government single sign-on (NIC SSO, ePramaan, DigiLocker, SAML) is not working (chapter [10](./10-ADMIN-SETTINGS.md), DEF-86). Do not demonstrate it.
5. **Staff email addresses must end in `.gov.in` or `.nic.in`** (chapter [10](./10-ADMIN-SETTINGS.md)). Practice users on other domains are refused.

## Learning paths at a glance

| Path | Who | Core modules (all) | Role modules | Proposed total |
|---|---|---|---|---|
| A. Office administrator | Tenant administrator, workflow administrator | C1, C2, C3 | A1 to A4 | about 9 h |
| B. Finance officer | `finance_officer`, `finance_admin`, `budget_officer` | C1, C2, C3 | F1 to F5 | about 11 h |
| C. HR and payroll officer | `hr_officer`, `hr_admin`, `payroll_officer`, `payroll_admin` | C1, C2, C3 | H1 to H5 | about 11 h |
| D. Procurement officer | `procurement_officer`, `procurement_admin`, `store_officer`, `warehouse_officer` | C1, C2, C3 | P1 to P4 | about 9 h |
| E. Establishment and DDO | `estab_officer`, `estab_admin`, `estab_deputy_secretary`; DDO is a designation | C1, C2, C3 | E1 to E4 | about 9 h |
| F. Citizen helpdesk operator | `helpdesk_agent`, `helpdesk_user`, `citizen_officer` | C1, C2, C3 | D1 to D3 | about 8 h |
| G. Municipal clerk | ⚠ ASSUMPTION: no `clerk` role exists; see path G | C1, C2, C3 | M1 to M4 | about 9 h |
| H. Works engineer | `works_admin`, `works_operator`, `dao`, `do`, `sdo`, `section_officer`, `estimator` | C1, C2, C3 | W1 to W5 | about 12 h |
| I. Auditor | `auditor`, `audit_officer` | C1, C2 (light), C3 | U1 to U3 | about 6 h |

Everyone also takes **C4 (Mobile app)** if they use the phone app, and **C5 (Reading the limits)** at the end of their path.

---

## Core modules (everyone)

### C1. Getting started and getting help

| | |
|---|---|
| **Prerequisites** | A practice login. Nothing else. |
| **Chapters** | [01-GETTING-STARTED.md](./01-GETTING-STARTED.md), [12-GLOSSARY.md](./12-GLOSSARY.md) |
| **Duration (proposal)** | 1.5 h |
| **Learn** | First login, welcome tour, language choice, the four ways to get help (? tooltips, Help Centre, **Ask** assistant, keyboard shortcuts), using the glossary. |
| **Practise** | Sign in; switch language; press `?` to list shortcuts; press `Ctrl + K` and find a screen; ask the assistant "How do I apply for leave?". |
| **Say this out loud** | The assistant answers "how do I" questions. It does not decide policy, and it is not a source of truth for what the system enforces. Check it against the manual. The setup wizard (8 steps) is run by the administrator once per office, not by every user. |

### C2. Approvals and notifications

| | |
|---|---|
| **Prerequisites** | C1 |
| **Chapters** | [14-APPROVALS-NOTIFICATIONS.md](./14-APPROVALS-NOTIFICATIONS.md) |
| **Duration (proposal)** | 1.5 h |
| **Learn** | The **Approvals** screen and its **Waiting for me** tab; reading Key facts, Checks and the Approval trail; the actions Approve, Return for clarification, Reject, Forward; **Workflow → My delegations** (end date required, at most 90 days); tracking a request you sent; reading notifications. |
| **Practise** | Raise a leave request as user 1, approve it as user 2. Reject one with remarks. Create a delegation, then revoke it. Use `J`, `K` and `Enter` to move through the list. |
| **Say this out loud** | Reject ends the request and cannot be undone. A blocked decision ("You raised this item...", "You decided an earlier step...") is the system working as designed, not a fault. Email notifications may show **Delivered** when no email left in set-ups without a real mail service (DEF-18). Do not rely on notification emails for important notices until the administrator confirms real email is connected. |

### C3. Separation of duties (maker and checker)

| | |
|---|---|
| **Prerequisites** | C2 |
| **Chapters** | [14-APPROVALS-NOTIFICATIONS.md](./14-APPROVALS-NOTIFICATIONS.md) ("If your decision is blocked"); the "Before you start" paragraph of your role chapter |
| **Duration (proposal)** | 0.5 h |
| **Learn** | One person prepares, a different person approves. A person who acted on an earlier step of an item cannot act on a later step of the same item. For purchase indents, purchase orders, procurement plans, PO amendments, payroll runs and meeting decisions, the person who started the item can never approve it, not even a super administrator (`STRICT_SOD_REF_TYPES`, `sod.ts`). Delegation by the person who submitted the item is itself refused. |
| **Practise** | Try to approve your own item and read the message. Then have the second user approve. |
| **Say this out loud** | The strong "never, even super administrator" rule covers only the six item types above. Other maker-checker rules exist per module (bills, journals, stock counts), but several places have **no** second-person check. Each role module names them. Do not tell trainees "everything needs two people". |

### C4. Mobile app (optional core)

| | |
|---|---|
| **Prerequisites** | C1 |
| **Chapters** | [11-MOBILE-APP.md](./11-MOBILE-APP.md) |
| **Duration (proposal)** | 1 h |
| **Learn** | Install, sign in, biometric lock, GPS attendance with selfie, digital ID card (QR and NFC), bill tracker, stock scanner, small-business mode. |
| **Practise** | Check in and out on a test phone; use the bill tracker; try offline mode, then reconnect. |
| **Say this out loud** | Offline use is described in the chapter. The back-end sync for the field-service module is not working (DEF-65: pushed operations stay pending and are never applied). Do not promise field staff that offline entries in that module will arrive. Test offline behaviour in your own office before relying on it. |

### C5. Reading the limits

| | |
|---|---|
| **Prerequisites** | All modules in your path |
| **Chapters** | Each chapter's "Common problems" and "Not yet available or limited"; [IN-APP-HELP-FAQ.md](./IN-APP-HELP-FAQ.md) |
| **Duration (proposal)** | 0.5 h |
| **Learn** | Where to find the limits; how to escalate a problem to the administrator with office name, what you did, the exact message and the time (administrator guide, "Escalation"). |
| **Practise** | Each trainee names three things in their path that the system does not do for them and what they will do by hand instead. |
| **Say this out loud** | Where this manual says a feature is not built or is in test mode, do not describe it as working to colleagues, citizens or auditors. |

---

## Path A. Office administrator

For the person who sets up and runs the office. Uses the platform role `tenant_admin`; bootstrap administrators also carry the department admin roles (`hr_admin`, `finance_admin`, `payroll_admin`, `procurement_admin`) per `grantable-roles.ts`. ⚠ ASSUMPTION: exact bundle for your office is set at onboarding; confirm with the platform operator.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| A1 | Users, roles and sign-in | C1 | [10](./10-ADMIN-SETTINGS.md); `ADMINISTRATOR-GUIDE.md` §7 | 2 h |
| A2 | Modules, plans and office type | A1 | [10](./10-ADMIN-SETTINGS.md); `ADMINISTRATOR-GUIDE.md` §3 to §6 | 1.5 h |
| A3 | Approvals set-up (workflow) | A1, C3 | [14](./14-APPROVALS-NOTIFICATIONS.md) ("Workflow overview for administrators"); `ADMINISTRATOR-GUIDE.md` §8 | 1.5 h |
| A4 | Settings, branding, audit history, health check | A1 | [10](./10-ADMIN-SETTINGS.md); `ADMINISTRATOR-GUIDE.md` §9, §10 | 1.5 h |

Plus C1 to C3 and C5. Total about 9 h with core.

**Exercises**

- A1: invite a user, give a role, suspend and reactivate; try to change your own roles and try to grant `tenant_admin`, and read the refusals. Keep at least two active tenant administrators (the last one cannot be removed).
- A2: switch a module off and on; open **Tenant Administration → Settings & Modules** and see how long the menu takes to change (up to about a minute).
- A3: in the approval designer, clone a template, simulate with sample data, deploy.
- A4: upload a logo; send a test email from the email settings.

**Say this out loud**

- **Module switches tidy the menu; they are not a security lock.** Enforcement defaults to **off** and fails open in several cases (administrator guide §6, DEF-67). Do not tell staff a switched-off module is locked away.
- **Spending limits are defined but not enforced** by the approval engine (DEF-35). Model amount tiers inside the approval definition and test with the simulator.
- **Rejecting a payroll run or asset disposal does not notify the owning module** (DEF-31). After a rejection, check the record yourself.
- **Two-step sign-in**: only authenticator-app codes work; text and email options do nothing (DEF-61). Whether it is enforced at every sign-in is unconfirmed. Do not tell auditors it is enforced until the platform operator confirms.
- **Plan upgrade on the usage page does not take payment or activate a plan** (DEF-07). Ask the platform operator.
- **Some tenant configuration changes leave no audit entry** (DEF-55). Keep your own change record.
- Custom roles may not control access outside the identity service (administrator guide, open question 5). Test with a real user before relying on one.

---

## Path B. Finance officer

Roles: `finance_officer` (prepares), `finance_admin` (admin tier; approves), `budget_officer`. The web app also admits `accounts_officer` and `audit_officer` to finance screens (`workRoles.ts` `FINANCE_ROLES`); see the role note in [ROLE-QUICK-REFERENCE.md](./ROLE-QUICK-REFERENCE.md).

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| F1 | Budget and sanctions | C3 | [02](./02-FINANCE.md) (Budget, Sanctions) | 2 h |
| F2 | Bills, three-way match and payments | F1 | [02](./02-FINANCE.md) (Bills, Payments); [04](./04-PROCUREMENT.md) (PO and GRN, for the match) | 2.5 h |
| F3 | Journals, ledger, advances and utilisation certificates | F2 | [02](./02-FINANCE.md) | 2 h |
| F4 | Receipts, treasury, GST, period close, reports | F3 | [02](./02-FINANCE.md) | 2 h |
| F5 | Grants and project funds (if your office runs them) | F2 | [05](./05-PROJECTS-GRANTS.md) | 1.5 h |

Plus C1 to C3 and C5. Total about 11 h with core.

**Exercises**

- F1: create a sanction as `finance_officer`; approve it as a different officer. Re-appropriate between heads.
- F2: lodge a bill; pass it with a second officer; release the payment with a third (the person who lodged or passed a bill cannot release it).
- F3: post a manual journal and approve it with a different `finance_admin`; reverse an entry (once only; you cannot reverse your own).
- F4: soft-close then hard-close a month with a written reason (10 to 500 characters); reopen it.

**Say this out loud**

- **Treasury (PFMS) runs in test mode.** References starting `SANDBOX` are not real (DEF-88). Never quote them to a vendor or treasury.
- **GST and TDS rates are unverified placeholders** until a chartered accountant signs them off (DEF-39). Check tax by hand before filing.
- **Duplicate vendor-bill-number check may be off** (DEF-48). Search before you lodge.
- **No part-payment**; and the bank confirmation of a payment is not shown automatically. Confirm the bank reference with the bank.
- **Project fund releases are created already approved** (DEF-28); **grant "Released" means an instruction was raised, not that the bank paid**, and the transaction number is system-generated (DEF-26). Apply your own check.
- **Municipal demands, waivers and write-offs, and refund payouts, do not reach the ledger** (DEF-24, DEF-25). Accounts must reconcile by hand.

---

## Path C. HR and payroll officer

Roles: `hr_officer`, `hr_admin`, `payroll_officer`, `payroll_admin`; managers use `manager`; everyone uses `employee` for self-service. Sources: `hrms-service/src/shared/roles.ts`, `workRoles.ts`.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| H1 | Employee directory and service book | C3 | [03](./03-HR-PAYROLL.md) (Employee Directory, Service Book) | 1.5 h |
| H2 | Leave and attendance | H1 | [03](./03-HR-PAYROLL.md); [11](./11-MOBILE-APP.md) (GPS attendance) | 2 h |
| H3 | Payroll runs, approval, payslips, bank file | H1 | [03](./03-HR-PAYROLL.md) (Payroll) | 3 h |
| H4 | Transfers, recruitment, training, APAR | H1 | [03](./03-HR-PAYROLL.md) | 2 h |
| H5 | Leaving service and settlements | H3 | [03](./03-HR-PAYROLL.md) (Leaving Service) | 1 h |

Plus C1 to C3 and C5. Total about 11 h with core.

**Exercises**

- H3: create a run as `payroll_officer`; try to approve it yourself and read "You created this run, so a different approver must approve it"; approve as a second user; follow the five steps Data Lock, Calculate, Review, Approve, Disburse.
- H4: initiate an APAR naming three different people as Reporting, Reviewing and Accepting authority.

**Say this out loud**

- **The 7th Pay Commission matrix in the system is a stand-in and is not official** (DEF-90). Annual increments by matrix are off. Fix pay by hand and check it. IDA and UGC scales are missing.
- **Transfers and postings do not update pay or the drawing officer** (DEF-74). Update both yourself.
- **Gratuity can differ by route** (payroll, HR settlement, establishment): get the figure confirmed by the accounts officer (DEF-72).
- **Service book is read-only** on its screen; corrections go through HR.
- **Rely on "disbursed"**: the run states "paid" and "cancelled" cannot be reached (DEF-51).
- **Rejecting a payroll run does not send the rejection to Payroll** (DEF-31): fix or cancel the run in Payroll after rejecting.
- Pay rule packs only change labels.

---

## Path D. Procurement officer

Roles: `procurement_officer` (prepares), `procurement_admin` (approves, configures), `store_officer` and `warehouse_officer` (goods receipt and inspection). Source: procurement-service role lists.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| P1 | Indents and choosing how to buy | C3 | [04](./04-PROCUREMENT.md) | 2 h |
| P2 | Vendors, tenders, bids, award | P1 | [04](./04-PROCUREMENT.md) | 3 h |
| P3 | Purchase orders and amendments | P2 | [04](./04-PROCUREMENT.md); [17](./17-CONTRACTS-LEGAL.md) (contracts, for context) | 2 h |
| P4 | Goods receipt, inspection, hand-off to stock and finance | P3 | [04](./04-PROCUREMENT.md); [08](./08-STOCK-ASSETS.md); [02](./02-FINANCE.md) (bills) | 2 h |

Plus C1 to C3 and C5. Total about 9 h with core.

**Exercises**: raise an indent as officer 1 and approve as officer 2 (the originator can never approve, even a super administrator); register a vendor and blacklist one; run an evaluation and a different officer approves the award; the GRN is inspected by someone other than the person who recorded it.

**Say this out loud**

- **No legal clearance check on high-value POs** (DEF-32). Get clearance on paper first.
- **Tender award creates no contract; value-based tender approval tiers are not enforced** (DEF-91). Check the right authority approved, by hand.
- **EMD is not checked at bid submission** (⚠ ASSUMPTION flagged in chapter 04). Confirm earnest money before opening bids.
- **Always enter PO and GRN references on the bill**; otherwise the bill is not blocked for a missing GRN.
- GeM, CPPP and GePNIC links work only when switched on for your office.
- **Stock may be counted twice** if both the old Stock register and the new Inventory register get the same receipt (DEF-09). Use one register per store.

---

## Path E. Establishment officer and DDO

Roles: `estab_officer` (drafts), `estab_admin`, `estab_deputy_secretary` (approver for drafts for approval), `estab_division_admin`, `records_officer`; meeting roles `committee_secretary`, `committee_chairperson`. **DDO** (drawing and disbursing officer) appears as a **designation and a field** on finance and payroll screens (chapter [02](./02-FINANCE.md), glossary), not as a role name that we found. ⚠ ASSUMPTION: how your office maps the DDO designation to a login role.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| E1 | eOffice files, notes, DAK, drafts for approval, charge handover | C3 | [06](./06-ESTABLISHMENT.md); [15](./15-DOCUMENTS-KNOWLEDGE.md) (e-Office Inbox) | 3 h |
| E2 | Meetings, minutes, action items | E1 | [06](./06-ESTABLISHMENT.md) | 1.5 h |
| E3 | Vehicles, quarters, guest house, library | E1 | [06](./06-ESTABLISHMENT.md) | 1 h |
| E4 | DDO duties: bills, payments, payroll sign-off | C3 | [02](./02-FINANCE.md) (choose the DDO on a bill or payment); [03](./03-HR-PAYROLL.md) (Payroll) | 1.5 h |

Plus C1 to C3 and C5. Total about 9 h with core.

**Say this out loud**

- **The green "sign" records who approved and when; it is not a legal electronic signature** (DEF-78). Use your normal signing practice for legal documents.
- **RTI and file due dates raise no alerts when overdue** (DEF-59). Keep your own watch.
- **Any division administrator can move any officer's files across the whole office** (DEF-85). Use it only for your own division.
- **Video-meeting links, PINs and dial-ins the system creates are placeholders** (DEF-82). Put a real link in the Venue box.
- **Meeting notice period is not enforced until the administrator sets it.**
- **Transfers do not update the drawing officer** (see Path C).

---

## Path F. Citizen helpdesk operator

Roles: `helpdesk_agent` and `helpdesk_user` (work tickets), `helpdesk_admin` (administers, escalates, handles service targets), `citizen_officer` (grievances, service requests, RTI), `citizen_admin`, `grievance_officer`, `rti_appellate` (appeals). Sources: `grantable-roles.ts`, citizen-service and helpdesk role lists.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| D1 | Which screen to use; grievances and service requests | C3 | [07](./07-CITIZEN-HELPDESK.md) | 3 h |
| D2 | RTI applications and appeals | D1 | [07](./07-CITIZEN-HELPDESK.md); [06](./06-ESTABLISHMENT.md) (RTI notes) | 2 h |
| D3 | Helpdesk tickets, catalogue requests and service targets | D1 | [07](./07-CITIZEN-HELPDESK.md); [15](./15-DOCUMENTS-KNOWLEDGE.md) (FAQs, search) | 1.5 h |

Plus C1 to C3 and C5. Total about 8 h with core.

**Say this out loud**

- **Grievances and RTI live in more than one place with different status names and no single official record** (DEF-73). Agree on one register per case type and keep to it.
- **RTI 30-day deadline is tracked but no overdue alert is sent**: check the Overdue count every day (DEF-59).
- **Staff-logged grievances have no automatic deadline engine**; only a due date you set. Citizen-area grievances auto-escalate after seven days, and routing uses fixed keyword rules the office cannot change.
- **The ticket screen has no Escalate, Transfer or Reopen button**: ask a helpdesk administrator.
- **Citizen personal details are hidden by default**; a reveal needs a stated reason and is recorded. Closing a grievance or service request needs an administrator.
- Helpdesk tickets are not added automatically to the combined case register (DEF-33).

---

## Path G. Municipal clerk

⚠ ASSUMPTION: **there is no role named `clerk` or `municipal_clerk` in code.** Chapter [19](./19-MUNICIPAL-REVENUE-REFUNDS.md) describes a "counter clerk or licensing clerk" by job, not by role. In code, municipal counter work is gated by per-service roles (for example `trade_officer`, `shop_officer`, `building_officer`, each with a matching `*_admin`) and by revenue roles `revenue_collector`, `revenue_officer`, `revenue_admin` (`workRoles.ts` `REVENUE_ROLES`). Ask your administrator which of these your clerks hold. Note that the per-service roles named here are **not** in the identity service's tenant-grantable list (`grantable-roles.ts`), so the administrator may not be able to assign them from **Edit Roles**; ⚠ ASSUMPTION: assignment is done another way.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| M1 | Municipal applications: find, inspect, decide | C3 | [19](./19-MUNICIPAL-REVENUE-REFUNDS.md) Part A | 2.5 h |
| M2 | Assessees, assessments, bills, receipts | M1 | [19](./19-MUNICIPAL-REVENUE-REFUNDS.md) Part B | 3 h |
| M3 | Instalments, waivers, write-offs, second-officer approval | M2 | [19](./19-MUNICIPAL-REVENUE-REFUNDS.md) Part B | 1.5 h |
| M4 | Refunds and street vendors | M2 | [19](./19-MUNICIPAL-REVENUE-REFUNDS.md) Parts A and C | 2 h |

Plus C1 to C3 and C5. Total about 9 h with core. **Read the chapter's "Read this first: you must check payments yourself" box aloud at the start of M1.**

**Say this out loud**

- **Payments are not confirmed by the system.** Fee and bill payments, and the BBPS pay-bill step, save the reference you type. A fee can show as paid when no money arrived (DEF-02). Verify the reference with the bank or treasury before you record it. BBPS is not connected to the live network.
- **Do not issue a street vendor licence until you have seen the payment** (DEF-03). Renewal, zone transfer, cancellation and surrender approvals record the decision but do not change the licence (DEF-57). Aadhaar numbers are shown unmasked (DEF-10, DEF-11): restrict who opens vendor records.
- **Refunds are not checked against the original payment and nothing stops a double refund** (DEF-15). A refund payout is a record, not a bank transfer; "Reconciled" is a manual tick (DEF-83); a completed refund cannot be reversed.
- **The officer who approves a refund can also record its payout and reconcile it** (DEF-08). Keep these separate by office practice.
- Several municipal services (drainage, parks, sewerage, solid waste) have a single administrator role, so there is no officer and approver split (DEF-84). Fee amounts and licence validity are fixed in the system and not checked against your bye-laws.
- Demands, adjustments, waivers and write-offs do not post to the ledger (DEF-25).

---

## Path H. Works engineer

Roles in code (`workRoles.ts`, works-service): `works_admin`, `works_operator` (data entry), `dao` (Divisional Accounts Officer), `do` (Divisional Officer), `sdo` (Sub-Divisional Officer), `section_officer`, `estimator`. Of these, only `section_officer`, `engineer` and `works_admin` are in the identity tenant-grantable list (`grantable-roles.ts`). ⚠ ASSUMPTION: how `dao`, `do`, `sdo`, `works_operator` and `estimator` are assigned in your office; confirm with your administrator.

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| W1 | Proposals, administrative approval, technical sanction | C3 | [13](./13-WORKS.md) | 2.5 h |
| W2 | Bill of quantities, pre-tender, quotations, award | W1 | [13](./13-WORKS.md) | 2.5 h |
| W3 | Execution: progress, photos, issues; measurement book | W2 | [13](./13-WORKS.md) | 3 h |
| W4 | Running-account bills, deductions, completion and closure | W3 | [13](./13-WORKS.md); [02](./02-FINANCE.md) (payment after hand-over) | 2 h |
| W5 | Contractors, ratings, inspection and contracts links | W2 | [13](./13-WORKS.md); [18](./18-INSPECTION.md); [17](./17-CONTRACTS-LEGAL.md) | 2 h |

Plus C1 to C3 and C5. Total about 12 h with core.

**Say this out loud**

- **Full tender creation is not built**; use pre-tender, quotations and award. Approval by tender value is not built: follow your own rules (DEF-91).
- **Price escalation, extra and deviation items, liquidated damages, EMD and performance guarantee are not handled.** Calculate and record them outside the system.
- **Measurement dimensions are saved but do not calculate the quantity.** You enter the final measured quantity.
- **Photos are not proof they were not altered.**
- **Contractor phone and email are visible to everyone who can view contractors** (DEF-40). Do not treat them as private.
- Awards are not yet linked to a Contracts record. Payment after hand-over to Finance happens in Finance.

---

## Path I. Auditor

Roles: `auditor` (grantable staff role), `audit_officer` (used throughout service role lists; not in the identity grantable list, see note), `audit_admin` (platform-governance role, not assignable by an office administrator). Auditors have **read** access; they cannot change records (chapters 05, 06, 08).

| Module | Title | Prereq | Chapters | Duration (proposal) |
|---|---|---|---|---|
| U1 | Reading approvals trails and the audit history | C2 | [14](./14-APPROVALS-NOTIFICATIONS.md); [10](./10-ADMIN-SETTINGS.md) (View the audit history) | 2 h |
| U2 | Reading module records and registers | U1 | [02](./02-FINANCE.md), [04](./04-PROCUREMENT.md), [13](./13-WORKS.md), [17](./17-CONTRACTS-LEGAL.md), [18](./18-INSPECTION.md) (read-only use) | 2.5 h |
| U3 | What the system cannot vouch for | U2 | This curriculum, the "Say this out loud" lines in every path; [IN-APP-HELP-FAQ.md](./IN-APP-HELP-FAQ.md) | 1 h |

Plus C1, a light C2 and C3 (about 2 h of core). Total about 6 h with core.

**Say this out loud (auditors, especially)**

- **The audit trail's tamper check is not running.** The hash chain is written but nothing verifies it, and the runbook's alert and endpoint do not exist (DEF-06). Audit retention is not enforced and chain heads are not anchored externally (DEF-43). Do not certify audit-trail integrity on the basis of the screens alone.
- **Some configuration changes leave no audit entry** (DEF-55).
- **Sharing and per-file permissions on documents are cosmetic**: any colleague with the document permission can see any file's details (DEF-34).
- **Electronic signatures do not produce a legally valid signature** (DEF-78).
- **Test-mode integrations produce fake references** (`SANDBOX` treasury references, DEF-88; mock e-invoice IRN and QR, DEF-19; fixed "verified" answers from government adapters, DEF-17).

---

## Suggested delivery pattern

| Step | What | Proposal |
|---|---|---|
| 1 | Core C1, C2, C3 together for the whole cohort | Half day |
| 2 | Role modules in role groups, each with its own maker and checker pair | 1 to 2 days |
| 3 | Scenario drill: one real-looking case end to end across roles (for example indent to PO to GRN to bill to payment) | 2 h |
| 4 | C5 and a sign-off checklist | 0.5 h |
| 5 | A "first week" check-in: collect the questions into [IN-APP-HELP-FAQ.md](./IN-APP-HELP-FAQ.md) | 1 h, a week later |

## Sign-off checklist (per trainee)

- [ ] Signs in, switches language, finds help (C1).
- [ ] Decides, returns and forwards an approval; sets and revokes a delegation (C2).
- [ ] Explains why they could not approve their own item (C3).
- [ ] Completes the main task of their path with a different second person.
- [ ] Names three things the system does **not** do for them and what they do by hand (C5).
- [ ] Knows how to escalate: office name, what they did, the exact message, the time.

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | All durations are proposals, not measured | Training lead | open |
| 2 | A practice office is available from the platform operator | Platform | open |
| 3 | Role-to-person mapping for `dao`, `do`, `sdo`, `works_operator`, `estimator`, `audit_officer`, per-service municipal officer roles: not in the identity tenant-grantable list | Platform/Identity | open |
| 4 | No `clerk`, `municipal_clerk` or `ddo` role found; paths G and E use proxies | Platform/Identity | open |
| 5 | "Say this out loud" items track DEFECT-REMEDIATION-REPORT v0.1 (2026-12-01); re-check before each cohort | Platform/QA | open |

## Related

- [00-INDEX.md](./00-INDEX.md), [ROLE-QUICK-REFERENCE.md](./ROLE-QUICK-REFERENCE.md), [IN-APP-HELP-FAQ.md](./IN-APP-HELP-FAQ.md)
- `docs/admin-guide/ADMINISTRATOR-GUIDE.md`, `docs/DEFECT-REMEDIATION-REPORT.md`
