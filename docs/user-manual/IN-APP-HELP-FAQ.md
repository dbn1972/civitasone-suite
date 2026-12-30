---
title: "CivitasOne In-App Help and FAQ"
doc_type: how-to
status: in-review
owner: Platform Docs
segments: []
version: 1.0.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/user-manual/01-GETTING-STARTED.md through 19-MUNICIPAL-REVENUE-REFUNDS.md
  - docs/admin-guide/ADMINISTRATOR-GUIDE.md
  - docs/DEFECT-REMEDIATION-REPORT.md
---

# CivitasOne In-App Help and FAQ

> Quick answers to common questions and problems. Every answer is based on how the system behaves today, including what it does **not** do. Status of known defects is as of the defect register v0.1 (2026-12-01); check [DEFECT-REMEDIATION-REPORT.md](../DEFECT-REMEDIATION-REPORT.md) for the current state before telling anyone a problem is fixed.

## How to use this page

- Find your topic; read the question that matches your message or problem.
- Answers marked **Known limit** describe a feature that is missing, in test mode, or defective. Do not describe these as working to colleagues, citizens or auditors.
- If nothing here helps, use **Escalation** at the end.

## Before you start

- Press `Ctrl + K` to search for a screen, or `?` for shortcuts. The **Ask** assistant answers "how do I" questions but does not decide policy or tell you what the system enforces.
- Roles and who-can-approve are in [ROLE-QUICK-REFERENCE.md](./ROLE-QUICK-REFERENCE.md).

---

## 1. Signing in and getting around

**I cannot sign in with my government single sign-on (NIC SSO, ePramaan, DigiLocker, SAML).**
**Known limit.** These are not working (DEF-86). The SSO pages show configuration only and sign-in will not complete. Use the standard CivitasOne sign-in. See [10-ADMIN-SETTINGS.md](./10-ADMIN-SETTINGS.md).

**My invite or new account is refused.**
Staff email addresses must end in `.gov.in` or `.nic.in`. A duplicate email in your office is also refused. Check the address, then ask your administrator.

**I reset my password and the link stops working.**
Reset links are limited to 3 requests per 15 minutes per person. Wait and request once.

**A menu item or module is missing.**
You may not hold the role, or your office has the module switched off. After an administrator changes modules or roles it can take up to a minute to appear; refresh. See [10-ADMIN-SETTINGS.md](./10-ADMIN-SETTINGS.md).

**I switched a module off but people can still reach it.**
**Known limit.** Module switches tidy the menu; they are not a security control. Enforcement defaults to "off" and fails open in several cases (DEF-67, administrator guide §6). Do not rely on a switch to lock data away.

**I set up two-step sign-in. Is it enforced?**
**Known limit.** Only authenticator-app codes work. Text and email options may appear but never send a code (DEF-61). Whether the code is required at every sign-in is unconfirmed. Do not tell an auditor it is enforced until your platform operator confirms.

**Where is the language setting?**
Chapter [01-GETTING-STARTED.md](./01-GETTING-STARTED.md), "Choosing Your Language". The visitor screens are English only ([16-VISITORS.md](./16-VISITORS.md)).

---

## 2. Approvals and notifications

**"You raised this item..." or "You decided an earlier step of this item..." appears when I try to approve.**
This is separation of duties working as designed. A different officer must take the step. For purchase indents, purchase orders, procurement plans, PO amendments, payroll runs and meeting decisions, the person who started the item can **never** approve it, not even a super administrator. See [14-APPROVALS-NOTIFICATIONS.md](./14-APPROVALS-NOTIFICATIONS.md).

**"This step is for an officer with a different responsibility."**
You can read the item but your role does not match the step. Ask your administrator whether you should hold that role.

**Does the system check approval limits (for example, "up to Rs. 50,000")?**
**Known limit.** No. Authority limits can be defined but the approval engine does not check them (DEF-35). Amount tiers must be built into the approval definition and tested with the simulator by your workflow administrator. Follow your office's delegation of powers yourself.

**I rejected a payroll run (or asset disposal). Is the payroll run now cancelled?**
**Known limit.** The approval ends, but Payroll or Assets is **not told** (DEF-31). Correct or cancel the record in its own module.

**Can I let a colleague approve while I am on leave?**
Yes. **Workflow → My delegations → New delegation**. Pass on only roles you hold, pick the colleague, give a start and end date (required, at most 90 days). Revoke from **Active and upcoming**. A delegation from the person who submitted the item is refused.

