/**
 * DEF-25 against the real AR sub-ledger (gl.finance_ar_ledger): the receipt / write-off / waiver clear ONLY what was
 * accrued, including the BBPS (assessee-level) case and the pre-deploy-demand fallback.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { scoped } from "./_tenant.js";
import { sqlClient } from "../src/shared/db.js";
import { openAccruedDemandTx, clearAccruedTx, moveAccruedTx } from "../src/modules/revenue-gl/receivable-ledger.js";
import { receiptLines } from "../src/modules/revenue-gl/posting.js";

const TENANT = randomUUID();
const ASSESSEE = randomUUID();
const rows = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: Array<Record<string, unknown>> }).rows ?? [])) as Array<Record<string, unknown>>;
const balance = (demandId: string) => scoped(TENANT, async (tx) => {
  const r = rows(await tx.execute(sql`SELECT balance_minor, status FROM gl.finance_ar_ledger WHERE tenant_id = ${TENANT}::uuid AND demand_id = ${demandId}::uuid`));
  return r[0] ? { bal: BigInt(String(r[0].balance_minor)), status: String(r[0].status) } : null;
});

afterAll(async () => { await scoped(TENANT, (tx) => tx.execute(sql`DELETE FROM gl.finance_ar_ledger WHERE tenant_id = ${TENANT}::uuid`)); await sqlClient.end(); });

describe("DEF-25 accrued-receivable ledger", () => {
  const D1 = randomUUID(), D2 = randomUUID(), PRE = randomUUID();

  it("opening a demand is idempotent", async () => {
    await scoped(TENANT, async (tx) => {
      await openAccruedDemandTx(tx, TENANT, { demandId: D1, assesseeId: ASSESSEE, amount: 1000n, date: "2026-04-01" });
      await openAccruedDemandTx(tx, TENANT, { demandId: D1, assesseeId: ASSESSEE, amount: 1000n, date: "2026-04-01" });
      await openAccruedDemandTx(tx, TENANT, { demandId: D2, assesseeId: ASSESSEE, amount: 500n, date: "2026-05-01" });
    });
    expect(await balance(D1)).toEqual({ bal: 1000n, status: "open" });
  });

  it("a pre-deploy (never accrued) demand clears nothing: the receipt falls back to income, no dangling 1300", async () => {
    const cleared = await scoped(TENANT, (tx) => clearAccruedTx(tx, TENANT, { amount: 300n, demandId: PRE }));
    expect(cleared).toBe(0n);
    expect(receiptLines(300n, cleared, "4001", "r").map((l) => l.accountCode)).toEqual(["1100", "4001"]);
    // and a demand-named receipt never spills onto the assessee's other demands
    expect(await balance(D1)).toEqual({ bal: 1000n, status: "open" });
  });

  it("a demand-named receipt clears that demand, capped at what is accrued", async () => {
    expect(await scoped(TENANT, (tx) => clearAccruedTx(tx, TENANT, { amount: 400n, demandId: D1 }))).toBe(400n);
    expect(await balance(D1)).toEqual({ bal: 600n, status: "open" });
    expect(await scoped(TENANT, (tx) => clearAccruedTx(tx, TENANT, { amount: 900n, demandId: D1 }))).toBe(600n);
    expect(await balance(D1)).toEqual({ bal: 0n, status: "paid" });
  });

  it("BBPS (assessee-level) clears the assessee's accrued demands oldest-first and the surplus is income", async () => {
    // D1 is paid; D2 (500) is the only open accrued demand, the rest of a 800 payment is un-accrued
    const cleared = await scoped(TENANT, (tx) => clearAccruedTx(tx, TENANT, { amount: 800n, assesseeId: ASSESSEE }));
    expect(cleared).toBe(500n);
    expect(await balance(D2)).toEqual({ bal: 0n, status: "paid" });
    expect(receiptLines(800n, cleared, "4001", "bbps").map((l) => [l.accountCode, l.creditMinor])).toEqual([["1100", 0n], ["1300", 500n], ["4001", 300n]]);
  });

  it("an inter-demand adjustment moves accrued balance only when both demands are accrued", async () => {
    const A = randomUUID(), B = randomUUID();
    await scoped(TENANT, async (tx) => {
      await openAccruedDemandTx(tx, TENANT, { demandId: A, assesseeId: ASSESSEE, amount: 700n, date: "2026-06-01" });
      await openAccruedDemandTx(tx, TENANT, { demandId: B, assesseeId: ASSESSEE, amount: 100n, date: "2026-06-02" });
    });
    expect(await scoped(TENANT, (tx) => moveAccruedTx(tx, TENANT, { fromDemandId: A, toDemandId: B, amount: 200n }))).toBe(200n);
    expect((await balance(A))!.bal).toBe(500n);
    expect((await balance(B))!.bal).toBe(300n);
    expect(await scoped(TENANT, (tx) => moveAccruedTx(tx, TENANT, { fromDemandId: A, toDemandId: randomUUID(), amount: 50n }))).toBe(0n);
  });
});
