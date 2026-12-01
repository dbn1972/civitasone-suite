/**
 * DEF-12 regression: applicant name/phone are encrypted at rest (same enc:v2
 * envelope as the bank account number), decrypted on authorized read, and the
 * create route fails closed (503) without a key.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerRequestConsumers } from "../src/modules/requests/consumer.js";
import { resetPiiKeyCache } from "../src/shared/pii-crypto.js";
import { applicantRecipient, sealApplicantPii } from "../src/modules/requests/pii.js";
import { hdr, waitFor, TENANT_A } from "./support.js";

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  registerRequestConsumers(queue);
  await queue.start();
});
afterAll(async () => {
  await app.close();
  await sqlClient.end();
});

const body = {
  applicantName: "Asha Verma", applicantPhone: "9876543210", originalServiceType: "trade_licence",
  originalTransactionRef: "TXN-PII-1", originalAmountMinor: "1000", refundAmountMinor: "1000", refundReason: "overpayment",
};

describe("applicant PII encryption at rest (DEF-12)", () => {
  it("seals name/phone, never the plaintext, and recipient falls back safely", () => {
    const s = sealApplicantPii({ applicantName: "Asha Verma", applicantPhone: "9876543210" });
    expect(s.applicantName.startsWith("enc:v2:")).toBe(true);
    expect(s.applicantPhone.startsWith("enc:v2:")).toBe(true);
    expect(JSON.stringify(s)).not.toContain("Asha");
    expect(applicantRecipient(s.applicantName)).toBe("Asha Verma");
    expect(applicantRecipient("enc:v2:k1:tampered")).toBe("Applicant");
  });

  it("stores ciphertext in the table and returns plaintext on GET (single + list)", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/refund/requests", headers: hdr(), payload: body });
    expect(res.statusCode).toBe(202);
    const { id } = res.json() as { id: string };
    await waitFor(async () => (await app.inject({ method: "GET", url: `/v1/refund/requests/${id}`, headers: hdr() })).statusCode === 200);

    const raw = await db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL app.tenant_id = \x27${TENANT_A}\x27`));
      return (await tx.execute(sql`SELECT applicant_name, applicant_phone FROM refund.refund_requests WHERE id = ${id}`)) as unknown as Array<{ applicant_name: string; applicant_phone: string }>;
    });
    expect(raw[0]!.applicant_name.startsWith("enc:v2:")).toBe(true);
    expect(raw[0]!.applicant_phone.startsWith("enc:v2:")).toBe(true);
    expect(raw[0]!.applicant_name).not.toContain("Asha");

    const one = await app.inject({ method: "GET", url: `/v1/refund/requests/${id}`, headers: hdr() });
    expect((one.json() as { data: { applicantName: string; applicantPhone: string } }).data).toMatchObject({ applicantName: "Asha Verma", applicantPhone: "9876543210" });
    const list = await app.inject({ method: "GET", url: "/v1/refund/requests?pageSize=100", headers: hdr() });
    const found = (list.json() as { data: Array<{ id: string; applicantName: string }> }).data.find((r) => r.id === id);
    expect(found?.applicantName).toBe("Asha Verma");
  });

  it("create answers 503 ENCRYPTION_UNAVAILABLE with no key configured", async () => {
    const saved = process.env.PII_ENC_KEY;
    delete process.env.PII_ENC_KEY;
    resetPiiKeyCache();
    try {
      const res = await app.inject({ method: "POST", url: "/v1/refund/requests", headers: hdr(), payload: body });
      expect(res.statusCode).toBe(503);
      expect(JSON.stringify(res.json())).toContain("ENCRYPTION_UNAVAILABLE");
    } finally {
      process.env.PII_ENC_KEY = saved;
      resetPiiKeyCache();
    }
  });
});
