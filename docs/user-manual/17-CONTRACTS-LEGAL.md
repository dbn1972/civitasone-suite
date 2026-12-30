---
title: "Chapter 17: Contracts and Legal"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/contracts/FRS.md
  - docs/specs/legal/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/contracts/page.tsx
  - apps/web/src/app/(app)/contracts/new/NewContractForm.tsx
  - apps/web/src/app/(app)/contracts/[id]/page.tsx
  - apps/web/src/app/(app)/contracts/[id]/ContractLifecycleActions.tsx
  - apps/web/src/app/(app)/legal/page.tsx
  - apps/web/src/app/(app)/legal/cases/new/CreateCaseForm.tsx
  - apps/web/src/app/(app)/legal/cases/[id]/CaseActions.tsx
  - apps/web/src/app/(app)/court/page.tsx
  - apps/web/src/messages/en.json
---

# Chapter 17: Contracts and Legal

> Keep track of the contracts your office has signed, and manage court cases, hearings, notices and legal opinions in one place.

---

## Who uses these screens

| Module | Who uses it | What it is for |
|--------|-------------|----------------|
| **Contracts** | Procurement and finance officers who raise and approve contracts; officers who watch deadlines | A register of service, supply and maintenance contracts with their milestones, guarantees and duties |
| **Legal** | The legal cell, the head of legal, and auditors (read-only) | A register of court cases, hearings, court orders, legal notices and legal opinions |
| **Court** (registry console) | Court registry staff such as registrars and judges, where your tenant runs a court | The court's own case registry, daily cause list and order issue. Most offices do not use this |

## Before you start

- You need an officer with the right permission for each task. If a button is missing, you do not have that permission. Ask your administrator (see Chapter 10).
- **Contracts:** procurement and finance administrators can create, approve, activate, close and terminate contracts. Procurement officers and auditors can only read them.
- **Legal:** legal officers and the head of legal can register and update cases. Auditors can read cases but cannot change anything. Finance staff cannot open the Legal module.
- **Separation of duties:** you cannot approve or terminate a contract that you created yourself. A different officer must do it.
- If the **Contracts** or **Legal** entry does not appear in the sidebar, your office has not switched that module on.

---

# Part A: Contracts

## The Contracts home page

### What you'll see

Open **Contracts** in the sidebar. The home page shows two links, **Contracts** (the register) and **New Contract**. Above them are four counters:

- **Expiring in 30 days**, **Expiring in 60 days** and **Expiring in 90 days**: active contracts that end within that time.
- **Expired (open)**: contracts past their end date that are not yet closed or terminated.

If a counter shows a dash, the figure could not be loaded. A dash does not mean zero. Refresh the page.

`[Screenshot: Contracts home with four expiry counters]`

---

## Register a new contract

### Create a draft contract

1. Open **Contracts → New Contract**.
2. Enter the **Contract No** (for example, the number on the signed agreement). It must be new. Your office cannot have two contracts with the same number.
3. Enter the **Title**.
4. Pick the **Vendor** from the list. Type part of the name to search.
5. Enter the **Start Date** and the **Expiry Date**. The expiry date cannot be earlier than the start date.
6. Enter the **Value (₹)**.
7. Select **Create Contract**.

You will see a message that your request was received. The contract appears in the register shortly, with the status **Draft**. A draft is not yet in force.

### Find a contract

1. Open **Contracts → Contracts**.
2. The table lists each contract with its **Title**, **Vendor**, **Contract No.**, **Expires**, **Value**, purchase order link and **Status**.
3. A contract ending soon shows an **Expiring soon** tag.
4. Select a title to open the contract.

Statuses you will meet: Draft, Pending approval, Approved, Active, Closed and Terminated. Closed and Terminated are final; nothing can be changed afterwards.

---

## Approve and activate a contract

A contract goes through these steps in order:

**Draft → Pending approval → Approved → Active → Closed**

At any point before it is closed, it can also be **Terminated** (ended early).

### Send a contract for approval

1. Open the contract from **Contracts → Contracts**.
2. At the bottom of the page, use the eOffice note panel to raise the proposal note. Choose the officer to forward it to, the classification (Public, Confidential, Secret or Top secret), and write the **Proposal note**.
3. Submit the note. The contract moves to **Pending approval** and the note goes through the usual file-noting route in eOffice (see Chapter 6).
4. When the approving officer decides on the note, the contract status follows: approved moves it to **Approved**; rejected ends it as **Terminated**; "returned" keeps it as it is for you to revise.

