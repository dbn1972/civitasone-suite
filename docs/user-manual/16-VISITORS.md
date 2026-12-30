---
title: "Visitor Management"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/visitor/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/visitor/page.tsx
  - apps/web/src/app/(app)/visitor/host/HostPortal.tsx
  - apps/web/src/app/(app)/visitor/host/new/page.tsx
  - apps/web/src/app/(app)/visitor/guard/GuardConsole.tsx
  - apps/web/src/app/(app)/visitor/admin/AdminConfig.tsx
  - apps/web/src/lib/auth/roleGuard.ts
  - apps/web/src/messages/en.json
---

# Chapter 16: Visitor Management

> Invite visitors in advance, let the guard check them in and out at the gate, and keep a record of who is inside your premises.

---

## What this chapter covers

Visitor Management has three working areas, shown as cards on the **Visitor Management** home page ("Gate operations, host approvals and premises policy, one place"):

| Card | Who uses it | What it is for |
|---|---|---|
| **Host Portal** | Officers who receive visitors | Approve or reject visit requests raised for you, and see your expected visitors for the day |
| **Guard Console** | Security staff at the gate | Verify passes at the gate, see who is expected today, and see who is inside now |
| **Admin Configuration** | Your office's administrator | Set visitor policy: retention, approvals, overstay and pass rules |

The home page also shows three counts: **Awaiting Approval**, **Expected Today** and **Approved, upcoming**.

---

## Before you start

- **Host (any officer who receives visitors):** you can raise a visit request and approve or reject requests that name you as the host. You cannot approve another officer's visitor. Protocol officers and security administrators can approve for anyone.
- **Guard Console:** needs the security administrator permission, or the gate terminal permission. A plain employee permission does not give you the Guard Console. If you open it without the permission you are sent back to the Visitor home page.
- **Admin Configuration:** only the office administrator.
- **VIP visitors:** only a protocol officer or security administrator can mark a visitor as VIP.
- A visitor on the blacklist cannot be registered. Blacklist entries need two different people: one to add and another to approve.

---

## Invite a visitor (host pre-registration)

### What you'll see:

Open **Visitor Management → Host Portal**. You see **Awaiting Your Approval** and **Expected Today** lists, with each visitor's name, premises, purpose and scheduled time. A button **Raise a visit request** starts a new invitation.

### Raise a visit request

1. In the Host Portal choose **Raise a visit request**.
2. On the **Raise a visit request** screen, fill in:
   - **Visitor name**
   - **Visitor mobile number** (10-digit Indian number, for example 98765 43210)
   - **Visitor email** (optional)
   - **Visitor category**: **Standard**, **Contractor**, **Delegation** or **VIP** (VIP only if you hold the permission)
   - **Premises**: pick from the list
   - **Expected arrival**: a date and time in the future
   - **Purpose of visit**: a short line, for example "Review of drainage tender documents with the Executive Engineer"
3. Optionally fill in the **Identity document**: choose a type (**Aadhaar**, **Driving licence**, **Voter ID**, **Passport** or **Government employee ID**) and type the **Document number**. If you leave it as **Not provided**, the visitor can still be registered, but the blacklist check by document number is skipped. The number is used only for gate verification and blacklist checks, is stored securely, and is not shown again on screen.
4. Choose **Submit request**.
5. You see "Visit request for (name) submitted for approval" with a **Reference** number. Choose **Back to the Host Portal**.

When the request is approved a pass is issued for the visitor, with a ten-character pass number and a QR code for the gate.

### What can go wrong

| Message or symptom | What it means | What to do |
|---|---|---|
| "This visit request cannot be processed. Please contact the security office." | The visitor matched the blacklist. The reason is deliberately not shown | Contact the security office. Do not tell the visitor why |
| "The arrival time is outside the allowed booking window" | By default a visit must be booked from one hour to 30 days ahead | Choose a time inside the window |
| "Enter a valid 10-digit Indian mobile number" | The number is not in the right form | Correct the number |
| "Enter the document number, or set the document type to Not provided" | You picked a document type but left the number empty | Fill the number or choose **Not provided** |
| "You are not allowed to raise this kind of visit request" | For example, you chose VIP without the permission | Choose another category or ask a protocol officer |
| "Your role cannot raise visit requests" | Your permission does not allow it | Ask a security administrator to register the visitor |

