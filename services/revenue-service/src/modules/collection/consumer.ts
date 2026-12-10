import { randomUUID } from "node:crypto";
import type { Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, SERVICE } from "../../topics.js";
import { receipts, refunds, adjustments } from "./schema.js";
import { dcbEntries } from "../assessment/schema.js";
import type { Channel } from "./domain.js";
import { validateReceipt, validateRefund, validateAdjustment, assertMakerChecker, requiresGatewayConfirmation, DomainError } from "./domain.js";
import { nextReceiptNoTx } from "./receipt-no.js";
import { bbpsTransactions } from "../bbps/schema.js";
import { getDemandBalanceTx, getMovableForDemandTx } from "./repo.js";
import { eq, and } from "drizzle-orm";

export function registerCollectionConsumers(queue: Queue): void {
  // ── receiptCreate ───────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.receiptCreate, async (msg) => {
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const { assesseeId, demandId, amountMinor, channel, reference, instrumentNo, bankName } =
        msg.payload as {
          assesseeId: string;
          demandId: string;
          amountMinor: string;
          channel: string;
          reference: string;
          instrumentNo?: string;
          bankName?: string;
        };

      const amount = BigInt(amountMinor);

      // GAP-REVENUE-RECEIPTS-01: idempotency on the UTR / reference. A retry
      // after a network timeout arrives as a fresh messageId (so markProcessed
      // does not catch it), but it carries the same reference. If a receipt
      // with this (tenant, reference) already exists, this is a duplicate
      // submission: no-op (no second DCB entry, no second GL event) rather
      // than double-crediting the payment. The DB also enforces this via the
      // partial unique index uq_receipts_tenant_reference (migration 0012).
      if (reference && reference.trim() !== "") {
        const existing = await tx
          .select({ id: receipts.id })
          .from(receipts)
          .where(and(eq(receipts.tenantId, msg.tenantId), eq(receipts.reference, reference)))
          .limit(1);
        if (existing[0]) {
          return; // already recorded this UTR for this tenant
        }
      }

      // Load demand balance
      const balance = await getDemandBalanceTx(tx, msg.tenantId, demandId);

      // Domain validation
      validateReceipt(
        { assesseeId, demandId, amountMinor: amount, channel: channel as Channel },
        balance,
      );

      // MUN-09 / DEF-02: a gateway-backed channel (bbps, online, upi, netbanking,
      // card, or any unknown channel) is NEVER captured from a typed reference.
      // Reuse the DEF-02 mechanism: park a `pending` pay row keyed on the
      // reference as the bbps txn id. bbpsConfirmPayment - published only by the
      // signature-verified gateway callback - is the sole path that then books
      // the receipt, DCB collection and revenue.receipt.captured.
      if (requiresGatewayConfirmation(channel)) {
        const parked = await tx.insert(bbpsTransactions).values({
          tenantId: msg.tenantId,
          bbpsTxnId: reference,
          assesseeId,
          amountMinor: amount,
          channel,
          status: "pending",
          messageId: msg.messageId,
          requestType: "pay",
        }).onConflictDoNothing({
          target: [bbpsTransactions.tenantId, bbpsTransactions.bbpsTxnId],
        }).returning({ id: bbpsTransactions.id });
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            service: SERVICE, action: "create", resourceType: "receipt",
            resourceId: parked[0]?.id ?? reference,
            outcome: parked[0] ? "pending_gateway_confirmation" : "rejected_duplicate_reference",
            channel, demandId,
          },
        });
        return;
      }

      const receiptNo = await nextReceiptNoTx(tx, msg.tenantId);

      // Insert receipt
      const receiptRows = await tx.insert(receipts).values({
        tenantId: msg.tenantId,
        assesseeId,
        demandId,
        amountMinor: amount,
        channel,
        reference,
        receiptNo,
        instrumentNo: instrumentNo ?? null,
        bankName: bankName ?? null,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      }).returning({ id: receipts.id });
      const receiptId = receiptRows[0]?.id ?? reference;

      // Insert DCB entry (type: collection)
      const newBalance = balance - amount;
      await tx.insert(dcbEntries).values({
        tenantId: msg.tenantId,
        assesseeId,
        demandId,
        entryType: "collection",
        amountMinor: amount,
        balanceMinor: newBalance,
        referenceId: receiptId,
        referenceType: "receipt",
        narration: `Receipt collected via ${channel}`,
        createdBy: msg.actorId,
      });

      // Enqueue outbox events (receiptId required by finance GL consumer)
      await enqueue(tx, {
        topic: EVENTS.receiptCaptured,
        eventType: EVENTS.receiptCaptured,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { receiptId, receiptNo, assesseeId, demandId, amountMinor: amountMinor, channel },
      });
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "create", resourceType: "receipt", resourceId: receiptId, outcome: "success", demandId },
      });
    });

    await cache.invalidate(`${SERVICE}:${msg.tenantId}:receipts:${(msg.payload as { assesseeId: string }).assesseeId}`);
    await cache.invalidate(`${SERVICE}:${msg.tenantId}:dcb:${(msg.payload as { assesseeId: string }).assesseeId}`);
  });

  // ── refundCreate ────────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.refundCreate, async (msg) => {
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const { receiptId, reason, amountMinor: requestedAmount } = msg.payload as {
        receiptId: string;
        reason: string;
        amountMinor?: string;
      };

      // Load the original receipt to get its amount
      const receiptRows = await tx
        .select()
        .from(receipts)
        .where(and(eq(receipts.tenantId, msg.tenantId), eq(receipts.id, receiptId)))
        .limit(1);
      const receipt = receiptRows[0];
      if (!receipt) return;

      // GAP-REVENUE-REFUNDS-02: a receipt may have at most one live refund.
      // If a non-rejected refund (pending / approved / processed) already
      // exists for this receipt, a second raise is a duplicate money-out
      // attempt: no-op rather than creating another. (A previously REJECTED
      // refund does not block re-raising.) Server is the real guard; the UI
      // marking is advisory. Race backstop: migration 0014 partial unique index
      // (tenant_id, receipt_id) WHERE status <> 'rejected' — a concurrent loser
      // raises 23505, is retried, and then no-ops here.
      const existingRefunds = await tx
        .select({ status: refunds.status })
        .from(refunds)
        .where(and(eq(refunds.tenantId, msg.tenantId), eq(refunds.receiptId, receiptId)));
      if (existingRefunds.some((r) => r.status !== "rejected")) {
        return; // a live refund already exists for this receipt
      }

      // Domain validation
      // Owner decision #1: optional partial amount, default = full receipt.
      const refundAmount = requestedAmount !== undefined ? BigInt(requestedAmount) : receipt.amountMinor;
      validateRefund(refundAmount, receipt.amountMinor);

      // Insert refund (status: pending, makerUserId: actorId)
      const refundId = randomUUID();
      await tx.insert(refunds).values({
        id: refundId,
        tenantId: msg.tenantId,
        receiptId,
        assesseeId: receipt.assesseeId,
        amountMinor: refundAmount,
        reason,
        status: "pending",
        makerUserId: msg.actorId,
      });

      // Audit
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "create", resourceType: "refund", resourceId: refundId, outcome: "success", receiptId, amountMinor: refundAmount.toString() },
      });
    });
  });

  // ── refundDecide ────────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.refundDecide, async (msg) => {
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const { refundId, approve, reason } = msg.payload as {
        refundId: string;
        approve: boolean;
        reason?: string;
      };

      // Load refund
      const refundRows = await tx
        .select()
        .from(refunds)
        .where(and(eq(refunds.tenantId, msg.tenantId), eq(refunds.id, refundId)))
        .limit(1);
      const refund = refundRows[0];
      if (!refund) return;

      // Only a PENDING refund can be decided. Without this a second decide, or
      // a reject followed by an approve, re-applied the DCB entry (double
      // refund). A decided refund is a no-op here (defence in depth; the route
      // also answers 409 synchronously).
      if (refund.status !== "pending") {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "decide", resourceType: "refund", resourceId: refundId, outcome: "already_decided", refundId },
        });
        return;
      }

      // Maker-checker enforcement
      assertMakerChecker(refund.makerUserId, msg.actorId);

      const newStatus = approve ? "approved" : "rejected";
      // Conditional on status = 'pending' so two concurrent decides cannot both
      // win: the loser updates zero rows and applies nothing.
      const claimed = await tx
        .update(refunds)
        .set({ status: newStatus, checkerUserId: msg.actorId, decidedAt: new Date() })
        .where(and(eq(refunds.id, refundId), eq(refunds.tenantId, msg.tenantId), eq(refunds.status, "pending")))
        .returning({ id: refunds.id });
      if (claimed.length === 0) {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "decide", resourceType: "refund", resourceId: refundId, outcome: "already_decided", refundId },
        });
        return;
      }

      if (approve) {
        // Insert DCB entry (type: refund) — balance increases by refund amount.
        // The entry chains onto the REFUNDED RECEIPT's demand ledger (the refund
        // row carries receiptId, not demandId); it used to be posted against
        // assesseeId, an unrelated pseudo-ledger.
        const receiptRows = await tx
          .select({ demandId: receipts.demandId })
          .from(receipts)
          .where(and(eq(receipts.tenantId, msg.tenantId), eq(receipts.id, refund.receiptId)))
          .limit(1);
        const refundDemandId = receiptRows[0]?.demandId;
        if (!refundDemandId) {
          throw new DomainError("RECEIPT_NOT_FOUND", `Receipt ${refund.receiptId} for refund ${refundId} not found`);
        }
        const balance = await getDemandBalanceTx(tx, msg.tenantId, refundDemandId);
        const newBalance = balance + refund.amountMinor;
        await tx.insert(dcbEntries).values({
          tenantId: msg.tenantId,
          assesseeId: refund.assesseeId,
          demandId: refundDemandId,
          entryType: "refund",
          amountMinor: refund.amountMinor,
          balanceMinor: newBalance,
          referenceId: refundId,
          referenceType: "refund",
          narration: `Refund approved: ${reason ?? refund.reason}`,
          createdBy: msg.actorId,
        });

        await enqueue(tx, {
          topic: EVENTS.refundProcessed,
          eventType: EVENTS.refundProcessed,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { refundId, assesseeId: refund.assesseeId, amountMinor: refund.amountMinor.toString() },
        });
      }

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "decide", resourceType: "refund", resourceId: refundId, outcome: newStatus,
          receiptId: refund.receiptId, amountMinor: refund.amountMinor.toString(),
        },
      });
    });

    const payload = msg.payload as { refundId: string };
    // Invalidate caches
    const refundRows = await db
      .select({ assesseeId: refunds.assesseeId })
      .from(refunds)
      .where(eq(refunds.id, payload.refundId))
      .limit(1);
    const assesseeId = refundRows[0]?.assesseeId;
    if (assesseeId) {
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:receipts:${assesseeId}`);
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:dcb:${assesseeId}`);
    }
  });

  // ── adjustmentCreate (maker step) ────────────────────────────────────────────
  // GAP-REVENUE-ADJUSTMENTS-01: a balance transfer used to debit the source
  // demand and credit the target IMMEDIATELY here, with no pending state and no
  // checker!=maker rule — a single officer could silently move arrears off a
  // defaulter's demand. It now mirrors refundCreate: record a PENDING
  // adjustment with no DCB movement; the transfer is only applied once a
  // DISTINCT checker approves it in adjustmentDecide. Domain validation
  // (positive amount, distinct demands, within source balance) still runs up
  // front so an impossible transfer is rejected before it ever enters the
  // approval queue.
  queue.subscribe(COMMANDS.adjustmentCreate, async (msg) => {
    const { assesseeId, fromDemandId, toDemandId, amountMinor, reason } = msg.payload as {
      assesseeId: string;
      fromDemandId: string;
      toDemandId: string;
      amountMinor: string;
      reason: string;
    };

    const amount = BigInt(amountMinor);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Load from-demand balance and validate up front (positive, distinct
      // demands, within balance) — no row and no DCB entry is written if invalid.
      // Owner decision #5: only principal is movable, capped at the LIVE DCB
      // outstanding less the penalty+interest that stay with the demand.
      const fromState = await getMovableForDemandTx(tx, msg.tenantId, fromDemandId);
      validateAdjustment(
        { assesseeId, fromDemandId, toDemandId, amountMinor: amount, reason },
        fromState.outstanding,
        fromState.movable,
      );

      // Insert the adjustment in PENDING status — NO DCB movement yet.
      const adjustmentRows = await tx.insert(adjustments).values({
        tenantId: msg.tenantId,
        assesseeId,
        fromDemandId,
        toDemandId,
        amountMinor: amount,
        reason,
        status: "pending",
        makerUserId: msg.actorId,
        createdBy: msg.actorId,
      }).returning({ id: adjustments.id });

      // Audit the request (not an application — the balance has not moved).
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "create", resourceType: "adjustment", resourceId: adjustmentRows[0]!.id, outcome: "pending",
          fromDemandId, toDemandId, amountMinor: amount.toString(),
        },
      });
    });

    await cache.invalidate(`${SERVICE}:${msg.tenantId}:adjustments:${assesseeId}`);
  });

  // ── adjustmentDecide (checker step) ──────────────────────────────────────────
  // GAP-REVENUE-ADJUSTMENTS-01: a DISTINCT checker approves or rejects a pending
  // transfer. Only on approve is the balance actually moved (debit source,
  // credit target) and the adjustmentApplied event emitted — the same point the
  // old code applied it, now gated behind assertMakerChecker. The from-balance
  // is RE-READ fresh inside this transaction so an approval reflects the live
  // DCB, not the balance at request time; the domain re-validation blocks an
  // approval that would overdraw the source demand in the meantime.
  queue.subscribe(COMMANDS.adjustmentDecide, async (msg) => {
    const { adjustmentId, approve, reason } = msg.payload as {
      adjustmentId: string;
      approve: boolean;
      reason?: string;
    };

    let assesseeId: string | undefined;

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const adjRows = await tx
        .select()
        .from(adjustments)
        .where(and(eq(adjustments.tenantId, msg.tenantId), eq(adjustments.id, adjustmentId)))
        .limit(1);
      const adjustment = adjRows[0];
      if (!adjustment) return;

      // Only a pending adjustment can be decided — a second decide on an
      // already-approved/rejected row is a no-op (defends against replay and
      // double-apply of the balance transfer).
      if (adjustment.status !== "pending") return;

      // Maker-checker enforcement: the decider must differ from the maker.
      assertMakerChecker(adjustment.makerUserId, msg.actorId);

      assesseeId = adjustment.assesseeId;
      const newStatus = approve ? "approved" : "rejected";

      await tx
        .update(adjustments)
        .set({
          status: newStatus,
          checkerUserId: msg.actorId,
          decidedAt: new Date(),
          decisionReason: reason ?? null,
          updatedAt: new Date(),
        })
        .where(eq(adjustments.id, adjustmentId));

      if (approve) {
        // Re-read the live source balance and re-validate before moving money.
        const fromState = await getMovableForDemandTx(tx, msg.tenantId, adjustment.fromDemandId);
        const fromBalance = fromState.outstanding;
        validateAdjustment(
          {
            assesseeId: adjustment.assesseeId,
            fromDemandId: adjustment.fromDemandId,
            toDemandId: adjustment.toDemandId,
            amountMinor: adjustment.amountMinor,
            reason: adjustment.reason,
          },
          fromBalance,
          fromState.movable,
        );

        // Debit source (reduce balance).
        const newFromBalance = fromBalance - adjustment.amountMinor;
        await tx.insert(dcbEntries).values({
          tenantId: msg.tenantId,
          assesseeId: adjustment.assesseeId,
          demandId: adjustment.fromDemandId,
          entryType: "adjustment",
          amountMinor: adjustment.amountMinor,
          balanceMinor: newFromBalance,
          referenceId: adjustmentId,
          referenceType: "adjustment",
          narration: `Adjustment debit: ${adjustment.reason}`,
          adjustmentDirection: "debit",
          createdBy: msg.actorId,
        });

        // Credit target (increase balance).
        const toBalance = await getDemandBalanceTx(tx, msg.tenantId, adjustment.toDemandId);
        const newToBalance = toBalance + adjustment.amountMinor;
        await tx.insert(dcbEntries).values({
          tenantId: msg.tenantId,
          assesseeId: adjustment.assesseeId,
          demandId: adjustment.toDemandId,
          entryType: "adjustment",
          amountMinor: adjustment.amountMinor,
          balanceMinor: newToBalance,
          referenceId: adjustmentId,
          referenceType: "adjustment",
          narration: `Adjustment credit: ${adjustment.reason}`,
          adjustmentDirection: "credit",
          createdBy: msg.actorId,
        });

        await enqueue(tx, {
          topic: EVENTS.adjustmentApplied,
          eventType: EVENTS.adjustmentApplied,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            adjustmentId,
            assesseeId: adjustment.assesseeId,
            fromDemandId: adjustment.fromDemandId,
            toDemandId: adjustment.toDemandId,
            amountMinor: adjustment.amountMinor.toString(),
            reason: reason ?? adjustment.reason,
          },
        });
      }

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "decide", resourceType: "adjustment", resourceId: adjustmentId,
          outcome: newStatus, reason: reason ?? null,
          // Owner decision #41: the audit trail names the demands the balance moved between.
          fromDemandId: adjustment.fromDemandId, toDemandId: adjustment.toDemandId,
          amountMinor: adjustment.amountMinor.toString(),
        },
      });
    });

    if (assesseeId) {
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:receipts:${assesseeId}`);
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:dcb:${assesseeId}`);
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:adjustments:${assesseeId}`);
    }
  });
}
