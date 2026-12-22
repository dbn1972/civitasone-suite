/**
 * GAP-HR-SF-09a (W1 SF-09a): shared role tiers for the /hr page and action
 * gates. Each constant mirrors the hrms-service requireRole list it fronts
 * (checked per route by scripts/contract/hr-role-matrix.mjs, which follows
 * these imports). Pages alias them to a local, semantic name
 * (`const DISCIPLINARY_ROLES = HR_STAFF_ROLES;`) instead of re-typing the
 * array, so a backend tier change is one edit here, not forty.
 */
/** hr_admin + hr_officer + super_admin: the routine HR-staff tier (backend HR_ROLES in most hrms modules). */
export const HR_STAFF_ROLES = ["hr_admin", "hr_officer", "super_admin"];
/** hr_admin + super_admin only: lock/config/irreversible-step tier (attendance LOCK_ROLES, disciplinary HR_ROLES). */
export const HR_ADMIN_TIER_ROLES = ["hr_admin", "super_admin"];
/** Masters/bulk-import tier (employee-types, departments, designations, holidays, bulk-import HR_ROLES). */
export const HR_MASTERS_ADMIN_ROLES = ["hr_admin", "super_admin", "admin"];
/** HR staff + manager: approver tier (leave/wfh/shift/travel approve, attendance view). */
export const HR_STAFF_MANAGER_ROLES = [...HR_STAFF_ROLES, "manager"];
/**
 * UAT b23: who may open the /hr/employees directory. hrms-service DIRECTORY_ROLES (employee/routes.ts) is this plus a
 * bare "employee", but an employee's directory is empty (it is scoped to direct reports), so the page is only an empty
 * shell with an "add your first employee" prompt for them. Matches the sidebar entry (HR staff + manager) plus payroll staff.
 */
export const EMPLOYEE_DIRECTORY_VIEW_ROLES = [...HR_STAFF_ROLES, "manager", "payroll_admin", "payroll_officer"];
/** HR staff + manager + employee: modules with a self-service half (apar, benefits, regularisation view). */
export const HR_SELF_SERVICE_ROLES = [...HR_STAFF_MANAGER_ROLES, "employee"];
/**
 * Who may FILE a work-from-home request: hr_admin + hr_officer + super_admin +
 * employee (hrms-service attendance/routes.ts POST /v1/hrms/wfh-requests,
 * `requireRole(ctx, [...HR_ROLES, "employee"])`). Deliberately NOT
 * HR_SELF_SERVICE_ROLES: a manager-only session decides its team's requests
 * (HR_STAFF_MANAGER_ROLES) but cannot file one, so the form must not be shown.
 */
export const WFH_REQUEST_FILER_ROLES = [...HR_STAFF_ROLES, "employee"];
/**
 * Roles that may FILE an overtime request: backend POST /v1/hrms/overtime-requests
 * is requireRole([...HR_ROLES, "employee"]) (attendance/routes.ts). A bare
 * "manager" is rejected with 403, so the New Request entry points are hidden
 * for them (GAP-HR-OVERTIME-03 / GAP-HR-OVERTIME-NEW-02). Server stays the authority.
 */
export const OVERTIME_REQUEST_ROLES = [...HR_STAFF_ROLES, "employee"];
/** HR staff + finance_admin: loan/advance decide + export tier (loans-routes.ts HR_ROLES). */
export const HR_FINANCE_DECIDER_ROLES = [...HR_STAFF_ROLES, "finance_admin"];
/**
 * Medical claim approve/reject deciders. Mirrors hrms-service medical/routes.ts
 * HR_ROLES (hr_admin, hr_officer, super_admin, finance_officer) exactly; keep in sync.
 * Not the MEDICAL_INSURANCE_* tiers (those are insurance cards, not claim decisions).
 */
export const MEDICAL_CLAIM_DECIDER_ROLES = [...HR_STAFF_ROLES, "finance_officer"];
/** Roles that can open /hr/loans (loans-routes.ts). */
export const HR_LOANS_ROLES = [...HR_FINANCE_DECIDER_ROLES, "manager", "officer"];
/** Roles that can open /hr/advances and file one (adds employee self-service). */
export const HR_ADVANCE_ROLES = [...HR_LOANS_ROLES, "employee"];
/** id-cards/routes.ts admin tier. */
export const ID_CARD_ROLES = ["hr_admin", "security_admin", "super_admin"];
/** disciplinary/icc-routes.ts list/create/hearing tier. */
export const ICC_ACCESS_ROLES = [...HR_ADMIN_TIER_ROLES, "icc_member"];

/**
 * GAP-HR-EMPLOYEES-DETAIL-02: the narrower role list actually allowed to
 * administer an employee record -- PATCH /v1/hrms/employees/:id and the
 * Initiate Transfer/Promotion/Separation lifecycle actions are all
 * HR_ROLES-gated on the backend (employee/routes.ts), but the profile page
 * and its edit toggle used to render those controls for ANYONE who could
 * open the page at all (HR_ROLES above, which also admits "manager" and
 * "employee"). Named "hrRoles.ts" in the original gap catalog's fix step;
 * placed here instead, alongside FINANCE_ROLES/HR_ROLES/
 * PROPOSAL_WRITE_ROLES, to follow this file's own established convention
 * rather than add a second, competing home for the same kind of constant.
 * Mirrors employee/routes.ts's own HR_ROLES exactly -- keep in sync if
 * that list ever changes.
 */
export const EMPLOYEE_ADMIN_ROLES = [...HR_STAFF_ROLES];

/**
 * W1 SF-05a: who may use the audited reveal on the employee master
 * (POST /v1/hrms/pii/reveal). Mirrors REVEALABLE_EMPLOYEE_FIELDS in
 * services/hrms-service/src/modules/employee/pii-reveal.ts -- the service
 * enforces it regardless; this only hides the button from roles that would 403.
 */
export const EMPLOYEE_PII_REVEAL_ROLES = ["hr_admin", "super_admin"];

