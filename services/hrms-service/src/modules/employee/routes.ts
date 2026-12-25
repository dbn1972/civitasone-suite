import type { FastifyInstance, FastifyRequest } from "fastify";
import type { RequestContext } from "@civitasone/types";
import { ZodError, z } from "zod";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { zodFieldErrors } from "@civitasone/schemas/http";
import { employeesListSchema } from "@civitasone/schemas/web";
import {sendValidated, sendAccepted } from "@civitasone/schemas/validate";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { PiiDecryptError } from "../../shared/pii-crypto.js";
import { createEmployeeBody, confirmEmployeeBody, confirmationRecommendationBody, CONFIRMATION_OVERRIDE_MIN, probationExtensionBody, idParam, loginLinkBody, updateEmployeeBody, employeeLocationBody, bulkEmployeeLocationBody, employeeListQuery, officerIdsQuery, SENSITIVE_UPDATE_FIELDS, NAME_CORRECTION_REASON_MESSAGE } from "./validators.js";
import { assertKnownEngagementType } from "./engagement-policy.js";
import { resolveEmployeeForActor } from "./actor-link.js";
import { setEmployeeLoginLink } from "./login-link.js";
import { transferBody, separateBody } from "../lifecycle/validators.js";
import { promotionBody } from "../lifecycle/validators.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import * as repo from "./repo.js";
import { isExitedStatus } from "./status.js";
import { setEmployeeLocation, setEmployeeLocationBulk } from "./location-assign.js";
import { assertEligibleManager, isSameEmployeeId } from "./manager-eligibility.js";
import { pensionSchemeRoutes } from "./pension-scheme-routes.js";
import { uanBlindIndexEnabled } from "../../shared/s8-flags.js";
import { findEmployeesByUan } from "./uan-lookup.js";
import { db } from "../../shared/db.js";
import { emitAudit } from "../recruitment/audit-emit.js";

const HR_ROLES    = ["hr_admin", "hr_officer", "super_admin"];
const READER_ROLES = [...HR_ROLES, "manager"];
const UAN_LOOKUP_ROLES = ["hr_admin", "payroll_admin", "payroll_officer", "super_admin"];
const uanLookupBody = z.object({ uan: z.string().trim().regex(/^\d{12}$/, "UAN must be exactly 12 digits") }).strict();
// HRMS role-based review, Problem B: GET /v1/hrms/employees (the LIST route
// just below) backs hr/directory's Employee Directory page. Its response
// (queries.listEmployees: id/employeeNo/name/department/employeeType/status)
// carries no PII, no salary, no bank/PAN -- ordinary, low-sensitivity
// company-directory information every employee should be able to look up.
// "employee" is added HERE, specifically for that one route.
//
// Deliberately NOT added to READER_ROLES itself: that constant also gates
// GET /v1/hrms/employees/:id further down, which returns a much richer
// per-employee detail record for an ARBITRARY id in the tenant (masked bank
// account/IFSC/PAN, phone, reportingTo, managerId -- see
// queries.getEmployeeDetail). Widening READER_ROLES directly would have let
// any employee pull up any other employee's masked-PII detail record by id
// enumeration -- a materially bigger change than "let employees see the
// directory" and out of this fix's scope.
// b3 payroll gap batch (GAP-PAYROLL-ARREARS-01 / BONUS-01 / CORRECTIONS-02 /
// OFF-CYCLE-02 / REIMBURSEMENTS-01): payroll staff must pick employees by
// name (EntityPicker -> searchEmployees) and see names instead of UUIDs on
// the payroll registers (server-side ids= lookup). This LIST route returns,
// per employee: id, employeeNo, name, department, employeeType, status,
// dateOfJoining, designation, grade and work email (queries.listEmployees)
// -- no bank/PAN/phone/address. Payroll staff already read every employee's
// payroll rows (salary, arrears, claims, bank-file data) tenant-wide, so
// these directory fields are a strictly smaller set. Admitted to the LIST route only (not
// READER_ROLES, which also gates the richer GET /:id detail) and treated as
// tenant-wide on the list route below -- otherwise a payroll officer
// with no direct reports would get an empty picker.
const PAYROLL_DIRECTORY_ROLES = ["payroll_admin", "payroll_officer"];
// FQ14 (security review of PR #2379, finding 4): binding a login to an
// employee record decides whose payslips, leave and approvals a person sees --
// an identity action, not an HR-data edit -- so it is held to HR admins only.
// hr_officer (the day-to-day HR role) is deliberately excluded; tenant_admin /
// platform_admin are not employee-record roles anywhere in this file.
const LOGIN_LINK_ROLES = ["hr_admin", "super_admin"];
const DIRECTORY_ROLES = [...READER_ROLES, "employee", ...PAYROLL_DIRECTORY_ROLES];

