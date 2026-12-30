---
title: "Chapter 13: Works and Billing"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/works/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/messages/en.json
  - apps/web/src/app/(app)/works/page.tsx
  - apps/web/src/app/(app)/works/proposals/page.tsx
  - apps/web/src/app/(app)/works/approvals/page.tsx
  - apps/web/src/app/(app)/works/boq/page.tsx
  - apps/web/src/app/(app)/works/tenders/page.tsx
  - apps/web/src/app/(app)/works/execution/page.tsx
  - apps/web/src/app/(app)/works/billing/page.tsx
  - apps/web/src/app/(app)/works/closure/page.tsx
  - apps/web/src/app/(app)/works/contractors/page.tsx
---

# Chapter 13: Works and Billing

> Take an engineering work (a road, a building, a drain) from the first proposal, through sanction and tendering, to site progress, measurement, contractor bills and closure.

---

## Who uses this chapter

Works and Billing is used by the engineering wing of your office. Typical users are:

- **Section Officer (SO)** and **Sub-Divisional Officer (SDO)** who prepare proposals, bills of quantities and measurements.
- **Estimator** who prepares the bill of quantities and checks measurement books.
- **Divisional Accounts Officer (DAO)** and **Divisional Officer (DO)** who finalise proposals, awards and bills, and close works.
- **Auditor** who checks bills before the accounts officers.
- A works clerk (works operator) who enters data on behalf of these officers.
- Anyone with view-only access, who can read the lists but cannot change anything.

## Before you start

- Open **Works & Billing** from the sidebar. The first screen shows the figures (Total Works, Active, Completed, Draft, Pending) and tiles for **Work Proposals**, **Tender Pipeline**, **Contractors**, **Execution**, **Bills & MB**, **Masters Registry** and **Reports**. There are also quick buttons: **New Proposal**, **Create Tender**, **Register Contractor** and **Account Compile**. ⚠ ASSUMPTION — verify the exact sidebar label in your office's menu.
- What you can do depends on your job role. If a button is missing or a step is refused, you probably do not hold the permission for that step. Ask your office administrator.
- **Two people for every important step.** The person who creates an approval, an award, a measurement book or a bill cannot be the person who finalises it. The system will tell you "You created this bill, so another officer must finalize it."
- Only the office administrator can add or change master lists (work types, tender types and similar lookups).
- All amounts are in rupees.

## The journey of a work at a glance

1. Work proposal (draft), then finalised by the DAO.
2. Administrative approval (AA) and technical sanction (TS).
3. Bill of quantities (BoQ).
4. Pre-tender, quotations and award.
5. Execution: site progress, photos and issues.
6. Measurement book (MB) and measurements.
7. Running-account (RA) bill with deductions, then hand-over to Finance.
8. Physical completion, then work closure.

Each step opens only when the one before it is done. For example, you cannot enter a technical sanction until the proposal has been finalised by the DAO.

---

## Work Proposals

### What you'll see:

Open **Work Proposals**. A table lists each work with its work number, description, category, type, office, estimated cost and status (Draft or DAO Finalized). Use the search box ("Search proposals...") and the status filter to find a work.

`[Screenshot: Work Proposals list with status filter]`

### Create a proposal

1. Tap **New Proposal** (or open **Work Proposals** and choose the new-proposal button).
2. Fill in the details: a description of the work, the **Work type**, the **Category** (**Regular**, **Deposit** or **Salary**), the estimated cost, and the location (district, village or locality, tehsil or block). Add **Remarks** if you wish.
3. Tap **Create draft**.
4. You will see "Draft proposal created." The proposal is now a **Draft**.

The system warns you if a similar proposal (same title, place and category) already exists in the same financial year (1 April to 31 March). You may still go ahead if the new one is genuinely different.

You can edit a proposal while it is still a Draft. After it is finalised, it can no longer be edited.

### Finalise a proposal (Divisional Accounts Officer)

1. Open the proposal from the list.
2. Check that it has a description, a work type and an estimated cost above zero. Finalisation is refused otherwise, and the reason is shown.
3. Tap **Finalize** (the dialog is titled "Finalize for DAO Approval").
4. The status changes to **DAO Finalized**. The work can now receive a technical sanction.

### Split a work, map an office, map accounts

On the proposal page you can also:

