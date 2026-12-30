---
title: "Chapter 14: Approvals and Notifications"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/workflow/FRS.md
  - docs/specs/notification/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/messages/en.json
  - apps/web/src/app/(app)/approvals/page.tsx
  - apps/web/src/app/(app)/workflow/page.tsx
  - apps/web/src/app/(app)/workflow/my-tasks/page.tsx
  - apps/web/src/app/(app)/workflow/delegations/page.tsx
  - apps/web/src/app/(app)/notifications/page.tsx
  - apps/web/src/app/(app)/notifications/compose/page.tsx
  - apps/web/src/app/(app)/notifications/templates/page.tsx
  - apps/web/src/app/(app)/notifications/campaigns/page.tsx
  - apps/web/src/app/(app)/notifications/deliveries/page.tsx
---

# Chapter 14: Approvals and Notifications

> Find and decide the requests waiting for you, hand your approvals to a colleague while you are on leave, follow a request you sent, and send messages to staff, citizens and customers.

---

## Who uses this chapter

- **Every officer** who approves things (leave, purchase indents, purchase orders, payroll runs, bills, files). Use the **Approvals** screen.
- **Anyone who sends a request for approval** and wants to know where it has reached.
- **Notification administrators and office administrators** who send messages and manage message templates and campaigns.
- Everyone receives notifications. You do not need any setup to receive them.

---

# Part 1: Approvals

Your office has one list of everything waiting for your decision, whichever module it came from. Each request moves through one or more levels. Each level belongs to an officer with a particular responsibility.

## Before you start

- You can decide a step only if it is meant for your responsibility (for example, Divisional Accounts Officer). You can read other steps but cannot decide them.
- **You cannot approve something you raised yourself.** The system will tell you: "You raised this item, so you cannot approve, return or reject it. It is waiting for another officer."
- **You cannot decide two steps of the same request.** If you decided an earlier step, another officer must decide the next one.
- If a step is assigned to a particular officer, only that officer (or their delegate) can decide it.
- Every decision is recorded in the approval trail with your name and cannot be undone.

## Find your pending approvals

### What you'll see:

Open **Approvals** from the sidebar. The subtitle reads "Everything waiting for your decision, from every module: one list, one set of actions." There are three tabs:

- **Waiting for me**: items you can decide now. Overdue items are listed first.
- **Sent by me**: items you raised that are waiting for another officer.
- **Done by me**: decisions you recorded in the last 30 days.

`[Screenshot: Approvals page with three tabs and filter chips]`

Each row shows the item (for example "Approve purchase order PO-123"), the amount, who sent it, the level it is at ("Level 2 of 3"), and when it is due ("Overdue by 2 days", "Due today", "Due in 2 days"). A badge shows how many items are waiting for you.

### Narrow the list

1. Use the quick filter chips: **All**, **Overdue** or **Due today**.
2. Or use **Filter the list**: search by reference, subject or sender; pick a **Module** (Procurement, Leave, Payroll, Finance, Establishment, Other), a **Type** (Purchase indent, Purchase order, Purchase order amendment, Procurement plan, Leave application, Payroll run, Bill, File), the **Due** period, or an amount range in rupees.
3. Tap **Clear filters** to start again.

If the list is long, only the first batch is shown. Search by reference to find the others.

## Decide an approval

1. On the **Waiting for me** tab, tap an item. A decision panel opens ("Select an item to see its details and decide.").
2. Read the **Key facts**: reference, amount, raised by, raised on, current stage and due date. For leave, you also see the leave type and dates. For a payroll run, you see the pay period and number of employees.
3. Read **Checks before you decide**. For a payroll run, the system warns if employees have no basic pay or have arrears above the review limit.
4. If the details are not complete, tap **Open the full record** and check it before you decide.
5. Read the **Approval trail** to see who has already decided and what they wrote.
6. Write your **Remarks**. Remarks are required if you return or reject.
7. Choose one action:
   - **Approve**: you agree.
   - **Return for clarification**: sends it back to the officer who sent it, with your remarks.
   - **Reject**: ends the request. This cannot be undone.
   - **Forward**: pass it to another officer. Choose the officer under **Forward to**, then tap **Forward now**.
8. Confirm in the dialog by tapping **Confirm**.
9. You will see a message such as "Approved: Approve purchase order PO-123." The item leaves your list and the next one opens.

Tip: press J or the Down arrow key for the next item, K or the Up arrow key for the previous one, and Enter to open it.

### If your decision is blocked

