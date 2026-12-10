/**
 * N-C6: concurrent POST /v1/contract/contracts with the same contractNo must accept exactly one (202) and answer the
 * rest with a synchronous 409 DUPLICATE_NUMBER (previously all 202, losers silently dropped by the consumer).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";

const SECRET = process.env.JWT_SECRET as string;
const TENANT = "aaaaaaaa-7777-4000-8000-0000000000c6";
const RACE_NO = "CON-RACE-NC6";
const token = () => signToken({ sub: "user-nc6", tid: TENANT, roles: ["procurement_admin"], sid: "sess-nc6" }, SECRET);
const body = (contractNo: string) => ({
  contractNo, vendorId: "bbbbbbbb-7777-4000-8000-0000000000c6", title: "Race probe",
  valueMinor: 500000, currency: "INR", startDate: "2026-04-01", expiry: "2027-03-31",
});
const wipe = () => runWithTenant(TENANT, () => db.transaction(async (tx) => {
  await tx.execute(sql`DELETE FROM contracts.contract_number_reservations WHERE tenant_id = ${TENANT}`);
}));

describe("N-C6 concurrent duplicate contract number", () => {
  beforeAll(wipe);
  afterAll(async () => { await wipe(); await sqlClient.end(); });

  it("accepts exactly one of 3 concurrent creates; the rest get 409 DUPLICATE_NUMBER", async () => {
    const app = await buildApp();
    const fire = (no: string) => app.inject({
      method: "POST", url: "/v1/contract/contracts",
      headers: { authorization: `Bearer ${token()}` }, payload: body(no),
    });
    const res = await Promise.all([fire(RACE_NO), fire(RACE_NO), fire(RACE_NO)]);
    expect(res.map((r) => r.statusCode).sort()).toEqual([202, 409, 409]);
    for (const r of res.filter((x) => x.statusCode === 409)) expect(r.json().code).toBe("DUPLICATE_NUMBER");
    // Same number modulo case/surrounding whitespace is the same number.
    const again = await fire(` ${RACE_NO.toLowerCase()} `);
    expect(again.statusCode).toBe(409);
    await app.close();
  });
});
