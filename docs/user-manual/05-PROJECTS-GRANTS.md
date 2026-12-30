---
title: "Projects and Grants"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/project/FRS.md
  - docs/specs/grant/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/projects/
  - apps/web/src/app/(app)/grants/
---

# Chapter 5: Projects & Grants

> Plan and track projects, tasks and milestones. Run grant schemes from application to sanction to instalment release, and check how the money was used.

---

## Who uses this chapter

- **Project managers and project officers** register projects, add tasks and members, and mark milestones complete.
- **Finance officers and project managers** look after schemes and fund releases for projects.
- **Grant officers** set up grant schemes, review applications, sanction grants and release instalments.
- **Reviewers and audit officers** read the records. They cannot change them.

## Before you start

You need the right permission for each task. If a button is missing or greyed out, you do not have that permission, or the record is not at the right stage. Ask your office administrator (see Chapter 10).

Two rules apply throughout:

- **You cannot approve your own work.** The person who creates a fund release cannot disburse it. The person who submits a grant application cannot score or sanction it. The person who submits a utilisation certificate cannot verify it.
- Money amounts are entered in rupees on screen.

---

## Projects

### What you will see

Open **Projects** in the sidebar. The **Projects & Scheme Management** page opens. From it you can go to the **Projects** list, **Schemes**, **Fund Release Tracking**, **Fund Utilization**, **DPR Tracking** (Detailed Project Report), **Milestones**, **Work Breakdown Structure**, **Delay Analysis**, **Escalations** and **Beneficiaries**.

The **Projects** list shows four counts at the top: **Active**, **On Track**, **At Risk** and **Delayed**. These come from a red, amber, green status (RAG) that the system works out for each project.

### Create a project

1. Open **Projects**, then **Projects**, and select **New project**.
2. Enter the **Project code** (for example PRJ-2024-001) and **Project name** (for example NH-48 Widening Phase II).
3. Pick the **Scheme**, if the project belongs to one.
4. Enter the **Implementing agency / department**.
5. Enter the **Start date** and **End date**.
6. Enter the **Sanctioned amount (₹)** and the **DPR cost (₹)**.
7. Select **Create project** and confirm.

Afterwards the project appears in your list as planned, with progress at zero. Saving can take a moment. Refresh the list if you do not see it straight away.

> The system does not check that the scheme you pick really exists in your office. Check the scheme name before you save. (⚠ ASSUMPTION — verify)

### Add tasks and track progress

1. Open a project from the list. The tabs are **Overview**, **Tasks**, **Team**, **Risks** and **Staff cost**.
2. Open **Tasks**. Counts show Pending, In Progress, Completed and Blocked tasks.
3. In **Add Task**, enter **Task name**, **Weight %**, **Planned start** and **Planned end**, then add the task.
4. As work moves, change each task's **Status** and **Progress %** in the task list.

Task status follows a fixed order: Pending can move to In Progress or Blocked; In Progress can move to Completed, Blocked or Pending; Blocked can move back to Pending or In Progress. **A completed task is final** and cannot be reopened. If you completed one by mistake, ask your project manager.

The **Overview** tab shows the project details, the milestones, a milestone timeline and the fund releases made so far. A Gantt chart (a timeline chart of tasks) also exists for projects. ⚠ ASSUMPTION — verify screen label for where it opens.

### Complete a milestone

1. Open the project. Its **Overview** shows the next pending milestone.
2. Select **Complete next milestone**.
3. Read the confirmation, then select **Confirm completion**.

Only a pending milestone can be completed, and completing it twice is refused. The **Milestones** page lists every project's milestones, but completion is recorded inside the project.

### Add a team member

1. Open the project, then the **Team** tab.
2. In **Add Member**, pick the person and their role on the project.
3. Select **Add Member**.

Only the project's current manager (or the office administrator) can appoint a project manager. You cannot change your own role. A project manager must have a login. Adding the same person twice is refused.

### Review a Detailed Project Report (DPR)

1. Open **Projects**, then **DPR Tracking**.
2. The register shows each report with its status: Under Review, Approved or Returned for revision.
3. A project manager moves a report through review. A report must be put **under review** before it can be approved. Returning a report for revision needs a reason.

