/**
 * MUN-09 / DEF-02 variant - POST /v1/revenue/receipts must not capture a
 * gateway-backed channel from a typed reference.
 *
 * Mock-based (no DATABASE_URL needed): a recording fake transaction captures
 * every insert so we can assert what was and was not booked. Uses the REAL
 * collection domain + schemas.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getTableName } from "drizzle-orm";

type Ins = { table: string; values: Record<string, unknown> };
const inserts: Ins[] = [];
const enqueued: Array<{ topic: string; payload: Record<string, unknown> }> = [];

function makeTx() {
  const chain = (rows: unknown[]) => {
    const c: any = {
      returning: async () => rows,
      onConflictDoNothing: () => c,
      then: (res: (v: unknown) => unknown) => Promise.resolve(rows).then(res),
    };
    return c;
  };
  return {
    insert: (table: any) => ({
      values: (values: Record<string, unknown>) => {
        inserts.push({ table: getTableName(table), values });
        return chain([{ id: "row-1" }]);
      },
    }),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
    update: () => ({
      set: () => ({
        where: () => chain([{ id: "bbps-row-1", assesseeId: "assessee-1", channel: "bbps" }]),
      }),
    }),
    execute: vi.fn(),
  };
}

vi.mock("../src/shared/db.js", () => ({
  db: { transaction: vi.fn(async (fn: any) => fn(makeTx())) },
}));
vi.mock("../src/shared/outbox.js", () => ({
  markProcessed: vi.fn().mockResolvedValue(true),
  enqueue: vi.fn(async (_tx: unknown, e: { topic: string; payload: Record<string, unknown> }) => { enqueued.push(e); }),
}));
vi.mock("../src/shared/infra.js", () => ({
  cache: { invalidate: vi.fn().mockResolvedValue(undefined), getOrLoad: vi.fn() },
  queue: { subscribe: vi.fn(), publish: vi.fn(), start: vi.fn(), stop: vi.fn() },
}));
vi.mock("../src/modules/collection/repo.js", () => ({
  getDemandBalanceTx: vi.fn().mockResolvedValue(500000n),
  getMovableForDemandTx: vi.fn(),
}));
vi.mock("../src/modules/bbps/repo.js", () => ({
  getDcbOutstandingTx: vi.fn(),
  getOutstandingByAssesseeIdTx: vi.fn().mockResolvedValue(500000n),
}));
vi.mock("../src/modules/collection/receipt-no.js", () => ({
  nextReceiptNoTx: vi.fn().mockResolvedValue("RCT-2026-27-00000001"),
}));

import { registerCollectionConsumers } from "../src/modules/collection/consumer.js";
import { registerBbpsConsumers } from "../src/modules/bbps/consumer.js";
import { requiresGatewayConfirmation, financialYearOf } from "../src/modules/collection/domain.js";
import { createReceiptBody } from "../src/modules/collection/validators.js";

type Handler = (msg: any) => Promise<void>;
const handlers: Record<string, Handler> = {};
const queue = { subscribe: (t: string, h: Handler) => { handlers[t] = h; } } as any;

const msg = (payload: Record<string, unknown>) => ({
  messageId: "m-1", tenantId: "t-1", actorId: "a-1", correlationId: "c-1", payload,
});
const receiptPayload = (channel: string, reference: string) => ({
  assesseeId: "assessee-1", demandId: "demand-1", amountMinor: "100000", channel, reference,
});
const booked = () => inserts.filter((i) => i.table === "receipts" || i.table === "dcb_entries");

beforeEach(() => {
  inserts.length = 0; enqueued.length = 0;
  registerCollectionConsumers(queue);
  registerBbpsConsumers(queue);
});

describe("receipt channel classification", () => {
  it("cash-style channels are immediate; gateway and unknown channels need confirmation", () => {
    for (const c of ["counter", "cheque", "dd", "pos", "online", "upi", "netbanking", "card"]) expect(requiresGatewayConfirmation(c)).toBe(false);
    for (const c of ["bbps", "made-up"]) expect(requiresGatewayConfirmation(c)).toBe(true);
  });
  it("route validator accepts only the known channel set", () => {
    const base = { assesseeId: crypto.randomUUID(), demandId: crypto.randomUUID(), amountMinor: "1", reference: "R1" };
    expect(createReceiptBody.safeParse({ ...base, channel: "bbps" }).success).toBe(true);
    expect(createReceiptBody.safeParse({ ...base, channel: "counter" }).success).toBe(true);
    expect(createReceiptBody.safeParse({ ...base, channel: "carrier-pigeon" }).success).toBe(false);
  });
  it("financial year is Apr-Mar", () => {
    expect(financialYearOf(new Date("2026-12-10T00:00:00Z"))).toBe("2026-27");
    expect(financialYearOf(new Date("2027-03-31T00:00:00Z"))).toBe("2026-27");
    expect(financialYearOf(new Date("2027-04-01T00:00:00Z"))).toBe("2027-28");
    // IST boundary: 18:30 UTC on 31-Mar is already 00:00 1-Apr in India.
    expect(financialYearOf(new Date("2027-03-31T18:29:59Z"))).toBe("2026-27");
    expect(financialYearOf(new Date("2027-03-31T18:30:00Z"))).toBe("2027-28");
  });
});

describe("receiptCreate: bbps (gateway-backed) is never captured from a typed reference", () => {
  for (const channel of ["bbps"]) {
    it(`${channel}: parks a pending BBPS pay row; no receipt, no DCB reduction, no captured event`, async () => {
      await handlers["revenue.receipt.create"]!(msg(receiptPayload(channel, "MADE-UP-REF-1")));

      expect(booked()).toHaveLength(0);
      expect(enqueued.map((e) => e.topic)).not.toContain("revenue.receipt.captured");
      const parked = inserts.filter((i) => i.table === "bbps_transactions");
      expect(parked).toHaveLength(1);
      expect(parked[0]!.values).toMatchObject({
        tenantId: "t-1", bbpsTxnId: "MADE-UP-REF-1", assesseeId: "assessee-1",
        amountMinor: 100000n, channel, status: "pending", requestType: "pay",
      });
      expect(enqueued.find((e) => e.topic === "audit.event.record")!.payload).toMatchObject({
        outcome: "pending_gateway_confirmation",
      });
    });
  }
});

describe("receiptCreate: officer-recorded channels capture immediately", () => {
  for (const channel of ["counter", "cheque", "dd", "pos", "online", "upi", "netbanking", "card"]) {
    it(`${channel}: receipt + DCB entry + captured event + receipt_no, nothing parked`, async () => {
      await handlers["revenue.receipt.create"]!(msg(receiptPayload(channel, `REF-${channel}`)));
      expect(inserts.find((i) => i.table === "receipts")!.values).toMatchObject({ channel, receiptNo: "RCT-2026-27-00000001" });
      expect(inserts.some((i) => i.table === "dcb_entries")).toBe(true);
      expect(inserts.some((i) => i.table === "bbps_transactions")).toBe(false);
      expect(enqueued.map((e) => e.topic)).toContain("revenue.receipt.captured");
    });
  }
});

describe("receiptCreate: counter (cash) detail", () => {
  it("counter (cash) captures immediately with a receipt number", async () => {
    await handlers["revenue.receipt.create"]!(msg(receiptPayload("counter", "CASH-1")));

    const receipt = inserts.find((i) => i.table === "receipts")!;
    expect(receipt.values).toMatchObject({ channel: "counter", receiptNo: "RCT-2026-27-00000001" });
    expect(receipt.values).not.toHaveProperty("status", "pending");
    const dcb = inserts.find((i) => i.table === "dcb_entries")!;
    expect(dcb.values).toMatchObject({ entryType: "collection", amountMinor: 100000n, balanceMinor: 400000n });
    expect(inserts.some((i) => i.table === "bbps_transactions")).toBe(false);
    const captured = enqueued.find((e) => e.topic === "revenue.receipt.captured")!;
    expect(captured.payload).toMatchObject({ channel: "counter", receiptNo: "RCT-2026-27-00000001" });
  });
});

describe("bbpsConfirmPayment is the only path that captures the parked gateway receipt", () => {
  it("a verified confirmation books the receipt (with receipt_no), DCB entry and captured event", async () => {
    await handlers["revenue.bbps.confirm_payment"]!(
      msg({ bbpsTxnId: "MADE-UP-REF-1", gatewayRef: "GW-77", amountMinor: "100000", outcome: "success" }),
    );

    const receipt = inserts.find((i) => i.table === "receipts")!;
    expect(receipt.values).toMatchObject({ channel: "bbps", reference: "GW-77", receiptNo: "RCT-2026-27-00000001" });
    expect(inserts.some((i) => i.table === "dcb_entries")).toBe(true);
    expect(enqueued.find((e) => e.topic === "revenue.receipt.captured")!.payload).toMatchObject({
      receiptNo: "RCT-2026-27-00000001", gatewayRef: "GW-77",
    });
  });
});
