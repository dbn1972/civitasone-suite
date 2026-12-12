/**
 * DEF-25 post-merge fixes, against the real DB: wires the receipt consumer (revenue-billing) and the demand / write-off
 * consumer (revenue-gl) to an in-process queue and asserts the journals they enqueue plus the AR sub-ledger.
 *   1. receipt-before-accrual: no double-counted revenue, AR clears, idempotent on replay, either delivery order
 *   2. municipal receipts clear only source='municipal' rows (billing + opening rows untouched)
 *   3. a replay under a NEW messageId does not clear the sub-ledger a second time
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { scoped } from "./_tenant.js";
import { registerRevenueBillingConsumers } from "../src/modules/revenue-billing/consumer.js";
import { registerRevenueReceivableConsumers } from "../src/modules/revenue-gl/receivable-consumer.js";
import { CONSUMED_EVENTS } from "../src/topics.js";

type Handler = (msg: any) => Promise<void>;
class TestQueue {
  private handlers = new Map<string, Handler[]>();
  subscribe(topic: string, handler: Handler): void { this.handlers.set(topic, [...(this.handlers.get(topic) ?? []), handler]); }
  async deliver(topic: string, msg: any): Promise<void> { for (const h of this.handlers.get(topic) ?? []) await runWithTenant(msg.tenantId, () => h(msg)); } // the real queue wraps each handler in the tenant context
}
const q = new TestQueue();
registerRevenueBillingConsumers(q as never);
registerRevenueReceivableConsumers(q as never);

const ACTOR = randomUUID();
const tenants: string[] = [];
async function accrualTenant(): Promise<string> {
  const t = randomUUID(); tenants.push(t);
  await scoped(t, (tx) => tx.execute(sql`INSERT INTO gl.finance_settings (tenant_id, accounting_basis, updated_by) VALUES (${t}::uuid, 'accrual', ${ACTOR}::uuid)`));
  return t;
}
const msg = (tenantId: string, payload: Record<string, unknown>, messageId = randomUUID()) =>
  ({ messageId, tenantId, actorId: ACTOR, correlationId: randomUUID(), payload });
const rows = (r: any): any[] => (Array.isArray(r) ? r : r.rows ?? []);

/** Net credit per account over every journal command the tenant enqueued (journals dedup on id, like the posting worker). */
async function gl(tenantId: string): Promise<Record<string, bigint>> {
  const r = await runWithTenant(tenantId, () => db.transaction(async (tx) =>
    rows(await tx.execute(sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${tenantId}::uuid AND topic = 'finance.gl.post'`))));
  const byId = new Map<string, any>();
  for (const x of r) { const p = typeof x.payload === "string" ? JSON.parse(x.payload) : x.payload; byId.set(p.id, p); }
  const net: Record<string, bigint> = {};
  for (const p of byId.values()) for (const l of p.lines) net[l.accountCode] = (net[l.accountCode] ?? 0n) + BigInt(l.creditMinor) - BigInt(l.debitMinor);
  return net;
}
const ar = (tenantId: string, demandId: string) => scoped(tenantId, async (tx) => {
  const r = rows(await tx.execute(sql`SELECT balance_minor, received_minor, status, source FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND demand_id = ${demandId}::uuid`));
  return r[0] ? { bal: BigInt(r[0].balance_minor), recv: BigInt(r[0].received_minor), status: r[0].status as string, source: r[0].source as string } : null;
});
const openAr = (tenantId: string) => scoped(tenantId, async (tx) =>
  BigInt(rows(await tx.execute(sql`SELECT COALESCE(SUM(balance_minor),0)::text AS s FROM gl.finance_ar_ledger WHERE tenant_id = ${tenantId}::uuid AND status <> 'paid'`))[0].s));

const raised = (demandId: string, assesseeId: string, net: string) => ({ demandId, assesseeId, netMinor: net });
const captured = (receiptId: string, demandId: string | undefined, assesseeId: string, amt: string) => ({ receiptId, demandId, assesseeId, amountMinor: amt });

afterAll(async () => {
  for (const t of tenants) await scoped(t, async (tx) => {
    await tx.execute(sql`DELETE FROM gl.finance_ar_ledger WHERE tenant_id = ${t}::uuid`);
    await tx.execute(sql`DELETE FROM gl.finance_ar_applications WHERE tenant_id = ${t}::uuid`);
    await tx.execute(sql`DELETE FROM gl.finance_settings WHERE tenant_id = ${t}::uuid`);
  });
  await sqlClient.end();
});

describe("DEF-25 receipt-before-accrual ordering", () => {
  it("receipt first, then demand: revenue counted once, AR nets to zero, cash booked", async () => {
    const T = await accrualTenant(); const D = randomUUID(), A = randomUUID(), R = randomUUID();
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(R, D, A, "1000")));
    // parked: cash in, receivable credited, NO income yet
    expect(await gl(T)).toMatchObject({ "1100": -1000n, "1300": 1000n });
    expect((await gl(T))["4001"] ?? 0n).toBe(0n);
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, msg(T, raised(D, A, "1000")));
    const net = await gl(T);
    expect(net["4001"]).toBe(1000n);               // income exactly once
    expect(net["1300"] ?? 0n).toBe(0n);            // control account clear
    expect(net["1100"]).toBe(-1000n);              // cash debited once
    expect(await ar(T, D)).toEqual({ bal: 0n, recv: 1000n, status: "paid", source: "municipal" });
    expect(await openAr(T)).toBe(0n);
  });

  it("the normal order (demand first) is unchanged: Dr cash / Cr 1300, no income on the receipt", async () => {
    const T = await accrualTenant(); const D = randomUUID(), A = randomUUID();
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, msg(T, raised(D, A, "700")));
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(randomUUID(), D, A, "700")));
    const net = await gl(T);
    expect(net["4001"]).toBe(700n); expect(net["1300"] ?? 0n).toBe(0n);
    expect(await ar(T, D)).toMatchObject({ bal: 0n, status: "paid" });
  });

  it("is idempotent on replay: same messageId, new messageId, and a replayed demand", async () => {
    const T = await accrualTenant(); const D = randomUUID(), A = randomUUID(), R = randomUUID();
    const rm = msg(T, captured(R, D, A, "400")); const dm = msg(T, raised(D, A, "1000"));
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, rm);
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, rm);
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(R, D, A, "400")));
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, dm);
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, dm);
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, msg(T, raised(D, A, "1000")));
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(R, D, A, "400")));
    expect(await ar(T, D)).toEqual({ bal: 600n, recv: 400n, status: "open", source: "municipal" });
    const net = await gl(T);
    expect(net["4001"]).toBe(1000n); expect(net["1300"]).toBe(-600n); expect(net["1100"]).toBe(-400n);
  });

  it("two receipts arriving before the accrual both net against it", async () => {
    const T = await accrualTenant(); const D = randomUUID(), A = randomUUID();
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(randomUUID(), D, A, "300")));
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(randomUUID(), D, A, "200")));
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, msg(T, raised(D, A, "800")));
    expect(await ar(T, D)).toEqual({ bal: 300n, recv: 500n, status: "open", source: "municipal" });
    const net = await gl(T);
    expect(net["4001"]).toBe(800n); expect(net["1300"]).toBe(-300n);
  });

  it("the no-demandId (cash-style) receipt still books Dr cash / Cr income", async () => {
    const T = await accrualTenant();
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(randomUUID(), undefined, randomUUID(), "250")));
    const net = await gl(T);
    expect(net["4001"]).toBe(250n); expect(net["1100"]).toBe(-250n); expect(net["1300"] ?? 0n).toBe(0n);
  });
});

describe("DEF-25 clearing is scoped to municipal rows", () => {
  it("an assessee-level receipt never touches billing_event / opening_import rows of the same debtor", async () => {
    const T = await accrualTenant(); const A = randomUUID();
    const BILL = randomUUID(), OPEN = randomUUID(), MUNI = randomUUID();
    await scoped(T, async (tx) => {
      for (const [d, src, date] of [[BILL, "billing_event", "2026-01-01"], [OPEN, "opening_import", "2026-01-02"]] as const) {
        await tx.execute(sql`INSERT INTO gl.finance_ar_ledger (tenant_id, debtor_id, debtor_name, demand_id, invoice_date, amount_minor, received_minor, balance_minor, source)
          VALUES (${T}::uuid, ${A}::uuid, 'x', ${d}::uuid, ${date}::date, 900, 0, 900, ${src})`);
      }
    });
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, msg(T, raised(MUNI, A, "500")));
    await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(randomUUID(), undefined, A, "1200")));
    expect(await ar(T, BILL)).toMatchObject({ bal: 900n, status: "open", source: "billing_event" });
    expect(await ar(T, OPEN)).toMatchObject({ bal: 900n, status: "open", source: "opening_import" });
    expect(await ar(T, MUNI)).toMatchObject({ bal: 0n, status: "paid", source: "municipal" });
    const net = await gl(T);
    expect(net["1300"] ?? 0n).toBe(0n);   // 500 accrued then cleared; the 700 surplus is revenue on receipt, not a billing clear
    expect(net["4001"]).toBe(1200n);
  });
});

describe("DEF-25 replay under a new messageId", () => {
  it("a re-published receipt / write-off clears the sub-ledger once, matching the GL", async () => {
    const T = await accrualTenant(); const D = randomUUID(), A = randomUUID(), R = randomUUID(), W = randomUUID();
    await q.deliver(CONSUMED_EVENTS.revenueDemandRaised, msg(T, raised(D, A, "1000")));
    for (let i = 0; i < 3; i++) await q.deliver(CONSUMED_EVENTS.revenueReceiptCaptured, msg(T, captured(R, D, A, "300")));
    expect(await ar(T, D)).toMatchObject({ bal: 700n, recv: 300n });
    for (let i = 0; i < 3; i++) await q.deliver(CONSUMED_EVENTS.revenueWriteOffApplied, msg(T, { writeOffId: W, demandId: D, assesseeId: A, amountMinor: "200" }));
    expect(await ar(T, D)).toMatchObject({ bal: 500n, recv: 500n });
    const net = await gl(T);
    expect(net["1300"]).toBe(-500n);          // Dr 1000 accrual, Cr 300 receipt, Cr 200 write-off: control == sub-ledger (500 open)
    expect(await openAr(T)).toBe(500n);
  });
});