| What you see | What it means | What to do |
|---|---|---|
| "This item has already been decided." | Someone else got there first | Refresh the list |
| "This item is assigned to another officer." | A particular officer holds it | Ask that officer, or their delegate |
| "This step is for an officer with a different responsibility." | You can read it, not decide it | Ask your administrator if you should hold that responsibility |
| "You raised this item..." | You cannot approve your own request | Wait for another officer |
| "You decided an earlier step of this item..." | A different person must take this step | Wait for the next officer |

## My tasks (Workflow)

Some offices also use **Workflow → My tasks**. This is a task inbox. It shows counts for **Open tasks**, **Unassigned** and **Claimed by me**.

1. Open **My tasks**.
2. If a task is **Unassigned**, tap **Claim** to take it. Once claimed, only you can decide it.
3. Open the task and choose **Approve**, **Return** or **Reject**.

When the inbox is empty it says "Inbox zero". The Approvals screen and My tasks show the same underlying requests. Use whichever your office prefers. ⚠ ASSUMPTION — verify which screen your office uses as the main one.

## Delegate your approvals while on leave

If you will be away, you can let a colleague act for you for a fixed period.

1. Open **Workflow → My delegations** ("Let a colleague act on your behalf for a fixed period").
2. Tap to start a **New delegation**.
3. Under **Roles to delegate**, tick the roles you want to pass on. You can only pass on roles you hold yourself now.
4. Under **Delegate**, search for the colleague by name and select them. You cannot delegate to yourself.
5. Enter the **Start date** and the **End date**. The end date is required. A delegation cannot be open-ended, and it can last at most 90 days.
6. Add a reason if you wish (optional).
7. Tap **Create delegation**.
8. You will see "Delegation received. It will show in the list once it has been applied."

The lists show **Active and upcoming** delegations and **Expired and revoked** ones. The tab **Delegated to me** shows delegations others have given you.

To cancel a delegation early, open it from the **Active and upcoming** list and tap **Revoke**.

Remember:

- Your colleague can act only on the roles you pass on and only while you still hold those roles.
- If you raised a request, passing your role to the person who must approve it does not remove the separation of duties. Two people are still needed.
- A delegate cannot approve something that the delegator raised.

## Track a request you sent

1. Open **Approvals** and choose the **Sent by me** tab.
2. Each row shows who it is waiting for, the level, and when it is due.
3. Tap the item. The decision panel shows **Current stage** and the **Approval trail** with every step: Raised, Approved, Returned, Forwarded, Recalled or Rejected.
4. If an officer returned it, the remarks tell you what to fix. Correct the record in its own module and send it again.

A request that is not decided by its due date is reminded and then escalated to the next officer. This happens automatically. Reminders go out before the deadline. Some steps may be marked in your office as "deemed approved" if nobody decides in time. ⚠ ASSUMPTION — verify whether your office uses deemed approval.

## Workflow overview (for administrators)

**Workflow & BPM** shows process definitions, running instances, the task inbox and service-level (due date) health. Office administrators can design approval routes, set who holds each responsibility, and maintain the working calendar that the due dates follow. These are set-up tasks. See Chapter 10 (Admin and Settings).

---

# Part 2: Notifications

## Before you start

- Everyone receives notifications. They appear in your **Notifications** screen and, if your office has switched them on, by email, SMS, WhatsApp or mobile push.
- You can choose which channels you want for each kind of message in your preferences. If you turn off every channel for a kind of message, you will receive nothing of that kind. That is respected.
- Sending messages yourself needs the notification administrator permission. Reading the delivery log needs that or the audit officer permission.
- Messages to citizens and customers follow consent rules. The system will not send marketing messages to people who have not agreed, who are on the "do not disturb" period, or who are on the block list.

## Read your notifications

1. Open **Notifications** from the sidebar (or the bell icon). The page is titled **Notifications** and lists events addressed to you.
2. Filter by status using the buttons at the top.
3. Tap a notification to open it and mark it as read.

Notifications such as "A request is waiting for your approval", leave decisions and payroll alerts are sent automatically when something happens in the system. You do not need to do anything to switch them on.

## Send a notification (notification administrators)

### What you'll see:

Open **Notifications → Send notification** ("Send a notification from an existing template to a recipient").

### Steps

1. In the **Compose** card, choose a **Template**. If none is listed, you will see "Create a notification template before sending." Create one first (see Templates below).
2. Choose the **Channel**: **Email**, **In-app**, **Push** or **WhatsApp** (or use the template default).
3. Enter the **Recipient**. It must match the channel (an email address for email, a mobile number for SMS, and so on). Where available, use **Search CRM contacts** to find a person by name or company.
4. Fill in any values the template needs (for example, the name).
5. Tap **Send**. A box asks "Send this notification?" Tap **Send** again to confirm.
6. You will see a confirmation. The message is queued, and its progress is shown under **Notification Deliveries**.

