---
title: "Chapter 19: Municipal Services, Revenue and Refunds"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/municipal-services/FRS.md
  - docs/specs/billing/FRS.md
  - docs/specs/refund/FRS.md
  - docs/specs/vendor/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/municipal/page.tsx
  - apps/web/src/app/(app)/municipal/[serviceKey]/applications/page.tsx
  - apps/web/src/app/(app)/municipal/_components/RecordActions.tsx
  - apps/web/src/app/(app)/municipal/_data/services/vendor.ts
  - apps/web/src/app/(app)/municipal/_data/services/refund.ts
  - apps/web/src/app/(app)/revenue/layout.tsx
  - apps/web/src/app/(app)/revenue/receipts/RecordReceiptForm.tsx
  - apps/web/src/app/(app)/revenue/_components/DecideActions.tsx
---

# Chapter 19: Municipal Services, Revenue and Refunds

> Handle citizen applications (trade licences, permits, street vendor registrations), raise and collect municipal tax bills, and process refunds, waivers and write-offs, with a second officer approving the sensitive steps.

---

## Read this first: you must check payments yourself

In this release, **the system does not confirm a payment on its own.** When you type a payment reference (a UTR, a challan number, a transaction ID), the system saves what you typed. It does not check it with the bank, the payment gateway or the finance module.

So, before you record any payment or issue anything that depends on a payment:

1. Look up the payment in the bank statement, the gateway report or the challan counterfoil.
2. Check the amount and the payer's name match.
3. Only then type the reference.

The same applies to refunds: the system does not check that the original payment exists or that it has not been refunded already. See "Not yet available or limited" at the end of this chapter.

---

## Who uses this chapter

| You are | You will mostly use |
|---|---|
| Counter clerk or licensing clerk | Municipal Services (applications), Revenue: Assessees, Bills, Receipts |
| Revenue officer | Revenue: Assessments, Instalment Plans, Waivers, Write-offs, Refunds |
| Approving officer (the "second officer") | The Approve and Reject buttons on pending items |
| Licensing officer or Town Vending Committee secretary | Municipal Services: Street Vendor and Trade Licence consoles |

## Before you start

- **Revenue screens** need a revenue permission in your office: for example Revenue Administrator, Revenue Officer, Revenue Collector (assessments and trade licences only), Revenue Analyst (reports only), or Finance Administrator. If you have none, the Revenue screens show "access restricted". Ask your office administrator.
- **Municipal Services screens** need the module to be switched on for your office. Only the services your office uses appear on the hub.
- **Separation of duties.** For refunds, adjustments, waivers, write-offs, instalment plans and recovery referrals, one officer raises the request and a **different** officer approves it. You cannot approve something you raised yourself. If you try, you will see a message that the approver must be a different person.
- Amounts are in rupees. Enter paise after a decimal point, for example `8500.50`.

---

## Part A: Municipal Services (citizen applications)

### What you'll see

Open **Municipal → Municipal Services** in the sidebar. The hub shows a card for each service your office has switched on, for example Street Vendor, Fee Refund, Trade Licence, Fire NOC, Building Permission, and others. Three counters at the top show how many services, officer consoles and citizen apply links exist.

Select a card (**Open officer console**). The service page shows the total number of records and how many are in progress, with a link to the list of applications. The list has one tab per status (for example Submitted, Under review, Approved) and a table of records with reference number, name and status.

`[Screenshot: Municipal Services hub with service cards]`

### Find an application

1. Open **Municipal → Municipal Services**.
2. Select the service card, for example **Trade Licence**.
3. Open the applications list (**Open ... list**).
4. Select a status tab to narrow the list, for example **Under review**.
5. Select a row to open the application.

The detail screen shows the status, the reference number, the main details and a **History** timeline of everything that has happened to the application.

### Start an inspection and decide an application (Trade Licence)

> The **Officer actions** box with these buttons is available for **Trade Licence** applications. For other services, the list and detail screens are for viewing and tracking. ⚠ ASSUMPTION — verify whether your office has other services enabled for officer actions.