- **Split Proposal**: break a large work into sub-works. Describe the sub-work scope and confirm with **Confirm Split**. The system gives each sub-work its own number. A parent work cannot be closed until all its sub-works are closed.
- **Map Office**: choose the division that will execute the work. Confirm with **Confirm Office Mapping**.
- **Map COA**: link the work to heads of account (major head of 4 digits, then sub-major, minor, sub, detail and object heads where needed). Confirm with **Confirm COA Mapping**.

---

## Administrative Approval and Technical Sanction

### What you'll see:

Open **Approvals** under Works and Billing (the screen is titled **AA / TS Register**). It lists administrative approvals (AA) and technical sanctions (TS) with their status. There are two buttons: **+ New AA** and **+ New TS**.

### Record an administrative approval

1. Tap **+ New AA**.
2. Choose the **Work**. Details are pre-filled from the proposal.
3. Enter the **AA Number**, **Approval date**, **Approved amount (₹)** and **Approving authority**. Add **Remarks** if needed.
4. Tap **Create**. You will see "Administrative approval submitted."
5. A different officer opens the record and taps **Finalize AA**, then confirms.

The first approval for a work is recorded as the original. Any later one is recorded as a revision.

### Record a technical sanction

1. Tap **+ New TS**.
2. Search for the work by number or description. Only DAO-finalised works can be chosen. The screen tells you whether the work you picked is eligible ("The selected work is DAO-finalized, so a technical sanction can be entered for it.").
3. Enter the **TS Number**, **Sanction date**, **Sanction amount (₹)** and **TS authority**. Optionally add **SR Year** (schedule of rates year) and **Zone**.
4. Tap **Create**. You will see "Technical sanction submitted."
5. A different officer opens the record and taps **Finalize TS**, then confirms.

A finalised technical sanction is what lets the work move on to the bill of quantities and tendering.

---

## Bill of Quantities (BoQ)

### What you'll see:

Open **Bill of Quantities**. The page shows the number of items, the total amount and the schedule-of-rates (SR) items. Open a work to see its own BoQ lines and its recapitulation (the cost summary).

### Add a BoQ item

1. Open **Bill of Quantities** and choose **Add BoQ Item**.
2. Choose the **Work**. It must have a finalised technical sanction.
3. Enter the item code (if any), the description, the unit, the rate (up to two decimals) and the quantity. You can also pick a **Schedule of Rates item** to fill in the rate.
4. Tap **Add BoQ Item**. You will see "BoQ item added."

The line amount is the rate multiplied by the quantity.

### Recapitulation

The recapitulation shows the total cost of the work. It adds contingency, turnover tax, work charge, quality control, centage (supervision charge) and other charges, each worked out as a percentage of the work amount.

### Things to know

- You cannot add the same item code, or the same description if there is no code, twice for one work. You will see a message asking you to change it or edit the existing line.
- Once tender details exist for a work, its BoQ is frozen. Finish the BoQ before you create a pre-tender.

---

## Pre-tender, Quotations and Award

### What you'll see:

Open **Tender Pipeline**. A table lists pre-tenders with reference number, work and status. Open a tender to see its quotations, how far each is above or below the estimate, and the award.

### Create a pre-tender

1. Tap **+ New pre-tender** (or open a work and choose **Add pre-tender**).
2. Choose the **Work**. It must have a finalised technical sanction.
3. Enter the **Reference number**, **Tender type**, **Tender category**, **Opening date** and **Bid validity (days)**. Add fees if any.
4. Tap **Create Pre-Tender**. You will see "Pre-tender created."

The reference number must be new. If it has been used, you will be asked to choose another.

### Add a quotation

1. Open the tender.
2. Tap **Submit Quotation** and choose the **Contractor** from the registered list.
3. Choose how the offer is stated: **Item Rate** (an amount) or **Percentage Rate** (**Above**, **Below** or **At Par** against the estimate).
4. Tap **Submit Quotation**.

The tender page shows the deviation from the estimate: plus means above the estimate, minus means below it.

Officers who are not on the tender side see bid amounts and bidder names hidden.

### Award the work

1. On the tender page, choose **Create Award**.
2. Select the quotation being awarded and the registered contractor.
3. Enter the **Work Order Number**, **Agreement Number** and **Work Period (days)**.
4. If you are awarding to someone other than the lowest bidder, give the reason or the approval reference. It is required in that case.
5. The award first waits for the DAO to finalise it ("DAO must finalize the award first."). Then the DO finalises it. The DO must be a different person from the DAO who finalised before.

