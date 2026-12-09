/**
 * DEF-11 -- citizen name / phone / Aadhaar are sealed at rest (enc:v2) in the market
 * service, legacy plaintext rows stay readable, and the deploy backfill seals them
 * in place (idempotently, without disturbing FORCE ROW LEVEL SECURITY).
 *
 * Real Postgres (the disposable DB the suite is pointed at). The backfill section
 * needs a role that bypasses RLS, taken from PGHOST/PGPORT/PGUSER/PGPASSWORD and
 * skipped when those are not set (never defaults to a live database).
 */
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { runWithTenant } from "@civitasone/db";
import { MUNICIPAL_PII_TARGETS, backfillTable } from "@civitasone/pii-crypto";
import { db, sqlClient } from "../src/shared/db.js";
import { marketAllotments } from "../src/modules/allotments/schema.js";
import { marketLifecycleRequests } from "../src/modules/lifecycle/schema.js";
import { decryptPii, encryptPii, sealPii, isEncrypted } from "../src/shared/pii-crypto.js";

const TENANT = randomUUID();
const ACTOR = randomUUID();
const hasSuperuser = Boolean(process.env.PGHOST && process.env.PGPORT && process.env.PGUSER && process.env.PGPASSWORD);

function adminClient() {
  const { PGHOST, PGPORT, PGUSER, PGPASSWORD } = process.env;
  return postgres({ host: PGHOST, port: Number(PGPORT), username: PGUSER, password: PGPASSWORD, database: "civitas_market", max: 1 });
}

/** Raw column values exactly as stored (superuser bypasses RLS). */
async function rawAllotment(admin: ReturnType<typeof adminClient>, id: string) {
  const [row] = await admin`SELECT allottee_name, allottee_phone, allottee_aadhaar FROM market.market_allotments WHERE id = ${id}`;
  return row as { allottee_name: string; allottee_phone: string | null; allottee_aadhaar: string | null };
}

async function insertAllotment(over: Partial<typeof marketAllotments.$inferInsert> = {}) {
  const id = randomUUID();
  await runWithTenant(TENANT, () =>
    db.transaction(async (tx) => {
      await tx.insert(marketAllotments).values({
        id,
        tenantId: TENANT,
        allotmentNumber: `DEF11-${id}`,
        propertyId: randomUUID(),
        allotteeName: "Sunita Devi",
        allotteePhone: "9876543210",
        allotteeAadhaar: "123412341234",
        allotmentType: "shop",
        createdBy: ACTOR,
        updatedBy: ACTOR,
        ...over,
      });
    }),
  );
  return id;
}

async function readAllotment(id: string) {
  return runWithTenant(TENANT, () =>
    db.transaction(async (tx) => (await tx.select().from(marketAllotments).where(eq(marketAllotments.id, id)))[0]),
  );
}

afterAll(async () => {
  if (hasSuperuser) {
    const admin = adminClient();
    await admin`DELETE FROM market.market_allotments WHERE tenant_id = ${TENANT}`;
    await admin`DELETE FROM market.market_lifecycle_requests WHERE tenant_id = ${TENANT}`;
    await admin.end();
  }
  await sqlClient.end();
});

describe("DEF-11 market PII is ciphertext at rest", () => {
  it("allottee name / phone / Aadhaar are stored as enc:v2 and read back as cleartext", async () => {
    const id = await insertAllotment();
    const row = await readAllotment(id);
    expect(row?.allotteeName).toBe("Sunita Devi");
    expect(row?.allotteePhone).toBe("9876543210");
    expect(row?.allotteeAadhaar).toBe("123412341234");

    if (!hasSuperuser) return;
    const admin = adminClient();
    const raw = await rawAllotment(admin, id);
    await admin.end();
    for (const v of [raw.allottee_name, raw.allottee_phone, raw.allottee_aadhaar]) {
      expect(v).toMatch(/^enc:v2:/);
    }
    expect(JSON.stringify(raw)).not.toContain("Sunita");
    expect(JSON.stringify(raw)).not.toContain("123412341234");
    expect(JSON.stringify(raw)).not.toContain("9876543210");
  });

  it("nullable columns stay NULL (no ciphertext of an empty value)", async () => {
    const id = await insertAllotment({ allotteePhone: null, allotteeAadhaar: null });
    const row = await readAllotment(id);
    expect(row?.allotteePhone).toBeNull();
    expect(row?.allotteeAadhaar).toBeNull();
  });

  it("lifecycle transferee Aadhaar is sealed too (column no longer limited to varchar(12))", async () => {
    const id = randomUUID();
    const allotmentId = await insertAllotment();
    await runWithTenant(TENANT, () =>
      db.transaction(async (tx) => {
        await tx.insert(marketLifecycleRequests).values({
          id,
          tenantId: TENANT,
          requestNumber: `DEF11-L-${id}`,
          allotmentId,
          requestType: "transfer",
          transfereeName: "Mohan Lal",
          transfereeAadhaar: "432143214321",
          createdBy: ACTOR,
          updatedBy: ACTOR,
        } as typeof marketLifecycleRequests.$inferInsert);
      }),
    );
    const [row] = await runWithTenant(TENANT, () =>
      db.transaction(async (tx) => tx.select().from(marketLifecycleRequests).where(eq(marketLifecycleRequests.id, id))),
    );
    expect(row?.transfereeName).toBe("Mohan Lal");
    expect(row?.transfereeAadhaar).toBe("432143214321");
    if (!hasSuperuser) return;
    const admin = adminClient();
    const [raw] = await admin`SELECT transferee_name, transferee_aadhaar FROM market.market_lifecycle_requests WHERE id = ${id}`;
    await admin.end();
    expect(raw?.transferee_name).toMatch(/^enc:v2:/);
    expect(raw?.transferee_aadhaar).toMatch(/^enc:v2:/);
  });

  it("a client-supplied 'enc:v2:' string is just data: it is encrypted again and round-trips verbatim", async () => {
    const hostile = "enc:v2:k1:AAAA";
    const id = await insertAllotment({ allotteeName: hostile });
    const row = await readAllotment(id);
    expect(row?.allotteeName).toBe(hostile);
  });
});

