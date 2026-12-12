/**
 * Revenue & Billing → Finance integration consumer.
 *
 * Closes B7: revenue.receipt.captured and billing.invoice.issued/paid events
 * were previously published but had no finance-service subscriber, so revenue
 * collections and SaaS billing never posted to the General Ledger.
 *
 * Each handler follows the standard pattern:
 *   markProcessed → build balanced journal lines → publish journalPost command → audit.
 */
import type { Queue, CommandEnvelope } from "@civitasone/queue";
import { NonRetryableError } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { deterministicId } from "../gl/spine.js";
import { invoicePaidAmountMinor } from "./payload.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, CONSUMED_EVENTS } from "../../topics.js";
import { pino } from "pino";
import { todayIST } from "../../shared/ist-date.js";
import { loadSettingsTx } from "../approvals/repo.js";
import { applyReceiptTx } from "../revenue-gl/receivable-ledger.js";
import { receiptLines } from "../revenue-gl/posting.js";

const AUDIT_TOPIC = "audit.event.record";
const log = pino({ name: "finance:revenue-billing-consumer" });

// Default account codes (configurable via env for tenant-specific CoA mapping)
const REVENUE_CASH = process.env.FINANCE_REVENUE_CASH_CODE ?? "1100";
const REVENUE_INCOME = process.env.FINANCE_REVENUE_INCOME_CODE ?? "4001";
// A refund reverses revenue: it debits a CONTRA-REVENUE head (4090, an income-side account carrying a debit balance),
// not an expense. It defaulted to 5200, which the fixed-asset register reads as impairment (UAT b10 review of F91).
const REVENUE_REFUND_EXPENSE = process.env.FINANCE_REVENUE_REFUND_CODE ?? "4090";
const BILLING_RECEIVABLE = process.env.FINANCE_BILLING_RECEIVABLE_CODE ?? "1300";
const BILLING_REVENUE = process.env.FINANCE_BILLING_REVENUE_CODE ?? "4010";
const BILLING_CASH = process.env.FINANCE_BILLING_CASH_CODE ?? "1100";