You can send up to 30 messages a minute. Messages already being sent cannot be recalled.

## Check delivery

1. Open **Notifications → Deliveries** (**Notification Deliveries**: "Delivery log for all outgoing notifications").
2. See status counts (for example Delivered, Pending, Failed) and filter by status.
3. Tap a row to see the delivery details. Phone numbers and email addresses are partly hidden for privacy.
4. For a failed message, tap **Resend** if you hold the send permission. Resend creates a new message.

The system tries a failed message again up to three times (after about 15 minutes, 1 hour and 4 hours). After that it is marked Failed.

## Templates

A template is a message with blanks to fill. The blanks look like {{name}}. If a value is missing when sending, the blank shows as written, so check before you send.

### What you'll see:

Open **Notifications → Templates** (**Notification Templates**: "Message templates used to send notifications"). Open a template to see its content and version history.

### Create or edit a template

1. Tap to add a new template.
2. Give it a name, choose the channel and write the message. Put the blanks in double curly brackets.
3. Save it.

Templates are versioned. Some offices require a template to be reviewed and approved before it is published. ⚠ ASSUMPTION — verify the screen labels for template approval. Only the office administrator can create or edit templates.

## Campaigns (sending to many people)

### What you'll see:

Open **Notifications → Campaigns**. You can "Plan a marketing campaign to a list of consenting recipients (optionally tagged to an audience segment), send it, and track delivery and ROI."

### Create and send a campaign

1. Tap **New campaign**.
2. Enter a campaign name, choose the template and the channel.
3. Add recipients: paste contact IDs (one per line or separated by commas), or choose an audience segment.
4. Enter the budget if you track one.
5. Tap **Create campaign**. It starts as a **Draft**.
6. Review, then tap **Review & send** and confirm. You will see "Campaign queued to send."
7. Use **View metrics** to see delivered, failed, responses, conversions and cost.

Rules:

- Only draft or scheduled campaigns can be sent or cancelled.
- To stop one before it goes, tap **Cancel campaign**. You will see "Campaign cancelled." Messages already being sent cannot be recalled.
- Only a notification administrator can send or cancel campaigns.
- If you have too many recipients, the screen asks you to reduce the number.

---

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| "Nothing is waiting for you" | No steps are assigned to your responsibility | Nothing to do. If you expect items, check with your administrator that you hold the right responsibility |
| An item is missing from Waiting for me | It may be assigned to another officer or already decided | Search by reference on all tabs |
| Cannot approve my own request | Separation of duties | Another officer must decide |
| Delegation refused: "You can only delegate roles you currently hold" | Your access changed | Refresh and pick again |
| Delegation refused: too long | Maximum 90 days | Choose an earlier end date |
| Delegation refused: end before start | Dates are wrong | Correct the dates |
| "No templates available" when sending | There are no templates yet | Ask an administrator to create one |
| Message shows as skipped | The person has turned that channel off, is on the block list, has not given consent, or is in a do-not-disturb period | Do not resend. Use another approved way to reach them |
| Message shows Failed | The channel provider did not accept it after retries | Check the contact detail, then use **Resend** |
| "Reduce the number of recipients before sending" | Too many in one campaign | Split into smaller campaigns |

---

## Not yet available or limited

- **Email may show Delivered when no email left.** In some set-ups, email is not connected to a real mail service, and the screen still says Delivered. SMS, WhatsApp and push in that case show a clear "not configured" failure instead. Ask your administrator whether real email and SMS services are connected before relying on notifications for important notices.
- **Delivered means accepted by the provider.** The system does not yet get a read receipt or confirmation that the phone received it.
- **Limit on messages per person per day** is not applied yet. Take care not to over-message the same contact.
- **Amount-based approval limits are not enforced.** The system can tell you whether an amount is within an officer's authority, but the approval steps do not check it automatically. Your office's approval route must be set up with the right levels.
- **Rejecting a payroll run or an asset disposal** closes the approval but does not yet send the rejection back to Payroll or Assets. After rejecting, also correct or cancel the record in its own module.
- **Case register** (a combined list of cases from court, legal, helpdesk and citizen requests) fills only when cases are added by hand. Cases from other modules are not added automatically.
- **Message content and recipient details** are stored in readable form and there is no automatic clean-up period yet.
- Indian SMS providers (such as NIC or MSG91) are not yet connected. ⚠ ASSUMPTION — verify the provider your office uses.

## Related chapters

Chapter 3 (HR and Payroll) for leave and payroll approvals; Chapter 4 (Procurement) for indents and purchase orders; Chapter 10 (Admin and Settings) for workflow set-up and channels; Chapter 11 (Mobile App) for push notifications; Chapter 13 (Works and Billing).
