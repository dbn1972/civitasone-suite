import { assertBonusWithinRule } from "../bonus-rules/guard.js";
import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { idempotentId } from "@civitasone/auth";
import { queue, cache } from "../../shared/infra.js";
import { db, scopedRead } from "../../shared/db.js";
import { sql } from "drizzle-orm";
import { stdDeduction } from "../tax/engine.js";
import { HttpError } from "../../shared/context.js";
import { COMMANDS } from "../../topics.js";
import { deterministicUuid } from "../../shared/deterministic-id.js";
import { verifyEmployeeExists, fetchPayrollInput, HrmsUnavailableError, resolveActorEmployeeId } from "../../shared/hrms-client.js";
import { headObject } from "@civitasone/storage";
import { describeReceiptRule, effectiveReceiptRule, evaluateReceiptRule, type ReceiptBasis } from "@civitasone/types";
import { loadReceiptPolicy } from "../reimbursement-receipt-policy/repo.js";
import { receiptRuleViolation, REIMBURSEMENT_ATTACHMENT_MAX_BYTES, REIMBURSEMENT_ATTACHMENT_TYPES } from "./fin03-domain.js";
import { hasUsableBankDetails, loadBeneficiaryMaster } from "../bank-transfer/beneficiaries.js";
import { PAYABLE_SLIP_STATUSES } from "../bank-transfer/issuance.js";
import * as repo from "./repo.js";
import { audit, resolveArrearsReviewThresholdBps, resolveEpsUnrecordedPolicy } from "./consumer.js";
import { epsUnrecordedEmployeeIdsByRun } from "../statutory/repo.js";
import { EPS_ELIGIBILITY_UNRECORDED } from "./domain.js";
import { MAKER_CHECKER_VIOLATION, runMakerCheckerDenial, type RunMakerCheckerAction } from "./run-maker-checker.js";
import {
  unexcludedZeroBasicSlips, zeroBasicSlipsOf, zeroBasicSlipsMessage, ZERO_BASIC_SLIPS, type ZeroBasicExclusion,
  invalidZeroBasicExclusions, INVALID_ZERO_BASIC_EXCLUSION, arrearsReviewOf, unacknowledgedArrears, arrearsReviewMessage,
  ARREARS_REVIEW_REQUIRED, slipsCarryArrears, type ArrearsAcknowledgement,
  runActionDenial, stuckRunHours, type RunLifecycleAction,
  nonPositiveNetSlipsOf, unacknowledgedNonPositiveNet, nonPositiveNetMessage, NET_PAY_NON_POSITIVE, type NetPayAcknowledgement,
  tdsReviewOf, unacknowledgedTds, unacknowledgedTdsCode, unacknowledgedTdsMessage, type TdsAcknowledgement,
} from "./domain.js";
import { createPayGroupRuns, isPayGroupRun } from "./pay-group-commands.js";
import { assertTaxConfigForRun } from "../tax/config-check.js";
import { duplicateRunNoError, isRunNoUniqueViolation, isRunPeriodUniqueViolation, runNoTaken } from "./run-no.js";
import type {
  CreateStructureBody, CreateRunBody, CreateDdoBody, CreatePensionerBody,
  CreateArrearBody, ComputeBonusBody, CreateReimbursementBody,
  CreateSalaryRevisionBody, UpdateSettingsBody,
} from "./validators.js";

export type Accepted = { id: string; status: string; correlationId: string; data?: Record<string, unknown> };

