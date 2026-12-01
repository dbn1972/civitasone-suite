---
title: "CivitasOne UAT Case Catalogue"
doc_type: reference
status: draft
owner: Platform/QA
segments: []
version: 0.1
last_updated: 2026-12-01
grounded_in:
  - docs/user-manual/02-FINANCE.md
  - docs/user-manual/03-HR-PAYROLL.md
  - docs/user-manual/04-PROCUREMENT.md
  - docs/user-manual/05-PROJECTS-GRANTS.md
  - docs/user-manual/06-ESTABLISHMENT.md
  - docs/user-manual/07-CITIZEN-HELPDESK.md
  - docs/user-manual/13-WORKS.md
  - docs/user-manual/14-APPROVALS-NOTIFICATIONS.md
  - docs/user-manual/16-VISITORS.md
  - docs/user-manual/17-CONTRACTS-LEGAL.md
  - docs/user-manual/19-MUNICIPAL-REVENUE-REFUNDS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - docs/uat-report-sprint15.md
  - docs/FINAL-UAT-GAP-REPORT.md
---

# CivitasOne UAT Case Catalogue

Companion to [UAT-TEST-PLAN.md](UAT-TEST-PLAN.md). Read the plan first for environments, personas, data policy and triage.

## How to read this catalogue

- **Every case is "To execute".** No case here records a pass. The Expected column describes the *required* behaviour taken from the user manual and requirements. It is not a claim that the build does this today.
- **R/W**: **R** = read only, may run on the pilot or the isolated stack. **W** = writes data, runs only on the isolated stack, never against the pilot database.
- **Known defect**: a case with a DEF id is **known-failing / must-verify-after-fix**. Run it, record what the build does, and expect a fail until the fix is deployed. Never mark it pass on the strength of a success message. DEF ids are in `docs/DEFECT-REMEDIATION-REPORT.md`. "(manual)" means the manual lists a limit but no DEF id is assigned.
- A case with a Known defect marked **Critical** (DEF-01, DEF-02, DEF-03) blocks any go-live that holds real citizen data or real money (plan exit criterion 4).
- Persona names refer to the roles in the plan, section 6. Distinct users are required where a case says "different officer".
- Seed data follows the plan's data policy: real-style names, amounts and codes.

Status for every row: **To execute**.

## Summary

| Domain | Cases | Cases with a known defect |
|---|---|---|
| Finance (FIN) | 12 | 2 |
| HR and Payroll (HR) | 11 | 5 |
| Procurement (PRO) | 9 | 5 |
| Establishment (EST) | 8 | 5 |
| Projects and Grants (PRJ) | 10 | 9 |
| Citizen and Helpdesk (CIT) | 9 | 3 |
| Municipal, revenue, refunds (MUN) | 13 | 10 |
| Works (WRK) | 8 | 3 |
| Visitors (VIS) | 10 | 5 |
| Contracts and Legal (CON) | 11 | 7 |
| Cross-cutting (XC) | 9 | 5 |
| **Total** | **110** | **59** |

---

## Finance (FIN)