/**
 * FQ14: who may link / unlink the login an employee record belongs to (the
 * "Login link" card on the employee profile). Mirrors hrms-service
 * employee/routes.ts LOGIN_LINK_ROLES exactly: binding a login decides whose
 * payslips, leave and approvals a person sees, so it is the hr_admin tier --
 * narrower than EMPLOYEE_ADMIN_ROLES (which also admits hr_officer) on
 * purpose. Only this action is narrowed; who may open or edit the employee
 * page is unchanged.
 */
export const EMPLOYEE_LOGIN_LINK_ROLES = [...HR_ADMIN_TIER_ROLES];
/** UAT b18: who approves / rejects a pension scheme change (hrms CHECKER_ROLES); the requester never can. */
export const PENSION_SCHEME_CHECKER_ROLES = [...HR_ADMIN_TIER_ROLES];
export const EMPLOYEE_PHONE_REVEAL_ROLES = ["hr_admin", "hr_officer", "super_admin"];

/**
 * Medical insurance (hrms-service medical/routes.ts). Mirrors that file's
 * insurance-specific tiers exactly -- deliberately narrower than the medical
 * module's claim-decision HR_ROLES (no finance_officer):
 *  - EDIT: add / edit / remove the record (INSURANCE_WRITE_ROLES) -- the
 *    employee-master PII write tier (HR staff), and the roles that see
 *    dependant names;
 *  - REVEAL: audited reveal of the clear card number / scheme id
 *    (INSURANCE_REVEAL_ROLES) -- the SF-05a PAN / bank reveal tier;
 *  - READ: who may open another employee's insurance card (backend
 *    SELF_ROLES minus employee): values are masked for all of them.
 */
export const MEDICAL_INSURANCE_EDIT_ROLES = [...HR_STAFF_ROLES];
export const MEDICAL_INSURANCE_REVEAL_ROLES = [...HR_ADMIN_TIER_ROLES];
export const MEDICAL_INSURANCE_READ_ROLES = [...HR_STAFF_ROLES, "finance_officer", "manager"];

/**
 * Mirrors READER_ROLES in services/hrms-service/src/modules/pay-matrix/routes.ts
 * (GET /v1/hrms/pay-matrix and /lookup): HR staff + payroll_admin + finance_officer.
 */
export const PAY_MATRIX_READER_ROLES = [...HR_STAFF_ROLES, "payroll_admin", "finance_officer"];

export const PROPOSAL_WRITE_ROLES = [
  "works_admin",
  "works_operator",
  "super_admin",
  "dao",
  "do",
  "sdo",
  "section_officer",
] as const;

/**
 * GAP-WORKS-EXECUTION-ISSUES-04 / GAP-WORKS-EXECUTION-WORKID-02: roles the
 * works-service execution module admits on its mutation routes (close issue,
 * record progress, add scope, physical-complete). Mirrors execution/routes.ts
 * WRITE_ROLES EXACTLY — the service stays authoritative (403); this list only
 * decides whether the UI offers the control at all. Keep in sync with that
 * constant.
 */
export const ISSUE_CLOSE_ROLES = [
  "works_admin",
  "works_operator",
  "super_admin",
  "dao",
  "do",
  "sdo",
  "section_officer",
] as const;

/**
 * GAP-WORKS-EXECUTION-WORKID-02: roles allowed to certify physical completion
 * or close a work. The two backend routes differ slightly — close is
 * dao/do/works_admin/super_admin; physical-complete additionally admits sdo
 * (execution/routes.ts). This UI gate is the UNION so the two cards show for
 * anyone who can perform EITHER; each action's own 403 stays authoritative.
 */
export const WORK_CLOSURE_ROLES = ["dao", "do", "sdo", "works_admin", "super_admin"] as const;

export function canCloseIssue(roles: readonly string[]): boolean {
  return roles.some((r) => (ISSUE_CLOSE_ROLES as readonly string[]).includes(r));
}

export function canManageWorkClosure(roles: readonly string[]): boolean {
  return roles.some((r) => (WORK_CLOSURE_ROLES as readonly string[]).includes(r));
}

/**
 * UX gate for the finance module's nav entry + `/finance/*` layout (Medium
 * finding: finance screens rendered for every role — the server-side
 * boundary already 403s a non-finance role on every endpoint, this list
 * just decides whether the UI offers the door at all).
 *
 * This is the union of every role that finance-service's own route guards
 * actually admit somewhere across its modules — re-derived from
 * services/finance-service/src/modules/**\/routes.ts's own FINANCE_ROLES/
 * READER_ROLES/APPROVER_ROLES/ADMIN_ROLES constants (grep for `_ROLES =` in
 * that tree), not assumed. Deliberately broader than the plain
 * "finance_officer/finance_admin/super_admin" triad so a role with narrower,
 * legitimate access to only SOME finance screens (an auditor reading GL, a
 * budget or procurement officer reading budget/sanction data, an accounts
 * officer approving payments, a payroll_admin hitting the PFMS salary-bill
 * bridge, a tenant/org admin) still sees the module at all — hiding it from
 * them would be a new UX regression, not a fix. "accountant" was checked
 * against this same grep and does not exist as a role anywhere in the core
 * accounting-cycle modules (only in the separate `simplified` small-office
 * mode) — finance_officer is the real role in this codebase.
 */
export const FINANCE_ROLES = [
  "finance_officer",
  "finance_admin",
  "super_admin",
  "audit_officer",
  "budget_officer",
  "procurement_officer",
  "accounts_officer",
  "payroll_admin",
  "tenant_admin",
  "admin",
] as const;

/**
 * GAP-REVENUE-HOME-01 / GAP-REVENUE-ASSESSEES-DETAIL-02: roles that revenue-service
 * grants on its own routes — derived (not assumed) from the service's route
 * guards: collection/routes.ts REVENUE_ROLES ("revenue_admin", "revenue_officer",
 * "finance_admin", "super_admin", "tenant_admin") and analytics/routes.ts
 * READ_ROLES (adds "revenue_analyst"), plus assessment/routes.ts and
 * trade-license/routes.ts which also allow "revenue_collector". This is the client-side counterpart to
 * that server enforcement: a signed-in user with NONE of these roles gets
 * "access restricted" on direct navigation to any /revenue/* URL, instead of
 * reading assessee financial/PII data the backend would otherwise 403. The
 * /revenue layout FAILS CLOSED when roles are unknown (empty array).
 */
