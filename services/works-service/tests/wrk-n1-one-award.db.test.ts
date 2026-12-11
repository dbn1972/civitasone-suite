/** WRK-N1 (real DB): awardExistsForWork + the uq_awards_one_per_work backstop (migration 0155). */
import { randomUUID } from "node:crypto";
import { describe, it, expect, afterAll } from "vitest";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { awards } from "../src/modules/tender/schema.js";
import { awardExistsForWork } from "../src/modules/tender/repo.js";

const TENANT = `a0000001-0000-4000-8000-${randomUUID().slice(24)}`;
const OTHER = `a0000002-0000-4000-8000-${randomUUID().slice(24)}`;
const ACTOR = randomUUID();
afterAll(async () => {
  for (const t of [TENANT, OTHER]) {
    await sqlClient.begin(async (sql) => {
      await sql`SELECT set_config('app.tenant_id', ${t}, true)`;
      await sql.unsafe(`DELETE FROM works.awards WHERE tenant_id = '${t}'`);
    });
  }
  await sqlClient.end();
});

const insert = (tenant: string, workId: string) =>
  runWithTenant(tenant, () => db.transaction((tx) => tx.insert(awards).values({
    id: randomUUID(), tenantId: tenant, workId, contractorName: "ACME", acceptedAmountMinor: 100n, createdBy: ACTOR,
  })));

describe("one award per work (real DB)", () => {
  it("awardExistsForWork is false, then true after the first award", async () => {
    const work = randomUUID();
    expect(await runWithTenant(TENANT, () => awardExistsForWork(TENANT, work))).toBe(false);
    await insert(TENANT, work);
    expect(await runWithTenant(TENANT, () => awardExistsForWork(TENANT, work))).toBe(true);
  });

  it("the unique index rejects a second award for the same work", async () => {
    const work = randomUUID();
    await insert(TENANT, work);
    await expect(insert(TENANT, work)).rejects.toThrow();
  });

  it("different works, and the same work id in another tenant, are independent", async () => {
    const work = randomUUID();
    await insert(TENANT, work);
    await expect(insert(TENANT, randomUUID())).resolves.toBeDefined();
    await expect(insert(OTHER, work)).resolves.toBeDefined();
  });
});