You will see "Award pending" while the award is being recorded, then "Award recorded." The finalised award is the agreement that bills, completion and closure are checked against.

---

## Execution: Progress, Photos and Issues

### What you'll see:

Open **Execution**. The page shows counts such as On Track, At Risk, Completed, Open Issues and Progress Entries. Open a work to see its scopes (the parts of the work being tracked) and their progress.

### Record monthly progress

1. Open **Record Progress**.
2. Choose the **Work**, then the **Work Scope**, then the **Month** and **Year**.
3. Enter the quantity done this period. It is added to the running total.
4. Tap **Record**. You will see "Progress recorded."

Rules to remember:

- Total progress cannot go above the target for that scope.
- Only one entry is allowed per scope per month. To correct a figure, enter a negative amount and give a reason ("Reason for the correction").
- You cannot record a future month.
- If a work has no scopes yet, the screen says "No scopes defined for this work." Add a scope first.

### Add photos

Open the work's execution page, choose to add a photo, attach the picture and, if you wish, the location. Photos are for record. They are not tamper-proof evidence (see the last section).

### Raise and close an issue

1. Open **Issues** to see the **Issues Register** (Total, Open, Closed).
2. Raise a new issue against a work and describe the problem.
3. When it is solved, open the issue and close it.

---

## Measurement Book and Measurements

### What you'll see:

Open **Bills & MB** (the page is titled **Bills & Measurement Books**). Each work has a list of measurement books and bills.

### Issue a measurement book

1. Tap **+ Issue MB**.
2. Choose the work and the award, and give the MB number. The number must be unique within the work.
3. Tap **Submit**. You will see "Measurement book issued."

A measurement book can be issued only after the work has been awarded.

### Record a measurement

1. Open **Record measurement** (from the BoQ item or from the measurement book).
2. Choose the measurement book and the BoQ item, and enter the measured quantity. You may also enter number, length, breadth and depth for your own record.
3. Save it.

Measurements can be added only while the book is still a draft. The total measured for an item cannot go above the quantity in the BoQ. A BoQ item from another work is refused.

### Finalise a measurement book

The book is finalised in order, one officer at a time: Section Officer, then SDO, then Estimator, then DO. On the work's billing page tap **Advance** (the screen is titled "Advance Measurement Book" or "Finalize Measurement Books"). You cannot skip a step or finalise a book that you issued yourself.

---

## Running-Account Bill and Deductions

### What you'll see:

On **Bills & MB**, the bills for each work appear with their bill number, gross amount, deductions, net payable and status.

### Raise a bill

1. Open **Generate Bill** (from **Bills & MB**).
2. Choose the work. Then choose the award and the finalised measurement book. The mode is **Abstract** (or electronic measurement book, where your office uses it).
3. Enter the bill number and the gross amount. The screen shows: "Measured against this MB ... Already billed ... Still billable." You can tap **Use the full amount** to fill in what is still billable.
4. Review the **Statutory deductions**: **Security deposit**, **Income-tax TDS**, **GST TDS**, **Labour cess** and **Retention**. The system works them out from the gross at your division's rates. You may change any amount. The checker sees both the computed and the adjusted figure.
5. Tap **Generate Bill**. You will see "Bill created."

Net payable is the gross amount less the deductions. The usual rates the system starts with are 5% security deposit, 2% income-tax TDS, 2% GST TDS and 1% labour cess, with no retention. An accounts officer (DAO or DO) or the office administrator can set a different rate for a division.

### Why a bill may be refused

- The measurement book must be fully finalised.
- The gross cannot be more than the measured value still unbilled on that book.
- The total billed for the work cannot exceed the award amount.
- The bill number must be new for that work.

### Finalise a bill

The bill passes through five officers, in order: Section Officer, SDO, Auditor, DAO, then DO. On the work's billing page tap **Advance** to finalise your step. When the DO finalises, the bill goes to Finance to pay the contractor. If Finance refuses it, the bill shows the refusal reason.

### Compile monthly accounts

DAO and DO officers can use **Account Compile** to record the monthly compilation of works accounts.

---

## Completion and Closure

### Mark physical completion

1. Open the work from **Execution**.
2. Tap **Mark Complete** (the screen is titled "Physical Completion Certificate").
3. Confirm. You will see "Work physically marked as complete."

This needs a finalised award. The DAO, DO or SDO can do it.

### Close the work