export const REVENUE_ROLES = [
  "revenue_admin",
  "revenue_officer",
  "revenue_collector",
  "revenue_analyst",
  "finance_admin",
  "super_admin",
  "tenant_admin",
  "admin",
] as const;

/**
 * GAP-FINANCE-OPENING-BALANCES-04: roles finance-service lets POST
 * /v1/finance/opening-balances (masters/fy-routes.ts WRITER_ROLES). Other
 * FINANCE_ROLES members (finance_officer, audit_officer, ...) can read the
 * balances but get a 403 only AFTER confirming, so the entry form is hidden
 * for them. Mirrors that constant exactly -- keep in sync.
 */
export const OPENING_BALANCE_WRITE_ROLES = ["finance_admin", "super_admin"] as const;

/**
 * GAP-FINANCE-PAYMENTS-04: roles finance-service lets create a payment
 * (POST /v1/finance/payments/eft) and trigger the PFMS sync action
 * (payments/routes.ts FINANCE_ROLES). audit_officer / budget_officer /
 * procurement_officer / accounts_officer can open the page but would 403 after
 * typing a reason, so the buttons are hidden for them. Mirrors that constant.
 */
export const PAYMENT_WRITE_ROLES = ["finance_officer", "finance_admin", "super_admin"] as const;

/**
 * GAP-FINANCE-CHART-OF-ACCOUNTS-05: roles finance-service lets create a head of account (POST /v1/finance/accounts)
 * and map its PFMS HoA code (PATCH /v1/finance/accounts/:id/hoa): budget/routes.ts FINANCE_ROLES. The rest of
 * FINANCE_ROLES (audit_officer, budget_officer, procurement_officer, accounts_officer, payroll_admin, tenant_admin,
 * admin) can READ the chart but would get a 403 only after filling the form, so "+ Add Head" and the form are hidden
 * for them. (A control account additionally needs finance_admin/super_admin; the server enforces that.) Mirrors that
 * constant exactly -- keep in sync.
 */
export const ACCOUNT_HEAD_WRITE_ROLES = ["finance_officer", "finance_admin", "super_admin"] as const;

/**
 * GAP-FINANCE-EXPENDITURE-ADVANCES-NEW-03: roles payroll-service lets search the employee lookup
 * (GET /v1/payroll/employee-lookup: employee-lookup/routes.ts LOOKUP_ROLES), which the new-advance form uses to PICK
 * the officer an advance is issued to. finance_admin was added by B17 (owner decision 2026-11-26), so the officer picker is
 * offered to it too; a role still outside the list falls back to a typed officer name (no employee id). Mirrors
 * that constant exactly -- keep in sync.
 */
export const EMPLOYEE_LOOKUP_ROLES = ["payroll_admin", "payroll_officer", "super_admin", "hr_admin", "finance_officer", "finance_admin"] as const;

/**
 * UX gate for every page under /hr, /hr/payroll and /hr/recruitment (all
 * three share hr/layout.tsx's single `requireAnyRole(HR_ROLES)` call, since
 * payroll and recruitment are sub-trees of the same URL prefix and layout).
 *
 * GAP-HR-SF-09a moved this list here verbatim from hr/layout.tsx's own local
 * `const HR_ROLES = [...]` — a zero-behavior-change extraction, mirroring
 * how FINANCE_ROLES/PROPOSAL_WRITE_ROLES already live in this shared file
 * instead of each layout re-declaring its own copy. See hr/layout.tsx's own
 * doc comment for the full history of *why* this list contains what it
 * does (in particular, why "employee"/"manager" are included even though
 * many individual HR-admin routes still correctly reject them).
 *
 * This list is NOT guaranteed to agree with every individual hrms-service /
 * payroll-service route's own `requireRole(ctx, ...)` list — by design, it
 * is the union of what ANY /hr sub-area needs, not what every single route
 * needs. Known disagreements between this list (or a specific page's own
 * tighter gate) and the backend are tracked, one GAP id per pattern, in
 * tests/contract/hr-role-matrix.allowlist.json and enforced not to grow
 * silently by tests/contract/hr-role-matrix.contract.test.ts — read that
 * pair before assuming a role belongs here.
 *
 * Deliberately NOT `as const` (unlike FINANCE_ROLES/PROPOSAL_WRITE_ROLES
 * above): the original hr/layout.tsx declaration was a plain `string[]`
 * passed straight into `requireAnyRole(allowed: string[])`, and this
 * extraction keeps that exact type so the call site needs no cast or
 * spread — a smaller diff for a change that must not alter behavior.
 *
 * GAP-HR-SF-09b widened this list by four roles, resolving the largest
 * cluster of tests/contract/hr-role-matrix.allowlist.json's drift entries
 * (GAP-HR-SF09A-001/002/003/011/012/014, ~149 of the ~186 tracked drifts).
 * This is the SAME reciprocal-widening move FINANCE_ROLES's own doc comment
 * above already describes making in the mirror-image direction ("a
 * payroll_admin hitting the PFMS salary-bill bridge"); this side of that
 * exchange had never been made:
 *
 *  - "finance_officer", "finance_admin": already named directly in >120
 *    hrms-service/payroll-service routes this layout gates (gpf, nps,
 *    pension, cpf, pay-matrix, payroll-config, apprentice-stipend,
 *    consultant-invoice, contractor-bill, contracts, loans, salary-slips) --
 *    HR-hosted but finance-owned statutory/benefit/vendor-payment modules.
 *    Confirmed intended (not just backend-reachable-by-accident) by
 *    redesign/gaps/hr.md GAP-HR-ADVANCES-04 and GAP-HR-LOANS-04, both of
 *    which independently arrive at "add finance_admin ... to HR_ROLES" as
 *    the fix once finance access is confirmed intentional. Every route
 *    these two roles reach still enforces its OWN `requireRole(ctx, ...)`
 *    check first -- this list only stops the layout from turning them away
 *    before that real check ever runs; it grants no new backend access.
 *  - "admin": bare "admin" was already admitted by FOUR of this same /hr
 *    tree's own page-level gates (departments/new, designations/new,
 *    leave-policies, locations/new -- see hrTileAccess.ts) and by several
 *    backend files, but rejected at this outer layout gate first -- the
 *    single most internally-inconsistent finding in the SF-09a sweep
 *    (GAP-HR-SF09A-002): the web layer disagreed with itself.
 *  - "officer": a real, if legacy, platform role -- confirmed via
 *    services/policy-service/src/modules/roles/keycloak-catalog.ts's own
 *    "7 role names the real Keycloak realm actually issues" list, and via
 *    apps/web/src/app/api/auth/dev-login/route.ts's `officer` persona --
 *    used consistently by 4 hrms-service files (employee-types-routes.ts,
 *    engagement-policy.ts, loans-routes.ts, face-verification/routes.ts)
 *    for years, but never reachable through /hr at all (GAP-HR-SF09A-003/
 *    011/014; redesign/gaps/hr.md's own EMPLOYEE-TYPES-04 speculates this
 *    role "cannot be verified" -- the keycloak catalog resolves that doubt).
 *
 * NOTE for reviewers: this is the one entry in GAP-HR-SF-09b's fix set that
 * genuinely widens access at the single outermost gate for the entire /hr,
 * /hr/payroll and /hr/recruitment tree, rather than correcting an
 * already-narrow page-level gate -- flagged for explicit sign-off per the
 * campaign's security-change convention, even though every one of these
 * four roles already had real, intentional backend access this list was
 * simply failing to let them reach. Deliberately NOT adding here (left
 * allowlisted, see hr-role-matrix.allowlist.json): the ad hoc audit/panel roles
 * that no web page consumes (audit_admin, interviewer, vigilance_officer).
 * W1 SF-09b later added "hiring_manager" and "dept_head" (a web page already
 * depends on each; see the inline comment on the entries) and moved it_admin's
 * device-trust routes to their real consumer, /admin/devices.
 */
