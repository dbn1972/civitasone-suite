---
title: "Documents and Knowledge Base"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/document/FRS.md
  - docs/specs/knowledge/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/documents/page.tsx
  - apps/web/src/app/(app)/documents/inbox/page.tsx
  - apps/web/src/app/(app)/documents/library/page.tsx
  - apps/web/src/app/(app)/documents/new/UploadDocumentForm.tsx
  - apps/web/src/app/(app)/knowledge/page.tsx
  - apps/web/src/app/(app)/knowledge/policies/page.tsx
  - apps/web/src/app/(app)/knowledge/policies/[id]/PolicyActions.tsx
  - apps/web/src/app/(app)/knowledge/records/page.tsx
  - apps/web/src/messages/en.json
---

# Chapter 15: Documents and Knowledge Base

> Keep your office's files and daks in one place, and keep your policies, circulars and FAQs where every colleague can find them.

---

## What this chapter covers

CivitasOne has two related areas. They are separate, and neither one links to the other.

| Area | What it is for | Sidebar entry |
|---|---|---|
| **Documents** | A folder tree for files, and the **e-Office Inbox** for daks (inward letters and files) assigned to you | **Documents** |
| **Knowledge & Documents** | Your office's "institutional memory": governed policies, SOPs and circulars, a document repository, FAQs and step-by-step guides, search and retention schedules | **Knowledge & Documents** |

A dak is an inward piece of correspondence that is routed from one officer to another. An SOP is a Standard Operating Procedure.

Please read the section **Not yet available or limited** at the end before relying on these screens for anything official. Several features that look complete on screen are not yet complete behind the scenes.

---

## Before you start

- To use **Documents** you need the document user permission. Ask your office administrator if the menu is missing.
- To use **Knowledge & Documents** you need the knowledge user permission. Publishing, approving and the acknowledgement reports need the knowledge administrator permission.
- The same person cannot both prepare and approve the same item. If you wrote a policy or document, a different officer must approve or publish it.
- Documents marked **Restricted** or **Confidential** are visible only to knowledge administrators. An ordinary user will not see them in any list, and cannot create one at that level.

---

# Part A: Documents

## The e-Office Inbox

### What you'll see:

Open **Documents → e-Office Inbox**. The page title is **e-Office Inbox**, with the line "Daks and files assigned to you." At the top are four counts: **Total in Inbox**, **Urgent**, **Pending Action** and **Forwarded**. The table below has the columns **Reference**, **Subject**, **Priority**, **Status**, **Due**, **Assigned To**, **Created** and **Action**. An item past its due date is marked **Overdue**.

You see only the daks you created or that are currently assigned to you. An administrator sees all daks. If nothing is assigned to you, the page shows "Inbox is empty".

### Open and acknowledge a dak

1. Open **Documents → e-Office Inbox**.
2. Choose **View** against the dak you want.
3. Read the details: subject, priority, status and due date.
4. Choose **Acknowledge**. A box asks "Acknowledge this dak?" and explains that this records that you have received and seen it and **cannot be undone**.
5. Confirm. The button changes to **Acknowledged**.

### Forward a dak to someone else

1. Open the dak and choose **Forward**.
2. In **Assign to (user ID)**, paste the user ID of the person who should receive it.
3. Confirm. The dak appears in that person's inbox.

Note: the screen asks for a user ID, not a name. Ask your administrator for a colleague's ID if you do not have it. Only the officer currently holding the dak, or an administrator, can forward or acknowledge it.

---

## The Document Library

### What you'll see:

Open **Documents → Document Library** (or choose **Document Library** from the inbox). The page shows the folders and files at the current level, with the breadcrumb **Library** at the top. Counts show **Files in this folder**, **Sub-folders**, **Inbox (all)** and **Urgent (all)**. The file table has the columns **Name**, **Type**, **Size**, **Tags**, **Status**, **Version** and **Actions**.

Choose a folder name to go into it. If a folder is empty, the page says "Empty folder".

### Register a file in the library

1. Open the Document Library and choose **+ Upload File**.
2. On the **Upload Document** screen, attach your file in the **File** box.
3. Type the **File Name**, for example "Budget Report Q3.pdf".
4. Pick the **Folder**, or leave it at **Root (no folder)**.
5. Add **Tags**, separated by commas, for example "finance, 2025, approved".
6. Choose **Create Record**.
7. You return to the library and the new entry is listed.

