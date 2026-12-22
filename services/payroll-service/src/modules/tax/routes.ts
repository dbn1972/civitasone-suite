import { minorFromDb, minorToWireNumber, minorToRupees, toSafeInt, roundMinorToRupees } from "../../shared/money.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopeEmployeeId, staffRolesOf, isRouteStaff, requireOwnEmployeeId } from "../../shared/employee-scope.js";
import { eq, and, inArray } from "drizzle-orm";
import { scopedRead } from "../../shared/db.js";
import { payrollSlips, payrollRuns } from "../payroll/schema.js";
import { taxDeclarations, taxDeclarationWindows } from "./schema.js";
import { exemptionCeilings } from "../fnf/schema.js";
import { buildForm16 } from "./form16.js";
import { computeTax, stdDeduction, projectAnnualGrossMinor, UnconfiguredFyError, getTaxConfig, type Regime, type FyTaxConfig } from "./engine.js";
import { resolveRunStatutoryConfig } from "../payroll/consumer.js";
import { HrmsUnavailableError, fetchPayrollInput, fetchEmployeeSummariesByIds } from "../../shared/hrms-client.js";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { createTaxDeclarationBody, taxDeclarationWindowBody, taxDeclarationReopenBody, taxDeclarationVerifyBody, declarationIdParam, LANDLORD_PAN_RENT_THRESHOLD_MINOR } from "./validators.js";
import { maskPan } from "../../shared/pii-mask.js";
import { encryptPii } from "../../shared/pii-crypto.js";
import { currentFyWindow } from "./declaration-window.js";
import { isDeclarationLocked } from "./declaration-lock.js";
import * as commands from "./commands.js";
import { resolveVerificationPlan, applyPlanToRowExact, istToday } from "./verified-inputs.js";
import { computeHraClaimedMinor } from "./consumer.js";

const PAYROLL_ROLES = ["payroll_admin", "payroll_officer", "super_admin"];
const READER_ROLES  = [...PAYROLL_ROLES, "hr_admin", "finance_officer", "employee"];
const WRITER_ROLES  = [...PAYROLL_ROLES, "employee", "hr_admin"];
const READER_STAFF_ROLES = staffRolesOf(READER_ROLES);
// Excludes finance_officer: a finance_officer+employee caller files only their own declaration.
const WRITER_STAFF_ROLES = staffRolesOf(WRITER_ROLES);
const CEILING_ROLES = ["payroll_admin", "super_admin"];
// Owner decision 2026-11-26 (GAP-PAYROLL-TAX-DECLARATION-05): the officer tier verifies; only the admin pair re-opens.
const DECLARATION_VERIFIER_ROLES = ["payroll_officer", "payroll_admin", "super_admin"];
const DECLARATION_REOPEN_ROLES = ["payroll_admin", "super_admin"];

const VALID_SECTIONS = ["10_10", "10_10AA", "10_10B", "10_10C"] as const;

const upsertCeilingBody = z.object({
  fyStartYear: z.number().int().min(2020).max(2099),
  section: z.enum(VALID_SECTIONS),
  ceilingMinor: z.string().transform((v) => BigInt(v)),
  notes: z.string().max(512).optional(),
});

/**
 * Parse FY string like "2025-26" to start/end year.
 * M5: strict — must match ^\d{4}-\d{2}$ AND suffix == (startYear+1)%100.
 */
function parseFy(fy: string): { startYear: number; endYear: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(fy ?? "");
  if (!m) throw new HttpError(400, "VALIDATION_FAILED", "fy must be in format YYYY-YY e.g. 2025-26");
  const startYear = parseInt(m[1]!, 10);
  const suffix = parseInt(m[2]!, 10);
  if (suffix !== (startYear + 1) % 100) {
    throw new HttpError(400, "VALIDATION_FAILED", "fy second component must be (startYear+1) mod 100, e.g. 2025-26");
  }
  return { startYear, endYear: startYear + 1 };
}

/** Get all months for a financial year */
function fyMonths(startYear: number): string[] {
  const months: string[] = [];
  for (let m = 4; m <= 12; m++) months.push(`${startYear}-${String(m).padStart(2, "0")}`);
  for (let m = 1; m <= 3; m++) months.push(`${startYear + 1}-${String(m).padStart(2, "0")}`);
  return months;
}