Manual: chapter 02. Needs finance maker, checker and releaser (three different users).

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| FIN-01 | View finance dashboard and budget position | R | Budget loaded for the current year with heads such as Salaries, Office Expenses, Repairs | 1) Sign in as finance checker. 2) Open Finance dashboard. 3) Open Budget and pick a head. | Dashboard counts load; budget screen shows allocation, committed, spent and balance for the head; numbers agree with the head's detail | none | To execute |
| FIN-02 | Create and change a budget allocation | W | Open financial year; maker role | 1) Create allocation of 18,50,000.00 to a head. 2) Edit to 20,00,000.00. 3) Open audit view. | Allocation saved and shown; change recorded with user and time in the audit trail | none | To execute |
| FIN-03 | Re-appropriate between heads | W | Two heads with balance | 1) Move 2,50,000.00 from head A to head B. 2) Check both balances. | A decreases and B increases by the same amount; transfer is traceable; cannot move more than A's balance | none | To execute |
| FIN-04 | Create, approve and reject a sanction | W | Maker and a different approver | 1) Maker creates a sanction. 2) Approver approves. 3) Create a second and reject it with reason. 4) Maker tries to approve own sanction. | Approved sanction available to bills; rejected one is not; maker cannot approve own item and sees a message saying so | none | To execute |
| FIN-05 | Lodge a bill (with PO and GRN references) | W | Vendor, head with budget, open month, sanction with balance | 1) Maker selects New Bill, enters vendor invoice number, head, DDO, gross 4,72,500.00, date, PO and GRN references. 2) Review and submit. | "Bill submitted for pre-audit"; bill listed with status; 3-way match is evaluated against PO and GRN | none | To execute |
| FIN-06 | Bill refused for budget, sanction or closed period | W | Head with insufficient balance; closed month | 1) Lodge a bill larger than the balance. 2) Lodge a bill dated in a closed month. | Each is refused with a clear reason; no bill record is created | none | To execute |
| FIN-07 | Duplicate vendor bill number | W | An existing bill for vendor V with number 2026/INV/0412 | 1) Lodge another bill, same vendor, same number. | Required: the duplicate is refused. The manual states this guard is off unless a flag is set, so record whether the flag is on in the environment | DEF-48 | To execute |
| FIN-08 | Pass a bill in two stages, then reject another | W | Bills lodged by maker; accounts officer and finance admin | 1) Section stage pass. 2) Accounts stage pass. 3) Try to pass own lodged bill. 4) Reject a different bill with reason. 5) Try to reject a paid bill. | Two separate approvals required; lodger cannot pass own bill; rejected bill carries reason; paid bill cannot be rejected | none | To execute |
| FIN-09 | Release a payment (maker-checker-releaser) | W | Passed bill; releaser is neither lodger nor passer | 1) Releaser opens New Payment. 2) Confirm the bill list excludes bills they created or passed. 3) Choose DDO, mode, authorising reason of 10 to 500 characters. 4) Release. | Full net amount only; payment created; bill becomes paid; record shows who lodged, passed and released; a payment cannot be undone | none | To execute |
| FIN-10 | Post and reverse a manual journal; view ledger | W | Two accounts; open period | 1) Post a balanced journal for 35,000.00. 2) Try an unbalanced one. 3) Reverse the first. | Balanced journal posts; unbalanced refused; reversal creates an opposite entry and keeps the original visible | none | To execute |
| FIN-11 | Advance and utilisation certificate | W | Employee or grantee; sanctioned head | 1) Issue an advance of 1,00,000.00. 2) Submit a UC for part. 3) Check balance. | Advance recorded; UC reduces outstanding; remaining balance correct | none | To execute |
| FIN-12 | Treasury (PFMS) and statutory figures are visibly provisional | R | Treasury screen reachable | 1) Open treasury advice or salary bill. 2) Open GST and TDS rates. | Treasury references begin "SANDBOX" and are not presented as real; statutory rates are flagged as awaiting chartered-accountant verification. Record that a user is not misled into quoting them. Calculation accuracy is checked by a domain expert against supplied figures | DEF-88, DEF-39 | To execute |

## HR and Payroll (HR)

