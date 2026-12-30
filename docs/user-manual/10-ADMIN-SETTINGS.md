---
title: "Admin and Settings"
doc_type: manual
status: in-review
owner: Platform Docs
segments: []
version: 1.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/admin/FRS.md
  - docs/specs/tenant/FRS.md
  - docs/specs/identity/FRS.md
  - docs/DEFECT-REMEDIATION-REPORT.md
  - apps/web/src/app/(app)/tenant-admin/
  - apps/web/src/app/(app)/admin/
  - apps/web/src/app/(app)/settings/branding/page.tsx
---

# Chapter 10: Admin & Settings

> Set up your office: add people, give them the right access, check which modules are on, look at the audit history, and manage security and branding. This chapter is for office administrators.

---

## Who uses this chapter

- **Office administrators** (the tenant administrator) manage people, access and settings for their own office.
- **Platform administrators** look after all offices. They create offices, apply plans and set how strictly modules are enforced. Their screens are not covered in detail here.
- **Audit officers** read the audit history.

## Before you start

- Open **Tenant Administration** from the sidebar. The page says "Manage users, modules, sessions, and security for this workspace."
- You need the office administrator permission. Other staff will not see these pages, or will be told they have no access.
- Your office email must end in `.gov.in` or `.nic.in`. Other addresses are refused. ⚠ ASSUMPTION — verify the exact rule shown on the invite screen.
- Many actions ask you for a **reason**. The reason is saved in the audit history. Write it clearly, as an auditor may read it later.

---

## Add a user

1. Open **Tenant Administration**, then **Manage Users**. The page shows Total Users, Active, Suspended and MFA Enabled, and a table with name, email, role, status and last login.
2. Select **+ Invite User**.
3. Enter **Full name** (for example Asha Verma) and **Email** (for example asha@gov.in). Add the **Employee code** if you have it (optional).
4. Select **Send invite**.

Afterwards the person receives an email to set up their sign-in. A person with no role cannot do much, so give them a role next.

> Accounts created only in the sign-in system do not appear in the list until you invite them here.

---

## Assign or change a role

1. Open **Admin**, then **User Management**. (Use the search box for a name, email or employee code.)
2. Find the person and select **Edit Roles**.
3. Tick the roles they should hold from the **Assignable roles** list and select **Save roles**.

Rules the system applies:

- You cannot change your own roles.
- The person must be active.
- Platform-level roles (for example the platform administrator) cannot be given here.
- Senior administrator roles for a module (for example Finance Admin) can be given only by someone who holds that role themselves.
- If none of the roles you expect appear, ask the platform team.

To see what each role can do, open **Tenant Administration**, then **Manage Roles**. **Role definitions** lists system roles (read-only) and custom roles. Open a role to see its permission rules. You can create a custom role with **Create a new role** (enter a name, description and a reason), then add permissions to it afterwards.

---

## Switch modules on or off

1. Open **Tenant Administration**, then **Settings & Modules**. The page shows how many modules are enabled and disabled.
2. In **Module toggles**, switch the module you want, then select **Apply changes**. Enter a reason.

Turning a module off hides its menu and keeps its data. Turning it back on restores it.

Important limits:

- Which modules your office may use is decided by your plan and the platform team. An office administrator should not give the office modules it has not been granted. If you need a module you do not have, ask the platform team to change your plan.
- Most offices are not yet strictly locked to their modules. Hiding a module from the menu may not stop someone who knows the address. Do not rely on the toggle as a security control.
- Some modules need others. You cannot switch off a module that another enabled module depends on, and the system names the blocker.

---

## Reset a password

1. Open **Manage Users** and open the person.
2. Select **Reset password**.
3. Enter a reason and select **Send reset link**.

The person receives a link at the email on file. Their old password keeps working until they finish the reset. You can send a reset link at most three times in 15 minutes for one person.

For a first-time user who has never set a password, use **Admin**, then **User Management**, then **Set-password link**. The system shows a one-time link and its expiry date. Give it to the person. It can be used only once. If the person already has a password, the system tells you to use the reset instead.

---

## Suspend or reactivate a user

1. Open the person in **Manage Users**.
2. Select **Suspend** (or **Reactivate** if already suspended). Enter a reason and confirm.

A suspended person cannot sign in. Existing sessions are not ended by this action, so also select **Revoke all sessions** (or revoke a single session) on the same page if the person must be locked out now. Their records stay for audit. Do not delete people who have left; suspend them.

You cannot suspend yourself, and you cannot remove the last active administrator of your office.

---

## View the audit history

1. Open **Tenant Administration**, then **Audit Log**.
2. The list shows **When**, **Actor**, **Action**, **Target** and **Result** for each event in your office. Filter by outcome (success or failure).
3. Actor email and network address are partly hidden. Where you have permission, a reveal option shows them, and the reveal is itself recorded.

Every reason you enter in admin dialogs is saved with the event.

---

## Security tools

- **Security Center** shows active sessions, failed sign-ins in the last 24 hours, MFA adoption, trusted devices and recent security events.
- **Active Sessions** lists the office's sessions, including those without MFA. You can revoke a session.
- **MFA Management** shows who has set up multi-factor authentication (an extra code on sign-in). Open a person to manage their security. Only an authenticator app (a code that changes every 30 seconds) is supported. Text-message and email codes are not.
- **Break-Glass Access Log** lists emergency support access to your office's data. Each instance needs a justification and is audited.