### Approve a contract directly (for approving officers)

1. Open the contract.
2. In the **Contract approval and status** panel, select **Approve contract**.
3. Confirm with **Yes, approve**. You can add an optional note.
4. The status changes to **Approved** in a moment.

If you created this contract, the panel says: "You created this contract, so a different officer must approve or terminate it." Ask a colleague to approve it.

### Activate a contract

1. Open an approved contract.
2. Select **Activate contract**, then **Yes, activate**.
3. The contract comes into force. Milestones, guarantees and amendments apply from now on.

### Close a contract

1. Open an active contract once all obligations are met.
2. Select **Close contract**, then **Yes, close**.
3. A closed contract cannot be reopened.

### End a contract early (terminate)

1. Open the contract. You must not be the officer who created it.
2. Select **Terminate contract**.
3. Enter the **Reason for termination** (5 to 500 characters).
4. Select **Yes, terminate**. This cannot be undone.

A terminated contract counts against the vendor's record in procurement.

---

## Milestones and delay penalties

Open a contract and look at the **Milestones** section. Each milestone shows a title, due date and status. An **Overdue** tag appears when the date has passed without completion.

### Mark a milestone complete

1. In the **Milestones** section, find the milestone.
2. Select **Complete** and confirm.
3. A short message says the request was received. The status updates shortly.
4. The full milestone amount becomes payable with no penalty.

### Mark a milestone as delivered late

1. Select **Mark late** against the milestone and confirm.
2. The system works out the delay in weeks and applies the delay penalty. Unless the contract says otherwise, the penalty is 0.5 per cent of the milestone amount for each week of delay, up to a limit of 10 per cent. ⚠ ASSUMPTION — verify the default rate your office uses.
3. The amount payable after the penalty is stored on the milestone.

Milestones cannot be changed once the contract is closed or terminated.

---

## Performance bonds and bank guarantees

In the **Performance bonds** section of a contract you can record the security the vendor has given.

### Register a bond

1. Open the contract and find **Performance bonds**.
2. Choose the type: **Performance bond**, **Bank guarantee** or **Security deposit**.
3. Enter the reference number (for example, the bank guarantee number), the amount in rupees, the issuer, and the dates from which and until which it is valid.
4. Select **Register bond**. The reference number is required.

### Release, claim or forfeit a bond

1. Against a held bond, select **Release**, **Claim** or **Forfeit**.
2. Confirm. A bond can move only once; after that it is final.

---

## Obligations (duties to track)

An obligation is something that must happen by a date, such as "Submit progress report". Open the contract and find **Obligations**.

### Add an obligation

1. Select **Add obligation**.
2. Enter the **Title** and the **Due date**. Choose the **Owner**, the officer responsible. A description is optional.
3. Save it. It starts as Pending.

Select **Mark complete** against an obligation when it is done. You can also start it to show it is **In progress**. You cannot add or change obligations on a closed or terminated contract.

---

# Part B: Legal

## The Legal home page

Open **Legal** in the sidebar. You will see these links (some show only to legal officers):

- **Dashboard**: active cases, hearings this week, orders to comply with.
- **Cases List**: all cases across courts, tribunals and arbitration.
- **New Case**: register a court case.
- **Hearings**: upcoming and past hearings.
- **Court Orders**: orders that your office must comply with.
- **Legal Notices**: notices sent and received, with responses.
- **Legal Opinions**: in-house and external opinions.

`[Screenshot: Legal home with the seven links]`

---

## Register a legal case

1. Open **Legal → New Case** (or **+ New Case** on the Cases List).
2. Enter the **Case number**. It must be new for your office.
3. Enter the case type, **Title**, **Petitioner**, **Respondent** and **Subject**.
4. Pick the **court or tribunal** from the list, grouped as Supreme Court, High Courts, District and subordinate courts, and Tribunals and commissions. If it is not listed, choose **Other (not in the list)** and type the name. A court typed in this way is saved as typed and marked **Unverified**.
5. Enter the **Filing date**. It cannot be in the future.
6. Pick the owning **Department**.
7. Optionally pick the **Empanelled advocate**, or type a **Counsel reference** instead.
8. Add other officers who may open the case. You are added automatically.
9. Tick **Privileged / confidential case** if only the assigned officers and the head of legal should see it.
10. Select **Register case**.

If the case number is already registered, the screen says "Case number is already registered." The new case starts as **Pending**.

### Privileged cases

