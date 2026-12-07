/**
 * DEF-02: cross-confirmation guard, exercised through the REAL consumer + REAL autoMatch (only the
 * repo/db/outbox edges are faked), so reverting the consumer gate or the strict matcher fails these.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryQueue } from "@civitasone/queue";

const { enqueued, state } = vi.hoisted(() => ({
  enqueued: [] as Array<{ topic: string; payload: any }>,
  state: { lineRef: null as string | null, reconciled: [] as string[] },
}));

const challans = [
  { id: "CH-A", amountMinor: 500000n, date: "2026-12-01", reference: "CHLN/2026-27/000001", backLinked: true, src: "app-A" },
  { id: "CH-B", amountMinor: 500000n, date: "2026-12-01", reference: "CHLN/2026-27/000002", backLinked: true, src: "app-B" },
];

vi.mock("../src/shared/db.js", () => ({
  scopedRead: vi.fn(),
  db: { transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) => { await cb({}); }) },
}));
vi.mock("../src/shared/outbox.js", () => ({
  enqueue: vi.fn(async (_tx: unknown, m: { topic: string; payload: any }) => { enqueued.push({ topic: m.topic, payload: m.payload }); }),
  markProcessed: vi.fn(async () => true),
}));
vi.mock("../src/shared/infra.js", () => ({ cache: { invalidateResource: vi.fn(async () => undefined) } }));
vi.mock("../src/modules/bank-recon/repo.js", () => ({
  findStatementTx: vi.fn(async () => ({ id: "s1", bankAccountId: "ba1" })),
  linesForStatement: vi.fn(async () => [
    { id: "L1", direction: "credit", amountMinor: 500000n, lineDate: "2026-12-01", reference: state.lineRef, matched: false },
  ]),
  unreconciledPaymentsTx: vi.fn(async () => []),
  unreconciledChallansTx: vi.fn(async () => challans),
  markPaymentReconciled: vi.fn(async () => true),
  markChallanReconciled: vi.fn(async (_tx: unknown, id: string) => { state.reconciled.push(id); return true; }),
  markLineMatched: vi.fn(async () => undefined),
  findChallanConfirmationTx: vi.fn(async (_tx: unknown, _t: string, id: string) => {
    const c = challans.find((x) => x.id === id)!;
    return { id: c.id, challanNo: c.reference, amountMinor: c.amountMinor, currency: "INR", sourceService: "trade", sourceRef: c.src };
  }),
}));

import { registerBankReconConsumers } from "../src/modules/bank-recon/consumer.js";
import { autoMatch } from "../src/modules/bank-recon/domain.js";

async function reconcile(lineRef: string | null) {
  state.lineRef = lineRef;
  const q = new MemoryQueue();
  registerBankReconConsumers(q);
  await q.start();
  await q.publish("finance.bank_statement.reconcile", {
    messageId: crypto.randomUUID(), type: "finance.bank_statement.reconcile", tenantId: "10000000-aaaa-4000-8000-000000000001",
    actorId: "20000000-bbbb-4000-8000-000000000001", correlationId: "c", schemaVersion: "1.0", payload: { id: "s1", tenantId: "10000000-aaaa-4000-8000-000000000001" },
  });
  await new Promise((r) => setTimeout(r, 100));
  await q.stop();
  return enqueued.filter((e) => e.topic === "finance.payment.confirmed").map((e) => e.payload.sourceRef);
}

describe("DEF-02 same-amount back-linked challans are never cross-confirmed (real consumer path)", () => {
  beforeEach(() => { enqueued.length = 0; state.reconciled.length = 0; });

  it("no reference -> confirms neither", async () => {
    expect(await reconcile(null)).toEqual([]);
    expect(state.reconciled).toEqual([]);
  });
  it.each(["CHLN", "000001", "2026", "000", "CHLN/2026-27"])("short/partial substring remark %s -> confirms neither", async (ref) => {
    expect(await reconcile(ref)).toEqual([]);
    expect(state.reconciled).toEqual([]);
  });
  it("a remark containing B's FULL challan number confirms ONLY B", async () => {
    expect(await reconcile("UPI payment CHLN/2026-27/000002 thanks")).toEqual(["app-B"]);
    expect(state.reconciled).toEqual(["CH-B"]);
  });
  it("a remark containing BOTH full challan numbers is ambiguous -> confirms neither", async () => {
    expect(await reconcile("CHLN/2026-27/000001 CHLN/2026-27/000002")).toEqual([]);
  });
  it("matcher unit: strict min-length guard rejects a short back-linked challan number", () => {
    const pairs = autoMatch(
      [{ id: "L", amountMinor: 1n, direction: "credit", date: "2026-12-01", reference: "AB12" }],
      [{ id: "X", amountMinor: 1n, date: "2026-12-01", reference: "AB12", strictRef: true }],
    );
    expect(pairs.filter((p) => p.basis === "reference+amount")).toHaveLength(0);
  });
  it("matcher unit: non-back-linked behaviour is unchanged (bidirectional substring)", () => {
    const pairs = autoMatch(
      [{ id: "L", amountMinor: 1n, direction: "credit", date: "2026-12-01", reference: "000002" }],
      [{ id: "X", amountMinor: 1n, date: "2026-12-01", reference: "CHLN/2026-27/000002" }],
    );
    expect(pairs[0]?.basis).toBe("reference+amount");
  });
});
