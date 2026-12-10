/**
 * UAT D-F1, real Postgres: a budget allocation alone authorises spend. After an allocation is set (no hand-seeded
 * budget.finance_budgets row) the provision control used by bills / payments / journals finds a BE/RE row, a sanction
 * within the allocation is accepted and one over it is refused, and the guarded utilisation (over-appropriation) check
 * still refuses spend beyond the budget.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { MemoryQueue, type Handler } from "@civitasone/queue";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { scoped } from "./_tenant.js";
import { registerBudgetConsumers } from "../src/modules/budget/consumer.js";
import { financeHeads, financeBudgets } from "../src/modules/budget/schema.js";
import { currentFyIST } from "../src/shared/ist-date.js";
import { COMMANDS } from "../src/topics.js";
import * as budgetRepo from "../src/modules/budget/repo.js";
import { assertProvisionTx, NO_BUDGET_PROVISION } from "../src/modules/budget/provision.js";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const MAKER = "00000000-aaaa-4000-8000-0000000f0101";
const CHECK = "00000000-aaaa-4000-8000-0000000f0102";
const FY = currentFyIST();
const H = { a: randomUUID(), b: randomUUID(), none: randomUUID() };
const as = (sub: string, roles: string[]) => ({ authorization: `Bearer ${signToken({ sub, tid: T, roles, sid: `s-${sub.slice(-3)}` }, SECRET)}` });
type Sent = { topic: string; env: Record<string, unknown> };
let sent: Sent[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let lastDlq: unknown[] = [];

async function deliver(): Promise<void> {
  const q = new MemoryQueue({ maxAttempts: 1 });
  const raw = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) => raw(topic, (msg: Parameters<Handler>[0]) => runWithTenant(msg.tenantId, () => handler(msg)))) as typeof q.subscribe;
  registerBudgetConsumers(q);
  await q.start();
  const batch = sent; sent = [];
  for (const b of batch) await q.publish(b.topic, b.env as never);
  await q.drain();
  lastDlq = [...q.dlq];
  await q.stop();
}
const setAllocation = async (headId: string, allocatedMinor: number) => {
  sent.push({ topic: COMMANDS.budgetAllocationUpsert, env: { messageId: randomUUID(), type: COMMANDS.budgetAllocationUpsert, tenantId: T, actorId: CHECK, correlationId: "df1", schemaVersion: "1.0",
    payload: { id: randomUUID(), tenantId: T, headId, fy: FY, allocatedMinor } } });
  await deliver();
  expect(lastDlq).toHaveLength(0);
};
const budgetOf = async (headId: string) => (await scoped(T, (tx) => tx.select().from(financeBudgets).where(and(eq(financeBudgets.tenantId, T), eq(financeBudgets.headId, headId), eq(financeBudgets.fy, FY)))))[0];
const provision = (headId: string) => scoped(T, (tx) => assertProvisionTx(tx, T, [headId], `${FY.slice(0, 4)}-06-15`, "manual"));
const createSanction = async (headId: string, amountMinor: number) => {
  const res = await app.inject({ method: "POST", url: "/v1/finance/sanctions", headers: as(MAKER, ["finance_officer"]),
    payload: { sanctionNo: `DF1-${randomUUID().slice(0, 8)}`, purpose: "D-F1 allocation authorises spend", headId, amountMinor } });
  if (res.statusCode === 202) await deliver();
  return res;
};

beforeAll(async () => {
  vi.spyOn(queue, "publish").mockImplementation((async (topic: string, env: Sent["env"]) => { sent.push({ topic, env }); }) as never);
  app = await buildApp();
  await scoped(T, async (tx) => {
    await tx.insert(financeHeads).values([
      { id: H.a, tenantId: T, code: "2202", name: "General Education", level: 1, classification: "expense", createdBy: MAKER, updatedBy: MAKER },
      { id: H.b, tenantId: T, code: "2210", name: "Medical", level: 1, classification: "expense", createdBy: MAKER, updatedBy: MAKER },
      { id: H.none, tenantId: T, code: "2215", name: "Water", level: 1, classification: "expense", createdBy: MAKER, updatedBy: MAKER },
    ]);
  });
});
afterAll(async () => { vi.restoreAllMocks(); await app.close(); await sqlClient.end(); });

describe("D-F1: an allocation alone authorises spend (no manual BE seed)", () => {
  it("before any allocation the provision control refuses the head", async () => {
    await expect(provision(H.a)).rejects.toMatchObject({ code: NO_BUDGET_PROVISION });
  });
  it("setting an allocation creates the BE/RE provision row, so the bill/payment/journal control passes", async () => {
    await setAllocation(H.a, 20000000);
    const b = await budgetOf(H.a);
    expect(b?.beMinor).toBe(20000000n);
    expect(b?.reMinor).toBe(20000000n);
    await expect(provision(H.a)).resolves.toEqual([]);
  });
  it("a sanction within the allocation is accepted, one over it is refused", async () => {
    const ok = await createSanction(H.a, 15000000);
    expect(ok.statusCode).toBe(202);
    const over = await createSanction(H.a, 20000001);
    expect(over.statusCode).toBe(422);
    expect(over.json().code).toBe("BUDGET_EXCEEDED");
  });
  it("the over-appropriation control still refuses spend beyond the (derived) budget", async () => {
    const b = (await budgetOf(H.a))!;
    expect(await scoped(T, (tx) => budgetRepo.incrementBudgetUtilisedGuarded(tx, b.id, 20000001n, MAKER))).toBe(false);
    expect(await scoped(T, (tx) => budgetRepo.incrementBudgetUtilisedGuarded(tx, b.id, 20000000n, MAKER))).toBe(true);
  });
  it("raising the allocation moves a pristine BE/RE with it; a revised BE/RE is left alone; re-running is idempotent", async () => {
    await setAllocation(H.b, 1000000);
    await setAllocation(H.b, 1500000);
    expect((await budgetOf(H.b))?.reMinor).toBe(1500000n);
    await scoped(T, (tx) => tx.update(financeBudgets).set({ reMinor: 1700000n }).where(and(eq(financeBudgets.tenantId, T), eq(financeBudgets.headId, H.b))));
    await setAllocation(H.b, 2000000);
    const b = await budgetOf(H.b);
    expect(b?.beMinor).toBe(1500000n);
    expect(b?.reMinor).toBe(1700000n);
    await setAllocation(H.b, 2000000);
    expect((await budgetOf(H.b))?.reMinor).toBe(1700000n);
  });
  it("a head with no allocation stays refused", async () => {
    await expect(provision(H.none)).rejects.toMatchObject({ code: NO_BUDGET_PROVISION });
  });
});
