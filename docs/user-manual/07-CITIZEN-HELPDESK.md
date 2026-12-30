---
title: "Citizen Services and Helpdesk"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/crm/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/citizen/
  - apps/web/src/app/(app)/helpdesk/
  - apps/web/src/app/(app)/crm/
  - apps/web/src/messages/en.json
---

# Chapter 7: Citizen Services & Helpdesk

> Handle requests from the public (grievances, service requests, Right to Information applications) and run the support helpdesk.

---

## Who uses this chapter

- **Citizen-services and CRM officers** register and work grievances, service requests and RTI applications.
- **Helpdesk agents and administrators** work support tickets and watch service targets.
- **Public Information Officers (PIO) and appellate authorities** answer RTI applications and decide appeals.
- Citizens themselves use the public portal. This chapter describes the officer's side.

## Before you start

- You need a CRM, citizen-services or helpdesk permission. If a button is missing, you do not have that permission or the record is in a final state.
- Closing a grievance, and closing or cancelling a service request, need an administrator. Recording a first-appeal decision on an RTI request also needs an administrator.
- Personal details of citizens (phone, email, name) are hidden by default. Where you have permission, you can reveal them for a stated reason, and the reveal is recorded.

## Which screen should I use?

The system has more than one screen for grievances and for RTI. They are separate registers. A record entered in one does not appear in another, and their status names differ.

| Task | Screen | Statuses you will see |
| --- | --- | --- |
| Staff-logged grievance in the official register | **CRM, Grievances** | Registered, Forwarded, Attended, Disposed, Appeal |
| Grievance filed through the citizen area | **Citizen Services, Grievances** | Registered, Assigned, In progress, Resolved, Closed, Reopened |
| Support ticket for a citizen | **Helpdesk, Citizen Tickets** | Open, Assigned, Investigating, Resolved, Closed |
| RTI application logged by staff | **CRM, RTI Requests** | See the RTI section |
| RTI application filed in the citizen area | **Citizen Services, RTI Applications** | See the RTI section |

Agree one register for each type of case in your office and use only that. Do not count a case twice when you report.

---

## Grievances

### Register a grievance (CRM)

1. Open **CRM**, then **Grievances**, and select **+ New Grievance**.
2. Under **Citizen Details**, enter **Full Name**, **Phone** and **Email**. If this citizen is already in your contacts, search and link the existing contact so repeat complaints stay on one record.
3. Under **Grievance Details**, choose the **Category**, **Priority** (Low, Normal, High, Urgent), **Subject** (one line) and **Description**.
4. Select the save button. If you leave the page with unsaved text, the system asks whether to **Discard** or **Keep editing**.

The grievance gets a reference number made of a code, the year and a six-digit number. It starts as **Registered**.

### Work a grievance

Open the grievance. The actions you can use depend on its status:

- **Forward**: send it to another department or office. Enter the **Department / Office**.
- **Resolve**: enter the **Resolution** (how it was resolved). The status becomes **Disposed**.
- **First Appeal**: record the **Reason for appeal**. The grievance becomes **Appeal** and moves to Urgent priority.
- **Close**: an administrator closes the grievance. It is marked Disposed.

A disposed grievance is read-only. If two people work on the same grievance, the system tells you it was changed by someone else and loads the latest version; review it and try again.

### Grievance filed in the citizen area

Open **Citizen Services**, then **Grievances**. The official register lists grievances with status, with **Register grievance** to add one. A new grievance is sent to a department based on its category, for example water, electricity, health or roads. A grievance not picked up within seven days is escalated automatically. The screen shows a data protection notice (DPDP Act 2023) when a grievance is registered.

On **Citizen Service Requests** you can open a request and **Add action** (Acknowledged, Forwarded, Information sought), then **Resolve**, **Escalate** or **Reopen**.

---

## Service requests

### Log a service request

