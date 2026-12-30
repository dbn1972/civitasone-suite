---
title: "CivitasOne Role Quick-Reference Cards"
doc_type: reference
status: in-review
owner: Platform Docs
segments: []
version: 1.0.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/user-manual/00-INDEX.md
  - docs/user-manual/02-FINANCE.md through 19-MUNICIPAL-REVENUE-REFUNDS.md
  - docs/admin-guide/ADMINISTRATOR-GUIDE.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - services/identity-service/src/modules/users/grantable-roles.ts
  - services/workflow-service/src/modules/tasks/sod.ts
  - apps/web/src/lib/auth/workRoles.ts
  - services/hrms-service/src/shared/roles.ts
---

# Role Quick-Reference Cards

> One compact card per role: the main tasks, the screens, what you can and cannot approve, and the limits to remember. Print the card for your role.

## How to read the cards

- **Role names** are the real realm role names in code, shown in `code font`. Titles with no role in code are marked ⚠ ASSUMPTION.
- **Can approve / cannot approve** reflect how maker-checker actually works in this release. Where the system does **not** enforce a second person, the card says so. Do not assume a control exists because it is common practice.
- **Limits** point to the defect register ([DEFECT-REMEDIATION-REPORT.md](../DEFECT-REMEDIATION-REPORT.md), DEF-nn) and each chapter's "Not yet available or limited" section. These can change; check the register.
- The server is the authority. A button you do not see, or a 403, means your role or the record state does not allow it. Ask your administrator.

## Where role names come from

| Source | What it gives |
|---|---|
| `services/identity-service/src/modules/users/grantable-roles.ts` | The only roles an office administrator can grant: **staff** roles (for example `employee`, `finance_officer`, `hr_officer`, `procurement_officer`, `estab_officer`, `helpdesk_agent`, `section_officer`, `auditor`) and **admin-tier** roles (`hr_admin`, `finance_admin`, `payroll_admin`, `procurement_admin`, `estab_admin`, `works_admin`, `helpdesk_admin`, `citizen_admin`, `revenue_admin`, `legal_admin`, `inspection_admin`, `contract_admin`, `asset_admin`, `project_admin`, `meeting_admin`, `crm_admin`, `inventory_admin`, `vigilance_admin`). Platform roles (`super_admin`, `platform_admin`, `admin`, `tenant_admin`, `security_admin`, `audit_admin`, `billing_admin`, `service_account` and others) cannot be granted here. |
| `services/workflow-service/src/modules/tasks/sod.ts` | The six item types where the initiator can **never** approve, even `super_admin`. |
| `apps/web/src/lib/auth/workRoles.ts` | Which roles the web app shows each screen to (finance, revenue, HR, works). |
| Service route guards (`requireRole`) | Who can do what in procurement, works, revenue, estab, helpdesk, inspection, audit. |
| Chapter 10 and `ADMINISTRATOR-GUIDE.md` | Administrator rules: you cannot change your own roles; you can give an admin-tier role only if you hold it; keep at least two tenant administrators. |

> ⚠ ASSUMPTION: several role names used by services are **not** in the identity tenant-grantable list: `audit_officer`, `accounts_officer`, `dao`, `do`, `sdo`, `works_operator`, `estimator`, `trade_officer`, `shop_officer`, `building_officer`, `estab_deputy_secretary`, `estab_division_admin`, `protocol_officer`, `security_guard`, `vendor`. Whether and how an office assigns the ungrantable ones is unconfirmed. Ask your administrator or platform operator.

## Universal rules (every card)

| Rule | Detail |
|---|---|
| Your own work | You cannot approve an item you raised. Messages such as "You raised this item..." and "You decided an earlier step..." are the system working as designed. |
| Hard stop for six item types | For purchase indents, purchase orders, procurement plans, PO amendments, payroll runs and meeting decisions, the person who started it can never approve it, not even `super_admin`. |
| Reject | Ends the request and cannot be undone. Remarks are required to return or reject. |
| Delegation | **Workflow → My delegations**. End date required, at most 90 days. You can pass on only roles you hold now. You cannot delegate to yourself. A delegation from the person who submitted the item is refused. |
| Reasons | Many actions ask for a reason. It goes to the audit history. Write it clearly. |

