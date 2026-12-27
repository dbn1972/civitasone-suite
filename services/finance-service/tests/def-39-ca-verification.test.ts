/**
 * DEF-39 — statutory TDS rate reads carry a CA-verification flag (default unverified); the guarded setter reflects on read.
 */
import { describe, it, expect, afterAll, vi } from "vitest";
import { signToken } from "@civitasone/auth";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { sql } from "drizzle-orm";
import { scoped } from "./_tenant.js";
import { queue } from "../src/shared/infra.js";
import { registerTdsConsumers } from "../src/modules/tds/consumer.js";
import { tenantScoped } from "../src/shared/tenant-queue.js";
import { COMMANDS } from "../src/topics.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = "aaaaaaaa-1111-4000-8000-0000000000d3";
const ACTOR = "00000000-0000-4000-8000-0000000000a1";

const tok = (roles: string[]) => signToken({ sub: ACTOR, tid: TENANT, roles, sid: "sess-d39" }, SECRET);
const auth = (roles: string[]) => ({ authorization: `Bearer ${tok(roles)}` });

afterAll(async () => {
  await sqlClient.end();
});

describe("DEF-39 TDS section-rates CA-verification flag", () => {
  it("every slab is returned with caVerified=false by default, and setting it reflects on read", async () => {
    const app = await buildApp();
    try {
      const before = await app.inject({ method: "GET", url: "/v1/finance/tds/section-rates", headers: auth(["finance_officer"]) });
      expect(before.statusCode).toBe(200);
      const sections = before.json().data as { section: string; slabs: { ratePct: number; caVerified: boolean }[] }[];
      expect(sections.length).toBeGreaterThan(0);
      for (const s of sections) for (const slab of s.slabs) expect(slab.caVerified).toBe(false);

      // a finance_officer cannot set it
      const denied = await app.inject({
        method: "PUT", url: "/v1/finance/tds/section-rates/194J/ca-verification",
        headers: auth(["finance_officer"]), payload: { ratePct: 10, caVerified: true, caReference: "CA/2026/001" },
      });
      expect(denied.statusCode).toBe(403);

      // F3 CQRS: the setter is queue-first (202). Capture the published command and deliver it to the real
      // consumer (same pattern as fp03-tds-return-filings), then the flag is visible on read.
      const published: any[] = [];
      const spy = vi.spyOn(queue, "publish").mockImplementation(async (_t: any, m: any) => { published.push(m); });
      const set = await app.inject({
        method: "PUT", url: "/v1/finance/tds/section-rates/194J/ca-verification",
        headers: auth(["finance_admin"]), payload: { ratePct: 10, caVerified: true, caReference: "CA/2026/001" },
      });
      spy.mockRestore();
      expect(set.statusCode).toBe(202);
      expect(published).toHaveLength(1);
      expect(published[0].type).toBe(COMMANDS.tdsRateCaVerify);
      const handlers = new Map<string, (m: any) => Promise<void>>();
      registerTdsConsumers(tenantScoped({ subscribe: (t: string, h: any) => handlers.set(t, h) } as any));
      await handlers.get(COMMANDS.tdsRateCaVerify)!(published[0]);

      const after = await app.inject({ method: "GET", url: "/v1/finance/tds/section-rates", headers: auth(["finance_officer"]) });
      const j = (after.json().data as any[]).find((s) => s.section === "194J");
      const ten = j.slabs.find((s: any) => s.ratePct === 10);
      const two = j.slabs.find((s: any) => s.ratePct === 2);
      expect(ten.caVerified).toBe(true);
      expect(ten.caVerifiedBy).toBe(ACTOR);
      expect(ten.caReference).toBe("CA/2026/001");
      expect(ten.caVerifiedAt).toBeTruthy();
      expect(two.caVerified).toBe(false);

      // unknown slab rejected
      const bad = await app.inject({
        method: "PUT", url: "/v1/finance/tds/section-rates/194J/ca-verification",
        headers: auth(["finance_admin"]), payload: { ratePct: 3.3, caVerified: true },
      });
      expect(bad.statusCode).toBe(400);
    } finally {
      // FORCE RLS: a raw DELETE without the tenant GUC matches 0 rows silently, leaking caVerified=true into the next run.
      await scoped(TENANT, (tx) => tx.execute(sql`DELETE FROM gl.statutory_rate_verifications WHERE tenant_id = ${TENANT}::uuid`)).catch(() => undefined);
      await app.close();
    }
  });
});