**A notification says Delivered but the person says they got no email.**
**Known limit.** In set-ups without a real mail service, email is marked **Delivered** although nothing was sent (DEF-18). SMS, WhatsApp and push show a clear "not configured" failure instead. Ask your administrator whether real email and SMS are connected. Even where they are, **Delivered** means accepted by the provider, not received (DEF-77). Do not use notifications as the only way to serve a legal notice.

**I rejected something by mistake.**
Reject cannot be undone. Raise the request again.

---

## 3. Finance

**"You lodged this bill, so another officer must pass it" or I cannot release a payment.**
By design. The person who lodged or passed a bill cannot release the payment, and a person cannot reverse their own entry. See [02-FINANCE.md](./02-FINANCE.md).

**My three-way match fails.**
The bill may not exceed the PO or the delivery. Check the PO and GRN references and the quantity and price, then correct the bill or take it up with the vendor.

**The treasury advice shows a reference starting with SANDBOX.**
**Known limit.** Treasury (PFMS) runs in test mode. These references are synthetic (DEF-88). Do not quote them to a vendor or treasury and do not treat them as proof of payment.

**Are GST and TDS computed correctly?**
**Known limit.** The rates and codes are unverified placeholders pending chartered accountant sign-off (DEF-39). Check tax by hand before filing. Also, an e-invoice may carry a mock IRN and QR unless live mode is on (DEF-19): confirm with your administrator before sending e-invoices.

**Can the same vendor bill be entered twice?**
**Known limit.** In some offices the duplicate vendor-bill-number refusal is off (DEF-48). Search before you lodge.

**Can I part-pay a bill?**
No. A bill is paid in full, once. And after release, confirm the bank reference with the bank; it is not shown automatically.

**Does a grant or project "Released" mean the bank paid?**
**Known limit.** No. It records an instruction with a system-generated transaction number, not a bank reference (DEF-26). Confirm with the bank. Project fund releases are created already approved (DEF-28): apply your own approval outside the system. See [05-PROJECTS-GRANTS.md](./05-PROJECTS-GRANTS.md).

---

## 4. HR and payroll

**The pay shown does not match the Pay Commission table.**
**Known limit.** The pay matrix in the system is a temporary stand-in, not the official 7th Pay Commission table, and annual increments by matrix are off (DEF-90). IDA and UGC scales are missing. Fix pay by hand and check it. Choosing a pay rule pack changes labels only.

**I completed a transfer. Why is pay and the drawing officer unchanged?**
**Known limit.** Postings and transfers do not update pay setup or the DDO (DEF-74). Update them yourself.

**Why do the gratuity figures differ?**
**Known limit.** Payroll, the HR settlement and the establishment office use three separate routes (DEF-72). Have the accounts officer confirm the figure before paying.

**The payroll run never shows "paid".**
Rely on **disbursed**. "Paid" and "cancelled" cannot be reached (DEF-51).

**Can I edit an employee's service book from its screen?**
No; it is read-only. Corrections go through HR. See [03-HR-PAYROLL.md](./03-HR-PAYROLL.md).

**GPS attendance says I am outside the geo-fence.**
See "What if I'm outside the geo-fence?" in [11-MOBILE-APP.md](./11-MOBILE-APP.md). Ask HR for regularisation.

**I worked offline in the field service app. Will it arrive?**
**Known limit.** The field-service offline sync is not working: pushed operations stay pending and are never applied (DEF-65). Do not rely on it; keep a manual record.

---

## 5. Procurement, stock and assets

**Does a high-value PO wait for legal clearance?**
**Known limit.** No (DEF-32). Get clearance on paper or by eOffice note before issuing.

**Does the tender award create a contract, and are tender approval tiers by value enforced?**
**Known limit.** No to both (DEF-91). Check the right authority approved, by hand, and register the contract yourself ([17-CONTRACTS-LEGAL.md](./17-CONTRACTS-LEGAL.md)).

**Is earnest money checked when a bid is submitted?**
Not as far as the manual confirms (⚠ ASSUMPTION, [04-PROCUREMENT.md](./04-PROCUREMENT.md)). Confirm EMD before opening the bid.

**Stock quantity looks doubled after a goods receipt.**
**Known limit.** Two stock registers (older Stock, newer Inventory) can both take the same receipt for some tenants (DEF-09). Use one register per store and check the quantity after the first receipts. See [08-STOCK-ASSETS.md](./08-STOCK-ASSETS.md).

**Why did a physical count change stock without approval?**
**Known limit.** Counts in the older Stock register adjust quantities directly (DEF-49). Use the Inventory cycle count where approval is needed; the person who records a count cannot approve it.

