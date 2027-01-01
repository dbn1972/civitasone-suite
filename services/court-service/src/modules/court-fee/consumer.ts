import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import { courtFeeSchedule, courtFeeAssessment, courtFeeAdjustment, courtFeePayment } from "./schema.js";
import {
  parsePaise, assertScheduleShape, windowsOverlap, sameScope, deriveStatus, netOf, assertPayable, assertRefundable,
  applyReduction, assertDeciderNotRequester, assertAdjustmentTransition, fiscalYearOf, formatReceiptNo, istDateOf,
  reconcile as reconcileAmounts, bigintsToStrings, type Money,
} from "./domain.js";

type Base = { tenantId: string };
type CreateSchedP = Base & {
  id: string; feeType: string; caseType: string | null; courtId: string | null; action: string | null; label: string; calcMethod: string;
  baseMinor: string; unitMinor: string; rateBps: number; minMinor: string; maxMinor: string | null; effectiveFrom: string; effectiveTo: string | null;
};
type AmendSchedP = Base & {
  id: string; expectedVersion: number; label?: string; calcMethod?: string; baseMinor?: string; unitMinor?: string; rateBps?: number;
  minMinor?: string; maxMinor?: string | null; effectiveTo?: string | null; active?: boolean;
};
type AssessP = Base & {
  id: string; caseId: string | null; refType: string; refId: string | null; feeType: string; caseType: string | null; courtId: string | null;
  action: string | null; quantity: number; claimValueMinor: string | null; asOf: string;
};
type PayP = Base & { paymentId: string; assessmentId: string; amountMinor: string; mode: string; paymentRef: string; treasuryRef: string | null; paidAt: string };
type ReconP = Base & { paymentId: string; statementMinor: string; treasuryRef?: string; expectedVersion: number };
type RequestAdjP = Base & { id: string; assessmentId: string; kind: "exemption" | "waiver" | "refund"; basis: string; reason: string; amountMinor: string | null; paymentId: string | null };
type DecideAdjP = Base & { id: string; decision: "approved" | "rejected"; remarks?: string; expectedVersion: number };

type Ctx = { tenantId: string; actorId: string; correlationId: string };
type Tx = Parameters<typeof markProcessed>[0];

async function audit(tx: Tx, ctx: Ctx, a: { action: string; resourceType: string; resourceId: string }): Promise<void> {
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...a, outcome: "success" },
  });
}
/** Domain event (+ audit). BigInt paise in payloads are serialised to decimal strings. */
async function emit(tx: Tx, ctx: Ctx, topic: string, payload: Record<string, unknown>, a: { action: string; resourceType: string; resourceId: string }): Promise<void> {
  await enqueue(tx, {
    topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: bigintsToStrings(payload) as Record<string, unknown>,
  });
  await audit(tx, ctx, a);
}

/** A lost optimistic-lock race is a permanent outcome — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`FEE_VERSION_CONFLICT: ${e.message}`);
    throw e;
  }
}
/** A domain-rule violation is a permanent outcome too (poison message) — NonRetryable. */
function rule<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof NonRetryableError) throw e;
    throw new NonRetryableError((e as Error).message);
  }
}
const moneyOf = (a: { grossMinor: bigint; exemptionMinor: bigint; waiverMinor: bigint; paidMinor: bigint; refundedMinor: bigint }): Money => ({
  grossMinor: a.grossMinor, exemptionMinor: a.exemptionMinor, waiverMinor: a.waiverMinor, paidMinor: a.paidMinor, refundedMinor: a.refundedMinor,
});

/**
 * court-fee consumers — each handler is ONE tenant-scoped tx: markProcessed dedupe →
 * row-lock + read → NonRetryable on not-found/invalid/rule violation → version-guarded write →
 * event + audit together. All amounts arrive as decimal strings and are parsed to BigInt paise here.
 */
