/**
 * NACH Return consumer — processes the return file records asynchronously.
 * Inserts records into nach_return_records table, emits events and audit trail.
 */
import type { Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { nachReturnFiles, nachReturnRecords } from "./schema.js";
import { applyNachReturnToTransfers } from "../disbursement-transfers/ledger.js";
import { runLedgerModeTx } from "../ledger-export/mode.js";
import { markSlipsPaidFromSettledTransfersTx, markSlipsUnpaidForEmployeesTx } from "../ledger-export/repo.js";
import { reversalJournalLines, payMonthEndDate } from "../ledger-export/journal.js";
import { findRunByIdForUpdateTx } from "../payroll/repo.js";
import { storeAndAuditJournal } from "../payroll/consumer.js";

const AUDIT_TOPIC = "audit.event.record";

interface NachReturnPayload {
  runId: string;
  /** sha256 of the normalised file content (absent on messages queued before 0053). */
  fileHash?: string;
  /** The issued NACH file this return answers; null when the run has no NACH ledger rows. */
  fileReference?: string | null;
  records: Array<{
    reference: string;
    amountMinor: string;
    statusCode: string;
    reasonCode: string;
    reasonText: string;
  }>;
  summary: { credited: number; returned: number; unmatched: number };
}

export function registerNachReturnConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.nachReturnProcess, async (msg) => {
    const payload = msg.payload as NachReturnPayload;

    await db.transaction(async (tx) => {
      // Idempotency check
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Review D4: the same return file is applied at most once per run, even
      // under a different messageId -- a stale re-upload must never settle a
      // later retry of the same employee.
      if (payload.fileHash) {
        const fresh = await tx.insert(nachReturnFiles).values({
          tenantId: msg.tenantId,
          runId: payload.runId,
          fileHash: payload.fileHash,
          fileReference: payload.fileReference ?? null,
          messageId: msg.messageId,
          createdBy: msg.actorId,
        }).onConflictDoNothing().returning({ id: nachReturnFiles.id });
        if (fresh.length === 0) {
          await enqueue(tx, {
            topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              service: "payroll", action: "nach_return_duplicate_ignored", resourceType: "payroll_run",
              resourceId: payload.runId, outcome: "failure",
              detail: { fileHash: payload.fileHash, fileReference: payload.fileReference ?? null },
            },
          });
          return;
        }
      }

      // Insert each record into nach_return_records
      for (const record of payload.records) {
        await tx.insert(nachReturnRecords).values({
          tenantId: msg.tenantId,
          runId: payload.runId,
          employeeNo: record.reference,
          statusCode: record.statusCode,
          reasonCode: record.reasonCode || null,
          reasonText: record.reasonText || null,
          amountMinor: BigInt(record.amountMinor),
          createdBy: msg.actorId,
        });
      }

      // GAP-PAYROLL-DISBURSEMENT-TRANSFERS: settle the matching NACH rows of
      // the transfer ledger (same transaction as the records + audit below).
      const ledger = await applyNachReturnToTransfers(tx, {
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        runId: payload.runId,
        fileReference: payload.fileReference ?? null,
        records: payload.records.map((r) => ({
          reference: r.reference,
          amountMinor: BigInt(r.amountMinor),
          statusCode: r.statusCode,
          reasonCode: r.reasonCode,
          reasonText: r.reasonText,
        })),
      });

      // M9: a run approved in export-only ledger mode (no finance.payment.made will come) marks a credited NACH line's slip paid.
      // The run's own pinned mode decides, not the tenant's current one.
      if ((await runLedgerModeTx(tx, payload.runId)) === "export") {
        const paid = await markSlipsPaidFromSettledTransfersTx(tx, { tenantId: msg.tenantId, actorId: msg.actorId, runId: payload.runId });
        if (paid.length > 0) {
          await enqueue(tx, {
            topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              service: "payroll", action: "slips_marked_paid", resourceType: "payroll_run", resourceId: payload.runId, outcome: "success",
              detail: { source: "nach_return", fileReference: payload.fileReference ?? null, slipsMarkedPaid: paid.length, slipIds: paid.slice(0, 200) },
            },
          });
        }
      }

      // UAT: a payment the bank returned / failed did not land, yet the run's settlement journal (Dr net payable / Cr bank for the
      // whole net) and the slip's 'paid' stay as they were. Reverse the settlement for the returned money (Dr bank / Cr net payable),
      // and move the affected slips out of 'paid' (back to approved: payment outstanding) until a re-issue is credited.
      // Gate on the run being disbursed: the settlement journal is only posted at disburse, so a return against a run that
      // has not been disbursed has nothing to reverse. Park it for review instead of posting an orphan reversal.
      const returnRun = ledger.returnedLines.length > 0 ? await findRunByIdForUpdateTx(tx, payload.runId, msg.tenantId) : null;
      if (ledger.returnedLines.length > 0 && returnRun?.status !== "disbursed") {
        await enqueue(tx, {
          topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "payroll", action: "settlement_reversal_skipped_run_not_disbursed", resourceType: "payroll_run", resourceId: payload.runId, outcome: "failure",
            detail: { runStatus: returnRun?.status ?? null, returnedLines: ledger.returnedLines.length, fileReference: payload.fileReference ?? null, requiresReview: true },
          },
        });
      } else if (ledger.returnedLines.length > 0) {
        const returnedMinor = ledger.returnedLines.reduce((a, l) => a + BigInt(l.amountMinor), 0n);
        const employeeIds = [...new Set(ledger.returnedLines.map((l) => l.employeeId))];
        const unpaid = await markSlipsUnpaidForEmployeesTx(tx, { tenantId: msg.tenantId, runId: payload.runId, actorId: msg.actorId, employeeIds });
        const run = returnRun;
        if (run) {
          const lines = reversalJournalLines(returnedMinor);
          const postingDate = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
          const suffix = (payload.fileHash ?? msg.messageId).replace(/-/g, "");
          if ((await runLedgerModeTx(tx, payload.runId)) === "export") {
            await storeAndAuditJournal(tx, msg, { runId: payload.runId, month: run.month, stage: "reversal", postingDate, lines, voucherSuffix: suffix });
          } else {
            // Finance path: finance-service posts the settlement from payroll.run.disbursed, so it reverses from this event.
            await enqueue(tx, {
              topic: EVENTS.settlementReversed, eventType: EVENTS.settlementReversed,
              tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: {
                runId: payload.runId, month: run.month, postingDate, periodEnd: payMonthEndDate(run.month),
                returnedMinor: returnedMinor.toString(), fileReference: payload.fileReference ?? null,
                reversalKey: `${payload.runId}:${suffix}`,
                lines: lines.map((l) => ({ accountCode: l.accountCode, debitMinor: l.debitMinor.toString(), creditMinor: l.creditMinor.toString(), narration: l.narration })),
              },
            });
          }
        }
        await enqueue(tx, {
          topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "payroll", action: "settlement_reversed_for_returned_payments", resourceType: "payroll_run", resourceId: payload.runId, outcome: "success",
            detail: { returnedMinor: returnedMinor.toString(), returnedLines: ledger.returnedLines.length, slipsMovedOutOfPaid: unpaid.length, fileReference: payload.fileReference ?? null, requiresReview: true },
          },
        });
      }

      // Emit nach_return.processed event
      await enqueue(tx, {
        topic: EVENTS.nachReturnProcessed,
        eventType: EVENTS.nachReturnProcessed,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          runId: payload.runId,
          credited: payload.summary.credited,
          returned: payload.summary.returned,
          unmatched: payload.summary.unmatched,
          totalRecords: payload.records.length,
        },
      });

      // Emit audit event (no PII — only counts and amounts)
      await enqueue(tx, {
        topic: AUDIT_TOPIC,
        eventType: AUDIT_TOPIC,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: "payroll",
          action: "nach_return_processed",
          resourceType: "payroll_run",
          resourceId: payload.runId,
          outcome: "success",
          detail: {
            credited: payload.summary.credited,
            returned: payload.summary.returned,
            unmatched: payload.summary.unmatched,
            totalRecords: payload.records.length,
            fileReference: payload.fileReference ?? null,
            ledger: { ...ledger, reversals: ledger.reversals.length, duplicateCredits: ledger.duplicateCredits.length },
          },
        },
      });

      // The bank credited an attempt that already has a newer one (e.g. after
      // a full re-issue): the employee may have been paid twice.
      for (const dc of ledger.duplicateCredits) {
        await enqueue(tx, {
          topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "payroll", action: "disbursement_transfer_duplicate_credit_detected",
            resourceType: "disbursement_transfer", resourceId: dc.transferId, outcome: "success",
            detail: {
              runId: payload.runId, transferId: dc.transferId, childTransferId: dc.childTransferId,
              fileReference: dc.fileReference, amountMinor: dc.amountMinor, requiresReview: true,
            },
          },
        });
      }

      // A credit the bank now reports as returned/failed: money we recorded
      // as paid did not land. Each one gets its own audit row for review.
      for (const rv of ledger.reversals) {
        await enqueue(tx, {
          topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "payroll", action: "disbursement_transfer_settlement_reversed",
            resourceType: "disbursement_transfer", resourceId: rv.transferId, outcome: "success",
            detail: {
              runId: payload.runId, fileReference: payload.fileReference ?? null,
              fromStatus: rv.fromStatus, toStatus: rv.toStatus, reasonCode: rv.reasonCode,
              amountMinor: rv.amountMinor, requiresReview: true,
            },
          },
        });
      }
    });
  });
}