## Keyboard shortcuts (desktop)

| Shortcut | Does | Source |
|---|---|---|
| `?` | Show the shortcut list | chapter 01 |
| `Ctrl + K` | Quick search | chapter 01 |
| `Ctrl + /` | Open the AI assistant (**Ask**) | chapter 01 |
| `Ctrl + N` | Create new for the current screen | chapter 01 |
| `Esc` | Close dialog or panel | chapter 01 |
| `J` / Down arrow | Next item (Approvals list) | chapter 14 |
| `K` / Up arrow | Previous item (Approvals list) | chapter 14 |
| `Enter` | Open the selected approval | chapter 14 |

---

## Card 1. Office administrator (`tenant_admin`)

| | |
|---|---|
| **Role** | `tenant_admin` (platform-governance role; given at onboarding, not grantable by another office administrator). May also carry bootstrap `hr_admin`, `finance_admin`, `payroll_admin`, `procurement_admin` (grantable-roles.ts comment). |
| **Top tasks** | Invite users; assign roles; suspend, lock, reactivate; reset passwords; switch modules on or off; branding; read audit history; set up approval definitions with the workflow administrator. |
| **Screens** | **Tenant Administration** (Manage Users, Manage Roles, Settings & Modules, Security), **Admin → User Management**, Workflow designer. Chapter [10](./10-ADMIN-SETTINGS.md). |
| **Can do** | Grant staff roles; grant an admin-tier role only if you hold it; add users with `.gov.in` or `.nic.in` email. |
| **Cannot do** | Change your own roles; grant `super_admin`, `platform_admin`, `tenant_admin`, `security_admin`, `audit_admin`, `billing_admin`; remove the **last active tenant administrator** (keep two); suspend yourself; set enforcement mode or apply plans (platform operator). |
| **Limits** | Module switches are menu tidying, not security: enforcement defaults to off (DEF-67). Spending limits are not enforced by approvals (DEF-35). MFA: authenticator codes only; enforcement unconfirmed (DEF-61). Plan upgrade does not take payment (DEF-07). Some config changes are not audited (DEF-55). Government sign-in does not work (DEF-86). |
| **Shortcuts** | `Ctrl + K` to jump to a user or setting. |

## Card 2. Finance officer and administrator

| | |
|---|---|
| **Roles** | `finance_officer` (prepares), `finance_admin` (admin tier), `budget_officer`. Web finance screens also admit `accounts_officer`, `audit_officer`, `procurement_officer`, `payroll_admin`, `tenant_admin`, `admin` (read or limited write; `workRoles.ts` `FINANCE_ROLES`). |
| **Top tasks** | Budget and re-appropriation; sanctions; lodge, pass and pay bills; manual journals; advances and utilisation certificates; challans, deposits, cheques; GST; period close; reports. |
| **Screens** | **Finance** dashboard, Budget, Sanctions, Bills, Payments, Journal Vouchers, Journal approvals, Period-Close Cockpit. Chapter [02](./02-FINANCE.md). |
| **Can approve** | A **different** officer approves a sanction. A different `finance_admin` approves a journal (**Approve and post**). A different officer releases a payment. |
| **Cannot approve** | Your own sanction. A bill you lodged (another officer must pass it). A payment for a bill you lodged or passed. Your own journal. Reversal of your own entry. Opening balances need `finance_admin` or `super_admin` (not `finance_officer`). |
| **Limits** | Treasury (PFMS) in test mode: `SANDBOX` references are not real (DEF-88). GST and TDS masters unverified (DEF-39). Duplicate vendor bill check may be off (DEF-48). No part-payment. Refund payouts and municipal demands do not reach the ledger (DEF-24, DEF-25). Grant releases carry a system-generated transaction id (DEF-26). Project fund releases are created already approved (DEF-28). |
| **Shortcuts** | `Ctrl + N` new bill, sanction or voucher on the current list. |

## Card 3. HR officer and administrator

