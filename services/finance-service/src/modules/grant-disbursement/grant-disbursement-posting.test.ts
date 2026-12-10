/** PRJ-08 pure/mocked: only a successful grant release posts; Dr/Cr; fund tag only when fund accounting is on; idempotency key. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { NonRetryableError } from "@civitasone/queue";

type Handler = (msg: unknown) => Promise<void>;
class Q { h = new Map<string, Handler[]>(); subscribe(t: string, f: Handler): void { this.h.set(t, [...(this.h.get(t) ?? []), f]); }
  async deliver(t: string, m: unknown): Promise<void> { for (const f of this.h.get(t) ?? []) await f(m); } }
const m = vi.hoisted(() => ({
  enqueue: vi.fn(async (..._a: unknown[]) => undefined), markProcessed: vi.fn(async () => true),
  spine: vi.fn(async (..._a: unknown[]) => "j"), fundOn: { v: false }, captureError: vi.fn(),
}));
vi.mock("../../shared/db.js", () => ({ db: { transaction: async (cb: (t: unknown) => Promise<void>) => { await cb({}); } } }));
vi.mock("../../shared/outbox.js", () => ({ enqueue: m.enqueue, markProcessed: m.markProcessed }));
vi.mock("../../shared/infra.js", () => ({ cache: { invalidateResource: vi.fn(async () => undefined) } }));
vi.mock("../gl/spine.js", () => ({ enqueueSpineJournal: m.spine }));
vi.mock("../approvals/posting-settings.js", () => ({ loadPostingSettingsTx: async () => ({ fundAccounting: m.fundOn.v }) }));
vi.mock("@civitasone/observability", () => ({ captureError: m.captureError }));
import { registerGrantDisbursementConsumers } from "./consumer.js";
import { EVENTS } from "../../topics.js";

const FUND = randomUUID(), DISB = randomUUID(), TENANT = randomUUID();
const msg = (payload: Record<string, unknown>) => ({ messageId: randomUUID(), tenantId: TENANT, actorId: randomUUID(), correlationId: "c", payload });
const grant = { disbursementId: DISB, pfmsTxnId: "P1", amountMinor: "250000", mode: "NEFT", outcome: "success" };
let q: Q;
beforeEach(() => { vi.clearAllMocks(); m.fundOn.v = false; m.markProcessed.mockResolvedValue(true); q = new Q(); registerGrantDisbursementConsumers(q as never); });
const call = () => m.spine.mock.calls[0]![1] as { sourceKey: string; type: string; lines: Array<Record<string, unknown>> };

describe("PRJ-08 grant disbursement GL posting", () => {
  it("posts Dr Grants-in-Aid Disbursed (5600) / Cr Bank (1100), keyed on the disbursement id", async () => {
    await q.deliver(EVENTS.paymentMade, msg(grant));
    expect(m.spine).toHaveBeenCalledTimes(1);
    const j = call();
    expect(j.sourceKey).toBe(`grant_disbursement:${DISB}`);
    expect(j.type).toBe("payment");
    expect(j.lines.map((l) => [l.accountCode, l.debitMinor, l.creditMinor])).toEqual([["5600", 250000n, 0n], ["1100", 0n, 250000n]]);
    expect(j.lines.every((l) => !("fundId" in l))).toBe(true);
  });
  it("fund accounting OFF: a fundId on the event is NOT stamped (no FUND_ACCOUNTING_DISABLED refusal)", async () => {
    await q.deliver(EVENTS.paymentMade, msg({ ...grant, fundId: FUND }));
    expect(call().lines.every((l) => !("fundId" in l))).toBe(true);
  });
  it("fund accounting ON + fundId: both lines carry the fund", async () => {
    m.fundOn.v = true;
    await q.deliver(EVENTS.paymentMade, msg({ ...grant, fundId: FUND }));
    expect(call().lines.map((l) => l.fundId)).toEqual([FUND, FUND]);
  });
  it("fund accounting ON, scheme without a fund: untagged (the GL seam defaults to GENERAL)", async () => {
    m.fundOn.v = true;
    await q.deliver(EVENTS.paymentMade, msg(grant));
    expect(call().lines.every((l) => !("fundId" in l))).toBe(true);
  });
  it("a redelivered message id posts nothing", async () => {
    m.markProcessed.mockResolvedValue(false);
    await q.deliver(EVENTS.paymentMade, msg(grant));
    expect(m.spine).not.toHaveBeenCalled();
  });
  it("ignores payroll releases, vendor payments and failed releases", async () => {
    await q.deliver(EVENTS.paymentMade, msg({ ...grant, payrollRunId: randomUUID() }));
    await q.deliver(EVENTS.paymentMade, msg({ paymentId: randomUUID(), billId: randomUUID(), amountMinor: "100", mode: "NEFT" }));
    await q.deliver(EVENTS.paymentMade, msg({ ...grant, outcome: "failure" }));
    expect(m.spine).not.toHaveBeenCalled();
  });
  it("a non-positive / malformed amount is dead-lettered, not retried", async () => {
    await expect(q.deliver(EVENTS.paymentMade, msg({ ...grant, amountMinor: "0" }))).rejects.toBeInstanceOf(NonRetryableError);
    await expect(q.deliver(EVENTS.paymentMade, msg({ ...grant, amountMinor: "abc" }))).rejects.toBeInstanceOf(NonRetryableError);
    expect(m.spine).not.toHaveBeenCalled();
  });
});
