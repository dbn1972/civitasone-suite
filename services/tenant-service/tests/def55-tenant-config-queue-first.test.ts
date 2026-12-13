/**
 * DEF-55: tenant config writes (PATCH /config, /modules, /feature-flags, /billing) answered 202 but wrote
 * synchronously in the route with no outbox event or audit record. They are now queue-first: the route
 * validates + authorizes and publishes `tenant.config.patch`; the consumer is the only DB writer, applies
 * it idempotently (markProcessed) and emits the audit event in the same transaction.
 * Real Postgres, real consumer, real routes.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { queue } from "../src/shared/infra.js";
import { db, sqlClient } from "../src/shared/db.js";
import { outboxMessages, processed } from "../src/shared/outbox.js";
import { tenants, tenantConfigs } from "../src/modules/tenant/schema.js";
import { registerTenantConfigConsumers } from "../src/modules/tenant-extensions/consumer.js";
import { COMMANDS } from "../src/topics.js";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const ACTOR = randomUUID();
const hdr = { authorization: `Bearer ${signToken({ sub: ACTOR, tid: T, roles: ["platform_admin"], sid: "s-def55" }, SECRET, 3600)}` };

const configRows = () => runWithTenant(T, () => db.transaction((tx) => tx.select().from(tenantConfigs).where(eq(tenantConfigs.tenantId, T))));
const audits = async () =>
  (await runWithTenant(T, () => db.transaction((tx) => tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, T)))))
    .filter((m) => m.topic === "audit.event.record" && (m.payload as Record<string, unknown>).action === "config_patch");

const ROUTES = [
  { path: "modules", payload: { modules: { hrms: true } } },
  { path: "feature-flags", payload: { featureFlags: { beta: true } } },
  { path: "billing", payload: { billing: { plan: "annual" } } },
  { path: "config", payload: { modules: { hrms: true } } },
];

let app: FastifyInstance;
const publish = vi.spyOn(queue, "publish");

beforeAll(async () => {
  app = await buildApp();
  await runWithTenant(T, () => db.transaction((tx) => tx.insert(tenants).values({
    id: T, tenantId: T, name: `def55-${T.slice(0, 8)}`, domain: `${T}.example.test`, edition: "govt", status: "active",
    region: "ap-south-1", residency: "IN", createdBy: ACTOR, updatedBy: ACTOR,
  })));
});

afterAll(async () => {
  await runWithTenant(T, () => db.transaction(async (tx) => {
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, T));
    await tx.delete(tenantConfigs).where(eq(tenantConfigs.tenantId, T));
    await tx.delete(tenants).where(eq(tenants.id, T));
  })).catch(() => undefined);
  await app.close();
  await sqlClient.end();
});

describe("DEF-55 route is queue-first (no consumer registered yet)", () => {
  for (const r of ROUTES) {
    it(`PATCH /${r.path} -> 202 accepted + publishes ${COMMANDS.tenantConfigPatch}; no synchronous DB write`, async () => {
      publish.mockClear();
      const res = await app.inject({ method: "PATCH", url: `/v1/tenants/${T}/${r.path}`, headers: hdr, payload: r.payload });
      expect(res.statusCode).toBe(202);
      expect(res.json()).toMatchObject({ status: "accepted", tenantId: T });
      expect(publish).toHaveBeenCalledTimes(1);
      const [topic, msg] = publish.mock.calls[0] as [string, { tenantId: string; actorId: string; payload: Record<string, unknown> }];
      expect(topic).toBe(COMMANDS.tenantConfigPatch);
      expect(msg).toMatchObject({ tenantId: T, actorId: ACTOR, payload: { tenantId: T } });
      // nothing executed in the request: no config row, no audit record
      expect(await configRows()).toHaveLength(0);
      expect(await audits()).toHaveLength(0);
    });
  }

  it("authz is unchanged: a tenant_admin is still refused (403) and nothing is published", async () => {
    publish.mockClear();
    const tenantAdmin = { authorization: `Bearer ${signToken({ sub: ACTOR, tid: T, roles: ["tenant_admin"], sid: "s-def55" }, SECRET, 3600)}` };
    const res = await app.inject({ method: "PATCH", url: `/v1/tenants/${T}/modules`, headers: tenantAdmin, payload: { modules: { x: true } } });
    expect(res.statusCode).toBe(403);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe("DEF-55 consumer applies idempotently and audits", () => {
  beforeAll(async () => {
    registerTenantConfigConsumers(queue);
    await queue.start();
  });

  it("applies the merge, writes ONE audit event naming actor, tenant and changed section", async () => {
    publish.mockClear();
    const res = await app.inject({ method: "PATCH", url: `/v1/tenants/${T}/feature-flags`, headers: hdr, payload: { featureFlags: { newUi: true } } });
    expect(res.statusCode).toBe(202);
    await queue.drain();
    const [row] = await configRows();
    expect(row!.featureFlags).toMatchObject({ newUi: true });
    expect(row!.updatedBy).toBe(ACTOR);
    const a = await audits();
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ tenantId: T, actorId: ACTOR });
    expect(a[0]!.payload).toMatchObject({ service: "tenant", action: "config_patch", resourceType: "tenant_config", resourceId: T, outcome: "success", mode: "merge", changedSections: ["featureFlags"] });
  });

  it("a replay of the same command does not double-apply or double-audit", async () => {
    publish.mockClear();
    await app.inject({ method: "PATCH", url: `/v1/tenants/${T}/billing`, headers: hdr, payload: { billing: { seats: 5 } } });
    await queue.drain();
    const msg = publish.mock.calls[0]![1] as { messageId: string };
    const before = (await audits()).length;
    // an out-of-band change that a double-apply would clobber
    await runWithTenant(T, () => db.transaction((tx) => tx.update(tenantConfigs).set({ billing: { seats: 99 } }).where(eq(tenantConfigs.tenantId, T))));
    // Redeliver the identical message straight to the consumer handler. Going through queue.publish would
    // be vacuous: the in-process MemoryQueue dedupes by messageId BEFORE the handler runs, so markProcessed
    // would never be reached. Capture the registered handler and invoke it directly, twice.
    const handlers = new Map<string, (m: never) => Promise<void>>();
    registerTenantConfigConsumers({ subscribe: (topic: string, h: (m: never) => Promise<void>) => { handlers.set(topic, h); } } as never);
    const handler = handlers.get(COMMANDS.tenantConfigPatch)!;
    expect(handler).toBeTypeOf("function");
    const original = publish.mock.calls[0]![1] as never;
    await handler(original);
    await handler(original);
    expect(msg.messageId).toBeTruthy();
    // markProcessed already holds this messageId (recorded by the first, queue-driven delivery)
    expect(await db.select().from(processed).where(eq(processed.messageId, msg.messageId))).toHaveLength(1);
    const [row] = await configRows();
    expect(row!.billing).toEqual({ seats: 99 });
    expect((await audits()).length).toBe(before);
  });

  it("PATCH /config replaces the given section and keeps the rest", async () => {
    await app.inject({ method: "PATCH", url: `/v1/tenants/${T}/config`, headers: hdr, payload: { modules: { finance: true } } });
    await queue.drain();
    const [row] = await configRows();
    expect(row!.modules).toEqual({ finance: true });
    expect(row!.featureFlags).toMatchObject({ newUi: true });
  });
});
