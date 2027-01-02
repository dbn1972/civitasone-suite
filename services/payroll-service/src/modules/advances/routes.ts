/**
 * Government loans & advances.
 *
 *  GET  /v1/payroll/advance-types                    effective rules (tenant override else provisional default)
 *  PUT  /v1/payroll/advance-types/:code              payroll_admin / super_admin, audited with a reason
 *  POST /v1/payroll/advances                         apply (eligibility checked up front, 422 with the reasons)
 *  POST /v1/payroll/advances/:id/sanction            maker-checker: sanctioner != applicant (403 SELF_SANCTION_FORBIDDEN)
 *  POST /v1/payroll/advances/:id/reject | /disburse | /foreclose
 *  GET  /v1/payroll/advances[/:id[/schedule|/foreclosure-quote]]   self-scoped for the `employee` role
 *  GET  /v1/payroll/advances/recoveries?period=YYYY-MM   what the payroll run for that period will recover
 *
 * Routes only read + publish; the consumer owns the audited write. Money is bigint paise; it leaves bigint
 * once, at the JSON edge, through the range-checked minorToWireNumber.
 */
import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { sql } from "drizzle-orm";
import { sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { minorFromDb, minorToWireNumber } from "../../shared/money.js";
import { isRouteStaff, scopeEmployeeId, staffRolesOf } from "../../shared/employee-scope.js";
import { resolveActorEmployeeId, HrmsUnavailableError } from "../../shared/hrms-client.js";
import { resolveEmployeePay } from "../../shared/employee-pay.js";
import {
  applyAdvanceBody, codeParam, disburseAdvanceBody, forecloseAdvanceBody, idParam, listQuery, recoveriesQuery,
  rejectAdvanceBody, sanctionAdvanceBody, setAdvanceTypeBody,
} from "./validators.js";
import * as commands from "./commands.js";
import * as repo from "./repo.js";
import { currentPeriodIst, foreclosureQuote } from "./policy.js";
import type { AdvanceTypeRule } from "./type-rules.js";

const PAYROLL_ROLES = ["payroll_admin", "payroll_officer", "super_admin"];
const DECIDER_ROLES = PAYROLL_ROLES;
const TYPE_ADMIN_ROLES = ["payroll_admin", "super_admin"];
const READER_ROLES = [...PAYROLL_ROLES, "hr_admin", "employee"];
const APPLY_ROLES = [...PAYROLL_ROLES, "employee"];
const STAFF = staffRolesOf(READER_ROLES);
const APPLY_STAFF = staffRolesOf(APPLY_ROLES);

const w = (v: bigint | null): number | null => (v === null ? null : minorToWireNumber(v));

function wireRule(r: AdvanceTypeRule) {
  return {
    code: r.code, name: r.name, interestBearing: r.interestBearing, interestRateBps: r.interestRateBps,
    maxPrincipalMinor: w(r.maxPrincipalMinor), maxBasicMultiple: r.maxBasicMultiple,
    maxPrincipalInstalments: r.maxPrincipalInstalments, maxInterestInstalments: r.maxInterestInstalments,
    oneActivePerType: r.oneActivePerType, active: r.active, provisional: r.provisional,
  };
}

function wireAdvance(a: repo.AdvanceRow) {
  return {
    id: a.id, advanceNo: a.advanceNo, employeeId: a.employeeId, typeCode: a.typeCode, status: a.status, purpose: a.purpose,
    requestedMinor: w(a.requestedMinor), sanctionedMinor: w(a.sanctionedMinor),
    principalInstalments: a.principalInstalments, interestInstalments: a.interestInstalments, interestRateBps: a.interestRateBps,
    payLevel: a.payLevel, principalOutstandingMinor: w(a.principalOutstandingMinor),
    interestAccruedMinor: w(a.interestAccruedMinor), interestRecoveredMinor: w(a.interestRecoveredMinor),
    interestOutstandingMinor: w(a.interestAccruedMinor > a.interestRecoveredMinor ? a.interestAccruedMinor - a.interestRecoveredMinor : 0n),
    recoveryStartPeriod: a.recoveryStartPeriod, appliedBy: a.appliedBy, sanctionedBy: a.sanctionedBy, sanctionedAt: a.sanctionedAt,
    disbursedAt: a.disbursedAt, closedAt: a.closedAt, closureReason: a.closureReason, eligibility: a.eligibility, createdAt: a.createdAt,
  };
}

/** The caller's own employee id for the maker-checker rule; null when the caller has no employee record. Fails closed on an unreachable HRMS. */
async function actorEmployeeIdOrNull(tenantId: string, actorId: string): Promise<string | null> {
  try {
    return await resolveActorEmployeeId(tenantId, actorId);
  } catch (err) {
    if (err instanceof HrmsUnavailableError) throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot verify the caller's employee record: HRMS is unreachable");
    throw err;
  }
}

export async function advanceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/payroll/advance-types", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const rules = await scopedRead((tx) => repo.listRules(tx, ctx.tenantId));
    return reply.send({ types: rules.map(wireRule) });
  });

  app.put("/v1/payroll/advance-types/:code", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TYPE_ADMIN_ROLES);
    const { code } = codeParam.parse(req.params);
    const body = setAdvanceTypeBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.setAdvanceType(ctx, code, body));
  });

  app.post("/v1/payroll/advances", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPLY_ROLES);
    const body = applyAdvanceBody.parse(req.body);
    // An employee may apply only for themself; payroll staff apply on behalf of anyone.
    await scopeEmployeeId(ctx, body.employeeId, APPLY_STAFF);
    const pay = await resolveEmployeePay(ctx.tenantId, body.employeeId, currentPeriodIst());
    if (!pay.found) throw new HttpError(422, "EMPLOYEE_NOT_IN_PAYROLL", "the employee is not in the current payroll feed");
    return sendAccepted(reply, acceptedResponseSchema, await commands.applyAdvance(ctx, body, { basicPayMinor: pay.basicPayMinor, payLevel: pay.payLevel }));
  });

  app.get("/v1/payroll/advances", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = listQuery.parse(req.query ?? {});
    const emp = isRouteStaff(ctx, STAFF) ? q.empId : await scopeEmployeeId(ctx, q.empId, STAFF);
    const rows = await scopedRead((tx) => repo.listAdvances(tx, ctx.tenantId, { employeeId: emp, status: q.status }));
    return reply.send({ advances: rows.map(wireAdvance) });
  });

  app.get("/v1/payroll/advances/recoveries", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { period } = recoveriesQuery.parse(req.query ?? {});
    const rows = Array.from(await scopedRead((tx) => tx.execute(sql`
      SELECT a.id::text AS "advanceId", a.advance_no AS "advanceNo", a.employee_id::text AS "employeeId", s.kind, s.seq,
             s.due_period AS "duePeriod", (s.amount_minor - s.deducted_minor)::text AS "remainingMinor"
        FROM loans.advance_schedule s JOIN loans.advances a ON a.id = s.advance_id
       WHERE s.tenant_id = ${ctx.tenantId}::uuid AND a.status = 'disbursed' AND s.status = 'pending' AND s.due_period <= ${period}
         AND (s.kind = 'principal' OR s.immediate
              OR NOT EXISTS (SELECT 1 FROM loans.advance_schedule p WHERE p.advance_id = s.advance_id AND p.kind = 'principal' AND p.status = 'pending'))
       ORDER BY a.employee_id, a.id, s.seq LIMIT 1000`)) as Iterable<Record<string, unknown>>);
    return reply.send({
      period,
      recoveries: rows.map((r) => ({ ...r, remainingMinor: minorToWireNumber(minorFromDb(r.remainingMinor)) })),
    });
  });

  async function loadScoped(ctxReq: Parameters<typeof resolveContext>[0], id: string) {
    const ctx = resolveContext(ctxReq);
    requireRole(ctx, READER_ROLES);
    const adv = await scopedRead((tx) => repo.getAdvance(tx, ctx.tenantId, id));
    if (!adv) throw new HttpError(404, "NOT_FOUND", "advance not found");
    await scopeEmployeeId(ctx, adv.employeeId, STAFF);
    return { ctx, adv };
  }

  app.get("/v1/payroll/advances/:id", async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { adv } = await loadScoped(req, id);
    return reply.send(wireAdvance(adv));
  });

  app.get("/v1/payroll/advances/:id/schedule", async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { ctx, adv } = await loadScoped(req, id);
    const rows = await scopedRead((tx) => repo.getSchedule(tx, ctx.tenantId, adv.id));
    return reply.send({
      advanceId: adv.id, advanceNo: adv.advanceNo,
      schedule: rows.map((r) => ({
        seq: r.seq, kind: r.kind, duePeriod: r.duePeriod, amountMinor: minorToWireNumber(r.amountMinor),
        deductedMinor: minorToWireNumber(r.deductedMinor), status: r.status,
      })),
    });
  });

  app.get("/v1/payroll/advances/:id/foreclosure-quote", async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const { adv } = await loadScoped(req, id);
    if (adv.status !== "disbursed") throw new HttpError(409, "ADVANCE_NOT_FORECLOSABLE", `advance in status '${adv.status}' has no foreclosure balance`);
    const q = foreclosureQuote({
      principalOutstandingMinor: adv.principalOutstandingMinor, interestAccruedMinor: adv.interestAccruedMinor,
      interestRecoveredMinor: adv.interestRecoveredMinor, rateBps: adv.interestRateBps,
    });
    return reply.send({ advanceId: adv.id, principalMinor: minorToWireNumber(q.principalMinor), interestMinor: minorToWireNumber(q.interestMinor), totalMinor: minorToWireNumber(q.totalMinor) });
  });

  app.post("/v1/payroll/advances/:id/sanction", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECIDER_ROLES);
    const { id } = idParam.parse(req.params);
    const body = sanctionAdvanceBody.parse(req.body);
    const own = await actorEmployeeIdOrNull(ctx.tenantId, ctx.actorId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.sanctionAdvance(ctx, id, body, own));
  });

  app.post("/v1/payroll/advances/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECIDER_ROLES);
    const { id } = idParam.parse(req.params);
    return sendAccepted(reply, acceptedResponseSchema, await commands.rejectAdvance(ctx, id, rejectAdvanceBody.parse(req.body)));
  });

  app.post("/v1/payroll/advances/:id/disburse", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { id } = idParam.parse(req.params);
    const own = await actorEmployeeIdOrNull(ctx.tenantId, ctx.actorId);
    return sendAccepted(reply, acceptedResponseSchema, await commands.disburseAdvance(ctx, id, disburseAdvanceBody.parse(req.body ?? {}), own));
  });

  app.post("/v1/payroll/advances/:id/foreclose", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, PAYROLL_ROLES);
    const { id } = idParam.parse(req.params);
    return sendAccepted(reply, acceptedResponseSchema, await commands.forecloseAdvance(ctx, id, forecloseAdvanceBody.parse(req.body)));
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