**Assets registered from a PO have the wrong category, life and date.**
**Known limit.** Automatic registration uses fixed defaults: an IT category, 5-year life, 20 per cent straight-line, today's date, one asset per line (DEF-50). Correct each asset and tag units separately.

**A transfer, disposal or depreciation showed success but nothing changed.**
**Known limit.** If the background step fails, the screen may still show success (DEF-30). Check the asset's history.

---

## 6. Establishment, meetings and documents

**Is the green "sign" a legal electronic signature?**
**Known limit.** No. It records who approved and when. Aadhaar eSign and DSC options do not produce a legally valid signature (DEF-78). Use your normal signing practice. The same applies to contract signing and dak approvals.

**The video-meeting link, PIN and dial-in do not connect.**
**Known limit.** They are placeholders (DEF-82). Put a real link in the Venue box.

**Will I be warned when a file or RTI reply is overdue?**
**Known limit.** No alert is raised (DEF-59). Keep your own watch. See [06-ESTABLISHMENT.md](./06-ESTABLISHMENT.md) and [07-CITIZEN-HELPDESK.md](./07-CITIZEN-HELPDESK.md).

**I uploaded a file to the Document Library. Where is the download button?**
**Known limit.** There is none. The library records the name, size, tags and folder; the file's contents are not stored for download (DEF-64). Keep the original in your office's safe place. See [15-DOCUMENTS-KNOWLEDGE.md](./15-DOCUMENTS-KNOWLEDGE.md).

**I shared a document with one person. Is it private to them?**
**Known limit.** No. Sharing records are not checked when others open files; any colleague with the document permission can see any file's details (DEF-34). Do not put confidential material in the library on the assumption that sharing protects it.

**Are library uploads scanned for viruses?**
**Known limit.** No, only blocked file endings are checked (DEF-47). Scanned batches from bulk scan are scanned.

**Do retention rules archive or delete documents?**
**Known limit.** No. They only record the rule; there is no legal hold (DEF-70). Your records officer must dispose of records and record it.

**Does search look inside documents?**
No. Search covers titles only.

---

## 7. Citizen services, helpdesk and RTI

**Where is the official grievance or RTI record?**
**Known limit.** Grievances and RTI are held in more than one place with different statuses and no single system of record (DEF-73). Agree on one register per case type in your office.

**There is no Escalate, Transfer or Reopen on a helpdesk ticket.**
Correct. Ask a helpdesk administrator ([07-CITIZEN-HELPDESK.md](./07-CITIZEN-HELPDESK.md)).

**I cannot see a citizen's phone number.**
Personal details are hidden by default. Where you have permission you can reveal them for a stated reason; the reveal is recorded.

**I cannot close a grievance or cancel a service request.**
An administrator must do it. The same applies to recording an RTI first-appeal decision.

**A helpdesk ticket is not in the combined case register.**
**Known limit.** The register fills only when cases are added by hand; tickets are not added automatically (DEF-33). Register them yourself.

---

## 8. Visitors and privacy (read before promising anything to a visitor)

**A visitor asks us to delete their personal data. Can I tell them it is done?**
**No. This is an open critical defect (DEF-01).** If the request is made using the visitor's **phone number**, the lookup fails to find the record and nothing is erased, yet the system still reports the request as accepted and sends an "erasure accepted" message. The data is retained. **Do not promise a visitor their data has been erased.** Pass each such request to your data protection officer and have them check and act by hand. See [16-VISITORS.md](./16-VISITORS.md), "A visitor's request to delete their data may not work".

**Are visitor photographs deleted the day after they leave?**
**No.** The stated 24-hour deletion after check-out is not implemented (DEF-22). Photos stay until the general retention period (365 days by default) or a completed erasure request.

**Does the visitor's phone number stay anywhere after retention?**
**Yes.** A copy remains in the consent record, which the purge does not cover (DEF-13). Badge details and the evacuation list may also hold readable personal details and may not be cleared on erasure (DEF-42). Destroy printed badges and evacuation lists after use.

**Can a visitor register online?**
No. A staff member raises the request. DigiLocker and Aadhaar face match work only if your office has switched them on (⚠ ASSUMPTION).

**What about other people's data erasure (customer profiles, loyalty)?**
**Known limit.** In the customer-data service, erasure leaves the profile and events behind and downstream services are not told (DEF-04). Do not tell a person that their record was erased until your data protection officer has verified it. Some municipal and refund records also hold Aadhaar, names and phone numbers unencrypted (DEF-10, DEF-11, DEF-12): restrict who opens them.

