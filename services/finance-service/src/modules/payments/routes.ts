import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { listQuerySchema } from "@civitasone/schemas/common";
import { paymentsListSchema, BillSummaryListSchema, BillDetailSchema, AdvanceSummaryListSchema, UCSummaryListSchema, PaymentsSummarySchema } from "@civitasone/schemas/web";
import { sendValidated, sendAccepted } from "@civitasone/schemas/validate";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { resolveContext, requireRole, HttpError, financeErrorHandler } from "../../shared/context.js";
import { createBillBody, createBillBodyNoDdo, initiateEftBodyNoDdo, approveBillBody, rejectBillBody, initiateEftBody, gemInvoiceMatchBody, createAdvanceBody, createUCBody, adjustAdvanceBody, idParam } from "./validators.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import * as repo from "./repo.js";
import { queue, cache } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { DomainError, normaliseVendorBillNo, vendorBillNoKey, vendorBillNoUniqueEnabled, assertBillRejectable, assertBillApprovable, assertPaymentSubmittable, assertPayerNotAnyPasser, assertBillPassed, assertPaymentEqualsNet, assertDistinctMakerChecker, maskAdvanceBeneficiaries, maskAdvanceBalances } from "./domain.js";
import * as mastersRepo from "../masters/repo.js";
import { assertBillDdoConfigured } from "../masters/ddo-commands.js";
import * as ucRepo from "./uc-repo.js";
import { assertUCWithinSanction, assertUCPeriodValid } from "./uc-domain.js";
import { scopedRead } from "../../shared/db.js";
import { fetchUserNames } from "../../shared/identity-client.js";
import { actorsQuery } from "./validators.js";
import { assertProvisionHttp, attachBudgetWarnings } from "../budget/provision.js";
import { todayIST } from "../../shared/ist-date.js";
import { idempotentCreate } from "../../shared/idempotency.js";
import { findHeadByIdAndTenant, hasChildHeadsTx, findSanctionByIdAndTenant } from "../budget/repo.js";
import { nonGovtBillHeadRefusal } from "./bill-head.js";
import { assertValidHoAWithMaster } from "../hoa/domain.js";
import { HoaError } from "../../shared/hoa.js";
import { resolveCoaTemplateTx } from "../gl/coa-template.js";
import { tenantProfilesEnabled } from "@civitasone/tenant-profile";

/** B3: true when the tenant COA template is govt (also when the profile flag is off / no settings row). Data-keyed on coa_template. */
async function tenantIsGovt(tenantId: string): Promise<boolean> {
  if (!tenantProfilesEnabled()) return true; // flag off => govt, with no DB round trip (resolveCoaTemplateTx would also return govt)
  return (await scopedRead((tx) => resolveCoaTemplateTx(tx, tenantId))).template === "govt";
}

/**
 * UAT T-EDGE TE-11 / TE-04: every vendor bill on a head with no head-of-account code (HOA_EMPTY) or
 * whose major head is missing from the master (HOA_UNKNOWN_MAJOR_HEAD) was 202-accepted and then
 * refused by the worker (finance.bill.rejected) -- the maker saw nothing. The same checks the
 * bill consumer runs are made here first, so the answer is an immediate 422 on headId. The
 * consumer keeps its own check (the master can change in between).
 */
async function assertBillHeadUsable(tenantId: string, headId: string, govt: boolean): Promise<void> {
  const head = await findHeadByIdAndTenant(headId, tenantId);
  if (!head) {
    throw new HttpError(422, "HEAD_NOT_FOUND", "the budget head was not found", [{ field: "headId", message: "Choose an existing budget head.", code: "HEAD_NOT_FOUND" }]);
  }
  if (!govt) {
    // B3: commercial / nonprofit heads carry no HoA; apply the same leaf-expense rule the consumer applies (shared function).
    const refusal = nonGovtBillHeadRefusal(head, await scopedRead((tx) => hasChildHeadsTx(tx as never, head.id)));
    if (refusal) throw new HttpError(422, refusal.code, refusal.message, [{ field: "headId", message: refusal.message, code: refusal.code }]);
    return;
  }
  try {
    await assertValidHoAWithMaster(head.hoaCode);
  } catch (err) {
    if (err instanceof HoaError) {
      throw new HttpError(422, err.code, err.message, [{ field: "headId", message: "This head has no valid head-of-account code yet. Ask the finance administrator to set it in the chart of accounts.", code: err.code }]);
    }
    throw err;
  }
}

