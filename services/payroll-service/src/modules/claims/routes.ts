/**
 * Employee claims: LTC / medical / CEA / TA-DA.
 *
 *  GET  /v1/payroll/claim-rules                       effective entitlement rules (tenant override else provisional default)
 *  PUT  /v1/payroll/claim-rules/:code                 payroll_admin / super_admin, audited with a reason
 *  POST /v1/payroll/claims/entitlement-preview        computed entitlement by pay level, nothing stored
 *  POST /v1/payroll/claims                            submit (entitlement computed server-side from the HRMS pay level)
 *  POST /v1/payroll/claims/:id/verify | /sanction | /reject | /record-payment
 *        sanction is maker-checker: sanctioner != claimant (403 SELF_SANCTION_FORBIDDEN)
 *  GET  /v1/payroll/claims[/:id]                      self-scoped for the `employee` role
 */
import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { minorToWireNumber } from "../../shared/money.js";
import { isRouteStaff, scopeEmployeeId, staffRolesOf } from "../../shared/employee-scope.js";
import { resolveActorEmployeeId, HrmsUnavailableError } from "../../shared/hrms-client.js";
import { resolveEmployeePay } from "../../shared/employee-pay.js";
import { currentPeriodIst } from "../advances/policy.js";
import {
  idParam, listQuery, recordPaymentBody, rejectClaimBody, ruleCodeParam, sanctionClaimBody, setRuleBody, submitClaimBody, verifyClaimBody,
} from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import { effectiveRules } from "./entitlement-rules.js";
import type { ClaimRow } from "./repo.js";
import type { EntitlementResult } from "./entitlement.js";

const PAYROLL_ROLES = ["payroll_admin", "payroll_officer", "super_admin"];
const RULE_ADMIN_ROLES = ["payroll_admin", "super_admin"];
const READER_ROLES = [...PAYROLL_ROLES, "hr_admin", "employee"];
const SUBMIT_ROLES = [...PAYROLL_ROLES, "employee"];
const READ_STAFF = staffRolesOf(READER_ROLES);
const SUBMIT_STAFF = staffRolesOf(SUBMIT_ROLES);

const w = (v: bigint | null): number | null => (v === null ? null : minorToWireNumber(v));

function wireClaim(c: ClaimRow) {
  return {
    id: c.id, claimNo: c.claimNo, employeeId: c.employeeId, claimType: c.claimType, status: c.status, payLevel: c.payLevel,
    details: c.details, claimedMinor: w(c.claimedMinor), entitlementMinor: w(c.entitlementMinor), entitlementBreakdown: c.entitlementBreakdown,
    approvedMinor: w(c.approvedMinor), blockYear: c.blockYear, academicYear: c.academicYear, childRef: c.childRef,
    submittedBy: c.submittedBy, verifiedBy: c.verifiedBy, sanctionedBy: c.sanctionedBy, sanctionedAt: c.sanctionedAt,
    paymentPeriod: c.paymentPeriod, reimbursementId: c.reimbursementId, createdAt: c.createdAt,
  };
}

function wireEntitlement(r: EntitlementResult) {
  return {
    claimedMinor: w(r.claimedMinor), entitlementMinor: w(r.entitlementMinor), lines: r.lines, blockYear: r.blockYear,
    academicYear: r.academicYear, entitledClass: r.entitledClass, issues: r.issues,
  };
}

async function actorEmployeeIdOrNull(tenantId: string, actorId: string): Promise<string | null> {
  try {
    return await resolveActorEmployeeId(tenantId, actorId);
  } catch (err) {
    if (err instanceof HrmsUnavailableError) throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot verify the caller's employee record: HRMS is unreachable");
    throw err;
  }
}