Manual: chapter 03. Payroll needs three different users (creator, approver, disburser).

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| HR-01 | Employee directory search and profile | R | Seeded employees across departments | 1) Open directory. 2) Search by name and by employee code. 3) Open a profile. | Matching employees found; profile shows department, designation, posting; a role without access cannot see restricted fields | none | To execute |
| HR-02 | View a service book | R | Employee with entries | 1) Open employee's service book. 2) Look for edit or attest controls. | Entries listed in order; screen is read-only; correction path is through HR (manual) | (manual) | To execute |
| HR-03 | Apply for leave and approve | W | Employee with balance; reporting officer | 1) Employee applies for 3 days casual leave. 2) Check balance preview. 3) Approver approves. 4) Re-check balance. | Balance reduces by the days approved; employee notified; leave visible in attendance | none | To execute |
| HR-04 | Reject leave and insufficient balance | W | Employee with 1 day balance | 1) Apply for 5 days. 2) Approver rejects another with reason. | Over-balance request is refused or flagged as the manual describes; rejection reason shown to employee | none | To execute |
| HR-05 | Attendance check-in and regularisation | W | Employee on mobile or web | 1) Check in. 2) Request regularisation for a missed day. 3) Approver decides. | Check-in time stored; regularisation follows approval; record appears in the month | none | To execute |
| HR-06 | Create a payroll run | W | Pay structures, attendance and leave for the month; employees with PAN, bank and IFSC | 1) Creator creates the run for the month. 2) Try to create a second for the same month. 3) Review flagged employees. | One slip per eligible employee; unpaid leave reduces pay; duplicate month shows the double-payment warning; employees missing PAN or bank details are flagged | none | To execute |
| HR-07 | Pay figures against a domain-expert worked example | W | Run from HR-06; expert supplies expected gross, deductions and net for 5 employees | 1) Compare slips to the expert's figures. 2) Check increments by pay matrix. | Mechanics (attendance, LOP, PF, tax) match the expert's figures. The pay matrix is a stand-in, not the official 7th CPC table, so fixed amounts must be keyed by hand and checked | DEF-90 | To execute |
| HR-08 | Approve then disburse a run (separation of duties) | W | Run in review | 1) Creator tries to approve own run. 2) Different officer approves. 3) Approver tries to disburse. 4) Third officer disburses. 5) Try to change or disburse again. | Creator and approver are blocked from the next step; disburse is final; run cannot be changed or repeated | none | To execute |
| HR-09 | Payslip, bank file and ledger posting | W | Disbursed run | 1) Employee opens My payslips. 2) Payroll officer generates NEFT and NACH files. 3) Check the finance ledger for the payroll posting. | Employee sees only own slips; file formats download; payroll posting reaches finance (cross-service event, needs a working queue) | DEF-51 (paid state not reachable) | To execute |
| HR-10 | Transfer or promotion and downstream effect | W | Employee; approver | 1) Raise and approve a transfer. 2) Check pay setup and DDO afterwards. | Transfer recorded. Required: pay setup and DDO follow. The manual says they do not change automatically, so record whether they did | DEF-74 | To execute |
| HR-11 | Separation, full and final, and gratuity consistency | W | Employee with 12 years service | 1) Start separation. 2) Compute gratuity via payroll route, HR F&F route and establishment route. | Required: one gratuity figure for the same person. Record each route's figure | DEF-72 | To execute |

## Procurement (PRO)

Manual: chapter 04.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| PRO-01 | Create and approve an indent | W | Indenting officer; approving officer | 1) Create indent with items and estimated cost. 2) Approve as a different officer. | Indent moves to approved; requester cannot approve own indent | none | To execute |
| PRO-02 | Register a vendor; blacklist and debar | W | Procurement admin | 1) Register vendor with PAN and GSTIN format values. 2) Blacklist with reason. 3) Try to include the vendor in a new tender. | Vendor saved; blacklisted vendor cannot be selected or is clearly flagged | none | To execute |
| PRO-03 | Create, publish and evaluate a tender | W | Approved indent | 1) Create and publish tender. 2) Enter bids from three vendors. 3) Evaluate. | Tender published; bids recorded; evaluation ranks bids. EMD is not checked at bid entry (manual); record that the user is warned to verify it | (manual) | To execute |
| PRO-04 | Tender value approval tiers | W | Tender above a threshold value | 1) Award a high-value tender with the lowest authority user. | Required: higher value needs a higher authority. The manual says tiers are not enforced; record whether the system blocks | DEF-91 | To execute |
| PRO-05 | Award creates a linked contract | W | Evaluated tender | 1) Award. 2) Look for a contract record in Contracts. | Required: award creates or links a contract. Manual says award goes straight to a PO | DEF-91 | To execute |
| PRO-06 | Create PO; amend; dispatch | W | Awarded vendor | 1) Create PO. 2) Amend a line. 3) Print and dispatch. | PO numbered, values correct, amendment audited | none | To execute |
| PRO-07 | High-value PO needs legal clearance | W | PO above the legal-review threshold with no legal clearance | 1) Try to issue the PO. | Required: issue is blocked until legal clearance is cleared. Manual says there is no check | DEF-32 | To execute |
| PRO-08 | GRN: receive, inspect, accept and reject | W | Dispatched PO | 1) Record a partial receipt. 2) Inspect and accept 80 units, reject 20. | Accepted quantity updates stock; rejected quantity not stocked; PO balance correct | none | To execute |
| PRO-09 | GRN accepted reaches finance and stock once | W | Accepted GRN; queue carries events | 1) Check finance for the bill entry. 2) Check stock ledger and inventory ledger for the receipt. | One finance entry and one stock receipt, not two | DEF-09 (possible double post) | To execute |

