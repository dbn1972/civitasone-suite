/**
 * D-F12 -- uq_finance_payments_tenant_bill is a PARTIAL unique index (migration 0195): one LIVE payment per bill, but a
 * failed/cancelled row no longer blocks paying the bill again. Real Postgres, no mocks; fresh random tenant per run.
 *  (a) an active payment still blocks a duplicate (preserves the D-F8 / #2728 double-pay protection),
 *  (b) a bill can be re-paid once its payment was cancelled or failed,
 *  (c) eOffice rejection -> reversal -> the bill is released again end-to-end.
 */
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue, type Queue, type CommandEnvelope } from "@civitasone/queue";
import { runWithTenant, withTenantScope } from "@civitasone/db";
import { eq, sql } from "drizzle-orm";
import { db, sqlClient } from "../../shared/db.js";
import { registerPaymentsConsumers } from "./consumer.js";
import { registerPaymentEOfficeDecisionConsumers } from "./eoffice-consumer.js";
import * as repo from "./repo.js";
import { financeBills, financePayments } from "./schema.js";
import { financeHeads } from "../budget/schema.js";
import { financeBudgetAllocation } from "../budget/allocation-schema.js";
import { outboxMessages } from "../../shared/outbox.js";
import { fyFromDate } from "../hoa/voucher.js";
import { COMMANDS, CONSUMED_EVENTS } from "../../topics.js";

const TENANT = randomUUID();
const scoped = <T>(fn: (tx: typeof db) => Promise<T>): Promise<T> => withTenantScope(db, TENANT, fn as never) as Promise<T>;
const CREATOR = randomUUID();
const PASSER = randomUUID();
const PAYER = randomUUID();
const DECIDER = randomUUID();
const NET = 250000n;
const BILL_DATE = "2026-09-15";

afterAll(async () => {
  await scoped((tx) => tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT))).catch(() => {});
  await sqlClient.end();
});

beforeAll(async () => {
  await scoped((tx) => tx.insert(financeHeads).values([
    { id: randomUUID(), tenantId: TENANT, code: "2050", name: "AP control", level: 1, createdBy: CREATOR, updatedBy: CREATOR },
    { id: randomUUID(), tenantId: TENANT, code: "1100", name: "Bank", level: 1, createdBy: CREATOR, updatedBy: CREATOR },
  ]));
});

const tenantScoped = (q: MemoryQueue): Queue => ({
  subscribe: <T>(topic: string, h: (m: CommandEnvelope<T>) => Promise<void>) =>
    q.subscribe<T>(topic, async (m) => { await runWithTenant(m.tenantId, () => h(m)); }),
}) as unknown as Queue;

async function seedBill() {
  const expId = randomUUID();
  await scoped((tx) => tx.insert(financeHeads).values(
    { id: expId, tenantId: TENANT, code: `EXP-${expId.slice(0, 6)}`, name: "Expense", level: 2, createdBy: CREATOR, updatedBy: CREATOR },
  ));
  await scoped((tx) => tx.insert(financeBudgetAllocation).values({
    id: randomUUID(), tenantId: TENANT, headId: expId, fy: fyFromDate(BILL_DATE),
    allocatedMinor: 1_000_000n, committedMinor: NET, actualMinor: 0n, createdBy: CREATOR, updatedBy: CREATOR,
  }));
  const billId = randomUUID();
  await scoped((tx) => tx.insert(financeBills).values({
    id: billId, tenantId: TENANT, billNo: `B-${billId.slice(0, 6)}`, vendorId: randomUUID(), headId: expId,
    grossMinor: NET, netMinor: NET, currency: "INR", deductions: [], billDate: BILL_DATE,
    stage: "pay", status: "passed", createdBy: CREATOR, updatedBy: PASSER,
  }));
  return billId;
}

const env = (type: string, actorId: string, payload: Record<string, unknown>) => ({
  messageId: randomUUID(), type, tenantId: TENANT, actorId, correlationId: `corr-${randomUUID().slice(0, 8)}`,
  schemaVersion: "1.0", payload,
});

const rawPayment = (billId: string, status: string) => ({
  id: randomUUID(), tenantId: TENANT, billId, mode: "NEFT", amountMinor: NET, currency: "INR", ddoCode: "DDO12345",
  status, createdBy: PAYER, updatedBy: PAYER,
});
const insertRaw = (billId: string, status: string) =>
  scoped(async (tx) => { await repo.insertPayment(tx as never, rawPayment(billId, status) as never); });

async function pay(q: MemoryQueue, billId: string, paymentId = randomUUID()) {
  await q.publish(COMMANDS.paymentInitiate, env(COMMANDS.paymentInitiate, PAYER, {
    id: paymentId, tenantId: TENANT, billId, ddoCode: "DDO12345", mode: "NEFT", amountMinor: NET.toString(),
  }));
  await q.drain();
  return paymentId;
}
const payments = (billId: string) => scoped((tx) => tx.select().from(financePayments).where(eq(financePayments.billId, billId)));
const billOf = async (id: string) => (await scoped((tx) => tx.select().from(financeBills).where(eq(financeBills.id, id))))[0]!;
const lookup = (billId: string) => runWithTenant(TENANT, () => repo.findPaymentForBill(TENANT, billId));
const isUniqueViolation = (e: unknown) => {
  const c = e as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  return (c.code ?? c.cause?.code) === "23505" && /uq_finance_payments_tenant_bill/.test(c.constraint_name ?? c.cause?.constraint_name ?? "");
};

