---
title: "Chapter 3: HR & Payroll"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/hrms/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/hr/service-book/page.tsx
  - apps/web/src/app/(app)/hr/service-book/_components/ServiceBookView.tsx
  - apps/web/src/app/(app)/hr/leave/apply/ApplyLeaveForm.tsx
  - apps/web/src/app/(app)/hr/leave/approvals/LeaveApprovalsPanel.tsx
  - apps/web/src/app/(app)/hr/payroll/page.tsx
  - apps/web/src/app/(app)/hr/payroll/[id]/PayrollRunActions.tsx
  - apps/web/src/app/(app)/hr/payroll/disbursement/BankFileWizard.tsx
  - apps/web/src/messages/en.json
---

# Chapter 3: HR & Payroll

> Manage your people: joining, attendance, leave, transfers, service records, salaries and yearly reviews.

**Who uses this:** HR officers and HR administrators (employee records, leave rules, attendance, recruitment); reporting officers and managers (leave and appraisals); payroll officers and administrators (monthly salary); finance officers (settlements); and every employee for self-service (own leave, payslips, service book).

**Before you start:** what you see depends on your role. An employee sees only their own record. HR and payroll roles see more. Payroll follows separation of duties: the person who creates a salary run cannot approve it, and the person who approves it cannot release the payment.

---

## Employee Directory

### What you'll see:

Open **HR** from the sidebar and choose the employee list. It is a searchable list of people in your office, with designation, department and status.

`[Screenshot: Employee directory with search bar and department filter]`

### Search for someone

1. Type a name, employee number or designation in the **Search** box.
2. Use the filters to narrow the list.
3. Select a person's row to open their profile.

### View an employee profile

1. Open the person from the list.
2. The profile shows personal details, service details, pay setup, leave, and uploaded documents. ⚠ ASSUMPTION — verify the exact tab names on the profile.
3. Officers with the right permission can **Edit** the profile. New employees are added one at a time with a step-by-step form, or in bulk with an import file.

> Sensitive items such as bank account numbers are hidden unless your role allows you to reveal them, and each reveal is recorded.

---

## Service Book

The service book is the official, dated history of an employee: joining, confirmation, postings, transfers, promotions, increments and similar orders.

### What you'll see:

Open **HR → Service Book**. The title is **Service Book** (for an HR officer) or **My Service Book** (for an employee). The table **Service Book Entries** has these columns: date, event, employee, details, order reference and whether the entry is attested. Event types include Joining, Transfer, Posting, Promotion, Increment, Leave, Deputation, Separation, Confirmation, Suspension and Retirement.

### View an employee's service book

1. Open **HR → Service Book**.
2. As an HR officer, use **Show one employee's service book** and search by name or employee number. The page then shows **Service Book — <name>**.
3. Filter by **event type**, or tick **Unattested only** to see entries that nobody has confirmed yet.
4. Use **Older entries** and **Newer entries** to move through pages. Fifteen rows show per page.
5. Select **Download service book (PDF)** for a printable copy.

### How entries get added

- Most entries are written **automatically** when something happens: a joining, confirmation, promotion, transfer or increment is recorded elsewhere in HR, and the service book entry follows.
- The screen is a **read-only register**. There is no button on this screen to type in a new entry or to edit one. If an entry is missing or wrong, ask your HR administrator to correct it through the process that created it. ⚠ ASSUMPTION — verify whether your office can add or edit entries elsewhere.
- Employees and officers can attest entries. The attest action is not on this screen in the current version; see "Not yet available or limited".

---

## Leave Management

### What you'll see:

Open **HR → Leave**. Employees see their own balance and a button to apply. Approvers see leave requests waiting for them. Other leave screens are **Leave balance**, **Leave history**, **Leave approvals** and (for HR) **Allocate leave**.

### Apply for leave

1. Open **HR → Leave → Apply for Leave**.
2. Choose the **Leave Type**.
3. Choose **Duration**: **Full day(s)**, **First half (half day)**, **Second half (half day)**, or **Short leave**. Half day and short leave are allowed for Casual Leave only.
4. Pick the **From Date** and **To Date**. The to-date cannot be before the from-date.
5. Type a **Reason** (at least 20 characters).
6. Check the line that says how many days will be debited from your balance.
7. Select **Submit Leave Request**. You will see "Leave request submitted for approval."