The system refuses files with program or script endings (for example .exe, .bat, .cmd, .msi, .js, .sh), and tells you that the type "cannot be uploaded".

**Important:** please read the first two items under **Not yet available or limited**. At present the library records the file's details, but you cannot rely on it to hand the file back to you later.

### Delete a file

1. In the library, find the file and choose **Delete** under **Actions**.
2. Confirm at "Delete this file?".
3. The file disappears from the list. It is not erased immediately. To see removed files, choose **Show deleted**; choose **Hide deleted** to go back.

### Find a file

The library has a name search behind it that finds files whose name contains the words you type. It does not search inside the files.

---

# Part B: Knowledge & Documents

Open **Knowledge & Documents** from the sidebar. The home page lists these tiles: **Repository**, **Add Document**, **Records Management**, **Virtual Assistant**, plus links to search, policies, and FAQs.

## The Digital Repository

### What you'll see:

Open **Knowledge & Documents → Repository**. The page is titled **Digital Repository** ("Circulars, policies and notifications with versioning"). It shows counts for **Documents**, **Circulars**, **Notifications** and **Published**, and a table of documents. If there is nothing yet, it says "No documents found".

### Add a document to the repository

1. Open **Knowledge & Documents → Add Document**.
2. Type the **Title** (up to 200 characters).
3. Pick a **Category** and the **Access level**: **Public**, **Internal (default)**, **Restricted** or **Confidential**. An ordinary user can choose only Public or Internal.
4. Choose **Add document**.
5. The document is created as a draft, which is not yet visible to everyone.

If your title is already in use, the screen says "A document with this title already exists" and offers **Open the existing document**. Each title can be used only once; to add a new version of existing content, open the existing document instead.

### Publish or withdraw a document

1. A knowledge administrator opens the document and publishes it.
2. **You cannot publish a document you created yourself.** Another administrator must do it. The page shows an **Approval trail** (author, reviewer, approver) so you can see who did what.
3. To archive an old document, an administrator must give a reason of at least 10 characters. Archiving a document that is already archived is refused.

Note: the page may show identifiers rather than names in the approval trail. The note on the page explains that names appear once a staff directory lookup is available.

---

## SOPs, Policies and Circulars

### What you'll see:

Open **Knowledge & Documents → Policies** (**SOPs, Policies & Circulars**). Counts show **Total documents**, **In review / approved**, **Published** and **Review due**. Tabs show **All governed documents** and **Documents due for review**. If none exist, the page says "No governed documents yet".

A policy moves through these steps: Draft, Under Review, Approved, Published. A published policy can later be Superseded (replaced by a newer one) or Withdrawn. Superseded and Withdrawn are final.

### Write a new policy, SOP or circular

1. On the Policies page choose **+ New**.
2. On **New governed document**, pick the type (**SOP**, **Policy** or **Circular**).
3. Type the title and the document text. A reference number and a review date are optional.
4. Choose **Create draft**. It starts as a draft that only you and the approvers can see.
5. When it is ready, open it and choose **Submit for review**.

### Approve, return or publish (approving officers)

1. Open the policy from **Policies**. Under **Lifecycle actions** you see only the actions that apply at its current step.
2. Read the **Document body**.
3. Choose **Approve**, or **Return for changes**. For a return you must enter a **Reason for returning** of at least 10 characters; the policy goes back to draft and the author sees it as **Returned by reviewer**.
4. After approval choose **Publish document**. Set the **Review cycle** (**6 months**, **12 months**, **24 months** or **36 months**) so the system can flag when it is due for review.
5. You cannot approve a policy you wrote yourself.

### Acknowledge a policy (all staff)

1. Open a published policy.
2. Choose **I have read & understood**.
3. The screen records that you have read it. Before a policy is published, the page says "Not open for acknowledgement".

Approvers can see who has acknowledged. Ordinary staff cannot see other people's acknowledgements, because that is personal information.

### Policies due for review

Choose the tab **Documents due for review**. It lists published policies whose review date has passed. If none, it says "Nothing is due for review".

---

## Search

Open **Knowledge & Documents → Search** (**Enterprise Search**). Type words from a title, category, author or tag. Results include only documents your permission level allows you to see. The search matches the title text; it does not look inside the document body.

If the result says "No documents found", try a shorter word.

---

## FAQs and guided flows

Open **Knowledge & Documents → FAQs** (**FAQ & Guided Support**). The page shows **Frequently asked questions** and **Guided support flows** (step-by-step guides), with counts of **Categories**, **FAQs** and **Guided flows**. Staff see only the published ones. Knowledge administrators write and publish them.

