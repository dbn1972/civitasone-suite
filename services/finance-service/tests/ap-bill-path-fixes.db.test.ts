/**
 * Finance AP bill path regression tests (D1-D4). Runs against the disposable test DB, like bill-create-ap-intake.test.ts.
 *
 *  D1  SANCTION_EXHAUSTED is a NonRetryableError: finance.bill.rejected is emitted and /bills/:id/status reports "rejected".
 *  D2  rejecting a bill releases the allocation committed_minor AND the sanction utilised_minor (once only).
 *  D3  a PO-less bill is "pending" (approvable), not parked on_hold; a PO bill without a GRN is still held.
 *  D4  the AP sub-ledger projection is idempotent: open on pass, paid on release, reopened on payment reversal.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import { and, eq, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { db } from "../src/shared/db.js";
import { scoped } from "./_tenant.js";
import { financeBills } from "../src/modules/payments/schema.js";
import * as paymentsRepo from "../src/modules/payments/repo.js";
import { financeHeads, financeSanctions } from "../src/modules/budget/schema.js";
import { financeDdo, financeVendors } from "../src/modules/masters/schema.js";
import { financeBudgetAllocation } from "../src/modules/budget/allocation-schema.js";
import { outboxMessages, processed } from "../src/shared/outbox.js";
import { registerPaymentsConsumers } from "../src/modules/payments/consumer.js";
import { syncApLedger } from "../src/modules/subledger/consumer.js";
import { fyFromDate } from "../src/modules/hoa/voucher.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const MAKER = randomUUID();
const CHECKER = randomUUID();
const TENANT = randomUUID();
const HEAD = randomUUID();
const VENDOR = randomUUID();
const SANCTION = randomUUID();
const ALLOC = randomUUID();
const HEAD_CODE = `AP-EXP-${randomUUID().slice(0, 6)}`;
const DDO = "DDO123456";
const FY = fyFromDate(new Date().toISOString().slice(0, 10));
const created: Array<{ billId: string; messageId: string; correlationId: string }> = [];

const alloc = async () => (await scoped(TENANT, (tx) => tx.select().from(financeBudgetAllocation).where(eq(financeBudgetAllocation.id, ALLOC))))[0]!;
const sanction = async () => (await scoped(TENANT, (tx) => tx.select().from(financeSanctions).where(eq(financeSanctions.id, SANCTION))))[0]!;
const bill = async (id: string) => (await scoped(TENANT, (tx) => tx.select().from(financeBills).where(eq(financeBills.id, id))))[0];

function payload(over: Record<string, unknown> = {}): { billId: string; payload: Record<string, unknown> } {
  const billId = randomUUID();
  return {
    billId,
    payload: { id: billId, tenantId: TENANT, billNo: "AP-INV-1", vendorId: VENDOR, headCode: HEAD_CODE, ddoCode: DDO,
      grossMinor: "3000", netMinor: "3000", currency: "INR", deductions: [], ...over },
  };
}

async function send(q: MemoryQueue, type: string, actorId: string, p: Record<string, unknown>, billId: string): Promise<string> {
  const messageId = randomUUID();
  const correlationId = randomUUID();
  created.push({ billId, messageId, correlationId });
  await q.publish(type, { messageId, type, tenantId: TENANT, actorId, correlationId, schemaVersion: "1.0", payload: p });
  await q.drain();
  return correlationId;
}

async function newQueue(): Promise<MemoryQueue> {
  const q = new MemoryQueue({ maxAttempts: 5 });
  registerPaymentsConsumers(q);
  await q.start();
  return q;
}

beforeAll(async () => {
  await scoped(TENANT, (tx) => tx.insert(financeHeads).values({
    id: HEAD, tenantId: TENANT, code: HEAD_CODE, name: "AP path head", level: 1, classification: "expenditure",
    hoaCode: "207101010101010101", createdBy: MAKER, updatedBy: MAKER,
  }));
  await scoped(TENANT, (tx) => tx.insert(financeDdo).values({ tenantId: TENANT, ddoCode: DDO, name: "AP DDO", createdBy: MAKER, updatedBy: MAKER }).onConflictDoNothing());
  await scoped(TENANT, (tx) => tx.insert(financeVendors).values({
    id: VENDOR, tenantId: TENANT, name: "AP Contractor", category: "contractor", pan: "EEEEE1234F",
    address: "1 Test Road", bankName: "Test Bank", bankAccountNo: "000111222333", ifsc: "TEST0001234", createdBy: MAKER, updatedBy: MAKER,
  }));
  await scoped(TENANT, (tx) => tx.insert(financeBudgetAllocation).values({
    id: ALLOC, tenantId: TENANT, headId: HEAD, fy: FY, allocatedMinor: 100000000n, committedMinor: 0n, actualMinor: 0n, createdBy: MAKER, updatedBy: MAKER,
  }));
  await scoped(TENANT, (tx) => tx.insert(financeSanctions).values({
    id: SANCTION, tenantId: TENANT, sanctionNo: `SAN-${randomUUID().slice(0, 6)}`, purpose: "AP path", headId: HEAD,
    amountMinor: 5000n, utilisedMinor: 0n, status: "approved", createdBy: MAKER, updatedBy: MAKER,
  }));
});

afterAll(async () => {
  for (const c of created) {
    await scoped(TENANT, (tx) => tx.delete(outboxMessages).where(eq(outboxMessages.correlationId, c.correlationId)));
    await scoped(TENANT, (tx) => tx.delete(financeBills).where(eq(financeBills.id, c.billId)));
  }
  if (created.length > 0) await db.delete(processed).where(inArray(processed.messageId, created.map((c) => c.messageId)));
  await scoped(TENANT, (tx) => tx.execute(sql`DELETE FROM gl.finance_ap_ledger WHERE tenant_id = ${TENANT}::uuid`));
  await scoped(TENANT, (tx) => tx.delete(financeSanctions).where(eq(financeSanctions.id, SANCTION)));
  await scoped(TENANT, (tx) => tx.delete(financeBudgetAllocation).where(eq(financeBudgetAllocation.id, ALLOC)));
  await scoped(TENANT, (tx) => tx.delete(financeVendors).where(eq(financeVendors.id, VENDOR)));
  await scoped(TENANT, (tx) => tx.delete(financeDdo).where(eq(financeDdo.tenantId, TENANT)));
  await scoped(TENANT, (tx) => tx.delete(financeHeads).where(eq(financeHeads.id, HEAD)));
});

describe("D1: SANCTION_EXHAUSTED is surfaced, not silent", () => {
  it("a bill over the sanction balance is refused once, emits finance.bill.rejected, and /status reports rejected", async () => {
    const q = await newQueue();
    const b = payload({ sanctionRef: SANCTION, grossMinor: "9000", netMinor: "9000" });
    const corr = await send(q, COMMANDS.billCreate, MAKER, b.payload, b.billId);
    await q.stop();

    expect(q.dlq).toHaveLength(1);
    expect(q.dlq[0]!.error).toMatch(/SANCTION_EXHAUSTED/);
    const out = await scoped(TENANT, (tx) => tx.select().from(outboxMessages).where(eq(outboxMessages.correlationId, corr)));
    expect(out.find((r: { eventType: string }) => r.eventType === EVENTS.billRejected)?.payload).toMatchObject({ billId: b.billId, code: "SANCTION_EXHAUSTED" });
    const status = await scoped(TENANT, (tx) => paymentsRepo.findBillOutcome(tx, TENANT, b.billId));
    expect(status).toMatchObject({ state: "rejected", code: "SANCTION_EXHAUSTED" });
    // The failed create rolled back: nothing was committed.
    expect((await alloc()).committedMinor).toBe(0n);
    expect((await sanction()).utilisedMinor).toBe(0n);
  });
});

describe("D2: rejecting a bill releases its commitments", () => {
  it("releases allocation committed_minor and sanction utilised_minor, and a second reject cannot double-release", async () => {
    const q = await newQueue();
    const b = payload({ sanctionRef: SANCTION, poRef: "po-1", grnRef: "grn-1" });
    await send(q, COMMANDS.billCreate, MAKER, b.payload, b.billId);
    expect(q.dlq).toHaveLength(0);
    expect((await alloc()).committedMinor).toBe(3000n);
    expect((await sanction()).utilisedMinor).toBe(3000n);

    await send(q, COMMANDS.billReject, CHECKER, { id: b.billId, tenantId: TENANT, reason: "wrong vendor invoice" }, b.billId);
    expect((await bill(b.billId))?.status).toBe("rejected");
    expect((await alloc()).committedMinor).toBe(0n);
    expect((await sanction()).utilisedMinor).toBe(0n);

    // A distinct second reject command is refused by assertBillRejectable: nothing released twice (and never negative).
    await send(q, COMMANDS.billReject, CHECKER, { id: b.billId, tenantId: TENANT, reason: "again" }, b.billId);
    await q.stop();
    expect(q.dlq.some((d) => /BILL_NOT_REJECTABLE/.test(d.error ?? ""))).toBe(true);
    expect((await alloc()).committedMinor).toBe(0n);
    expect((await sanction()).utilisedMinor).toBe(0n);
  });
});

describe("D3: non-PO bills are not parked on hold", () => {
  it("a bill with no poRef is pending and approvable (stage advances); a PO bill with no GRN stays on_hold", async () => {
    const q = await newQueue();
    const noPo = payload();
    await send(q, COMMANDS.billCreate, MAKER, noPo.payload, noPo.billId);
    expect((await bill(noPo.billId))?.status).toBe("pending");

    await send(q, COMMANDS.billApprove, CHECKER, { id: noPo.billId, tenantId: TENANT, expectedStage: "section" }, `${noPo.billId}-a`);
    const after = await bill(noPo.billId);
    expect(after?.stage).toBe("accounts");
    expect(after?.status).toBe("pending");

    const poNoGrn = payload({ poRef: "po-9" });
    await send(q, COMMANDS.billCreate, MAKER, poNoGrn.payload, poNoGrn.billId);
    await q.stop();
    expect((await bill(poNoGrn.billId))?.status).toBe("on_hold");
    expect(q.dlq.map((d) => d.error)).toEqual([]);
  });
});

describe("D4: AP sub-ledger projection", () => {
  it("opens one row per bill on pass (idempotent), clears on payment, reopens on reversal", async () => {
    const billId = randomUUID();
    const args = { billId, vendorId: VENDOR, netMinor: 7000n, billDate: "2026-04-15" };
    const rows = () => scoped(TENANT, async (tx) => {
      const r = await tx.execute(sql`SELECT amount_minor, paid_minor, balance_minor, status FROM gl.finance_ap_ledger WHERE tenant_id = ${TENANT}::uuid AND bill_id = ${billId}::uuid`);
      return (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Array<Record<string, unknown>>;
    });
    const run = (event: "billed" | "paid" | "reopened") => scoped(TENANT, (tx) => syncApLedger(tx, TENANT, { event, ...args }));

    await run("billed"); await run("billed");
    let r = await rows();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "open" });
    expect(BigInt(r[0]!.balance_minor as string)).toBe(7000n);

    await run("paid");
    r = await rows();
    expect(r[0]).toMatchObject({ status: "paid" });
    expect(BigInt(r[0]!.balance_minor as string)).toBe(0n);
    expect(BigInt(r[0]!.paid_minor as string)).toBe(7000n);

    await run("reopened");
    r = await rows();
    expect(r[0]).toMatchObject({ status: "open" });
    expect(BigInt(r[0]!.balance_minor as string)).toBe(7000n);
    expect(BigInt(r[0]!.paid_minor as string)).toBe(0n);
  });
});
