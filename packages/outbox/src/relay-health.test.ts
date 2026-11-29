import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { setErrorReporter } from "@civitasone/observability";
import { checkRelayHealth } from "./index.js";

// Minimal DrizzleTx stand-in: execute() returns queued responses in call order
// (checkRelayHealth issues the catalog query first, then the backlog query).
function fakeDb(responses: unknown[]) {
  let i = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { execute: async (_q: unknown) => responses[i++] } as any;
}

describe("checkRelayHealth", () => {
  let events: string[];
  beforeEach(() => {
    events = [];
    setErrorReporter((_e, ctx) => { if (ctx && ctx.event) events.push(String(ctx.event)); });
  });
  afterEach(() => { setErrorReporter(() => { /* noop */ }); });

  it("raises outbox_relay_rls_enforced when RLS is forced (relay role is blind)", async () => {
    const db = fakeDb([
      [{ rls: true, force: true }],       // catalog: RLS forced
      [{ backlog: 0, age_sec: null }],    // backlog: blind role genuinely sees 0
    ]);
    const h = await checkRelayHealth(db, "crm-service", 900);
    expect(h.rlsEnforced).toBe(true);
    expect(h.alarms).toContain("rls_enforced");
    expect(events).toContain("outbox_relay_rls_enforced");
  });

  it("raises outbox_relay_backlog_stalled when oldest unpublished exceeds the threshold", async () => {
    const db = fakeDb([
      [{ rls: false, force: false }],
      [{ backlog: 1234, age_sec: 7200 }],
    ]);
    const h = await checkRelayHealth(db, "crm-service", 900);
    expect(h.rlsEnforced).toBe(false);
    expect(h.backlog).toBe(1234);
    expect(h.oldestUnpublishedSeconds).toBe(7200);
    expect(events).toContain("outbox_relay_backlog_stalled");
  });

  it("is silent when the relay is healthy", async () => {
    const db = fakeDb([
      [{ rls: false, force: false }],
      [{ backlog: 3, age_sec: 12 }],
    ]);
    const h = await checkRelayHealth(db, "crm-service", 900);
    expect(h.alarms).toEqual([]);
    expect(events).toEqual([]);
  });

  it("accepts the node-postgres { rows } result shape and 't'/'f' booleans", async () => {
    const db = fakeDb([
      { rows: [{ rls: "t", force: "t" }] },
      { rows: [{ backlog: 0, age_sec: null }] },
    ]);
    const h = await checkRelayHealth(db, "crm-service", 900);
    expect(h.rlsEnforced).toBe(true);
    expect(events).toContain("outbox_relay_rls_enforced");
  });

  it("never throws even if the probe query fails", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = { execute: async () => { throw new Error("boom"); } } as any;
    const h = await checkRelayHealth(db, "crm-service", 900);
    expect(h.rlsEnforced).toBe(false);
    expect(events).toContain("outbox_relay_health_check_failed");
  });
});