1. Open **CRM**, then **Service Requests**, and select to add a new request (**New Service Request**).
2. Under **Citizen Details**, enter name and either a phone number (10 digits) or an email. One of them is needed so the citizen can be told the outcome.
3. Under **Request Details**, pick the **Service Type**, **Priority**, **Received via** (walk-in or counter, phone, online portal, email or letter), **Target resolution date**, **Subject** and **Description**.
4. Save. The request starts as open.

The system can warn you if the same citizen already has an open request.

### Work a service request

Open the request. You will see these actions:

- **Assign** or **Reassign**: choose an active officer. Only a manager can assign.
- **Start work**: moves it to in progress.
- **Mark pending**: use when waiting on the citizen or another department, and say what it is waiting on.
- **Resolve**: record how it was fulfilled. The citizen is notified by email, or by SMS if there is no email. If there is neither, the screen tells you the citizen was not notified.
- **Close** (final, administrator) or **Cancel request** (final, administrator).

A closed or cancelled request cannot be changed.

---

## RTI applications

RTI means the Right to Information Act 2005. The answer is due 30 days after the application is received.

### Log an RTI request (CRM)

1. Open **CRM**, then **RTI Requests**, and select **+ New RTI Request**.
2. Under **RTI Details**, choose the **Section**, **Department / Public Authority**, a one-line **Subject**, and the **Description / Particulars Sought**.
3. Under **Applicant Details**, enter **Full Name** and **Contact** (a 10-digit mobile or an email).
4. Enter **Date of Receipt** (leave blank for today; the 30 days are counted from it, and a future date is refused) and **Mode of Receipt** (online, post, email, in person, by hand).
5. Under **Application Fee**, mark whether the fee is paid and enter the amount. Enter 0 for an applicant who is exempt (for example below poverty line).
6. Select **File RTI Request**.

The list page shows counts for open, overdue and critical requests (less than 7 days left).

### Respond, forward and appeal

Open the request and use the actions that are shown:

- **Respond**: record the **Response to applicant**.
- **Forward**: transfer to another public authority or department under section 6(3). Enter the **Department / Office**. The 30-day clock does not restart. The system warns you if the 5-day transfer window has passed.
- **First Appeal**: record a first appeal on the applicant's behalf (use only when the applicant has appealed).
- **Record FAA decision**: an administrator records the First Appellate Authority's decision (Appeal allowed, partly allowed or dismissed) and the order text. This can be recorded only once.
- **Record second appeal**: enter the Information Commission reference.
- **Dispose**: close the request with a **Reason for disposal**.

A disposed RTI request is read-only.

### RTI in the citizen area

Open **Citizen Services**, then **RTI Applications**. The page shows counts (Due, Replied, Open, Overdue, Appeals). You can **Register RTI**, **Transfer** an application to another public authority (the system notes the transfer should be made within 5 days), record the PIO response, **File appeal**, and **Record decision** for a first appeal (Allowed, Partly allowed, Rejected, Remanded to CPIO).

---

## Helpdesk tickets

### What you will see

Open **Helpdesk**. The dashboard shows Total Tickets, Open, In Progress, Resolved / Closed, SLA Breached, SLA Breach % and Avg Resolution. From it you can open **Citizen Tickets**, the **SLA Queue**, **Citizen Ticket Reports**, the **Service Catalogue** and the **Internal Helpdesk** (staff operations queue).

### Create a ticket

1. Open **Helpdesk**, then **Citizen Tickets**, and select **New Ticket**.
2. Choose the **Channel** (web, email, phone or walk-in).
3. Enter the **Requester** (name of the citizen reporting the issue), a brief summary, and a full description.
4. Set the **Priority**: Low, Medium, High or Critical.
5. Submit. The ticket gets a number.

For a staff matter, such as a printer fault, open **Internal Helpdesk** and select **New Internal Ticket**.

### Handle a ticket

1. Open the ticket. You can read the conversation and add a message (public reply or internal note).
2. Select **Assign to agent** and pick the agent, then confirm with **Assign**.
3. Select **Start investigation** when work begins.
4. Select **Resolve**, describe how it was resolved, and confirm with **Mark resolved**.
5. Select **Close** and confirm with **Close ticket** when the matter is finished.