export async function createStructure(ctx: RequestContext, body: CreateStructureBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.structureCreate, {
    messageId: id, type: COMMANDS.structureCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * GAP-PAYROLL-REIMBURSEMENTS-03: every attachment key must sit under THIS
 * tenant's reimbursement prefix (no pointing a claim at another tenant's, or
 * an unrelated, object) and must really have been uploaded.
 */
async function assertReceipts(
  ctx: RequestContext, category: string, keys: string[] | undefined, amountMinor: number, selfDeclared: boolean,
): Promise<{ policyVersion: number; basis: ReceiptBasis }> {
  // Receipt policy: the tenant's per-category rule (default = medical / LTA / travel need a receipt).
  // The version read here is stamped on the command: the claim is processed under the rule it passed.
  const { policy, version } = await loadReceiptPolicy(ctx.tenantId);
  const violation = receiptRuleViolation(ctx.tenantId, ctx.actorId, category, keys, { policy, amountMinor, selfDeclared });
  if (violation === "RECEIPT_REQUIRED") {
    const rule = effectiveReceiptRule(policy, category);
    throw new HttpError(422, "RECEIPT_REQUIRED", `a ${category} claim needs at least one receipt (rule: ${describeReceiptRule(rule)})`);
  }
  if (violation === "RECEIPT_KEY_INVALID") {
    throw new HttpError(422, "RECEIPT_KEY_INVALID", "receipts must be uploaded through the receipt upload endpoint by the person submitting the claim");
  }
  if (!keys || keys.length === 0) {
    const decision = evaluateReceiptRule(policy, category, amountMinor, 0, selfDeclared);
    return { policyVersion: version, basis: decision.ok ? decision.basis : "not_required" };
  }
  // HEAD every object: it must exist, be within the size cap and be a PDF / JPEG /
  // PNG as stored (the presign signs both, but the stored object is what counts).
  let heads: Awaited<ReturnType<typeof headObject>>[];
  try {
    heads = await Promise.all(keys.map((k) => headObject(k)));
  } catch {
    // CLOS2-S6-06: headObject rejects on anything but not-found; that is "could not check", not "not uploaded".
    throw new HttpError(503, "STORAGE_UNAVAILABLE", "receipt storage could not be checked right now");
  }
  if (heads.some((h) => h === null)) {
    throw new HttpError(400, "ATTACHMENT_NOT_UPLOADED", "a receipt was not uploaded; upload it again before submitting");
  }
  for (const h of heads) {
    const type = (h!.contentType ?? "").split(";")[0]!.trim().toLowerCase();
    if (h!.contentLength === null || h!.contentLength <= 0 || h!.contentLength > REIMBURSEMENT_ATTACHMENT_MAX_BYTES
      || !(REIMBURSEMENT_ATTACHMENT_TYPES as readonly string[]).includes(type)) {
      throw new HttpError(422, "RECEIPT_FILE_INVALID", "a receipt must be a PDF, JPEG or PNG of at most 10 MB");
    }
  }
  return { policyVersion: version, basis: "receipt" };
}

export async function createRun(ctx: RequestContext, body: CreateRunBody): Promise<Accepted> {
  const id = randomUUID();
  const runType = body.runType ?? "regular";
  // structureId is only validated as a well-formed UUID by createRunBody
  // (validators.ts) -- nothing previously checked it actually names a row in
  // payroll.payroll_structures. A well-formed but nonexistent id sailed
  // through to a 202 identical to a real one, and the async consumer
  // (processPayrollRun's repo.listComponentsByStructure) silently returned
  // zero components: a payslip with no BASIC/HRA/etc line items and no error
  // anywhere. Reject synchronously here, before any run is created, so the
  // caller gets a clear 400 instead of a 202 that quietly produces an empty
  // structure. (400, not 404/422, to match this route's other
  // payload-validation failures -- see errorHandler below.) Checked
  // unconditionally, ahead of the runType==="regular" block below, so it
  // also protects that block's own repo.insertRun(structureId: ...) call
  // from ever writing a dangling id.
  if (body.structureId) {
    const struct = await scopedRead((tx) => tx.execute(sql`
      SELECT id FROM payroll.payroll_structures
      WHERE id = ${body.structureId}::uuid AND tenant_id = ${ctx.tenantId}::uuid AND status = 'active' AND kind = 'run'
      LIMIT 1
    `));
    if (!struct[0]) {
      throw new HttpError(400, "STRUCTURE_NOT_FOUND", `payroll structure ${body.structureId} does not exist for this tenant`);
    }
  }
  // UAT b18 D2: refuse a run for an FY with no tax slab config up front (422
  // TAX_CONFIG_MISSING) instead of letting every slip fail during compute.
  // Before the pay-group branch so every run type and scope is covered.
  // ERP-head decision 2026-11-05: new-regime slabs always; old-regime slabs
  // only when someone in the run opted for the old regime (config-check.ts).
  await assertTaxConfigForRun(ctx.tenantId, {
    month: body.month, runType: body.runType ?? "regular",
    ...(body.departmentId ? { departmentId: body.departmentId } : {}),
    ...(body.payGroupId ? { payGroupId: body.payGroupId } : {}),
    ...(body.payGroupIds ? { payGroupIds: body.payGroupIds } : {}),
  });
  // GAP-PAYROLL-PAY-GROUPS-03: pay-group runs (one run per group, members only).
  if (isPayGroupRun(body)) {
    const r = await createPayGroupRuns(ctx, body);
    return { id: r.id, status: "accepted", correlationId: r.correlationId, data: { id: r.id, runIds: r.runIds, skippedEmptyGroups: r.skippedEmptyGroups } };
  }
  const ddoCode = body.ddoCode ?? null;
  // GAP-PAYROLL-DDOS-03: a deactivated DDO cannot start new runs.
  if (ddoCode) {
    const ddo = await scopedRead((tx) => tx.execute(sql`
      SELECT is_active FROM payroll.payroll_ddos
      WHERE tenant_id = ${ctx.tenantId}::uuid AND ddo_code = ${ddoCode} LIMIT 1
    `)) as unknown as Array<{ is_active: boolean }>;
    if (ddo[0] && ddo[0].is_active === false) {
      throw new HttpError(409, "DDO_INACTIVE", `DDO ${ddoCode} is deactivated; reactivate it before starting a run`);
    }
  }
  // Concurrency fix (High, proven via a genuine `Promise.all` repro): BUG-3
  // and round2 (see the history of this comment, and consumer.ts's own
  // "round2 fix" note on COMMANDS.runCreate) made this guard correctly
  // RLS-scoped and correctly WHERE-aligned with the DB's partial unique
  // index, but it was still a bare, unlocked SELECT. Two genuinely
  // concurrent requests for the same tenant+month+DDO both passed it before
  // either had written anything, so BOTH got 202 with two different run
  // ids — the real conflict only ever surfaced later, invisibly, inside the
  // async consumer's own advisory-lock guard, by which point the HTTP
  // response had already gone out to both callers with no way to take it
  // back (the sequential case — a second attempt made AFTER the first's row
  // already exists — always got a clean 409; only true concurrency slipped
  // through).
  //
  // Fix, mirroring PR #1585 (hrms screening-decision override race): move
  // the race-prone check-and-write out of the fire-and-forget queue path
  // and into a synchronous transaction here, so the loser's HTTP response
  // reflects the real, atomically-determined outcome instead of an
  // optimistic guess. This takes the SAME transaction-scoped advisory lock
  // (identical key) consumer.ts's runCreate handler used to take alone, and
  // does the duplicate check AND the row insert (+ audit event) itself,
  // before ever publishing anything — so by the time a concurrent caller's
  // own lock-wait ends, the row it needs to see already exists, and it gets
  // a real, immediate 409 instead of a later, invisible one. The queue
  // publish below still happens for every run (regular or not); for a
  // regular run it now only triggers the (unaffected, still fully async)
  // per-employee processing — consumer.ts's handler recognizes the row
  // already exists and skips re-creating it (see that handler's comment).
  //
  // Scoped to runType === "regular": the partial unique index (and so this
  // whole race) only applies to that type. Off-cycle run creation
  // (supplementary/arrears/pensioner) has no such uniqueness constraint and
  // is untouched — still a plain publish, exactly as before.
  // UAT P3 b19 D-16: an off-cycle run row is written by the consumer, so its
  // run-number check is this synchronous pre-check (the consumer acks a racing
  // duplicate as a terminal, audited failure). A regular run checks it inside
  // the transaction below, which also maps a racing unique violation to 409.
  if (runType !== "regular" && await scopedRead((tx) => runNoTaken(tx, ctx.tenantId, body.runNo))) {
    throw duplicateRunNoError(body.runNo);
  }
  if (runType === "regular") {
    await db.transaction(async (tx) => {
      const lockKey = `payroll_run:${ctx.tenantId}:${body.month}:${ddoCode ?? "__ALL__"}:regular`;
      // GAP-PAYROLL-PAY-GROUPS-03: a whole-tenant run (no DDO, no department)
      // pays every pay-group member, so it cannot start while a pay-group run
      // exists for the month. Synchronous 409; the async claim guard remains the
      // backstop for partial-overlap (DDO / department) legacy runs.
      if (!ddoCode && !body.departmentId) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payroll_run_groups:${ctx.tenantId}:${body.month}`}, 0))`);
        const grouped = await tx.execute(sql`
          SELECT id FROM payroll.payroll_runs
           WHERE tenant_id = ${ctx.tenantId}::uuid AND month = ${body.month} AND run_type = 'regular'
             AND status NOT IN ('failed', 'cancelled') AND pay_group_id IS NOT NULL
           LIMIT 1
        `);
        if (grouped[0]) {
          throw new HttpError(409, "EMPLOYEE_ALREADY_IN_RUN",
            `pay-group runs already exist for ${body.month}; their members cannot also be paid by a whole-tenant run`);
        }
      }
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);

      const existing = await tx.execute(sql`
        SELECT id FROM payroll.payroll_runs
        WHERE tenant_id = ${ctx.tenantId}::uuid AND month = ${body.month}
          AND status NOT IN ('failed', 'cancelled') AND run_type = 'regular'
          AND COALESCE(ddo_code, '__ALL__') = ${ddoCode ?? "__ALL__"}
          AND pay_group_id IS NULL
        LIMIT 1
      `);
      if (existing[0]) {
        throw new HttpError(409, "DUPLICATE_RUN_FOR_PERIOD",
          `a regular payroll run already exists for ${body.month}${ddoCode ? ` (DDO ${ddoCode})` : ""}: ${existing[0].id}`);
      }
      if (await runNoTaken(tx, ctx.tenantId, body.runNo)) throw duplicateRunNoError(body.runNo);

      // structureId is guaranteed present here by createRunBody's own
      // .refine (required for every runType except "pensioner", and this
      // branch is only ever "regular") — the `!` reflects that validated
      // invariant, not an unchecked assumption.
      await repo.insertRun(tx, {
        id, tenantId: ctx.tenantId, runNo: body.runNo, month: body.month,
        departmentId: body.departmentId ?? null, structureId: body.structureId!,
        runType, ddoCode,
        totalGrossMinor: 0n, totalNetMinor: 0n, currency: "INR", status: "processing",
        createdBy: ctx.actorId, updatedBy: ctx.actorId,
      });
      await audit(tx, { tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId }, "create", "payroll_run", id);
    }).catch((err: unknown) => {
      // D-16: the run number was taken by a concurrent, not yet committed run
      // (another month, so another advisory lock): the INSERT waited on the
      // unique index and failed. Same 409 as the sequential case, not a 500.
      if (isRunNoUniqueViolation(err)) throw duplicateRunNoError(body.runNo);
      if (isRunPeriodUniqueViolation(err)) {
        throw new HttpError(409, "DUPLICATE_RUN_FOR_PERIOD", `a regular payroll run already exists for ${body.month}${ddoCode ? ` (DDO ${ddoCode})` : ""}`);
      }
      throw err;
    });
  }
  await queue.publish(COMMANDS.runCreate, {
    messageId: id, type: COMMANDS.runCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body, status: "draft" },
  });
  await cache.put(cache.makeKey(ctx.tenantId, "payroll_run", id), { id, ...body, status: "draft" });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

