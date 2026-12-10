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
import { financeBudgetAllocation } from "../src/modules/budget/allocation-schema.js";
import { planBudgetProvision, applyBudgetProvision } from "../scripts/backfill-budget-provision.js";
import postgres from "postgres";
import { currentFyIST } from "../src/shared/ist-date.js";
import { COMMANDS } from "../src/topics.js";
import * as budgetRepo from "../src/modules/budget/repo.js";
import { assertProvisionTx, NO_BUDGET_PROVISION } from "../src/modules/budget/provision.js";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const MAKER = "00000000-aaaa-4000-8000-0000000f0101";
const CHECK = "00000000-aaaa-4000-8000-0000000f0102";
const FY = currentFyIST();
const H = { a: randomUUID(), b: randomUUID(), none: randomUUID(), c: randomUUID(), d: randomUUID(), e: randomUUID(), f: randomUUID(), g: randomUUID(), h: randomUUID() };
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
      ...(["c", "d", "e", "f", "g", "h"] as const).map((k, i) => ({ id: H[k], tenantId: T, code: `23${i}0`, name: `Head ${k}`, level: 1, classification: "expense", createdBy: MAKER, updatedBy: MAKER })),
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

const createBe = async (headId: string, beMinor: number) => {
  const res = await app.inject({ method: "POST", url: "/v1/finance/budgets", headers: as(MAKER, ["finance_officer"]), payload: { headId, fy: FY, beMinor } });
  if (res.statusCode === 202) { await deliver(); expect(lastDlq).toHaveLength(0); }
  return res;
};
const reappropriate = async (fromHeadId: string, toHeadId: string, amountMinor: number) => {
  sent.push({ topic: COMMANDS.budgetAllocationReappropriate, env: { messageId: randomUUID(), type: COMMANDS.budgetAllocationReappropriate, tenantId: T, actorId: CHECK, correlationId: "df1-r", schemaVersion: "1.0",
    payload: { id: randomUUID(), tenantId: T, fy: FY, fromHeadId, toHeadId, amountMinor, reason: "D-F1", toAllocId: randomUUID(), logId: randomUUID() } } });
  await deliver();
  expect(lastDlq).toHaveLength(0);
};

describe("D-F1: the formal BE create adopts a derived row", () => {
  it("allocate a head, then a formal BE different from the allocation is accepted and sets the real BE/RE", async () => {
    await setAllocation(H.c, 2000000);
    const res = await createBe(H.c, 5000000);
    expect(res.statusCode).toBe(202);
    const b = await budgetOf(H.c);
    // the returned id is the real budget row (GET /budgets/:id resolves), not the command id
    expect(res.json().id).toBe(b?.id);
    const got = await app.inject({ method: "GET", url: `/v1/finance/budgets/${res.json().id}`, headers: as(MAKER, ["finance_officer"]) });
    expect(got.statusCode).toBe(200);
    const fresh = await createBe(H.h, 1234000); // normal insert path: the id is the command id, which is the new row id
    expect(fresh.statusCode).toBe(202);
    expect(fresh.json().id).toBe((await budgetOf(H.h))?.id);
    expect(b?.beMinor).toBe(5000000n);
    expect(b?.reMinor).toBe(5000000n);
  });
  it("a second formal BE (row no longer matches the allocation) is refused 409 BUDGET_EXISTS", async () => {
    const res = await createBe(H.c, 6000000);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("BUDGET_EXISTS");
  });
  it("a derived row that has been drawn on (utilised > 0) keeps the 409", async () => {
    await setAllocation(H.d, 2000000);
    const b = (await budgetOf(H.d))!;
    expect(await scoped(T, (tx) => budgetRepo.incrementBudgetUtilisedGuarded(tx, b.id, 100n, MAKER))).toBe(true);
    expect((await createBe(H.d, 5000000)).statusCode).toBe(409);
  });
  it("a BE=RE row that differs from the allocation (hand-seeded) keeps the 409 and is left alone by allocation changes", async () => {
    await scoped(T, async (tx) => { await tx.insert(financeBudgets).values({ tenantId: T, headId: H.e, fy: FY, beMinor: 900000n, reMinor: 900000n, createdBy: MAKER, updatedBy: MAKER }); });
    await setAllocation(H.e, 1000000);
    expect((await createBe(H.e, 5000000)).statusCode).toBe(409);
    await setAllocation(H.e, 1200000);
    expect((await budgetOf(H.e))?.reMinor).toBe(900000n);
  });
});

describe("D-F1: allocation re-appropriation moves pristine rows on both legs", () => {
  it("destination follows up, source follows down, and a head that is new gets a row", async () => {
    await setAllocation(H.f, 3000000);
    await setAllocation(H.g, 2000000);
    await reappropriate(H.f, H.g, 1000000);
    expect((await budgetOf(H.f))?.reMinor).toBe(2000000n);
    expect((await budgetOf(H.g))?.reMinor).toBe(3000000n);
    expect((await budgetOf(H.g))?.beMinor).toBe(3000000n);
    const g = (await budgetOf(H.g))!;
    expect(await scoped(T, (tx) => budgetRepo.incrementBudgetUtilisedGuarded(tx, g.id, 3000000n, MAKER))).toBe(true);
  });
  it("a zero allocation creates no existence-only row", async () => {
    await setAllocation(H.none, 0);
    expect(await budgetOf(H.none)).toBeUndefined();
  });
});

describe("D-F1: backfill script for allocations written before the fix", () => {
  it("plans and applies a row only for an allocation without one, seeding utilised from actual; idempotent", async () => {
    const hd = randomUUID();
    await scoped(T, async (tx) => {
      await tx.insert(financeHeads).values({ id: hd, tenantId: T, code: "2399", name: "Old", level: 1, classification: "expense", createdBy: MAKER, updatedBy: MAKER });
      await tx.insert(financeBudgetAllocation).values({ tenantId: T, headId: hd, fy: FY, allocatedMinor: 800000n, actualMinor: 300000n, createdBy: MAKER, updatedBy: MAKER });
    });
    const sql = postgres(process.env.DATABASE_URL as string, { max: 1 });
    try {
      const plans = (await planBudgetProvision(sql, [T])).filter((x) => x.headId === hd);
      expect(plans).toHaveLength(1);
      expect(await applyBudgetProvision(sql, plans)).toBe(1);
      const b = await budgetOf(hd);
      expect([b?.beMinor, b?.reMinor, b?.utilisedMinor]).toEqual([800000n, 800000n, 300000n]);
      expect((await planBudgetProvision(sql, [T])).filter((x) => x.headId === hd)).toHaveLength(0);
      expect(await applyBudgetProvision(sql, plans)).toBe(0);
    } finally { await sql.end(); }
  });
});