export function registerRevenueBillingConsumers(queue: Queue): void {
  /**
   * revenue.receipt.captured → post collections journal (Dr Cash, Cr Revenue Income).
   */
  queue.subscribe(CONSUMED_EVENTS.revenueReceiptCaptured, async (msg: CommandEnvelope) => {
    const p = msg.payload as {
      receiptId: string;
      assesseeId?: string;
      demandId?: string;
      headId?: string;
      amountMinor: string | number;
      currency?: string;
      receiptDate?: string;
    };
    const amount = BigInt(p.amountMinor);
    // Deterministic journal id keyed off the source document (like the GL spine): a replayed event, even under a new
    // messageId, hits the journal PK and posts once. randomUUID() made such a replay double-post.
    const journalId = deterministicId(`revenue_receipt:${p.receiptId}`);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // DEF-25: on an accrual tenant the part of the receipt that settles receivable finance actually ACCRUED (the demand
      // has a gl.finance_ar_ledger row) credits 1300; anything else (cash basis, a demand raised before accrual posting
      // began, a basis switch) keeps crediting income, so revenue is neither double-counted nor left unrecognised. A
      // receipt naming a demand clears that demand; one naming only the assessee (BBPS pays across all demands) clears
      // the assessee's accrued demands oldest-first.
      const accrual = (p.demandId || p.assesseeId)
        ? (await loadSettingsTx(tx as unknown as Parameters<typeof loadSettingsTx>[0], msg.tenantId)).accountingBasis === "accrual"
        : false;
      // A receipt that names a demand finance has no accrual row for YET (revenue.demand.raised travels on another topic and
      // can lose the race) is parked: it credits 1300, never income, and the accrual nets it when it lands -- otherwise the
      // accrual would count the same revenue a second time and leave the receivable open forever. Replays under a new
      // messageId are keyed on receiptId and clear nothing twice.
      const applied = accrual
        ? await applyReceiptTx(tx as unknown as Parameters<typeof applyReceiptTx>[0], msg.tenantId, { receiptId: p.receiptId, amount, demandId: p.demandId, assesseeId: p.assesseeId })
        : { cleared: 0n, parked: 0n };
      const cleared = applied.cleared + applied.parked;
      const lines = receiptLines(amount, cleared, p.headId ?? REVENUE_INCOME, p.receiptId).map((l) => ({
        accountCode: l.accountCode, debitMinor: BigInt(l.debitMinor).toString(), creditMinor: BigInt(l.creditMinor).toString(), narration: l.narration,
      }));

      await enqueue(tx, {
        topic: COMMANDS.journalPost,
        eventType: COMMANDS.journalPost,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          id: journalId,
          tenantId: msg.tenantId,
          voucherNo: `RCV/${p.receiptId.slice(0, 8).toUpperCase()}`,
          type: "revenue_receipt",
          postingDate: p.receiptDate ?? todayIST(),
          lines,
        },
      });

      await audit(tx, msg, "revenue_receipt_posted", "revenue_receipt", p.receiptId);
      log.info({ receiptId: p.receiptId, amountMinor: amount.toString(), tenantId: msg.tenantId }, "revenue receipt posted to GL");
    });
  });

  /**
   * revenue.refund.processed → post refund journal (Dr Refund Expense, Cr Cash).
   */
  queue.subscribe(CONSUMED_EVENTS.revenueRefundProcessed, async (msg: CommandEnvelope) => {
    const p = msg.payload as {
      refundId: string;
      receiptId?: string;
      amountMinor: string | number;
      currency?: string;
      processedDate?: string;
    };
    const amount = BigInt(p.amountMinor);
    const journalId = deterministicId(`revenue_refund:${p.refundId}`);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      await enqueue(tx, {
        topic: COMMANDS.journalPost,
        eventType: COMMANDS.journalPost,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          id: journalId,
          tenantId: msg.tenantId,
          voucherNo: `RFD/${p.refundId.slice(0, 8).toUpperCase()}`,
          type: "revenue_refund",
          postingDate: p.processedDate ?? todayIST(),
          lines: [
            { accountCode: REVENUE_REFUND_EXPENSE, debitMinor: amount.toString(), creditMinor: "0", narration: `Revenue refund ${p.refundId}` },
            { accountCode: REVENUE_CASH, debitMinor: "0", creditMinor: amount.toString(), narration: `Cash refunded ${p.refundId}` },
          ],
        },
      });

      await audit(tx, msg, "revenue_refund_posted", "revenue_refund", p.refundId);
      log.info({ refundId: p.refundId, amountMinor: amount.toString(), tenantId: msg.tenantId }, "revenue refund posted to GL");
    });
  });

  /**
   * billing.invoice.issued → recognize SaaS revenue (Dr Receivable, Cr Revenue).
   */
  queue.subscribe(CONSUMED_EVENTS.billingInvoiceIssued, async (msg: CommandEnvelope) => {
    const p = msg.payload as {
      invoiceId: string;
      subscriptionId?: string;
      totalMinor: string | number;
      currency?: string;
      issuedDate?: string;
    };
    const amount = BigInt(p.totalMinor);
    const journalId = deterministicId(`billing_invoice_issued:${p.invoiceId}`);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      await enqueue(tx, {
        topic: COMMANDS.journalPost,
        eventType: COMMANDS.journalPost,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          id: journalId,
          tenantId: msg.tenantId,
          voucherNo: `INV/${p.invoiceId.slice(0, 8).toUpperCase()}`,
          type: "billing_revenue_recognition",
          postingDate: p.issuedDate ?? todayIST(),
          lines: [
            { accountCode: BILLING_RECEIVABLE, debitMinor: amount.toString(), creditMinor: "0", narration: `Invoice receivable ${p.invoiceId}` },
            { accountCode: BILLING_REVENUE, debitMinor: "0", creditMinor: amount.toString(), narration: `SaaS revenue ${p.invoiceId}` },
          ],
        },
      });

      await enqueue(tx, {
        topic: COMMANDS.arLedgerSync, eventType: COMMANDS.arLedgerSync,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { event: "issued", invoiceId: p.invoiceId, totalMinor: amount.toString(), date: p.issuedDate ?? todayIST() },
      });
      await audit(tx, msg, "billing_invoice_recognized", "billing_invoice", p.invoiceId);
      log.info({ invoiceId: p.invoiceId, amountMinor: amount.toString(), tenantId: msg.tenantId }, "billing invoice recognized in GL");
    });
  });

  /**
   * billing.invoice.paid → post cash receipt (Dr Cash, Cr Receivable).
   */
  queue.subscribe(CONSUMED_EVENTS.billingInvoicePaid, async (msg: CommandEnvelope) => {
    const p = msg.payload as {
      invoiceId: string;
      totalMinor?: string | number;
      paidMinor?: string | number;
      currency?: string;
      paidDate?: string;
    };
    // F92: billing sends totalMinor (the contract); paidMinor is still read for anything queued under the old reading.
    const amount = invoicePaidAmountMinor(p);
    if (amount === null) {
      throw new NonRetryableError(`BILLING_INVOICE_PAID_NO_AMOUNT: billing.invoice.paid for invoice ${String(p.invoiceId)} carries no totalMinor`);
    }
    const journalId = deterministicId(`billing_invoice_paid:${p.invoiceId}`);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      await enqueue(tx, {
        topic: COMMANDS.journalPost,
        eventType: COMMANDS.journalPost,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          id: journalId,
          tenantId: msg.tenantId,
          voucherNo: `RCPT/${p.invoiceId.slice(0, 8).toUpperCase()}`,
          type: "billing_cash_receipt",
          postingDate: p.paidDate ?? todayIST(),
          lines: [
            { accountCode: BILLING_CASH, debitMinor: amount.toString(), creditMinor: "0", narration: `Payment received ${p.invoiceId}` },
            { accountCode: BILLING_RECEIVABLE, debitMinor: "0", creditMinor: amount.toString(), narration: `Receivable cleared ${p.invoiceId}` },
          ],
        },
      });

      await enqueue(tx, {
        topic: COMMANDS.arLedgerSync, eventType: COMMANDS.arLedgerSync,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { event: "paid", invoiceId: p.invoiceId, totalMinor: amount.toString(), date: p.paidDate ?? todayIST() },
      });
      await audit(tx, msg, "billing_payment_received", "billing_invoice", p.invoiceId);
      log.info({ invoiceId: p.invoiceId, paidMinor: amount.toString(), tenantId: msg.tenantId }, "billing payment posted to GL");
    });
  });
}

async function audit(
  tx: Parameters<typeof markProcessed>[0],
  msg: { tenantId: string; actorId: string; correlationId: string },
  action: string, resourceType: string, resourceId: string,
): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "finance", action, resourceType, resourceId, outcome: "success" },
  });
}