## Establishment (EST)

Manual: chapter 06.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| EST-01 | Create an eOffice file, note and send for approval | W | Section officer and approving officer | 1) Create file with subject and category. 2) Add a note. 3) Send to approver. 4) Approver signs the note. | File numbered; note history kept; approval records who and when | none | To execute |
| EST-02 | Forward, return and close a file | W | File with notes | 1) Forward to another officer. 2) Return with remarks. 3) Close. | Movement register shows each hop; closed file is read-only | none | To execute |
| EST-03 | Overdue file indication | R | File older than 15 days | 1) Open file list for overdue. | Overdue count appears. Due date counts calendar days; no alert is sent (manual) | (manual) | To execute |
| EST-04 | DAK receipt and dispatch | W | DAK clerk | 1) Register an inward letter. 2) Assign. 3) Register an outward dispatch. | Entries numbered and traceable | none | To execute |
| EST-05 | Charge handover limited to own division | W | Division admin A; officer in division B | 1) As admin of A, move an officer's file in B. | Required: refused. Manual says any division admin can move any file | DEF-85 | To execute |
| EST-06 | Meeting: schedule, agenda, minutes, action items | W | Organiser and attendees | 1) Schedule meeting with venue. 2) Add agenda. 3) Record minutes. 4) Assign action items. | Meeting and action items saved; attendees notified. Video link and PIN are placeholders and must not be presented as working | DEF-82 | To execute |
| EST-07 | Electronic signature on a note | W | Note awaiting signature | 1) Use sign on note. 2) Inspect the signed artefact. | Sign records who and when. Required for a legal signature: a valid DSC or Aadhaar artefact. Record that none is produced | DEF-78 | To execute |
| EST-08 | RTI overdue alert | W | RTI application older than 30 days | 1) Leave an RTI past its response date. 2) Wait for the daily sweep. | Required: an overdue alert is raised. Manual says no alert exists | DEF-59 | To execute |

## Projects and Grants (PRJ)

Manual: chapter 05.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| PRJ-01 | Create project, tasks, milestones, team | W | Project manager | 1) Create project with budget. 2) Add tasks. 3) Complete a milestone. 4) Add a member. | Progress rolls up; milestone completion recorded | none | To execute |
| PRJ-02 | DPR review and illegal transition | W | DPR in draft | 1) Submit and review DPR. 2) Attempt an illegal state change. | Legal transition works; illegal one is refused with a message, not silently dropped | DEF-56 | To execute |
| PRJ-03 | Project fund release needs separate approval | W | Project with allocation | 1) Create a fund release. 2) Check its initial status. 3) Approve by a different officer. | Required: created pending, approved separately. Manual says it is created already approved | DEF-28 | To execute |
| PRJ-04 | Fund release rejected: user is told | W | Release the system will refuse (over allocation) | 1) Submit it. 2) Read the screen message and the list. | Required: refusal shown to user. Manual warns the screen may show success while the list does not | DEF-56 | To execute |
| PRJ-05 | Set up a grant scheme with window and limit | W | Grants officer | 1) Create scheme with dates and a per-application cap. 2) Save an application outside the window by another route. | Required: window and cap enforced | DEF-27 | To execute |
| PRJ-06 | Apply, review and sanction a grant | W | Scheme open; sanctioning authority | 1) Apply for 12,00,000.00. 2) Sanction 15,00,000.00. | Required: approved amount cannot exceed requested or scheme limit. Manual says no check | DEF-27 | To execute |
| PRJ-07 | Schedule and release instalments | W | Sanctioned grant | 1) Schedule two instalments. 2) Release by DBT, cheque and RTGS. | Release recorded with a bank reference. Manual says a system-generated id is stored; "Released" is only an instruction. Record what is shown | DEF-26 | To execute |
| PRJ-08 | Grant release posts to finance by fund | W | Released instalment; queue carries events | 1) Look in finance ledger for the grant posting and fund id. | Required: posted with fund id | DEF-26 | To execute |
| PRJ-09 | Submit and verify a UC | W | Released instalment | 1) Grantee submits UC. 2) Grants officer verifies. 3) Submit a UC that the system should refuse. | Verified UC reconciles with finance; refused UC is surfaced to the user | DEF-56 | To execute |
| PRJ-10 | Suspend and close a grant or scheme | W | Active grant | 1) Look for suspend and closure steps. | Required: suspend and close exist with final certificate and unspent refund. Manual says they do not | DEF-52 | To execute |

