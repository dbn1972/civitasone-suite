import { randomUUID } from "node:crypto";
import type { Queue, CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed, stableUuid } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, CONSUMED } from "../../topics.js";
import * as repo from "./repo.js";
import * as receiptRepo from "../receipt/repo.js";
import { weightedAvgRate, voucherTypeForEntry } from "./domain.js";
import { physicalVerifications, type EntryItemInsert } from "./schema.js";
import { and, eq } from "drizzle-orm";
import type { LedgerInsert } from "../ledger/schema.js";
import { isInventoryLedger } from "../../shared/ledger-source.js";

const AUDIT_TOPIC = "audit.event.record";
const GL_TOPIC    = "finance.gl.post";

type EnqueueTx = Parameters<typeof enqueue>[0];

export function registerEntryConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.entryCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string;
      entryType: "receipt" | "issue" | "transfer" | "adjustment";
      refDoc?: string; refNo?: string; postingDate: string;
      fromWarehouseId?: string; toWarehouseId?: string; notes?: string; reason?: string;
      items: Array<{ itemId: string; qty: number; rateMinor: number; currency?: string }>;
    };

    const warehouseId = p.toWarehouseId ?? p.fromWarehouseId ?? "00000000-0000-4000-8000-000000000000";

    // Validate stock for issue/transfer_out — use FIFO lock inside transaction
    const needsStockCheck = p.entryType === "issue" || p.entryType === "transfer";

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      if (needsStockCheck) {
        const srcWarehouse = p.fromWarehouseId ?? warehouseId;
        for (const item of p.items) {
          const available = await receiptRepo.lockAvailableQty(tx, p.tenantId, item.itemId, srcWarehouse);
          if (available < item.qty) {
            throw new Error(`INSUFFICIENT_STOCK: Only ${available} units available, ${item.qty} requested.`);
          }
        }
      }

      await repo.insertEntry(tx, {
        id: p.id, tenantId: p.tenantId, entryType: p.entryType,
        refDoc: p.refDoc ?? null, refNo: p.refNo ?? null,
        postingDate: p.postingDate,
        fromWarehouseId: p.fromWarehouseId ?? null, toWarehouseId: p.toWarehouseId ?? null,
        notes: p.notes ?? null, reason: p.reason ?? null, status: "posted",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });

      const entryItemRows: EntryItemInsert[] = p.items.map((item) => ({
        id: randomUUID(), tenantId: p.tenantId, entryId: p.id,
        itemId: item.itemId, qty: item.qty,
        rateMinor: BigInt(item.rateMinor), amountMinor: BigInt(item.qty) * BigInt(item.rateMinor),
        currency: item.currency ?? "INR",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      }));
      await repo.insertEntryItems(tx, entryItemRows);

      const inboundUnitCost = new Map<string, bigint>();
      for (const item of p.items) {
        const isReceipt   = p.entryType === "receipt";
        const isIssue     = p.entryType === "issue";
        const isTransfer  = p.entryType === "transfer";
        const isAdjustment= p.entryType === "adjustment";

        // Update valuation + ledger for destination warehouse
        if (isReceipt || isAdjustment || (isTransfer && p.toWarehouseId)) {
          const dest = isTransfer ? (p.toWarehouseId ?? warehouseId) : warehouseId;
          // UAT g4: a transfer carries the SOURCE warehouse's valuation rate to the destination
          // (weighted-averaged with any stock already there). It previously kept the destination's
          // existing rate, i.e. 0 for a first-time destination, so transferred stock was valued at 0.
          let transferRate = BigInt(item.rateMinor);
          if (isTransfer && p.fromWarehouseId) {
            const srcCur = await repo.lockValuationRateTx(tx, p.tenantId, item.itemId, p.fromWarehouseId);
            if (srcCur.rateMinor > 0n) transferRate = srcCur.rateMinor;
          }
          inboundUnitCost.set(item.itemId, transferRate);
          const current = await repo.lockValuationRateTx(tx, p.tenantId, item.itemId, dest);
          const newRate = isReceipt
            ? weightedAvgRate(
                { qty: current.qty, rateMinor: current.rateMinor },
                item.qty, BigInt(item.rateMinor)
              )
            : (isAdjustment
                ? BigInt(item.rateMinor)
                : weightedAvgRate({ qty: current.qty, rateMinor: current.rateMinor }, item.qty, transferRate));
          const newQty = current.qty + item.qty;
          await repo.upsertValuationRate(tx, p.tenantId, item.itemId, dest, newQty, newRate, item.currency ?? "INR");
          const ledgerRow: LedgerInsert = {
            id: randomUUID(), tenantId: p.tenantId, itemId: item.itemId,
            warehouseId: dest, entryId: p.id,
            voucherType: voucherTypeForEntry(p.entryType, "to"),
            qtyIn: item.qty, qtyOut: 0, balanceQty: newQty,
            rateMinor: newRate, currency: item.currency ?? "INR",
            postingDate: p.postingDate, createdBy: msg.actorId,
          };
          await repo.appendLedger(tx, ledgerRow);
        }

        // Decrement source warehouse for issue/transfer (FIFO batch consumption)
        if (isIssue || (isTransfer && p.fromWarehouseId)) {
          const src = p.fromWarehouseId ?? warehouseId;
          await receiptRepo.consumeFIFO(tx, p.tenantId, item.itemId, src, item.qty);
          const current = await repo.lockValuationRateTx(tx, p.tenantId, item.itemId, src);
          const newQty = current.qty - item.qty;
          await repo.upsertValuationRate(tx, p.tenantId, item.itemId, src, newQty, current.rateMinor, item.currency ?? "INR");
          const ledgerRow: LedgerInsert = {
            id: randomUUID(), tenantId: p.tenantId, itemId: item.itemId,
            warehouseId: src, entryId: p.id,
            voucherType: voucherTypeForEntry(p.entryType, "from"),
            qtyIn: 0, qtyOut: item.qty, balanceQty: newQty,
            rateMinor: current.rateMinor, currency: item.currency ?? "INR",
            postingDate: p.postingDate, createdBy: msg.actorId,
          };
          await repo.appendLedger(tx, ledgerRow);
        }

        // Record FIFO receipt batch on inbound stock
        if (isReceipt || (isTransfer && p.toWarehouseId)) {
          const dest = isTransfer ? (p.toWarehouseId ?? warehouseId) : warehouseId;
          await receiptRepo.insertReceipt(tx, {
            id: randomUUID(), tenantId: p.tenantId, itemId: item.itemId,
            warehouseId: dest, entryId: p.id,
            quantity: item.qty, remainingQty: item.qty,
            unitCostMinor: inboundUnitCost.get(item.itemId) ?? BigInt(item.rateMinor), currency: item.currency ?? "INR",
          });
        }
      }

      // Emit GL event for stock account
      const totalAmount = p.items.reduce((sum, i) => sum + BigInt(i.qty) * BigInt(i.rateMinor), 0n);
      await enqueue(tx, {
        topic: GL_TOPIC, eventType: GL_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { entryId: p.id, entryType: p.entryType, totalMinor: totalAmount.toString(), type: "stock_entry" },
      });
      await enqueue(tx, {
        topic: EVENTS.entryCreated, eventType: EVENTS.entryCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { entryId: p.id, entryType: p.entryType },
      });
      await audit(tx, msg, "create", "stock_entry", p.id, p.reason);
    });

    await cache.invalidateResource(msg.tenantId, "valuation");
  });

  // GRN accepted → stock receipt for consumable items
  queue.subscribe(CONSUMED.grnAccepted, async (msg) => {
    const p = msg.payload as {
      grnId: string; poRef: string; vendorId: string;
      items?: Array<{ itemCode: string; itemName: string; acceptedQty: number; rateMinor: number; currency?: string; itemType?: string; itemId?: string }>;
      warehouseId?: string;
    };
    const consumableItems = (p.items ?? []).filter((i) => i.itemType !== "fixed_asset" && i.itemId);
    if (consumableItems.length === 0) return;

    // A tenant on the inventory ledger gets this receipt from inventory-service; writing it here too would
    // leave a second, invisible stock-register copy. Ack and skip. An unreadable setting keeps today's
    // behaviour (write) and logs a warning: the event is never dropped on a failed lookup.
    if (await isInventoryLedger(msg.tenantId)) return;

    const entryId = randomUUID();
    const warehouseId = p.warehouseId ?? "00000000-0000-4000-8000-000000000000";

    for (const item of consumableItems) {
      if (!item.itemId) continue;

      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, stableUuid(`${msg.messageId}:${item.itemCode}`)))) return;

        // GAP2-STOCK-ENTRY-02: read the current valuation INSIDE the transaction
        // under a row lock so concurrent grn.accepted revaluations for the same
        // item/warehouse serialize instead of computing WAVG from a stale
        // snapshot and overwriting each other (lost update).
        const current = await repo.lockValuationRateTx(tx, msg.tenantId, item.itemId!, warehouseId);
        const newRate = weightedAvgRate(
          { qty: current.qty, rateMinor: current.rateMinor },
          item.acceptedQty, BigInt(item.rateMinor)
        );
        const newQty = current.qty + item.acceptedQty;

        await repo.upsertValuationRate(tx, msg.tenantId, item.itemId!, warehouseId, newQty, newRate, item.currency ?? "INR");
        await repo.appendLedger(tx, {
          id: randomUUID(), tenantId: msg.tenantId,
          itemId: item.itemId!, warehouseId, entryId,
          voucherType: "receipt",
          qtyIn: item.acceptedQty, qtyOut: 0, balanceQty: newQty,
          rateMinor: newRate, currency: item.currency ?? "INR",
          postingDate: new Date().toISOString().slice(0, 10),
          createdBy: msg.actorId,
        });
        await receiptRepo.insertReceipt(tx, {
          id: randomUUID(), tenantId: msg.tenantId, itemId: item.itemId!,
          warehouseId, entryId,
          quantity: item.acceptedQty, remainingQty: item.acceptedQty,
          unitCostMinor: BigInt(item.rateMinor), currency: item.currency ?? "INR",
        });
        // GAP2-STOCK-ENTRY-01: a GRN-driven stock receipt is a financial stock
        // mutation and must be audited in the same transaction.
        await audit(tx, msg, "create", "stock_receipt", entryId);
      });
    }
  });

  // DEF-49 / GAP-INV-002: a physical-verification count is only RECORDED here (pending_approval). On-hand changes
  // only when a second authorised actor approves it (physicalApprove below).
  queue.subscribe(COMMANDS.physicalCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; warehouseId: string; postingDate: string;
      items: Array<{ itemId: string; countedQty: number }>;
      notes?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.insert(physicalVerifications).values({
        id: p.id, tenantId: p.tenantId, warehouseId: p.warehouseId, postingDate: p.postingDate,
        items: p.items, notes: p.notes ?? null, status: "pending_approval", createdBy: msg.actorId,
      }).onConflictDoNothing();
      await enqueue(tx, {
        topic: EVENTS.physicalPending, eventType: EVENTS.physicalPending,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: p.id, warehouseId: p.warehouseId, lines: p.items.length },
      });
      await audit(tx, msg, "record_pending", "physical_verification", p.id);
    });
  });

  // Approve: the stock adjustment that used to run on create. Diffs against the CURRENT on-hand at approval time
  // (the count may sit pending while stock moves), inside the same transaction as the status flip.
  queue.subscribe(COMMANDS.physicalApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const [rec] = await tx.select().from(physicalVerifications)
        .where(and(eq(physicalVerifications.id, p.id), eq(physicalVerifications.tenantId, msg.tenantId)))
        .for("update").limit(1);
      if (!rec || rec.status !== "pending_approval") return;
      // Maker != checker, enforced where the write happens (a direct queue publish bypasses the route).
      if (rec.createdBy === msg.actorId) {
        await audit(tx, msg, "approve_refused_maker_checker", "physical_verification", p.id);
        return;
      }
      for (const item of rec.items) {
        // GAP2-STOCK-ENTRY-02: lock + read the valuation row inside the tx so the diff is computed from the
        // committed on-hand and cannot race another writer.
        const current = await repo.lockValuationRateTx(tx, msg.tenantId, item.itemId, rec.warehouseId);
        const diff = item.countedQty - current.qty;
        if (diff === 0) continue;
        await repo.upsertValuationRate(tx, msg.tenantId, item.itemId, rec.warehouseId, item.countedQty, current.rateMinor, "INR");
        await repo.appendLedger(tx, {
          id: randomUUID(), tenantId: msg.tenantId, itemId: item.itemId,
          warehouseId: rec.warehouseId, entryId: rec.id, voucherType: "adjustment",
          qtyIn: Math.max(0, diff), qtyOut: Math.max(0, -diff),
          balanceQty: item.countedQty, rateMinor: current.rateMinor,
          currency: "INR", postingDate: rec.postingDate, createdBy: msg.actorId,
        });
        // GAP2-STOCK-ENTRY-01: a stock adjustment changes on-hand and is audited in the same transaction.
        await audit(tx, msg, "adjust", "stock_entry", rec.id);
      }
      await tx.update(physicalVerifications)
        .set({ status: "approved", approvedBy: msg.actorId, approvedAt: new Date(), updatedAt: new Date(), version: rec.version + 1 })
        .where(eq(physicalVerifications.id, rec.id));
      await enqueue(tx, {
        topic: EVENTS.physicalApproved, eventType: EVENTS.physicalApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: rec.id, warehouseId: rec.warehouseId, approvedBy: msg.actorId },
      });
      await audit(tx, msg, "approve", "physical_verification", rec.id);
    });
    await cache.invalidateResource(msg.tenantId, "valuation");
  });

  queue.subscribe(COMMANDS.physicalReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const [rec] = await tx.select().from(physicalVerifications)
        .where(and(eq(physicalVerifications.id, p.id), eq(physicalVerifications.tenantId, msg.tenantId)))
        .for("update").limit(1);
      if (!rec || rec.status !== "pending_approval") return;
      if (rec.createdBy === msg.actorId) {
        await audit(tx, msg, "reject_refused_maker_checker", "physical_verification", p.id);
        return;
      }
      await tx.update(physicalVerifications)
        .set({ status: "rejected", rejectedBy: msg.actorId, rejectedAt: new Date(), rejectionReason: p.reason ?? null, updatedAt: new Date(), version: rec.version + 1 })
        .where(eq(physicalVerifications.id, rec.id));
      await enqueue(tx, {
        topic: EVENTS.physicalRejected, eventType: EVENTS.physicalRejected,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { id: rec.id, warehouseId: rec.warehouseId, rejectedBy: msg.actorId },
      });
      await audit(tx, msg, "reject", "physical_verification", rec.id, p.reason);
    });
  });
}

async function audit(tx: EnqueueTx, msg: CommandEnvelope, action: string, resourceType: string, resourceId: string, reason?: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "stock", action, resourceType, resourceId, outcome: "success", ...(reason ? { reason } : {}) },
  });
}