> If you have no balance for that leave type you will see "Insufficient balance". If your account is not linked to an employee record, ask HR to link it. If you are offline, the request is kept and sent when you reconnect.

### Approve or reject leave (for approvers)

1. Open **HR → Leave → Leave approvals**. The list is titled **Pending Leave Approvals**.
2. Read the request: employee, leave type, dates, days and reason.
3. Select **Approve** or **Reject**, add your remarks, and confirm. A reason is needed for rejection.
4. Approved unpaid leave reduces that month's salary automatically.

### Check a leave balance

1. Open **HR → Leave → Leave balance**.
2. Employees see their own. HR officers choose an employee first.
3. Each leave type shows days entitled, used and remaining. **Print / Save as PDF** gives a copy.

---

## Attendance

### What you'll see:

Open **HR → Attendance**. A monthly view shows each day as present, absent, on leave or holiday.

### Check in from the mobile app

1. Open the CivitasOne mobile app and select **Check In**.
2. Allow location access. Your location is captured.
3. Complete any photo check your office has set up.
4. Check out at the end of the day in the same way. See the Mobile App chapter.

> Your office may mark a boundary around the office. Checking in from outside it may need a regularisation request.

### Request attendance regularisation

1. Open **HR → Attendance → Attendance Regularisation**.
2. Raise a request for the date, with the correct status and a short reason. Employees raise their own; managers can raise for their team.
3. An HR officer approves or rejects it. The page shows the counts of pending, approved and rejected requests.

⚠ ASSUMPTION — verify the button label for raising a request.

> After HR locks a month's attendance, that month can no longer be changed.

---

## Payroll

### What you'll see:

Open **HR → Payroll**. **Payroll Runs** lists one row per month with the period, employees, gross pay, net pay and status. A run moves through five steps shown at the top: **Data Lock, Calculate, Review, Approve, Disburse**.

### Create a monthly payroll run

1. Select **Create Payroll Run**.
2. Choose the **Month** and **Year**, enter the **Run No.** and choose the **Pay Structure**.
3. If a run already exists for that month the screen warns that you may pay people twice. Do not continue unless you are sure.
4. Select **Create Run**, then **Create run** to confirm.
5. The system works out one salary slip for every eligible employee, using their pay setup, attendance and leave. Unpaid leave days reduce the pay.
6. Open the run to review the totals. Employees with a problem (for example no PAN, no bank account or a wrong IFSC code) are flagged in a panel; fix these first, because their credit may fail or tax may be deducted at a higher rate.

### Approve and release

1. A different officer from the one who created the run opens it and selects **Approve Run**, adds remarks and confirms. You will see "You created this run, so a different approver must approve it" if you try your own.
2. A third officer (not the approver) selects **Disburse Run** and confirms. This is final: the run can no longer be changed, reverted or disbursed again.
3. If a run fails, a payroll administrator can select **Revert to Draft** and correct it. This works only before money is sent.

### Payslips

- **Employees:** open **HR → Payroll → My payslips** to see your own slips.
- **Payroll officers:** open **HR → Payroll → Salary slips** and choose a person and month to view or print a slip.

### Bank file

1. Open **HR → Payroll → Disbursement**. A wizard guides you: **Select Period, Preview File, DSC Check, Download**.
2. Choose an approved or paid **Payroll Run** and the **Bank File Format** (NEFT / RTGS CSV or NACH credit).
3. Preview the file, complete the digital signature check if your office uses one, then download it for your bank portal.

> Check bank details before you generate the file. A wrong account or IFSC code sends salary to the wrong place or fails the credit.

---

## Transfer and Promotion

### What you'll see:

Open **HR → Transfer** or **HR → Promotion**. Each is a list of orders with the employee, from and to details and status.

### Raise a transfer or promotion

1. Open the list and start a new transfer or promotion (button label ⚠ ASSUMPTION — verify).
2. Choose the employee, the new posting or designation, and the effective date.
3. Submit it for approval. For many posts the system raises an eOffice file; the decision comes back to the record.
4. After approval a transfer order is issued, and the employee is relieved and then joins. The service book is updated.

> A rejected file leaves the record unchanged.

---

## Recruitment, Training and Appraisal (APAR)

### Recruitment