## Citizen and Helpdesk (CIT)

Manual: chapter 07.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| CIT-01 | Register and work a grievance (CRM) | W | CRM officer | 1) Register grievance with category and due date. 2) Assign. 3) Update status. 4) Close with resolution. | Status history kept; due date shown; citizen contact stored | none | To execute |
| CIT-02 | Grievance filed in citizen area escalates | W | Citizen portal on; a grievance older than 7 days | 1) File grievance. 2) Age past 7 days. | Escalates automatically at 7 days; routing follows department keywords | none | To execute |
| CIT-03 | One system of record for grievances and RTI | R | Same case logged in CRM and citizen area | 1) Compare statuses across screens. | Required: one register, one status vocabulary. Manual says several registers exist with different status names | DEF-73 | To execute |
| CIT-04 | Log a service request and work it | W | CRM officer | 1) Log. 2) Assign. 3) Resolve. | Lifecycle completes with audit | none | To execute |
| CIT-05 | RTI: log, respond, forward, appeal | W | RTI officer | 1) Log RTI. 2) Forward to another PIO. 3) Respond. 4) Record first and second appeal. | 30-day date shown; appeal levels recorded; second appeal available for RTI | none | To execute |
| CIT-06 | RTI overdue alert | W | RTI past 30 days | 1) Check Overdue count and notifications. | Count shown. Required: alert raised | DEF-59 | To execute |
| CIT-07 | Helpdesk ticket create, assign, resolve | W | Helpdesk agent | 1) Create ticket via New Ticket. 2) Assign. 3) Add comments. 4) Resolve. | Ticket timeline complete | none | To execute |
| CIT-08 | SLA breach notification | W | Ticket with short SLA; queue carries events | 1) Let SLA lapse. 2) Check notification. | Notification sent and audited | none | To execute |
| CIT-09 | Case registry events from helpdesk and citizen requests | W | Queue carries events | 1) Create a helpdesk ticket and a citizen request. 2) Check the workflow case registry. | Required: cases appear in the registry. Manual-reported emitters are missing | DEF-33 | To execute |

## Municipal services, revenue and refunds (MUN)

