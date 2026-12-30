---
title: "Establishment"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/estab/FRS.md
  - docs/specs/meetings/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/estab/
  - apps/web/src/app/(app)/meeting/
---

# Chapter 6: Establishment

> Run the office's day-to-day paperwork: electronic files and notes, letters received and sent, meetings and minutes, and the office's vehicles and facilities.

---

## Who uses this chapter

- **Establishment officers and deputy secretaries** create files, write notes, send files on and sign.
- **Meeting secretaries and chairpersons** schedule meetings, run them and approve the minutes.
- **Records officers** decide how long a closed file is kept.
- **Division administrators** enrol eOffice users and hand over an officer's files.
- **Fleet, quarters, guest house and library officers** look after their own registers.
- **Audit officers and section officers** can read, but not change, the records.

## Before you start

- You need an eOffice role from your administrator. Without one you will not see the Establishment menu items, or a file will refuse to open.
- Each file has a security level: **Ordinary**, **Restricted**, **Confidential**, **Secret** or **Top Secret**. You can open a file only if your clearance is at or above its level.
- A file can only be sent to a person who is enrolled as an eOffice user and has enough clearance.
- Staff matters such as service book, seniority, deputation and annual appraisal (APAR) are not in this chapter. They are in the HR chapter.

---

## eOffice files

### What you will see

Open **Establishment** in the sidebar, then **eOffice files** to see the file list. **My Desk** shows the files pending with you, with cues for how long each has been waiting. Each file has a number, subject, security level, department and the officer it is currently with.

### Create a file

1. Open **eOffice files** and select **Create File**.
2. Enter the **Subject**. Use a clear title, for example "Approval for annual maintenance contract".
3. Choose the **Classification** (security level).
4. Choose the **Department** from the list of departments in your office.
5. If the file starts from a letter you have received, type its **Linked DAK No** (optional). DAK means the inward post register.
6. If this is a part of an existing file, search the **Parent file** (optional).
7. Write the opening note in **Initial note** (it becomes the first yellow note).
8. Select the create button. If you leave the page half-filled, the system asks whether to **Discard** or **Keep editing**.

Afterwards the file gets its number automatically and a due date 15 calendar days from creation. It starts with you.

### Write a note and send it for approval

1. Open the file. The page shows **File details**, the **Note sheet**, the **Movement trail** and **Attachments**.
2. Add your note on the note sheet. A new note is a draft (yellow note).
3. Select **Submit**, then **Submit for approval**. Only the officer who wrote the draft can submit it.
4. The approver at the next level selects **Sign**, then **Sign note**. This adds a green note at their level (for example Section Officer, Under Secretary, Deputy Secretary).

A signed note cannot be changed or deleted. Each signed note is linked to the one before it, so any later tampering can be detected. If an approver rejects a note, it goes back to you as a draft.

### Send a file on to another officer

1. Open the file.
2. Choose to refer it and select the officer. The system asks **Refer this file to another officer?**
3. Confirm with **Refer file**.

The file appears in that officer's **My Desk** and in the file's **Movement trail**. You can take it back (recall) while it has not been acted on. ⚠ ASSUMPTION — verify the recall button label on screen.

The file is refused if the receiver is not an enrolled eOffice user, or if their clearance is below the file's level.

### Close a file

Closing needs a record category (how long the file is kept). If the category is missing, the file stays open and no clear message may appear. Ask the records officer to assign the category first. A closed file can be reopened.

### Letters received and sent (DAK and dispatch)

- Open **Establishment**, then **DAK** to register an inward letter. The system gives it a DAK number and a barcode. From the entry you can open a file for it. A letter already linked to a file cannot be linked again.
- Open **Dispatch** to record an outward letter and its delivery.
- A complaint-style letter filed through the citizen portal, such as a Right to Information (RTI) application, also arrives in the inward register.

### Draft for approval (DFA)

Open **Drafts For Approval (DFA)** to draft an outgoing letter, order or memo, route it for approval, then sign and dispatch it. Only a deputy secretary or higher approver can approve and sign a DFA. A drafter cannot approve their own draft.

### Charge handover

Division administrators use **Charge Handover** to move one officer's entire file charge to another when that officer is transferred, goes on leave or retires.

> Take care: at present any division administrator can move any officer's files across the whole office, not just their own division. Use it only for your own division's staff.

---

## Meetings

There are two places for meetings. **Meeting** (the main meetings area) is where you schedule, run and minute committee and board meetings. **Establishment, Meetings** shows committee meetings alongside the eOffice work.

### Schedule a meeting

1. Open **Meeting**, then **Meetings**, and select the option to schedule a new meeting (**Schedule a meeting**).
2. Fill in:
   - **Title**
   - **Meeting type**
   - **Scheduled date & time (IST)** and **Duration (minutes)**
   - **Committee** (optional)
   - **Chairperson**, **Secretary** and, if needed, **Convener**
   - **Venue** (optional) and **Confidentiality** (optional)
   - **Video conferencing enabled**: see "Not yet available or limited" before you rely on this
   - **Description** (optional)
3. Select **Schedule meeting**.

A meeting can be refused if the notice is shorter than your office's notice period. Each meeting gets a number without gaps within the financial year.