1. Open the application as above. You need an officer permission for that service; otherwise the Officer actions box is not shown.
2. If the application is submitted and needs a site visit or document check, select **Start inspection**, then **Confirm — start inspection**. The move is recorded in the history.
3. When scrutiny is done, select **Approve** or **Reject**.
4. For **Reject**, type a clear **Reason**. For **Approve**, a reason is optional.
5. Select **Confirm approve** or **Confirm reject**.
6. The page refreshes. The status changes and the decision appears in the **History**.

If no action suits the current status, the box says "No actions are available from the current status".

### Street vendor registration and licence

Street vendors apply for a pitch in a municipal zone. The service appears on the hub as **Street Vendor** (street vendor registration and zone allocation).

The path of one registration is:

| Step | Who does it | Status you will see |
|---|---|---|
| Registration created and submitted (name, Aadhaar, phone, photo, category: food, non-food or service) | Vendor or counter clerk | Draft, then Submitted |
| Committee review assigned (Town Vending Committee or Zone Committee) and findings recorded | Licensing officer | Under review |
| Zone and spot allocated | Licensing officer | Zone allocated |
| Approved or rejected (a reason is needed to reject) | Licensing officer | Approved or Rejected |
| Licence issued with a licence number and validity dates | Licensing officer | Licence: Active |

To track a registration:

1. Open **Municipal → Municipal Services → Street Vendor**.
2. Open the registrations list and select a status tab.
3. Open the registration. The detail shows the vendor name, preferred zone, allocated zone, allocated spot and whether the fee is marked paid.

> The street vendor screens in this release let you list and view registrations and their history. ⚠ ASSUMPTION — verify screen label: steps such as assigning a committee review, allocating a zone and issuing a licence may be done through a separate route or by your administrator, because no dedicated button for them was found in the screens.

**Before you issue a street vendor licence**, check the fee payment yourself (see "Read this first"). The system marks the fee as paid on whatever reference was typed in, and does not stop a licence from being issued without payment.

**Renewal, zone transfer, cancellation, surrender.** A vendor with an active licence can ask for any of these. The fee is Rs 750 for renewal and Rs 500 for a zone transfer; cancellation and surrender are free. ⚠ ASSUMPTION — verify fees with your municipality, because they are fixed in the system. Approving such a request records the decision, but **does not yet change the licence itself** (see the last section).

### Verify a licence

Each licence has a verification code. In this release, a public verification page for street vendor licences is not available (see the last section). For trade, shop, fire and building documents, citizens can check a certificate with the QR or code printed on it.

---

## Part B: Revenue (property tax, water and other municipal dues)

### What you'll see

Open **Revenue** in the sidebar. The Revenue home links to the screens below.

| Screen | What it is for |
|---|---|
| **Assessee Register** | Property and water-connection taxpayers |
| **Assessments** | Raise, revise or remit a tax assessment |
| **Bills & Demands** | Generate a bill from a demand; see bills issued |
| **Collection Receipts** | Record a payment against a demand |
| **Instalment Plans** | Let a taxpayer pay arrears in parts |
| **Waivers** | Forgive penalty or interest |
| **Write-offs** | Write off arrears that cannot be recovered |
| **Refunds** | Refund a receipt |
| **Adjustments** | Move a balance from one demand to another |
| **Recovery Referrals** | Refer unpaid arrears for recovery action |
| **BBPS Bill Fetch & Pay** | Fetch a bill through Bharat Bill Payment System |
| **Trade Licenses** | Issue and track municipal trade and business licences |
| **Revenue analytics and rate configuration** | Reports, tax rates, penalty and rebate rules |

Most screens start with a **Select assessee** box. Choose the taxpayer first; the demands, receipts and plans for that person then appear.

### Register an assessee (taxpayer)

1. Open **Revenue → Assessee Register**.
2. Fill in **Register New Assessee**: the assessee type (property or water connection), the identifier number (property ID or connection number), owner or holder name, address, and optionally contact phone and email.
3. Select **Register assessee**, then confirm in **Register this assessee?**.
4. The new taxpayer appears in the register.

### Raise an assessment (demand)