export function registerCourtFeeConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  register<CreateSchedP>(COMMANDS.createFeeSchedule, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const row = rule(() => {
        const r = {
          baseMinor: parsePaise(p.baseMinor), unitMinor: parsePaise(p.unitMinor), minMinor: parsePaise(p.minMinor),
          maxMinor: p.maxMinor === null ? null : parsePaise(p.maxMinor),
        };
        assertScheduleShape({ calcMethod: p.calcMethod, rateBps: p.rateBps, effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo, ...r });
        return r;
      });
      await repo.lockScheduleScopeTx(tx, p.tenantId, p.feeType);
      const existing = await repo.listSchedulesTx(tx, p.tenantId, { feeType: p.feeType });
      if (existing.some((e) => e.id === p.id)) return; // idempotent create
      const cand = { feeType: p.feeType, caseType: p.caseType, courtId: p.courtId, action: p.action };
      for (const o of existing) {
        if (sameScope(o, cand) && windowsOverlap(p.effectiveFrom, p.effectiveTo, o.effectiveFrom, o.effectiveTo)) {
          throw new NonRetryableError(`FEE_SCHEDULE_OVERLAP: an active schedule already covers ${o.effectiveFrom}..${o.effectiveTo ?? "open"}`);
        }
      }
      await repo.insertSchedule(tx, {
        id: p.id, tenantId: p.tenantId, ...cand, label: p.label, calcMethod: p.calcMethod, rateBps: p.rateBps, ...row,
        effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, ctx, EVENTS.feeScheduleSaved,
        { scheduleId: p.id, ...cand, calcMethod: p.calcMethod, baseMinor: row.baseMinor, unitMinor: row.unitMinor, rateBps: p.rateBps,
          minMinor: row.minMinor, maxMinor: row.maxMinor, effectiveFrom: p.effectiveFrom, effectiveTo: p.effectiveTo, active: true, mode: "created" },
        { action: "create_fee_schedule", resourceType: "court_fee_schedule", resourceId: p.id });
    });
  });

  register<AmendSchedP>(COMMANDS.amendFeeSchedule, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getScheduleTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`FEE_NOT_FOUND: ${p.id}`);
      const next = rule(() => {
        const n = {
          label: p.label ?? cur.label, calcMethod: p.calcMethod ?? cur.calcMethod,
          baseMinor: p.baseMinor === undefined ? cur.baseMinor : parsePaise(p.baseMinor),
          unitMinor: p.unitMinor === undefined ? cur.unitMinor : parsePaise(p.unitMinor),
          rateBps: p.rateBps ?? cur.rateBps,
          minMinor: p.minMinor === undefined ? cur.minMinor : parsePaise(p.minMinor),
          maxMinor: p.maxMinor === undefined ? cur.maxMinor : p.maxMinor === null ? null : parsePaise(p.maxMinor),
          effectiveTo: p.effectiveTo === undefined ? cur.effectiveTo : p.effectiveTo,
          active: p.active ?? cur.active,
        };
        assertScheduleShape({ ...n, effectiveFrom: cur.effectiveFrom });
        return n;
      });
      if (next.active) {
        await repo.lockScheduleScopeTx(tx, p.tenantId, cur.feeType);
        for (const o of await repo.listSchedulesTx(tx, p.tenantId, { feeType: cur.feeType })) {
          if (o.id !== cur.id && sameScope(o, cur) && windowsOverlap(cur.effectiveFrom, next.effectiveTo, o.effectiveFrom, o.effectiveTo)) {
            throw new NonRetryableError(`FEE_SCHEDULE_OVERLAP: an active schedule already covers ${o.effectiveFrom}..${o.effectiveTo ?? "open"}`);
          }
        }
      }
      await versionedUpdate(tx, courtFeeSchedule, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { ...next, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_fee_schedule",
      });
      await emit(tx, ctx, EVENTS.feeScheduleSaved,
        { scheduleId: p.id, feeType: cur.feeType, caseType: cur.caseType, courtId: cur.courtId, action: cur.action, calcMethod: next.calcMethod,
          baseMinor: next.baseMinor, unitMinor: next.unitMinor, rateBps: next.rateBps, minMinor: next.minMinor, maxMinor: next.maxMinor,
          effectiveFrom: cur.effectiveFrom, effectiveTo: next.effectiveTo, active: next.active, mode: "amended" },
        { action: "amend_fee_schedule", resourceType: "court_fee_schedule", resourceId: p.id });
    }));
  });

  register<AssessP>(COMMANDS.assessFee, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      // Server-authoritative recompute from the schedule in force on asOf (client never supplies an amount).
      let resolved: Awaited<ReturnType<typeof service.resolveFeeTx>>;
      try {
        resolved = await service.resolveFeeTx(tx, p.tenantId,
          { feeType: p.feeType, caseType: p.caseType, courtId: p.courtId, action: p.action, asOf: p.asOf },
          { quantity: p.quantity, claimValueMinor: p.claimValueMinor === null ? null : parsePaise(p.claimValueMinor) });
      } catch (e) { throw new NonRetryableError((e as Error).message); }
      if (!resolved) throw new NonRetryableError(`FEE_SCHEDULE_NOT_FOUND: no active ${p.feeType} schedule on ${p.asOf}`);
      const gross = resolved.breakdown.totalMinor;
      const money: Money = { grossMinor: gross, exemptionMinor: 0n, waiverMinor: 0n, paidMinor: 0n, refundedMinor: 0n };
      const inserted = await repo.insertAssessment(tx, {
        id: p.id, tenantId: p.tenantId, caseId: p.caseId, refType: p.refType, refId: p.refId, feeType: p.feeType,
        caseType: p.caseType, courtId: p.courtId, action: p.action, scheduleId: resolved.schedule.id, quantity: p.quantity,
        claimValueMinor: p.claimValueMinor === null ? null : parsePaise(p.claimValueMinor), asOf: p.asOf,
        grossMinor: gross, netMinor: netOf(money), status: deriveStatus(money),
        breakdown: bigintsToStrings(resolved.breakdown) as Record<string, unknown>, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (!inserted) return; // same filing/action already assessed — idempotent
      await emit(tx, ctx, EVENTS.feeAssessed,
        { assessmentId: p.id, caseId: p.caseId, refType: p.refType, refId: p.refId, feeType: p.feeType, scheduleId: resolved.schedule.id, grossMinor: gross, netMinor: gross },
        { action: "assess_fee", resourceType: "court_fee_assessment", resourceId: p.id });
    });
  });

  register<PayP>(COMMANDS.recordFeePayment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const a = await repo.getAssessmentForUpdateTx(tx, p.tenantId, p.assessmentId); // row lock: no overpayment race
      if (!a) throw new NonRetryableError(`FEE_NOT_FOUND: assessment ${p.assessmentId}`);
      if (await repo.getPaymentTx(tx, p.tenantId, p.paymentId)) return; // idempotent
      const amount = rule(() => { const v = parsePaise(p.amountMinor); assertPayable(moneyOf(a), v); return v; });
      const paidAt = new Date(p.paidAt);
      const fy = fiscalYearOf(istDateOf(paidAt));
      const receiptNo = formatReceiptNo(fy, await repo.nextReceiptSeqTx(tx, p.tenantId, fy));
      await repo.insertPayment(tx, {
        id: p.paymentId, tenantId: p.tenantId, assessmentId: p.assessmentId, amountMinor: amount, mode: p.mode, paymentRef: p.paymentRef,
        treasuryRef: p.treasuryRef, paidAt, receiptNo, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      const money = { ...moneyOf(a), paidMinor: a.paidMinor + amount };
      const status = deriveStatus(money);
      await versionedUpdate(tx, courtFeeAssessment, {
        id: a.id, tenantId: p.tenantId, expectedVersion: a.version,
        set: { paidMinor: money.paidMinor, status, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_fee_assessment",
      });
      await emit(tx, ctx, EVENTS.feePaid,
        { assessmentId: a.id, paymentId: p.paymentId, caseId: a.caseId, feeType: a.feeType, amountMinor: amount, mode: p.mode,
          paymentRef: p.paymentRef, treasuryRef: p.treasuryRef, receiptNo, paidAt: paidAt.toISOString(), assessmentStatus: status },
        { action: "record_fee_payment", resourceType: "court_fee_payment", resourceId: p.paymentId });
      await emit(tx, ctx, EVENTS.feeReceiptIssued,
        { paymentId: p.paymentId, assessmentId: a.id, caseId: a.caseId, receiptNo, amountMinor: amount, mode: p.mode, issuedAt: paidAt.toISOString() },
        { action: "issue_fee_receipt", resourceType: "court_fee_payment", resourceId: p.paymentId });
    }));
  });

  register<ReconP>(COMMANDS.reconcileFeePayment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getPaymentForUpdateTx(tx, p.tenantId, p.paymentId);
      if (!cur) throw new NonRetryableError(`FEE_NOT_FOUND: payment ${p.paymentId}`);
      const statement = rule(() => parsePaise(p.statementMinor));
      const status = reconcileAmounts(cur.amountMinor, statement);
      await versionedUpdate(tx, courtFeePayment, {
        id: cur.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: {
          reconciliationStatus: status, statementMinor: statement, treasuryRef: p.treasuryRef ?? cur.treasuryRef,
          reconciledAt: new Date(), reconciledBy: msg.actorId, updatedBy: msg.actorId, updatedAt: new Date(),
        }, entity: "court_fee_payment",
      });
      await emit(tx, ctx, EVENTS.feeReconciled,
        { paymentId: cur.id, assessmentId: cur.assessmentId, reconciliationStatus: status, paymentMinor: cur.amountMinor, statementMinor: statement, treasuryRef: p.treasuryRef ?? cur.treasuryRef },
        { action: "reconcile_fee_payment", resourceType: "court_fee_payment", resourceId: cur.id });
    }));
  });

  register<RequestAdjP>(COMMANDS.requestFeeAdjustment, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const a = await repo.getAssessmentTx(tx, p.tenantId, p.assessmentId);
      if (!a) throw new NonRetryableError(`FEE_NOT_FOUND: assessment ${p.assessmentId}`);
      await repo.insertAdjustment(tx, {
        id: p.id, tenantId: p.tenantId, assessmentId: p.assessmentId, paymentId: p.paymentId, kind: p.kind, basis: p.basis, reason: p.reason,
        amountMinor: p.amountMinor === null ? null : rule(() => parsePaise(p.amountMinor)),
        requestedBy: msg.actorId, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, ctx, { action: `request_fee_${p.kind}`, resourceType: "court_fee_adjustment", resourceId: p.id });
    });
  });

  register<DecideAdjP>(COMMANDS.decideFeeAdjustment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx: Ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const adj = await repo.getAdjustmentTx(tx, p.tenantId, p.id);
      if (!adj) throw new NonRetryableError(`FEE_NOT_FOUND: adjustment ${p.id}`);
      if (adj.status === p.decision) return; // idempotent re-decision
      // Maker-checker: enforced again in the consumer (defence in depth).
      rule(() => { assertDeciderNotRequester(adj.requestedBy, msg.actorId); assertAdjustmentTransition(adj.status, p.decision); });

      let approvedMinor: bigint | null = null;
      const a = await repo.getAssessmentForUpdateTx(tx, p.tenantId, adj.assessmentId);
      if (!a) throw new NonRetryableError(`FEE_NOT_FOUND: assessment ${adj.assessmentId}`);

      if (p.decision === "approved") {
        if (adj.kind === "refund") {
          const pay = adj.paymentId ? await repo.getPaymentForUpdateTx(tx, p.tenantId, adj.paymentId) : undefined;
          if (!pay || pay.assessmentId !== a.id) throw new NonRetryableError(`FEE_NOT_FOUND: payment ${adj.paymentId}`);
          const amt = adj.amountMinor ?? 0n;
          rule(() => assertRefundable(pay, amt));
          const payRefunded = pay.refundedMinor + amt;
          await versionedUpdate(tx, courtFeePayment, {
            id: pay.id, tenantId: p.tenantId, expectedVersion: pay.version,
            set: { refundedMinor: payRefunded, status: payRefunded === pay.amountMinor ? "refunded" : pay.status, updatedBy: msg.actorId, updatedAt: new Date() },
            entity: "court_fee_payment",
          });
          const money = { ...moneyOf(a), refundedMinor: a.refundedMinor + amt };
          await versionedUpdate(tx, courtFeeAssessment, {
            id: a.id, tenantId: p.tenantId, expectedVersion: a.version,
            set: { refundedMinor: money.refundedMinor, status: deriveStatus(money), updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_fee_assessment",
          });
          approvedMinor = amt;
          await emit(tx, ctx, EVENTS.feeRefunded,
            { assessmentId: a.id, adjustmentId: adj.id, paymentId: pay.id, caseId: a.caseId, basis: adj.basis, approvedMinor: amt, treasuryRef: pay.treasuryRef },
            { action: "refund_fee", resourceType: "court_fee_adjustment", resourceId: adj.id });
        } else {
          const kind = adj.kind as "exemption" | "waiver";
          const { money, appliedMinor } = rule(() => applyReduction(moneyOf(a), kind, adj.amountMinor));
          await versionedUpdate(tx, courtFeeAssessment, {
            id: a.id, tenantId: p.tenantId, expectedVersion: a.version,
            set: {
              exemptionMinor: money.exemptionMinor, waiverMinor: money.waiverMinor, netMinor: netOf(money), status: deriveStatus(money),
              updatedBy: msg.actorId, updatedAt: new Date(),
            }, entity: "court_fee_assessment",
          });
          approvedMinor = appliedMinor;
          await emit(tx, ctx, kind === "exemption" ? EVENTS.feeExempted : EVENTS.feeWaived,
            { assessmentId: a.id, adjustmentId: adj.id, caseId: a.caseId, basis: adj.basis, approvedMinor: appliedMinor, netMinor: netOf(money) },
            { action: `${kind}_fee`, resourceType: "court_fee_adjustment", resourceId: adj.id });
        }
      } else {
        await audit(tx, ctx, { action: `reject_fee_${adj.kind}`, resourceType: "court_fee_adjustment", resourceId: adj.id });
      }
      await versionedUpdate(tx, courtFeeAdjustment, {
        id: adj.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: {
          status: p.decision, approvedMinor, decidedBy: msg.actorId, decidedAt: new Date(),
          decisionRemarks: p.remarks ?? null, updatedBy: msg.actorId, updatedAt: new Date(),
        }, entity: "court_fee_adjustment",
      });
    }));
  });
}