---

## Branding

1. Open **Settings**, then **Branding**.
2. Set the **Logo image URL** (the web address of your logo), and the colours: **Primary**, **Secondary**, **Accent**, **Background**, **Surface**, **Text**, **Success**, **Warning** and **Error**. You can also change the footer line (default "Powered by CivitasOne").
3. Select **Save branding**.

Branding is office-wide. It changes how the system looks, not how it works. Make sure text stays readable against the colours you pick.

---

## Other office tools

- **Outbound Webhooks.** A webhook sends a message to another system when something happens in CivitasOne. Select **+ Add Webhook**, enter a name and an **Endpoint URL (https)**, and choose events. You can test it (a test event is queued) and open the **Webhook delivery log** to see each attempt, its response and time. Select **Delete webhook** to remove one.
- **Data Export.** Under the Digital Personal Data Protection Act 2023, you can export your office's data. Select **Export organisation data**, choose **Full Export**, **By Module** or **Single Entity** (for a single entity, enter its ID), and the format. Enter the **Purpose for this export**, then **Request export**. Past exports show as Processing, Ready or Expired.
- **Custom Domains.** Select **+ Add Domain**, enter your domain, and the page shows the **DNS CNAME Record** and **DNS TXT Record** to add with your domain provider. The status moves from Pending Verification to Verified, and the security certificate shows as SSL Pending or SSL Active.
- **Usage & Quotas.** Shows how much of your plan's resources you are using.
- **Organisation hierarchy.** Shows your department tree and staff counts. Use it to see the office structure.
- **Notification Preferences.** Sets which events send email or in-app notices by default. Text-message and webhook delivery are shown but cannot be changed here.

Platform administrators also have screens for feature flags (switching features on gradually or off in an emergency) and scheduled jobs. These affect all offices and are not for office administrators.

---

## Common problems

| What you see | What it means | What to do |
| --- | --- | --- |
| Invited person did not receive the email | Wrong address, or the message went to spam | Check the address on the user list, ask them to check spam, and invite again if needed |
| You cannot change your own roles | The system does not allow self role changes | Ask another administrator |
| A role you want is not in the list | It is a platform or senior role you cannot grant | Ask the platform team, or someone who holds that admin role |
| Cannot suspend a user | It is you, or the last active administrator | Appoint another administrator first |
| Reset link refused (try again later) | Three links were sent in the last 15 minutes | Wait, then try again |
| A user still has access after suspension | Their open sessions were not ended | Revoke their sessions |
| Cannot turn a module off | Another enabled module depends on it | The message names the module; switch that off first, or leave both on |
| A module is off but a person still reaches it | Module limits are not strict for most offices yet | Remove the person's role instead |
| Role or permission list is empty or the page says unavailable | The sign-in service is not reachable | Try again shortly; contact support if it stays |

---

## Not yet available or limited

- **Module switches are not a strict control.** Hiding a module does not always block access, a change can take a minute to take effect, and an office administrator is not meant to give the office extra modules. Module access is decided by your plan and the platform team.
- **Government single sign-on.** Sign-in through the government identity services (such as NIC SSO, ePramaan, DigiLocker or SAML) is not available. People sign in with the standard CivitasOne sign-in. The "SSO & Identity Providers" pages show configuration only and sign-in will not complete through them.
- **Multi-factor authentication.** Only the authenticator app method works. Text-message and email codes may appear as options but never send a code. It is also not confirmed that MFA is enforced at every sign-in. ⚠ ASSUMPTION — verify.
- **Plan upgrade and payment.** The upgrade option on usage and plan pages does not complete a payment or activate a plan. Ask the platform team to change your plan.
- **Verification services.** Aadhaar, GST and PAN checks, and DigiLocker pulls, may return fixed sample answers. Do not rely on them to verify a person or company.
- **Settings audit.** Some office configuration changes (the module and feature switches stored by the tenant service) do not leave an audit entry. Keep your own record of who changed what.
- **Closing or reactivating an office.** Offboarding and archiving an office are not available from the screens.
- **Small-office profile.** The small business office setup is not switched on in the catalogue. See Chapter 9 for what is available.

---

## Common Questions

**Q: A user left the office. Should I delete the account?**
A: No. Suspend them and revoke their sessions. Their records stay for audit.

**Q: I switched a module off by mistake. Is the data lost?**
A: No. Switching a module off only hides it. Switch it on again.

**Q: Can I have different branding for each branch?**
A: No. Branding applies to the whole office.

**Q: Who can see the audit log?**
A: Office administrators and audit officers. Each reveal of a hidden actor name or address is itself recorded.

**Q: A webhook is failing. What do I check?**
A: Open the **Webhook delivery log** and read the response for each attempt. Common causes are the receiving address being down or changed. Fix it on the receiving side, then send a test.

---

*Related chapters: Chapter 1 (Getting Started), Chapter 9 (Small Business), Chapter 11 (Mobile App).*