1. Open **Revenue → Assessments**.
2. In **Create Assessment**, select the assessee and the **rate head** (for example property tax or water).
3. Enter the **financial year** as `2026-27` and the assessed amount in rupees, for example `850000`.
4. Select **Create assessment** and confirm.
5. The assessment is listed. It raises a demand against the taxpayer.

A revision is possible only while the assessment is active. A remission needs a second officer's approval.

### Generate a bill

1. Open **Revenue → Bills & Demands**.
2. Under **Select assessee**, choose the taxpayer.
3. In **Generate Bill**, select the demand, then **Generate bill** and confirm **Generate this bill?**.
4. The bill appears under **Bills Issued**. You will see "Bill generation submitted."

Only one bill can be generated for each assessment.

### Record a payment (receipt)

**Check the payment first.** Match the UTR, cheque or counter cash against your bank statement or cash book.

1. Open **Revenue → Collection Receipts**.
2. Under **Select assessee**, choose the taxpayer.
3. In **Record Receipt**, select the **demand**.
4. Enter the **amount** (more than zero, and not more than the demand balance).
5. Choose the **channel**: Online, Counter (cash), Cheque, Demand draft or POS terminal.
6. Type the **Reference / UTR** you verified. For a cheque or demand draft, also enter the **instrument number** (and the bank name).
7. Select **Record receipt** and confirm **Record this receipt?**.
8. You will see "Receipt submitted." The receipt gets a number of the form `RCT-2026-27-00000001` and the demand balance goes down.

Common refusals: the amount is more than the balance (over-payment), or zero. Advance payment, paying more than is due, is not accepted.

### Set up an instalment plan

1. Open **Revenue → Instalment Plans**.
2. Select the assessee. The plan can be made only if arrears are outstanding.
3. In **Create Instalment Plan**, enter the **Number of Instalments** (2 to 36, monthly) and the **Start Date**.
4. Select **Create plan** and confirm.
5. You will see "Instalment plan submitted and sent for a second officer's approval." The plan appears under **Awaiting approval**.
6. The approving officer opens the plan (the detail shows Total Due, number of instalments, start date and the schedule) and decides it.

### Waive penalty or interest

A waiver forgives **penalty or interest only**, never the tax itself.

1. Open **Revenue → Waivers** and select the assessee.
2. In the waiver form, select the **Demand**, the **Waiver Type** (Penalty or Interest), the **Amount (₹)** and the **Reason**.
3. The amount cannot be more than the penalty or interest outstanding on that demand.
4. Select **Submit waiver**, then confirm **Submit this waiver for approval?**.
5. You will see "Waiver submitted for checker approval." It waits under **Pending waivers**.

### Write off arrears

1. Open **Revenue → Write-offs** and select the assessee.
2. In **Raise Write-off**, select the demand the write-off reduces, enter the amount (not more than the arrears shown) and a **Reason**.
3. Select **Raise write-off** and confirm.
4. The write-off waits under **Pending write-offs** for a different officer.

To open a write-off you already know, use **Open a write-off by reference**.

### Approve or reject a pending item (second officer)

This works the same way for instalment plans, waivers, write-offs, refunds, adjustments and recovery referrals.

1. Open the screen, for example **Revenue → Waivers**, and find the item under **Pending ...** or **Awaiting approval**.
2. Open it and read the amount, the reason and the assessee.
3. Select **Approve ...** or **Reject ...**. For a rejection you must type a **Reason for rejection**.
4. Confirm. A message says the decision is processed in the background; refresh the page to see the new status.
5. If you raised the item yourself, the buttons will not work for you.

### Adjust a balance between demands

1. Open **Revenue → Adjustments** and select the assessee.
2. Choose the demand to take the amount **from** and the demand to move it **to**. They must be different demands.
3. Only the tax amount moves; penalty and interest stay where they are.
4. A different officer approves it under **Pending approvals**. Past adjustments show in the **Adjustment register**.

### Refer arrears for recovery

