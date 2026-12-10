/**
 * UAT FIN-08/FIN-09 bill-pass / payment-release SoD (D-F8, D-F7, D-F3), real Postgres (no mocks).
 *
 *  D-F8  POST /v1/finance/payments/eft refuses, SYNCHRONOUSLY (4xx, nothing queued), a partial amount, an over-net amount,
 *        a bill that is not 'passed', a bill already paid, a bill with a payment already in flight, and an unknown bill.
 *  D-F7  GET /v1/finance/bills?status=passed (the releaser's work-list) leaves out passed bills the viewer lodged or passed
 *        (section or accounts stage, or a legacy bill whose only record is updated_by).
 *  D-F3  the section-pass, accounts-pass and release actors are persisted by the consumers and reported on the bill and on
 *        the payment context; the SoD check keys off them (the section passer cannot release either).
 *
 * A fresh random tenant per run: finance rows are append-only for finance_svc.
 */
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { MemoryQueue } from "@civitasone/queue";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { scoped } from "./_tenant.js";
import { registerPaymentsConsumers } from "../src/modules/payments/consumer.js";
import { financeBills, financePayments } from "../src/modules/payments/schema.js";
import { financeHeads } from "../src/modules/budget/schema.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { passerIds, isLodgerOrPasser, assertPaymentEqualsNet, assertPayerNotAnyPasser } from "../src/modules/payments/domain.js";
import { billActors } from "../src/modules/payments/queries.js";
import { COMMANDS } from "../src/topics.js";

const SECRET = process.env.JWT_SECRET as string;
const TENANT = randomUUID();
const LODGER = randomUUID();
const SECTION = randomUUID();
const ACCOUNTS = randomUUID();
const RELEASER = randomUUID();
const OTHER = randomUUID();
const NET = 250000n;
const REASON = "Sanction order 21/2026 dated 02-09-2026";
const CORR = `corr-finrel-${randomUUID().slice(0, 8)}`;

const headers = (sub: string, roles = ["finance_officer"]) => ({
  authorization: `Bearer ${signToken({ sub, tid: TENANT, roles, sid: "s-finrel" }, SECRET)}`,
  "content-type": "application/json",
  "x-idempotency-key": randomUUID(),
});

let headId: string;

beforeAll(async () => {
  headId = randomUUID();
  await scoped(TENANT, (tx) => tx.insert(financeHeads).values([
    { id: headId, tenantId: TENANT, code: "EXP-FINREL", name: "Expense head", level: 2, createdBy: LODGER, updatedBy: LODGER },
    { id: randomUUID(), tenantId: TENANT, code: "2050", name: "Accounts Payable control", level: 1, createdBy: LODGER, updatedBy: LODGER },
    { id: randomUUID(), tenantId: TENANT, code: "1100", name: "Bank", level: 1, createdBy: LODGER, updatedBy: LODGER },
  ]).onConflictDoNothing());
});

afterAll(async () => {
  await scoped(TENANT, (tx) => tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT))).catch(() => {});
  await sqlClient.end();
});

async function seedBill(over: Partial<typeof financeBills.$inferInsert> = {}) {
  const id = randomUUID();
  await scoped(TENANT, (tx) => tx.insert(financeBills).values({
    id, tenantId: TENANT, billNo: `B-${id.slice(0, 6)}`, vendorId: randomUUID(), headId,
    grossMinor: NET, netMinor: NET, currency: "INR", deductions: [], billDate: "2026-09-15",
    poRef: "po-finrel", grnRef: "grn-finrel",
    stage: "pay", status: "passed", createdBy: LODGER, updatedBy: ACCOUNTS,
    sectionPassedBy: SECTION, accountsPassedBy: ACCOUNTS,
    ...over,
  }));
  return id;
}

async function readBill(id: string) {
  return (await scoped(TENANT, (tx) => tx.select().from(financeBills).where(eq(financeBills.id, id))))[0];
}

async function withApp<T>(fn: (app: Awaited<ReturnType<typeof buildApp>>) => Promise<T>): Promise<T> {
  const app = await buildApp();
  try { return await fn(app); } finally { await app.close(); }
}

