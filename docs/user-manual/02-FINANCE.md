---
title: "Chapter 2: Finance"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/finance/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/finance/page.tsx
  - apps/web/src/app/(app)/finance/expenditure/bills/new/BillForm.tsx
  - apps/web/src/app/(app)/finance/payments/new/NewPaymentForm.tsx
  - apps/web/src/app/(app)/finance/budget/sanctions/new/page.tsx
  - apps/web/src/app/(app)/finance/accounting/journal-approvals/JournalApprovals.tsx
  - apps/web/src/messages/en.json
---

# Chapter 2: Finance

> Look after your office's money: budgets, sanctions, bills, payments, and the official account books.

**Who uses this:** finance officers (who prepare entries), accounts officers and finance administrators (who check and approve them), and read-only officers such as auditors.

**Before you start:** you need an account with a finance role. A finance officer prepares work. A finance administrator or accounts officer approves it. You cannot approve something you created yourself, and the officer who passed a bill cannot also release its payment. If a button you expect is missing, you probably do not have the permission; ask your office administrator.

---

## Finance Dashboard

### What you'll see:

Open **Finance** from the sidebar. The first screen is titled **Financial Management** and shows summary cards and charts for the current financial year.

| Item | What it tells you |
|------|------------------|
| **Ledger debits vs budget estimate (FY)** | How much has been booked against the budget estimate |
| **Expenditure on expense heads (FY)** | Spending recorded on expense heads this year |
| **Payments (MTD)** | Payments made so far this month |
| **Sanctions pending (incl. drafts)** | Sanctions still waiting for a decision |
| **Expenditure by Category** (chart) | Where the money went |

Use **Print** or **Export MIS (CSV)** at the top for a copy. Below the cards, **Finance Modules** links to Budget, Expenditure, Challans, Sanctions and Reports.

> The exact card names can differ slightly between versions of the screen. ⚠ ASSUMPTION — verify screen label.

---

## Budget

### What you'll see:

Open **Finance → Budget → Budget allocation**. Each row is a budget head for a financial year, with the amount allocated, the amount committed (promised) and the amount spent. Related screens under Budget are **Budget monitoring**, **Commitments**, **Revised estimates** and **Lapse statement**.

### Create or change a budget allocation

1. Open **Budget allocation** and select **+ New allocation**. (Only a finance officer or finance administrator sees this.)
2. Search and choose the **Budget head** (only expenditure heads are offered).
3. Enter the **Financial year**, for example 2026-27.
4. Enter **Amount to allocate (₹)** in rupees, up to two decimals.
5. Select **Save allocation**, then **Confirm allocation**.
6. A message says the allocation is being recorded. It appears in the list after a short moment.

> If the head already has an allocation for that year, the new amount replaces the old one. It does not add to it.

### Move money between heads (re-appropriation)

1. On **Budget allocation**, select **+ Re-appropriation with approval**.
2. Choose **Move money from (savings head)** and **Move money to**. You can only move up to the savings available in the source head.
3. Enter the **Amount (₹)**, the **Initiating officer**, the **Forward to officer**, a **Reason** and a **Justification note**.
4. Select **Review and submit**, then **Submit to eOffice**.
5. The request goes to the chosen officer as an eOffice file. The two budgets change only after the file is approved.

> If the screen says the request was saved but the file could not be raised, press **Submit** again to retry.

### Check what is left

Open **Budget monitoring** or **Commitments** to see allocated, committed, spent and available amounts for each head. Money is counted as "committed" when a bill is lodged, not when a sanction is approved. ⚠ ASSUMPTION — verify how your office reads the Commitments screen.

---

## Sanctions

### What you'll see:

Open **Finance → Budget → Sanctions** (called **Expenditure sanctions** in search). A table lists sanctions with their number, subject, amount and status.

### Create a sanction

1. Select **+ New Sanction** (title: **New Sanction**).
2. Enter the **Sanction number** and the **Subject** (what the money is for).
3. Choose the **Budget head**. The head must already have a budget for the year with enough unspent money.
4. Enter the **Amount (₹)**.
5. Save it. The sanction waits for approval.

### Approve or reject a sanction

1. Open the sanction.
2. A different officer from the one who created it selects **Approve sanction**, then **Approve**. Alternatively route it through eOffice file noting; the eOffice decision then approves it.
3. To refuse, select **Reject sanction**, give a reason (at least 3 characters) and confirm. Rejecting closes the sanction and commits no budget.
4. A sanction is decided only once. Approved, rejected and exhausted sanctions cannot be changed.

> Once approved, the sanction's amount is drawn down as bills are lodged against it.

---

## Bills

### What you'll see:

Open **Finance → Expenditure → Bills**. The screen is titled **Bill Processing**. It shows bills in process, total bills, value in the pipeline and paid bills.

### Lodge a new bill

