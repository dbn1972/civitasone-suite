import { describe, it } from "vitest";
import { assertP95 } from "@civitasone/db/perf";

const dbUrl = process.env.DB_URL;

// FLAKY-SKIP: p95 perf benchmark gated on DB_URL, which vitest.config.ts always provides under CI (REL-035), so it RUNS in the standard Tests job (there is no separate perf lane gate); the guard only sees the skipIf. (expires: 2027-03-31)
describe.skipIf(!dbUrl)("citizen helpdesk query perf (p95)", () => {
  const tenantId = "00000000-0000-0000-0000-000000000001";

  it("listTicketsByTenant p95 under 50ms", async () => {
    const { listTicketsByTenant } = await import("../src/modules/helpdesk/repo.js");
    await assertP95(
      async () => { await listTicketsByTenant(tenantId, undefined, 50); },
      { p95Ms: 50, samples: 15, warmup: 3 },
    );
  });
});
