/**
 * DEF-24 (refund payouts reach the ledger) and DEF-25 (municipal demand / write-off / waiver / adjustment).
 * Drives the real consumers through an in-memory queue with the infrastructure mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { NonRetryableError } from "@civitasone/queue";

type Handler = (msg: unknown) => Promise<void>;
class TestMemoryQueue {
  handlers = new Map<string, Handler[]>();
  subscribe(topic: string, handler: Handler): void { this.handlers.set(topic, [...(this.handlers.get(topic) ?? []), handler]); }
  async deliver(topic: string, msg: unknown): Promise<void> { for (const h of this.handlers.get(topic) ?? []) await h(msg); }
}

const m = vi.hoisted(() => ({
  enqueue: vi.fn(async (..._a: unknown[]) => undefined),
  markProcessed: vi.fn(async () => true),
  spine: vi.fn(async (..._a: unknown[]) => "journal-id"),
  captureError: vi.fn(),
  basis: { current: "accrual" as "accrual" | "cash" },
}));

vi.mock("../../shared/db.js", () => {
  const tx = async (cb: (t: unknown) => Promise<void>) => { await cb({}); };
  return { scopedRead: tx, db: { transaction: tx } };
});
vi.mock("../../shared/outbox.js", () => ({ enqueue: m.enqueue, markProcessed: m.markProcessed }));
vi.mock("../../shared/infra.js", () => ({ cache: { invalidateResource: vi.fn(async () => undefined) } }));
vi.mock("../gl/spine.js", () => ({ enqueueSpineJournal: m.spine }));
vi.mock("../approvals/repo.js", () => ({ loadSettingsTx: async () => ({ accountingBasis: m.basis.current }) }));
vi.mock("../budget/repo.js", () => ({ findHeadByCodeTx: vi.fn() }));
vi.mock("@civitasone/observability", () => ({ captureError: m.captureError }));

import { registerRefundPayoutConsumers } from "./refund-payout-consumer.js";
import { registerRevenueReceivableConsumers } from "./receivable-consumer.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { payoutLines, receivableLines, parsePayout, positiveMinor } from "./posting.js";

const TENANT = "10000000-aaaa-4000-8000-000000000001";
const ACTOR = "20000000-bbbb-4000-8000-000000000001";
const envelope = (topic: string, payload: Record<string, unknown>) =>
  ({ messageId: randomUUID(), type: topic, tenantId: TENANT, actorId: ACTOR, correlationId: randomUUID(), schemaVersion: "1.0", payload });
const sum = (ls: Array<{ debitMinor: bigint | number | string; creditMinor: bigint | number | string }>, k: "debitMinor" | "creditMinor") => ls.reduce((a, l) => a + BigInt(l[k]), 0n);
const journal = () => (m.spine.mock.calls[0]![1] as { sourceKey: string; type: string; lines: Array<{ accountCode: string; debitMinor: bigint; creditMinor: bigint }> });

beforeEach(() => { m.enqueue.mockClear(); m.spine.mockClear(); m.captureError.mockClear(); m.markProcessed.mockResolvedValue(true); m.basis.current = "accrual"; });

describe("DEF-24 refund payout -> GL", () => {
  const q = () => { const queue = new TestMemoryQueue(); registerRefundPayoutConsumers(queue as never); return queue; };

  it("posts Dr contra-revenue / Cr bank for a completed payout, keyed on the disbursement", async () => {
    await q().deliver(CONSUMED_EVENTS.refundDisbursementCompleted, envelope(CONSUMED_EVENTS.refundDisbursementCompleted, {
      disbursementId: "d-1", amountMinor: "125000", currency: "INR", requestNumber: "RFD-2026-0001",
    }));
    const j = journal();
    expect(j.sourceKey).toBe("refund_payout:d-1");
    expect(j.type).toBe("revenue_refund");
    expect(j.lines.map((l) => [l.accountCode, l.debitMinor, l.creditMinor])).toEqual([["4090", 125000n, 0n], ["1100", 0n, 125000n]]);
  });

  it("posts the exact opposite for a reversal, under its own source key", async () => {
    await q().deliver(CONSUMED_EVENTS.refundDisbursementReversed, envelope(CONSUMED_EVENTS.refundDisbursementReversed, { disbursementId: "d-1", amountMinor: 125000 }));
    const j = journal();
    expect(j.sourceKey).toBe("refund_payout_reversal:d-1");
    expect(j.lines.map((l) => [l.accountCode, l.debitMinor, l.creditMinor])).toEqual([["1100", 125000n, 0n], ["4090", 0n, 125000n]]);
  });

  it("an already-processed message posts nothing", async () => {
    m.markProcessed.mockResolvedValue(false);
    await q().deliver(CONSUMED_EVENTS.refundDisbursementCompleted, envelope(CONSUMED_EVENTS.refundDisbursementCompleted, { disbursementId: "d-1", amountMinor: "5" }));
    expect(m.spine).not.toHaveBeenCalled();
  });

  it("a malformed payload (no amount) is alerted and dead-lettered, never silently dropped", async () => {
    await expect(q().deliver(CONSUMED_EVENTS.refundDisbursementCompleted, envelope(CONSUMED_EVENTS.refundDisbursementCompleted, { disbursementId: "d-1" })))
      .rejects.toBeInstanceOf(NonRetryableError);
    expect(m.captureError).toHaveBeenCalled();
    expect(m.spine).not.toHaveBeenCalled();
  });

  it("payout lines balance in both directions; parsing rejects zero / negative / fractional paise", () => {
    for (const rev of [false, true]) { const ls = payoutLines(77n, "x", rev); expect(sum(ls, "debitMinor")).toBe(sum(ls, "creditMinor")); }
    expect(parsePayout({ disbursementId: "d", amountMinor: "0" })).toBeNull();
    expect(parsePayout({ disbursementId: "d", amountMinor: "-5" })).toBeNull();
    expect(parsePayout({ disbursementId: "d", amountMinor: "1.5" })).toBeNull();
    expect(parsePayout({ disbursementId: "d", amountMinor: 900 })).toEqual({ disbursementId: "d", amount: 900n });
    expect(positiveMinor("123456789012345678")).toBe(123456789012345678n);
  });
});

describe("DEF-25 municipal receivables -> GL", () => {
  const q = () => { const queue = new TestMemoryQueue(); registerRevenueReceivableConsumers(queue as never); return queue; };

  it("accrual: a raised demand books Dr receivable / Cr revenue income", async () => {
    await q().deliver(CONSUMED_EVENTS.revenueDemandRaised, envelope(CONSUMED_EVENTS.revenueDemandRaised, { demandId: "dm-1", assesseeId: "a-1", netMinor: "450000" }));
    const j = journal();
    expect(j.sourceKey).toBe("revenue_demand:dm-1");
    expect(j.lines.map((l) => [l.accountCode, l.debitMinor, l.creditMinor])).toEqual([["1300", 450000n, 0n], ["4001", 0n, 450000n]]);
  });

  it("accrual: write-off and waiver release the receivable against contra-revenue", async () => {
    const queue = q();
    await queue.deliver(CONSUMED_EVENTS.revenueWriteOffApplied, envelope(CONSUMED_EVENTS.revenueWriteOffApplied, { writeOffId: "w-1", amountMinor: "10000" }));
    expect(journal().sourceKey).toBe("revenue_write_off:w-1");
    expect(journal().lines.map((l) => [l.accountCode, l.debitMinor, l.creditMinor])).toEqual([["4090", 10000n, 0n], ["1300", 0n, 10000n]]);
    m.spine.mockClear();
    await queue.deliver(CONSUMED_EVENTS.revenueWaiverApplied, envelope(CONSUMED_EVENTS.revenueWaiverApplied, { waiverId: "v-1", demandId: "dm-1", amountMinor: "2500" }));
    expect(journal().sourceKey).toBe("revenue_waiver:v-1");
    expect(journal().lines.map((l) => [l.accountCode, l.debitMinor, l.creditMinor])).toEqual([["4090", 2500n, 0n], ["1300", 0n, 2500n]]);
  });

  it("cash basis: demand / write-off / waiver are a memorandum only -- no journal", async () => {
    m.basis.current = "cash";
    const queue = q();
    await queue.deliver(CONSUMED_EVENTS.revenueDemandRaised, envelope(CONSUMED_EVENTS.revenueDemandRaised, { demandId: "dm-1", netMinor: "450000" }));
    await queue.deliver(CONSUMED_EVENTS.revenueWriteOffApplied, envelope(CONSUMED_EVENTS.revenueWriteOffApplied, { writeOffId: "w-1", amountMinor: "10000" }));
    await queue.deliver(CONSUMED_EVENTS.revenueWaiverApplied, envelope(CONSUMED_EVENTS.revenueWaiverApplied, { waiverId: "v-1", amountMinor: "10" }));
    expect(m.spine).not.toHaveBeenCalled();
    const actions = m.enqueue.mock.calls.map((c) => (c[1] as { payload: { action: string } }).payload.action);
    expect(actions).toEqual(["revenue_demand_memorandum", "revenue_write_off_memorandum", "revenue_waiver_memorandum"]);
  });

  it("an inter-demand adjustment is GL-neutral: audited, not journalled", async () => {
    await q().deliver(CONSUMED_EVENTS.revenueAdjustmentApplied, envelope(CONSUMED_EVENTS.revenueAdjustmentApplied, { adjustmentId: "adj-1", fromDemandId: "a", toDemandId: "b", amountMinor: "100" }));
    expect(m.spine).not.toHaveBeenCalled();
    expect((m.enqueue.mock.calls[0]![1] as { payload: { action: string } }).payload.action).toBe("revenue_adjustment_gl_neutral");
  });

  it("a fully-rebated (zero) demand books nothing and is not an error; a missing id is dead-lettered", async () => {
    const queue = q();
    await queue.deliver(CONSUMED_EVENTS.revenueDemandRaised, envelope(CONSUMED_EVENTS.revenueDemandRaised, { demandId: "dm-0", netMinor: "0" }));
    expect(m.spine).not.toHaveBeenCalled();
    await expect(queue.deliver(CONSUMED_EVENTS.revenueWaiverApplied, envelope(CONSUMED_EVENTS.revenueWaiverApplied, { amountMinor: "10" }))).rejects.toBeInstanceOf(NonRetryableError);
  });

  it("receivable lines balance for every kind", () => {
    for (const k of ["demand", "write_off", "waiver"] as const) { const ls = receivableLines(k, 999n, "x"); expect(sum(ls, "debitMinor")).toBe(sum(ls, "creditMinor")); }
  });
});