/**
 * W1 SF-09b: the 14 roles the /hr tree admitted before hiring_manager and
 * dept_head were added. Mirrors services/hrms-service shared/roles.ts
 * STAFF_ROLES exactly (the backend's own "any staff member" list).
 */
export const HR_BASELINE_ROLES = [
  "hr_admin",
  "hr_officer",
  "payroll_officer",
  "payroll_admin",
  "tenant_admin",
  "platform_admin",
  "super_admin",
  "manager",
  "employee",
  // GAP-HR-ICC-06: a nominated ICC member holding ONLY icc_member (no HR
  // role) was redirected to /dashboard by this layout before /hr/icc's own
  // (already-correct) page/API gate ever ran. hrTileAccess.ts's
  // HR_TILE_ROLE_OVERRIDES already maps "/hr/icc" to icc_member (GAP-HR-
  // HOME-01), so the hub already filters correctly once this layout admits
  // the role at all.
  "icc_member",
  "admin",
  "officer",
  "finance_officer",
  "finance_admin",
];

export const HR_ROLES = [
  ...HR_BASELINE_ROLES,
  // W1 SF-09b: the backend admits both, and a web page already depends on
  // each. hiring_manager: hr/recruitment/requisitions/page.tsx lists it in
  // its own gate and requisition-routes.ts admits it on all 7 routes, but
  // this outer layout redirected a hiring_manager-only account first.
  // dept_head: hr/goals consumes performance-dev-routes.ts (goals,
  // development plans), which admits it. UI shell only -- every route keeps
  // its own backend requireRole; no backend guard changes.
  "hiring_manager",
  "dept_head",
];

/**
 * W1 SF-09b: roles that may open recruitment requisitions
 * (requisition-routes.ts CREATE_ROLES: list + create + submit + clone).
 */
export const RECRUITMENT_REQUISITION_ROLES = [...HR_STAFF_MANAGER_ROLES, "hiring_manager"];

/** W1 SF-09b: hr/payroll config-write tier (payroll_admin + super_admin), e.g. disbursement config. */
export const PAYROLL_CONFIG_ROLES = ["payroll_admin", "super_admin"];

/** W1 SF-09b: payroll run/admin tier (mirrors roleGuard.PAYROLL_ADMIN_ROLES; kept here so pages whose tests mock roleGuard can share it). */
export const PAYROLL_STAFF_ROLES = ["payroll_admin", "payroll_officer", "super_admin"];
/** PR #2459 review B1: opening YTD approvers -- payroll-service opening-ytd/routes.ts CHECKER_ROLES (makers: PAYROLL_STAFF_ROLES). */
export const OPENING_YTD_CHECKER_ROLES = ["payroll_admin", "super_admin"];

/**
 * Roles that can OPEN the payroll runs page (hr/payroll/page.tsx renders
 * PermissionDenied for anyone else, and GET /v1/payroll/runs 403s them).
 * Mirrors roleGuard.PAYROLL_READER_ROLES; kept here so pages whose tests mock
 * roleGuard (hr/dashboard) can share it. workRoles.payrollReader.test.ts keeps
 * the two from drifting.
 */
export const PAYROLL_READER_ROLES = [...PAYROLL_STAFF_ROLES, "hr_admin", "finance_officer"];

/** W1 SF-09b: payroll salary-slip / structure admin tier (payroll-service payroll/routes.ts). */
export const PAYROLL_SALARY_ADMIN_ROLES = ["payroll_admin", "payroll_officer", "super_admin", "hr_admin", "finance_officer"];

/** W1 SF-09b: icc-routes.ts GET /icc/complaints/:id (the only route that returns complainant/respondent identity) is icc_member-only by POSH Act s.16 design. */
export const ICC_IDENTITY_ROLES = ["icc_member"];

