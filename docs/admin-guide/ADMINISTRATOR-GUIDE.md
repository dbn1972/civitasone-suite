---
title: "CivitasOne Administrator Guide: Setting Up and Running Your Office"
doc_type: manual
status: in-review
owner: Platform Docs
segments: [govt_dept, psu, section8, msme, education]
version: 0.1.0
last_updated: 2026-12-30
build_ref: ba7acd11
grounded_in:
  - docs/specs/admin/FRS.md
  - docs/specs/tenant/FRS.md
  - docs/specs/identity/FRS.md
  - docs/specs/workflow/FRS.md
  - docs/product/ENTITLEMENT-MODULE-CATALOGUE.md
  - docs/product/SEGMENT-CATALOGUE.md
  - docs/user-manual/10-ADMIN-SETTINGS.md
---

# CivitasOne Administrator Guide: Setting Up and Running Your Office

## Purpose

This guide is for the **tenant administrator**: the person who sets up and looks after one office (a "tenant") in CivitasOne. It explains, step by step, how to choose your office type, switch modules on and off, add people and give them roles, change office settings, and set up approvals. It also says plainly where a feature is not finished, so you do not rely on it.

It is written for office staff, not engineers. For day-to-day work in each module (Finance, HR and so on), see the other chapters in `docs/user-manual/`.

## Scope

In scope: what a tenant administrator can do for their own office.

Out of scope: tasks only the platform operator can do (creating a new office, suspending an office, changing plans and prices, setting the enforcement level). These are described in "What the platform operator does for you" so you know whom to ask.

Screen names below follow the existing manual (`docs/user-manual/10-ADMIN-SETTINGS.md`). The functional specs describe behaviour, not screens, so exact menu wording is marked ⚠ ASSUMPTION — verify where it matters.

## Before you start

- [ ] You hold the `tenant_admin` role for your office.
- [ ] Your office has already been created by the platform operator.
- [ ] You know which office type you are (government department, PSU, Section 8 company, small business).

## 1. Understand what you control and what you do not

| You (tenant administrator) can | The platform operator does, not you |
|---|---|
| Add modules to or remove modules from your own office | Create a new office |
| Choose your office-type profile (once, see Task 3) | Suspend or reactivate an office |
| Apply a plan to your own office (see the caution in Task 5) | Approve a plan application requested by another operator |
| Edit office settings, logo and hierarchy level names | Set the enforcement level (off, shadow, enforce) |
| Add people and give them staff roles | Create plans, set prices, renew subscriptions |
| Set up feature flags for your office | Give anyone `super_admin`, `platform_admin` or `tenant_admin` rights |

You can only act on your own office. Trying to change another office is refused.

## 2. Task: Get your office created and your first sign-in (onboarding)

Only the platform operator can create an office. You do not create your own.

1. Ask your platform operator to register your office. Give them: office name, official web domain, region, your edition (government, PSU, Section 8, small office) and the name and email of the first administrator.
2. The operator creates the office. It starts in **Draft** and becomes **Active** when onboarding is completed.
3. When onboarding completes, the system creates the first administrator account for the email you gave, with the roles `tenant_admin`, `finance_admin`, `hr_admin`, `payroll_admin` and `procurement_admin`.
4. Sign in with that account. Follow the sign-in steps in `01-GETTING-STARTED.md`.

What to expect:

- Onboarding requests move through these stages on the operator's side: new request, in progress, go-live pending, completed. A request can also be rejected or cancelled. Once completed, rejected or cancelled, it cannot be reopened.
- ⚠ ASSUMPTION — verify: the exact email you receive and how long the stages take are not stated in the specs.
- Some modules have gates that need a role the first administrator may not get. The source notes this openly. If a module refuses you even though you are an administrator, tell your platform operator rather than trying to work around it.

## 3. Task: Choose your office type (segment profile)

Your office type decides which modules are switched on to begin with.