const AUDIT_TOPIC = "audit.event.record";

/**
 * GAP-PAYROLL-DETAIL-02: synchronous maker-checker for approve / disburse.
 *
 * The consumer used to be the only place the rule lived, so a self-approval got
 * a 202, the UI showed a success toast, and the run silently stayed where it
 * was. The caller now gets a 403 MAKER_CHECKER_VIOLATION, and the blocked
 * attempt is itself audited (outcome "denied", with the actor, the run and any
 * reason the caller typed). An unknown run is NOT rejected here (there is
 * nobody to compare against; the consumer fails it as before); the consumer
 * re-asserts the same rule inside its transaction either way.
 */
async function assertRunMakerChecker(
  ctx: RequestContext,
  action: RunMakerCheckerAction,
  id: string,
  reason: string | undefined,
): Promise<void> {
  const run = await repo.findRunById(id, ctx.tenantId);
  if (!run) return;
  const denial = runMakerCheckerDenial(action, ctx.actorId, { createdBy: run.createdBy, approvedBy: run.approvedBy });
  if (!denial) return;
  await queue.publish(AUDIT_TOPIC, {
    messageId: randomUUID(),
    type: AUDIT_TOPIC,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: {
      service: "payroll", action, resourceType: "payroll_run", resourceId: id,
      outcome: "denied", denialCode: MAKER_CHECKER_VIOLATION, status: run.status,
      ...(reason ? { reason } : {}),
    },
  });
  throw new HttpError(403, MAKER_CHECKER_VIOLATION, denial);
}

/**
 * UAT L2-N3: synchronous state guard for approve / disburse / revert. The
 * consumer used to be the only place the state machine was enforced, and its
 * approve accepted a run still "processing" (being computed). The caller now
 * gets a 409 with a stable code (RUN_NOT_READY_FOR_APPROVAL,
 * RUN_ALREADY_APPROVED, RUN_NOT_READY_FOR_DISBURSEMENT, RUN_ALREADY_DISBURSED,
 * RUN_NOT_REVERTIBLE) instead of a 202 for a command that can never apply. The
 * consumer re-asserts the same rule (domain.ts runActionDenial) under the run
 * row lock. An unknown run is left to the route 404 / the consumer, as in
 * assertRunMakerChecker above.
 */
async function assertRunActionAllowed(ctx: RequestContext, action: RunLifecycleAction, id: string): Promise<void> {
  const run = await repo.findRunById(id, ctx.tenantId);
  if (!run) return;
  const denial = runActionDenial(action, run.status, { updatedAt: run.updatedAt, now: new Date(), hours: stuckRunHours() });
  if (denial) throw new HttpError(409, denial.code, denial.message);
}

/**
 * messageId for a run lifecycle command (approve / disburse / revert). It is PER INVOCATION: the old
 * deterministicUuid(`payroll-<action>:<runId>`) was stable for the run's whole life, and
 * markProcessed() keys _inbox.processed on message_id alone, so a second approve after a revert (or a
 * retried disburse) was silently dropped (202, nothing happened). Duplicate protection now lives in
 * the consumers (row lock + status guard); a client that wants wire-level dedupe can send
 * X-Idempotency-Key, which maps to a stable id scoped to tenant + action + run + key.
 */
function runCommandMessageId(ctx: RequestContext, action: RunLifecycleAction, runId: string): string {
  if (!ctx.idempotencyKey) return randomUUID();
  return deterministicUuid(`payroll-${action}:${ctx.tenantId}:${runId}:${ctx.idempotencyKey}`);
}