/**
 * GAP-HR-LEAVE-POLICIES-01/02: roles allowed to administer leave policy
 * rules (the /hr/leave-policies page and its backend, policy-admin-routes.ts's
 * HR_ADMIN_ROLES — keep both in sync).
 *
 * Two corrections from the gap catalogue's first-pass list
 * (["hr_admin", "super_admin", "admin"]), re-derived from the actual role
 * catalogue rather than assumed:
 *  - Did NOT carry over the bare "admin" role. It IS a defined Keycloak realm
 *    role (infra/keycloak/civitasone-realm.json) and hr/layout.tsx admits it
 *    (HR_BASELINE_ROLES), and employee-types / office-locations accept it —
 *    but granting it authority over leave-entitlement policy (which feeds
 *    leave debit and payroll LOP) is a policy call nobody has made, so it is
 *    deliberately absent here AND from policy-admin-routes.ts's HR_ADMIN_ROLES.
 *    The hub tile (hrTileAccess.ts) uses THIS constant, so an "admin"-only
 *    session is no longer offered a tile that ends in PermissionDenied.
 *    OWNER DECISION pending: should "admin" manage leave policies? If yes,
 *    add it to this list and to the backend list in the same change.
 *  - Added tenant_admin/platform_admin: both already clear hr/layout.tsx's
 *    HR_ROLES (so they reach this page today) but were denied by the old,
 *    narrower list here and by the backend — the exact same dead-end class
 *    of bug GAP-HR-LEAVE-POLICIES-01 reports for hr_officer, just for two
 *    different roles ("Reverse mismatch too" in that gap's evidence).
 *    Unlike hr_officer (a lower/narrower HR tier — widening leave-entitlement
 *    authority to it is a policy call needing HR sign-off, NOT done here),
 *    tenant_admin/platform_admin are already-trusted, tenant-wide
 *    administrative roles elsewhere in this app, so closing their dead end
 *    is a safe, non-widening fix.
 *  - hr_officer is deliberately NOT added: leave-policies changes affect
 *    payroll/LOP calculation, and the catalogue's own risk note says that
 *    widening needs explicit HR sign-off. GAP-HR-LEAVE-POLICIES-01 instead
 *    stops hr_officer's dead-end by hiding the /hr/leave "Policies" link for
 *    roles that can't use it (see leave/page.tsx's canManagePolicies).
 */
export const LEAVE_POLICY_ADMIN_ROLES = ["hr_admin", "super_admin", "tenant_admin", "platform_admin"];

/**
 * GAP-PAYROLL-INCOME-TAX-02 / GAP-PAYROLL-FORM16-06: hr/layout.tsx's broad
 * HR_ROLES admits "manager" and "employee" to every /hr/payroll/* URL (by
 * design — see HR_ROLES's own doc comment), but income-tax and Form 16 are
 * individual salary/tax detail screens that need their own tighter,
 * page-level gate, the same way hr/payroll/page.tsx already has its own
 * local `PAYROLL_ADMIN_ROLES` check.
 *
 * Re-derived from payroll-service's actual route guards rather than
 * assumed: this exact 6-role list is `READER_ROLES` in
 * services/payroll-service/src/modules/tax/routes.ts (income-tax,
 * tax/computation, tax/form16, tax-declarations) AND in
 * modules/statutory-returns/routes.ts (form12ba) AND in
 * modules/form16-pdf/routes.ts (the single-employee Form 16 PDF route) —
 * three independent backend files agreeing on the identical list. Critically,
 * "manager" is NOT in any of them (a manager gets a flat 403), and "employee"
 * is scoped server-side to their own record (`enforceEmployeeOwnership` /
 * `isSelfServiceEmployee`) regardless of what id the request names — so an
 * `employee` caller reaching one of these pages only ever gets back their own
 * row, never a tenant-wide list. This constant exists so the WEB page stops
 * fetching (and a `manager` session stops seeing a confusing 403/empty page)
 * before that backend call ever runs, not because the backend itself was
 * leaking cross-employee data — it wasn't.
 */
export const PAYROLL_TAX_READER_ROLES = [
  "payroll_admin",
  "payroll_officer",
  "super_admin",
  "hr_admin",
  "finance_officer",
  "employee",
];

/**
 * GAP-PAYROLL-STATUTORY-PERQUISITE-04 / GAP-PAYROLL-STATUTORY-NPS-03: the
 * statutory PF/ESI/TDS/Gratuity/GPF/NPS *report* endpoints
 * (services/payroll-service/src/modules/statutory/routes.ts's own
 * `READER_ROLES`) are tenant-wide listings with no self-service scoping at
 * all (unlike PAYROLL_TAX_READER_ROLES's tax/form12ba endpoints) — "employee"
 * is deliberately absent here, matching the backend exactly, not widened to
 * match the broader constant above. Perquisite's own form12ba GET does
 * support a self-scoped "employee" caller (see PAYROLL_TAX_READER_ROLES),
 * but that page's UI is an admin lookup-by-arbitrary-employee-id tool plus an
 * admin-only add-component form (statutory-returns/routes.ts's
 * `STATUTORY_ROLES`, which is narrower still — payroll_admin/payroll_officer/
 * super_admin only), so gating the whole page at this privileged tier avoids
 * inviting self-service use of a tool that isn't built for it.
 */
export const PAYROLL_STATUTORY_ADMIN_ROLES = [
  "payroll_admin",
  "payroll_officer",
  "super_admin",
  "hr_admin",
  "finance_officer",
];

/**
 * GAP-ASSETS-DETAIL-02: roles asset-service admits on its asset mutation
 * routes (transfer, dispose, request-disposal, barcode tag, create). Mirrors
 * the ASSET_ROLES constant in the asset-service package's lifecycle and
 * register route modules exactly -- keep in sync if that list changes. The
 * client gate is UX only; the service stays authoritative (403).
 */
export const ASSET_WRITE_ROLES = ["asset_manager", "asset_admin", "super_admin"] as const;

export function canWriteAssets(roles: readonly string[]): boolean {
  return roles.some((r) => (ASSET_WRITE_ROLES as readonly string[]).includes(r));
}

/**
 * Roles asset-service admits on the GL-account part of the asset SETTINGS (SETTINGS_ROLES in the enterprise routes
 * module): GL-head change requests and their approval, GL approval control, "post pending". finance_admin is included
 * because the GL chart is shared with finance. Client gate is UX only.
 */