Manual: chapter 19. Needs revenue officer plus a different approving officer. **Do not treat "paid" as proof of money received** in these cases until DEF-02 is fixed.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| MUN-01 | Find and process a trade licence application | W | Application received | 1) Find application. 2) Start inspection. 3) Decide. | Status and decision recorded; applicant notified | none | To execute |
| MUN-02 | Pay a municipal fee with a made-up reference | W | Application with fee due | 1) Record fee payment with a typed reference that matches no transaction. | Required: refused or pending confirmation. Manual says it is accepted and the fee shows paid | DEF-02 (Critical) | To execute |
| MUN-03 | BBPS pay bill | W | Bill fetched on the BBPS screen | 1) Pay bill with a typed reference. | Required: confirmation from the gateway. Manual says the typed reference is saved. BBPS is not connected to the live network | DEF-02 (Critical) | To execute |
| MUN-04 | Street vendor registration and licence | W | Vendor applicant; licensing officer | 1) Register vendor. 2) Committee review. 3) Pay fee with a made-up transaction id. 4) Issue licence. | Required: licence only after confirmed payment; registration fee marked paid; challan uses licence fee schedule | DEF-03 (Critical) | To execute |
| MUN-05 | Vendor licence renewal and expiry | W | Issued licence | 1) Renew. 2) Check validity date. | Required: validity extends. Manual-reported defect: renewal does not extend and expiry is never set | DEF-57 | To execute |
| MUN-06 | Vendor Aadhaar masking and ownership | R | Registrations with Aadhaar; a vendor user and an officer | 1) Open list and detail as officer. 2) As vendor, list others' registrations. | Required: Aadhaar masked; a vendor sees only own records | DEF-10, DEF-21 | To execute |
| MUN-07 | Assessee, assessment and bill | W | Revenue officer | 1) Register assessee. 2) Raise assessment of 8,500.50. 3) Generate bill. | Demand and bill agree to the paisa | none | To execute |
| MUN-08 | Demand posts to finance | W | Raised demand; queue carries events | 1) Check finance for a receivable entry. | Required: demand, adjustment, write-off and waiver are booked | DEF-25 | To execute |
| MUN-09 | Receipt, instalment plan | W | Bill | 1) Record receipt. 2) Set up instalment plan. 3) Second officer approves. | Receipt reduces demand; plan approved by a different officer | DEF-02 (receipt reference check) | To execute |
| MUN-10 | Waiver and write-off with second officer | W | Arrears | 1) Raise waiver. 2) Try to approve as same user. 3) Approve as second officer. 4) Same for write-off. | Same user blocked; second officer approves; both audited | none | To execute |
| MUN-11 | Refund a revenue receipt | W | Receipt of 12,000.00; refund approver | 1) Raise refund for 12,000.00. 2) Approve. 3) Record payout. | Refund follows maker-checker; payout recorded with bank reference | DEF-08 | To execute |
| MUN-12 | Refund validation and duplicate guard | W | Same receipt | 1) Raise refund for 15,000.00 against a 12,000.00 receipt. 2) Raise a second refund for the same receipt. | Required: both refused. Manual says typed values are not checked and duplicates are allowed | DEF-15 | To execute |
| MUN-13 | Refund separation of duties, ledger posting, reversal | W | Refund approver user who also holds disburse rights | 1) Same user approves, disburses and reconciles. 2) Check ledger. 3) Try to reverse a completed refund. | Required: three different people; payout posted to ledger; reversal exists. Manual says none of these hold | DEF-08, DEF-24, DEF-83 | To execute |

## Works (WRK)

Manual: chapter 13.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| WRK-01 | Create a work and record AA and TS | W | Works engineer; approving officer | 1) Create work for a road resurfacing estimated at 48,00,000.00. 2) Record administrative approval. 3) Record technical sanction. | Both recorded with authority and date | none | To execute |
| WRK-02 | Build a BoQ and recapitulation | W | Sanctioned work | 1) Add BoQ items. 2) View recapitulation. | Totals agree line to total | none | To execute |
| WRK-03 | Pre-tender, quotations, award | W | BoQ | 1) Create pre-tender. 2) Add quotations. 3) Award. | Award recorded; no full tender notice or value-based approval tier (manual); EMD and performance guarantee handled outside | DEF-91 | To execute |
| WRK-04 | Award links to a contract | W | Awarded work | 1) Look in Contracts for the award. | Required: linked contract. Manual says award is not linked | DEF-91 | To execute |
| WRK-05 | Progress, photos, issues | W | Awarded work | 1) Record monthly progress. 2) Add geo-tagged photos. 3) Raise and close an issue. | Records saved; photos show location and date | none | To execute |
| WRK-06 | Measurement book and measurements | W | MB issued | 1) Issue MB. 2) Record measurement. 3) Finalise MB. | Finalised MB is locked; the quantity is the entered figure | none | To execute |
| WRK-07 | Running bill, deductions and hand-over to Finance | W | Finalised MB | 1) Raise bill. 2) Try a bill that should be refused. 3) Finalise and hand over to Finance. | Refusal reasons shown; Finance receives the bill and no payment is made in Works | none | To execute |
| WRK-08 | Contractor contact data exposure | R | Contractor with phone and email | 1) Open contractor as a read-only role. | Required: contact data masked for unauthorised read roles. Manual says it is visible to all | DEF-40 | To execute |