If the visitor's name is only similar to a watchlist entry (not an exact match), the request is still accepted but is flagged for the guard to look at.

---

## Approve or reject a visit (host)

1. Open **Visitor Management → Host Portal**.
2. Under **Awaiting Your Approval**, find the request. The visitor's mobile number is partly hidden.
3. Choose **Approve**, and confirm at "Approve this visit?". Or choose **Reject**, type a **Reason for rejection**, and confirm at "Reject this visit?".
4. A message confirms, for example "Approved (visitor name)".

If a request is for another host, the page says "Raised for another host. Only that host (or an approver) can action it." A pending request that nobody acts on is reminded after about 4 hours and rejected automatically after 24 hours (your office may have changed these times). An approved visitor who does not arrive is marked as a no-show after a set time (normally 2 hours).

VIP requests skip the approval queue and are approved at once.

---

## At the gate: the Guard Console

### What you'll see:

Open **Visitor Management → Guard Console**. The page shows counts for **Expected Today**, **Inside Now**, **Overstays** and **Verified (session)**, and three areas: **Verify pass at gate**, **Expected today** and **Inside Now / On premises**.

### Check a visitor in

1. Open **Visitor Management → Guard Console**.
2. In **Verify pass at gate**, enter the **Gate terminal ID** (the identifier of your gate) and paste or scan the **Scanned pass token (QR)**. You are asked for both; if one is missing the screen says so.
3. Choose to verify. The result shows **Pass valid** or **Pass not valid**, with the visitor's name, category, location and **Valid until**. A visitor on the watchlist shows **Watchlist, review**: this does not block entry, so use your office's procedure for a watchlist match. A **Restricted** note marks restricted areas.
4. If the pass is valid, choose **Admit & check in**. Confirm "Admit this visitor?" with **Yes, admit visitor**.
5. You see a tick: "Checked in". The visitor now appears in **Inside Now**.

A pass that is revoked, expired or outside its valid time cannot be admitted. The message is "This pass cannot be admitted."

A badge is normally sent to the badge printer automatically at check-in, if your office has a printer set up.

### Check a visitor out

1. In **Inside Now** (also called **On premises**), find the visitor.
2. Choose **Check out**. Confirm at "Check this visitor out?".
3. The visitor leaves the list. You must have a valid gate terminal ID entered.

A visitor who stays past their pass time is flagged **Overstay**, and the overstay count rises. After a delay (normally 2 hours) an alert is raised.

### See who is expected and who is inside

- **Expected today** lists approved visits for today with visitor, category, location, purpose and scheduled time. The phone number is partly hidden ("Visitor phone (masked)").
- **Inside Now** lists everyone currently checked in. It shows names and times only; it does not show phone numbers, email or identity documents.
- Choose **Refresh** to update the lists.

If a list cannot load, the screen says so, for example "Live roster unavailable". Check your connection and try again.

---

## Other passes, badges and emergencies

These are handled by security and front-desk staff. Several of them have no screen in the web console yet, so ask your security administrator how your office uses them. ⚠ ASSUMPTION — verify screen label.

- **Group visit:** a group of 2 to 200 people can be registered together, and the group lead's scan checks them all in. Each member is screened separately, and one blocked member does not block the others.
- **Recurring pass:** for contractors and regular visitors; it can be suspended or revoked, and expires on its own.
- **Material pass:** records items brought in. Items are reconciled at exit, and a mismatch raises a security incident.
- **Vehicle pass:** records the type of vehicle and its parking slot. The same number plate cannot hold two active passes.
- **Badge:** a badge is printed at check-in by default. A revoked pass cannot be printed or admitted.
- **Evacuation:** in an emergency a security administrator or fire warden declares an evacuation. The system unlocks the turnstiles, sends an alert SMS, and gives a live list of who is still inside so that wardens can mark people safe. The list can be seen only by authorised staff, and only from your office's approved network addresses. If no address list has been set up, nobody can see it, so ask your administrator to confirm this before an emergency, not during one.

---

## Visitor policy (office administrator)