export const ASSET_SETTINGS_ROLES = ["asset_admin", "finance_admin", "super_admin"] as const;

/** The capitalisation approval control (and its OFF request / approval) stays asset_admin / super_admin only (APPROVER_ROLES). */
export const ASSET_APPROVER_ROLES = ["asset_admin", "super_admin"] as const;

export function canManageAssetSettings(roles: readonly string[]): boolean {
  return roles.some((r) => (ASSET_SETTINGS_ROLES as readonly string[]).includes(r));
}

export function canManageAssetCapitalisation(roles: readonly string[]): boolean {
  return roles.some((r) => (ASSET_APPROVER_ROLES as readonly string[]).includes(r));
}

/**
 * GAP-FINANCE-BUDGET-SANCTIONS-04: roles finance-service lets POST
 * /v1/finance/sanctions (budget/routes.ts FINANCE_ROLES). The read-only budget
 * roles (audit_officer, procurement_officer, ...) can open the sanctions list
 * but get a 403 on create, so the "+ New Sanction" button is hidden for them.
 * Mirrors that constant exactly -- keep in sync.
 */
export const SANCTION_CREATE_ROLES = ["finance_officer", "finance_admin", "super_admin"] as const;

/**
 * GAP-ASSETS-FLEET-MAINTENANCE-05: roles asset-service admits on the fleet
 * mutation routes (the ADMIN list in the asset-service fleet routes module).
 * Client gate is UX only; the service stays authoritative (403).
 */
export const FLEET_WRITE_ROLES = ["super_admin", "asset_admin", "fleet_manager"] as const;

export function canWriteFleet(roles: readonly string[]): boolean {
  return roles.some((r) => (FLEET_WRITE_ROLES as readonly string[]).includes(r));
}

/**
 * fin-payroll-02: payroll-service role lists for the finish-wave mutations.
 * Mirrors the route guards exactly (the service stays authoritative; these
 * only decide whether a control is shown).
 *  - STATUTORY_WRITE: perquisite-components upsert/delete (statutory-returns STATUTORY_ROLES).
 *  - CONFIG_ADMIN: gratuity / bonus rule rows, declaration window, arrears approval policy.
 *  - ARREAR_DECIDER: POST /v1/payroll/arrears/:id/approve|reject (maker != checker enforced server-side).
 */
export const PAYROLL_STATUTORY_WRITE_ROLES = ["payroll_admin", "payroll_officer", "super_admin"] as const;
export const PAYROLL_CONFIG_ADMIN_ROLES: readonly string[] = ["payroll_admin", "super_admin"] as const;
export const PAYROLL_ARREAR_DECIDER_ROLES = ["payroll_admin", "payroll_officer", "super_admin"] as const;
/**
 * F103: PATCH /v1/payroll/reimbursements/:id/approve|reject. Mirrors
 * payroll-service world-class-routes.ts DECIDER_ROLES -- hr_admin is a
 * reimbursements reader/filer (PAYROLL_HR_READER_ROLES) but not an approver.
 */
export const PAYROLL_REIMBURSEMENT_DECIDER_ROLES: readonly string[] = ["payroll_admin", "payroll_officer", "super_admin"] as const;

// ═══════════════════════════════════════════════════════════════════════════
// Works module (approvals / billing / account-compile / hub) role & status
// constants. Derived from services/works-service route guards; the server
// remains the authority, these only decide what the UI offers.
// (Merged alongside the HR/finance/asset/payroll constants above — a prior
// edit had replaced the whole file with only this works block, dropping the
// others; restored here so every importer resolves.)
// ═══════════════════════════════════════════════════════════════════════════

/** Roles the works-service accepts for creating an AA or TS (WRITE_ROLES). */
export const AA_CREATE_ROLES = ["works_admin", "works_operator", "super_admin", "dao", "do", "sdo"];
export const TS_CREATE_ROLES = AA_CREATE_ROLES;

/**
 * Roles the works-service accepts for finalizing an AA or TS. The finalize
 * routes gate on the same WRITE_ROLES as create (routes.ts), so the two sets
 * are identical today; kept as its own named constant so a future narrower
 * finalize gate (e.g. DAO/DO only) is a one-line change here.
 */
export const APPROVAL_FINALIZE_ROLES = ["works_admin", "works_operator", "super_admin", "dao", "do", "sdo"];

/** Roles that may read the AA/TS registers (READ_ROLES). */
export const APPROVALS_READ_ROLES = [
  "works_admin",
  "works_operator",
  "works_viewer",
  "super_admin",
  "dao",
  "do",
  "sdo",
  "section_officer",
  "estimator",
];

/**
 * Statuses the works-service will actually accept a finalize request for.
 * domain.ts canFinalize() allows ONLY "draft" — a "submitted" record returns
 * 422 FINALIZATION_BLOCKED. The UI must therefore treat only "draft" as
 * finalizable (the previous {draft, submitted} set offered a guaranteed-422
 * button on submitted records).
 */
export const FINALIZABLE_STATUSES = new Set<string>(["draft"]);

/**
 * Statuses counted as "pending" in the register stat cards. An approval is
 * pending exactly while it is still finalizable (i.e. "draft"); once
 * finalized it is no longer pending. Kept in lock-step with
 * FINALIZABLE_STATUSES so the Pending count and the Finalize button can never
 * disagree about what is outstanding (GAP-WORKS-APPROVALS-02).
 */
export const PENDING_STATUSES = FINALIZABLE_STATUSES;

/** Terminal statuses the server reports once a finalize has been applied. */
export const FINALIZED_STATUSES = new Set<string>(["finalized", "approved", "published"]);