---

## 9. Municipal services, revenue and refunds

**A fee shows paid. Was the money received?**
**Known limit.** Not necessarily. The system saves the reference you type and does not check with finance, the bank or the gateway (DEF-02). Verify the reference yourself before recording it. BBPS is not connected to the live network. See [19-MUNICIPAL-REVENUE-REFUNDS.md](./19-MUNICIPAL-REVENUE-REFUNDS.md).

**Can I issue a street vendor licence once the fee is entered?**
Only after you have seen the payment. The system accepts any transaction ID (DEF-03). Approving a renewal, zone transfer, cancellation or surrender records the decision but does **not** change the licence (DEF-57); update the licence through your administrator. Licences do not expire automatically.

**I recorded a refund. Was the citizen paid? Can I undo it?**
**Known limit.** A refund payout is a record, not a bank transfer; you pay through your bank or treasury and record the bank reference (DEF-83). "Reconciled" is a manual tick. Payouts are not posted to the ledger (DEF-24). A completed refund cannot be reversed. The refund is not checked against the original payment and a second request for the same payment is not blocked (DEF-15), so check for earlier refunds. The same officer who approves can also record payout and reconcile (DEF-08).

**Revenue reports and the ledger do not agree.**
**Known limit.** Demands, adjustments, waivers and write-offs are not posted to the accounts; only receipts and approved receipt refunds are (DEF-25). Your accounts team must reconcile.

**Why can I not record an advance payment?**
A payment cannot be more than the balance due.

---

## 10. Contracts, legal, inspection

**The contract is past its end date but still Active.**
**Known limit.** Contracts do not expire automatically; reminders at 30, 14 and 7 days are not sent and milestones are not marked overdue (DEF-53). Use the **Expired (open)** counter and close them by hand. Renewal does not extend the old record: register a new contract. See [17-CONTRACTS-LEGAL.md](./17-CONTRACTS-LEGAL.md).

**Does the contract approval level depend on value?**
**Known limit.** No, it is advisory (DEF-36). Any authorised administrator can approve any value, and amendments after activation need no second approval. Record who approved each change on the file.

**Will the system warn me of a statutory filing deadline?**
**Known limit.** Limitation alerts all fire when the date is entered, not 30, 15 and 7 days before (DEF-58). Keep your own diary.

**Can I complete an inspection with the checklist unanswered?**
**Known limit.** The system does not check completeness (DEF-54). Check the checklist before pressing **Complete**. Risk scores are the same for every entity, licences do not expire automatically, CAPA is not created or marked overdue automatically, penalties are not collected or posted to Finance, and prosecution referrals are not sent to Legal. See [18-INSPECTION.md](./18-INSPECTION.md).

---

## Common problems at a glance

| You see | Likely reason | What to do |
|---|---|---|
| "Composition blocked" turning a module off | Another module depends on it | Turn the dependent module off first |
| "Requires approval" changing modules | Platform has switched on approval for module changes | Ask the operator to raise a plan application |
| Cannot remove an administrator | Last active tenant administrator | Add another first (keep two) |
| Cannot change my own roles | By design | Ask another administrator |
| Role refused | Platform-level role, or admin-tier role you do not hold | Ask the platform operator |
| "This item has already been decided." | Someone else decided first | Refresh the list |
| Screen shows success but nothing changed | Background step failed silently in some modules (DEF-30, DEF-56) | Check the record in the list or history |
| Rows show "Unknown employee" | Details failed to load | Refresh and try again |

## Escalation

Contact your office administrator; they contact the platform operator. Give: your office name, what you did, the exact message shown, and the time. For role or sign-in problems give the person's email, never their password. If you think a limit above has been fixed, ask the platform operator to check the current defect register before you change how you work.

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Defect status taken from DEFECT-REMEDIATION-REPORT v0.1 (2026-12-01); no per-defect fix status was found in that report | Platform/QA | open |
| 2 | EMD check, DigiLocker and Aadhaar face match availability, and delivery of real email and SMS are per-office and unconfirmed | Platform | open |
| 3 | Where an answer says "see chapter", wording of screen labels follows that chapter, which flags its own unverified labels | Platform Docs | open |

## Related

- [00-INDEX.md](./00-INDEX.md), [TRAINING-CURRICULUM.md](./TRAINING-CURRICULUM.md), [ROLE-QUICK-REFERENCE.md](./ROLE-QUICK-REFERENCE.md)
- `docs/admin-guide/ADMINISTRATOR-GUIDE.md`, `docs/DEFECT-REMEDIATION-REPORT.md`