Open **HR → Recruitment**. It lists vacancies. HR users create one with the new-vacancy button. In government offices a public vacancy normally needs an approved requisition first. Applications, shortlisting and offers follow on the vacancy; offers need a competent authority to approve. ⚠ ASSUMPTION — verify stage names on screen.

### Training

Open **HR → Training**. HR creates a programme (title, dates, venue, trainer), nominates employees and records who attended.

### Annual Performance Appraisal Report (APAR)

1. Open **HR → APAR**. The screen shows each record's stage: self-appraisal, reporting officer, reviewing officer, accepting authority.
2. HR selects **+ Initiate APAR**, chooses the employee and **Appraisal Period**, and names the **Reporting Officer**, **Reviewing Officer** and **Accepting Authority**. These must be different people, and the employee cannot be their own officer.
3. The employee writes the self-appraisal and selects **Submit Self-Appraisal**.
4. Each officer in turn adds their review on the same screen and passes it on.
5. After the accepting authority closes it, the APAR is finalised and appears in the service record.

---

## Leaving Service

Open **HR → Retirement** to see upcoming retirements and the separation register. For a person who leaves, payroll prepares a **Full & Final Settlement** (last salary, gratuity, leave encashment and arrears). It goes from draft to manager approval to finance approval to payment. Use the breakdown on the settlement card to check each part before approving.

---

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| Cannot apply for leave: no employee record linked | Your login is not linked to an employee | Ask HR to link your account |
| "Insufficient balance" | Not enough days of that leave type | Choose another type or ask HR to allocate leave |
| Half day not offered | Half day is Casual Leave only | Pick Casual Leave or a full day |
| Leave stays pending | Your reporting officer has not decided | Contact the approver; HR can reassign |
| Rows show "Unknown employee" and cannot be decided | Employee details failed to load | Refresh the page and try again |
| "A run already exists for this month" | Duplicate payroll run | Open the existing run; do not create another |
| Cannot approve or disburse a run | You created or approved it | A different officer must do that step |
| An employee is flagged in the run | Missing PAN, bank account or IFSC | Correct the employee record, then recalculate |
| Attendance month cannot be edited | HR has locked that month | Ask HR to unlock it |
| Service book entry missing | Entries come from recorded events | Check that the joining, transfer or promotion was actually completed |

---

## Not yet available or limited

- **Service book cannot be edited from its screen.** It is a read-only register, and attesting an entry is not available there yet. Corrections go through HR.
- **Pay from the official 7th Pay Commission table is not ready.** The pay matrix in the system is a temporary stand-in and is not official. Annual increments by the matrix are switched off until the real table is loaded. Fix pay amounts by hand and check them. IDA and university (UGC) pay scales are not available.
- **Postings and transfers do not change pay or the drawing officer automatically.** After a transfer is completed, update the pay setup and DDO yourself.
- **Gratuity may differ by route.** The payroll settlement, the HR settlement and the establishment office can give different gratuity figures for the same person. Check the figure with your accounts officer before paying.
- **Payroll run status reports.** The "paid" and "cancelled" run states exist in the database but a run does not reach them. Rely on "disbursed".
- **Pay rule packs only change labels.** Choosing a pack for your office type does not change how pay is worked out.
- **Section 8 pay template is not loaded** by default.

---

## Common Questions

**Q: My attendance shows Absent but I worked from home.**
A: Raise an attendance regularisation request for that date and give the reason.

**Q: Payroll shows the wrong salary for an employee.**
A: Check their pay setup on the employee profile and the pay structure used for the run. Correct it, then recalculate before approving.

**Q: Can I run payroll for just one person?**
A: ⚠ ASSUMPTION — verify. The run is created for a pay structure; use an off-cycle run for a single person if your office has it enabled.

**Q: The APAR is stuck at the Reporting Officer stage.**
A: That officer has not submitted. Contact them, or ask HR to reassign.

**Q: How do I see someone's full service history?**
A: Open **HR → Service Book** and search for the employee.

---

**Related chapters:** [Finance](./02-FINANCE.md) (salary payment and journals), [Establishment](./06-ESTABLISHMENT.md), [Mobile App](./11-MOBILE-APP.md), [Glossary](./12-GLOSSARY.md).

*End of Chapter 3 — Next: [Chapter 4: Procurement](./04-PROCUREMENT.md)*