const pay = (billId: string, sub: string, amountMinor: string) => withApp((app) => app.inject({
  method: "POST", url: "/v1/finance/payments/eft", headers: headers(sub),
  payload: { billId, ddoCode: "DDO12345", mode: "NEFT", amountMinor, reason: REASON },
}));

describe("pure helpers", () => {
  it("passerIds reads the stage columns, falling back to updated_by only for a legacy passed bill", () => {
    expect(passerIds({ status: "passed", sectionPassedBy: "s", accountsPassedBy: "a", updatedBy: "a" }).sort()).toEqual(["a", "s"]);
    expect(passerIds({ status: "passed", updatedBy: "u" })).toEqual(["u"]);
    expect(passerIds({ status: "pending", updatedBy: "u" })).toEqual([]);
  });
  it("isLodgerOrPasser / assertPayerNotAnyPasser cover the section passer, not just the last actor", () => {
    const bill = { status: "passed", createdBy: "l", sectionPassedBy: "s", accountsPassedBy: "a", updatedBy: "a" };
    for (const who of ["l", "s", "a"]) expect(isLodgerOrPasser(bill, who)).toBe(true);
    expect(isLodgerOrPasser(bill, "r")).toBe(false);
    expect(() => assertPayerNotAnyPasser(bill, "s")).toThrow(/segregation of duties/);
    expect(() => assertPayerNotAnyPasser(bill, "r")).not.toThrow();
  });
  it("assertPaymentEqualsNet refuses partial and excess", () => {
    expect(() => assertPaymentEqualsNet(99n, 100n)).toThrow(/PAYMENT_AMOUNT_MISMATCH|does not equal/);
    expect(() => assertPaymentEqualsNet(101n, 100n)).toThrow();
    expect(() => assertPaymentEqualsNet(100n, 100n)).not.toThrow();
  });
  it("billActors reports every recorded stage regardless of the bill's current status", () => {
    const at = new Date("2026-09-15T10:00:00Z");
    const a = billActors({ status: "paid", createdBy: "l", updatedBy: "r", sectionPassedBy: "s", sectionPassedAt: at, accountsPassedBy: "a", accountsPassedAt: at, releasedBy: "r", releasedAt: at });
    expect(a).toMatchObject({ createdBy: "l", sectionPassedBy: "s", accountsPassedBy: "a", releasedBy: "r", releasedAt: at.toISOString() });
    expect(a.passedBy).toBeUndefined(); // passedBy keeps its meaning: only while status=passed
  });
});

describe("D-F8 POST /v1/finance/payments/eft validates synchronously", () => {
  it("422 PAYMENT_AMOUNT_MISMATCH for a partial and for an over-net amount; the bill is untouched", async () => {
    const id = await seedBill();
    for (const amt of [(NET - 1n).toString(), (NET + 1n).toString(), "1"]) {
      const res = await pay(id, RELEASER, amt);
      expect(res.statusCode, amt).toBe(422);
      expect(res.json().code).toBe("PAYMENT_AMOUNT_MISMATCH");
    }
    expect((await readBill(id))?.status).toBe("passed");
  });

  it("409 BILL_NOT_PASSED for a pending bill", async () => {
    const id = await seedBill({ status: "pending", stage: "accounts", accountsPassedBy: null });
    const res = await pay(id, RELEASER, NET.toString());
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("BILL_NOT_PASSED");
  });

  it("409 BILL_ALREADY_PAID for a second payment on a paid bill", async () => {
    const id = await seedBill({ status: "paid", releasedBy: RELEASER });
    const res = await pay(id, OTHER, NET.toString());
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("BILL_ALREADY_PAID");
  });

  it("409 PAYMENT_ALREADY_EXISTS while a payment for the bill is in flight (bill still 'passed')", async () => {
    const id = await seedBill();
    await scoped(TENANT, (tx) => tx.insert(financePayments).values({
      id: randomUUID(), tenantId: TENANT, billId: id, mode: "NEFT", amountMinor: NET, status: "initiated", createdBy: OTHER, updatedBy: OTHER,
    }));
    const res = await pay(id, RELEASER, NET.toString());
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("PAYMENT_ALREADY_EXISTS");
  });

  it("404 for an unknown bill, and 409 PAYER_IS_PASSER for the SECTION passer (not just the last actor)", async () => {
    expect((await pay(randomUUID(), RELEASER, NET.toString())).statusCode).toBe(404);
    const id = await seedBill();
    const res = await pay(id, SECTION, NET.toString());
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("PAYER_IS_PASSER");
    expect((await pay(id, LODGER, NET.toString())).json().code).toBe("MAKER_CHECKER_VIOLATION");
  });

  it("202 for a different officer paying the exact net of a passed bill", async () => {
    const id = await seedBill();
    expect((await pay(id, RELEASER, NET.toString())).statusCode).toBe(202);
  });
});