/**
 * SEC finding (HRMS role review): READER_ROLES lets a bare "manager" read
 * ANY employee tenant-wide via both routes below — the underlying queries
 * took no actor/reporting-chain parameter at all. Editing was already
 * correctly restricted (PATCH excludes "manager"); this closes the matching
 * read-scope gap.
 *
 * A caller whose only READER_ROLES membership is "manager" (none of
 * HR_ROLES) may read only their own direct reports, via
 * hrmsEmployees.managerId — the same reporting-line FK orgchart's
 * tree-building and leave/routes.ts's manager-exemption check
 * ("isManagerOfTarget = ... emp.managerId === actorEmp.id") already use for
 * exactly this relationship. Direct reports only (not the full subtree),
 * matching that leave/routes.ts precedent rather than inventing a different
 * shape here.
 *
 * hrms_employees also has live `reporting_officer_id`/`hod_id` columns
 * (migrations/0007_geo_attendance_ro.sql) — checked and deliberately NOT
 * used: they are absent from schema.ts (never Drizzle-mapped) and are not
 * read or written by any application code; that migration's own comment
 * ("managerId already exists, we use it as reporting officer") documents
 * managerId as the intended field. managerId is the one every existing
 * "who reports to whom" consumer in this codebase actually uses.
 *
 * Returns:
 *  - undefined  caller holds an HR_ROLES role — unrestricted, tenant-wide
 *               read access, unchanged from before this fix (HR membership
 *               wins even if the caller ALSO holds "manager").
 *  - a string   caller is manager-only and linked to this hrms_employees
 *               row (see resolveEmployeeForActor) — restrict reads to
 *               direct reports of this id.
 *  - null       caller is manager-only but has NO resolvable employee link
 *               yet — fail CLOSED (no reporting relationship is provable),
 *               not fail-open "no scope = see everyone".
 */
async function resolveManagerScope(ctx: RequestContext, req: FastifyRequest): Promise<string | null | undefined> {
  const isHrActor = HR_ROLES.some((r) => ctx.roles.includes(r));
  if (isHrActor) return undefined;
  const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
  return actorEmp?.id ?? null;
}

