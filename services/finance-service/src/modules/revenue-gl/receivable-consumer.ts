/**
 * DEF-25 -- municipal demand / adjustment / write-off / waiver -> GL (accrual receivables).
 *
 * revenue-service raises demands and later writes off or waives part of them, but finance only ever saw the receipt, so
 * the ledger never carried the receivable. On an ACCRUAL tenant (gl.finance_settings.accounting_basis) this books:
 *
 *   revenue.demand.raised       Dr Receivable (1300)        / Cr Revenue income (4001)
 *   revenue.write_off.applied   Dr Contra-revenue (4090)    / Cr Receivable (1300)
 *   revenue.waiver.applied      Dr Contra-revenue (4090)    / Cr Receivable (1300)
 *   revenue.adjustment.applied  no journal: it moves a balance between two demands of one assessee, so the receivable
 *                               control account is unchanged. Recorded in the audit trail as a GL-neutral transfer.
 *
 * A CASH-basis tenant (the government default) books revenue on receipt only: its demand/write-off/waiver are recorded as
 * a memorandum in the audit trail and never touch the ledger. The matching receipt posting (revenue-billing/consumer.ts)
 * credits the receivable instead of income for a demand-backed receipt on an accrual tenant, so revenue is not counted twice.
 *
 * Idempotent: markProcessed + a deterministic journal id per source document (demand / write-off / waiver id).
 */
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { enqueueSpineJournal } from "../gl/spine.js";
import { positiveMinor, receivableLines } from "./posting.js";
import { loadSettingsTx } from "../approvals/repo.js";
import { openAccruedDemandTx, clearAccruedTx, moveAccruedTx } from "./receivable-ledger.js";
import { todayIST } from "../../shared/ist-date.js";

const AUDIT_TOPIC = "audit.event.record";

type Tx = Parameters<typeof enqueue>[0];

async function memo(tx: Tx, msg: { tenantId: string; actorId: string; correlationId: string }, action: string, resourceType: string, resourceId: string, detail: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "finance", action, resourceType, resourceId, outcome: "success", ...detail },
  });
}

export function registerRevenueReceivableConsumers(queue: Queue): void {
  const post = (
    topic: string, kind: "demand" | "write_off" | "waiver", resourceType: string,
    idOf: (p: Record<string, unknown>) => unknown, label: string,
  ): void => {
    queue.subscribe(topic, async (msg) => {
      const p = msg.payload as Record<string, unknown>;
      const id = typeof idOf(p) === "string" ? (idOf(p) as string).trim() : "";
      const amount = positiveMinor(kind === "demand" ? p.netMinor : p.amountMinor);
      if (!id || amount === null) {
        // A demand that nets to zero (fully rebated) is legitimately nothing to book; anything else is malformed.
        if (id && kind === "demand" && (p.netMinor === "0" || p.netMinor === 0)) return;
        throw new NonRetryableError(`MALFORMED_REVENUE_EVENT: ${topic} needs ${resourceType} id and a positive amount`);
      }
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const basis = (await loadSettingsTx(tx as unknown as Parameters<typeof loadSettingsTx>[0], msg.tenantId)).accountingBasis;
        if (basis !== "accrual") {
          await memo(tx, msg, `revenue_${kind}_memorandum`, resourceType, id, { basis, amountMinor: amount.toString(), reason: "cash_basis_memorandum" });
          return;
        }
        const execTx = tx as unknown as Parameters<typeof openAccruedDemandTx>[0];
        let postable = amount;
        if (kind === "demand") {
          const assesseeId = typeof p.assesseeId === "string" ? p.assesseeId : "";
          if (!assesseeId) throw new NonRetryableError("MALFORMED_REVENUE_EVENT: revenue.demand.raised needs assesseeId");
          // A receipt that beat this accrual was parked (Dr cash / Cr 1300 already booked); opening the demand nets it.
          const netted = await openAccruedDemandTx(execTx, msg.tenantId, { demandId: id, assesseeId, amount, date: todayIST() });
          if (netted > 0n) await memo(tx, msg, "revenue_demand_netted_parked_receipt", resourceType, id, { amountMinor: netted.toString(), reason: "receipt arrived before the demand accrual" });
        } else {
          // Release only what was accrued: a demand raised before this shipped (or on the cash basis) has no accrued
          // receivable, so there is nothing to release -- booking Cr 1300 would leave a permanent negative balance.
          const demandId = typeof p.demandId === "string" ? p.demandId : undefined;
          const assesseeId = typeof p.assesseeId === "string" ? p.assesseeId : undefined;
          postable = await clearAccruedTx(execTx, msg.tenantId, { amount, demandId, assesseeId, doc: { type: kind, id } });
          if (postable < amount) {
            await memo(tx, msg, `revenue_${kind}_unaccrued_remainder`, resourceType, id, {
              amountMinor: (amount - postable).toString(), reason: "demand was never accrued in the ledger; nothing to release",
            });
          }
          if (postable === 0n) return;
        }
        await enqueueSpineJournal(tx, {
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          sourceKey: `revenue_${kind}:${id}`,
          type: "journal",
          postingDate: todayIST(),
          lines: receivableLines(kind, postable, `${label} ${id.slice(0, 8)}`),
        });
        await memo(tx, msg, `revenue_${kind}_gl_enqueue`, resourceType, id, { amountMinor: postable.toString() });
      });
      await cache.invalidateResource(msg.tenantId, "journals");
    });
  };

  post(CONSUMED_EVENTS.revenueDemandRaised, "demand", "demand", (p) => p.demandId, "Demand raised");
  post(CONSUMED_EVENTS.revenueWriteOffApplied, "write_off", "write_off", (p) => p.writeOffId, "Write-off");
  post(CONSUMED_EVENTS.revenueWaiverApplied, "waiver", "waiver", (p) => p.waiverId, "Waiver");

  queue.subscribe(CONSUMED_EVENTS.revenueAdjustmentApplied, async (msg) => {
    const p = msg.payload as { adjustmentId?: unknown; fromDemandId?: unknown; toDemandId?: unknown; amountMinor?: unknown };
    const id = typeof p.adjustmentId === "string" ? p.adjustmentId : "";
    if (!id) throw new NonRetryableError("MALFORMED_REVENUE_EVENT: revenue.adjustment.applied needs adjustmentId");
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // Receivable control is unchanged by a transfer between two demands: nothing to journal, but the accrued sub-ledger
      // follows the move (when both demands were accrued) and the movement is traceable.
      const amt = positiveMinor(p.amountMinor);
      const basis = (await loadSettingsTx(tx as unknown as Parameters<typeof loadSettingsTx>[0], msg.tenantId)).accountingBasis;
      if (basis === "accrual" && amt !== null && typeof p.fromDemandId === "string" && typeof p.toDemandId === "string") {
        await moveAccruedTx(tx as unknown as Parameters<typeof moveAccruedTx>[0], msg.tenantId, { fromDemandId: p.fromDemandId, toDemandId: p.toDemandId, amount: amt });
      }
      await memo(tx, msg, "revenue_adjustment_gl_neutral", "adjustment", id, {
        fromDemandId: p.fromDemandId ?? null, toDemandId: p.toDemandId ?? null, amountMinor: String(p.amountMinor ?? ""),
        reason: "inter-demand transfer; receivable control account unchanged",
      });
    });
  });
}
