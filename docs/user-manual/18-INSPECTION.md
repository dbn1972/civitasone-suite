---
title: "Chapter 18: Inspection"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/inspection/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/inspection/page.tsx
  - apps/web/src/app/(app)/inspection/layout.tsx
  - apps/web/src/app/(app)/inspection/inspections/page.tsx
  - apps/web/src/app/(app)/inspection/inspections/NewInspectionForm.tsx
  - apps/web/src/app/(app)/inspection/inspections/InspectionActions.tsx
  - apps/web/src/app/(app)/inspection/inspections/[id]/FindingsPanel.tsx
  - apps/web/src/app/(app)/inspection/assignments/AssignmentActions.tsx
  - apps/web/src/app/(app)/inspection/capa/CapaActions.tsx
  - apps/web/src/app/(app)/inspection/reports/page.tsx
  - apps/web/src/app/(app)/inspection/reports/[id]/ReportActions.tsx
  - apps/web/src/messages/en.json
---

# Chapter 18: Inspection

> Plan field inspections, assign inspectors, record what they find, and follow each problem through to a fix.

---

## What this module is for

Inspection is used by regulatory and field-inspection teams, for example when an office inspects shops, buildings, factories or other regulated premises. The module follows one inspection from start to finish:

1. A supervising officer **schedules** an inspection of a regulated entity and **assigns** inspectors.
2. The inspector **starts** and **completes** the inspection and records **findings** (what was wrong).
3. A reviewing officer **reviews and finalises** the inspection.
4. Each finding can lead to a **notice**, a **corrective and preventive action (CAPA)**, and a **report** that is approved by a senior officer.

## Before you start

You need the right permission for each step. If a button is missing, you do not have it. Ask your administrator (see Chapter 10).

| Job role | What you can do |
|----------|-----------------|
| **Inspector** | See your assignments and inspections, start and complete an inspection assigned to you, raise findings, prepare reports |
| **Supervising officer** | Schedule inspections, assign inspectors, approve tour plans |
| **Reviewing officer** | Review and finalise inspections, verify findings and CAPA, approve or reject reports |
| **Inspection administrator** | All of the above, plus set-up (checklists, penalty rates) and the power to act for an inspector |
| **Audit officer** | Read evidence and the chain of custody only |

**Separation of duties.** You cannot finalise an inspection you carried out, approve a report you prepared or submitted, or verify a CAPA you created. A different officer must do it.

If you have no inspection permission at all, opening **Inspection** sends you back to your dashboard.

---

## The Inspection home page

### What you'll see

Open **Inspection** in the sidebar. Four links appear: **Inspections**, **Assignments**, **CAPA** and **Inspection reports**. Three counters show the number of inspections, assignments and CAPA records. A dash means the figure could not be loaded, not zero. "50+" means there are at least fifty.

`[Screenshot: Inspection home with three counters and four links]`

---

## Schedule an inspection

For supervising officers.

1. Open **Inspection → Inspections**.
2. In the **Schedule an inspection** form, choose the **Regulated entity**. Type to search.
3. Choose the **Inspection type**.
4. Optionally choose **Inspectors**. You can also assign them later.
5. Select **Schedule inspection**.

You will see: "Inspection request received. It will appear in the list shortly." The inspection starts with the status **Scheduled**. If the list is empty, the screen offers **Go to assignments**.

## Assign an inspector

1. Open **Inspection → Assignments**. The table lists each assignment with its inspection, inspector, entity, scheduled date and status.
2. In the assignment form, choose the **Inspection**, the **Inspector**, the **Inspection type** and the **Entity**, and set the **scheduled date** (today by default).
3. Submit. You will see: "Assignment request accepted. It will appear in the list shortly. Use Refresh in a few seconds."

The system refuses an assignment if:

- the inspector lacks a skill the inspection type needs;
- the inspector has declared a conflict of interest with the entity; or
- the inspector already has the maximum number of inspections for that day.

---

## Carry out an inspection

For the assigned inspector.

1. Open **Inspection → Inspections** and find the inspection.
2. Select **Start**. The status becomes **In progress**.
3. Raise findings as you go (see the next section).
4. If you must stop, the inspection can be paused and resumed with **Resume**.
5. When done, select **Complete** and enter your **Completion remarks**.

Only the inspectors named on the inspection (or an inspection administrator) can start or complete it. Anyone else gets a message that they are not assigned.

### Raise a finding

1. Open the inspection (select it in the list). The **Findings** section lists findings raised so far.
2. In **Raise a finding**, choose the **Legal provision**. Search by Act or section.
3. Describe **What was found**.
4. Select **Raise finding**.

Each finding gets its own number in the form FND-year-number, and its seriousness (Critical, Major, Minor or Observation) comes from the provision you chose.

### Issue a compliance notice on a finding

1. Against the finding, select **Issue notice**.
2. Enter the **Due date**, the **Required action** and the **Responsible party**.
3. Confirm with **Issue notice**. The finding moves to **Notice issued**.

If the due date passes with no resolution, the finding is marked **Overdue** automatically (checked every hour).

### Verify a finding as resolved

1. After the party has complied, select **Verify resolved** against the finding.
2. Add **Verifier notes** if you wish, then select **Confirm resolved**.
3. The finding closes. You must have checked that it was resolved.

Findings cannot be deleted once the inspection is under review or finalised.

---

## Review and finalise an inspection

1. The inspector selects **Submit review** on a completed inspection.
2. Choose the **Reviewing officer**. The reviewer must not be one of the inspectors who carried out the inspection.
3. The reviewing officer opens the inspection and selects **Finalize**, then confirms with **Finalize inspection**.
4. The inspection is locked and a report reference is generated. A finalised inspection cannot be changed.