The **Virtual Assistant** tile answers questions from the knowledge base and can hand a question on to the helpdesk as a ticket. Personal details in your question (phone number, email, PAN, Aadhaar) are hidden before the question is kept, and questions are deleted after 90 days.

---

## Records Management

Open **Knowledge & Documents → Records Management**. The page shows how long each record category should be kept ("File retention/weeding rules per record category"). It has counts for **Record Series**, **Permanent**, **Due for review (30d)** and **Overdue for weeding**, and a table of **Retention schedules**. Authorised users can add a schedule with **+ Schedule**.

Please read the retention point below: these schedules are a record of your office's rules. They do not delete or archive anything by themselves.

---

## Common problems

| Symptom | What it means | What to do |
|---|---|---|
| "Inbox is empty" but you expect a dak | Nothing is assigned to you; you see only daks you created or hold | Ask the sender to forward it to you, or ask an administrator to look |
| "Forward" says the user ID is not valid | The ID you pasted is not in the right form | Ask your administrator for the correct user ID |
| The upload screen says a file type "cannot be uploaded" | Program and script files are blocked | Save the file as a normal document (PDF, Word, image) and try again |
| You uploaded a file but cannot open it again | The library keeps the file's details only, with no download option | Keep your own copy; see the first limit below |
| "A document with this title already exists" | Every document needs a unique title | Open the existing document, or choose a different title |
| You cannot publish or approve your own document | You cannot approve something you created yourself | Ask another administrator to do it |
| "Return for changes" will not submit | The reason is too short | Write at least 10 characters |
| A document you expect is missing from lists | It may be Restricted or Confidential, or still a draft | Ask a knowledge administrator |
| "Not open for acknowledgement" | The policy is not yet published | Wait for it to be published |

---

## Not yet available or limited

Please do not rely on the following until your administrator tells you they have been completed.

- **Stored files cannot be downloaded.** The Document Library records the name, size, tags and folder of a file you upload, and there is no download button. The system does not currently guarantee that the file contents are kept or can be handed back. Keep the original in your office's usual safe place.
- **No virus scan on library uploads.** Files added through the library are only checked for blocked file endings. They are not scanned for viruses. Do not treat a library file as safe because it is listed there. (Scanned batches filed from the bulk-scan feature are scanned.)
- **Sharing does not restrict access.** The system can record that a file or document was "shared" with someone, but this record is not checked when others open files. At present, any colleague in your office with the document permission can see the details of any library file. Do not put confidential material in the library on the assumption that sharing settings protect it.
- **Retention rules do not delete or archive anything.** Retention schedules, and the "apply" action for them, only record the rule. No document is archived or destroyed on the due date, and there is no "legal hold" protection to stop a deletion. Disposal of records must be done and recorded by your records officer.
- **Electronic signature is not available.** Approving or deciding a dak records who decided and when. It is not a digital signature and has no legal standing as one. Use your normal signing process where a legally valid signature is needed.
- **Version history is limited.** Library files show "Version 1" and there is no screen to upload a new version or restore an old one.
- **No editing of a knowledge document after it is created** (title, tags or category), and no upload of the file itself on the Add Document screen.
- **Search covers titles only**, not the text inside documents, and results do not show a summary.
- **Notifications on publishing a policy are unconfirmed.** Do not assume staff are told automatically; tell them yourself.
- **AI features** (natural-language search, summaries) work only if your office has switched them on. ⚠ ASSUMPTION — verify screen label.
- **Approval of a dak from the screen.** The decision steps for a dak's note and approval are described in the specification, but the dak detail screen shows only **Acknowledge** and **Forward**. ⚠ ASSUMPTION — verify whether an approval screen exists.

---

## Common Questions

**Where do I find a letter that came to my desk?**
Open **Documents → e-Office Inbox** and look for the dak by reference or subject.

**Why can't I see a colleague's Restricted document?**
Restricted and Confidential documents are shown only to knowledge administrators.

**Who can see that I acknowledged a policy?**
Only approvers and administrators.

**Can I use the library as our official record store?**
Not yet. See the first three items under Not yet available or limited.

---

**Related chapters:** Chapter 6 Establishment (files and orders), Chapter 7 Citizen & Helpdesk (tickets raised by the assistant), Chapter 10 Admin & Settings (who holds which permission).
