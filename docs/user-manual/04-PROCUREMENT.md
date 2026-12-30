---
title: "Chapter 4: Procurement"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/procurement/FRS.md
  - docs/specs/vendor/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/procurement/indents/new/CreateIndentForm.tsx
  - apps/web/src/app/(app)/procurement/orders/new/CreatePOForm.tsx
  - apps/web/src/app/(app)/procurement/grn/new/CreateGRNForm.tsx
  - apps/web/src/app/(app)/procurement/tenders/[id]/TenderLifecycleActions.tsx
  - apps/web/src/app/(app)/procurement/vendors/page.tsx
  - apps/web/src/messages/en.json
---

# Chapter 4: Procurement

> Buy goods and services the right way: from a request, to choosing a supplier, to receiving the delivery.

**The chain in one line:** Indent (request) → Tender or quotation (if the value needs it) → Purchase Order (PO) → Goods Receipt Note (GRN) → Bill and payment (in Finance). A tender that is awarded goes straight to a PO; no separate contract record is created.

**Who uses this:** procurement officers and administrators (indents, tenders, orders), store and warehouse officers (goods received), and read-only auditors and finance officers.

**Before you start:** you need a procurement role. Checks are separated on purpose: you cannot approve your own indent, the person who inspects a delivery must differ from the one who recorded it, and the tender award must be approved by someone other than the officer who created the tender and the officer who evaluated it.

---

## Indents (Purchase Requests)

### What you'll see:

Open **Procurement → Indents**. The screen is titled **Purchase Indents**. Cards count indents by status, including **Tender Required** (indents waiting for a tender to be floated). Status filters narrow the list.

### Create an indent

1. Select **New Purchase Indent**.
2. Enter the **Indent No**, **Indent date**, **Department** and **Required by date**.
3. Write the **Purpose / justification**.
4. Add each item with its quantity, unit and estimated price. The form shows which buying method your office rules require for the total value (see "Choosing how to buy" below).
5. Name the **Approving authority** and submit.
6. The indent goes into approval.

### Approve an indent (for approving officers)

1. Open **Approvals** (or the indent itself) and review the items and cost.
2. Select **Approve** or **Reject**, with a reason if you reject.
3. You cannot approve an indent you raised. An approved indent can back a PO or a tender, and cannot be edited.

Some indents are marked **Tender Required** because the value is high.

---

## Choosing how to buy

Government rules (General Financial Rules) set the buying method by value. If you pick a method that needs less competition than the value allows, the system refuses it. GeM (Government e-Marketplace) and single-source purchase are accepted at any value, but a single-source purchase needs a written justification quoting the rule. A PO above Rs 1,000 must quote an approved budget sanction (see the Finance chapter). The bands themselves are set in the system; check with your procurement head if unsure. ⚠ ASSUMPTION — verify the current band figures.

---

## Vendors (Suppliers)

### What you'll see:

Open **Procurement → Vendors**. The **Vendor Directory** shows suppliers with their empanelment status and performance rating. Use the status filter. **Blacklist register** is linked at the top.

### Register a vendor

1. Select **Register Vendor**.
2. Enter the business and contact details, GSTIN and PAN, and bank details.
3. Submit. A vendor must be empanelled before it can be used in a limited tender.

> Bank account details are saved but are never shown again on screen. Check them carefully when you enter them.

### Blacklist and debarment

1. A suspended or blacklisted vendor cannot be given a PO or invited to a tender. Blacklisting is recorded with a reason and an audit trail, and the status is shown on the vendor.
2. A central government debarment list (matched on PAN) also blocks POs.
3. **Vendors → Scorecard** shows a vendor's performance. A show-cause notice can be issued before a debarment.

---

## Tenders

### What you'll see:

Open **Procurement → Tenders**. **Tender Management** lists tenders with cards for Published, Technical Eval, Financial Eval, Awarded and Single Source.

### Create and publish a tender

1. Select **New Tender**. Choose the type: open, limited, single-source or GeM.
2. Enter the **Tender title**, **Estimated value (₹)**, **Scope of work**, **Eligibility criteria** and **EMD amount (₹)** (earnest money). For single-source you must give a justification.
3. Save. The tender is a draft.
4. Open it and select **Add documents** to attach the Notice Inviting Tender (NIT) and other papers. You cannot publish without a NIT.
5. Select **Publish tender**, then **Publish**. The closing date must be in the future.

Bidder names are hidden until bids are opened. Only the bid opening committee can see them before then, and every view is recorded. Corrigenda and pre-bid queries can be added from the tender's documents screen.

### Evaluate bids

1. After the closing date, open the tender. Under **Technical evaluation**, mark each vendor as qualified or disqualified, give a **Technical score (0–100)**, and a reason if disqualified.
2. Select **Save technical evaluation**, then **Submit**.
3. Select **Open financial bids**. Only technically qualified bids open.
4. The system ranks the bids. The lowest financial bid among qualified, non-blacklisted bidders is L1.

### Award the tender

1. Enter the **Sanction reference** for the budget sanction.
2. Select **Award tender**, then **Award**. The approver must differ from the officer who created the tender and from the technical evaluator.
3. The tender becomes **Awarded**, and a purchase order is raised for the winning bidder.

> The award is for the L1 bid. There is no step yet to negotiate the rate.

---

## Quotations (RFQ)

For smaller purchases, open **Procurement → RFQ**. Create a request, invite vendors (a limited tender needs at least 3 unless you record a reason, and a blacklisted vendor cannot be invited), collect responses, then **Close RFQ** and award it. ⚠ ASSUMPTION — verify the award button label.

---

## Purchase Orders