If you try a step out of order, the system may ignore it without a message. Check the status again before repeating it (see "Not yet available or limited").

### Release funds to a project

1. Open **Projects**, then **Fund Release Tracking**. The page shows the totals sanctioned, disbursed and utilised, and a table of releases.
2. For a release that is sanctioned and not yet paid, select **Disburse**.
3. Enter a **Reason (recorded in the audit trail)** and, if you have it, the **PFMS reference** (Public Financial Management System).
4. Confirm.

You cannot disburse a release that you created yourself. The system also stops any release that would take a component above its allocation.

### Check spending against allocation

Open **Projects**, then **Fund Utilization**. You see total allocated, utilised, utilisation percentage and unspent balance, and a project-wise table. If the page says utilisation is not available yet, no data has been recorded.

---

## Grants

### What you will see

Open **Grants** in the sidebar. Pages include **Grants** (all grants with status), **Schemes**, **Applications**, **Grantees**, **Grant Installments**, **Grant Releases**, **Utilisation certificates** and a dashboard.

### Set up a grant scheme

1. Open **Grants**, then **Schemes**, and select **New scheme**.
2. Enter the **scheme name** (for example PM Kisan Samman Nidhi) and **scheme code** (for example PM-KISAN-2024). The code must be unique in your office.
3. Add the sanction reference, sector and description.
4. Enter the **total budget**, and the **minimum** and **maximum** grant amount (leave the minimum blank for none).
5. Choose how often grantees must report (Quarterly, Half-yearly, Annual or Custom).
6. Save.

You can add eligibility rules to a scheme on four points only: age, income, category and geography. An application that fails these rules is not accepted, and the reason is recorded.

### Apply for a grant on behalf of a grantee

1. Open **Grants**, then **Schemes**, and open the scheme.
2. Select **Apply**. If the scheme is closed or outside its application dates, the button is greyed out and a note explains why.
3. Search and pick the **Grantee** by name or code.
4. Describe the **project purpose** (at least 10 characters).
5. Enter the **requested amount**.
6. Submit.

After a successful submission the application gets a grant number. Numbers run without gaps within each financial year (April to March).

### Review and sanction an application

1. Open **Grants**, then **Applications**, and open the application.
2. Use the **Actions** box:
   - **Assign reviewer** to name the person who will evaluate it.
   - **Submit evaluation**: enter the **Technical score (0–100)**, **Financial score (0–100)** and an optional **Recommendation**. The first score moves the application to Under Review.
   - **Approve application**: enter the **Sanctioned amount (₹)** and a **Reason / remarks** (at least 10 characters).
   - **Reject application** (reason of at least 10 characters) or **Withdraw application** (reason of at least 5 characters, only before review starts).
3. After approval the status shows Approved and the grantee is notified.

The person who submitted the application cannot assign a reviewer, score or approve it.

> The screen shows a range for the sanctioned amount, but the system does not strictly stop you from sanctioning more than the request or the scheme limit. Check the figures yourself (see "Not yet available or limited").

### Schedule and release instalments

1. Open the approved application. In the instalment schedule, enter each instalment's **amount**, **due date** and **condition**, and save.
2. Open **Grants**, then **Grant Installments**. Filter by **Status** (Pending, Released, Utilised).
3. On a pending instalment, select **Release**. Enter the **Reason / approval reference (required)** and confirm with **Release funds**.
4. A second officer approves the release from **Grants**, **Grant Releases**: select **Approve**, enter the **Approval reference / reason (required)** and confirm with **Approve release**.

The system runs these checks. If one fails, the release is refused and the reason is recorded:

- The instalment cannot be paid twice.
- Total paid cannot exceed the sanctioned amount.
- Instalments are paid in order: an earlier pending one blocks a later one.
- From the second instalment on, the previous instalment's utilisation certificate must be verified.
- The scheme budget must have room, and the scheme and application must be active.

### Submit and verify a utilisation certificate (UC)

1. A grant officer or finance officer submits the UC for an application: period, instalment number, amount received and amount used. Spending cannot be more than what was paid out.
2. Another officer opens **Grants**, then **Utilisation certificates**.
3. Select **Verify** (enter **Verification remarks**) or **Reject** (enter the **Reason for rejection**).
4. A verified certificate unlocks the next instalment.

