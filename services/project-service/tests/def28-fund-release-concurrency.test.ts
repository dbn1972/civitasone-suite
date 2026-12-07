/**
 * DEF-28 atomicity (real Postgres): concurrent approve/return on one PENDING fund release
 * must produce exactly one winner and a consistent allocation + event trail.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { MemoryQueue } from "@civitasone/queue";
import { withTenantConsumer, runWithTenant } from "@civitasone/db";
import { eq } from "drizzle-orm";
import { db, sqlClient } from "../src/shared/db.js";
import { projectSchemes, projectSchemeComponents, projectFundReleases } from "../src/modules/scheme/schema.js";
import { outboxMessages } from "../src/shared/outbox.js";
import { registerSchemeConsumers } from "../src/modules/scheme/consumer.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const TENANT = "11111111-aaaa-4000-8000-0000000000d8";
const MAKER = "00000000-aaaa-4000-8000-0000000000a1";
const C1 = "00000000-aaaa-4000-8000-0000000000b1";
const C2 = "00000000-aaaa-4000-8000-0000000000b2";
const SCHEME = randomUUID(); const COMP = randomUUID(); const REL = randomUUID();
const AMOUNT = 3000000n;

function tenantScopedQueue(): MemoryQueue {
  const q = new MemoryQueue();
  const raw = q.subscribe.bind(q);
  (q as unknown as { subscribe: unknown }).subscribe = (t: string, h: (m: any) => Promise<void>) => raw(t, withTenantConsumer(h) as typeof h);
  return q;
}
const T = <R>(fn: (tx: any) => Promise<R>) => runWithTenant(TENANT, () => db.transaction(fn));

async function wipe() {
  await T(async (tx) => {
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
    await tx.delete(projectFundReleases).where(eq(projectFundReleases.tenantId, TENANT));
    await tx.delete(projectSchemeComponents).where(eq(projectSchemeComponents.tenantId, TENANT));
    await tx.delete(projectSchemes).where(eq(projectSchemes.tenantId, TENANT));
  });
}

async function seed() {
  await wipe();
  await T(async (tx) => {
    await tx.insert(projectSchemes).values({ id: SCHEME, tenantId: TENANT, code: "S-D8", name: "S", type: "css", fundingPattern: "60:40", totalOutlayMinor: 100000000n, createdBy: MAKER, updatedBy: MAKER } as any);
    await tx.insert(projectSchemeComponents).values({ id: COMP, schemeId: SCHEME, tenantId: TENANT, code: "C", name: "C", allocationMinor: 5000000n, releasedMinor: AMOUNT, weightPct: "100", createdBy: MAKER, updatedBy: MAKER } as any);
    await tx.insert(projectFundReleases).values({ id: REL, schemeId: SCHEME, componentId: COMP, tenantId: TENANT, releaseNo: "R-D8", amountMinor: AMOUNT, status: "pending", createdBy: MAKER, updatedBy: MAKER } as any);
  });
}

async function run(cmds: Array<{ type: string; actor: string; extra?: object }>) {
  const q = tenantScopedQueue();
  registerSchemeConsumers(q); await q.start();
  await Promise.all(cmds.map((c) => q.publish(c.type, {
    messageId: randomUUID(), type: c.type, tenantId: TENANT, actorId: c.actor, correlationId: "c", schemaVersion: "1.0",
    payload: { rId: REL, tenantId: TENANT, schemeId: SCHEME, ...(c.extra ?? {}) },
  } as never)));
  // let in-flight handlers settle
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 50));
  await q.stop();
  const rel = (await T((tx) => tx.select().from(projectFundReleases).where(eq(projectFundReleases.id, REL))))[0]!;
  const comp = (await T((tx) => tx.select().from(projectSchemeComponents).where(eq(projectSchemeComponents.id, COMP))))[0]!;
  const ev = (await T((tx) => tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, TENANT)))).map((r: any) => r.eventType);
  return { rel, comp, ev };
}

describe("DEF-28 concurrent maker-checker decisions (real DB)", () => {
  beforeEach(seed);
  afterAll(async () => { await wipe(); await sqlClient.end(); });

  it("two concurrent returns (different message ids) decrement the allocation exactly once", async () => {
    const { rel, comp, ev } = await run([
      { type: COMMANDS.fundReleaseReturn, actor: C1, extra: { reason: "a" } },
      { type: COMMANDS.fundReleaseReturn, actor: C2, extra: { reason: "b" } },
    ]);
    expect(rel.status).toBe("returned");
    expect(comp.releasedMinor).toBe(0n);
    expect(ev.filter((e: string) => e === EVENTS.fundReleaseReturned)).toHaveLength(1);
  });

  it("concurrent approve vs return: exactly one wins, trail consistent", async () => {
    const { rel, comp, ev } = await run([
      { type: COMMANDS.fundReleaseApprove, actor: C1 },
      { type: COMMANDS.fundReleaseReturn, actor: C2, extra: { reason: "no" } },
    ]);
    const approved = ev.filter((e: string) => e === EVENTS.fundReleaseApproved).length;
    const returned = ev.filter((e: string) => e === EVENTS.fundReleaseReturned).length;
    expect(approved + returned).toBe(1);
    if (rel.status === "approved") { expect(approved).toBe(1); expect(comp.releasedMinor).toBe(AMOUNT); }
    else { expect(rel.status).toBe("returned"); expect(returned).toBe(1); expect(comp.releasedMinor).toBe(0n); }
  });
});