// FLAKY-SKIP: Requires a DB superuser (probed via hasSuperuser) to insert pre-encryption legacy plaintext rows that bypass the at-rest encryption trigger and exercise the backfill path; the standard CI DB role is non-superuser so this suite never executes there. (expires: 2026-12-13)
describe.skipIf(!hasSuperuser)("DEF-11 legacy plaintext rows + backfill", () => {
  let admin: ReturnType<typeof adminClient>;
  beforeAll(() => {
    admin = adminClient();
  });
  afterAll(async () => {
    await admin.end();
  });

  async function insertLegacy(): Promise<string> {
    const id = randomUUID();
    await admin`
      INSERT INTO market.market_allotments
        (id, tenant_id, allotment_number, property_id, allottee_name, allottee_phone, allottee_aadhaar, allotment_type, created_by, updated_by)
      VALUES (${id}, ${TENANT}, ${"DEF11-LEG-" + id}, ${randomUUID()}, 'Legacy Name', '9000000001', '999988887777', 'shop', ${ACTOR}, ${ACTOR})`;
    return id;
  }

  it("a legacy plaintext row is still readable through the service (pass-through)", async () => {
    const id = await insertLegacy();
    const row = await readAllotment(id);
    expect(row?.allotteeName).toBe("Legacy Name");
    expect(row?.allotteeAadhaar).toBe("999988887777");
  });

  it("backfill seals plaintext in place, preserves values, is idempotent and keeps FORCE RLS on", async () => {
    const id = await insertLegacy();
    const target = MUNICIPAL_PII_TARGETS.market!.find((t) => t.table === "market_allotments")!;
    const crypto = { isEncrypted, sealPii, decryptPii };

    const first = await backfillTable(admin as never, target, crypto);
    expect(first.sealed).toBeGreaterThanOrEqual(1);
    expect(first.remainingPlaintext).toBe(0);
    expect(first.decryptErrors).toBe(0);

    const raw = await rawAllotment(admin, id);
    expect(raw.allottee_name).toMatch(/^enc:v2:/);
    expect(raw.allottee_phone).toMatch(/^enc:v2:/);
    expect(raw.allottee_aadhaar).toMatch(/^enc:v2:/);
    expect(decryptPii(raw.allottee_aadhaar!)).toBe("999988887777");
    const row = await readAllotment(id);
    expect(row?.allotteeName).toBe("Legacy Name");
    expect(row?.allotteePhone).toBe("9000000001");

    const second = await backfillTable(admin as never, target, crypto);
    expect(second.sealed).toBe(0);
    expect(second.remainingPlaintext).toBe(0);

    const [flags] = await admin`SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE oid = 'market.market_allotments'::regclass`;
    expect(flags).toMatchObject({ rls: true, forced: true });
  });

  it("liftForceRls mode restores FORCE RLS and reports a wrong-key envelope as a decrypt error", async () => {
    const id = await insertLegacy();
    // A value sealed under a key this process does not hold.
    const foreign = encryptPii("x").replace(/.$/, (c) => (c === "A" ? "B" : "A")); // corrupt the tag/ct
    await admin`UPDATE market.market_allotments SET allottee_phone = ${foreign} WHERE id = ${id}`;
    const target = MUNICIPAL_PII_TARGETS.market!.find((t) => t.table === "market_allotments")!;
    const r = await backfillTable(admin as never, target, { isEncrypted, sealPii, decryptPii }, { liftForceRls: true });
    expect(r.remainingPlaintext).toBe(0);
    expect(r.decryptErrors).toBeGreaterThanOrEqual(1);
    const [flags] = await admin`SELECT relforcerowsecurity AS forced FROM pg_class WHERE oid = 'market.market_allotments'::regclass`;
    expect(flags?.forced).toBe(true);
  });
});