### What you'll see:

Open **Procurement → Purchase Orders**. **Purchase Orders** is the order book with delivery and goods-received status.

### Create a Purchase Order

1. Select **New Purchase Order**.
2. Choose the **Vendor** and the **Source indent (approved)**. Select **Copy lines from indent** to fill the items, or add lines yourself.
3. Enter the **Delivery date** (not in the past).
4. If the total is above Rs 1,000, choose the approved budget sanction it draws on.
5. Select **Create purchase order**. The screen shows the buying method for the total, and refuses a PO that exceeds the sanctioned indent value.
6. The PO enters the approval process. In offices with Finance, the budget is checked first; if funds are short, the PO is held.

An approved PO cannot be rejected. A PO for a blacklisted or debarred vendor is refused.

### Print, amend, dispatch

- **Print PO** gives a printable order.
- **Request amendment** lets you change quantity, price or delivery date; an administrator approves the change.
- Record dispatch details when the vendor ships. ⚠ ASSUMPTION — verify the dispatch screen on your version.

---

## GRN (Goods Received Note)

### What you'll see:

Open **Procurement → GRN**. **Goods Receipt Notes** shows cards for Total GRNs, Accepted, Awaiting inspection and Rejected.

### Record goods received

1. Select **New Goods Receipt Note**.
2. Choose the **Purchase order**. The vendor fills in automatically.
3. Choose the **Receiving store** (needed for stock items) and the **Received date** (today or earlier).
4. For each line, enter the **received** quantity.
5. Save. The GRN is waiting for inspection.

Part deliveries are fine; the PO stays open for the balance, and you cannot receive more than ordered.

### Inspect, accept or reject

1. A different officer (a warehouse officer) opens the GRN.
2. Enter the **accepted** quantity for each line, then select **Accept GRN**, or **Reject GRN** with a reason. You cannot inspect a GRN you recorded.
3. Accepted stock is added to the store, and capital items are registered as assets.
4. For stock items, a **Store Receipt Note (SRN)** can be created with **Create SRN**; it is signed to clear the payment gate.

> The accepted GRN feeds the 3-way match in Finance. When you lodge a bill, enter the PO and GRN references so the bill is checked against what was ordered and accepted.

---

## Street vendor licences (a different thing)

CivitasOne also has a Vendor module for **street vendors** who apply for a vending spot in a municipal zone: registration, committee review, zone and spot allocation, licence, renewal, transfer, cancellation and surrender. It is separate from the supplier directory above. Suppliers are not registered there. See the Citizen and municipal chapters for that work. ⚠ ASSUMPTION — verify where this appears in your menu.

---

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| "Not allowed for this value" when creating a tender | The buying method is too light for the value | Choose the method the form suggests |
| Closing date in the past | The date must be in the future | Pick a later date |
| Cannot publish: NIT required | No Notice Inviting Tender attached | Add the NIT under Add documents |
| Second bid from the same vendor refused | A vendor can bid once | Ask the vendor to withdraw the earlier bid |
| Cannot open a financial bid | That bidder was not technically qualified | Only qualified bidders open |
| Cannot approve the award or indent | You created or evaluated it | A different officer must approve |
| PO refused: vendor blacklisted | Vendor is blacklisted or debarred | Choose another vendor |
| PO needs a sanction | Total is above Rs 1,000 | Get an approved sanction from Finance |
| PO held: budget exceeded | Not enough budget on the head | Ask Finance for funds or reduce the order |
| GRN refused: vendor does not match PO or over-acceptance | Wrong PO, or accepted more than received or ordered | Fix the PO choice or quantities |
| Cannot inspect a GRN | You recorded it | A warehouse officer must inspect |
| No receiving store error | A stock item has no store | Choose the receiving store |

---

## Not yet available or limited

- **No contract is created when a tender is awarded.** Award goes straight to a PO. Also, value-based approval tiers on tenders are not enforced, so check the right authority has approved by hand.
- **No legal clearance check on high-value POs.** The system does not block a high-value PO that has not had legal clearance. Get it yourself before issuing.
- **GeM, CPPP and GePNIC links work only when switched on** for your office. Otherwise they report that the link is off or return nothing.
- **Pre-bid meetings** are built only from the queries received. Meeting schedule and attendance are not recorded.
- **EMD is not checked when a bid is submitted.** Confirm earnest money before you open the bid. ⚠ ASSUMPTION — verify.
- **No rate negotiation or reserve price step** at award.
- **A bill is not blocked for missing GRN** unless you enter the references on the bill; always enter them.

---

## Common Questions

**Q: Can I edit an indent after it is approved?**
A: No. Cancel it with a reason and raise a new one.

**Q: A vendor says they are not empanelled. How do I check?**
A: Search the **Vendor Directory**. If missing, register them.

**Q: The PO total does not match what I expected.**
A: Check the tax rate on each line. The tax rates used are not yet verified by a tax professional; confirm them with Finance.

**Q: Some goods arrived damaged.**
A: Record the full received quantity on the GRN. The inspecting officer accepts only the good quantity and rejects the rest with a reason.

**Q: How many bids did a tender get?**
A: Open the tender; **Bids Received** is shown. The minimum is set by your office rules.

---

**Related chapters:** [Finance](./02-FINANCE.md) (bills, sanctions and payments), [Stock and Assets](./08-STOCK-ASSETS.md) (receipt into stores), [Projects and Grants](./05-PROJECTS-GRANTS.md), [Glossary](./12-GLOSSARY.md).

*End of Chapter 4 — Next: [Chapter 5: Projects & Grants](./05-PROJECTS-GRANTS.md)*