| | |
|---|---|
| **Roles** | `hr_officer`, `hr_admin`, `manager` (approver for team requests), `employee` (self-service). Sources: `hrms-service/src/shared/roles.ts`, `workRoles.ts`. |
| **Top tasks** | Employee records and service book; leave allocation and approval; attendance and regularisation; recruitment, training; APAR; transfers and promotions; separation. |
| **Screens** | **HR → Employees, Leave, Attendance, Payroll (view), Retirement**, APAR, Recruitment. Chapter [03](./03-HR-PAYROLL.md). |
| **Can approve** | `manager`, `hr_officer`, `hr_admin`: leave, work-from-home, shift, travel. `hr_admin` only: locking steps, pension scheme change checker (requester never), audited reveal of employee PAN or bank details, linking a login to an employee. |
| **Cannot approve** | Your own leave. A `manager`-only session cannot **file** a work-from-home or overtime request, only decide the team's. APAR roles (Reporting, Reviewing, Accepting authority) must be three different people, and the employee cannot be their own. |
| **Limits** | Service book is read-only (corrections through HR). Transfers do not update pay or drawing officer (DEF-74). Gratuity differs by route (DEF-72). 7th CPC table is a stand-in (DEF-90). |

## Card 4. Payroll officer and administrator

| | |
|---|---|
| **Roles** | `payroll_officer`, `payroll_admin`. Source: `hrms-service/src/shared/roles.ts`, `workRoles.ts`. |
| **Top tasks** | Create a monthly payroll run (Data Lock, Calculate, Review); approve; disburse; payslips; bank file; full and final settlement. |
| **Screens** | **HR → Payroll → Payroll Runs, My payslips**. Chapter [03](./03-HR-PAYROLL.md). |
| **Can approve** | A run created by someone else (**Approve Run**, with remarks), and its disbursement step by a person who did not create or approve it. |
| **Cannot approve** | A run you created: hard stop, `payroll_run` is a strict-SoD item type (never, even `super_admin`). Disburse a run you created or approved. |
| **Limits** | Rely on the "disbursed" status; "paid" and "cancelled" are unreachable (DEF-51). Rejecting a run does not notify Payroll (DEF-31): fix the run yourself. Pay rule packs change labels only. |

## Card 5. Procurement officer and administrator

| | |
|---|---|
| **Roles** | `procurement_officer` (prepares), `procurement_admin` (approves and configures); `store_officer`, `warehouse_officer` (goods receipt); `vendor` (read own side) and `finance_officer`, `audit_officer` (read). Source: procurement-service role lists. |
| **Top tasks** | Indents; vendor registration, blacklist; tenders, bids, evaluation, award; quotations; purchase orders and amendments; GRN. |
| **Screens** | **Procurement → Indents, Vendors, Tenders, Quotations, Purchase Orders, GRN**. Chapter [04](./04-PROCUREMENT.md). |
| **Can approve** | `procurement_admin`: an indent, PO, plan or amendment raised by **someone else**; the tender award. |
| **Cannot approve** | An indent or PO you raised (strict SoD: never, even `super_admin`). An award you created or evaluated. Inspection of a delivery you recorded. A blacklisted or suspended vendor cannot be given a PO or invited to a tender. |
| **Limits** | No legal clearance gate on high-value POs (DEF-32). Tender award creates no contract; tender value tiers not enforced (DEF-91). EMD not checked at bid submission (⚠ ASSUMPTION in chapter 04). Enter PO and GRN references on the bill yourself. Stock may be double-counted across two registers (DEF-09). |

## Card 6. Establishment officer, deputy secretary and DDO

| | |
|---|---|
| **Roles** | `estab_officer` (drafts), `estab_admin`, `estab_deputy_secretary` (approver), `estab_division_admin`, `records_officer`. Source: estab-service role lists. **DDO**: ⚠ ASSUMPTION: a designation and a field on finance and payroll screens; no role of that name found. |
| **Top tasks** | eOffice files and notes; DAK (letters in and out); drafts for approval (DFA); charge handover; meetings and minutes; vehicles, quarters, guest house, library. As DDO: choose yourself as DDO on bills and payments; payroll sign-off. |
| **Screens** | **Establishment → eOffice, DFA, Meetings, Vehicles, Quarters**; **e-Office Inbox**. Chapters [06](./06-ESTABLISHMENT.md), [15](./15-DOCUMENTS-KNOWLEDGE.md), [02](./02-FINANCE.md). |
| **Can approve** | `estab_deputy_secretary` or higher: a DFA, signed. Meeting minutes by the chairperson. |
| **Cannot approve** | Your own DFA (the drafter cannot). Your own quarters application. A meeting decision you recorded needs a different person's financial counter-signature (strict SoD, never `super_admin`). |
| **Limits** | "Sign" records who and when; it is not a legal signature (DEF-78). No overdue alert for RTI or files (DEF-59). Any division administrator can move any officer's files office-wide (DEF-85). Video-meeting links are placeholders (DEF-82). |