### Prepare the agenda

Members propose agenda items. After the submission deadline (7 days before by default), a late item needs the chairperson's approval. The chairperson or secretary then locks the agenda. The agenda book can be created and circulated.

### Run the meeting

1. Open the meeting. The **Meeting console** shows **Agenda**, **Attendance & quorum**, **Voting** and **Resolution**.
2. Record who is present. Quorum counts only members who are present or who joined late, against the committee's rule.
3. You cannot start the meeting without quorum.
4. To vote, the chair opens a vote, eligible members cast **For**, **Against** or **Abstain**, and the chair selects **Conclude vote**. One vote per member per motion.
5. Record decisions and resolutions. The chairperson signs resolutions.

### Minutes of meeting

1. Open the meeting, then **Minutes**.
2. The secretary drafts the minutes and selects **Save & submit** (**Submit these minutes for approval?**).
3. The chairperson selects **Approve** or **Return with comments**. Approved minutes cannot be edited.
4. Approved minutes are then signed and circulated.

### Action items

Assign each action item an owner, priority and deadline. The owner acknowledges it, reports progress and submits proof. If an item is overdue it is escalated: first to the supervisor (a day after the deadline), then the department head (three days after), then the chairperson (a week after).

A decision of type procurement, financial, HR, project or legal is sent to the matching department as an item to review. It does not start the work by itself, for example it does not create a purchase request. An officer there must review it and start the usual process.

---

## Vehicles and other facilities

### Vehicles

Open **Establishment**, then **Vehicle Management**. This is the fleet register: registration number, make and model, and who the vehicle is allocated to.

1. Select **+ Add Vehicle**.
2. Enter **Registration number**, **Make & model** and **Allocated to**.
3. Save.

Trip logs, fuel and maintenance are in the **Asset register** (open the link at the top of the Vehicle Management page). See Chapter 8.

### Quarters, guest house, library

- **Residential Quarters**: quarters inventory and allotment (apply, allot, occupy, vacate). The person applying cannot approve their own application.
- **Guest House Management**: room bookings, check-in and check-out.
- **Staff Library**: the book catalogue and copies available.

---

## Common problems

| What you see | What it means | What to do |
| --- | --- | --- |
| File cannot be opened (access refused) | The file's security level is higher than your clearance | Ask your administrator for the right clearance, or ask the file owner |
| File cannot be sent to a colleague | They are not enrolled as an eOffice user, or their clearance is lower than the file | Ask a division administrator to enrol them or choose another officer |
| You cannot submit a note | You did not write it. Only the author can submit | Ask the author |
| You cannot sign a note | You are not the current approver, or it is not the latest unsigned note | Check the movement trail to see who the current approver is |
| File will not close | No record category has been assigned | Ask the records officer to assign one, then close |
| Action refused because the file is read-only | The file is closed or archived | Reopen it if you have permission |
| Meeting cannot be scheduled | Notice period is too short | Move the date later |
| Meeting cannot be started | Quorum is not met | Record attendance again or wait for more members |
| A vote cannot be cast | You are not an eligible voter, or you have already voted | Check with the secretary |
| Minutes cannot be edited | They are already approved | Ask the chairperson to return them before approval, if still possible |

---

## Not yet available or limited

- **RTI overdue alerts.** The system sets a 30-day response date for an RTI application but does not raise an alert when it is overdue. Keep your own watch on RTI dates. There is no RTI register screen in the Establishment menu at present; see Chapter 7 for the screens that exist.
- **Video meetings.** The video-conference link, PIN and dial-in number that the system creates are placeholders and will not connect. Share a real link yourself, for example in the Venue box.
- **Electronic signatures.** The Aadhaar eSign and digital signature options do not produce a legally valid signature. The green "sign" on a note only records who approved and when. Use your normal signing practice for legal documents.
- **Charge handover scope.** Any division administrator can move any officer's files. There is no limit to their own division yet.
- **Overdue files.** The 15-day due date is counted in calendar days, not working days, and the system does not raise an alert when a file is late.
- **Meeting notice.** The minimum notice period is not set by default, so short notice is not refused until your administrator sets it.
- **Vehicle logbook.** Trip logs, fuel and maintenance are not in the Vehicle Management page; they are in the Asset register.
- **Staff postings.** Sanctioned posts and a posting register are not part of Establishment.

---

## Common Questions

**Q: I sent a file to the wrong person. Can I take it back?**
A: Use the recall option on the file before they act on it. If they have already acted, ask them to send it back. ⚠ ASSUMPTION — verify the exact button name.

**Q: Where can I see where a file has been?**
A: Open the file and look at the **Movement trail**.

**Q: Can I search old files?**
A: Yes. The file list can be searched by file number or subject. Closed files remain searchable.

**Q: A note has an error but it is already signed.**
A: Signed notes cannot be changed. Add a new note that corrects it.

**Q: Who can see Confidential files?**
A: Only officers whose clearance is high enough, and who also hold the classified-access permission.

---

*Related chapters: Chapter 4 (Procurement), Chapter 5 (Projects and Grants), Chapter 7 (Citizen Services and Helpdesk), Chapter 8 (Stock and Assets), Chapter 10 (Admin and Settings).*