/** India's FY runs Apr–Mar; returns the FY string (e.g. "2026-27") containing today. */
function currentFy(): string {
  const now = new Date();
  const startYear = now.getUTCMonth() + 1 >= 4 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

/**
 * DOM-020/DOM-026: this route independently hardcoded the Sec 80C and 80D
 * caps (Rs 1,50,000 / Rs 50,000) in several places, disagreeing with
 * DOM-008's config-driven `sec80cCapMinor`/`sec80dCapMinor` (domain.ts,
 * platform defaults Rs 1,50,000 / Rs 75,000) -- a tenant's override via the
 * statutory_config table was honored in payroll TDS but silently ignored
 * here. Resolve the same effective-dated config domain.ts uses instead of a
 * literal, in ONE call so both caps come from the identical config row (no
 * extra round-trip per cap). FY-scoped (not run-scoped), so resolve as of
 * the FY's last month (March of startYear+1), matching this file's other
 * FY-snapshot reads.
 *
 * DOM-020 originally added this as `resolveSec80dCapRupees` (80D only);
 * DOM-026 folds in the sibling 80C cap rather than issuing a second,
 * redundant `resolveRunStatutoryConfig()` call per site.
 */
async function resolveDeductionCapsRupees(tenantId: string, startYear: number): Promise<{ sec80cCapRupees: number; sec80dCapRupees: number }> {
  // Must run through scopedRead() -- the wrapped-transaction helper that is
  // the only place this service's tenant-GUC wrapper (packages/db) sets the
  // RLS session variable from the request-scoped AsyncLocalStorage context
  // (see this file's own scopedRead() calls above, and shared/db.ts's doc
  // comment). Resolving the config on a bare, unscoped connection runs with
  // no tenant GUC set, so the tenant-isolation policy fails closed and only
  // the platform-default sentinel row is visible -- silently reintroducing
  // the exact bug this fix closes. Using the transaction API directly here
  // (instead of this existing wrapper) would also trip this service's own
  // CQRS route-boundary guard (f3-leftover-payroll-cqrs.test.ts), which is
  // exactly why every read in this file, this one included, goes through
  // scopedRead() rather than opening one itself.
  const cfg = await scopedRead((tx) => resolveRunStatutoryConfig(tx, tenantId, `${startYear + 1}-03`));
  return { sec80cCapRupees: minorToRupees(minorFromDb(cfg.sec80cCapMinor)), sec80dCapRupees: minorToRupees(minorFromDb(cfg.sec80dCapMinor)) };
}

/**
 * Sec 192 annualisation shared by /v1/payroll/income-tax and
 * /v1/payroll/tax/computation: salary paid so far + the latest regular
 * monthly gross projected over the FY months after the last paid month.
 * Both endpoints go through this so they cannot disagree on a part-paid FY.
 */
function annualiseSlipsMinor(
  slips: ReadonlyArray<{ runId: string; grossMinor: unknown }>,
  monthOfRun: ReadonlyMap<string, string>,
  months: readonly string[],
): bigint {
  let paidGrossMinor = 0n;
  let lastMonth = "";
  let lastGrossMinor = 0n;
  for (const slip of slips) {
    const g = minorFromDb(slip.grossMinor as Parameters<typeof minorFromDb>[0]);
    paidGrossMinor += g;
    const m = monthOfRun.get(slip.runId) ?? "";
    if (m >= lastMonth) { lastMonth = m; lastGrossMinor = g; }
  }
  const monthsRemaining = lastMonth ? months.filter((m) => m > lastMonth).length : 0;
  return projectAnnualGrossMinor({ paidGrossMinor, regularMonthlyGrossMinor: lastGrossMinor, monthsRemaining });
}

export async function taxRoutes(app: FastifyInstance): Promise<void> {
  /**
   * GET /v1/payroll/income-tax?fy=2025-26&employeeId=X
   * FY income-tax rollup across employees who have payroll slips and/or a
   * declaration on file for the FY (defaults to the current FY). Self-service
   * employees only ever see their own row. Unlike Form 16, this is a summary
   * listing — an unreachable HRMS degrades to id-only identities (honest
   * shaped, `meta.hrmsAvailable: false`) rather than failing the whole page.
   */
  app.get("/v1/payroll/income-tax", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const { fy: reqFy, employeeId: reqEmployeeId } = req.query as { fy?: string; employeeId?: string };
    const fy = reqFy ?? currentFy();
    parseFy(fy);
    const { startYear } = parseFy(fy);
    const months = fyMonths(startYear);
    // Non-staff callers see only their own row, keyed by their hrms-resolved
    // employee id (ctx.actorId is a different id space from slip.employeeId).
    const scopedEmployeeId = isRouteStaff(ctx, READER_STAFF_ROLES) ? (reqEmployeeId ?? null) : await requireOwnEmployeeId(ctx);

    const runs = await scopedRead((tx) => tx.select().from(payrollRuns)
      .where(and(eq(payrollRuns.tenantId, ctx.tenantId), inArray(payrollRuns.month, months))));
    const runIds = runs.map((r) => r.id);

    const slips = runIds.length === 0 ? [] : await scopedRead((tx) => tx.select().from(payrollSlips)
      .where(and(eq(payrollSlips.tenantId, ctx.tenantId), inArray(payrollSlips.runId, runIds))));

    // Accumulated as exact bigint paise; converted to rupees once per employee below.
    // Annualised (Sec 192) per employee via the same helper /tax/computation
    // uses -- paid-to-date gross understated a part-paid FY's liability (#2818).
    const monthOfRun = new Map(runs.map((r) => [r.id, r.month]));
    const slipsByEmployee = new Map<string, typeof slips>();
    for (const slip of slips) {
      if (scopedEmployeeId && slip.employeeId !== scopedEmployeeId) continue;
      const list = slipsByEmployee.get(slip.employeeId);
      if (list) list.push(slip); else slipsByEmployee.set(slip.employeeId, [slip]);
    }
    const grossByEmployee = new Map<string, bigint>();
    for (const [emp, empSlips] of slipsByEmployee) grossByEmployee.set(emp, annualiseSlipsMinor(empSlips, monthOfRun, months));

    const decRows = await scopedRead((tx) => tx.select().from(taxDeclarations)
      .where(and(eq(taxDeclarations.tenantId, ctx.tenantId), eq(taxDeclarations.fy, fy))));
    // GAP-PAYROLL-TAX-DECLARATION-02: after the tenant's proof cutoff only verified amounts count.
    const proofPlan = await scopedRead((tx) => resolveVerificationPlan(tx, ctx.tenantId, fy, istToday(), null));
    const hraFor = (emp: string, rent: bigint) => scopedRead((tx) =>
      computeHraClaimedMinor(tx as unknown as Parameters<typeof computeHraClaimedMinor>[0], ctx.tenantId, emp, "old", fy, rent));
    const decByEmployee = new Map(await Promise.all(
      decRows.filter((d) => !scopedEmployeeId || d.employeeId === scopedEmployeeId)
        .map(async (d) => [d.employeeId, await applyPlanToRowExact(proofPlan, d, hraFor)] as const),
    ));

    const employeeIds = new Set<string>([...grossByEmployee.keys(), ...decByEmployee.keys()]);

    // F2 (HR/Payroll manual review): resolve department NAMES so the listing never shows a raw
    // department UUID (fetchPayrollInput only carries departmentId). fetchEmployeeSummariesByIds
    // fails OPEN to an empty map (display-only), so an HRMS hiccup degrades the cell to a dash,
    // never a 502 and never a leaked id -- the same pattern the payroll register/queries use.
    const deptNameById = await fetchEmployeeSummariesByIds(ctx.tenantId, [...employeeIds]);

    // Best-effort identity lookup — a listing degrades gracefully rather than
    // 502ing the whole page when HRMS is unreachable (Form 16 fails hard;
    // this summary doesn't need to).
    let identityById = new Map<string, { fullName: string; departmentId: string }>();
    let hrmsAvailable = true;
    try {
      const input = await fetchPayrollInput(ctx.tenantId, `${startYear + 1}-03`);
      identityById = new Map(input.employees.map((e) => [e.id, { fullName: e.fullName, departmentId: e.departmentId }]));
    } catch (err) {
      if (err instanceof HrmsUnavailableError) hrmsAvailable = false;
      else throw err;
    }

    // DOM-020/DOM-026: was hardcoded 150000/50000 here, disagreeing with
    // domain.ts's config-driven sec80cCapMinor/sec80dCapMinor and silently
    // ignoring a tenant's 80C/80D override. Resolve once for the FY.
    const { sec80cCapRupees, sec80dCapRupees } = await resolveDeductionCapsRupees(ctx.tenantId, startYear);

    const data = [];
    for (const employeeId of employeeIds) {
      const dec = decByEmployee.get(employeeId) ?? null;
      const regime = (dec?.regime ?? "new") as "old" | "new";
      let exemptions = 0;
      if (regime === "old" && dec) {
        const s80c = Math.min(Number(dec.section80c) / 100, sec80cCapRupees);
        const s80d = Math.min(Number(dec.section80d) / 100, sec80dCapRupees);
        const hra = Number(dec.hraClaimed) / 100;
        const other = Number(dec.otherDeductions) / 100;
        exemptions = s80c + s80d + hra + other;
      }
      // DOM-008 (completing #1117): resolved for the requesting tenant.
      try { exemptions += stdDeduction(regime, startYear, ctx.tenantId); }
      catch (err) { if (err instanceof UnconfiguredFyError) throw new HttpError(422, "FY_NOT_CONFIGURED", err.message); throw err; }

      const grossIncome = toSafeInt(roundMinorToRupees(grossByEmployee.get(employeeId) ?? 0n));
      const taxableIncome = Math.round(Math.max(0, grossIncome - exemptions) / 10) * 10;
      let tax;
      try { tax = computeTax(taxableIncome, regime, startYear, ctx.tenantId); }
      catch (err) { if (err instanceof UnconfiguredFyError) throw new HttpError(422, "FY_NOT_CONFIGURED", err.message); throw err; }

      const identity = identityById.get(employeeId);
      data.push({
        id: dec?.id ?? employeeId,
        // GAP-PAYROLL-INCOME-TAX-03: `id` above is the declaration id when one
        // exists but the employee id when none does (a mixed id space), so it
        // cannot name a drill-in target. The employee id is always the
        // hrms_employees.id the row was keyed on -- the same id every other
        // payroll list links to /hr/employees/{id} with. Additive field.
        employeeId,
        employee: identity?.fullName ?? employeeId,
        department: deptNameById.get(employeeId)?.departmentName?.trim() || "—",
        grossIncome: String(grossIncome),
        deductions80C: String(regime === "old" && dec ? Math.min(Number(dec.section80c) / 100, sec80cCapRupees) : 0),
        otherDeductions: String(regime === "old" && dec ? Number(dec.otherDeductions) / 100 : 0),
        taxableIncome: String(taxableIncome),
        taxPayable: String(tax.totalTax),
        status: dec?.status ?? "pending",
        // GAP-PAYROLL-INCOME-TAX-05: the regime this row was computed under
        // (declaration's choice, else the statutory default "new"). Under the
        // new regime 80C/other deductions are not applied (always 0 above),
        // so the UI needs this to show "not applicable" rather than ₹0.
        regime,
      });
    }

    data.sort((a, b) => a.employee.localeCompare(b.employee));

    return reply.send({ data, meta: { total: data.length, fy, hrmsAvailable } });
  });

  /**
   * GET /v1/payroll/tax/computation?employeeId=X&fy=2025-26&regime=new
   * Compute annual income tax for an employee under specified regime.
   */
  app.get("/v1/payroll/tax/computation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const { employeeId: reqEmployeeId, fy, regime } = req.query as { employeeId?: string; fy?: string; regime?: string };
    // C1: a self-service employee may only read their OWN computation.
    const employeeId = await scopeEmployeeId(ctx, reqEmployeeId, READER_STAFF_ROLES);
    if (!fy) throw new HttpError(400, "VALIDATION_FAILED", "fy is required (e.g. 2025-26)");
    const selectedRegime = regime === "old" ? "old" : "new";

    const { startYear } = parseFy(fy);
    const months = fyMonths(startYear);

    // Aggregate annual gross from slips for this employee.
    // PERF-005: was one query per FY month for runs, then one query per run
    // for slips — up to 12 + (12 * runsPerMonth) round trips. Now: one
    // inArray() query for all 12 months' runs, then one inArray() query for
    // all those runs' slips for this employee — 2 queries total regardless
    // of how many runs/slips exist in the FY.
    const runs = await scopedRead((tx) => tx.select().from(payrollRuns)
      .where(and(eq(payrollRuns.tenantId, ctx.tenantId), inArray(payrollRuns.month, months))));
    const runIds = runs.map((r) => r.id);

    const slips = runIds.length
      ? await scopedRead((tx) => tx.select().from(payrollSlips)
          .where(and(
            inArray(payrollSlips.runId, runIds),
            eq(payrollSlips.employeeId, employeeId),
            eq(payrollSlips.tenantId, ctx.tenantId),
          )))
      : [];
    // Sec 192 annualisation: salary paid so far + the latest regular monthly
    // gross projected over the FY months after the last paid month (a mid-year
    // joiner has fewer months; a fully paid FY projects nothing extra).
    const monthOfRun = new Map(runs.map((r) => [r.id, r.month]));
    const annualGrossMinor = annualiseSlipsMinor(slips, monthOfRun, months);
    const annualGross = minorToRupees(annualGrossMinor);

    // Fetch declarations for exemptions under old regime
    let exemptions = 0;
    if (selectedRegime === "old") {
      const decRows = await scopedRead((tx) => tx.select().from(taxDeclarations)
        .where(and(
          eq(taxDeclarations.tenantId, ctx.tenantId),
          eq(taxDeclarations.employeeId, employeeId),
          eq(taxDeclarations.fy, fy),
        ))
        .limit(1));
      const proofPlan = await scopedRead((tx) => resolveVerificationPlan(tx, ctx.tenantId, fy, istToday(), [employeeId]));
      const dec = decRows[0]
        ? await applyPlanToRowExact(proofPlan, decRows[0], (emp, rent) => scopedRead((tx) =>
            computeHraClaimedMinor(tx as unknown as Parameters<typeof computeHraClaimedMinor>[0], ctx.tenantId, emp, "old", fy, rent)))
        : null;
      if (dec) {
        // DOM-020/DOM-026: 80C/80D caps were hardcoded 150000/50000 (stale
        // -- domain.ts's config-driven caps are the source of truth and a
        // tenant's override wasn't respected here). Resolved once, so this
        // route agrees with the payslip for the same tenant/FY.
        const { sec80cCapRupees, sec80dCapRupees } = await resolveDeductionCapsRupees(ctx.tenantId, startYear);
        const s80c = Math.min(Number(dec.section80c) / 100, sec80cCapRupees); // 80C cap, tenant-resolved
        const s80d = Math.min(Number(dec.section80d) / 100, sec80dCapRupees);
        const hra = Number(dec.hraClaimed) / 100;
        const other = Number(dec.otherDeductions) / 100;
        exemptions = s80c + s80d + hra + other;
      }
      // DOM-008 (completing #1117): resolved for the requesting tenant.
      try { exemptions += stdDeduction("old", startYear, ctx.tenantId); }
      catch (err) { if (err instanceof UnconfiguredFyError) throw new HttpError(422, "FY_NOT_CONFIGURED", err.message); throw err; }
    } else {
      try { exemptions = stdDeduction("new", startYear, ctx.tenantId); }
      catch (err) { if (err instanceof UnconfiguredFyError) throw new HttpError(422, "FY_NOT_CONFIGURED", err.message); throw err; }
    }

    // Sec 288A: round taxable income to nearest 10.
    const taxableIncome = Math.round(Math.max(0, annualGross - exemptions) / 10) * 10;
    let r;
    try {
      r = computeTax(taxableIncome, selectedRegime, startYear, ctx.tenantId);
    } catch (err) {
      // P2: an unconfigured FY must FAIL clearly, not silently default to a wrong year.
      if (err instanceof UnconfiguredFyError) {
        throw new HttpError(422, "FY_NOT_CONFIGURED", err.message);
      }
      throw err;
    }

    return reply.send({
      employeeId,
      fy,
      regime: selectedRegime,
      annualGross: Math.round(annualGross),
      exemptions: Math.round(exemptions),
      taxableIncome,
      baseTax: r.baseTax,
      rebate87A: r.rebate,
      surcharge: r.surcharge,
      cess: r.cess,
      totalTax: r.totalTax,
      slabBreakdown: r.slabBreakdown,
    });
  });

  /**
   * GET /v1/payroll/tax/form16?employeeId=X&fy=2025-26
   * Returns Form 16 Part A (deductor/deductee identity + quarterly TDS) and a
   * complete Part B (gross → deductions → taxable → tax → TDS → balance).
   */
  app.get("/v1/payroll/tax/form16", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const { employeeId: reqEmployeeId, fy } = req.query as { employeeId?: string; fy?: string };
    // C1: a self-service employee may only read their OWN Form 16.
    const employeeId = await scopeEmployeeId(ctx, reqEmployeeId, READER_STAFF_ROLES);
    if (!fy) throw new HttpError(400, "VALIDATION_FAILED", "fy is required (e.g. 2025-26)");
    // M5: reject malformed FY with 400 before reaching the builder (whose parseFy
    // throws a plain Error that would otherwise surface as 500).
    parseFy(fy);

    try {
      return reply.send(await buildForm16(ctx.tenantId, employeeId, fy));
    } catch (err) {
      // M4: HRMS unreachable → 502 (do not emit a blank-identity Form 16).
      if (err instanceof HrmsUnavailableError) {
        throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot issue Form 16: HRMS identity source unreachable");
      }
      if (err instanceof UnconfiguredFyError) {
        throw new HttpError(422, "FY_NOT_CONFIGURED", err.message);
      }
      throw err;
    }
  });

  /**
   * POST /v1/payroll/tax/declarations
   * Employee submits 80C/80D/HRA proof declarations.
   * CQRS: publishes taxDeclarationSubmit command → 202.
   */
  app.post("/v1/payroll/tax-declarations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, WRITER_ROLES);

    // Server-side zod validation (was an unchecked cast). ZodError → 400 via the
    // shared schema error handler.
    const body = createTaxDeclarationBody.parse(req.body);

    const employeeId = await scopeEmployeeId(ctx, body.employeeId, WRITER_STAFF_ROLES);
    // Strict FY check (suffix == (startYear+1) % 100) beyond the regex format.
    parseFy(body.fy);

    const regime = body.regime ?? "new";

    // GAP-PAYROLL-TAX-DECLARATION-05: an employee cannot file outside the
    // tenant's window; payroll staff may still file on their behalf.
    // GAP-PAYROLL-TAX-DECLARATION-02: annual rent above Rs 1,00,000 needs the
    // landlord's PAN (CBDT rule for HRA claims), supplied now or already on
    // file. Only the old regime claims HRA, so only it is checked.
    const isStaff = isRouteStaff(ctx, WRITER_STAFF_ROLES);
    const [windowRow, existingRow] = await scopedRead(async (tx) => [
      (await tx.select().from(taxDeclarationWindows)
        .where(and(eq(taxDeclarationWindows.tenantId, ctx.tenantId), eq(taxDeclarationWindows.fy, body.fy))).limit(1))[0] ?? null,
      (await tx.select().from(taxDeclarations)
        .where(and(eq(taxDeclarations.tenantId, ctx.tenantId), eq(taxDeclarations.employeeId, employeeId), eq(taxDeclarations.fy, body.fy))).limit(1))[0] ?? null,
    ] as const);
    const win = currentFyWindow(windowRow ? { opensOn: windowRow.opensOn, closesOn: windowRow.closesOn } : null, istToday());
    if (!isStaff && !win.open) {
      throw new HttpError(409, "DECLARATION_WINDOW_CLOSED",
        win.state === "not_open" ? `declarations for ${body.fy} open on ${win.opensOn}` : `declarations for ${body.fy} closed on ${win.closesOn}; contact payroll to change it`);
    }
    // GAP-PAYROLL-TAX-DECLARATION-05: a verified / approved declaration is read-only for
    // everyone (staff included) -- no role can overwrite what payroll already relied on.
    if (existingRow && isDeclarationLocked(existingRow.status)) {
      throw new HttpError(409, "DECLARATION_LOCKED",
        `the ${body.fy} declaration is ${existingRow.status} and can no longer be changed; contact payroll`);
    }
    if (regime === "old" && body.rentPaidMinor > LANDLORD_PAN_RENT_THRESHOLD_MINOR && !body.landlordPan && !existingRow?.landlordPan) {
      throw new HttpError(400, "LANDLORD_PAN_REQUIRED", "landlord PAN is required when annual rent exceeds Rs 1,00,000");
    }

    return sendAccepted(reply, acceptedResponseSchema, await commands.submitDeclaration(ctx, {
      employeeId,
      fy: body.fy,
      regime,
      section80c: body.section80c,
      section80d: body.section80d,
      otherDeductions: body.otherDeductions,
      rentPaidMinor: body.rentPaidMinor,
      prevEmployerSalaryMinor: body.prevEmployerSalaryMinor,
      otherSourcesIncomeMinor: body.otherSourcesIncomeMinor,
      perquisitesMinor: body.perquisitesMinor,
      landlordName: body.landlordName,
      // sealed here: the PAN never travels in cleartext in the queue command (consumer unseals it)
      landlordPanSealed: body.landlordPan ? encryptPii(body.landlordPan) : undefined,
    }));
  });

  /**
   * GET /v1/payroll/tax-declarations?employeeId=<uuid>&fy=<string>
   * Returns the employee's current declaration for the given FY (or null).
   */
  app.get("/v1/payroll/tax-declarations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);

    const { employeeId: reqEmployeeId, fy } = req.query as { employeeId?: string; fy?: string };
    const employeeId = await scopeEmployeeId(ctx, reqEmployeeId, READER_STAFF_ROLES);
    if (!fy) throw new HttpError(400, "VALIDATION_FAILED", "fy is required");
    parseFy(fy);

    const rows = await scopedRead((tx) => tx.select().from(taxDeclarations)
      .where(and(
        eq(taxDeclarations.tenantId, ctx.tenantId),
        eq(taxDeclarations.employeeId, employeeId),
        eq(taxDeclarations.fy, fy),
      ))
      .limit(1));

    const dec = rows[0] ?? null;
    if (!dec) return reply.send(null);

    return reply.send({
      id: dec.id,
      employeeId: dec.employeeId,
      fy: dec.fy,
      regime: dec.regime,
      section80c: Number(dec.section80c),
      section80d: Number(dec.section80d),
      otherDeductions: Number(dec.otherDeductions),
      rentPaidMinor: minorToWireNumber(minorFromDb(dec.rentPaidMinor)),
      prevEmployerSalaryMinor: minorToWireNumber(minorFromDb(dec.prevEmployerSalaryMinor)),
      otherSourcesIncomeMinor: minorToWireNumber(minorFromDb(dec.otherSourcesIncomeMinor)),
      perquisitesMinor: minorToWireNumber(minorFromDb(dec.perquisitesMinor)),
      status: dec.status,
      createdAt: dec.createdAt,
      updatedAt: dec.updatedAt,
      // PAN is PII: masked on read; a resubmit with it blank keeps the stored value.
      landlordName: dec.landlordName ?? null,
      landlordPanMasked: dec.landlordPan ? maskPan(dec.landlordPan) : null,
    });
  });

  /**
   * GET /v1/payroll/tax-declarations/limits?fy=2026-27
   * GAP-PAYROLL-TAX-DECLARATION-04: the EFFECTIVE (tenant-resolved) Chapter VI-A
   * caps, so the form validates against the same figures payroll applies
   * instead of a hard-coded copy (DOM-020/026).
   */
  app.get("/v1/payroll/tax-declarations/limits", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { fy } = z.object({ fy: z.string() }).parse(req.query);
    const { startYear } = parseFy(fy);
    const cfg = await scopedRead((tx) => resolveRunStatutoryConfig(tx, ctx.tenantId, `${startYear + 1}-03`));
    return reply.send({
      fy,
      sec80cCapMinor: cfg.sec80cCapMinor.toString(),
      sec80dCapMinor: cfg.sec80dCapMinor.toString(),
      sec80ccd1bCapMinor: cfg.sec80ccd1bCapMinor.toString(),
      landlordPanRentThresholdMinor: String(LANDLORD_PAN_RENT_THRESHOLD_MINOR),
    });
  });

  /**
   * GAP2-PAYROLL-TAX-CONFIG-01: GET /v1/payroll/tax/slab-config?fy=2025-26
   * The tenant's EFFECTIVE income-tax slab configuration for the FY — the same
   * (tenant-override-then-platform-default) rows the TDS engine actually
   * applies (engine.ts getTaxConfig), serialised for the Tax Configuration
   * screen. Both regimes are returned so the page renders exactly what payroll
   * computes, not a hard-coded statutory copy. A regime with no configured row
   * for the FY is returned as null (the page shows an empty/"not available"
   * state); if NEITHER regime is configured the route 422s FY_NOT_CONFIGURED.
   */
  app.get("/v1/payroll/tax/slab-config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { fy } = z.object({ fy: z.string() }).parse(req.query);
    const { startYear } = parseFy(fy);

    const serialise = (regime: Regime) => {
      let cfg: FyTaxConfig;
      try {
        cfg = getTaxConfig(regime, startYear, ctx.tenantId);
      } catch (err) {
        if (err instanceof UnconfiguredFyError) return null;
        throw err;
      }
      return {
        regime,
        // Rupee thresholds (the engine's slab `from`/`to` are rupees; an
        // open-ended top slab has `to: null`). The web formats these.
        slabs: cfg.slabs.map((s) => ({
          from: s.from,
          to: Number.isFinite(s.to) ? s.to : null,
          ratePct: Math.round(s.rate * 10000) / 100,
        })),
        stdDeduction: cfg.stdDeduction,
        rebateIncomeCap: cfg.rebateIncomeCap,
        rebateMax: cfg.rebateMax,
        surchargeBands: cfg.surchargeBands.map((b) => ({ above: b.above, ratePct: Math.round(b.rate * 10000) / 100 })),
      };
    };

    const newRegime = serialise("new");
    const oldRegime = serialise("old");
    if (!newRegime && !oldRegime) {
      throw new HttpError(422, "FY_NOT_CONFIGURED",
        `no tax configuration for FY ${fy}; configure payroll.tax_slab_config before viewing`);
    }
    return reply.send({ fy, new: newRegime, old: oldRegime });
  });

  /** GET /v1/payroll/tax-declarations/window?fy= -- submission window + whether it is open now (IST). */
  app.get("/v1/payroll/tax-declarations/window", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { fy } = z.object({ fy: z.string() }).parse(req.query);
    parseFy(fy);
    const row = (await scopedRead((tx) => tx.select().from(taxDeclarationWindows)
      .where(and(eq(taxDeclarationWindows.tenantId, ctx.tenantId), eq(taxDeclarationWindows.fy, fy))).limit(1)))[0] ?? null;
    const win = currentFyWindow(row ? { opensOn: row.opensOn, closesOn: row.closesOn } : null, istToday());
    return reply.send({ fy, configured: !!row, opensOn: win.opensOn, closesOn: win.closesOn, open: win.open, state: win.state });
  });

  /** Load a declaration of THIS tenant or 404. */
  async function loadDeclaration(tenantId: string, id: string) {
    const row = (await scopedRead((tx) => tx.select().from(taxDeclarations)
      .where(and(eq(taxDeclarations.tenantId, tenantId), eq(taxDeclarations.id, id))).limit(1)))[0];
    if (!row) throw new HttpError(404, "NOT_FOUND", "tax declaration not found");
    return row;
  }

  /** POST /v1/payroll/tax-declarations/:id/verify -- payroll_officer / admin; maker != checker; locks the declaration. */
  app.post("/v1/payroll/tax-declarations/:id/verify", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECLARATION_VERIFIER_ROLES);
    const { id } = declarationIdParam.parse(req.params);
    const body = taxDeclarationVerifyBody.parse(req.body ?? {});
    const row = await loadDeclaration(ctx.tenantId, id);
    if (row.updatedBy === ctx.actorId || row.createdBy === ctx.actorId) {
      throw new HttpError(403, "SELF_VERIFY_FORBIDDEN", "a declaration must be verified by someone other than who filed it");
    }
    if (row.status !== "submitted") {
      throw new HttpError(409, "INVALID_STATE", `declaration is ${row.status}; only a submitted declaration can be verified`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.verifyDeclaration(ctx, id, body.note));
  });

  /** POST /v1/payroll/tax-declarations/:id/reopen -- payroll_admin / super_admin only; reason is mandatory and audited. */
  app.post("/v1/payroll/tax-declarations/:id/reopen", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, DECLARATION_REOPEN_ROLES);
    const { id } = declarationIdParam.parse(req.params);
    const { reason } = taxDeclarationReopenBody.parse(req.body);
    const row = await loadDeclaration(ctx.tenantId, id);
    if (!isDeclarationLocked(row.status)) {
      throw new HttpError(409, "INVALID_STATE", `declaration is ${row.status}; only a verified or approved declaration can be re-opened`);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.reopenDeclaration(ctx, id, reason));
  });

  /** PUT /v1/payroll/tax-declarations/window -- payroll_admin / super_admin; audited with a reason. */
  app.put("/v1/payroll/tax-declarations/window", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CEILING_ROLES);
    const body = taxDeclarationWindowBody.parse(req.body);
    parseFy(body.fy);
    return sendAccepted(reply, acceptedResponseSchema, await commands.setDeclarationWindow(ctx, body));
  });

  /**
   * GET /v1/payroll/tax/exemption-ceilings
   * List all configured statutory exemption ceilings.
   * Auth: payroll_admin, super_admin.
   */
  app.get("/v1/payroll/tax/exemption-ceilings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CEILING_ROLES);

    const rows = await scopedRead((tx) => tx.select().from(exemptionCeilings));

    const data = rows.map((row) => ({
      id: row.id,
      fyStartYear: row.fyStartYear,
      section: row.section,
      ceilingMinor: row.ceilingMinor.toString(),
      notes: row.notes,
      createdAt: row.createdAt,
    }));

    return reply.send({ data, meta: { total: data.length } });
  });

  /**
   * PUT /v1/payroll/tax/exemption-ceilings
   * Upsert a statutory exemption ceiling for a given section + FY.
   * Auth: payroll_admin, super_admin.
   */
  app.put("/v1/payroll/tax/exemption-ceilings", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CEILING_ROLES);

    const body = upsertCeilingBody.parse(req.body);

    return sendAccepted(
      reply,
      acceptedResponseSchema,
      await commands.upsertExemptionCeiling(ctx, {
        fyStartYear: body.fyStartYear,
        section: body.section,
        ceilingMinor: body.ceilingMinor.toString(),
        notes: body.notes,
      }),
    );
  });
}
