import { pino } from "pino";
import type { Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { writeAudit } from "../../shared/audit.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { cache } from "../../shared/infra.js";
import { COMMANDS, EVENTS, SERVICE } from "../../topics.js";
import * as repo from "./repo.js";
import { calculateFeeMinor, generateApplicationNumber } from "./domain.js";
import { emitMunicipalFeeChallan, emitMunicipalNotification } from "../../shared/cross-events.js";
import { MUNICIPAL_EVENT_TYPES, FINANCE_PAYMENT_CONFIRMED, parsePaymentConfirmed } from "@civitasone/events";

/**
 * BUG (found live while writing this module's smoke tests): GET
 * /v1/trade/applications/:id serves `cache.getOrLoad("trade:<tenant>:application:<id>", ...)`
 * (routes.ts), but nothing ever called cache.invalidate*() after a write — every
 * consumer below mutated the row and left the OLD response cached for the full
 * CACHE_TTL (default 60s). Reproduced: create → GET (caches "draft") → submit →
 * scrutiny-initiate → GET again → still "draft" for up to a minute. Fixed by
 * invalidating the "application" cache resource for this tenant right after each
 * write commits (see @civitasone/cache's invalidateResourceAfterCommit — same
 * pattern already used by services/admin-service's F3 consumers).
 *
 * Wave 3 (cross-service wiring, see shared/cross-events.ts): submitApplication
 * is where the licence fee (calculateFeeMinor, computed and stored on the row
 * at create time) actually becomes payable — a citizen submitting a trade
 * application is committing to pay before scrutiny proceeds. That's the one
 * point in this module's lifecycle where a real financial obligation begins,
 * so it's the point a finance.challan.create is raised (feeMinor stays a
 * bigint end-to-end into emitMunicipalFeeChallan — never coerced through a
 * JS number — the same precision discipline PR #1012 already applied to this
 * module's fee inputs). recordFeePayment (below) exists purely to mark that
 * challan paid once the citizen settles it; nothing before this wiring ever
 * actually produced the challan the citizen was meant to pay.
 */

const log = pino({ name: "trade.applications.consumer" });

function ctxOf(msg: { tenantId: string; actorId: string; correlationId: string }) {
  return { tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
}

export function registerApplicationConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);

  queue.subscribe(COMMANDS.createApplication, async (msg) => {
    const p = msg.payload as {
      id: string;
      tenantId: string;
      businessName: string;
      tradeCategory: string;
      subCategory?: string;
      ownerName: string;
      premisesAddress: Record<string, unknown>;
      areaInSqft?: number;
      employeeCount?: number;
      documents?: Array<{ docType: string; fileId: string; uploadedAt: string }>;
    };
    const feeMinor = calculateFeeMinor({
      tradeCategory: p.tradeCategory,
      areaInSqft: p.areaInSqft,
      employeeCount: p.employeeCount,
    });
    let applicationNumber = "";

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // V4-C-04: DB sequence drawn inside the txn (was randomInt -> global-UNIQUE collisions).
      applicationNumber = generateApplicationNumber("ULB", await repo.nextApplicationSeq(tx));
      await repo.insertApplication(tx, {
        id: p.id,
        tenantId: msg.tenantId,
        applicationNumber,
        status: "draft",
        businessName: p.businessName,
        tradeCategory: p.tradeCategory,
        subCategory: p.subCategory ?? null,
        ownerName: p.ownerName,
        premisesAddress: p.premisesAddress as never,
        areaInSqft: p.areaInSqft ?? null,
        employeeCount: p.employeeCount ?? null,
        documents: p.documents ?? [],
        feeMinor,
        feeCurrency: "INR",
        feePaid: false,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.applicationCreated,
        eventType: EVENTS.applicationCreated,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { applicationId: p.id, applicationNumber, businessName: p.businessName, feeMinor: String(feeMinor), feeCurrency: "INR" },
      });
      // DETAIL-02 timeline: the first event — application drafted.
      await repo.insertEvent(tx, {
        tenantId: msg.tenantId, applicationId: p.id, action: "create",
        fromStatus: null, toStatus: "draft", actorId: msg.actorId,
      });
      await writeAudit(tx, ctxOf(msg), { action: "application.create", resourceType: "trade_application", resourceId: p.id });
    });
    log.info({ id: p.id, applicationNumber }, "trade application created");
  });

  queue.subscribe(COMMANDS.submitApplication, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    // Read before the tx (same pattern as lifecycle/consumer.ts's
    // decideRenewal): the fee challan and the citizen notification both need
    // the row's fee/owner details, which the write below never returns.
    const application = await repo.findById(p.id, msg.tenantId);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ok = await repo.updateStatus(tx, p.id, msg.tenantId, "submitted", msg.actorId);
      if (!ok) return;
      await repo.insertEvent(tx, {
        tenantId: msg.tenantId, applicationId: p.id, action: "submit",
        fromStatus: application?.status ?? null, toStatus: "submitted", actorId: msg.actorId,
      });
      await cache.invalidateResourceAfterCommit(tx, msg.tenantId, "application");
      await enqueue(tx, { topic: EVENTS.applicationSubmitted, eventType: EVENTS.applicationSubmitted, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { applicationId: p.id } });
      if (application && application.feeMinor && application.feeMinor > 0n) {
        await emitMunicipalFeeChallan(tx, ctxOf(msg), {
          sourceRef: p.id,
          depositor: application.businessName,
          amountMinor: application.feeMinor,
        });
      }
      await emitMunicipalNotification(tx, ctxOf(msg), {
        eventType: MUNICIPAL_EVENT_TYPES.applicationSubmitted,
        recipient: application?.businessName ?? "Applicant",
        ...(application?.createdBy ? { recipientId: application.createdBy } : {}),
        variables: { applicationId: p.id, applicationNumber: application?.applicationNumber ?? "", serviceName: "trade" },
      });
      await writeAudit(tx, ctxOf(msg), { action: "application.submit", resourceType: "trade_application", resourceId: p.id });
    });
  });

  queue.subscribe(COMMANDS.withdrawApplication, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    const prior = await repo.findById(p.id, msg.tenantId);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ok = await repo.updateStatus(tx, p.id, msg.tenantId, "withdrawn", msg.actorId);
      if (!ok) return;
      await repo.insertEvent(tx, {
        tenantId: msg.tenantId, applicationId: p.id, action: "withdraw",
        fromStatus: prior?.status ?? null, toStatus: "withdrawn", actorId: msg.actorId,
      });
      await cache.invalidateResourceAfterCommit(tx, msg.tenantId, "application");
      await enqueue(tx, { topic: EVENTS.applicationWithdrawn, eventType: EVENTS.applicationWithdrawn, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { applicationId: p.id } });
      await writeAudit(tx, ctxOf(msg), { action: "application.withdraw", resourceType: "trade_application", resourceId: p.id });
    });
  });

  // DEF-02: a typed reference is only a CLAIM. It moves the fee to
  // `pending_confirmation`; it never marks it paid.
  queue.subscribe(COMMANDS.recordFeePayment, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; transactionId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ok = await repo.claimFeePayment(tx, p.id, msg.tenantId, p.transactionId, msg.actorId);
      if (!ok) return;
      await repo.insertEvent(tx, {
        tenantId: msg.tenantId, applicationId: p.id, action: "fee_payment_claimed",
        fromStatus: null, toStatus: "fee_pending_confirmation", note: `claimed-ref:${p.transactionId}`, actorId: msg.actorId,
      });
      await cache.invalidateResourceAfterCommit(tx, msg.tenantId, "application");
      await writeAudit(tx, ctxOf(msg), { action: "application.fee_payment_claimed", resourceType: "trade_application", resourceId: p.id });
    });
  });

  // DEF-02: the ONLY path to fee_paid = true - finance confirms money was
  // received (challan matched to a bank-statement credit).
  queue.subscribe(FINANCE_PAYMENT_CONFIRMED, async (msg) => {
    const p = parsePaymentConfirmed(msg.payload);
    // Malformed, wrong-service or cross-tenant payloads are ignored (fail closed).
    if (!p || p.sourceService !== SERVICE || p.tenantId !== msg.tenantId) return;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const confirmedRef = p.bankReference || p.challanNo || p.challanId;
      const result = await repo.confirmFeePayment(tx, p.sourceRef, msg.tenantId, BigInt(p.amountMinor), confirmedRef, msg.actorId);
      if (result === "amount_mismatch") {
        await writeAudit(tx, ctxOf(msg), { action: "application.fee_confirmation_amount_mismatch", resourceType: "trade_application", resourceId: p.sourceRef });
        return;
      }
      if (result !== "confirmed") return;
      await repo.insertEvent(tx, {
        tenantId: msg.tenantId, applicationId: p.sourceRef, action: "fee_payment",
        fromStatus: null, toStatus: "fee_paid", note: `confirmed:${confirmedRef}`, actorId: msg.actorId,
      });
      await cache.invalidateResourceAfterCommit(tx, msg.tenantId, "application");
      await enqueue(tx, { topic: EVENTS.feePaymentRecorded, eventType: EVENTS.feePaymentRecorded, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { applicationId: p.sourceRef, transactionId: confirmedRef, challanId: p.challanId } });
      await writeAudit(tx, ctxOf(msg), { action: "application.fee_payment", resourceType: "trade_application", resourceId: p.sourceRef });
    });
  });
}