## Card 7. Citizen helpdesk operator

| | |
|---|---|
| **Roles** | `helpdesk_agent`, `helpdesk_user` (work tickets); `helpdesk_admin` (administers); `citizen_officer` (grievances, service requests, RTI); `citizen_admin`; `grievance_officer`; `rti_appellate` (appeals). Sources: `grantable-roles.ts`, citizen-service and helpdesk role lists. |
| **Top tasks** | Register and work grievances; log service requests; log and answer RTI applications; create and handle helpdesk tickets; watch service targets (SLA). |
| **Screens** | **Citizen / CRM** (Grievances, Service Requests, RTI), **Helpdesk** (Tickets, Catalogue, SLA). Chapter [07](./07-CITIZEN-HELPDESK.md). |
| **Can do** | Reveal a citizen's phone, email or name for a **stated reason** (recorded). |
| **Cannot do** | Close a grievance, close or cancel a service request, or record an RTI first-appeal decision: administrator needed. No Escalate, Transfer or Reopen button on tickets: ask `helpdesk_admin`. |
| **Limits** | Grievances and RTI are in several places with different statuses and no single record (DEF-73). No overdue alert on RTI's 30-day date (DEF-59): check the Overdue count daily. No automatic deadline on staff-logged grievances. Routing in the citizen area uses fixed keyword rules. Tickets do not auto-register in the case register (DEF-33). |

## Card 8. Municipal clerk (counter or licensing)

| | |
|---|---|
| **Roles** | ⚠ ASSUMPTION: **no `clerk` role in code.** Chapter 19 describes "counter clerk or licensing clerk" by job. In code: per-service roles (`trade_officer`, `shop_officer`, `building_officer`, each with `*_admin`) and revenue roles `revenue_collector`, `revenue_officer`, `revenue_analyst`, `revenue_admin` (`workRoles.ts` `REVENUE_ROLES`). The revenue ones are grantable; the per-service officer roles are not in the identity grantable list. |
| **Top tasks** | Find and process municipal applications; inspect and decide a trade licence; register assessees; raise assessments; generate bills; record receipts; instalment plans; refer arrears; refunds; street vendor registration. |
| **Screens** | **Municipal Services** (applications, Street Vendor and Trade Licence consoles), **Revenue** (Assessees, Assessments, Bills, Receipts, Waivers, Write-offs, Refunds). Chapter [19](./19-MUNICIPAL-REVENUE-REFUNDS.md). |
| **Can approve** | A "second officer" approves pending waivers, write-offs and similar items raised by someone else (Approve and Reject buttons). |
| **Cannot approve** | Your own pending item. Payment more than the balance due. |
| **Limits** | **You must check payments yourself**: the system saves the reference you type and does not confirm it (DEF-02). Do not issue a street vendor licence until you have seen payment (DEF-03). Refunds are not checked against the original payment and a double refund is not blocked (DEF-15); the approver can also record payout and reconcile (DEF-08); no reversal. Aadhaar and applicant details are stored unmasked or in cleartext (DEF-10, DEF-11, DEF-12). Single-role services (drainage, parks, sewerage, solid waste) have no officer and approver split (DEF-84). Demands and write-offs are not in the ledger (DEF-25). |

## Card 9. Works engineer