/**
 * GAP-WORKS-BILLING-WORKID-03: roles the works-service billing routes accept
 * for a bill/MB finalize (POST .../finalize). Mirrors billing/routes.ts
 *   WRITE_ROLES = ["works_admin","works_operator","super_admin","dao","do",
 *                  "sdo","section_officer","estimator"]
 * narrowed to the owner-decided finalizer set (below), so the UI only offers the irreversible Advance control to a
 * caller the server will actually accept. The server remains the authority (every
 * finalize route calls requireRole and the consumer re-checks the transition);
 * this gate is defence-in-depth + UX, hiding a control that would otherwise
 * 403.
 *
 * OWNER DECISION 2026-10-14: the finalize roles are SO, SDO, estimator, auditor,
 * DAO and DO, with works_admin and super_admin as override, and the maker
 * (creator/issuer) can never finalize their own record. The works-service
 * enforces the per-step authority (finalizeStepRoles, mirrored by
 * FINALIZE_STEP_OFFICER_ROLE / canAdvanceFinalizeStep below) and the
 * maker-checker rule in both the route and the consumer. works_operator may
 * create/issue but holds no finalize step, so it is NOT in this list.
 */
export const BILLING_FINALIZE_ROLES = [
  "works_admin",
  "super_admin",
  "dao",
  "do",
  "sdo",
  "section_officer",
  "estimator",
  "auditor",
];

/**
 * GAP-WORKS-BILLING-MEASUREMENTS-NEW-02: roles the works-service accepts for POST /v1/works/billing/measurements
 * (billing/routes.ts WRITE_ROLES). Gates the "Record measurement" row actions on the BoQ and MB lists.
 */
export const MEASUREMENT_RECORD_ROLES = [
  "works_admin",
  "works_operator",
  "super_admin",
  "dao",
  "do",
  "sdo",
  "section_officer",
  "estimator",
];

/** Roles that may read the billing registers (billing/routes.ts READ_ROLES). */
export const BILLING_READ_ROLES = [...BILLING_FINALIZE_ROLES, "works_operator", "works_viewer"];

/**
 * The authority conventionally responsible for each finalize step, keyed by
 * the TARGET status. Shown in the confirm dialog as guidance ("Steps the bill
 * to DAO finalized — DAO authority") so the operator knows which officer the
 * step represents. NOT a client-side enforcement map (see the DECISION on
 * BILLING_FINALIZE_ROLES above). Account-compile is DAO/DO (billing/routes.ts).
 */
export const BILL_STEP_AUTHORITY: Record<string, string> = {
  so_finalized: "Section Officer (SO)",
  sdo_finalized: "Sub-Divisional Officer (SDO)",
  auditor_finalized: "Auditor",
  dao_finalized: "Divisional Accounts Officer (DAO)",
  do_finalized: "Divisional Officer (DO)",
};

export const MB_STEP_AUTHORITY: Record<string, string> = {
  so_finalized: "Section Officer (SO)",
  sdo_finalized: "Sub-Divisional Officer (SDO)",
  estimator_finalized: "Estimator",
  do_finalized: "Divisional Officer (DO)",
};

/**
 * GAP-WORKS-BILLING-WORKID-03: per-step finalize authority, keyed by the TARGET
 * status. Mirrors works-service billing/domain.ts finalizeStepRoles() (the
 * route requires it and answers 403 otherwise): the officer for the step plus
 * the tenant admin overrides. The server stays the authority.
 */
const STEP_ADMIN_ROLES = ["works_admin", "super_admin"];
export const FINALIZE_STEP_OFFICER_ROLE: Record<string, string> = {
  so_finalized: "section_officer",
  sdo_finalized: "sdo",
  estimator_finalized: "estimator",
  auditor_finalized: "auditor",
  dao_finalized: "dao",
  do_finalized: "do",
};

export function canAdvanceFinalizeStep(sessionRoles: string[], nextStatus: string): boolean {
  const officer = FINALIZE_STEP_OFFICER_ROLE[nextStatus];
  const allowed = officer ? [officer, ...STEP_ADMIN_ROLES] : STEP_ADMIN_ROLES;
  return allowed.some((r) => sessionRoles.includes(r));
}

/**
 * GAP-WORKS-BILLING-ACCOUNT-COMPILE-02: roles the works-service accepts for
 * POST /v1/works/billing/account-compile. Mirrors billing/routes.ts exactly
 * (["dao","do","works_admin","super_admin"]). Used by the account-compile
 * layout's requireAnyRole gate so a user without the role is redirected rather
 * than shown a live form that 403s on submit.
 */
export const ACCOUNT_COMPILE_ROLES = ["dao", "do", "works_admin", "super_admin"];

// ─── Works hub (GAP-WORKS-HOME-05) ───────────────────────────────────────────
// Role allow-lists for the /works hub tiles, Quick Actions and masters create.
// Each mirrors a works-service server-side gate so the hub never offers a
// control the API will reject; the server stays the authority.

/**
 * Who may create/finalize works proposals, tenders, account-compile etc. — the
 * hub's Quick Actions card gates on this. (Previously declared inline in
 * works/page.tsx as WORKS_ADMIN_ROLES.)
 */
export const WORKS_ADMIN_ROLES: readonly string[] = [
  "works_admin",
  "dao",
  "do",
  "super_admin",
  "div_officer",
];

/**
 * Who may READ the works module (dashboard, registers, masters list, reports).
 * Mirrors works-service reporting/routes.ts and masters/routes.ts READ_ROLES —
 * notably includes works_operator and works_viewer, which WORKS_ADMIN_ROLES
 * omits. The Masters and Reports tiles gate on this so an operator/viewer who
 * legitimately needs them is not hidden out.
 */
export const WORKS_READ_ROLES: readonly string[] = [
  "works_admin",
  "works_operator",
  "works_viewer",
  "super_admin",
  "dao",
  "do",
  "sdo",
  "section_officer",
  "estimator",
];

/**
 * Who may create works master data. Mirrors works-service
 * modules/masters/routes.ts ADMIN_ROLES exactly (the POST
 * /v1/works/masters/:prefix gate) — deliberately NARROWER than
 * WORKS_READ_ROLES: a works_operator/works_viewer may list masters but the
 * create endpoint 403s them, so the UI must not offer the Add control.
 */
export const WORKS_MASTERS_WRITE_ROLES: readonly string[] = [
  "works_admin",
  "super_admin",
];

/** True when any of `sessionRoles` is in `allowed`. Pure; for UI gating. */
export function worksRolesAllow(
  sessionRoles: readonly string[],
  allowed: readonly string[],
): boolean {
  return sessionRoles.some((r) => allowed.includes(r));
}