A privileged case is hidden from every officer who is not assigned to it, apart from the head of legal. Others cannot even see that the case exists. A **Privileged** tag appears on the case for those who can open it.

## Open a case and see its history

1. Open **Legal → Cases List** and select a case.
2. The page shows **Details** (court, petitioner, respondent, status, filing date, next hearing, counsel, department), the **Case diary** (date, stage, outcome and notes of each hearing), **Court orders**, and **Affidavit filings**.
3. A **Lifecycle** panel on the right shows the stage the case has reached. The stage is worked out from the case status.

### Brief counsel

1. On the case, select **Brief counsel**.
2. Enter the **Counsel name**, choose the **Counsel type** (Advocate, Senior advocate, Counsel or Law officer), write the **Briefing note**, and optionally set a **Brief by date**.
3. Submit. The brief is recorded against the case.

### Record an affidavit filing

1. On the case, select **Record affidavit filing**.
2. Enter the **Affidavit description** and the **Filing date**, then confirm.
3. To attach the file itself, use **Attach affidavit file**. You can upload PDF, JPG, PNG or TIFF files up to 20 MB. Each file is checked for viruses first. A file marked **Blocked (failed virus scan)** cannot be opened. Only the legal team can open affidavit files.

---

## Hearings

Open **Legal → Hearings**. You will see counters for hearings this week, tomorrow, preparation pending and courts, and a **Hearing schedule** table with the case, court, date, purpose and status (such as Scheduled or Adjourned). Select **Refresh** to reload it.

Reminders for upcoming hearings are sent automatically by the system to the people concerned.

The Legal hearings screen shows and tracks hearings. ⚠ ASSUMPTION — verify screen label: scheduling a new hearing or recording an adjournment is not offered as a button on this screen. See "Not yet available or limited" below.

---

## Record a court order

1. Open **Legal → Court Orders** and select **+ Record Order**.
2. Choose the **Case**.
3. Choose the **Order type**: Order, Judgment, Interim order, Stay or Direction.
4. Enter the **Order date** and a **Summary**.
5. If the court has directed your office to do something, write it in **Direction / compliance action**, choose the **Owning department**, tick that compliance is required, and set the **Comply by** date.
6. Select **Record order** and confirm. A recorded order cannot be undone.

The order then appears in the **Court Orders** list so the department can track compliance. Writing something in the Direction box marks compliance as required, even if you forget the tick.

---

## Legal notices

### Register a notice

1. Open **Legal → Legal Notices** and select **+ Register Notice**.
2. Enter the **Notice no.** (for example LN/2026/0142), the **Subject**, the **Party** and the **Direction** (Sent or Received).
3. Select **Register notice** and confirm.

The register shows counters for notices, open and responded.

### Record a response

1. In the **Notice register**, select **Respond** against an open notice.
2. Write the **Response**, then select **Record response**.
3. The notice becomes **Responded**. This cannot be undone. A notice can only be responded to while it is open.

---

## Legal opinions

### Seek an opinion

1. Open **Legal → Legal Opinions** and select **+ Seek Opinion**.
2. Enter a **Reference no** if you have one, and **Sought by**.
3. Under **Addressed to**, choose **Internal department** (and pick it) or **External party** (and type the name).
4. Enter the **Subject** and the **Question**.
5. Select to submit, then confirm with **Submit request**.

The opinions page shows counters for opinions, pending, average turnaround and issued. Open an opinion to see its number, subject, counsel and who sought it.

An opinion moves from Sought to Drafted to Issued. An opinion can also be sent through eOffice for approval. When the approving officer decides, it becomes Issued, or Rejected.

## Empanelled advocates

Open **Legal → Cases List → Advocates**. The list shows each advocate's name, Bar enrolment number and contact. Only the head of legal can add one: enter the name, the Bar enrolment number (for example D/1234/2011) and a phone or email, then select **Empanel advocate**. A Bar enrolment number can be used only once.

---

# Part C: Court registry console (only if your tenant runs a court)

Open **Court** in the sidebar. The console has five areas:

- **Cases & Registry**: browse the court's case registry and open a case.
- **Daily Cause List**: generate the day's list for a court and list cases onto it.
- **Hearings**: schedule hearings and record outcomes.
- **Orders**: draft orders and send them for approval and issue.
- **Admin Configuration**: case types, court types, hearing purposes and similar settings.

Two rules to remember. A court order is drafted by one person and approved by a different person; you cannot approve an order you drafted. And once an order is recorded in the registry it cannot be edited or deleted.

This console is separate from the Legal module. A case in Legal and a case in the Court registry are not linked automatically. See below.