Order is fixed: open or assigned, then investigating, then resolved, then closed.

### Service catalogue requests

Open **Helpdesk**, then **Service Catalogue** to browse services and raise a request. **My Requests** tracks your own requests and their targets. **Request SLA Breach Report** lists requests that have breached, or are at risk of breaching, their target.

### Service targets (SLA)

The **SLA Queue** groups tickets as Within SLA, Due Soon or SLA Breached, sorted by priority. The built-in targets, if your office has not set its own, are:

| Priority | First response | Resolution | Warning before breach |
| --- | --- | --- | --- |
| Critical | 30 minutes | 4 hours | 1 hour |
| High | 1 hour | 8 hours | 2 hours |
| Medium | 4 hours | 24 hours | 8 hours |
| Low | 8 hours | 48 hours | 24 hours |

Your administrator can set different targets. ⚠ ASSUMPTION — verify which screen offers SLA settings; none is visible in the officer menus.

---

## Common problems

| What you see | What it means | What to do |
| --- | --- | --- |
| "Changed by someone else" message | Another officer updated the same record | Read the reloaded record and repeat your action |
| No Close button on a grievance or service request | Closing needs an administrator | Ask a CRM administrator |
| Citizen was not notified | The request has no email or phone | Add contact details next time; inform the citizen another way |
| Phone number refused | Not a valid 10-digit Indian mobile number | Re-enter without spaces or the country code |
| RTI date of receipt refused | The date is in the future | Use the actual date received, or leave blank |
| Cannot forward RTI after several days | The 5-day transfer window under section 6(3) has passed | Respond to the applicant, or check with your PIO |
| A case you filed is missing from another register | The registers are separate | Search the register you used |
| Contact details show as hidden | Personal data is masked by default | Use the reveal option if your role allows it; give a reason |
| Ticket cannot be moved to Closed | It has not been resolved yet | Resolve it first |

---

## Not yet available or limited

- **Separate registers.** Grievances and RTI are held in more than one place, with different status names and no link between them. There is no single official record yet. Choose one register per case type in your office.
- **RTI overdue alerts.** The system tracks the 30-day deadline on RTI screens, but it does not send an alert when an application becomes overdue. Check the Overdue count each day.
- **Grievance deadlines.** Grievances logged by staff do not have an automatic deadline engine. Only a due date you set. Grievances in the citizen area escalate automatically after seven days.
- **Appeal levels.** For grievances, "Escalate" and "First Appeal" do the same thing, and there is no second appeal. RTI does have a second appeal.
- **Routing.** In the citizen area, the department and priority of a grievance come from fixed keyword rules that your office cannot change.
- **Helpdesk actions.** The ticket screen has no Escalate, Transfer or Reopen button. Ask a helpdesk administrator.
- **Citizens tracking their own request.** The public tracking pages depend on how your office has set up the citizen portal. ⚠ ASSUMPTION — verify.
- **Customer data, loyalty and recommendations** are not part of the officer menus described here.

---

## Common Questions

**Q: A citizen says they received no reply, but we sent one.**
A: Open the request and check the history of actions for the date of the reply and where it was sent.

**Q: A grievance went to the wrong section.**
A: Use **Forward** and name the correct department or office.

**Q: Can citizens see who is handling their request?**
A: ⚠ ASSUMPTION — verify what the citizen portal shows. Progress updates and actions you record are part of the history.

**Q: How long do we have to answer an RTI?**
A: 30 days from the date of receipt. A transfer to another authority does not restart the clock.

**Q: Where do I raise a problem with my own computer or office facility?**
A: Use **Helpdesk**, then **Internal Helpdesk**, then **New Internal Ticket**.

---

*Related chapters: Chapter 5 (Projects and Grants), Chapter 6 (Establishment), Chapter 10 (Admin and Settings).*