| | |
|---|---|
| **Roles** | `works_admin`, `works_operator` (enters data for officers), `dao` (Divisional Accounts Officer), `do` (Divisional Officer), `sdo` (Sub-Divisional Officer), `section_officer`, `estimator`. Sources: works-service `WRITE_ROLES` and `workRoles.ts`. View-only users can read but not change. Only `section_officer`, `engineer` and `works_admin` are in the grantable list: ⚠ ASSUMPTION for the others. |
| **Top tasks** | Create and finalise proposals; administrative approval and technical sanction; bill of quantities; pre-tender, quotation, award; monthly progress, photos, issues; measurement book; running-account bills; physical completion and closure; contractor register and rating. |
| **Screens** | **Works** (Proposals, BoQ, Pre-tender, Execution, Measurement Book, Bills, Contractors, Reports). Chapter [13](./13-WORKS.md). |
| **Can do by role** | `dao`, `do`, `works_admin`, `super_admin`: finalise a proposal. `dao`, `do`, `sdo`, `works_admin`: certify physical completion; `dao`, `do`, `works_admin`: close the work (`WORK_CLOSURE_ROLES`). `section_officer`, `sdo`, `estimator`: prepare BoQ and measurements. |
| **Cannot do** | A bill is refused for the reasons in chapter 13 ("Why a bill may be refused"). Whether a second person must approve each step is set by your office's rules, not enforced by value in the system. |
| **Limits** | No full tender creation; no value-based approval (DEF-91). EMD, escalation, extra items, liquidated damages, performance guarantee not handled. Measurement dimensions do not compute quantity. Contractor phone and email visible to all who view contractors (DEF-40). |

## Card 10. Auditor

| | |
|---|---|
| **Roles** | `auditor` (grantable staff role), `audit_officer` (in service role lists and the finance screens; not in the grantable list, ⚠ ASSUMPTION), `audit_admin` (platform-governance; cannot be given by an office administrator). |
| **Top tasks** | Read approval trails, audit history, registers and reports across modules. |
| **Screens** | Audit history (chapter [10](./10-ADMIN-SETTINGS.md)); Approvals trail (chapter [14](./14-APPROVALS-NOTIFICATIONS.md)); read-only views of finance, procurement, works, contracts, inspection. |
| **Can do** | Read. |
| **Cannot do** | Change records. Approve items (unless you also hold an approving role, which is outside audit independence: ask your administrator). |
| **Limits for your conclusions** | Audit hash-chain is never verified, and the runbook's alert does not exist (DEF-06). Audit retention is not enforced (DEF-43). Some config changes are not audited (DEF-55). Test-mode data: `SANDBOX` treasury references, mock e-invoice IRN (DEF-88, DEF-19). Document sharing is cosmetic (DEF-34). |

---

## Not covered by a card

- **Citizens** use the public portal; this reference covers officers (chapter [07](./07-CITIZEN-HELPDESK.md)).
- **Visitor desk** (guard console): `security_guard`, `security_admin`, `protocol_officer`, `gate_terminal`, `employee` (host). See chapter [16](./16-VISITORS.md) and the visitor limits in [IN-APP-HELP-FAQ.md](./IN-APP-HELP-FAQ.md). ⚠ ASSUMPTION: no separate card because the web console covers only part of the desk.
- **Stock and assets** (`store_keeper`, `store_officer`, `inventory_manager`, `asset_manager`, `asset_admin`): chapter [08](./08-STOCK-ASSETS.md). The person who records a stock count cannot approve it; the person who starts a physical verification or requests a write-off cannot approve it.
- **Legal, contracts, inspection** (`legal_officer`, `legal_admin`, `contract_admin`, `inspector`, `inspection_admin`): chapters [17](./17-CONTRACTS-LEGAL.md), [18](./18-INSPECTION.md). Contract approval levels are advisory and amendments after activation need no second approval (DEF-36).
- **Platform operator roles** (`super_admin`, `platform_admin`, and so on) are not office roles.

## Related

- [TRAINING-CURRICULUM.md](./TRAINING-CURRICULUM.md), [IN-APP-HELP-FAQ.md](./IN-APP-HELP-FAQ.md), [00-INDEX.md](./00-INDEX.md)
- `docs/admin-guide/ADMINISTRATOR-GUIDE.md`, `docs/DEFECT-REMEDIATION-REPORT.md`