/**
 * SF-20: roles workflow-service admits on GET /v1/workflow/tasks, the call behind the /approvals
 * inbox. Mirrors `ROLES` in services/workflow-service/src/modules/tasks/routes.ts; keep in sync.
 * Note tenant_admin and platform_admin are not in that list, so the API refuses them today.
 */
export const WORKFLOW_TASK_ROLES: readonly string[] = [
  "workflow_user", "workflow_admin", "super_admin", "hr_admin", "manager",
  "payroll_admin", "procurement_admin", "procurement_officer",
  "estab_officer", "estab_admin", "estab_section_officer", "estab_under_secretary", "estab_deputy_secretary",
];

/**
 * UAT b23: roles workflow-service admits on GET /v1/workflow/analytics/summary, the call behind the
 * /workflow hub. Mirrors `ROLES` in services/workflow-service/src/modules/analytics/routes.ts; keep in sync.
 * This is NOT the same set as WORKFLOW_TASK_ROLES: an HR, payroll or procurement approver can open the
 * /approvals inbox but is refused the hub's analytics, so the hub is a dead end for them.
 */
export const WORKFLOW_ANALYTICS_ROLES: readonly string[] = [
  "workflow_user", "workflow_admin", "super_admin", "tenant_admin",
];

/**
 * W1 SF-09b (owner decision 2026-10-14, "allow + guard"): hiring_manager and
 * dept_head are admitted to the /hr shell, so every page without a gate of
 * its own gets one that mirrors its backend route. Goals is the only
 * formerly-ungated page they may reach (performance-dev-routes.ts admits
 * dept_head for development plans and goal updates); the rest keep them out.
 */
export const HR_GOALS_ROLES = [...HR_BASELINE_ROLES, "dept_head"];
/** workforce-planning/routes.ts READER_ROLES (headcount, forecasts, KPIs, budget, diversity). */
export const WORKFORCE_READER_ROLES = [...HR_STAFF_MANAGER_ROLES, "finance_officer"];

// ── W1 SF-09c: remaining inline role literals migrated to shared constants ────

/**
 * W1 SF-09c: audit-trail reader tier (audit-service GET /audit/events).
 * These roles are NOT in HR_ROLES: audit_officer/audit_admin have no general
 * /hr access; the /hr/audit-log page gates itself explicitly. Keep in sync
 * with services/audit-service/src/modules/events/routes.ts.
 */
export const AUDIT_LOG_READER_ROLES: readonly string[] = [
  "audit_officer",
  "audit_admin",
  "super_admin",
  "platform_admin",
] as const;

/**
 * W1 SF-09c: location-admin tier shared by /hr/locations/{list,new,[id]/edit}.
 * Mirrors services/location-service location WRITE_ROLES; kept in sync by
 * convention (see hr-role-matrix noBackendRouteFound entry GAP-HR-SF09A-018).
 */
export const HR_LOCATION_ADMIN_ROLES: readonly string[] = [
  "location_user",
  "location_admin",
  "super_admin",
  "admin",
  "hr_admin",
] as const;

/**
 * W1 SF-09c: payroll self-service tier (my-slips, flex-benefit elections).
 * = PAYROLL_SALARY_ADMIN_ROLES + employee. Mirrors payroll-service
 * payroll/routes.ts READER_ROLES + self-service employee gate.
 */
export const PAYROLL_EMPLOYEE_ROLES = [
  ...PAYROLL_SALARY_ADMIN_ROLES,
  "employee",
] as const;

/**
 * W1 SF-09c: payroll + HR reader tier for payroll-loans and reimbursements
 * staff view (= PAYROLL_STAFF_ROLES + hr_admin).
 */
export const PAYROLL_HR_READER_ROLES = [
  ...PAYROLL_STAFF_ROLES,
  "hr_admin",
] as const;

/**
 * W1 SF-09c: FNF compute/admin tier. Mirrors payroll-service fnf/routes.ts
 * FNF_ROLES (the roles that may compute or manage a settlement).
 */
export const FNF_COMPUTE_ROLES: readonly string[] = [
  "payroll_admin",
  "hr_admin",
  "super_admin",
  "finance_officer",
] as const;

/**
 * W1 SF-09c: FNF read tier (FNF_COMPUTE_ROLES + payroll_officer who submits).
 * Mirrors payroll-service fnf/routes.ts FNF_READ_ROLES.
 */
export const FNF_READ_ROLES: readonly string[] = [...FNF_COMPUTE_ROLES, "payroll_officer"] as const;

/** W1 SF-09c: FNF submit tier (payroll-service fnf/routes.ts SUBMIT_GATE). */
export const FNF_SUBMIT_ROLES = ["payroll_admin", "payroll_officer"] as const;

/** W1 SF-09c: FNF finance-approval tier. */
export const FNF_FINANCE_APPROVE_ROLES = ["finance_officer", "payroll_admin"] as const;

/** W1 SF-09c: FNF disburse tier. */
export const FNF_DISBURSE_ROLES = ["payroll_admin", "super_admin"] as const;

/**
 * W1 SF-09c: expense-claim decide tier. Mirrors services/hrms-service
 * social/routes.ts EXPENSE_DECIDE_ROLES (approve/reject/view-receipt).
 */
export const HR_EXPENSE_DECIDE_ROLES: readonly string[] = [
  "manager",
  "hr_admin",
  "finance_officer",
  "super_admin",
] as const;

/**
 * GAP-HR-VIGILANCE-01 (owner decision, 26 Nov 2026): who may READ the (masked) vigilance register --
 * hrms-service gap-features VIGILANCE_LIST_ROLES -- and who may REVEAL a case's allegation text
 * (VIGILANCE_REVEAL_ROLES): the dedicated `vigilance_officer` role (already in the Keycloak realm) plus
 * super_admin as audited break-glass. hr_admin / hr_officer read the masked register but cannot reveal.
 */
export const VIGILANCE_LIST_ROLES = [...HR_STAFF_ROLES, "vigilance_officer"];
export const VIGILANCE_REVEAL_ROLES = ["vigilance_officer", "super_admin"];
