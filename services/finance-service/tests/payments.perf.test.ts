import { describe, it } from "vitest";
import { assertP95 } from "@civitasone/db/perf";

const dbUrl = process.env.DB_URL;

// FLAKY-SKIP: p95 perf benchmark gated on DB_URL, which vitest.config.ts always provides under CI (REL-035), so it RUNS in the standard Tests job (there is no separate perf lane gate); the guard only sees the skipIf. (expires: 2027-03-31)
describe.skipIf(!dbUrl)("finance payments query perf (p95)", () => {
  const tenantId = "00000000-0000-0000-0000-000000000001";

  it("listPaymentsByTenant p95 under 50ms", async () => {
    const { listPaymentsByTenant } = await import("../src/modules/payments/repo.js");
    await assertP95(
      async () => { await listPaymentsByTenant(tenantId, 50, 0); },
      { p95Ms: 50, samples: 15, warmup: 3 },
    );
  });
});