The person who submitted the UC cannot verify it. ⚠ ASSUMPTION — verify where on screen a UC is submitted; the Utilisation page shown to officers is for verifying.

### Find grantee details

Open **Grants**, then **Grantees**. Names of individual grantees are hidden in lists. Where you have permission, a reveal option asks for a reason of at least 10 characters, and the reveal is recorded. Aadhaar numbers are never stored in full. To link a bank account to a grantee, open the grantee and use the bank form (last 4 digits of the account number and the IFSC code).

---

## Common problems

| What you see | What it means | What to do |
| --- | --- | --- |
| You cannot disburse a fund release | You created it yourself | Ask another authorised officer to disburse it |
| A fund release or UC was "saved" but does not appear | The system refused it afterwards, for example because the allocation was exceeded or spending was above the amount released. The message may not show on screen | Check the list after a minute. If it is missing, check the amounts against the allocation and try again |
| A task cannot be moved to In Progress | The task is already Completed, which is final | Add a new task instead, or ask your project manager |
| A milestone cannot be completed | It is not pending (already completed) | Refresh the project page |
| A DPR step seems to do nothing | The step was out of order (a report must be reviewed before approval) | Check the DPR status, then take the next valid step |
| Application is not accepted | The grantee failed an eligibility rule (age, income, category, geography) | Check the scheme rules and the grantee profile |
| Instalment release refused | A check failed: already paid, out of order, previous UC not verified, budget used up, or scheme closed | Open the instalment and read the reason; fix that first |
| You cannot score or approve an application | You submitted it | Ask another officer |
| You cannot verify a UC | You submitted it | Ask another officer |
| Apply button is greyed out | The scheme is closed or outside its application dates | Check the scheme dates with the grant officer |

---

## Not yet available or limited

- **Real payment rails.** Grant release by DBT (Direct Benefit Transfer), cheque or RTGS currently records a system-generated transaction number, not a bank reference. Treat "Released" as an instruction raised, not proof that the bank paid. Confirm payment with the bank and note the real reference in your own register. Live PFMS submission is also not switched on.
- **Fund accounting.** Grant payments are not posted to the finance ledger fund by fund. Do not rely on grant screens for fund-wise accounts.
- **Project fund releases skip a separate approval.** A release is created already approved; only the disbursement step involves a second person. Apply your own approval check outside the system.
- **Sanction limits.** The system does not check the sanctioned amount against the amount requested or the scheme's limits. Scheme open and close dates are not enforced when an application is saved by other routes.
- **Suspend and close.** There is no way to suspend a scheme, and no grant closure step (final certificate, refund of unspent money). Close grants on paper until this is built. Project closure also has no checklist; a project can only be marked completed, cancelled or on hold by editing it.
- **Rejected releases and UCs.** If a fund release or UC is refused by the system, the screen may still show success. Always confirm in the list.
- **Grantee registration.** There is no screen to register a new grantee in the web app. Grantees are listed and bank details can be linked, but new grantees may need to be added by your administrator. ⚠ ASSUMPTION — verify
- **Linking milestones to instalments.** Releases that wait for a project milestone cannot be set up from the screen.
- **Online applications by citizens** and attaching documents to an application are not available.
- **Works link.** Works proposals are not linked to project schemes.
- **FCRA** (foreign contribution) tracking is not available.

---

## Common Questions

**Q: A project's progress percentage seems wrong.**
A: Progress comes from tasks and the progress you record. If you have not added tasks, progress stays at zero.

**Q: Can I change a project's sanctioned amount after creating it?**
A: An authorised project officer or manager can update a project. ⚠ ASSUMPTION — verify that a screen exists for this; no budget-revision screen is described in the specification.

**Q: A grant instalment will not release.**
A: Open the instalment and read the reason. The usual causes are an earlier instalment still pending, or the previous utilisation certificate not yet verified.

**Q: Who can see a grantee's real name?**
A: Only officers with permission, after giving a reason. Every reveal is recorded.

**Q: Where is the record of who did what?**
A: Every change is saved in the audit history. See Chapter 10.

---

*Related chapters: Chapter 3 (Finance), Chapter 4 (Procurement), Chapter 6 (Establishment), Chapter 10 (Admin & Settings).*