| Office type | Profile | Status today |
|---|---|---|
| Government department | `govt_dept` | Available. Modules are **not** set up automatically; you or the operator choose them (Task 4 and 5). |
| Small government office (block, tehsil, section office) | `govt_small_office` | Available. 17 modules are set up automatically when the office is onboarded. ⚠ ASSUMPTION — verify: read from code, not run live. |
| PSU or Board | `psu` | Available. Full commercial set is set up automatically. |
| Section 8 company | `section8` | Available. Modules for finance, payroll, grants and HR are set up automatically. |
| Small business (MSME) | `small_office` | **Not active.** There is no separate MSME profile today. Do not plan on it. |
| Education or University | none | **Not built.** There is no education profile, and no student admissions, fees or exams features. |

Steps, if you need to apply a profile yourself:

1. Open **Admin → Settings → Modules** and look for the office-type (profile) choice. ⚠ ASSUMPTION — verify the screen name; the function exists as "apply organisation profile".
2. Pick your profile from the list.
3. Confirm. The profile's default modules are switched on, and everything those modules depend on comes with them.
4. Check the result in the module list (Task 4).

Important facts:

- Automatic set-up at onboarding is controlled by a platform switch that is **off by default**. If your office was onboarded while it was off, nothing was set up for you. Apply a profile by hand as above.
- Automatic set-up never overwrites modules you already chose.
- Profile "rule packs" (for example 7th Pay Commission pay rules, IDA/CDA, UGC scales) and "terminology" are **labels only today**. Selecting them does not change how pay, leave or appraisal is calculated. Do not rely on them to apply your pay rules; check your payroll settings directly.

## 4. Task: Turn modules on or off

A module is a block of features, such as Finance or Payroll. Turning one off hides it from your office. It does not delete data.

### Turn a module on

1. Open **Admin → Settings → Modules**.
2. Find the module.
3. Switch it **On**.
4. Select **Save Changes**.
5. The module's required partners are added automatically (for example, Payroll brings in Employee). The list shows these as needed by another module.

### Turn a module off

1. Open **Admin → Settings → Modules**.
2. Switch the module **Off** and select **Save Changes**.

You will be refused if:

- The module is a **core** module. Core modules are always on: identity, organisation, configuration, workflow and audit.
- Another module you use depends on it. The message names the blocking modules. Turn those off first. For example, you cannot switch off Employee while Payroll is on.

### Turn on a whole group

1. Choose a bundle (a ready-made group, for example the finance group).
2. Select **Enable bundle**. All modules in the group switch on with their dependencies.
3. The recruitment-split bundle is refused unless the platform has turned that feature on.

### How long it takes

Changes can take up to about 60 seconds to reach every part of the system. If a menu item has not appeared, wait a minute and refresh.

### Read this before relying on module switches

CivitasOne currently keeps the list of "which modules does this office have" in **more than one place** (the module catalogue, an older switch list, plan records and an office configuration record). They are joined together only when the platform has turned on the "catalogue is the single source" setting, which is **off by default**. Practical consequences:

- The module screen you edit may not be the one that decides what your staff see. If your changes do not show, report it to your platform operator and name the module.
- If the platform has turned the single-source setting on, the older switch list is read-only and shows "modules are managed by the catalogue".
- A tenant administrator can also change the office configuration record's module map. That map is **not read by any part of the system we could find**, so it appears to do nothing. Do not use it to switch modules.
- When the platform has turned on approval for module changes (see Task 7), you cannot switch modules directly at all.

## 5. Task: Apply a plan to your office

A plan is a package of modules, user limits and storage. Plans and prices are set by the platform operator.

1. Ask your platform operator which plan fits your office.
2. If your office is allowed to apply plans directly, open the plan screen, choose the plan, and select **Apply**. ⚠ ASSUMPTION — verify the screen exists for tenant administrators.
3. If approval is required, the operator raises a request and a **second operator** must approve it. Nobody can approve their own request. Nothing changes until it is approved.
4. The module list is rebuilt from the plan. Check it (Task 4).

Be aware:

- Changing a subscription, for example from the Subscription page, does **not** automatically change your modules. The only link between a plan and your modules is the plan-application step above. Always check the module list after any plan change.
- **Self-service upgrade is not complete.** Selecting upgrade records your request but does not take payment or change your plan. Do not treat it as an upgrade. Contact your platform operator.
- The plan comparison list shown to tenant administrators is a fixed sample list, not your real plans or prices. Do not use it to decide. Ask your operator for current plans and prices.
- Downgrade is a request with a reason of at least 10 characters. It is refused if the new plan is not cheaper, or if your current users or storage exceed the new plan's limits. A platform operator other than the one who raised it must approve, and the change takes effect only at the end of your billing period.

## 6. Task: Understand "off", "shadow" and "enforce" (module enforcement)

This is the setting that decides what happens when someone tries to use a module your office does not have. **Only the platform operator can change it.** You cannot set it. This section helps you understand what you see.

| Level | In plain terms | What your staff see |
|---|---|---|
| **off** | Checking is relaxed. | A module you have switched off is still blocked (message "module disabled"). Unclear cases, such as an unrecognised page, are **allowed**. |
| **shadow** | Practice run. | Nothing is blocked. The system quietly records "this would have been blocked" so the operator can check the set-up is right before turning blocking on. |
| **enforce** | Strict. | Anything outside your modules is refused. If the central module service is down, users see a "temporarily unavailable, retry" message, not a licence refusal. |

What you need to know:

- **The default is off**, so most offices are not strictly enforced today. Do not assume a switched-off module is locked away for security. Treat module switching as tidying the menu, not as a security control.
- Offices set up automatically from a profile start in **shadow**, not enforce.
- The operator cannot set enforce on an office that has never had modules chosen. That is intentional.
- A mode change reaches the system within about a minute.
- In some cases payroll and procurement services give the benefit of the doubt and allow access if the module service is down or the office was never set up. One service (SmartTransfer) refuses instead. This is known and inconsistent.
- The web screens hide menus when the list of your modules is unknown, so a "show everything" display does not mean you own everything.

If staff report being blocked, or see a module they should not, ask the operator to tell you your office's current level.

## 7. Task: Manage users and roles

User and role tools belong to the identity function, not the settings screens. Menu names follow the existing manual: ⚠ ASSUMPTION — verify.

### Add a user

1. Open **Admin → Users**.
2. Select **+ Invite User**.
3. Enter name and official email, then choose a role, department and branch.
4. Select **Send Invite**. The person shows as **Invited** until they set a password.

Notes:

- A duplicate email in your office is refused.
- Adding many users at once works only if your office has "usable logins" enabled; otherwise it is refused. There is a size limit.
- Password reset links are limited to 3 requests per 15 minutes per person.

### Change a person's roles

1. Open the person in **Admin → Users**.
2. Choose **Roles** and tick or untick staff roles.
3. Select **Save**. The change applies the next time they sign in or refresh. ⚠ ASSUMPTION — verify the exact timing.

Rules you cannot override:

- You cannot change your own roles.
- You cannot give platform or governance roles: `super_admin`, `platform_admin`, `admin`, `tenant_admin`, `security_admin`, `audit_admin`, `billing_admin` and similar. Ask the platform operator.
- You can give an admin-type role (for example `finance_admin`) only if you hold it yourself.
- The target person must be active.
- Role lists are checked all-or-nothing: one disallowed role refuses the whole change.

### Make, suspend, lock or deactivate a user

1. Open the person, then choose **Actions**.
2. Choose Suspend, Lock or Deactivate. Their history stays.
3. You cannot do this to your own account, and you cannot remove the **last active tenant administrator**. Always keep at least two.

### Custom roles and permissions (advanced)

You can create your own roles and attach permissions. A permission or role can be given only if you already hold every permission it carries. Some names are reserved for the platform. ⚠ ASSUMPTION — verify: the specs say the platform may read authority from the sign-in token rather than these tables, so custom roles may not control access in other modules. Test a custom role with a real user before relying on it.

### Extra security

- Two-step sign-in (an authenticator-app code) can be set up. Only authenticator codes work; text and email codes are not implemented. ⚠ ASSUMPTION — verify: the specs do not confirm that sign-in actually requires the code. Do not claim to auditors that two-step sign-in is enforced until the operator confirms it.
- Government identity logins (SAML, ePramaan, NIC single sign-on, DigiLocker) are **not working**. Do not plan on them.