1. Open **Revenue → Recovery Referrals** and select the assessee.
2. First serve a demand notice. The referral is allowed only after the notice period has passed (15 days unless your office has set another).
3. Create the referral. A second officer approves it under **Awaiting approval**; it is then recorded in the **Recovery register**. ⚠ ASSUMPTION — verify screen label for the notice step (the screen has a "serve notice" form).

---

## Part C: Refunds

There are two different refund processes. Be sure which one you need.

| | A. Receipt refund (Revenue module) | B. Fee refund request (Municipal Services) |
|---|---|---|
| Use it for | Refunding a tax receipt recorded in Revenue | A citizen's fee refund case: overpayment, cancellation, deposit return, duplicate payment |
| Where | **Revenue → Refunds** | **Municipal → Municipal Services → Fee Refund** |
| Approval | One different officer | Two levels, two different officers |

### A. Refund a revenue receipt

1. Open **Revenue → Refunds** and select the assessee.
2. The **Receipts** card lists the assessee's receipts. If none, you will see "No receipts on record", and no refund can be raised.
3. In **Raise Refund**, select the receipt to refund.
4. Leave the amount blank for a full refund, or enter a smaller amount. It cannot be more than the receipt.
5. Type the **Reason**.
6. Select **Raise refund** and confirm **Raise this refund?**.
7. A different officer approves under **Pending approval**. To find an earlier refund, use **Find a refund by reference**.

**Before you raise it,** check the original payment yourself and check that this receipt has not already been refunded (see "Not yet available or limited").

### B. Fee refund request

Open **Municipal → Municipal Services → Fee Refund**. The list shows refund requests by status: Requested, Under review, Approved, Rejected, Processing, Refunded, Failed, Withdrawn. Open one to see the request number, the applicant, the original service, the original transaction reference and the reason.

How a request moves through the office:

1. **Request.** Staff raise the request with the original payment reference, the original amount, the refund amount and a reason (overpayment, cancellation, deposit return, duplicate payment, or other). The refund cannot be more than the original amount. The request is then submitted for review; it can be withdrawn before a decision.
2. **Two approvals.** Level 1 and then Level 2, always by two different officers. The person who raised the request can never approve it. An approver who gave Level 1 cannot also give Level 2 for the same request. Rejecting or returning for correction needs a written remark. A returned request starts a new round of approvals.
3. **Payout.** After both approvals, an officer records the payout: bank account details and the amount, then marks it **completed** (with the bank payment reference) or **failed**. A failed payout can be tried again.
4. **Reconciliation.** An officer marks the payout as reconciled. This is a manual tick.

> ⚠ ASSUMPTION — verify screen label: in this release the Fee Refund screens list and show requests and their status. The steps for raising a request, approving and recording the payout are available through your office's configured process; confirm with your administrator which screen or route you should use.

**Check the payment yourself.** Before you raise or approve a refund request, confirm in the bank record that the original payment was made, for the amount stated, and that no other refund was given for it.

---

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| "Access restricted" on a Revenue screen | You have no revenue permission | Ask your office administrator to add one |
| A service is missing from the Municipal hub | The module is not switched on for your office | Ask your administrator |
| The Officer actions box is missing | You lack an officer permission, or the service has no officer actions | Check with your administrator |
| Approve and Reject do not work | You raised the item yourself | Ask a different authorised officer to decide it |
| Receipt amount refused | Amount is zero or more than the balance of the demand | Enter an amount up to the balance shown |
| Cheque or demand draft receipt refused | Instrument number missing | Enter the cheque or draft number |
| Waiver amount refused | More than the penalty or interest outstanding | Lower the amount; tax itself cannot be waived |
| Write-off amount refused | More than the arrears on that demand | Lower the amount |
| Instalment plan cannot be created | No outstanding arrears, or the arrears could not be loaded | Check the assessee's demands; try again |
| Refund amount refused | More than the receipt (or the original amount) | Lower the amount |
| "Fee already paid" | A fee payment was already recorded | Do not record it again; check the receipt |
| Reject needs a reason | Rejection, return or cancellation needs a written remark | Type a clear reason |
| You see "decision is processed asynchronously" | The change is applied in the background | Wait a moment and refresh the page |
| A status did not change | The action was not allowed from the current status | Open the History and check where the file stands |

