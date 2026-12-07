/**
 * DEF-02 - finance-service emits finance.payment.confirmed ONLY when a challan
 * that carries a municipal back-link is matched to a real bank-statement credit.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryQueue } from "@civitasone/queue";
import { parsePaymentConfirmed } from "@civitasone/events";

const { enqueued, confirmationMock, markReconciledMock, matchBasis } = vi.hoisted(() => ({
  matchBasis: { value: "reference+amount" },
  enqueued: [] as Array<{ topic: string; payload: unknown }>,
  confirmationMock: vi.fn(),
  markReconciledMock: vi.fn(async () => true),
}));

vi.mock("../src/shared/db.js", () => ({
  scopedRead: vi.fn(),
  db: { transaction: vi.fn(async (cb: (tx: unknown) => Promise<void>) => { await cb({}); }) },
}));
vi.mock("../src/shared/outbox.js", () => ({
  enqueue: vi.fn(async (_tx: unknown, m: { topic: string; payload: unknown }) => { enqueued.push({ topic: m.topic, payload: m.payload }); }),
  markProcessed: vi.fn(async () => true),
}));
vi.mock("../src/shared/infra.js", () => ({ cache: { invalidateResource: vi.fn(async () => undefined) } }));
vi.mock("../src/modules/bank-recon/repo.js", () => ({
  findStatementTx: vi.fn(async () => ({ id: "s1", bankAccountId: "ba1" })),
  linesForStatement: vi.fn(async () => [
    { id: "L1", direction: "credit", amountMinor: 250000n, lineDate: "2026-12-01", reference: "UTR998877", matched: false },
  ]),
  unreconciledPaymentsTx: vi.fn(async () => []),
  unreconciledChallansTx: vi.fn(async () => [{ id: "CH1", amountMinor: 250000n, date: "2026-12-01", reference: "CHLN/1" }]),
  markPaymentReconciled: vi.fn(async () => true),
  markChallanReconciled: markReconciledMock,
  markLineMatched: vi.fn(async () => undefined),
  findChallanConfirmationTx: confirmationMock,
}));
vi.mock("../src/modules/bank-recon/domain.js", () => ({
  autoMatch: vi.fn((lines: Array<{ direction: string }>) =>
    lines.some((l) => l.direction === "credit") ? [{ lineId: "L1", bookId: "CH1", basis: matchBasis.value }] : []),
}));

import { registerBankReconConsumers } from "../src/modules/bank-recon/consumer.js";

const TENANT = "10000000-aaaa-4000-8000-000000000001";
const ACTOR = "20000000-bbbb-4000-8000-000000000001";

async function reconcile() {
  const q = new MemoryQueue();
  registerBankReconConsumers(q);
  await q.start();
  await q.publish("finance.bank_statement.reconcile", {
    messageId: "00000000-0000-4000-8000-0000000000a1", type: "finance.bank_statement.reconcile",
    tenantId: TENANT, actorId: ACTOR, correlationId: "c1", schemaVersion: "1.0",
    payload: { id: "s1", tenantId: TENANT },
  });
  await new Promise((r) => setTimeout(r, 100));
  await q.stop();
}

describe("DEF-02 finance emits finance.payment.confirmed on bank-matched municipal challans", () => {
  beforeEach(() => { markReconciledMock.mockClear(); matchBasis.value = "reference+amount"; enqueued.length = 0; confirmationMock.mockReset(); markReconciledMock.mockResolvedValue(true); });

  it("emits a well-formed confirmation carrying the back-link, amount and bank reference", async () => {
    confirmationMock.mockResolvedValue({ id: "CH1", challanNo: "CHLN/1", amountMinor: 250000n, currency: "INR", sourceService: "trade", sourceRef: "app-1" });
    await reconcile();
    const ev = enqueued.filter((e) => e.topic === "finance.payment.confirmed");
    expect(ev).toHaveLength(1);
    const p = parsePaymentConfirmed(ev[0]!.payload)!;
    expect(p).toMatchObject({ sourceService: "trade", sourceRef: "app-1", amountMinor: "250000", bankReference: "UTR998877", challanId: "CH1", tenantId: TENANT });
  });

  it("emits nothing for a challan with no cross-service back-link", async () => {
    confirmationMock.mockResolvedValue(null);
    await reconcile();
    expect(enqueued.some((e) => e.topic === "finance.payment.confirmed")).toBe(false);
  });

  it("emits nothing when the challan was already reconciled (lost the race)", async () => {
    markReconciledMock.mockResolvedValue(false);
    confirmationMock.mockResolvedValue({ id: "CH1", challanNo: "CHLN/1", amountMinor: 250000n, currency: "INR", sourceService: "trade", sourceRef: "app-1" });
    await reconcile();
    expect(enqueued.some((e) => e.topic === "finance.payment.confirmed")).toBe(false);
  });

  it("does NOT auto-confirm a back-linked challan on an amount+date-only match (left for manual reconciliation)", async () => {
    matchBasis.value = "amount+date";
    confirmationMock.mockResolvedValue({ id: "CH1", challanNo: "CHLN/1", amountMinor: 250000n, currency: "INR", sourceService: "trade", sourceRef: "app-1" });
    await reconcile();
    expect(enqueued.some((e) => e.topic === "finance.payment.confirmed")).toBe(false);
    expect(markReconciledMock).not.toHaveBeenCalled();
  });

  it("non-back-linked challans keep amount+date auto-matching (no event)", async () => {
    matchBasis.value = "amount+date";
    confirmationMock.mockResolvedValue(null);
    await reconcile();
    expect(markReconciledMock).toHaveBeenCalled();
    expect(enqueued.some((e) => e.topic === "finance.payment.confirmed")).toBe(false);
  });
});