1. Select **+ New Bill**.
2. Enter the **Bill / invoice number** and choose the **Vendor**.
3. Choose the **Budget / account head** and the **DDO** (drawing and disbursing officer).
4. Enter the **Gross amount (₹)** and the **Bill date**.
5. If the bill is for goods you ordered, enter the **PO reference** and **GRN reference** (both optional). This is what lets the system check that the bill agrees with the order and the delivery.
6. Select **Review & submit bill**, then **Submit bill**. You will see "Bill submitted for pre-audit."

The bill is refused if the head has no budget for the year, there is not enough budget left, the sanction is used up, or the accounting month is closed.

### 3-way match (what it means)

Before payment the system checks that three things agree: the purchase order (what you ordered), the goods received note, or GRN (what arrived), and the bill (what the vendor charges). The bill may not exceed the order or the delivery by more than a small tolerance; the usual default is 2 percent, and your office may set a different figure. If the bill is too high, it is put on hold with a warning. Bills with no purchase order, such as electricity bills, skip this check.

### Pass or reject a bill

1. Open the bill from the list.
2. An accounts officer or finance administrator selects **Pass bill** and confirms. Bills go through two stages (section, then accounts); each stage is a separate approval.
3. To refuse, select **Reject bill**, give the reason and confirm. A bill that is already passed or paid cannot be rejected.
4. If you lodged the bill, you will see "You lodged this bill, so another officer must pass it."

> **Duplicate bills:** the check that stops the same vendor bill number being entered twice is not switched on in every office. Search the Bills list for the vendor and number before you lodge a bill. See "Not yet available or limited".

---

## Payments

### What you'll see:

Open **Finance → Payments**. A table lists payments with payee, amount, date, mode and status.

### Release a payment

1. Select **New Payment**.
2. Under **Passed bill (beneficiary)**, choose the bill. Only bills that are passed and not yet paid are listed. Bills you created or passed are hidden, with a note that a different officer must release them.
3. **Amount (full bill net)** is filled in. You cannot pay part of a bill.
4. Choose the **DDO** and the **Payment mode**.
5. Enter the **Authorising officer and reason for this payment** (10 to 500 characters).
6. Select **Review & release payment**, then **Release payment**.
7. The payment is sent for processing and the bill becomes paid.

> Releasing a payment cannot be undone once it is submitted. Check the vendor's bank details first.

### See who did what

Open the bill or payment and look at the record. It shows who lodged the bill, who passed it and who released the payment.

---

## Journal Vouchers and the General Ledger

### What you'll see:

Open **Finance → Accounting → General ledger**. Each entry shows the date, narration, accounts, debit and credit.

### View entries

1. Open **General ledger**.
2. Use the tabs and search to narrow the list.
3. The cards at the top show the whole year. The totals at the foot cover only the entries you filtered.

### Post a manual journal

1. Open **Finance → Accounting → New journal voucher (JV)**.
2. Enter the date and narration, then add debit and credit lines. Total debits must equal total credits. You cannot post to a parent (summary) head.
3. Submit it. It waits for a checker; it does not reach the ledger yet.
4. A different finance administrator opens **Journal approvals** and selects **Approve and post**, then **Approve journal**. The voucher number is given at that point.
5. To refuse, the checker selects **Reject**, with a reason of at least 10 characters. Rejection is final.

> Most entries are made automatically when bills are passed, payments are released and receipts come in. You post a manual journal only for adjustments.

### Reverse an entry

1. In the **General ledger**, find the voucher and select **Reverse voucher**.
2. Confirm. A mirror entry cancels the original, which stays on record. A voucher can be reversed once only, and a person cannot reverse their own entry.

---

## Advances and Utilisation Certificates

### What you'll see:

Open **Finance → Expenditure → Advances** (screen: **Advance Management**) for money given out in advance, and **Utilisation certificates (UC)** for proof of use.

### Issue an advance

1. Select **+ New Advance**.
2. Enter the **Advance number** (must be unique), **Advance type** (officer or employee, vendor, or other party) and the **Payee**.
3. Enter the **Amount (₹)**, **Recovery due date**, **Purpose**, **Sanctioning authority** and the reason.
4. Select **Create advance**, then **Issue advance**. The cards show open, outstanding and overdue (more than 90 days) advances.

### Submit a utilisation certificate

1. Open **Utilisation certificates (UC)** and select the option to create a new one.
2. Enter the grant or sanction it relates to, the period and how the money was used. A UC cannot claim more than the sanction still allows, and its dates must be in order.
3. Submit. A finance administrator verifies it, or returns it for correction. A returned UC can be corrected and sent again.

⚠ ASSUMPTION — verify screen label for the UC create button.

---

## Receipts, Treasury and Cheques

### Record a challan (money received)

1. Open **Finance → Revenue → Challans** and select to record a new one (**Record Challan**).
2. Choose the **Receipt head**, enter the **Depositor** and the **Amount (₹)**. The **GRN number** is optional.
3. Select **Record challan**. The challan number is given automatically and the entry goes to the ledger and cash book.