describe("D-F7 the releaser's actionable list (GET /v1/finance/bills?status=passed)", () => {
  it("leaves out bills the viewer lodged or passed (any stage, or legacy updated_by) and keeps the rest", async () => {
    const lodgedByViewer = await seedBill({ createdBy: RELEASER });
    const sectionByViewer = await seedBill({ sectionPassedBy: RELEASER });
    const accountsByViewer = await seedBill({ accountsPassedBy: RELEASER, updatedBy: RELEASER });
    const legacyByViewer = await seedBill({ sectionPassedBy: null, accountsPassedBy: null, updatedBy: RELEASER });
    const actionable = await seedBill();
    const pending = await seedBill({ status: "pending", stage: "accounts", accountsPassedBy: null });

    const res = await withApp((app) => app.inject({ method: "GET", url: "/v1/finance/bills?status=passed&limit=500", headers: headers(RELEASER) }));
    expect(res.statusCode).toBe(200);
    const ids = (res.json() as Array<{ id: string }>).map((b) => b.id);
    expect(ids).toContain(actionable);
    for (const hidden of [lodgedByViewer, sectionByViewer, accountsByViewer, legacyByViewer, pending]) expect(ids).not.toContain(hidden);

    // the unfiltered register is unchanged (tenant-wide)
    const all = await withApp((app) => app.inject({ method: "GET", url: "/v1/finance/bills?limit=500", headers: headers(RELEASER) }));
    const allIds = (all.json() as Array<{ id: string }>).map((b) => b.id);
    expect(allIds).toEqual(expect.arrayContaining([lodgedByViewer, actionable, pending]));
  });
});

describe("D-F3 stage actors are persisted by the consumers and reported", () => {
  it("lodged -> section pass -> accounts pass -> release records each actor on the bill and the payment context", async () => {
    const id = await seedBill({ status: "pending", stage: "section", sectionPassedBy: null, accountsPassedBy: null, updatedBy: LODGER });
    const q = new MemoryQueue({ maxAttempts: 1 });
    registerPaymentsConsumers(q);
    await q.start();
    const approve = (actorId: string, stage: string) => q.publish(COMMANDS.billApprove, {
      messageId: randomUUID(), type: COMMANDS.billApprove, tenantId: TENANT, actorId, correlationId: CORR, schemaVersion: "1.1",
      payload: { id, tenantId: TENANT, expectedStage: stage },
    });
    await approve(SECTION, "section");
    await q.drain();
    let bill = await readBill(id);
    expect(bill?.stage).toBe("accounts");
    expect(bill?.sectionPassedBy).toBe(SECTION);
    expect(bill?.sectionPassedAt).toBeTruthy();
    expect(bill?.accountsPassedBy).toBeNull();

    await approve(ACCOUNTS, "accounts");
    await q.drain();
    bill = await readBill(id);
    expect(q.dlq.length).toBe(0);
    expect(bill?.status).toBe("passed");
    expect(bill?.accountsPassedBy).toBe(ACCOUNTS);
    expect(bill?.sectionPassedBy).toBe(SECTION);

    // the consumer is authoritative too: the section passer cannot release
    const paymentId = randomUUID();
    const release = (actorId: string, pid: string) => q.publish(COMMANDS.paymentInitiate, {
      messageId: pid, type: COMMANDS.paymentInitiate, tenantId: TENANT, actorId, correlationId: CORR, schemaVersion: "1.0",
      payload: { id: pid, tenantId: TENANT, billId: id, ddoCode: "DDO12345", mode: "NEFT", amountMinor: NET.toString(), reason: REASON },
    });
    await release(SECTION, randomUUID());
    await q.drain();
    expect(q.dlq.at(-1)?.error).toMatch(/PAYER_IS_PASSER/);
    expect((await readBill(id))?.status).toBe("passed");

    await release(RELEASER, paymentId);
    await q.drain();
    await q.stop();
    bill = await readBill(id);
    expect(bill?.status).toBe("paid");
    expect(bill?.releasedBy).toBe(RELEASER);
    expect(bill?.releasedAt).toBeTruthy();

    const detail = await withApp((app) => app.inject({ method: "GET", url: `/v1/finance/bills/${id}`, headers: headers(OTHER, ["audit_officer"]) }));
    expect(detail.json()).toMatchObject({ createdBy: LODGER, sectionPassedBy: SECTION, accountsPassedBy: ACCOUNTS, releasedBy: RELEASER });

    const ctx = await withApp((app) => app.inject({ method: "GET", url: `/v1/finance/payments/${paymentId}/context`, headers: headers(OTHER) }));
    expect(ctx.statusCode).toBe(200);
    expect(ctx.json().approvedBy).toBe(RELEASER);
    expect(ctx.json().actors).toMatchObject({ lodgedBy: LODGER, sectionPassedBy: SECTION, accountsPassedBy: ACCOUNTS, releasedBy: RELEASER });
  });
});

