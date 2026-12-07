import { pino } from "pino";
import type { Queue } from "@civitasone/queue";
import { db, lockForStatusChange } from "../../shared/db.js";
import { sealPii } from "../../shared/pii-crypto.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { writeAudit } from "../../shared/audit.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { invalidateCacheSafely } from "../../shared/infra.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as payments from "./payments.js";
import { registerPaymentConsumer } from "./payment-consumer.js";
import { generateRequestNumber, validateRefundAmount } from "./domain.js";

const log = pino({ name: "refund.requests.consumer" });

function ctxOf(msg: { tenantId: string; actorId: string; correlationId: string }) {
  return { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
}

export function registerRequestConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  registerPaymentConsumer(queue);

  queue.subscribe(COMMANDS.createRequest, async (msg) => {
    const p = msg.payload as {
      id: string;
      tenantId: string;
      applicantName: string;
      applicantPhone: string;
      originalServiceType: string;
      originalTransactionRef: string;
      originalAmountMinor?: string;
      refundAmountMinor: string;
      refundReason: string;
      description?: string;
      documents?: Array<{ docType: string; fileId: string; uploadedAt: string }>;
    };
    let requestNumber = "";
    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        // DEF-15 (authoritative, race-free): lock the original payment row so two concurrent
        // creates for one payment serialise, then re-verify payment/amount/duplicate. The route
        // already gives the caller a synchronous 4xx; this re-check is the real guard.
        const payment = await payments.lockPaymentTx(tx, msg.tenantId, p.originalTransactionRef);
        if (!payment) {
          log.warn({ id: p.id, ref: p.originalTransactionRef }, "refund create ignored: original payment not found");
          return;
        }
        if (!validateRefundAmount(BigInt(p.refundAmountMinor), payment.amountMinor)) {
          log.warn({ id: p.id }, "refund create ignored: refund amount exceeds the original payment");
          return;
        }
        if (await repo.findLiveByOriginalRef(tx, msg.tenantId, p.originalTransactionRef)) {
          log.warn({ id: p.id, ref: p.originalTransactionRef }, "refund create ignored: payment already has a live refund");
          return;
        }
        // V4-C-05: DB sequence drawn inside the txn (was Date.now() % 999999 -> global-UNIQUE collisions).
        requestNumber = generateRequestNumber("ULB", await repo.nextRequestSeq(tx));
        await repo.insertRequest(tx, {
          id: p.id,
          tenantId: msg.tenantId,
          requestNumber,
          status: "requested",
          // DEF-12: commands.ts already sealed these; sealPii is idempotent and fail-closed.
          applicantName: sealPii(p.applicantName),
          applicantPhone: sealPii(p.applicantPhone),
          originalServiceType: p.originalServiceType,
          originalTransactionRef: p.originalTransactionRef,
          // DEF-15: the original amount is the captured payment's, never the caller's.
          originalAmountMinor: payment.amountMinor,
          refundAmountMinor: BigInt(p.refundAmountMinor),
          refundReason: p.refundReason,
          description: p.description ?? null,
          documents: p.documents ?? [],
          currency: "INR",
          createdBy: msg.actorId,
          updatedBy: msg.actorId,
        });
        await enqueue(tx, {
          topic: EVENTS.requestCreated,
          eventType: EVENTS.requestCreated,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            requestId: p.id,
            requestNumber,
            refundAmountMinor: p.refundAmountMinor,
            currency: "INR",
          },
        });
        await writeAudit(tx, ctxOf(msg), {
          action: "request.create",
          resourceType: "refund_request",
          resourceId: p.id,
        });
        // No cache invalidation needed here: `id` is a freshly-minted UUID that
        // could never already be cached (GET /:id on a not-yet-created id 404s,
        // and a 404 is never cached by getOrLoad — see cache.getOrLoad's
        // `fresh !== null` guard before it writes to the store).
      });
    } catch (err) {
      // DEF-15 backstop: the partial unique index refund_requests_one_live_per_original_txn
      // fired (a race the row lock above did not cover). The whole transaction rolled back, so
      // nothing was written; treat as a duplicate no-op rather than a retryable failure.
      const e = err as { code?: string; constraint_name?: string; constraint?: string; cause?: { code?: string; constraint_name?: string; constraint?: string } };
      const code = e.code ?? e.cause?.code;
      const constraint = e.constraint_name ?? e.constraint ?? e.cause?.constraint_name ?? e.cause?.constraint;
      // Only THIS index means "duplicate live refund"; a request_number/PK collision must still surface.
      if (code === "23505" && constraint === "refund_requests_one_live_per_original_txn") {
        log.warn({ id: p.id, ref: p.originalTransactionRef }, "refund create rejected by unique index: payment already has a live refund");
        return;
      }
      throw err;
    }
    log.info({ id: p.id, requestNumber }, "refund request created");
  });

  queue.subscribe(COMMANDS.submitRequest, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    // CACHE-2: no cache call inside the transaction at all any more — see
    // shared/infra.ts's invalidateCacheSafely doc comment for why. `changed`
    // just records whether the write actually happened.
    const changed = await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return false;
      // RACE-1: only a "requested" request can be submitted — see
      // requests/repo.ts's updateStatus doc comment.
      const ok = await repo.updateStatus(tx, p.id, msg.tenantId, "under_review", msg.actorId, ["requested"]);
      if (!ok) {
        log.warn({ id: p.id }, "submit ignored: request is no longer in requested status");
        return false;
      }
      await enqueue(tx, {
        topic: EVENTS.requestSubmitted,
        eventType: EVENTS.requestSubmitted,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { requestId: p.id },
      });
      await writeAudit(tx, ctxOf(msg), {
        action: "request.submit",
        resourceType: "refund_request",
        resourceId: p.id,
      });
      return true;
    });
    if (changed) {
      await invalidateCacheSafely(repo.cacheKey(msg.tenantId, p.id), log);
    }
  });

  queue.subscribe(COMMANDS.withdrawRequest, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    const changed = await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return false;
      // RACE-2: withdraw must be serialized against processing/consumer.ts's
      // approve/reject/return the same way those three are serialized
      // against each other — otherwise withdraw can commit concurrently
      // with e.g. a return that's already past its own checkExpectedLevel
      // read, which is exactly the live-reproduced trace where a genuinely
      // withdrawn request still ended up with a phantom "returned" decision
      // and an incorrectly-superseded real approval on record (closed
      // together with the throw-on-lost-race fix in that file — see
      // shared/db.ts's RaceLost doc comment).
      await lockForStatusChange(tx, p.id);
      // RACE-1: withdraw is only valid from requested or under_review — a
      // racing approve that already moved the request past that (e.g. to
      // "approved") must not be silently overwritten back to "withdrawn".
      // Safe as a plain `return false` here: updateStatus is the only write
      // in this transaction and it's checked immediately, so nothing has
      // been committed yet if it fails.
      const ok = await repo.updateStatus(tx, p.id, msg.tenantId, "withdrawn", msg.actorId, ["requested", "under_review"]);
      if (!ok) {
        log.warn({ id: p.id }, "withdraw ignored: request is no longer in requested/under_review status");
        return false;
      }
      await enqueue(tx, {
        topic: EVENTS.requestWithdrawn,
        eventType: EVENTS.requestWithdrawn,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { requestId: p.id },
      });
      await writeAudit(tx, ctxOf(msg), {
        action: "request.withdraw",
        resourceType: "refund_request",
        resourceId: p.id,
      });
      return true;
    });
    if (changed) {
      await invalidateCacheSafely(repo.cacheKey(msg.tenantId, p.id), log);
    }
  });
}