---

## Common problems

| What you see | What it means | What to do |
|--------------|---------------|------------|
| "Case number is already registered" | Another case in your office already uses that number | Search the Cases List and open the existing case |
| "You cannot approve or terminate a contract you created" | Separation of duties | Ask another authorised officer to do it |
| "The contract is no longer in a state that allows this" | Someone else already changed the status | Refresh the page and check the current status |
| Contract number rejected as duplicate | Your office already has that contract number | Check the register; use the correct number |
| Expiry date rejected | The expiry date is earlier than the start date | Correct the dates |
| Contract creation fails with a purchase order message | The purchase order you quoted could not be found, or the procurement system could not be reached | Check the PO number with Procurement and try again later |
| "Court not in the list" | The court is not in the master list | Choose **Other** and type the name; it will be marked Unverified |
| Case does not appear in the list | It is privileged and you are not assigned to it | Ask the head of legal to add you |
| A dash instead of a number on a counter | The figure could not be loaded | Refresh. Do not treat it as zero |
| Affidavit file will not upload | Wrong type or over 20 MB | Use PDF, JPG, PNG or TIFF under 20 MB |
| Cannot add an advocate | Only the head of legal can | Ask the head of legal |
| Respond button missing on a notice | The notice is already responded | Nothing more to do |

## Not yet available or limited

Please do not rely on the following until they are completed. Where it matters, keep the manual check.

- **No automatic legal clearance for contracts or purchase orders.** Legal clearance can be recorded in the legal system, but high-value purchase orders and contract activation do not wait for it. Get legal clearance on paper or by eOffice note, and check it yourself before you activate a contract or approve a high-value PO.
- **Contract approval levels are advisory.** The approval-level bands (by contract value) are not enforced. Any authorised administrator can approve any value. Follow your office's delegation of powers yourself.
- **Contract changes after activation need no second approval.** The system does not stop the same person amending an active contract's value or end date. Your office should record who approved each change on the file.
- **Contracts do not expire automatically.** An active contract stays active after its end date until someone closes it. Use the **Expired (open)** counter to find these, and close them by hand. Obligation reminders (30, 14 and 7 days before) are not yet sent, and milestones are not marked overdue by the system. Renewing a contract does not extend the old record; register the renewed term as a new contract.
- **Electronic signing is not legally valid.** The contract signing route records who signed and when, but it does not produce a Digital Signature Certificate or Aadhaar signature. Do not treat a document as legally signed on this basis; sign with your usual legal method.
- **Milestone payments are manual.** Marking a milestone complete does not pay the vendor or post to the accounts. Raise the payment in Finance.
- **Not on screen yet:** rate contracts, the clause library and contract templates, redline versions, and the approval-level and signing-route set-up have no screens in the web application.
- **Limitation alerts may fire early.** Alerts for statutory filing deadlines are all queued when the deadline is entered, rather than 30, 15 and 7 days before it. Keep your own diary of limitation dates.
- **Hearings, case closure and contract review on screen.** The Legal screens let you view hearings but do not offer buttons to schedule or adjourn a hearing, to dispose of a case, or to create a legal review of a contract. ⚠ ASSUMPTION — verify with your administrator how your office records these.
- **Legal and Court are not linked.** A department's Legal case is not tied to the court registry's record of the same case. Enter the case reference in both places.
- **Online court look-up (e-Courts)** works only where your administrator has switched it on.

## Common Questions

**Q: I created a contract by mistake. Can I delete it?**
A: There is no delete. While it is still a Draft, another officer can terminate it with a reason.

**Q: Who can see a privileged case?**
A: Only the officers assigned to it and the head of legal.

**Q: The Legal module is missing for me.**
A: Your role may not include it. Finance staff, for example, cannot open Legal. Ask your administrator.

**Q: A hearing date changed. Where do I update it?**
A: The Legal hearing screen does not offer an adjourn button yet. Ask your administrator how your office records adjournments.

## Related chapters

[Chapter 4: Procurement](./04-PROCUREMENT.md) · [Chapter 6: Establishment](./06-ESTABLISHMENT.md) (eOffice) · [Chapter 7: Citizen Services](./07-CITIZEN-HELPDESK.md) (RTI) · [Chapter 10: Admin and Settings](./10-ADMIN-SETTINGS.md) · [Chapter 12: Glossary](./12-GLOSSARY.md)

---

*End of Chapter 17 — Next: [Chapter 18: Inspection](./18-INSPECTION.md)*