/**
 * UAT W8-D (P7): POST/DELETE /v1/finance/bills/sample-data are a developer "try it" aid
 * (they insert / remove [SAMPLE] bills in the caller's tenant) and were live in UAT.
 * Same gate as location-service's sample-data routes (isSampleDataRoutesEnabled): opt in
 * with ENABLE_SAMPLE_DATA_ROUTES=true, never available when NODE_ENV=production whatever
 * the flag says. Disabled -> 404, as if the route did not exist. Read per request so ops
 * can flip the flag without a rebuild.
 */
export function isSampleDataRoutesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENABLE_SAMPLE_DATA_ROUTES === "true" && env.NODE_ENV !== "production";
}

function requireSampleDataRoutes(): void {
  if (!isSampleDataRoutesEnabled()) throw new HttpError(404, "NOT_FOUND", "route not found");
}

const billListQuery = listQuerySchema.extend({ status: z.enum(["passed"]).optional() });

const FINANCE_ROLES  = ["finance_officer", "finance_admin", "super_admin"];
const APPROVER_ROLES = ["accounts_officer", "finance_admin", "super_admin"];
// accounts_officer approves/rejects bills (APPROVER_ROLES), so must be able to read the bill screen they act on.
const READER_ROLES   = [...FINANCE_ROLES, "accounts_officer", "audit_officer", "procurement_officer"];
// C25: the payroll roles that recover an officer advance from salary may open the advances register (their names are masked
// like any non-officer role; balances are shown to them -- ADVANCE_BALANCE_ROLES in ./domain.ts).
const ADVANCE_READER_ROLES = [...READER_ROLES, "payroll_admin", "payroll_officer"];

// Mirrors budget/distribution-routes.ts's toDomain(): a DomainError from a
// pure/domain assertion becomes a proper HttpError at the given status
// (financeErrorHandler only special-cases HttpError, see shared/context.js —
// an un-translated DomainError would otherwise fall through to a generic 500).
function toDomain(err: unknown, status = 400): never {
  if (err instanceof DomainError) throw new HttpError(status, err.code, err.message);
  throw err;
}