describe("D-F8 concurrent double release is closed by the database", () => {
  it("two release commands for one bill: exactly one live payment, the loser dead-letters, the bill stays paid once", async () => {
    const id = await seedBill();
    const q = new MemoryQueue({ maxAttempts: 3 });
    registerPaymentsConsumers(q);
    await q.start();
    const pids = [randomUUID(), randomUUID()];
    // bypass the route (which would refuse the second): both commands are already on the queue
    await Promise.all(pids.map((pid, i) => q.publish(COMMANDS.paymentInitiate, {
      messageId: pid, type: COMMANDS.paymentInitiate, tenantId: TENANT, actorId: i === 0 ? RELEASER : OTHER, correlationId: CORR, schemaVersion: "1.0",
      payload: { id: pid, tenantId: TENANT, billId: id, ddoCode: "DDO12345", mode: "NEFT", amountMinor: NET.toString(), reason: REASON },
    })));
    await q.drain();
    await q.stop();
    const live = await scoped(TENANT, (tx) => tx.select().from(financePayments).where(eq(financePayments.billId, id)));
    expect(live.length).toBe(1);
    expect((await readBill(id))?.status).toBe("paid");
    expect(q.dlq.length).toBe(1);
    expect(q.dlq[0]?.attempts ?? 1).toBe(1); // non-retryable: not retried to exhaustion
    expect(q.dlq[0]?.error).toMatch(/BILL_NOT_PASSED|PAYMENT_ALREADY_EXISTS/);
    expect((await readBill(id))?.releasedBy).toBe(live[0]?.createdBy);
  });

  it("a failed/cancelled payment does NOT block re-pay, a LIVE one does (partial uq_finance_payments_tenant_bill, migration 0195)", async () => {
    const id = await seedBill();
    const ins = (status: string) => scoped(TENANT, (tx) => tx.insert(financePayments).values({
      id: randomUUID(), tenantId: TENANT, billId: id, mode: "NEFT", amountMinor: NET, status, createdBy: OTHER, updatedBy: OTHER,
    }));
    await ins("failed");
    await ins("cancelled");
    // the route pre-check lets a re-pay through when only dead rows exist
    expect((await pay(id, RELEASER, NET.toString())).json().code).not.toBe("PAYMENT_ALREADY_EXISTS");
    // a LIVE row still blocks a duplicate, in the DB ...
    await ins("initiated");
    await expect(ins("initiated")).rejects.toThrow(/uq_finance_payments_tenant_bill/);
    // ... and the route refuses it up front rather than letting the worker hit the index
    expect((await pay(id, RELEASER, NET.toString())).json().code).toBe("PAYMENT_ALREADY_EXISTS");
  });
});