describe("D-F12 partial unique index on payments(tenant_id, bill_id)", () => {
  it("is partial on live statuses only", async () => {
    const r = await scoped((tx) => tx.execute(sql`SELECT indexdef FROM pg_indexes WHERE indexname = ${"uq_finance_payments_tenant_bill"} AND schemaname = ${"payments"}`)) as unknown as { indexdef: string }[];
    expect(r).toHaveLength(1);
    expect(r[0]!.indexdef).toMatch(/UNIQUE/);
    expect(r[0]!.indexdef).toMatch(/WHERE/);
    expect(r[0]!.indexdef).toMatch(/failed/);
    expect(r[0]!.indexdef).toMatch(/cancelled/);
  });

  it("(a) an ACTIVE payment still blocks a duplicate -- for every live status", async () => {
    for (const live of ["initiated", "pending", "pending_approval", "released"]) {
      const billId = await seedBill();
      await insertRaw(billId, live);
      const err = await insertRaw(billId, "initiated").then(() => null, (e: unknown) => e);
      expect(isUniqueViolation(err), `duplicate of a ${live} payment must be refused`).toBe(true);
      expect(await payments(billId)).toHaveLength(1);
      expect((await lookup(billId))?.status).toBe(live); // the route pre-check also refuses it
    }
  });

  it("(a) queue: a second paymentInitiate for an already-paid bill is dead-lettered and adds no row", async () => {
    const billId = await seedBill();
    const q = new MemoryQueue({ maxAttempts: 1 });
    registerPaymentsConsumers(q);
    await q.start();
    await pay(q, billId);
    await pay(q, billId);
    await q.stop();
    expect(q.dlq).toHaveLength(1);
    expect(await payments(billId)).toHaveLength(1);
    expect((await billOf(billId)).status).toBe("paid");
  });

  it("(b) a cancelled / failed payment no longer blocks paying the bill again", async () => {
    for (const dead of ["cancelled", "failed"]) {
      const billId = await seedBill();
      await insertRaw(billId, dead);
      expect(await lookup(billId)).toBeNull(); // route pre-check lets it through
      const q = new MemoryQueue({ maxAttempts: 1 });
      registerPaymentsConsumers(q);
      await q.start();
      const newId = await pay(q, billId);
      await q.stop();
      expect(q.dlq.map((d) => d.error)).toEqual([]);
      const rows = await payments(billId);
      expect(rows.map((p) => p.status).sort()).toEqual([dead, "initiated"].sort());
      expect(rows.find((p) => p.id === newId)?.status).toBe("initiated");
      expect((await billOf(billId)).status).toBe("paid");
      // ...and the NEW live payment is itself protected from a duplicate.
      expect(isUniqueViolation(await insertRaw(billId, "initiated").then(() => null, (e: unknown) => e))).toBe(true);
    }
  });

  it("(c) pay -> eOffice reject (reversal) -> the bill is released again", async () => {
    const billId = await seedBill();
    const q = new MemoryQueue({ maxAttempts: 1 });
    registerPaymentsConsumers(q);
    registerPaymentEOfficeDecisionConsumers(tenantScoped(q));
    await q.start();
    const first = await pay(q, billId);
    await q.publish(CONSUMED_EVENTS.paymentFileDecided, env(CONSUMED_EVENTS.paymentFileDecided, DECIDER, {
      fileId: randomUUID(), fileNo: "FIN/2026/PAY/2", refType: "finance_payment", refId: first,
      decision: "rejected", decidedBy: DECIDER, decidedAt: "2026-09-16T10:00:00Z",
    }));
    await q.drain();

    let bill = await billOf(billId);
    expect(bill.status).toBe("passed");
    expect(bill.releasedBy).toBeNull();
    expect((await payments(billId)).map((p) => p.status)).toEqual(["cancelled"]);
    expect(await lookup(billId)).toBeNull();

    const second = await pay(q, billId);
    await q.stop();
    expect(q.dlq.map((d) => d.error)).toEqual([]);
    const rows = await payments(billId);
    expect(rows).toHaveLength(2);
    expect(rows.find((p) => p.id === first)?.status).toBe("cancelled");
    expect(rows.find((p) => p.id === second)?.status).toBe("initiated");
    bill = await billOf(billId);
    expect(bill.status).toBe("paid");
    expect(bill.releasedBy).toBe(PAYER);
    const alloc = (await scoped((tx) => tx.select().from(financeBudgetAllocation).where(eq(financeBudgetAllocation.headId, bill.headId))))[0]!;
    expect(alloc.actualMinor).toBe(NET); // settled exactly once net of the reversal
    expect(alloc.committedMinor).toBe(0n);
  });
});
