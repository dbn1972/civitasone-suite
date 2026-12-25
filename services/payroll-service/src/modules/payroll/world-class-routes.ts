import { tenantHasModule } from "../../shared/tenant-modules.js";
import { minorFromDb, minorToWireNumber } from "../../shared/money.js";
import type { FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { sql } from "drizzle-orm";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import { recordAudit } from "./fin03-commands.js";
import { calculateCtc, type CtcConfigRow } from "../ctc/calculator.js";
import { resolveRunStatutoryConfig } from "./consumer.js";
import { mergeSubsistenceSettings } from "./subsistence.js";
import { resolveSubsistenceConfig } from "./subsistence-repo.js";
import {
  createArrearBody, computeBonusBody, createReimbursementBody,
  createSalaryRevisionBody, updateSettingsBody,
  reimbursementDecisionBody, reimbursementRejectBody,
} from "./validators.js";
import { scopeReimbursementEmployee, assertReimbursementDecidable } from "./adjustment-guards.js";

const ROLES = ["payroll_admin","payroll_officer","super_admin","hr_admin"];
// F103 (UAT T3 least-privilege): deciding a reimbursement releases money, so
// it is a payroll-only action. hr_admin keeps read / file-on-behalf (ROLES)
// but is NOT an approver -- same set as arrears-approval DECIDER_ROLES.
const DECIDER_ROLES = ["payroll_admin","payroll_officer","super_admin"];

/**
 * M9: forcing export-only ledger mode on a tenant that HAS Finance stops its salary reaching the GL, so a single
 * payroll admin may not do it: super_admin only. (A tenant without Finance is export by default, so there is nothing
 * to guard; a maker-checker pending state was considered and rejected as heavier than a rare structural setting
 * warrants.) Returns whether the caller is a super admin, which the route stamps on the command for the consumer.
 */
async function assertLedgerOverrideAllowed(ctx: { tenantId: string; roles: string[] }, override: "finance" | "export" | null | undefined): Promise<boolean> {
  const superAdmin = ctx.roles.includes("super_admin");
  if (override === "export" && !superAdmin && (await tenantHasModule(ctx.tenantId, "finance"))) {
    throw new HttpError(403, "LEDGER_EXPORT_OVERRIDE_REQUIRES_SUPER_ADMIN", "forcing export-only mode on a tenant that has Finance stops its salary reaching the ledger; ask a super admin");
  }
  return superAdmin;
}

export async function worldClassPayrollRoutes(app: FastifyInstance): Promise<void> {
  // Arrears
  app.get("/v1/payroll/arrears", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    // PR #2459 delta review B3: ?employeeId= shows one employee arrears, incl. an
    // outstanding recovery carried forward by the deduction limit (source carry_forward).
    const q = z.object({ employeeId: z.string().uuid().optional() }).parse(req.query ?? {});
    const rows = await repo.listArrears(ctx.tenantId, q.employeeId);
    return reply.send({ data: rows });
  });

  // CQRS lift (quality-payroll-95): was a synchronous DB write in
  // the request path; now publishes payroll.arrear.create and returns 202 —
  // the arrearCreate consumer (payroll/consumer.js) persists it asynchronously.
  app.post("/v1/payroll/arrears", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = createArrearBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createArrear(ctx, body));
  });

  // Bonus
  app.get("/v1/payroll/bonus", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = z.object({ fy: z.string().optional() }).parse(req.query);
    const rows = await repo.listBonus(ctx.tenantId, q.fy ?? null);
    return reply.send({ data: rows });
  });

  // CQRS lift (quality-payroll-95): was a synchronous DB write in
  // the request path (with the bonus amount computed in the HTTP handler);
  // now publishes payroll.bonus.compute and returns 202 — the bonusCompute
  // consumer (payroll/consumer.js) computes bonusAmountMinor and persists it
  // asynchronously, as the single source of truth for the calculation.
  app.post("/v1/payroll/bonus/compute", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const body = computeBonusBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.computeBonus(ctx, body));
  });

  // Professional Tax
  app.get("/v1/payroll/statutory/pt", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const rows = await repo.listProfessionalTax(ctx.tenantId);
    return reply.send({ data: rows });
  });

  // LWF
  app.get("/v1/payroll/statutory/lwf", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const rows = await repo.listLwf(ctx.tenantId);
    return reply.send({ data: rows });
  });

  // Reimbursements
  // GAP-PAYROLL-REIMBURSEMENTS-05: a self-service employee may now list
  // claims, but only their OWN (employeeId is forced to their resolved
  // hrms employee id; naming anyone else is 403). Privileged roles keep the
  // tenant-wide list. Before, the employee got a blanket 403 while the web
  // page (admitted by hr/layout) showed them an error state.
  app.get("/v1/payroll/reimbursements", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...ROLES, "employee"]);
    const q = z.object({
      employeeId: z.string().uuid().optional(),
      status: z.string().optional(),
    }).parse(req.query);
    const employeeId = await scopeReimbursementEmployee(ctx, q.employeeId, "read", ROLES);
    const rows = await repo.listReimbursements(ctx.tenantId, employeeId ?? null, q.status ?? null);
    return reply.send({ data: rows });
  });

  // GAP-PAYROLL-REIMBURSEMENTS-02: approve / reject a submitted claim.
  // Payroll roles only; maker-checker + state checks in
  // assertReimbursementDecidable; reason mandatory on reject.
  app.patch("/v1/payroll/reimbursements/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECIDER_ROLES);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = reimbursementDecisionBody.optional().parse(req.body);
    await assertReimbursementDecidable(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.decideReimbursement(ctx, id, "approved", body?.reason));
  });

  app.patch("/v1/payroll/reimbursements/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECIDER_ROLES);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = reimbursementRejectBody.parse(req.body);
    await assertReimbursementDecidable(ctx, id);
    return sendAccepted(reply, acceptedResponseSchema, await commands.decideReimbursement(ctx, id, "rejected", body.reason));
  });

  // CQRS lift (quality-payroll-95): was a synchronous DB write in
  // the request path; now publishes payroll.reimbursement.create and returns
  // 202 — the reimbursementCreate consumer (payroll/consumer.js) persists it
  // asynchronously.
  app.post("/v1/payroll/reimbursements", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...ROLES, "employee"]);
    const body = createReimbursementBody.parse(req.body);
    // SEC-P2-03: a self-service `employee` caller may only file a
    // reimbursement claim for THEMSELVES — without this, any employee could
    // supply a co-worker's UUID as employeeId and forge a reimbursement
    // claim (with a payout) in that co-worker's name (IDOR / claim
    // forgery). HR/payroll roles keep the existing ability to submit a
    // claim on behalf of another employee (act-on-behalf).
    // GAP-PAYROLL-REIMBURSEMENTS-01: resolved hrms id, not actorId.
    const employeeId = (await scopeReimbursementEmployee(ctx, body.employeeId, "write", ROLES))!;
    return sendAccepted(reply, acceptedResponseSchema, await commands.createReimbursement(ctx, { ...body, employeeId }));
  });

  // Salary Revisions
  app.get("/v1/payroll/salary-revisions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = z.object({ employeeId: z.string().uuid().optional(), status: z.enum(["pending", "approved", "rejected"]).optional() }).parse(req.query);
    const rows = await repo.listSalaryRevisions(ctx.tenantId, q.employeeId ?? null, q.status ?? null);
    // GAP-PAYROLL-SALARY-REVISIONS-05: pay history is DPDP-sensitive financial
    // data, so every read is recorded (who looked, at whose history).
    await recordAudit(ctx, {
      action: "read_pay_history", resourceType: "payroll_salary_revision",
      resourceId: q.employeeId ?? "all", details: { rows: rows.length },
    });
    return reply.send({ data: rows });
  });

  // Payroll Register (department summary)
  app.get("/v1/payroll/register", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = z.object({
      period: z.string().optional(),
      runId: z.string().uuid().optional(),
    }).parse(req.query);
    const rows = await repo.listRegister(ctx.tenantId, q.period ?? null, q.runId ?? null);
    // GAP2-PAYROLL-REGISTER-01: department-wise gross/net/deduction salary
    // totals are financial, DPDP-adjacent aggregate data and are exported
    // client-side from the web register page. Record who read org-wide salary
    // totals, mirroring the salary-revisions pay-history read above, so the
    // access is auditable (not just an unlogged client export).
    await recordAudit(ctx, {
      action: "read_payroll_register", resourceType: "payroll_register",
      resourceId: q.runId ?? q.period ?? "all",
      details: { period: q.period ?? null, runId: q.runId ?? null, rows: rows.length },
    });
    return reply.send({ data: rows });
  });

  // CTC Calculator
  app.get("/v1/payroll/ctc/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const rows = await repo.listCtcConfig(ctx.tenantId);
    return reply.send({ data: rows });
  });

  app.post("/v1/payroll/ctc/calculate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    // UAT: float math silently rounded a CTC above 2^53 paise. A JSON number must be a safe integer; a larger
    // CTC is sent as a digit string. Everything below is bigint.
    const body = z.object({
      ctcMinor: z.union([
        z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        z.string().regex(/^[1-9]\d{0,17}$/, "ctcMinor must be a positive integer number of paise"),
      ]),
    }).parse(req.body);
    const ctcMinor = BigInt(body.ctcMinor);
    const config = (await repo.listCtcConfig(ctx.tenantId)) as unknown as CtcConfigRow[];
    const month = new Date().toISOString().slice(0, 7);
    const cfg = await scopedRead((tx) => resolveRunStatutoryConfig(tx as never, ctx.tenantId, month));
    const r = calculateCtc(ctcMinor, config, cfg);
    const num = (v: bigint): number => Number(v); // exact up to 2^53; the *Exact strings below are authoritative
    return reply.send({
      ctcMinor: num(r.ctcMinor), grossMinor: num(r.grossMinor), employerCostMinor: num(r.employerCostMinor), basicMinor: num(r.basicMinor),
      exact: { ctcMinor: r.ctcMinor.toString(), grossMinor: r.grossMinor.toString(), employerCostMinor: r.employerCostMinor.toString(), basicMinor: r.basicMinor.toString() },
      basicSource: r.basicSource, esiApplies: r.esiApplies, warnings: r.warnings,
      components: r.components.map((c) => ({ code: c.code, name: c.name, amountMinor: num(c.amountMinor), amountMinorExact: c.amountMinor.toString(), isEmployerCost: c.isEmployerCost })),
    });
  });

  // Payroll Comparison (month-on-month)
  app.get("/v1/payroll/comparison", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = z.object({ period1: z.string(), period2: z.string() }).parse(req.query);
    const [s1, s2] = await Promise.all([
      repo.getRegisterSummary(ctx.tenantId, q.period1),
      repo.getRegisterSummary(ctx.tenantId, q.period2),
    ]);
    return reply.send({
      period1: { period: q.period1, ...s1 },
      period2: { period: q.period2, ...s2 },
    });
  });


  // ─── Gap: YTD (year-to-date) summary ─────────────────────────────────────
  app.get("/v1/payroll/ytd", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const q = z.object({
      employeeId: z.string().uuid(),
      fy:         z.string().regex(/^\d{4}-\d{2}$/).optional(),
    }).parse(req.query);

    const now = new Date();
    const fyStr = q.fy ?? (now.getMonth() + 1 >= 4
      ? `${now.getFullYear()}-${String(now.getFullYear() + 1).slice(-2)}`
      : `${now.getFullYear() - 1}-${String(now.getFullYear()).slice(-2)}`);
    const startYear = parseInt(fyStr.slice(0, 4), 10);
    const fromPeriod = `${startYear}-04`;
    const toPeriod   = `${startYear + 1}-03`;

    const slipRows = (await scopedRead((tx) => tx.execute(sql`
      SELECT s.gross_minor, s.total_deductions_minor, s.net_pay_minor,
             s.tds_minor, r.month
      FROM payroll.payroll_slips s
      JOIN payroll.payroll_runs r ON r.id = s.run_id
      WHERE s.tenant_id = ${ctx.tenantId}::uuid
        AND s.employee_id = ${q.employeeId}::uuid
        AND r.month >= ${fromPeriod}
        AND r.month <= ${toPeriod}
      ORDER BY r.month
    `))) as unknown as Array<{
      gross_minor: string; total_deductions_minor: string;
      net_pay_minor: string; tds_minor: string; month: string;
    }>;

    let ytdGross = 0n, ytdNet = 0n, ytdTds = 0n, ytdDeductions = 0n;
    for (const s of slipRows) {
      ytdGross       += minorFromDb(s.gross_minor);
      ytdDeductions  += minorFromDb(s.total_deductions_minor);
      ytdNet         += minorFromDb(s.net_pay_minor);
      ytdTds         += minorFromDb(s.tds_minor);
    }

    return reply.send({
      employeeId: q.employeeId,
      fy: fyStr,
      monthsProcessed: slipRows.length,
      ytdGrossMinor:      minorToWireNumber(ytdGross),
      ytdDeductionsMinor: minorToWireNumber(ytdDeductions),
      ytdNetMinor:        minorToWireNumber(ytdNet),
      ytdTdsMinor:        minorToWireNumber(ytdTds),
      breakdown: slipRows.map((s) => ({
        period: s.month,
        grossMinor:      minorToWireNumber(minorFromDb(s.gross_minor)),
        deductionsMinor: minorToWireNumber(minorFromDb(s.total_deductions_minor)),
        netMinor:        minorToWireNumber(minorFromDb(s.net_pay_minor)),
        tdsMinor:        minorToWireNumber(minorFromDb(s.tds_minor)),
      })),
    });
  });

  // ─── Gap: salary revision create ─────────────────────────────────────────
  // CQRS lift (F3 leftover): was a synchronous DB write in the request path;
  // now publishes payroll.salary_revision.create and returns 202 — the
  // salaryRevisionCreate consumer (payroll/consumer.js) persists it
  // asynchronously, mirroring arrears/bonus/reimbursements above.
  app.post("/v1/payroll/salary-revisions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ["payroll_admin", "payroll_officer", "super_admin"]);
    const body = createSalaryRevisionBody.parse(req.body);
    // Forcing an old basic that differs from HRMS is an admin-only override (no officer may self-authorise it).
    if (body.oldBasicOverrideReason) requireRole(ctx, ["payroll_admin", "super_admin"]);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createSalaryRevision(ctx, body));
  });

  // ─── Gap: payroll settings ───────────────────────────────────────────────
  app.get("/v1/payroll/settings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ROLES);
    const rows = (await scopedRead((tx) => tx.execute(sql`
      SELECT protected_net_floor_minor, updated_at, salary_revision_second_approver,
             subsistence_initial_pct_bps, subsistence_review_after_days,
             subsistence_revised_min_pct_bps, subsistence_revised_max_pct_bps,
             flex_election_maker_checker, max_deduction_share_bps, deduction_cap_applies, payroll_go_live_date::text AS go_live,
             ledger_mode_override
      FROM payroll.payroll_settings
      WHERE tenant_id = ${ctx.tenantId}::uuid
      LIMIT 1
    `))) as unknown as Array<{
      flex_election_maker_checker: boolean; max_deduction_share_bps: number; deduction_cap_applies: boolean; go_live: string | null; ledger_mode_override: string | null;
      protected_net_floor_minor: string; updated_at: string; salary_revision_second_approver: boolean;
      subsistence_initial_pct_bps: number; subsistence_review_after_days: number;
      subsistence_revised_min_pct_bps: number; subsistence_revised_max_pct_bps: number;
    }>;
    const s = rows[0];
    return reply.send({
      protectedNetFloorMinor: s ? minorToWireNumber(minorFromDb(s.protected_net_floor_minor)) : 0,
      updatedAt: s?.updated_at ?? null,
      // GAP-PAYROLL-SALARY-REVISIONS-04: maker != checker for salary revisions (default ON).
      salaryRevisionSecondApprover: s ? s.salary_revision_second_approver !== false : true,
      // FR 53 subsistence allowance (FR 53 defaults when the tenant has no row).
      subsistenceInitialPctBps: s ? Number(s.subsistence_initial_pct_bps) : 5000,
      subsistenceReviewAfterDays: s ? Number(s.subsistence_review_after_days) : 90,
      subsistenceRevisedMinPctBps: s ? Number(s.subsistence_revised_min_pct_bps) : 2500,
      subsistenceRevisedMaxPctBps: s ? Number(s.subsistence_revised_max_pct_bps) : 7500,
      // GAP-PAYROLL-FLEX-BENEFITS-05: default ON when the tenant has no row.
      flexElectionMakerChecker: s ? s.flex_election_maker_checker : true,
      // UAT T-PERIOD D-02b / PR #2459 review: deduction ceiling (bps of wages earned;
      // default 50%, Code on Wages 2019 s.18(2)), whether it applies, payroll go-live.
      maxDeductionShareBps: s ? Number(s.max_deduction_share_bps) : 5000,
      deductionCapApplies: s ? s.deduction_cap_applies !== false : true,
      payrollGoLiveDate: s?.go_live ?? null,
      // M9: null = derived from whether the tenant has Finance (see GET /v1/payroll/ledger-mode).
      ledgerModeOverride: s?.ledger_mode_override ?? null,
    });
  });

  // CQRS lift (F3 leftover): was a synchronous upsert in the request path;
  // now publishes payroll.settings.update and returns 202 — the
  // settingsUpdate consumer (payroll/consumer.js) persists it asynchronously.
  app.put("/v1/payroll/settings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ["payroll_admin", "super_admin"]);
    const body = updateSettingsBody.parse(req.body);
    // FR 53 review fix: validate the MERGED subsistence settings (this
    // partial update applied to what is stored) before accepting, so an
    // update that would break payroll_settings_subsistence_check is a 400
    // here, not a 202 that fails later in the consumer.
    const stored = await scopedRead((tx) => resolveSubsistenceConfig(tx as unknown as Parameters<typeof resolveSubsistenceConfig>[0], ctx.tenantId));
    const merged = mergeSubsistenceSettings(stored, body);
    if (!merged.ok) throw new HttpError(400, "VALIDATION_FAILED", merged.message);
    const superAdmin = await assertLedgerOverrideAllowed(ctx, body.ledgerModeOverride);
    return sendAccepted(reply, acceptedResponseSchema, await commands.updateSettings(ctx, body, { ledgerModeSuperAdmin: superAdmin }));
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, retryable: false, fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    }
    // round2 fix: a framework-level error (e.g. Fastify's own body-parser
    // errors like FST_ERR_CTP_EMPTY_JSON_BODY on an empty body, or a raw
    // JSON.parse SyntaxError on a malformed one) is neither a ZodError nor an
    // HttpError, but Fastify still stamps a real client-error statusCode (and
    // usually an FST_ERR_* code) on it before it reaches here. Falling
    // through to the generic 500 below told the client retryable:true for
    // something that can never succeed on retry — a client that honors that
    // flag loops forever on a request that was malformed the moment it was
    // sent. Preserve the framework's own statusCode when it is a genuine 4xx,
    // the same way ZodError/HttpError are special-cased above.
    if (
      typeof err === "object" && err !== null &&
      "statusCode" in err && typeof (err as { statusCode: unknown }).statusCode === "number" &&
      (err as { statusCode: number }).statusCode >= 400 && (err as { statusCode: number }).statusCode < 500
    ) {
      const fw = err as { statusCode: number; code?: string; message?: string };
      return reply.code(fw.statusCode).send({
        code: fw.code ?? "BAD_REQUEST",
        message: fw.message ?? "invalid request",
        correlationId,
        retryable: false,
      });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