/**
 * T-STAT M-ZERO (F05): a run holding Rs 0-basic slips (HRMS basic missing) is
 * not approved unless every such employee is explicitly excluded, with a
 * reason. 409 ZERO_BASIC_SLIPS names them. The consumer re-asserts the rule
 * inside the approval transaction.
 */
async function assertApprovalReviewed(ctx: RequestContext, id: string, exclusions: ZeroBasicExclusion[], acks: ArrearsAcknowledgement[], netAcks: NetPayAcknowledgement[] = [], tdsAcks: TdsAcknowledgement[] = []): Promise<void> {
  const slips = await scopedRead((tx) => repo.listSlipsByRunTx(tx, id, ctx.tenantId));
  const zero = zeroBasicSlipsOf(slips);
  // Review SF5: an exclusion may only name a Rs 0-basic slip of this run.
  const invalid = invalidZeroBasicExclusions(zero, exclusions);
  if (invalid.length > 0) {
    const noOf = new Map(slips.map((sl) => [sl.employeeId, sl.employeeNo]));
    throw new HttpError(422, INVALID_ZERO_BASIC_EXCLUSION, `zeroBasicExclusions may only name employees whose slip in this run has no basic pay; not: ${invalid.map((e) => noOf.get(e.employeeId) ?? e.employeeId).join(", ")}`);
  }
  const blocking = unexcludedZeroBasicSlips(zero, exclusions);
  if (blocking.length > 0) throw new HttpError(409, ZERO_BASIC_SLIPS, zeroBasicSlipsMessage(blocking));
  // UAT T-PERIOD D-02b: a slip that pays nothing (net <= 0, or deductions above
  // gross) needs an explicit, reasoned acknowledgement -- the March run that
  // paid TP-EMP-01 Rs 0 was approved and disbursed with no warning.
  const unackedNet = unacknowledgedNonPositiveNet(nonPositiveNetSlipsOf(slips), netAcks);
  if (unackedNet.length > 0) throw new HttpError(409, NET_PAY_NON_POSITIVE, nonPositiveNetMessage(unackedNet));
  // PR #2459 review B2: presumed TDS months (409 UNRECORDED_FY_MONTHS_ESTIMATED)
  // and a TDS shortfall payroll can no longer recover (409 TDS_SHORTFALL_UNRECOVERABLE).
  const unackedTds = unacknowledgedTds(tdsReviewOf(slips), tdsAcks);
  if (unackedTds.length > 0) throw new HttpError(409, unacknowledgedTdsCode(unackedTds), unacknowledgedTdsMessage(unackedTds));
  // Delta review (ERP-head decision 2026-11-05): with the tenant policy
  // "block", unrecorded EPS eligibility stops approval (advisory: only listed).
  if ((await scopedRead((tx) => resolveEpsUnrecordedPolicy(tx as unknown as typeof db, ctx.tenantId))) === "block") {
    const ids = await epsUnrecordedEmployeeIdsByRun(id, ctx.tenantId);
    if (ids.length > 0) {
      const noOf = new Map(slips.map((sl) => [sl.employeeId, sl.employeeNo]));
      throw new HttpError(409, EPS_ELIGIBILITY_UNRECORDED, `EPS eligibility is not recorded for ${ids.length} EPF member(s): ${ids.slice(0, 20).map((e) => noOf.get(e) ?? e).join(", ")}. Record the first EPF joining date, joining wage, joint option or EPS membership in HRMS, then recompute.`);
    }
  }
  // Review SF4: large back-dated arrears need an explicit acknowledgement.
  if (!slipsCarryArrears(slips)) return;
  const threshold = await scopedRead((tx) => resolveArrearsReviewThresholdBps(tx as unknown as typeof db, ctx.tenantId));
  const unacked = unacknowledgedArrears(arrearsReviewOf(slips, threshold), acks);
  if (unacked.length > 0) throw new HttpError(409, ARREARS_REVIEW_REQUIRED, arrearsReviewMessage(unacked));
}