### Deposits and cheques

- **Treasury → Deposits** lists deposits; open one to follow it.
- **Treasury → Cheques** lets you issue a cheque and follow it through presented, cleared or bounced. A cheque becomes stale after three months.
- **Reconciliation** compares your books with the bank statement and lists differences to fix.

---

## GST and Tax

Open **Finance → GST**. The screen is **GST / ITC Console**. Choose a filing period to see output GST, input GST, the GST ledger and the input tax credit (ITC) check for that period. If the ledger is very long, the screen warns that the list is cut off; narrow the period.

Tax deducted at source (TDS) is worked out when a vendor payment is prepared. Challans and returns are under **Finance → Statutory**.

> The GST rates and the TDS rate table are placeholders that a chartered accountant has not yet checked. Do not rely on them for filing until your office has had them verified.

---

## Closing a Period and the Year

- **Period close:** open **Finance → Period-Close Cockpit**. You can soft-close a month (only adjustment entries allowed), hard-close it (nothing allowed), or reopen it. Every step needs a written reason of 10 to 500 characters. Hard-closing and reopening need a finance administrator, and a reopen request may wait for a second officer.
- **Year-end close:** open the year-end close screen, choose the financial year and enter a reason. It records the 31 March lapse statement (unspent provision lapses) and sets opening balances for the next year. Only a finance administrator can run it.

---

## Reports

Open **Finance → Accounting → Financial statements** for the standard statements, **Statement set** for the full year-end set, and **General ledger** for entries. Every statement balances: total debits must equal total credits. If they do not, something needs correcting. Use **Print** or the export button on the screen.

⚠ ASSUMPTION — verify which statements (for example a cash flow statement) your version lists.

---

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| "You lodged this bill, so another officer must pass it" | You cannot approve your own work | Ask another accounts officer or finance administrator |
| Bill refused: no allocation or over-appropriation | The head has no budget, or not enough left | Ask for an allocation or a re-appropriation, then try again |
| Sanction exhausted | The sanction amount is already used up | Raise a new sanction |
| Bill on hold with a mismatch warning | The bill is higher than the order or delivery | Check the PO and GRN; correct the bill or ask the vendor |
| Payment refused: amount does not match | Only full payment of a bill is allowed | Pay the full bill net amount |
| Cannot release a payment | You lodged or passed that bill | A different officer must release it |
| "Period closed" or "period soft-closed" | That accounting month is locked | Ask a finance administrator to reopen it, or post in an open month |
| Journal cannot be posted: no budget provision or budget exceeded | An expense line has no budget left | Fix the allocation first |
| Cannot post to a head | It is a parent (summary) head | Choose a lower-level head |
| Posted entry is wrong | Posted entries cannot be deleted | Use **Reverse voucher** and post a correct entry |

---

## Not yet available or limited

- **Treasury (PFMS) payments run in test mode.** Treasury advice, salary bill and status checks return test references that begin with "SANDBOX". They are not real treasury references. Do not quote them to a vendor or the treasury, and do not treat them as proof of payment.
- **GST and TDS rates are unverified placeholders.** A chartered accountant has not signed them off. Check tax amounts yourself before filing.
- **Duplicate vendor bill check may be off.** In some offices the same vendor bill number can be entered and paid twice. Check before you lodge.
- **No part-payment.** A bill must be paid in full, once.
- **Bank confirmation of a payment is not shown automatically.** After you release a payment, confirm the bank reference with the bank. ⚠ ASSUMPTION — verify whether a payment reference appears on the payment record in your version.
- **Anomaly alerts** may not appear until the analytics service has data.
- **Write-off limit** for reconciliation differences is a provisional figure until your finance head sets it.

---

## Common Questions

**Q: A bill shows a mismatch. What do I do?**
A: Open the bill and check the PO and GRN references. The usual cause is a different quantity or price. Correct the bill or take it up with the vendor.

**Q: I posted a wrong journal. Can I delete it?**
A: No. Posted entries cannot be deleted. Use **Reverse voucher** to cancel it, then post the correct one.

**Q: The head shows no money left. What now?**
A: More has been committed than allocated. A re-appropriation or a new allocation is needed before new bills are accepted.

**Q: How do I see who approved something?**
A: Open the record. It shows who lodged, passed and released it.

**Q: TDS looks wrong on a bill.**
A: Check the vendor's category on the vendor record. The tax tables are placeholders, so ask your accounts officer to confirm the rate.

---

**Related chapters:** [Procurement](./04-PROCUREMENT.md) (orders and goods received), [HR and Payroll](./03-HR-PAYROLL.md) (salary payments), [Glossary](./12-GLOSSARY.md).

*End of Chapter 2 — Next: [Chapter 3: HR & Payroll](./03-HR-PAYROLL.md)*
