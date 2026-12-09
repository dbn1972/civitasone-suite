/**
 * FN-14 — citizen fee receipt → GL journal (payment-confirmed → balanced posting).
 *
 * Consumes `citizen.receipt.issued` emitted by citizen-service/fee-payment when
 * a counter/offline receipt is recorded. Posts Dr Bank / Cr revenue head (HOA
 * from the pack/service definition, or FINANCE_CITIZEN_REVENUE_CODE fallback).
 */
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { captureError } from "@civitasone/observability";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS, EVENTS } from "../../topics.js";
import * as budgetRepo from "../budget/repo.js";
import { enqueueSpineJournal } from "../gl/spine.js";
import type { JournalLine } from "../gl/schema.js";
import { registerRefundGlConsumer } from "./refund-consumer.js";
import { registerRefundPayoutConsumers } from "./refund-payout-consumer.js";
import { registerRevenueReceivableConsumers } from "./receivable-consumer.js";
import { todayIST } from "../../shared/ist-date.js";

const BANK_CODE = process.env.FINANCE_BANK_CODE ?? "1100";
// Citizen fee income has its own INCOME head (4100). It defaulted to 4200, the gain/loss-on-disposal head, which the
// chart and the statements treat as an EXPENSE, so fees showed as negative expense (UAT b10 review of F91).
const DEFAULT_REVENUE_CODE = process.env.FINANCE_CITIZEN_REVENUE_CODE ?? "4100";
const AUDIT_TOPIC = "audit.event.record";

export function registerRevenueGlConsumers(queue: Queue): void {
  registerRefundGlConsumer(queue); // V4-G-09
  registerRefundPayoutConsumers(queue); // DEF-24
  registerRevenueReceivableConsumers(queue); // DEF-25
  queue.subscribe(CONSUMED_EVENTS.citizenReceiptIssued, async (msg) => {
    const p = msg.payload as {
      id: string;
      applicationId: string;
      receiptNo: string;
      amountMinor: string | number;
      currency?: string;
      hoaCode?: string | null;
      serviceKey?: string | null;
    };

    const amount = BigInt(typeof p.amountMinor === "string" ? p.amountMinor : String(p.amountMinor));
    if (amount <= 0n) return;

    const revenueCode = (p.hoaCode?.trim() || DEFAULT_REVENUE_CODE);
    const today = todayIST();
    const journalSourceKey = `citizen_receipt:${p.id}`;

    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;

        const bankHead = await budgetRepo.findHeadByCodeTx(
          tx as Parameters<typeof budgetRepo.findHeadByCodeTx>[0], msg.tenantId, BANK_CODE,
        );
        if (!bankHead) {
          throw new Error(`INVALID_HEAD_CODE: bank head code '${BANK_CODE}' not found in Chart of Accounts`);
        }

        const revenueHead = await budgetRepo.findHeadByCodeTx(
          tx as Parameters<typeof budgetRepo.findHeadByCodeTx>[0], msg.tenantId, revenueCode,
        );
        if (!revenueHead) {
          throw new Error(`INVALID_HEAD_CODE: revenue head code '${revenueCode}' not found in Chart of Accounts`);
        }

        const lines: JournalLine[] = [
          { accountCode: bankHead.id, debitMinor: amount, creditMinor: 0n, narration: `Receipt ${p.receiptNo}` },
          { accountCode: revenueHead.id, debitMinor: 0n, creditMinor: amount, narration: p.serviceKey ? `Fee: ${p.serviceKey}` : "Citizen fee receipt" },
        ];

        await enqueueSpineJournal(tx, {
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          sourceKey: journalSourceKey,
          type: "receipt", // must satisfy finance_journals_type_check (see journal-type.test.ts)
          postingDate: today,
          lines,
        });

        await enqueue(tx, {
          topic: AUDIT_TOPIC,
          eventType: AUDIT_TOPIC,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            service: "finance",
            action: "citizen_receipt_gl_enqueue",
            resourceType: "payment",
            resourceId: p.id,
            outcome: "success",
            receiptNo: p.receiptNo,
          },
        });
      });
      await cache.invalidateResource(msg.tenantId, "journals");
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);
      if (reason.startsWith("INVALID_HEAD_CODE")) {
        // V4-G-08: the fee is already collected and receipted, so an unpostable receipt must never be
        // acked silently. Tell the producer (finance.gl.rejected, now carrying the code), raise an
        // alertable error, then dead-letter. The posting transaction rolled back WITHOUT marking the
        // message processed, so replaying it from the DLQ after the chart of accounts is fixed posts
        // the journal (idempotent on sourceKey citizen_receipt:<id>).
        captureError(err, {
          service: "finance-service", alert: "GL_CITIZEN_RECEIPT_UNPOSTED", topic: CONSUMED_EVENTS.citizenReceiptIssued,
          code: "INVALID_HEAD_CODE", paymentId: p.id, receiptNo: p.receiptNo, tenantId: msg.tenantId,
        });
        await db.transaction(async (tx) => {
          await enqueue(tx, {
            topic: EVENTS.glRejected,
            eventType: EVENTS.glRejected,
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: { paymentId: p.id, receiptNo: p.receiptNo, code: "INVALID_HEAD_CODE", reason },
          });
        });
        throw new NonRetryableError(reason);
      }
      throw err;
    }
  });
}