Open **Visitor Management → Admin Configuration**. You can change rules such as how long visitor data is kept, how quickly unapproved requests are rejected, overstay time and pass validity. Each setting has its own **Save**.

1. Change a value and choose **Save**.
2. Give a **Reason for this change**, which is kept in the audit trail.
3. For a set of ready-made settings, use **Vertical presets** (for example **District office**), review **Changes this preset will make**, give a **Reason for applying this preset**, and choose **Apply preset**. A preset overwrites the policy for your whole office, including data-retention time, so check it first.

If the screen says "Showing default policy" or "Live configuration couldn't be reached", saving is turned off until it reloads. If someone else changed the setting first, the screen refreshes and asks you to review.

---

## Privacy in plain words

- Visitor names, phone numbers, emails and document numbers are stored in scrambled (encrypted) form.
- The guard lists hide most of the phone number and never show the document number.
- Every time someone looks at a visitor's personal details, the system records it.
- The visitor's consent to being recorded is noted when the visit is requested.
- Personal details are replaced with "[PURGED]" after the retention time, which is 365 days by default and can be changed by your administrator.
- Scans of identity documents taken at the gate are deleted about one hour after they are uploaded.
- Check-in and check-out records are never edited or deleted.
- The system refuses to show a blacklisted person's reason to anyone who asks.

Please read the next section; some privacy promises are not yet fully working.

---

## Common problems

| Symptom | What it means | What to do |
|---|---|---|
| You cannot open the Guard Console | You do not have the security or gate permission | Ask your administrator |
| "Enter both the gate ID and the scanned pass token" | One of the two fields is empty | Fill both |
| "Gate terminal ID must be a valid UUID" | The gate ID is not in the right form | Copy the gate ID again from your administrator |
| "Pass not valid" | The pass is revoked, expired, not yet valid, or for a different gate or area | Do not admit; send the visitor to the host or reception to reissue |
| "Verification failed" | Verification could not complete | Try again; if it persists, contact the security administrator |
| A visitor is flagged **Overstay** | Past the pass end time | Follow your office's overstay procedure |
| The host cannot see a visitor's request | It names a different host | Ask the correct host or a protocol officer to act |
| "We couldn't load today's expected visitors" | The list could not load | Check your connection; choose **Refresh** |

---

## Not yet available or limited

- **A visitor's request to delete their data may not work.** If a visitor asks for their personal data to be erased and the request is made using their phone number, it can fail to find the record, yet the system still reports that the request was accepted and sends a confirmation message. Do not promise a visitor that their data has been erased. Ask your data protection officer to check each such request by hand.
- **Photos are not deleted a day after check-out.** The stated policy of removing a visitor's photograph 24 hours after they leave is not yet in place. Photos stay until the general retention period (365 days by default) or an erasure request is completed.
- **A copy of the visitor's phone number remains in the consent record.** This record is not cleared by the normal purge, so the number can outlast the retention time.
- **Badge details and the evacuation list may hold readable copies of personal details**, which are not scrambled in the same way and may not be cleared on erasure. Treat printed badges and evacuation lists as sensitive and destroy printouts after use.
- **No public self-registration.** A visitor cannot register themselves online. A staff member must raise the request.
- **Identity checks through DigiLocker and Aadhaar face match** work only if your office has switched them on. ⚠ ASSUMPTION — verify whether they are active in your office.
- **The visitor screens are in English only.**
- **The web console has no screens yet** for badges, group visits, recurring, material and vehicle passes, blacklist entries or evacuation. These are done through the gate devices or by your security administrator.

---

## Common Questions

**Can the guard see the visitor's phone number?**
Only the last digits. The inside-now list shows none.

**What if the visitor arrives earlier or later than planned?**
The pass has a valid-from and valid-until time. Outside it the pass is refused; ask the host to raise a new request.

**Can I approve a visitor that another officer hosts?**
No, unless you are a protocol officer or security administrator.

**Does a watchlist flag stop a visitor?**
No. It only warns the guard. A blacklist match blocks the request.

---

**Related chapters:** Chapter 10 Admin & Settings (permissions), Chapter 11 Mobile App, Chapter 7 Citizen & Helpdesk (grievances), Chapter 12 Glossary.