/** Today's calendar date in India (YYYY-MM-DD); en-CA formats as ISO. */
function todayIST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export async function employeeRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/hrms/employees", async (req, reply) => {
    const ctx = resolveContext(req);
    // GAP-HR-SF-06 (EntityPicker): this route now also backs the picker's
    // search(q)/resolve(ids) adapters (lib/entityAdapters/employee.ts) --
    // deliberately left on the exact same DIRECTORY_ROLES gate rather than
    // a wider or narrower one. DIRECTORY_ROLES is the already-decided scope
    // for "who may browse/search the employee list" (see this route's own
    // DIRECTORY_ROLES comment above); the only currently-undecided question
    // in this area (GAP-HR-DIRECTORY-04) is which *fields* it returns, and
    // this change adds none -- q/ids reuse queries.listEmployees's existing
    // id/employeeNo/name/department/employeeType/status shape unchanged.
    requireRole(ctx, DIRECTORY_ROLES);
    const q = employeeListQuery.parse(req.query);
    // Payroll staff are tenant-wide on this LIST route only (see
    // PAYROLL_DIRECTORY_ROLES) -- applied here, not inside
    // resolveManagerScope, so a manager+payroll_officer user's GET /:id
    // detail scope is untouched.
    const managerScope = PAYROLL_DIRECTORY_ROLES.some((r) => ctx.roles.includes(r))
      ? undefined
      : await resolveManagerScope(ctx, req);
    sendValidated(reply, employeesListSchema, await queries.listEmployees(ctx.tenantId, q.limit, q.offset, q.employeeType, managerScope, q.q, q.ids, q.status, q.excludeStatuses, (q.contractEndBefore || q.projectId || q.contractStatus) ? {
      ...(q.contractEndBefore ? { contractEndBefore: q.contractEndBefore } : {}),
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.contractStatus ? { contractStatus: q.contractStatus } : {}),
    } : undefined));
  });

  // UAN exact-match lookup through the blind index (flag HRMS_UAN_BLIND_INDEX_ENABLED; off = 404). Same roles that may
  // reveal a UAN (pii-reveal.ts). POST with a JSON body, NOT a query string, so the value is never in a URL or an access log.
  // It is only used to compute the keyed hash and is never logged or echoed, and the response holds no identifier other than employee id / number / name / status.
  app.post("/v1/hrms/employees/by-uan", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = resolveContext(req);
    if (!uanBlindIndexEnabled()) throw new HttpError(404, "NOT_FOUND", "Not found");
    requireRole(ctx, UAN_LOOKUP_ROLES);
    const { uan } = uanLookupBody.parse(req.body ?? {});
    const { matches } = await findEmployeesByUan(ctx.tenantId, uan);
    // Audited like a reveal (actor, tenant, hit or miss; never the UAN), fail closed: no audit row, no answer.
    await db.transaction((tx) => emitAudit(tx, { tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId }, "employee_uan_lookup", "employee",
      matches.length === 1 ? matches[0]!.id : ctx.tenantId, { hit: matches.length > 0, matchCount: matches.length }));
    void reply.header("cache-control", "no-store");
    return reply.send({ data: matches, count: matches.length });
  });

  // UX-R5 (names, not ids): name + designation for the maker / checker / officer ids a record screen holds.
  // Same who-may-browse gate as the directory list above; returns no other field, so no manager scope applies.
  app.get("/v1/hrms/employees/officers", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DIRECTORY_ROLES);
    const { ids } = officerIdsQuery.parse(req.query);
    return reply.send({ data: await queries.officersByIds(ctx.tenantId, ids) });
  });

  app.post("/v1/hrms/employees", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = createEmployeeBody.parse(req.body);
    await assertKnownEngagementType(ctx.tenantId, body.employeeType);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createEmployee(ctx, body));
  });

  app.patch("/v1/hrms/employees/:id/confirm", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = confirmEmployeeBody.parse(req.body);
    // SEC CRITICAL (status-integrity fix): synchronous pre-check, same
    // rationale as the fitness-status/activate/reverse-no-show routes in
    // agent1-gap-routes.ts — confirmEmployee only PUBLISHES a command
    // (commands.ts) and answers 202 immediately; without this check here, an
    // invalid confirmation (of a terminated/separated/retired/already-
    // confirmed employee) would fail silently in the async consumer after
    // the caller already got a "success" response. A fresh, uncached read
    // (repo.findById, not the cached queries.getEmployee) so a very recent
    // status change is never masked by a stale cache entry.
    const emp = await repo.findById(id, ctx.tenantId);
    if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
    if (emp.status !== "probation") {
      throw new HttpError(
        409,
        "INVALID_STATUS_TRANSITION",
        `employee cannot be confirmed from status '${emp.status}' — only an employee in 'probation' status can be confirmed`,
      );
    }
    // GAP-HR-CONFIRMATION-02: a confirmation date must be a real, bounded
    // service-record date -- not before the employee even joined, and not
    // postdated into the future (backdating is normal for govt orders;
    // future-dating is not a thing this action means).
    const todayIso = new Date().toISOString().slice(0, 10);
    if (body.confirmationDate > todayIso) {
      throw new HttpError(400, "VALIDATION_FAILED", "confirmationDate cannot be in the future");
    }
    if (body.confirmationDate < emp.dateOfJoining) {
      throw new HttpError(400, "VALIDATION_FAILED", "confirmationDate cannot be before the employee's date of joining");
    }
    // GAP-HR-CONFIRMATION-01 (owner decision, 26 Nov 2026): the reporting manager records a
    // recommendation; HR confirms. Nothing is hard-blocked, but confirming with NO recommendation on
    // record (or a "not recommended" one) needs an override remark, which lands in the audit event.
    const recommendation = (await repo.findLatestConfirmationRecommendations(ctx.tenantId, [id])).get(id);
    if (!recommendation || recommendation.recommendation === "not_recommended") {
      if ((body.overrideRemark ?? "").trim().length < CONFIRMATION_OVERRIDE_MIN) {
        throw new HttpError(
          422,
          "CONFIRMATION_OVERRIDE_REMARK_REQUIRED",
          recommendation
            ? `the reporting manager did not recommend this confirmation; give an override remark of at least ${CONFIRMATION_OVERRIDE_MIN} characters to confirm anyway`
            : `no reporting-manager recommendation is on record; give an override remark of at least ${CONFIRMATION_OVERRIDE_MIN} characters to confirm anyway`,
        );
      }
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.confirmEmployee(ctx, id, body));
  });

  // GAP-HR-CONFIRMATION-01: the REPORTING MANAGER records the probation-confirmation recommendation
  // (recommended | not_recommended + remark). Only the employee's own reporting manager -- the actor
  // must be linked to the employee record that hrms_employees.manager_id points at -- not any manager
  // and not HR (HR's own step is the confirm above, with an override remark when this is missing).
  // 202 + consumer: a history row is appended, so a manager can change their mind with the earlier one kept.
  app.post("/v1/hrms/employees/:id/confirmation-recommendation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ["manager"]);
    const { id } = idParam.parse(req.params);
    const body = confirmationRecommendationBody.parse(req.body);
    const emp = await repo.findById(id, ctx.tenantId);
    if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
    const actorEmp = await resolveEmployeeForActor(ctx.tenantId, ctx.actorId);
    if (!actorEmp || emp.managerId !== actorEmp.id) {
      throw new HttpError(403, "NOT_REPORTING_MANAGER", "only the employee's reporting manager can record a confirmation recommendation");
    }
    if (emp.status !== "probation") {
      throw new HttpError(409, "INVALID_STATUS_TRANSITION", `a confirmation recommendation can only be recorded for an employee on probation (status '${emp.status}')`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.recommendConfirmation(ctx, id, body));
  });

  // GAP-HR-CONFIRMATION-05: record a probation extension. Same HR_ROLES gate
  // and synchronous-precheck shape as .../confirm above -- this only
  // publishes a command and answers 202 immediately, so both the status
  // precondition and the "does newEndDate actually move the date forward"
  // input check must happen here, not silently fail later in the consumer.
  app.patch("/v1/hrms/employees/:id/probation-extension", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = probationExtensionBody.parse(req.body);
    const emp = await repo.findById(id, ctx.tenantId);
    if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
    if (emp.status !== "probation") {
      throw new HttpError(
        409,
        "INVALID_STATUS_TRANSITION",
        `employee cannot have probation extended from status '${emp.status}' — only an employee in 'probation' status can be extended`,
      );
    }
    const currentEnd = await repo.findCurrentProbationEnd(id, ctx.tenantId);
    if (currentEnd && body.newEndDate <= currentEnd) {
      throw new HttpError(400, "VALIDATION_FAILED", `newEndDate must be after the current probation end (${currentEnd})`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.extendProbation(ctx, id, body));
  });

  app.patch("/v1/hrms/employees/:id/transfer", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = transferBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.transferEmployee(ctx, id, body));
  });

  // eOffice loop — submit a transfer for administrative approval. Records a
  // transfer request in `pending_approval` and returns its id (used as the
  // eFile source_ref_id). The decision returns on hrms.transfer.file_decided.
  app.post("/v1/hrms/employees/:id/transfer/submit-approval", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = transferBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.submitTransferForApproval(ctx, id, body));
  });

  // eOffice loop — submit a promotion for administrative approval. Records a
  // promotion request in `pending_approval` and returns its id (used as the
  // eFile source_ref_id). The decision returns on hrms.promotion.file_decided.
  app.post("/v1/hrms/employees/:id/promotion/submit-approval", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = promotionBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.submitPromotionForApproval(ctx, id, body));
  });

  app.patch("/v1/hrms/employees/:id/separate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = separateBody.parse(req.body);
    // SEC CRITICAL (status-integrity fix): synchronous pre-check, same
    // rationale as confirm's and the generic PATCH /:id route's above --
    // separateEmployee only PUBLISHES a command and answers 202
    // immediately; without this check here, PATCH /separate on an
    // already-exited employee was silently accepted (live-reproduced: 202
    // twice on an already-separated employee), unlike its sibling
    // /confirm above, which already rejects an exited employee via its own
    // probation-only check. isExitedStatus/EXITED_STATUSES (status.ts) is
    // the right check here rather than confirm's narrower "must be exactly
    // 'probation'" one -- separation is legitimately initiated from
    // 'active'/'confirmed' etc., so a positive allowlist would reject the
    // real, non-exited flow this route exists for. A fresh, uncached read
    // (repo.findById, not the cached queries.getEmployee) so a very recent
    // status change is never masked by a stale cache entry.
    const emp = await repo.findById(id, ctx.tenantId);
    if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
    if (isExitedStatus(emp.status)) {
      throw new HttpError(409, "EMPLOYEE_EXITED", `employee has status '${emp.status}' and can no longer be updated via this endpoint`);
    }
    // HIGH (UAT 12-service-career): the consumer flips the employee to
    // 'separated' and publishes employee.separated (F&F) the moment it runs,
    // regardless of effectiveDate -- a retirement dated 2027-03-31 took the
    // employee out of service months early. Pending/effective-dated separation
    // is not modelled (hrms_separations has no 'pending_effective' status and
    // the lifecycle effective-scheduler only drains promotions/transfers), so a
    // future-dated separation is REJECTED rather than applied early; the
    // employee stays active. Re-submit on/after the effective date. "Today" is
    // the Indian calendar date (IST) so an HR officer filing on the day itself
    // before 05:30 IST is not rejected by the UTC date still being yesterday.
    if (body.effectiveDate > todayIST()) {
      throw new HttpError(
        422,
        "SEPARATION_DATE_IN_FUTURE",
        `effectiveDate ${body.effectiveDate} is in the future; a separation can only be recorded on or after its effective date (today is ${todayIST()}). The employee remains in service until then.`,
      );
    }
    // N1: lastWorkingDate was never gated, so an effectiveDate of today with a
    // future lastWorkingDate slipped through and still flipped the employee to
    // separated immediately. Same not-in-the-future rule and 422 shape.
    if (body.lastWorkingDate && body.lastWorkingDate > todayIST()) {
      throw new HttpError(
        422,
        "SEPARATION_DATE_IN_FUTURE",
        `lastWorkingDate ${body.lastWorkingDate} is in the future; a separation can only be recorded on or after the last working day (today is ${todayIST()}). The employee remains in service until then.`,
      );
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.separateEmployee(ctx, id, body));
  });

  app.get("/v1/hrms/employees/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    // GAP-HR-EMPLOYEES-DETAIL-02: a plain "employee" may now open THEIR OWN
    // record (the /hr layout admits them, and they used to hit an "Access
    // restricted" wall on their own profile). "employee" is deliberately
    // NOT in READER_ROLES (that would allow id enumeration of every
    // colleague's masked-PII detail); it is admitted here and then held to
    // own-record-only by the scope check below.
    requireRole(ctx, [...READER_ROLES, "employee"]);
    const { id } = idParam.parse(req.params);
    const managerScope = await resolveManagerScope(ctx, req);
    if (managerScope !== undefined) {
      // Non-HR caller: gate on the raw row BEFORE building the full shaped
      // detail. A genuinely nonexistent id (raw === null) falls through
      // unchanged to the getEmployeeDetail/404 path below, for every role
      // alike — this only ever turns an existing-but-not-mine record into a
      // 403, never a real 404 into something else.
      const raw = await queries.getEmployee(id, ctx.tenantId);
      const isSelf = raw != null && managerScope != null && raw.id === managerScope;
      // Direct reports are a MANAGER privilege; a plain employee (even one
      // who happens to be someone's manager-of-record in the data) only
      // ever gets their own row.
      const isDirectReport = ctx.roles.includes("manager") && raw != null && managerScope != null && raw.managerId === managerScope;
      // An employee-only caller never learns whether an arbitrary id exists:
      // anything but their own record is 403, a nonexistent id included
      // (managers keep the documented 404 for a genuinely missing id).
      if (!raw && !ctx.roles.includes("manager")) {
        throw new HttpError(403, "FORBIDDEN", "you may only view your own employee record");
      }
      if (raw && !isSelf && !isDirectReport) {
        // 403, not a disguised 404: matches leave/routes.ts's identical
        // "not self, not a direct report" ownership check
        // (HttpError(403, "FORBIDDEN", "...or, for managers, a direct
        // report's)")) for consistency, and the employee id-space is an
        // unguessable UUID, so 403 here doesn't meaningfully aid enumeration.
        throw new HttpError(403, "FORBIDDEN", ctx.roles.includes("manager")
          ? "managers may only view their own record and their direct reports' records"
          : "you may only view your own employee record");
      }
    }
    // GAP-HR-EMPLOYEES-NEW-02: basic pay is returned to the HR roles that can
    // create the record with it (HR_ROLES) and to nobody else -- a manager
    // reading a direct report, or an employee reading their own record, gets the
    // same detail as before, without the pay field.
    const includePay = HR_ROLES.some((r) => ctx.roles.includes(r));
    const detail = await queries.getEmployeeDetail(id, ctx.tenantId, { includePay });
    if (!detail) throw new HttpError(404, "NOT_FOUND", "employee not found");
    return reply.send(detail);
  });

  app.patch("/v1/hrms/employees/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = updateEmployeeBody.parse(req.body);
    // GAP-HR-EMPLOYEES-DETAIL-EDIT-03: bank account/IFSC/UAN/ESIC/PRAN route
    // salary and statutory credits, edited on this same generic profile-
    // update route with no separate confirmation and, until now, no
    // required reason -- a single hr_officer could change salary bank
    // details with nothing but the resulting audit "update" outcome (no
    // old/new, no changed-field list) to show for it later. Per the
    // published decision packet's recommendation (reason + masked-old/new
    // audit; a second-approver maker-checker step was left an open
    // question, not made a hard requirement): require a real reason before
    // any of these five fields changes at all.
    const touchesSensitiveField = SENSITIVE_UPDATE_FIELDS.some((f) => body[f] !== undefined);
    if (touchesSensitiveField && !body.reason) {
      throw new HttpError(
        400,
        "REASON_REQUIRED",
        "A reason (at least 10 characters) is required when changing bank account, IFSC, UAN, ESIC, or PRAN.",
      );
    }
    // SEC CRITICAL (status-integrity fix): this generic profile-update route
    // had no status check at all — a terminated/separated/retired employee's
    // mobile/email/bank-account/IFSC etc. could still be edited. Synchronous
    // pre-check here (fresh, uncached read) so the caller gets an immediate,
    // clear rejection instead of a silently dropped async write; the
    // consumer (employee/consumer.ts) re-checks the same precondition as a
    // race-safety net.
    const emp = await repo.findById(id, ctx.tenantId);
    if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
    if (isExitedStatus(emp.status)) {
      throw new HttpError(409, "EMPLOYEE_EXITED", `employee has status '${emp.status}' and can no longer be updated via this endpoint`);
    }
    // UAT b23: name correction needs a reason; an unchanged name is dropped (not a correction).
    if (body.fullName !== undefined && body.fullName === emp.fullName) delete body.fullName;
    // Separation of duties: nobody corrects their own name, whatever their HR role. Direct login link
    // first; resolveEmployeeForActor (verified-email bootstrap link) second, best effort.
    if (body.fullName !== undefined) {
      let isSelf = emp.userRef != null && emp.userRef === ctx.actorId;
      if (!isSelf) {
        try { isSelf = (await resolveEmployeeForActor(ctx.tenantId, ctx.actorId))?.id === emp.id; } catch { /* ambiguity etc.: the direct link check above stands */ }
      }
      if (isSelf) throw new HttpError(403, "SELF_CORRECTION_NOT_ALLOWED", "You cannot correct your own name. Ask another HR officer to do it.");
    }
    if (body.fullName !== undefined && !body.reason) {
      throw new HttpError(400, "REASON_REQUIRED", NAME_CORRECTION_REASON_MESSAGE);
    }
    // GAP-HR-EMPLOYEES-DETAIL-EDIT-05: a CHANGED managerId must be a real,
    // serving colleague who does not (transitively) report to this employee --
    // never self, never exited staff. An unchanged value is not re-validated, so
    // an unrelated edit is not blocked because the existing manager has since left.
    if (body.managerId !== undefined && !isSameEmployeeId(body.managerId, emp.managerId)) {
      await assertEligibleManager(
        async (eid) => {
          const row = await repo.findById(eid, ctx.tenantId);
          return row ? { status: row.status, managerId: row.managerId ?? null } : null;
        },
        id,
        body.managerId,
      );
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.updateEmployee(ctx, id, body));
  });

  // FQ14: HR links (userId) or unlinks (null) the login an employee record
  // belongs to, so self-service resolves "me" (actor-link.ts). HR admins only
  // (LOGIN_LINK_ROLES above). Synchronous and audited; see
  // login-link.ts for the rules (one serving employee per login, 404 for an
  // employee outside the caller's tenant, login verified with identity).
  app.patch("/v1/hrms/employees/:id/login-link", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, LOGIN_LINK_ROLES);
    const { id } = idParam.parse(req.params);
    const body = loginLinkBody.parse(req.body);
    return reply.send(await setEmployeeLoginLink(ctx, id, body));
  });

  // Set / change an employee's office. Synchronous + audited (old -> new) like
  // login-link; the location is verified against location-service (same tenant,
  // active). HR_ROLES = the roles that may already edit employment details.
  app.patch("/v1/hrms/employees/:id/location", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const body = employeeLocationBody.parse(req.body);
    return reply.send(await setEmployeeLocation(ctx, id, body));
  });

  // Bulk reassignment of up to BULK_LOCATION_MAX employees to ONE location;
  // partial-success safe (per-id outcomes). Registered as a literal path, which
  // find-my-way ranks above the parametric /v1/hrms/employees/:id.
  app.post("/v1/hrms/employees/location-assignments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const body = bulkEmployeeLocationBody.parse(req.body);
    return reply.send(await setEmployeeLocationBulk(ctx, body));
  });

  // UAT b18 D1: maker-checker, effective-dated pension scheme changes.
  await pensionSchemeRoutes(app);

  app.setErrorHandler(errorHandler);
}

function errorHandler(err: unknown, req: any, reply: any): void {
  const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
  if (err instanceof ZodError) {
    // UAT T-EDGE b21: field codes (DATE_INVALID, AADHAAR_INVALID ...) travel with each field.
    void reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, retryable: false, fieldErrors: zodFieldErrors(err.issues) });
    return;
  }
  if (err instanceof HttpError) {
    void reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    return;
  }
  if (err instanceof PiiDecryptError) {
    // M2: a tampered / undecryptable PII field fails closed as a typed 422,
    // not a raw retryable 500.
    req.log.error({ err }, "PII decrypt failed");
    void reply.code(422).send({ code: err.code, message: "stored PII could not be decrypted", correlationId, retryable: false });
    return;
  }
  req.log.error({ err }, "unhandled error");
  void reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
}
