import type { Queue } from "@civitasone/queue";
import { eq, and, isNull, gt } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, SERVICE } from "../../topics.js";
import { bbpsTransactions } from "./schema.js";
import { receipts } from "../collection/schema.js";
import { nextReceiptNoTx } from "../collection/receipt-no.js";
import { dcbEntries } from "../assessment/schema.js";
import { buildFetchBillResponse, validateBbpsPayment, DomainError } from "./domain.js";
import { getDcbOutstandingTx, getOutstandingByAssesseeIdTx } from "./repo.js";

/** Owner decision #7: a fetched bill can be paid for 15 minutes, once. */
const BILL_TOKEN_TTL_MS = 15 * 60 * 1000;

export function registerBbpsConsumers(queue: Queue): void {
  // ── bbpsFetchBill ─────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.bbpsFetchBill, async (msg) => {
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const { assesseeIdentifier } = msg.payload as { assesseeIdentifier: string };

      // Get DCB outstanding for the assessee
      const dcb = await getDcbOutstandingTx(tx, msg.tenantId, assesseeIdentifier);
      if (!dcb) return;

      // Build fetch-bill response (throws DomainError if no outstanding)
      const billDate = new Date().toISOString().slice(0, 10);
      const _response = buildFetchBillResponse(dcb, billDate);

      // Insert bbps_transaction with status: pending. UAT B10-F86: the row id is
      // chosen here so the audit event can name the real resource.
      const fetchTxnId = randomUUID();
      await tx.insert(bbpsTransactions).values({
        id: fetchTxnId,
        tenantId: msg.tenantId,
        bbpsTxnId: `FETCH-${msg.messageId.slice(0, 8)}`,
        assesseeId: dcb.assesseeId,
        amountMinor: dcb.totalOutstandingMinor,
        channel: "bbps",
        status: "pending",
        messageId: msg.messageId,
        requestType: "fetch",
        // Owner decision #7: server-issued, single-use, 15-minute bill token.
        billToken: randomBytes(24).toString("hex"),
        billExpiresAt: new Date(Date.now() + BILL_TOKEN_TTL_MS),
      });

      // Audit
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "fetch_bill", resourceType: "bbps_transaction", resourceId: fetchTxnId, outcome: "success", bbpsTxnId: `FETCH-${msg.messageId.slice(0, 8)}` },
      });
    });
  });

  // ── bbpsPayBill (INITIATION ONLY) ───────────────────────────────────────────
  //
  // DEF-02: this handler no longer books money. A typed/forwarded bbpsTxnId is a
  // CLAIM; it records a `pending` request row and consumes the single-use bill
  // token, nothing else - no receipt, no DCB collection, no
  // revenue.receipt.captured. The money is booked by bbpsConfirmPayment below,
  // and only that command is published by the signature-verified gateway callback.
  queue.subscribe(COMMANDS.bbpsPayBill, async (msg) => {
    const { assesseeIdentifier, amountMinor, bbpsTxnId, channel, billToken } = msg.payload as {
      assesseeIdentifier: string;
      amountMinor: string;
      bbpsTxnId: string;
      channel: string;
      billToken?: string;
    };

    const paymentAmount = BigInt(amountMinor);
    let assesseeId: string | undefined;

    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;

        const dcb = await getDcbOutstandingTx(tx, msg.tenantId, assesseeIdentifier);
        if (!dcb) {
          throw new DomainError("ASSESSEE_NOT_FOUND", "No assessee matches this identifier");
        }
        assesseeId = dcb.assesseeId;

        // Owner decision #7: single-use, 15-minute server-issued bill token,
        // claimed with a guarded UPDATE in this same transaction.
        if (billToken) {
          const claimedBill = await tx
            .update(bbpsTransactions)
            .set({ billConsumedAt: new Date(), updatedAt: new Date() })
            .where(
              and(
                eq(bbpsTransactions.tenantId, msg.tenantId),
                eq(bbpsTransactions.billToken, billToken),
                isNull(bbpsTransactions.billConsumedAt),
                gt(bbpsTransactions.billExpiresAt, new Date()),
              ),
            )
            .returning({ id: bbpsTransactions.id });
          if (claimedBill.length === 0) {
            throw new DomainError("BILL_TOKEN_INVALID", "The bill token is unknown, expired or already used");
          }
        }

        // SEC-001: the amount is bound to the assessee's real outstanding balance.
        validateBbpsPayment(paymentAmount, dcb.totalOutstandingMinor);

        // SEC-001 replay protection: claim (tenant_id, bbps_txn_id) atomically.
        const claimed = await tx.insert(bbpsTransactions).values({
          tenantId: msg.tenantId,
          bbpsTxnId,
          assesseeId: dcb.assesseeId,
          amountMinor: paymentAmount,
          channel,
          status: "pending", // DEF-02: awaiting gateway confirmation, NOT success
          messageId: msg.messageId,
          requestType: "pay",
        }).onConflictDoNothing({
          target: [bbpsTransactions.tenantId, bbpsTransactions.bbpsTxnId],
        }).returning({ id: bbpsTransactions.id });

        const bbpsTransactionId = claimed[0]?.id;
        if (!bbpsTransactionId) {
          await enqueue(tx, {
            topic: "audit.event.record",
            eventType: "audit.event.record",
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: {
              service: SERVICE,
              action: "pay_bill",
              resourceType: "bbps_transaction",
              resourceId: bbpsTxnId,
              outcome: "rejected_duplicate",
              reason: "bbpsTxnId already processed for this tenant (replay)",
            },
          });
          return;
        }

        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "pay_bill_initiated", resourceType: "bbps_transaction", resourceId: bbpsTransactionId, outcome: "pending_confirmation", bbpsTxnId },
        });
      });
    } catch (err) {
      // GAP-REVENUE-BBPS-02: leave a visible `failed` row for the officer.
      const reason = err instanceof DomainError ? err.message : "BBPS payment could not be processed";
      try {
        await db.transaction(async (tx) => {
          await tx
            .insert(bbpsTransactions)
            .values({
              tenantId: msg.tenantId,
              bbpsTxnId,
              assesseeId: assesseeId ?? null,
              amountMinor: paymentAmount,
              channel,
              status: "failed",
              messageId: msg.messageId,
              requestType: "pay",
              failureReason: reason,
            })
            .onConflictDoNothing({ target: [bbpsTransactions.tenantId, bbpsTransactions.bbpsTxnId] });
          await enqueue(tx, {
            topic: "audit.event.record",
            eventType: "audit.event.record",
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: { service: SERVICE, action: "pay_bill", resourceType: "bbps_transaction", resourceId: bbpsTxnId, outcome: "failed", reason },
          });
        });
      } catch {
        // never mask the original failure; the command is retried by the queue.
      }
    }
  });

  // ── bbpsConfirmPayment (gateway-confirmed; the ONLY path that books money) ──
  queue.subscribe(COMMANDS.bbpsConfirmPayment, async (msg) => {
    const { bbpsTxnId, gatewayRef, amountMinor, outcome } = msg.payload as {
      bbpsTxnId: string;
      gatewayRef: string;
      amountMinor: string;
      outcome: "success" | "failed";
    };
    let assesseeId: string | undefined;

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      if (outcome === "failed") {
        await tx.update(bbpsTransactions)
          .set({ status: "failed", gatewayRef, failureReason: "BBPS gateway reported the payment failed", updatedAt: new Date() })
          .where(and(
            eq(bbpsTransactions.tenantId, msg.tenantId),
            eq(bbpsTransactions.bbpsTxnId, bbpsTxnId),
            eq(bbpsTransactions.requestType, "pay"),
            eq(bbpsTransactions.status, "pending"),
          ));
        return;
      }

      // Claim the pending pay row: it must exist, still be pending, and carry
      // EXACTLY the confirmed amount. A callback for an unknown txn, an already
      // settled txn, or a different amount matches nothing and books nothing.
      const confirmed = await tx.update(bbpsTransactions)
        .set({ status: "success", gatewayRef, confirmedAt: new Date(), updatedAt: new Date() })
        .where(and(
          eq(bbpsTransactions.tenantId, msg.tenantId),
          eq(bbpsTransactions.bbpsTxnId, bbpsTxnId),
          eq(bbpsTransactions.requestType, "pay"),
          eq(bbpsTransactions.status, "pending"),
          eq(bbpsTransactions.amountMinor, BigInt(amountMinor)),
        ))
        .returning({ id: bbpsTransactions.id, assesseeId: bbpsTransactions.assesseeId, channel: bbpsTransactions.channel });
      const row = confirmed[0];
      if (!row || !row.assesseeId) {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "confirm_payment", resourceType: "bbps_transaction", resourceId: bbpsTxnId, outcome: "rejected_no_matching_pending_payment" },
        });
        return;
      }
      assesseeId = row.assesseeId;
      const paymentAmount = BigInt(amountMinor);

      // Re-bind to the live outstanding balance (it may have changed since
      // initiation). If money was confirmed but cannot be applied, do NOT throw
      // (that would retry forever): mark the row failed for manual reconciliation.
      const outstanding = await getOutstandingByAssesseeIdTx(tx, msg.tenantId, row.assesseeId);
      try {
        validateBbpsPayment(paymentAmount, outstanding);
      } catch (e) {
        const reason = e instanceof DomainError ? e.message : "confirmed payment could not be applied";
        await tx.update(bbpsTransactions)
          .set({ status: "failed", failureReason: `Gateway-confirmed but not applied (manual reconciliation): ${reason}`, updatedAt: new Date() })
          .where(and(eq(bbpsTransactions.id, row.id), eq(bbpsTransactions.tenantId, msg.tenantId)));
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "confirm_payment", resourceType: "bbps_transaction", resourceId: row.id, outcome: "confirmed_not_applied", reason },
        });
        return;
      }

      const receiptNo = await nextReceiptNoTx(tx, msg.tenantId);
      const receiptRows = await tx.insert(receipts).values({
        tenantId: msg.tenantId,
        assesseeId: row.assesseeId,
        demandId: row.assesseeId, // BBPS pays across all demands
        amountMinor: paymentAmount,
        channel: row.channel,
        reference: gatewayRef,
        receiptNo,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      }).returning({ id: receipts.id });
      const receiptId = receiptRows[0]?.id ?? null;

      await tx.insert(dcbEntries).values({
        tenantId: msg.tenantId,
        assesseeId: row.assesseeId,
        demandId: row.assesseeId,
        entryType: "collection",
        amountMinor: paymentAmount,
        balanceMinor: outstanding - paymentAmount,
        referenceId: receiptId,
        referenceType: "receipt",
        narration: `BBPS payment via ${row.channel} (txn: ${bbpsTxnId}, gateway: ${gatewayRef})`,
        createdBy: msg.actorId,
      });

      if (receiptId) {
        await tx.update(bbpsTransactions)
          .set({ receiptId })
          .where(and(eq(bbpsTransactions.id, row.id), eq(bbpsTransactions.tenantId, msg.tenantId)));
      }

      await enqueue(tx, {
        topic: EVENTS.receiptCaptured,
        eventType: EVENTS.receiptCaptured,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          receiptId: receiptId ?? bbpsTxnId,
          receiptNo,
          assesseeId: row.assesseeId,
          amountMinor,
          channel: row.channel,
          bbpsTxnId,
          gatewayRef,
        },
      });

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "pay_bill", resourceType: "bbps_transaction", resourceId: row.id, outcome: "success", bbpsTxnId, gatewayRef, receiptId },
      });
    });

    if (assesseeId) {
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:dcb:${assesseeId}`);
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:receipts:${assesseeId}`);
    }
  });
}