---

## Not yet available or limited

These are known limits in this release. Plan your work around them.

**Payments are not confirmed automatically.**
- Fee and bill payments in Municipal Services (trade, shop, building, advertisement, parking, sewerage, market, crematorium and others) and the BBPS "pay bill" step save the reference you type. They do not check with finance, the bank or the gateway. A fee can be shown as paid even when no money was received. **Always verify the reference yourself before you record it.**
- Street vendor licences: the fee-payment entry accepts any transaction ID, the registration fee is never marked paid, and a licence can be issued without payment being checked. The challan uses the registration fee rather than the separate licence fee schedule. **Do not issue a licence until you have seen the payment.**
- BBPS (Bharat Bill Payment System) is not connected to the live network in this release. You can fetch and record only against a bill fetched on that screen.

**Refunds are not checked against the original payment.**
- The refund request records the original payment reference and amount exactly as typed. The system does not check them against any payment, and it does not stop two requests for the same payment. Check for earlier refunds yourself.
- A refund payout is a record, not a bank transfer. The system does not send money. You pay through your bank or treasury process and then record the bank reference. "Reconciled" is a manual tick; no bank statement is matched.
- Refund payouts are **not posted to the accounts (ledger)**. Your accounts team must record them separately.
- The same officer who approves a refund can also record its payout and reconcile it. Keep this separate yourselves through office practice.
- A completed refund cannot be reversed in the system. Refund approvers and refund administrators have the same powers.
- Approval always takes two levels; amount-based thresholds are not available. Citizens cannot raise a refund request themselves.

**Revenue postings.**
- Demands, adjustments, waivers and write-offs are **not yet posted to the accounts (ledger)**. Only receipts and approved receipt refunds reach the accounts. Municipal revenue reports and the finance ledger may therefore not agree until your accounts team reconciles them.
- Paying in advance is not accepted. A payment cannot be more than the balance due.

**Street vendors.**
- Approving a renewal, zone transfer, cancellation or surrender records the decision but **does not change the licence** (validity, zone or status). Update the licence record through your administrator.
- Licences do not expire automatically and no renewal reminder is sent.
- Zone and spot are typed as free text. The system does not stop two vendors being given the same spot, so check the spot list.
- The committee recommendation is a record only. It does not decide the case, and the system does not check that a review took place before a zone is allocated or a case is decided.
- There is no public page to verify a street vendor licence, no street-vending survey, no register of vending zones, and no grievance or eviction handling.
- Aadhaar numbers are stored without masking. Restrict who can open vendor records.

**Municipal services in general.**
- Several services (drainage, parks, sewerage and solid waste) have one administrator role only, so there is no separate officer and approver. Several (market, solid waste and telephony) do not raise a fee challan or send notifications.
- The fee amounts and licence validity periods are fixed in the system and have not been checked against your municipality's bye-laws. ⚠ ASSUMPTION — verify with your legal or domain officer.

---

## Common Questions

**Can I approve my own request?** No. A different officer must approve refunds, waivers, write-offs, adjustments, instalment plans and recovery referrals.

**Can a waiver reduce the tax itself?** No. Only penalty and interest can be waived. For irrecoverable tax, raise a write-off.

**A taxpayer paid twice. What do I do?** Check the bank record for both payments, then raise a receipt refund (Part C, A) for the duplicate amount. Note the reason as duplicate payment.

**Can I undo a receipt I recorded wrongly?** There is no delete. Raise a refund against that receipt, with a reason, and have a second officer approve it.

**How many instalments can I allow?** Between 2 and 36 monthly instalments, with a second officer's approval.

**Does the system tell me when a payment really reached the bank?** Not yet. Check your bank statement or gateway report.

---

**Related chapters:** [Chapter 2: Finance](02-FINANCE.md) · [Chapter 4: Procurement](04-PROCUREMENT.md) · [Chapter 7: Citizen Helpdesk](07-CITIZEN-HELPDESK.md) · [Chapter 10: Admin Settings](10-ADMIN-SETTINGS.md) · [Chapter 12: Glossary](12-GLOSSARY.md)