### Audit trail of role changes

Every role or permission change, with your stated reason, is recorded for audit. Give a clear reason each time.

## 8. Task: Set up approvals (maker-checker)

Maker-checker means one person prepares, a different person approves.

### What is already built in

1. Approvals run through the workflow module, which is always on.
2. A person who acted on an earlier step of an item cannot act on a later step of the same item.
3. For certain sensitive item types, the person who started the item can never approve it, even a super administrator.
4. Plan applications and downgrade approvals always need a second, different platform operator.
5. Suspending or reactivating an office needs a second approver by default, with a reason.

### Choose who approves

1. Make sure approvers hold the right role (Task 7). A task can be completed only by someone with the role it is assigned to, or the assigned person or their delegate.
2. Ask your workflow administrator to open the approval definitions (the designer), clone a ready-made template, set the steps, roles and levels, and **simulate** it with sample data before using it.
3. Deploy the definition.
4. Staff can delegate or forward approvals. A delegation from the person who submitted the item is itself treated as a conflict and refused.
5. To keep a record, every approval writes an audit entry.

### Things that do NOT work as you might expect

- **Spending limits are not enforced.** You can define "up to ₹X" authority limits and ask the system to check them, but the approval engine does not use them. Amount-based approval must be built into the approval definition itself. Test it with the simulator.
- Rejecting a payroll run or an asset disposal ends the approval but does **not** tell the owning module. Check the payroll or asset record yourself after a rejection.
- Some case-registry entries (court cases, legal matters, citizen requests, helpdesk tickets) are not created automatically from other modules. Register them by hand.
- Whether your office gets ready-made approval definitions for its segment is not confirmed. ⚠ ASSUMPTION — verify.

### Turning on approval for module changes (operator decision)

When the platform operator turns on "plan changes need approval", you cannot enable or disable modules, apply a profile, or enable a bundle directly. Every such change goes through a second person. If you see "this change requires approval", that is why.

## 9. Task: Change office settings

Settings are in four sections: **general**, **email**, **security** and **integrations**.

1. Open **Admin → Settings**.
2. Choose a section.
3. Change only the fields you need and select **Save**. Only the fields you change are updated.
4. Sections you have not set up show "not configured".

### Upload or remove your logo

1. Open **Admin → Settings → Branding**.
2. Upload a logo, or choose **Remove**. Very large files are refused. ⚠ ASSUMPTION — verify the size limit.

### Test your email settings

1. Open the email section and select **Send test email**.
2. Check the mailbox. The email password is never shown back to you; the screen only shows that one is saved.

### Name your hierarchy levels

1. Open **Admin → Organisation levels**. ⚠ ASSUMPTION — verify screen name.
2. Rename the level labels your office uses (for example Directorate, Division, Section).
3. Save.

### Feature flags

1. Open **Admin → Feature Flags** to turn individual features on for a share of users, or to use the emergency **kill** switch.
2. Create a flag, set a rollout percentage, then **Activate**.
3. To switch a feature off in an emergency, **Deactivate** it.

### Caution on settings

- There are two overlapping places that store office-level settings. Their relationship is not documented. If a setting does not take effect, tell your platform operator.
- Some office-configuration writes (modules, feature flags, billing) are saved immediately and **leave no audit record**. Use the proper screens above, which are audited.
- Other tools in the manual (webhooks, data export, custom domains, scheduled jobs, branding) are described in `docs/user-manual/10-ADMIN-SETTINGS.md`. They have not been re-checked for this guide. ⚠ ASSUMPTION — verify before relying on them.

## 10. Task: Check that your set-up is healthy

1. Open the module list and confirm the modules you expect are on.
2. Sign in as a normal staff user (not an administrator) and confirm the menu shows what you expect.
3. Ask your operator for your office's enforcement level (off, shadow or enforce).
4. Confirm at least two active tenant administrators.
5. Test one approval from start to finish with two different people.

## 11. What the platform operator does for you

Ask your platform operator when you need any of these:

- Create, suspend or reactivate an office. Suspension needs a second operator to approve and may be scheduled for a future time. Only a few moves are allowed: draft to active or archived, active to suspended or archived, suspended to active or archived. Archived is final. The wider list of tenant states in the tenant service (restricted, offboarding) cannot currently be entered, and there is no reactivation route there.
- Change enforcement level (Task 6).
- Create plans, set prices and renew subscriptions. Prices are in Indian rupees, with GST shown separately.
- Give platform or top-level administrator roles.
- Choose where your data is stored (shared or dedicated). This is not set by office type in the product today. ⚠ ASSUMPTION — verify.

## Known gaps at a glance

| Area | What is true today | What to do |
|---|---|---|
| Enforcement | Default is off; most offices fail open | Treat module switches as menu tidying, not security |
| Module lists | Several unconnected places hold the list | Verify results on a staff login; report mismatches |
| Plan to modules | Not automatic | Always apply the plan and recheck modules |
| Self-service upgrade | Records request only, no payment | Contact the operator |
| Plan comparison list | Sample data | Ask the operator for real plans |
| Rule packs, terminology | Labels only | Set pay/leave rules in the module itself |
| MSME profile | Inactive | Do not plan on it |
| Education | Not built | Do not plan on it |
| Spending limits | Defined but not enforced | Model amounts in the approval definition |
| Government sign-in | Not working | Use normal sign-in |
| Two-step sign-in | Enforcement unconfirmed | Verify with operator |
| Subscription and office status | Not linked; no automatic trial expiry | Operator manages manually |

## Troubleshooting

| You see | Likely reason | What to do |
|---|---|---|
| "Composition blocked" when turning a module off | Another module depends on it | Turn off the blocking module first |
| "Requires approval" when changing modules | Platform has switched on approval | Ask your operator to raise a plan application |
| "Modules managed by catalogue" on the old switch list | Platform made the catalogue the single source | Use the module catalogue screen |
| "Unknown module" or "unknown profile" | Selection not in the catalogue | Choose from the list shown |
| Cannot remove an administrator | Last active tenant administrator | Add another first |
| Cannot change your own roles | By design | Ask another administrator |
| Role refused | Role is platform-level or admin-type you do not hold | Ask the operator |
| Menu item missing after change | Up to a minute for the change to spread | Wait and refresh |

## Escalation

Contact your platform operator, with: your office name, what you did, the exact message shown, and the time. For role or sign-in problems, give the person's email, not their password.

## Related

- `docs/user-manual/10-ADMIN-SETTINGS.md`: screen-level chapter for admin settings.
- `docs/specs/admin/FRS.md`, `docs/specs/tenant/FRS.md`, `docs/specs/identity/FRS.md`, `docs/specs/workflow/FRS.md`: the behaviour this guide is based on.
- `docs/product/ENTITLEMENT-MODULE-CATALOGUE.md`, `docs/product/SEGMENT-CATALOGUE.md`: module and office-type catalogues.

## Assumptions & open questions

| # | Assumption / question | Owner role | Status |
|---|---|---|---|
| 1 | Screen names (Admin → Settings → Modules, Organisation levels, profile and plan screens) are taken from the existing manual or inferred from capabilities; the specs describe behaviour, not screens | Product | open |
| 2 | Whether tenant administrators can apply plans and profiles from a screen, or only via the operator | Platform/Admin | open |
| 3 | Live behaviour of automatic set-up for `govt_small_office`, `psu`, `section8` was read from code, not run | QA | open |
| 4 | Whether two-step sign-in is enforced at sign-in | Platform/Identity | open |
| 5 | Whether custom roles control access outside the identity service | Platform/Identity | open |
| 6 | Relationship between the two office-settings stores | Platform/Admin | open |
| 7 | Role-change timing, logo size limit, and invite email details | Platform/Identity | open |
| 8 | Webhooks, data export, custom domain and scheduled jobs chapters not re-verified | Platform Docs | open |
| 9 | Whether ready-made approval definitions exist per office type | Platform/Workflow | open |

## Change log

| version | date | author role | summary |
|---|---|---|---|
| 0.1.0 | 2026-12-01 | Documentation writer | Initial draft for tenant administrators, grounded in admin, tenant, identity and workflow FRS |