export async function claimRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/payroll/claim-rules", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const overrides = await scopedRead((tx) => repo.loadOverrides(tx, ctx.tenantId));
    const overridden = new Set(overrides.map((o) => o.ruleCode));
    return reply.send({
      rules: effectiveRules(overrides).map((r) => ({
        ruleCode: r.ruleCode, payLevelFrom: r.payLevelFrom, payLevelTo: r.payLevelTo, value: w(r.value), textValue: r.textValue,
        provisional: !overridden.has(r.ruleCode),
      })),
    });
  });

  app.put("/v1/payroll/claim-rules/:code", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, RULE_ADMIN_ROLES);
    const { code } = ruleCodeParam.parse(req.params);
    return sendAccepted(reply, acceptedResponseSchema, await commands.setClaimRule(ctx, code, setRuleBody.parse(req.body)));
  });

  async function payLevelOf(tenantId: string, employeeId: string): Promise<number> {
    const pay = await resolveEmployeePay(tenantId, employeeId, currentPeriodIst());
    if (!pay.found) throw new HttpError(422, "EMPLOYEE_NOT_IN_PAYROLL", "the employee is not in the current payroll feed");
    if (pay.payLevel === null) throw new HttpError(422, "PAY_LEVEL_UNAVAILABLE", "the employee's 7th-CPC pay level is not recorded in HRMS, so entitlement cannot be computed");
    return pay.payLevel;
  }

  app.post("/v1/payroll/claims/entitlement-preview", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, SUBMIT_ROLES);
    const body = submitClaimBody.parse(req.body);
    await scopeEmployeeId(ctx, body.employeeId, SUBMIT_STAFF);
    const level = await payLevelOf(ctx.tenantId, body.employeeId);
    const { result, provisional } = await commands.previewClaim(ctx, body, level);
    return reply.send({ payLevel: level, provisional, ...wireEntitlement(result) });
  });

  app.post("/v1/payroll/claims", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, SUBMIT_ROLES);
    const body = submitClaimBody.parse(req.body);
    await scopeEmployeeId(ctx, body.employeeId, SUBMIT_STAFF);
    const level = await payLevelOf(ctx.tenantId, body.employeeId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.submitClaim(ctx, body, level));
  });

  app.get("/v1/payroll/claims", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = listQuery.parse(req.query ?? {});
    const emp = isRouteStaff(ctx, READ_STAFF) ? q.empId : await scopeEmployeeId(ctx, q.empId, READ_STAFF);
    const rows = await scopedRead((tx) => repo.listClaims(tx, ctx.tenantId, { employeeId: emp, status: q.status, claimType: q.claimType }));
    return reply.send({ claims: rows.map(wireClaim) });
  });

  app.get("/v1/payroll/claims/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    const claim = await scopedRead((tx) => repo.getClaim(tx, ctx.tenantId, id));
    if (!claim) throw new HttpError(404, "NOT_FOUND", "claim not found");
    await scopeEmployeeId(ctx, claim.employeeId, READ_STAFF);
    return reply.send(wireClaim(claim));
  });

  app.post("/v1/payroll/claims/:id/verify", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { id } = idParam.parse(req.params);
    const own = await actorEmployeeIdOrNull(ctx.tenantId, ctx.actorId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.verifyClaim(ctx, id, verifyClaimBody.parse(req.body ?? {}), own));
  });

  app.post("/v1/payroll/claims/:id/sanction", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { id } = idParam.parse(req.params);
    const body = sanctionClaimBody.parse(req.body);
    const own = await actorEmployeeIdOrNull(ctx.tenantId, ctx.actorId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.sanctionClaim(ctx, id, body, own));
  });

  app.post("/v1/payroll/claims/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { id } = idParam.parse(req.params);
    return sendAccepted(reply, acceptedResponseSchema, await commands.rejectClaim(ctx, id, rejectClaimBody.parse(req.body)));
  });

  app.post("/v1/payroll/claims/:id/record-payment", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { id } = idParam.parse(req.params);
    return sendAccepted(reply, acceptedResponseSchema, await commands.recordClaimPayment(ctx, id, recordPaymentBody.parse(req.body ?? {})));
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      void reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, retryable: false, fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
      return;
    }
    if (err instanceof HttpError) {
      void reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
      return;
    }
    req.log.error({ err }, "unhandled error");
    void reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