export async function paymentsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/finance/payments", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const q = listQuerySchema.parse(req.query);
    sendValidated(reply, paymentsListSchema, await queries.listPayments(ctx.tenantId, q.limit, q.offset));
  });

  // GAP2-FINANCE-PAYMENTS-TOTALS-03: tenant-wide totals for the register stat
  // cards, aggregated server-side so they are never capped at the 50-row page.
  app.get("/v1/finance/payments/summary", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    sendValidated(reply, PaymentsSummarySchema, await queries.getPaymentsSummary(ctx.tenantId));
  });

  app.get("/v1/finance/bills", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = billListQuery.parse(req.query);
    // D-F7: ?status=passed is the releaser's work-list -- the bills the viewer lodged or passed are excluded (SoD: they
    // could not release them). Other callers keep the tenant-wide list.
    sendValidated(reply, BillSummaryListSchema, await queries.listBillSummaries(ctx.tenantId, q.limit, q.offset, q.status === "passed" ? { viewerId: ctx.actorId } : undefined));
  });

  app.get("/v1/finance/bills/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    const detail = await queries.getBillDetail(id, ctx.tenantId);
    if (!detail) throw new HttpError(404, "NOT_FOUND", "bill not found");
    sendValidated(reply, BillDetailSchema, detail);
  });

  // Outcome of a bill lodged with POST /v1/finance/bills (which answers 202 before the worker runs): created, refused with
  // the worker's code and reason (e.g. DUPLICATE_VENDOR_BILL_NO), or still pending / unknown.
  app.get("/v1/finance/bills/:id/status", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const { id } = idParam.parse(req.params);
    return reply.send({ id, ...(await scopedRead((tx) => repo.findBillOutcome(tx, ctx.tenantId, id))) });
  });

  app.get("/v1/finance/advances", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADVANCE_READER_ROLES);
    const q = listQuerySchema.parse(req.query);
    // Personal advances name a natural person: mask the name for roles that
    // are not entitled to it (DPDP; GAP-FINANCE-EXPENDITURE-ADVANCES-03).
    sendValidated(reply, AdvanceSummaryListSchema, maskAdvanceBalances(maskAdvanceBeneficiaries(await queries.listAdvances(ctx.tenantId, q.limit, q.offset), ctx.roles), ctx.roles));
  });

  app.get("/v1/finance/utilization-certificates", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READER_ROLES);
    const q = listQuerySchema.parse(req.query);
    sendValidated(reply, UCSummaryListSchema, await queries.listUCs(ctx.tenantId, q.limit));
  });

  app.post("/v1/finance/advances", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const parsed = createAdvanceBody.parse(req.body);
    // GAP-FINANCE-EXPENDITURE-ADVANCES-NEW-03: a payee picked from a master list arrives with its id. An "other"
    // payee has no master record, so it cannot carry one. A vendor id must be an active vendor of THIS tenant, and the
    // register then shows the vendor's master name rather than whatever display text the client sent. An employee id is
    // an opaque reference into another service (nothing here can check it, and nothing is trusted from it but the id).
    // It is accepted as any UUID: it is NOT checked against the employee master or against this tenant, because the
    // employee master lives in payroll-service (no FK, no cross-service read here). It is stored in payee_id and never
    // returned. Anything that later acts on it (for example a payroll recovery of an outstanding advance) MUST resolve
    // the id against the employee master and check it belongs to the same tenant before using it; do not treat a stored
    // payee_id as a verified employee reference.
    let payee = parsed.payee;
    if (parsed.payeeId) {
      if (parsed.type === "other") {
        throw new HttpError(400, "ADVANCE_PAYEE_ID_NOT_ALLOWED", "an advance to another payee has no master record, so it cannot carry a payee id", [
          { field: "payeeId", message: "A payee of type Other is typed, not picked from a list." },
        ]);
      }
      if (parsed.type === "vendor") {
        const vendor = await mastersRepo.getVendorById(ctx.tenantId, parsed.payeeId);
        if (!vendor) {
          throw new HttpError(404, "VENDOR_NOT_FOUND", "vendor not found", [{ field: "payeeId", message: "This vendor was not found. Pick a vendor from the list." }]);
        }
        if (!vendor.isActive) {
          throw new HttpError(409, "VENDOR_INACTIVE", "vendor is deactivated", [{ field: "payeeId", message: "This vendor is deactivated. Pick an active vendor." }]);
        }
        payee = vendor.name;
      }
    }
    const body = { ...parsed, payee };
    // Advance numbers are typed by hand and (tenant_id, advance_no) is UNIQUE:
    // without this pre-check a duplicate got a 202 and then failed silently in
    // the async consumer. The unique index stays the authority for a true race
    // (GAP-FINANCE-EXPENDITURE-ADVANCES-NEW-02).
    if (await repo.findAdvanceByNo(ctx.tenantId, body.advanceNo)) {
      throw new HttpError(409, "DUPLICATE_ADVANCE_NO", "advance number already exists", [
        { field: "advanceNo", message: "This advance number is already in use. Enter a different number." },
      ]);
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.createAdvance(ctx, body));
  });

  app.post("/v1/finance/utilization-certificates", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const body = createUCBody.parse(req.body);
    try {
      assertUCPeriodValid(body.periodFrom, body.periodTo);
    } catch (err) {
      if (err instanceof DomainError) throw new HttpError(400, err.code, err.message, [{ field: "periodTo", message: "The period end must not be before the period start." }]);
      throw err;
    }
    // GAP-FINANCE-EXPENDITURE-UTILIZATION-CERTIFICATES-NEW-03: a scheme code must be one of this tenant's schemes. The
    // consumer repeats the check in its own transaction.
    // C27 (owner-approved 2026-11-26): the scheme CODE is canonical -- a UC raised in an office that has schemes must name one
    // (the free-text `scheme` no longer stands in for it); an office with NO schemes set up may omit it.
    if (!body.schemeCode && (await scopedRead((tx) => ucRepo.countSchemes(tx, ctx.tenantId))) > 0) {
      throw new HttpError(400, "SCHEME_CODE_REQUIRED", "choose the scheme this certificate is raised against", [{ field: "schemeCode", message: "Choose one of the schemes set up in Scheme Tracking." }]);
    }
    if (body.schemeCode) {
      const schemeCode = body.schemeCode;
      if (!(await scopedRead((tx) => ucRepo.findSchemeByCode(tx, ctx.tenantId, schemeCode)))) {
        throw new HttpError(400, "UNKNOWN_SCHEME", "scheme not found for this office", [{ field: "schemeCode", message: "Choose one of the schemes set up in Scheme Tracking." }]);
      }
    }
    // Over-claim pre-check (GAP-...-UTILIZATION-CERTIFICATES-NEW-02). The consumer repeats it
    // under a row lock on the sanction, which is what makes it race-safe.
    if (body.grantRef) {
      const grantRef = body.grantRef;
      const sanction = await scopedRead((tx) => ucRepo.findApprovedSanctionByNo(tx, ctx.tenantId, grantRef));
      if (sanction) {
        const claimed = await scopedRead((tx) => ucRepo.sumClaimedForGrantRef(tx, ctx.tenantId, grantRef));
        try {
          assertUCWithinSanction(sanction.amountMinor, claimed, BigInt(body.amountMinor));
        } catch (err) {
          if (err instanceof DomainError) throw new HttpError(409, err.code, err.message, [{ field: "amountMinor", message: "This is more than the sanctioned grant still leaves." }]);
          throw err;
        }
      }
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.createUC(ctx, body));
  });

  app.post("/v1/finance/bills", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    // B3: the DDO is mandatory only for a govt-template tenant (strict body, as before); other templates may omit it.
    const billGovt = await tenantIsGovt(ctx.tenantId);
    const body = billGovt ? createBillBody.parse(req.body) : createBillBodyNoDdo.parse(req.body);
    // A deactivated vendor must not receive new bills. A vendor row that cannot be
    // found is tolerated (bills.vendor_id has no FK yet; see migration 0065).
    const vendor = await mastersRepo.getVendorById(ctx.tenantId, body.vendorId);
    if (vendor && !vendor.isActive) throw new HttpError(409, "VENDOR_INACTIVE", "vendor is deactivated; reactivate it before lodging bills");
    await assertBillHeadUsable(ctx.tenantId, body.headId, billGovt);
    // D1: a bill that exceeds its referenced sanction's remaining balance is refused up front (422) instead of a 202 the
    // consumer could only refuse later. The consumer's guarded UPDATE stays authoritative for concurrent races.
    if (body.sanctionRef) {
      const sanction = await findSanctionByIdAndTenant(body.sanctionRef, ctx.tenantId);
      const net = body.grossMinor - body.deductions.reduce((s, d) => s + BigInt(d.amountMinor), 0n);
      if (sanction && BigInt(sanction.amountMinor) - BigInt(sanction.utilisedMinor) < net) {
        throw new HttpError(422, "SANCTION_EXHAUSTED", `bill net ${net} paise exceeds the available balance of sanction ${sanction.sanctionNo ?? sanction.id}`);
      }
    }
    // UAT b24: an unconfigured DDO used to be a 202 that dead-lettered UNKNOWN_DDO in the worker.
    if (billGovt) await assertBillDdoConfigured(ctx.tenantId, body.ddoCode);
    // UAT T-EDGE TE-09: one bill per X-Idempotency-Key (same body replays, other body 422).
    return sendAccepted(reply, acceptedResponseSchema, await idempotentCreate(ctx, "finance.bill.create", body, async () => {
      // The vendor's invoice number (body.billNo): with FINANCE_VENDOR_BILL_NO_UNIQUE on, the same vendor cannot lodge it
      // twice (a rejected bill does not count). Inside the idempotent section so a replay of the SAME request still replays.
      const vendorBillNo = normaliseVendorBillNo(body.billNo);
      if (vendorBillNo && vendorBillNoUniqueEnabled()) {
        const dup = await scopedRead((tx) => repo.findDuplicateVendorBill(tx, ctx.tenantId, body.vendorId, vendorBillNoKey(vendorBillNo)));
        if (dup) {
          throw new HttpError(409, "DUPLICATE_VENDOR_BILL_NO", `this vendor's bill number ${vendorBillNo} was already lodged as ${dup.billNo}`, [
            { field: "billNo", message: `Already lodged for this vendor as ${dup.billNo}.` },
          ]);
        }
      }
      return commands.createBill(ctx, body);
    }));
  });

  // Sample data ("try it"): add clearly-marked [SAMPLE] bills, or clear them.
  // Tenant-scoped; clearing removes ONLY this tenant's sample bills (R15).
  // UAT W8-D (P7): dev-only, gated like location-service's sample data (404 unless enabled).
  app.post("/v1/finance/bills/sample-data", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    requireSampleDataRoutes();
    let added: number;
    try {
      added = await repo.seedSampleBills(ctx.tenantId, ctx.actorId);
    } catch (err) {
      if (err instanceof repo.NoBudgetHeadError) throw new HttpError(422, err.code, err.message);
      throw err;
    }
    await cache.invalidateResource(ctx.tenantId, "bills");
    return reply.send({ added });
  });

  app.delete("/v1/finance/bills/sample-data", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    requireSampleDataRoutes();
    const removed = await repo.clearSampleBills(ctx.tenantId);
    await cache.invalidateResource(ctx.tenantId, "bills");
    return reply.send({ removed });
  });

  app.patch("/v1/finance/bills/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVER_ROLES);
    const { id } = idParam.parse(req.params);
    const body = approveBillBody.parse(req.body ?? {});
    // NEW-001 (FF-06, D-66): synchronous pre-check mirrors the reject route's
    // toDomain(err, 409) pattern. Read the bill (tenant-scoped: another
    // tenant's bill is NOT_FOUND, never leaked), refuse a non-'pending' bill
    // (409 BILL_NOT_APPROVABLE — the P3 fix) or a bill already at the final
    // 'pay' stage (409 STAGE_TERMINAL — the P4 fix) immediately instead of a
    // false 202 the consumer could only reject later. The consumer stays the
    // authoritative, race-safe guard (repo.advanceBillStage); this read-only
    // pre-check narrows but cannot fully close the TOCTOU window. The stage the
    // approver SAW is passed to the command so the message id names exactly
    // that stage (and so the consumer can assert expectedStage == bill.stage).
    const bill = await repo.findBillByIdAndTenant(id, ctx.tenantId);
    if (!bill) throw new HttpError(404, "NOT_FOUND", "bill not found");
    try {
      // GAP-FINANCE-EXPENDITURE-BILLS-DETAIL-03: the maker cannot pass their own bill. The consumer enforces the same
      // rule authoritatively; checking it here too means a self-approval is an immediate 409 the officer sees, not a
      // 202 that only fails later in the queue. Same order as the consumer (maker-checker, then status/stage).
      assertDistinctMakerChecker(bill.createdBy, ctx.actorId);
      assertBillApprovable(bill.status, bill.stage ?? "section");
    } catch (err) { toDomain(err, 409); }
    // UAT T-PERIOD D-03 (GFR): a bill is not passed against a head with no budget provision for the FY of the bill.
    attachBudgetWarnings(reply, await assertProvisionHttp(ctx.tenantId, [bill.headId], bill.billDate ?? todayIST(new Date(bill.createdAt)), "bill"));
    return sendAccepted(reply, acceptedResponseSchema, await commands.approveBill(ctx, id, body, bill.stage ?? "section"));
  });

  app.post("/v1/finance/payments/eft", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const body = (await tenantIsGovt(ctx.tenantId)) ? initiateEftBody.parse(req.body) : initiateEftBodyNoDdo.parse(req.body);
    // The optional disbursing account must be an active bank account of THIS tenant (the consumer re-checks and
    // dead-letters nothing: it throws NonRetryable). Same 422 whether it never existed or belongs to another tenant.
    if (body.bankAccountId && !(await repo.isActiveBankAccount(ctx.tenantId, body.bankAccountId))) {
      throw new HttpError(422, "BANK_ACCOUNT_NOT_FOUND", "bankAccountId is not an active bank account of this office");
    }
    // Synchronous pre-check of the segregation-of-duties rules (the consumer stays authoritative): the common case
    // gets an immediate 409, not a silent 202. The payer must be neither the officer who lodged the bill (maker !=
    // checker) nor the officer who passed it (passer != payer).
    const bill = await repo.findBillByIdAndTenant(body.billId, ctx.tenantId);
    // D-F8: the payment is validated HERE, before the command is published -- not left to the worker, which refused it only
    // after a false 202 (and could leave a bill inconsistent). The consumer keeps the same checks as defence in depth.
    if (!bill) throw new HttpError(404, "NOT_FOUND", "bill not found", [{ field: "billId", message: "This bill was not found in this office.", code: "NOT_FOUND" }]);
    try {
      assertDistinctMakerChecker(bill.createdBy, ctx.actorId);
      assertPayerNotAnyPasser(bill, ctx.actorId);
    } catch (err) { toDomain(err, 409); }
    if (bill.status === "paid") {
      throw new HttpError(409, "BILL_ALREADY_PAID", "this bill has already been paid", [{ field: "billId", message: "A payment has already been released for this bill.", code: "BILL_ALREADY_PAID" }]);
    }
    try {
      assertBillPassed(bill.status);
    } catch (err) { toDomain(err, 409); }
    const existing = await repo.findPaymentForBill(ctx.tenantId, bill.id);
    if (existing) {
      throw new HttpError(409, "PAYMENT_ALREADY_EXISTS", `a payment (${existing.status}) already exists for this bill`, [{ field: "billId", message: "A payment for this bill is already released or in progress.", code: "PAYMENT_ALREADY_EXISTS" }]);
    }
    try {
      assertPaymentEqualsNet(BigInt(body.amountMinor), BigInt(bill.netMinor));
    } catch (err) {
      if (err instanceof DomainError) throw new HttpError(422, err.code, err.message, [{ field: "amountMinor", message: "Enter the bill's full net amount; part and excess payments are not accepted.", code: err.code }]);
      throw err;
    }
    // UAT T-PERIOD D-03 (GFR): no payment against a head that has no budget provision for the FY it is charged to.
    attachBudgetWarnings(reply, await assertProvisionHttp(ctx.tenantId, [bill.headId], bill.billDate ?? todayIST(new Date(bill.createdAt)), "payment"));
    // UAT T-EDGE TE-09: one payment per X-Idempotency-Key (same body replays, other body 422).
    return sendAccepted(reply, acceptedResponseSchema, await idempotentCreate(ctx, "finance.payment.initiate", body, () => commands.initiatePayment(ctx, body)));
  });

  app.get("/v1/finance/payments/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const { id } = idParam.parse(req.params);
    const payment = await queries.getPayment(id, ctx.tenantId);
    if (!payment) throw new HttpError(404, "NOT_FOUND", "payment not found");
    return reply.send({
      id: payment.id,
      billId: payment.billId,
      amountMinor: payment.amountMinor.toString(),
      // GAP-FINANCE-PAYMENTS-DETAIL-06: the register shows eftRef as the payment
      // reference, so the detail must carry it (and the bank UTR) to show the same one.
      eftRef: payment.eftRef ?? null,
      utr: payment.utr ?? null,
      mode: payment.mode,
      status: payment.status,
      currency: payment.currency,
      createdBy: payment.createdBy,
      createdAt: payment.createdAt,
    });
  });

  // Actor id -> display name for the finance detail and register pages (payments, vendors, cheques, audit paras,
  // reconciliation exceptions), so a clerk reads "Asha Rao", never a raw user id. The web loader
  // (getFinanceActorNames) has always asked for this route. Display enrichment only: tenant-scoped, returns just
  // {id, name} for the (at most 50) ids asked for, and fails OPEN to an empty list when identity-service is
  // unreachable (the web then shows "User 1a2b3c4d").
  app.get("/v1/finance/actors", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, [...FINANCE_ROLES, "audit_officer"]);
    const { ids } = actorsQuery.parse(req.query);
    const names = await fetchUserNames(ctx.tenantId, ids);
    return reply.send({ data: [...names].map(([id, name]) => ({ id, name })) });
  });

  // GAP-FINANCE-PAYMENTS-DETAIL-04: the decision context the detail page needs and the base payment
  // payload does not carry -- beneficiary (the bill's vendor), the linked bill, who approved, and the
  // status history. Ids only for actors; the web resolves names.
  app.get("/v1/finance/payments/:id/context", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const { id } = idParam.parse(req.params);
    const payment = await queries.getPayment(id, ctx.tenantId);
    if (!payment) throw new HttpError(404, "NOT_FOUND", "payment not found");
    const [bill, events] = await Promise.all([
      repo.findBillByIdAndTenant(payment.billId, ctx.tenantId),
      repo.listPaymentEvents(ctx.tenantId, id),
    ]);
    const vendor = bill ? await mastersRepo.getVendorById(ctx.tenantId, bill.vendorId) : null;
    const released = [...events].reverse().find((e) => e.status === "released");
    return reply.send({
      beneficiary: vendor ? { vendorId: vendor.id, name: vendor.name } : null,
      bill: bill ? { id: bill.id, billNo: bill.billNo } : null,
      // D-F3: approvedBy = who released (the bill's recorded releaser, else the payment's release event / initiator).
      approvedBy: bill?.releasedBy ?? released?.actorId ?? payment.createdBy ?? null,
      // D-F3: the whole chain of custody -- lodged / section-passed / accounts-passed / released -- ids only.
      actors: {
        lodgedBy: bill?.createdBy ?? null,
        sectionPassedBy: bill?.sectionPassedBy ?? null,
        sectionPassedAt: bill?.sectionPassedAt ?? null,
        accountsPassedBy: bill?.accountsPassedBy ?? null,
        accountsPassedAt: bill?.accountsPassedAt ?? null,
        releasedBy: bill?.releasedBy ?? payment.createdBy ?? null,
        releasedAt: bill?.releasedAt ?? payment.createdAt ?? null,
      },
      events: events.map((e) => ({ status: e.status, actorId: e.actorId ?? null, note: e.note ?? null, at: e.createdAt })),
    });
  });

  // H1 (payment) — submit a payment to eOffice for administrative approval. The
  // eFile is raised via the eOffice integration; the decision returns on
  // finance.payment.file_decided and moves the payment to released/cancelled.
  app.post("/v1/finance/payments/:id/submit-approval", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const { id } = idParam.parse(req.params);
    // GAP-FINANCE-PAYMENTS-DETAIL-03: refuse a terminal / already-submitted payment
    // synchronously (409) instead of a false 202 that the consumer would then
    // apply over a released payment.
    const existing = await queries.getPayment(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "NOT_FOUND", "payment not found");
    try {
      assertPaymentSubmittable(existing.status);
    } catch (err) {
      if (err instanceof DomainError) throw new HttpError(409, err.code, err.message);
      throw err;
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.submitPaymentForApproval(ctx, id));
  });


  // PATCH /v1/finance/bills/:id/reject — reject a pending bill (finance_admin/super_admin)
  app.patch("/v1/finance/bills/:id/reject", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, APPROVER_ROLES);
    const { id } = idParam.parse(req.params);
    const body = rejectBillBody.parse(req.body);
    // BUG FIX (H2, missing synchronous pre-accept validation): this route
    // used to publish COMMANDS.billReject unconditionally — a bill already
    // 'passed' (GL posted) or 'paid' (cash disbursed, payment/cash-book
    // records exist) still got a 202 and silently flipped to 'rejected' once
    // the consumer ran, with no error ever surfaced to the caller. The
    // consumer's billReject handler now enforces assertBillRejectable too
    // (authoritative, inside its own transaction) — this mirrors the same
    // synchronous pre-check pattern used in allocation-distributions above
    // (read-only, no lock; narrows but cannot fully close the TOCTOU window
    // for two genuinely concurrent requests — the consumer stays the source
    // of truth for that) so the common case gets an immediate 409 instead of
    // a silent 202.
    const bill = await repo.findBillByIdAndTenant(id, ctx.tenantId);
    if (!bill) throw new HttpError(404, "NOT_FOUND", "bill not found");
    try {
      assertBillRejectable(bill.status);
    } catch (err) { toDomain(err, 409); }
    await queue.publish(COMMANDS.billReject, {
      messageId: randomUUID(), type: COMMANDS.billReject,
      tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
      payload: { id, tenantId: ctx.tenantId, reason: body.reason },
    });
    await cache.invalidate(cache.makeKey(ctx.tenantId, "bill", id));
    return reply.code(202).send({ data: { id, status: "accepted" } });
  });

  app.post("/v1/finance/gem/einvoice/match", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const body = gemInvoiceMatchBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.gemInvoiceMatch(ctx, body));
  });

  app.patch("/v1/finance/advances/:id/adjust", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, FINANCE_ROLES);
    const { id } = idParam.parse(req.params);
    const body = adjustAdvanceBody.parse(req.body);
    // UAT W8-D (P1): 404 for an advance this tenant does not have, before publishing.
    if (!(await repo.findAdvanceInTenant(id, ctx.tenantId))) throw new HttpError(404, "NOT_FOUND", "advance not found");
    return sendAccepted(reply, acceptedResponseSchema, await commands.adjustAdvance(ctx, id, body));
  });

  app.setErrorHandler(financeErrorHandler);
}