## Visitors (VIS)

Manual: chapter 16. The Guard Console needs the security administrator or gate terminal permission.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| VIS-01 | Host raises a visit request | W | Host officer | 1) Raise request with visitor name, phone, purpose, time. | Request appears for host approval; blacklisted visitor cannot be registered | none | To execute |
| VIS-02 | Host approves or rejects own visits only | W | Two hosts | 1) Host A approves a visit naming A. 2) Host A tries to approve host B's visit. | Own visit approved; other host's visit blocked | none | To execute |
| VIS-03 | Guard check-in and check-out | W | Guard terminal user | 1) Check in an approved visitor. 2) See who is inside. 3) Check out. | Status and times correct; expected and inside lists accurate | none | To execute |
| VIS-04 | VIP and blacklist maker-checker | W | Protocol officer; two security admins | 1) Mark VIP as plain employee. 2) Mark as protocol officer. 3) Add blacklist entry and approve by the same person, then by another. | VIP only by protocol or security admin; blacklist needs two different people | none | To execute |
| VIS-05 | Erasure by phone number | W | Visitor record with a known phone; DPDP erasure request | 1) Submit erasure by phone. 2) Check records marked. 3) Check the visitor SMS. | Required: the visitor's records are marked for erasure, and the confirmation SMS is sent only when records were affected. Manual says nothing is matched yet an "accepted" SMS is sent | DEF-01 (Critical) | To execute |
| VIS-06 | Erasure completes across all stores | W | After VIS-05 fix | 1) Complete erasure. 2) Inspect visits, consent log, badge payload and photo reference. | Required: no readable personal data remains | DEF-13, DEF-42 | To execute |
| VIS-07 | Biometric photo removed 24 hours after check-out | W | Visit with photo; clock control on the isolated stack | 1) Check out. 2) Advance 24 hours. 3) Look for the photo. | Required: photo deleted. Manual says there is no such worker | DEF-22 | To execute |
| VIS-08 | Consent record holds no raw phone | R | Consent log rows | 1) Inspect as the security lead. | Required: no cleartext phone in the consent log | DEF-13 | To execute |
| VIS-09 | Evacuation roster | W | Visitors inside; evacuation initiated | 1) Run roster. 2) Check printout and cache expiry. | Roster lists everyone inside; personal details are protected and expire | DEF-42 | To execute |
| VIS-10 | Visitor policy and retention config | W | Office administrator | 1) Change retention days. 2) Check that a non-admin cannot. | Admin only; change audited | none | To execute |

## Contracts and Legal (CON)

