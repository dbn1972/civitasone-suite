/** DEF-25: the revenue receipt posting clears receivable only for accrued demands (BBPS + pre-deploy fallback). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";

type Handler = (msg: unknown) => Promise<void>;
const m = vi.hoisted(() => ({
  enqueue: vi.fn(async (..._a: unknown[]) => undefined),
  apply: vi.fn(async (..._a: unknown[]) => ({ cleared: 0n, parked: 0n }) as { cleared: bigint; parked: bigint }),
  basis: { current: "accrual" as "accrual" | "cash" },
}));
vi.mock("../../shared/db.js", () => ({ db: { transaction: async (cb: (t: unknown) => Promise<void>) => { await cb({}); } } }));
vi.mock("../../shared/outbox.js", () => ({ enqueue: m.enqueue, markProcessed: vi.fn(async () => true) }));
vi.mock("../approvals/repo.js", () => ({ loadSettingsTx: async () => ({ accountingBasis: m.basis.current }) }));
vi.mock("../revenue-gl/receivable-ledger.js", () => ({ applyReceiptTx: m.apply }));

import { registerRevenueBillingConsumers } from "./consumer.js";
import { CONSUMED_EVENTS } from "../../topics.js";

const TENANT = "10000000-aaaa-4000-8000-000000000001";
let handler: Handler;
beforeEach(() => {
  m.enqueue.mockClear(); m.apply.mockReset(); m.apply.mockResolvedValue({ cleared: 0n, parked: 0n }); m.basis.current = "accrual";
  registerRevenueBillingConsumers({ subscribe: (t: string, h: Handler) => { if (t === CONSUMED_EVENTS.revenueReceiptCaptured) handler = h; } } as never);
});
const deliver = (payload: Record<string, unknown>) =>
  handler({ messageId: randomUUID(), tenantId: TENANT, actorId: "a", correlationId: "c", payload });
const lines = () => ((m.enqueue.mock.calls.find((c) => (c[1] as { topic: string }).topic === "finance.gl.post")![1] as { payload: { lines: Array<{ accountCode: string; creditMinor: string }> } }).payload.lines);

describe("revenue.receipt.captured -> GL (DEF-25)", () => {
  it("BBPS receipt (assessee only, no demandId) clears the assessee's accrued demands and the surplus is income", async () => {
    m.apply.mockResolvedValue({ cleared: 600n, parked: 0n });
    await deliver({ receiptId: "bbps-1", assesseeId: "as-1", amountMinor: "1000" });
    expect(m.apply).toHaveBeenCalledWith(expect.anything(), TENANT, { receiptId: "bbps-1", amount: 1000n, demandId: undefined, assesseeId: "as-1" });
    expect(lines().map((l) => [l.accountCode, l.creditMinor])).toEqual([["1100", "0"], ["1300", "600"], ["4001", "400"]]);
  });

  it("a demand with a ledger row but nothing left to clear falls back to Cr 4001 -- no dangling 1300", async () => {
    await deliver({ receiptId: "r-2", assesseeId: "as-1", demandId: "old", amountMinor: "1000" });
    expect(lines().map((l) => l.accountCode)).toEqual(["1100", "4001"]);
  });

  it("a receipt that beat its demand's accrual (parked) credits 1300, never income", async () => {
    m.apply.mockResolvedValue({ cleared: 0n, parked: 1000n });
    await deliver({ receiptId: "r-4", assesseeId: "as-1", demandId: "early", amountMinor: "1000" });
    expect(lines().map((l) => [l.accountCode, l.creditMinor])).toEqual([["1100", "0"], ["1300", "1000"]]);
  });

  it("cash basis never touches the receivable", async () => {
    m.basis.current = "cash";
    await deliver({ receiptId: "r-3", assesseeId: "as-1", demandId: "d", amountMinor: "1000" });
    expect(m.apply).not.toHaveBeenCalled();
    expect(lines().map((l) => l.accountCode)).toEqual(["1100", "4001"]);
  });
});