1. Open **Closure**, then choose the new-closure button (or tap **Close Work** from the work's page).
2. Choose the work and the closure type:
   - **Completion list (physically complete)**: the work was finished.
   - **Closed (work finished / no longer active)**.
   - **Dropped (abandoned before completion)**: give a reason.
3. Tap **Submit closure**. You will see "Closure submitted."

Closing as Completion tells the Assets module to receive the finished asset (see Chapter 8). Only the DAO or DO can close a work.

A completion closure is blocked while any issue is still open or progress is below 100%. Close the issues and finish the progress first. If a work must be closed early, give a written reason. A DAO then has to approve it.

---

## Contractors and Ratings

### What you'll see:

Open **Contractors**. A table shows each contractor's name, registration number, phone, rating out of 5, number of reviews and status.

### Register a contractor

1. Tap **Register Contractor**.
2. Enter the full legal name, registration number, GSTIN, PAN, mobile number, email and registered office address.
3. Tap **Register Contractor**. You will see "Contractor registered."

PAN is stored in protected form. Only the DAO, DO or office administrator can reveal it.

### Rate a contractor

1. Open the contractor.
2. Open **Rate Contractor**. Choose a rating from 1 to 5 and give the reason or basis. You may also say which work the rating is about.
3. Tap **Submit**. You will see "Rating submitted."

You cannot rate the same contractor again within the waiting period (90 days unless your office has set a different one). The screen tells you the date from which you can rate again.

---

## Reports

Open **Reports** to see works by status (a bar chart) and the works register. Use the date and division filters to narrow it. "Active works" means all works minus closed works.

---

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| Technical sanction cannot be entered for a work | The proposal has not been finalised by the DAO | Ask the DAO to finalise the proposal first |
| A BoQ or pre-tender is refused, asking for a technical sanction | The work has no finalised technical sanction | Have a second officer finalise the TS |
| "You created this bill, so another officer must finalize it" | You cannot finalise your own record | Ask another officer with the right role |
| BoQ cannot be changed | Tender details already exist, so the BoQ is frozen | Contact your works administrator if a correction is truly needed |
| "This item code is already on the BoQ" | Duplicate line for this work | Use a different code or edit the existing line |
| Reference number refused for a tender | The number has been used | Choose a new reference number |
| Contractor refused on a quotation or award | The contractor is not registered, or the name does not match | Register the contractor first, then pick from the list |
| Progress refused | It would go above the scope target, or the month is already recorded | Check the figure; for a fix, enter a negative correction with a reason |
| Measurement refused | The book is no longer a draft, or the total would exceed the BoQ quantity | Issue a new measurement book, or check the quantity |
| Bill refused | The measurement book is not finalised, the gross is too high, or the number is a duplicate | Follow the message on screen |
| Cannot skip to a later finalisation step | Steps must run in order | Wait for the previous officer |
| Work cannot be closed as completed | Issues are open, or progress is below 100% | Close the issues and complete progress, or close early with a reason and DAO approval |
| "A parent work cannot close" | One or more sub-works are still open | Close all sub-works first |
| Rating refused | You rated this contractor recently | Wait until the date shown |

---

## Not yet available or limited

- **Full tender creation** is not built. Today you can create a **pre-tender**, add quotations and award the work. A full tender notice and pre-tender finalisation step are not available.
- **Approval by value** is not built. The system does not choose the approving authority for a tender according to the tender value. Your office must follow its own rules outside the system.
- **Price escalation, extra and deviation items, liquidated damages, earnest money deposit (EMD) and performance guarantee** are not handled. Record and calculate these outside the system.
- **Rate analysis** and **e-tender portal integration** are not available.
- **Measurement dimensions** (number, length, breadth, depth) are saved for your record, but they do not calculate the quantity for you. You enter the final measured quantity.
- **Photos** can carry a location and date, but the system does not prove they were not altered.
- **Contractor phone and email** can be seen by everyone who can view contractors. Do not treat them as private.
- **Payment after hand-over to Finance** (payment and ledger entries) is handled in the Finance chapter. Works shows only that the bill was sent or refused.
- **Awards** are not yet linked to a contract record in the Contracts module. ⚠ ASSUMPTION — verify with your administrator.

## Related chapters

Chapter 2 (Finance) for bill payment; Chapter 4 (Procurement) for purchase orders; Chapter 5 (Projects and Grants) for schemes; Chapter 8 (Stock and Assets) for asset hand-over; Chapter 14 (Approvals and Notifications) for finding approvals waiting for you; Chapter 12 (Glossary).