Manual: chapter 17.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| CON-01 | Create a draft contract and find it | W | Contract owner; vendor | 1) Create draft for 22,00,000.00. 2) Search by number and vendor. | Draft saved; found by search | none | To execute |
| CON-02 | Send for approval, approve, activate | W | Draft; approver | 1) Send. 2) Approve. 3) Activate. | Status moves in order; approver is not the creator | none | To execute |
| CON-03 | Approval-level matrix enforced | W | High-value contract; approver below the band | 1) Approve as the junior approver. | Required: refused. Manual says any administrator can approve any value | DEF-36 | To execute |
| CON-04 | Amend active contract needs second approval | W | Active contract | 1) Same user changes value and end date. | Required: second approver and cumulative-change check. Manual says no | DEF-36 | To execute |
| CON-05 | Contract expiry and obligation reminders | W | Contract past end date; obligations due in 30, 14 and 7 days | 1) Wait for the daily sweep. | Required: contract moves to expired; reminders sent. Manual says neither occurs | DEF-53 | To execute |
| CON-06 | Milestone completion and delay penalty | W | Contract with milestones | 1) Complete one on time and one late. | Late one shows the penalty; payment is raised manually in Finance | DEF-75, DEF-53 | To execute |
| CON-07 | Performance bond lifecycle | W | Contract | 1) Register a bond. 2) Release, claim and forfeit different bonds. | Each transition recorded with reason | none | To execute |
| CON-08 | Register a legal case, brief counsel, hearing, order | W | Legal officer | 1) Register case, mark privileged. 2) Brief counsel. 3) Record affidavit. 4) Record order. | Case history complete; privileged case visible only to permitted roles | none | To execute |
| CON-09 | Limitation alerts at 30, 15 and 7 days | W | Case with a filing deadline in 45 days | 1) Check scheduled reminders. | Required: reminders at 30, 15 and 7 days before. Manual says all queued at creation | DEF-58 | To execute |
| CON-10 | Legal clearance gate for contracts and POs | W | Contract or PO needing review | 1) Clear the review in Legal. 2) Check Contracts and Procurement react. 3) Test without clearance. | Required: activation and issue wait for clearance | DEF-32 | To execute |
| CON-11 | Legal and Court record link | W | Same case in both | 1) Create in Legal. 2) Look in Court registry. | Linked. Manual says entered twice. Events must align | DEF-16 | To execute |

## Cross-cutting (XC)

Manual: chapters 01, 10, 14.

| ID | Scenario | R/W | Preconditions | Steps | Expected result | Known defect | Status |
|---|---|---|---|---|---|---|---|
| XC-01 | First login, tour and setup wizard | W | New tenant admin | 1) Sign in. 2) Complete tour. 3) Complete the 8-step wizard. | Each step saves; modules chosen appear in the menu | none | To execute |
| XC-02 | Approvals inbox and delegation | W | Pending items; approver going on leave | 1) Open pending approvals. 2) Decide one. 3) Delegate to another officer. | Item decided and audited; delegate sees the items | none | To execute |
| XC-03 | Workflow reject propagates to the owning record | W | Payroll run and asset disposal each in workflow | 1) Reject each. | Required: owning record is rejected. Manual-reported: instance rejects but record unchanged | DEF-31 | To execute |
| XC-04 | Approval authority limit enforced | W | Task over the approver's limit | 1) Try to complete as the under-limit approver. | Required: refused | DEF-35 | To execute |
| XC-05 | Notifications: send, deliver, frequency cap | W | Notification admin; email on the stub provider | 1) Send a notification. 2) Check delivery status. 3) Send many to one contact. | Required: "delivered" only when delivered; caps apply. Stub reports delivered | DEF-18, DEF-77 | To execute |
| XC-06 | Tenant isolation | W | Two tenants with data | 1) As tenant 1, request tenant 2's record by id. 2) Send a forged tenant header. | Not found or forbidden; no data leaks; module gating does not follow a client header | DEF-05, DEF-67 | To execute |
| XC-07 | Browser and device matrix | R | Build on the isolated stack | 1) Run the top 10 journeys on Chrome, Firefox, WebKit, tablet and mobile in portrait and landscape. | Layout usable, controls reachable, no horizontal scroll loss, focus order logical. Mock-fixture Playwright does not count | none | To execute |
| XC-08 | Accessibility: keyboard and screen reader | R | Top journeys | 1) Complete the journeys by keyboard only. 2) Run a screen reader pass. | WCAG 2.2 AA behaviour on each screen: focus visible, labels, error messages announced | none | To execute |
| XC-09 | Tenant admin cannot grant own modules; audit trail integrity | W | Tenant admin; audit viewer | 1) Patch config to add a module and flag. 2) Check audit record. 3) Check chain verification. | Required: refused; config change audited; the chain is verified by a job or endpoint | DEF-20, DEF-55, DEF-06 | To execute |

---

## Counting note

Counts in the summary were set from the rows above at the time of writing. Re-count when rows are added.

## What this catalogue does not cover

Stock and assets, small business, mobile app, inspection, documents and knowledge, analytics, engagement platform and AI features. Several of those have known false-success defects (DEF-62 to DEF-66, DEF-79 to DEF-81). Add a later catalogue before any acceptance of those modules.