export async function approveRun(ctx: RequestContext, id: string, reason?: string, zeroBasicExclusions: ZeroBasicExclusion[] = [], arrearsAcknowledgements: ArrearsAcknowledgement[] = [], netPayAcknowledgements: NetPayAcknowledgement[] = [], tdsAcknowledgements: TdsAcknowledgement[] = []): Promise<Accepted> {
  await assertRunMakerChecker(ctx, "approve", id, reason);
  await assertRunActionAllowed(ctx, "approve", id);
  await assertApprovalReviewed(ctx, id, zeroBasicExclusions, arrearsAcknowledgements, netPayAcknowledgements, tdsAcknowledgements);
  await queue.publish(COMMANDS.runApprove, {
    messageId: runCommandMessageId(ctx, "approve", id),
    type: COMMANDS.runApprove,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: {
      id, tenantId: ctx.tenantId, approvedBy: ctx.actorId, ...(reason ? { reason } : {}),
      ...(zeroBasicExclusions.length > 0 ? { zeroBasicExclusions } : {}),
      ...(arrearsAcknowledgements.length > 0 ? { arrearsAcknowledgements } : {}),
      ...(netPayAcknowledgements.length > 0 ? { netPayAcknowledgements } : {}),
      ...(tdsAcknowledgements.length > 0 ? { tdsAcknowledgements } : {}),
    },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "payroll_run", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Fail-closed disburse pre-flight (UAT cluster 09): a run may not go to "disbursed" while any slip the
 * bank file would pay lacks a usable account number / IFSC -- bank-file generation would later 422
 * BANK_DETAILS_MISSING, leaving a run reported paid with no transfer. Same payable-slip allow-list and
 * same account/IFSC rule as the bank-file renderer (bank-transfer/{issuance,beneficiaries}.ts); held /
 * exception / excluded slips are never paid so they never block. If the beneficiary master cannot be
 * read the error propagates (no disburse) rather than failing open.
 */
async function assertBankDetailsUsable(ctx: RequestContext, id: string): Promise<void> {
  const run = await scopedRead((tx) => repo.findRunByIdTx(tx, id));
  if (!run) return; // unknown run: the route 404s / the consumer rejects, as for the other pre-flights
  const slips = (await scopedRead((tx) => repo.listSlipsByRunTx(tx, id, ctx.tenantId)))
    .filter((s) => PAYABLE_SLIP_STATUSES.includes(s.status));
  let master: Awaited<ReturnType<typeof loadBeneficiaryMaster>>;
  try {
    master = await loadBeneficiaryMaster(ctx.tenantId, run, scopedRead);
  } catch (err) {
    // Still fail-closed (no disburse), but an unreachable HRMS is a 502 like every other HRMS-dependent call
    // site here, not the generic 500 catch-all.
    if (err instanceof HrmsUnavailableError) {
      throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot disburse: the HRMS beneficiary master could not be read, so bank details cannot be verified");
    }
    throw err;
  }
  const bad = slips.filter((s) => !hasUsableBankDetails(master.get(s.employeeId))).map((s) => s.employeeNo);
  if (bad.length > 0) {
    throw new HttpError(422, "BANK_DETAILS_MISSING",
      `cannot disburse: ${bad.length} employee(s) have a missing or invalid bank account/IFSC: ${bad.slice(0, 50).join(", ")}${bad.length > 50 ? ", ..." : ""}. Fix the details in HRMS (or hold those slips) and retry.`);
  }
}

/**
 * UAT: a run reached "paid" with its settlement posted and no payment artifact at all (no bank file, no transfer
 * ledger row). Disbursing now requires that the run's bank file / NACH has been issued (>= 1 disbursement transfer),
 * unless the run has nothing payable, or the caller states the money moved outside the system (reason mandatory,
 * recorded on the audit event).
 */
async function assertPaymentArtifact(ctx: RequestContext, id: string, paymentOutsideSystem: boolean, reason: string | undefined): Promise<void> {
  const slips = (await scopedRead((tx) => repo.listSlipsByRunTx(tx, id, ctx.tenantId)))
    .filter((s) => PAYABLE_SLIP_STATUSES.includes(s.status) && s.netPayMinor > 0n);
  if (slips.length === 0) return;
  if (paymentOutsideSystem) {
    if (!reason || reason.trim().length < 10) {
      throw new HttpError(422, "REASON_REQUIRED", "paymentOutsideSystem needs a reason (at least 10 characters) saying how and when the salary was paid");
    }
    return;
  }
  const rows = (await scopedRead((tx) => tx.execute(sql`
    SELECT 1 FROM payroll.disbursement_transfers WHERE tenant_id = ${ctx.tenantId}::uuid AND run_id = ${id}::uuid LIMIT 1
  `))) as unknown as unknown[];
  if (rows.length === 0) {
    throw new HttpError(409, "NO_BANK_FILE_ISSUED",
      "cannot disburse: no bank file / NACH has been issued for this run, so no payment would exist. Generate the bank file first, or send paymentOutsideSystem: true with a reason if the salary was paid by another channel.");
  }
}

export async function disburseRun(ctx: RequestContext, id: string, reason?: string, paymentOutsideSystem = false): Promise<Accepted> {
  await assertRunMakerChecker(ctx, "disburse", id, reason);
  await assertRunActionAllowed(ctx, "disburse", id);
  await assertBankDetailsUsable(ctx, id);
  await assertPaymentArtifact(ctx, id, paymentOutsideSystem, reason);
  await queue.publish(COMMANDS.runDisburse, {
    messageId: runCommandMessageId(ctx, "disburse", id),
    type: COMMANDS.runDisburse,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...(reason ? { reason } : {}), ...(paymentOutsideSystem ? { paymentOutsideSystem: true } : {}) },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "payroll_run", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function revertRun(ctx: RequestContext, id: string, reason?: string): Promise<Accepted> {
  await assertRunActionAllowed(ctx, "revert", id);
  await queue.publish(COMMANDS.runRevert, {
    messageId: runCommandMessageId(ctx, "revert", id),
    type: COMMANDS.runRevert,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, revertedBy: ctx.actorId, ...(reason ? { reason } : {}) },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "payroll_run", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * UAT L2-N3 review: send a computed run back (computed -> failed, the pass is
 * unwound). Payroll admin (route), mandatory reason, maker-checker neutral.
 */
export async function rejectRun(ctx: RequestContext, id: string, reason: string): Promise<Accepted> {
  await assertRunActionAllowed(ctx, "reject", id);
  await queue.publish(COMMANDS.runReject, {
    messageId: runCommandMessageId(ctx, "reject", id),
    type: COMMANDS.runReject,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, rejectedBy: ctx.actorId, reason },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "payroll_run", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * UAT L2-N3 review: mark a run stuck in processing (not updated for
 * PAYROLL_STUCK_RUN_HOURS) as failed. Payroll admin (route), mandatory reason.
 */
export async function failStuckRun(ctx: RequestContext, id: string, reason: string): Promise<Accepted> {
  await assertRunActionAllowed(ctx, "failStuck", id);
  await queue.publish(COMMANDS.runFailStuck, {
    messageId: runCommandMessageId(ctx, "failStuck", id),
    type: COMMANDS.runFailStuck,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, reason },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "payroll_run", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * DEF-51: abandon a draft or failed run (-> cancelled, terminal). Payroll admin
 * (route), mandatory reason, maker-checker neutral; nothing was posted.
 */
export async function cancelRun(ctx: RequestContext, id: string, reason: string): Promise<Accepted> {
  await assertRunActionAllowed(ctx, "cancel", id);
  await queue.publish(COMMANDS.runCancel, {
    messageId: runCommandMessageId(ctx, "cancel", id),
    type: COMMANDS.runCancel,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, cancelledBy: ctx.actorId, reason },
  });
  await cache.invalidate(cache.makeKey(ctx.tenantId, "payroll_run", id));
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

// ─── CQRS lift (quality-payroll-95) ─────────────────────────────────────────
// routes.ts (ddos/pensioners) and world-class-routes.ts (arrears/bonus/
// reimbursements) used to write synchronously in the request path (raw SQL
// INSERT / Drizzle insert). Moved to publish + idempotent consumer here,
// mirroring works-service #354's masters/billing CQRS lift.

/**
 * DDO upsert. payroll_ddos has no surrogate id (ddo_code is the natural key),
 * so the accepted envelope's `id` IS the ddoCode, not a generated uuid.
 */
export async function upsertDdo(ctx: RequestContext, body: CreateDdoBody): Promise<Accepted> {
  await queue.publish(COMMANDS.ddoUpsert, {
    messageId: randomUUID(), type: COMMANDS.ddoUpsert,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { tenantId: ctx.tenantId, ...body },
  });
  return { id: body.ddoCode, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Pensioner master create. Money fields are bigint (paise) — stringified for
 * the wire, parsed back with BigInt(...) in the consumer. SEC-P1-06 PII
 * encryption (bank account/IFSC/PAN) is applied by the consumer's Drizzle
 * insert (payrollPensioners uses encryptedText columns), same as the prior
 * synchronous handler.
 */
export async function createPensioner(ctx: RequestContext, body: CreatePensionerBody): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.pensionerCreate, {
    messageId: id, type: COMMANDS.pensionerCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: {
      id, tenantId: ctx.tenantId,
      ppoNo: body.ppoNo, fullName: body.fullName, dateOfBirth: body.dateOfBirth,
      basicPensionMinor: body.basicPensionMinor.toString(),
      commutedPensionMinor: (body.commutedPensionMinor ?? 0n).toString(),
      commutationDate: body.commutationDate ?? null,
      medicalAllowanceMinor: (body.medicalAllowanceMinor ?? 0n).toString(),
      ddoCode: body.ddoCode ?? null,
      bankAccountNo: body.bankAccountNo ?? null,
      bankIfsc: body.bankIfsc ?? null,
      pan: body.pan ?? null,
      taxRegime: body.taxRegime,
    },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * round2 fix: employeeId on arrears/bonus/reimbursements was never checked
 * against a real employee — payroll and HRMS are separate databases (no
 * DB-level FK possible), and no application-level check existed either. A
 * fabricated, nowhere-existing employeeId was accepted and durably
 * persisted. Verify existence in the caller's own tenant BEFORE publishing —
 * the same "reject synchronously, don't 202 into a silent async no-op"
 * principle as the run-creation duplicate guard elsewhere in this file.
 *
 * round2 review fix: remap HrmsUnavailableError to the same 502
 * HRMS_UNAVAILABLE this service's other HRMS-dependent call sites already
 * use (tax/routes.ts's Form 16 build, form16-pdf/routes.ts's PDF issuance)
 * instead of letting it fall through to the generic 500 catch-all — bug 4
 * in this same round was specifically about not doing that.
 */
export async function assertEmployeeExists(ctx: RequestContext, employeeId: string): Promise<void> {
  let exists: boolean;
  try {
    exists = await verifyEmployeeExists(ctx.tenantId, employeeId);
  } catch (err) {
    if (err instanceof HrmsUnavailableError) {
      throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot verify employee: HRMS identity source unreachable");
    }
    throw err;
  }
  if (!exists) {
    throw new HttpError(404, "NOT_FOUND", "employee not found");
  }
}

/** Arrear create. */
export async function createArrear(ctx: RequestContext, body: CreateArrearBody): Promise<Accepted> {
  await assertEmployeeExists(ctx, body.employeeId);
  const id = randomUUID();
  await queue.publish(COMMANDS.arrearCreate, {
    messageId: id, type: COMMANDS.arrearCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Bonus compute. The bonusAmountMinor calculation (basicMinor * bonusPct /
 * 100) now runs in the consumer — single source of truth alongside the
 * persisted row, rather than trusting a value computed in the HTTP handler.
 */
export async function computeBonus(ctx: RequestContext, body: ComputeBonusBody): Promise<Accepted> {
  await assertEmployeeExists(ctx, body.employeeId);
  // GAP-PAYROLL-BONUS-02: never trust a client-supplied basic for the Act's
  // eligibility ceiling. Compare it with the HRMS basic (the payroll input the
  // run itself uses); a difference needs an override reason, which is audited.
  let hrmsBasic: bigint | null = null;
  try {
    const input = await fetchPayrollInput(ctx.tenantId, new Date().toISOString().slice(0, 7));
    const emp = input.employees.find((e) => e.id === body.employeeId);
    hrmsBasic = emp ? BigInt(emp.basicMinor) : null;
  } catch (err) {
    if (err instanceof HrmsUnavailableError) {
      throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot verify the employee's basic: HRMS payroll input unreachable");
    }
    throw err;
  }
  const submittedBasic = BigInt(body.basicMinor);
  if ((hrmsBasic === null || hrmsBasic !== submittedBasic) && !body.overrideReason) {
    throw new HttpError(400, "BONUS_OVERRIDE_REASON_REQUIRED",
      "the basic differs from the HRMS basic (or none is on record): an override reason is required");
  }
  // Eligibility / band are checked on the HIGHER of the two, so understating the basic cannot dodge the ceiling.
  const checkBasic = hrmsBasic !== null && hrmsBasic > submittedBasic ? hrmsBasic : submittedBasic;
  const rule = await assertBonusWithinRule(ctx, { basicMinor: Number(checkBasic), bonusPct: body.bonusPct });
  const id = randomUUID();
  await queue.publish(COMMANDS.bonusCompute, {
    messageId: id, type: COMMANDS.bonusCompute,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body, wageCeilingMinor: rule.wageCeilingMinor?.toString() ?? null, hrmsBasicMinor: hrmsBasic?.toString() ?? null },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/** Reimbursement create. */
export async function createReimbursement(ctx: RequestContext, body: CreateReimbursementBody): Promise<Accepted> {
  await assertEmployeeExists(ctx, body.employeeId);
  const { policyVersion, basis } = await assertReceipts(ctx, body.category, body.attachmentKeys, body.amountMinor, body.selfDeclaration === true);
  // A self-declaration signed by someone other than the employee it is for (HR filing for them) is marked as such.
  let onBehalf = false;
  if (basis === "self_declaration") {
    const own = await resolveActorEmployeeId(ctx.tenantId, ctx.actorId).catch(() => null);
    onBehalf = own !== body.employeeId;
  }
  const id = randomUUID();
  await queue.publish(COMMANDS.reimbursementCreate, {
    messageId: id, type: COMMANDS.reimbursementCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body, receiptPolicyVersion: policyVersion, selfDeclaredOnBehalf: onBehalf },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * GAP-PAYROLL-REIMBURSEMENTS-02: approve/reject a submitted claim. The route
 * has already checked status/maker-checker (adjustment-guards.ts); the
 * consumer re-applies the `status = 'submitted'` condition in its UPDATE so a
 * concurrent second decision is a no-op. One decision per claim, hence the
 * deterministic messageId.
 */
export async function decideReimbursement(
  ctx: RequestContext,
  id: string,
  decision: "approved" | "rejected",
  reason: string | undefined,
): Promise<Accepted> {
  await queue.publish(COMMANDS.reimbursementDecide, {
    messageId: deterministicUuid(`payroll-reimbursement-decide:${id}`),
    type: COMMANDS.reimbursementDecide,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, decision, reason: reason ?? null },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * F3 leftover CQRS: salary revision create. world-class-routes.ts POST
 * /v1/payroll/salary-revisions used to INSERT synchronously in the request
 * path (marked "// ─── Gap:" — added after the rest of this file's F3
 * conversion and missed it). Same shape as createArrear/createReimbursement
 * above: publish + let the consumer persist idempotently.
 *
 * MEDIUM finding: `id` (both the new revision row's own primary key AND the
 * queue messageId -- the same double-duty id<->messageId pattern
 * hrms-service's hireApplication uses) used to be a fresh randomUUID() per
 * call, so a retried/double-clicked create-revision request published a
 * second, unrelated messageId that sailed straight past markProcessed's
 * dedup and would let the consumer insert a second revision row for the
 * same underlying change. Salary revision is one of the Recruitment ->
 * HRMS -> Payroll integration-seam publishes this fix scopes to (hire/
 * transfer/separation/salary-revision), so it's now derived via
 * idempotentId() (@civitasone/auth, tenant-scoped since PR #1565) -- the
 * same mechanism hrms-service's hireApplication/separateEmployee/
 * transferEmployee use, instead of a fresh random id.
 *
 * Keyed on employeeId + effectiveDate + revisionType, NOT employeeId alone:
 * a revision is not one-time-use (annual increments recur yearly, and a
 * correction can follow a promotion on a different date), so those three
 * fields identify THIS specific revision request without colliding with a
 * later, genuinely different one for the same employee.
 */
export async function createSalaryRevision(ctx: RequestContext, body: CreateSalaryRevisionBody): Promise<Accepted> {
  // Owner decision 2026-11-26 (GAP-PAYROLL-SALARY-REVISIONS-02): manual entry must start from the basic HRMS actually
  // holds. FAIL CLOSED: if HRMS cannot be reached the revision is refused (502), never accepted unverified. A
  // mismatch is refused (409) unless the maker gives an audited override reason. The revision itself still goes
  // through the second-approver (maker-checker) step in the consumer.
  const thisMonth = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);
  let hrmsBasicMinor: bigint | null;
  try {
    const feed = await fetchPayrollInput(ctx.tenantId, thisMonth);
    const emp = feed.employees.find((e) => e.id === body.employeeId);
    hrmsBasicMinor = emp ? BigInt(emp.basicMinor) : null;
  } catch (err) {
    if (err instanceof HrmsUnavailableError) {
      throw new HttpError(502, "HRMS_UNAVAILABLE", "cannot verify the employee's current basic pay: HRMS is unreachable; the revision was not accepted");
    }
    throw err;
  }
  if (hrmsBasicMinor === null) throw new HttpError(404, "NOT_FOUND", "employee not found in HRMS payroll input");
  if (hrmsBasicMinor !== BigInt(body.oldBasicMinor) && !body.oldBasicOverrideReason) {
    throw new HttpError(409, "OLD_BASIC_MISMATCH",
      `old basic ${body.oldBasicMinor} does not match the basic pay HRMS holds (${hrmsBasicMinor}); correct it, or send oldBasicOverrideReason (min 10 characters, audited)`);
  }
  // Prefers a genuine client-supplied key (ctx.idempotencyKey, from the
  // x-idempotency-key header) when sent; falls back to this deterministic
  // domain key otherwise -- see hrms-service's hireApplication for the
  // identical rationale.
  const id = idempotentId({
    idempotencyKey: ctx.idempotencyKey ?? `payroll.salary-revision:${body.employeeId}:${body.effectiveDate}:${body.revisionType}`,
    tenantId: ctx.tenantId,
  });
  await queue.publish(COMMANDS.salaryRevisionCreate, {
    messageId: id, type: COMMANDS.salaryRevisionCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * F3 leftover CQRS: payroll settings upsert. world-class-routes.ts PUT
 * /v1/payroll/settings used to upsert synchronously in the request path
 * (same "// ─── Gap:" follow-up addition as salary revisions above).
 * payroll_settings has no surrogate id (tenant_id is the natural key, one
 * row per tenant), so the accepted envelope's `id` is the tenantId —
 * mirrors upsertDdo/upsertStateRules returning their natural key below.
 */
export async function updateSettings(ctx: RequestContext, body: UpdateSettingsBody, extra: { ledgerModeSuperAdmin?: boolean } = {}): Promise<Accepted> {
  await queue.publish(COMMANDS.settingsUpdate, {
    messageId: randomUUID(), type: COMMANDS.settingsUpdate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { tenantId: ctx.tenantId, ...body, ...(extra.ledgerModeSuperAdmin ? { ledgerModeSuperAdmin: true } : {}) },
  });
  return { id: ctx.tenantId, status: "accepted", correlationId: ctx.correlationId };
}

// ─── CQRS lift T1-03 (payroll/gap-routes.ts) ────────────────────────────────
// gap-routes.ts previously did db.execute() INSERT/UPDATE in the request path
// for corrections, pay-groups, flex-benefit plans/elections, costing rules,
// off-cycle runs, off-cycle processing, and state-rules. These are now
// publish + idempotent consumer, mirroring ddo/pensioner/arrear/bonus above.

export type CreateCorrectionInput = {
  employeeId: string; component: string; effectiveFrom: string;
  newValueMinor: number; oldValueMinor: number; reason?: string | undefined;
  affectedPeriods: number; arrearsMinor: string;
};
export async function createCorrection(ctx: RequestContext, body: CreateCorrectionInput): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.correctionCreate, {
    messageId: id, type: COMMANDS.correctionCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * GAP-PAYROLL-CORRECTIONS-01: checker decision on a pending correction. The
 * route has already verified status='pending' and decider != creator; the
 * consumer re-asserts both in a conditional UPDATE. Deterministic message id
 * so a double-click cannot produce two decisions.
 */
export type DecideCorrectionInput = {
  id: string; decision: "approved" | "rejected"; note?: string | undefined;
};
export async function decideCorrection(ctx: RequestContext, body: DecideCorrectionInput): Promise<Accepted> {
  await queue.publish(COMMANDS.correctionDecide, {
    messageId: deterministicUuid(`payroll-correction-decide:${body.id}`),
    type: COMMANDS.correctionDecide,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { tenantId: ctx.tenantId, ...body },
  });
  return { id: body.id, status: "accepted", correlationId: ctx.correlationId };
}

export type CreatePayGroupInput = {
  name: string; frequency: "monthly" | "bi_weekly" | "weekly";
  payDayOfMonth: number; timezone: string;
  // GAP-PAYROLL-PAY-GROUPS-01
  payWeekday?: number | null | undefined; payLastDay?: boolean | undefined; payWeekParity?: number | null | undefined;
  // GAP-PAYROLL-PAY-GROUPS-03: the DDO whose bill this is, and the bill type.
  ddoCode?: string | null | undefined; billType?: string | undefined;
};
export async function createPayGroup(ctx: RequestContext, body: CreatePayGroupInput): Promise<Accepted> {
  // UAT: UNIQUE(tenant_id, name) made the consumer's INSERT fail after the 202 -- nothing created, no error. Refuse up front.
  const dup = await scopedRead((tx) => tx.execute(sql`
    SELECT 1 FROM payroll.pay_groups WHERE tenant_id = ${ctx.tenantId}::uuid AND lower(btrim(name)) = lower(btrim(${body.name})) LIMIT 1`));
  if ((dup as unknown as unknown[]).length > 0) {
    throw new HttpError(409, "DUPLICATE_PAY_GROUP_NAME", `a pay group named "${body.name.trim()}" already exists`);
  }
  const id = randomUUID();
  await queue.publish(COMMANDS.payGroupCreate, {
    messageId: id, type: COMMANDS.payGroupCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export type CreateFlexPlanInput = {
  name: string; fy: string; totalBudgetMinor: number;
  components: Array<{ name: string; maxMinor: number; taxExempt: boolean }>;
};
export async function createFlexPlan(ctx: RequestContext, body: CreateFlexPlanInput): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.flexPlanCreate, {
    messageId: id, type: COMMANDS.flexPlanCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export type UpsertFlexElectionInput = {
  /** The elector's hrms employee id, resolved by the route (never ctx.actorId). */
  employeeId: string;
  planId: string; fy: string;
  elections: Array<{ component: string; electedMinor: number }>;
  totalElectedMinor: number;
};
export async function upsertFlexElection(ctx: RequestContext, body: UpsertFlexElectionInput): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.flexElectionUpsert, {
    messageId: id, type: COMMANDS.flexElectionUpsert,
    // 1.1: payload carries employeeId (the elector's hrms employee id). The
    // consumer accepts a missing employeeId only from legacy 1.0 messages.
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.1",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * GAP-PAYROLL-FLEX-BENEFITS-05: reviewer decision on a submitted election.
 * The consumer re-asserts status='submitted' and (when the tenant switch is
 * on) reviewer != maker, and that the election still matches `etag` (what the
 * reviewer saw), in one conditional UPDATE. The message id is RANDOM: an
 * election can legitimately be decided, re-elected and decided again, and a
 * deterministic id would make markProcessed silently drop the second decision.
 * Idempotency comes from the conditional UPDATE (status='submitted').
 */
export type DecideFlexElectionInput = {
  id: string; decision: "approved" | "rejected"; etag: string; reason?: string | undefined;
};
export async function decideFlexElection(ctx: RequestContext, body: DecideFlexElectionInput): Promise<Accepted> {
  await queue.publish(COMMANDS.flexElectionDecide, {
    messageId: randomUUID(),
    type: COMMANDS.flexElectionDecide,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { tenantId: ctx.tenantId, ...body },
  });
  return { id: body.id, status: "accepted", correlationId: ctx.correlationId };
}

export type UpsertCostingRuleInput = {
  employeeGroup: string; costCenterId: string; splitPct: number;
};
export async function upsertCostingRule(ctx: RequestContext, body: UpsertCostingRuleInput): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.costingRuleUpsert, {
    messageId: id, type: COMMANDS.costingRuleUpsert,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export type CreateOffCycleInput = {
  runType: "bonus" | "incentive" | "adhoc"; period: string;
  description?: string | undefined; totalAmountMinor: string;
  items: Array<{ employeeId: string; amountMinor: number }>;
};
export async function createOffCycle(ctx: RequestContext, body: CreateOffCycleInput): Promise<Accepted> {
  const id = randomUUID();
  await queue.publish(COMMANDS.offCycleCreate, {
    messageId: id, type: COMMANDS.offCycleCreate,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { id, tenantId: ctx.tenantId, ...body },
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

/**
 * Off-cycle process command. The 30% flat-tax computation now runs in the
 * consumer (single source of truth), not the HTTP handler.
 */
export async function processOffCycle(ctx: RequestContext, offCycleId: string, reason?: string): Promise<Accepted> {
  // Fail closed up front: the consumer computes marginal TDS, and the tax engine throws for a financial year with no
  // configured slabs -- a non-retryable queue failure after the 202. Refuse with a clear 422 here instead.
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offCycleId);
  const oc = !isUuid ? [] : (await scopedRead((tx) => tx.execute(sql`
    SELECT period FROM payroll.off_cycle_runs WHERE id = ${offCycleId}::uuid AND tenant_id = ${ctx.tenantId}::uuid`))) as unknown as Array<{ period: string | null }>;
  const per = oc[0]?.period;
  if (per && /^\d{4}-\d{2}$/.test(per)) {
    const m = Number(per.slice(5, 7));
    const fyStart = m >= 4 ? Number(per.slice(0, 4)) : Number(per.slice(0, 4)) - 1;
    try { stdDeduction("new", fyStart, ctx.tenantId); stdDeduction("old", fyStart, ctx.tenantId); }
    catch { throw new HttpError(422, "FY_NOT_CONFIGURED", `income-tax slabs are not configured for FY ${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}; configure them before processing this off-cycle run`); }
  }
  await queue.publish(COMMANDS.offCycleProcess, {
    messageId: deterministicUuid(`payroll-offcycle-process:${offCycleId}`),
    type: COMMANDS.offCycleProcess,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    // GAP-PAYROLL-OFF-CYCLE-04: the processor's reason travels to the
    // consumer's audit record.
    payload: { id: offCycleId, tenantId: ctx.tenantId, ...(reason ? { reason } : {}) },
  });
  return { id: offCycleId, status: "accepted", correlationId: ctx.correlationId };
}

export type UpsertStateRulesInput = {
  stateCode: string;
  lwfEmployee?: number | undefined;
  lwfEmployer?: number | undefined;
  lwfFrequency?: "monthly" | "quarterly" | "half_yearly" | "yearly" | undefined;
};
export async function upsertStateRules(ctx: RequestContext, body: UpsertStateRulesInput): Promise<Accepted> {
  await queue.publish(COMMANDS.stateRulesUpsert, {
    messageId: randomUUID(), type: COMMANDS.stateRulesUpsert,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload: { tenantId: ctx.tenantId, ...body },
  });
  return { id: body.stateCode, status: "accepted", correlationId: ctx.correlationId };
}