If the reviewer is not satisfied, the inspection can go back to **In progress** for correction.

---

## Corrective and preventive actions (CAPA)

A CAPA is a task to fix a problem (corrective) or stop it recurring (preventive).

### Raise a CAPA

1. Open the inspection and find the finding.
2. Select **Raise CAPA**.
3. Choose the **Type** (**Corrective** or **Preventive**), describe the **Action required**, and optionally set a **Due date** and **Owner**.
4. Confirm with **Raise CAPA**. It appears on **Inspection → CAPA** shortly.

### Work a CAPA through to closure

1. Open **Inspection → CAPA**. The table shows status, summary, owner and the available action.
2. The owner starts the CAPA, then selects **Complete**, enters the **Closure remarks** (required) and confirms with **Mark complete**.
3. A different officer selects **Verify** and confirms with **Confirm verification**.
4. If a follow-up visit is needed, select **Trigger re-inspection** on a verified CAPA. This can be done once.

A CAPA must be started before it can be completed, and it needs at least one record of closure evidence.

---

## Inspection reports

### Prepare a report

1. Open **Inspection → Inspection reports** and select **+ New report**.
2. Choose the **Inspection**, the **Report type** (Standard, Surprise, Follow-up or Joint) and an **Overall grade** if you grade it.
3. Write the **Summary** and **Recommendations**, then select **Create report**.
4. Open the report and use **Add observation** to record each point: the **Category**, **Severity** (Critical, Major, Minor or Observation), a **Description** and, if you wish, a **Location**. Select **Save observation**.

### Submit, approve or reject a report

1. The preparer selects **Submit for review** and confirms. Observations can still be added during review.
2. A reviewing officer other than the person who prepared or submitted it selects **Approve report** (approval is final) or **Reject report**. A reason is required when rejecting.
3. A rejected report shows the **Reason for rejection**. Revise it, then select **Resubmit for review**.

If you prepared the report, the page says another reviewing officer must approve it.

---

## Common problems

| What you see | What it means | What to do |
|--------------|---------------|------------|
| Inspection hub opens your dashboard instead | Your role has no inspection permission | Ask your administrator |
| Assignment refused for skills | The inspector does not hold a skill the inspection type needs | Choose a different inspector |
| Assignment refused for conflict of interest | The inspector has declared a conflict with this entity | Choose a different inspector |
| Assignment refused for daily limit | The inspector already has the maximum visits that day | Choose another day or inspector |
| "Not assigned" when you press Start or Complete | You are not on the inspection's inspector list | Ask the supervising officer to assign you |
| Cannot submit review: reviewer rejected | The reviewer was one of the inspectors | Choose a different reviewing officer |
| Cannot finalise, approve or verify | You did the earlier step yourself | Ask another officer |
| Complete CAPA fails | No closure remarks or evidence | Add closure remarks and evidence |
| Cannot reject a report | No reason entered | Enter a reason of at least 5 characters |
| New item not in list yet | Your request was received but is still being applied | Wait a few seconds and use **Refresh** |
| Counter shows a dash | The figure could not be loaded | Refresh the page; do not treat it as zero |

## Not yet available or limited

- **Checklists are not checked for completeness.** The system does not stop an inspection being completed or sent for review with mandatory checklist items unanswered or too little evidence. Check the checklist yourself before you press **Complete**.
- **Risk scores are not meaningful.** Every entity gets the same risk score, so risk-based ranking and plans cannot be relied on. Choose entities to inspect by your own rules.
- **Licences do not expire automatically.** A licence stays active after its end date until someone changes it. Check expiry dates manually.
- **CAPA does not turn overdue automatically.** Findings are marked overdue automatically, but CAPA items are not. Watch CAPA due dates yourself. CAPA is not created automatically from a finding; raise each one by hand.
- **Penalties are not linked to Finance.** A penalty order can be marked paid, but no payment is collected or posted to the accounts. Collect and record penalties through Finance, and refer prosecution cases to your legal cell separately; a referral is recorded here but is not sent to the Legal module. See Chapter 17.
- **Plans do not create inspections.** An approved inspection plan does not generate scheduled inspections. Schedule them one by one.
- **Tour plan TA/DA claims** are created with a zero amount; the amount comes from your HR rules (Chapter 3).
- **Screens not built yet.** The web application has screens only for Inspections, Assignments, CAPA and Reports. Entities and inspection types set-up, plans, risk, checklist design, evidence upload, show-cause notices and penalties, licences, surveys, device alerts, encroachment cases and illegal-construction cases are not yet available on screen. Evidence capture, geo-attendance and offline working are done in the field mobile app (Chapter 11). ⚠ ASSUMPTION — verify what is available in your mobile app version.

## Common Questions

**Q: I pressed Complete but the status did not change.**
A: Your request was received and is being applied. Wait a few seconds and refresh.

**Q: Can I delete a finding?**
A: Only before the inspection goes for review. After that, findings are protected.

**Q: Who can see the evidence trail?**
A: Audit officers can read the chain of custody of uploaded evidence but cannot change it.

**Q: I am the inspector and also a reviewing officer. Can I finalise my own inspection?**
A: No. A different officer must finalise it.

## Related chapters

[Chapter 3: HR and Payroll](./03-HR-PAYROLL.md) (travel claims) · [Chapter 10: Admin and Settings](./10-ADMIN-SETTINGS.md) · [Chapter 11: Mobile App](./11-MOBILE-APP.md) · [Chapter 17: Contracts and Legal](./17-CONTRACTS-LEGAL.md)

---

*End of Chapter 18*
