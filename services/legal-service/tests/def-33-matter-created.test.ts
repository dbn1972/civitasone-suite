/**
 * DEF-33 (real Postgres): creating a legal case emits legal.matter.created with the id/title workflow's case
 * registry reads (no emitter existed before). A redelivered command emits it once.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { legalCases } from "../src/modules/cases/schema.js";
import { registerCaseConsumers } from "../src/modules/cases/consumer.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const TENANT = "aaaaaaaa-3333-4000-8000-000000033001";
const ACTOR = "cccccccc-3333-4000-8000-000000033001";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const asTenant = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => runWithTenant(TENANT, () => db.transaction(fn)) as Promise<T>;

afterAll(async () => {
  await asTenant(async (tx) => {
    await tx.execute(sql`DELETE FROM _outbox.messages WHERE tenant_id = ${TENANT}`);
    await tx.delete(legalCases).where(eq(legalCases.tenantId, TENANT));
  });
  await sqlClient.end();
});

describe("legal.matter.created (DEF-33)", () => {
  it("is emitted once per created case with id/sourceRefId/title", async () => {
    const id = randomUUID();
    const messageId = randomUUID();
    for (let i = 0; i < 2; i++) { // same messageId twice: inbox dedupe => one event
      const q = new MemoryQueue({ maxAttempts: 1 });
      registerCaseConsumers(q);
      await q.start();
      await q.publish(COMMANDS.caseCreate, {
        messageId, type: COMMANDS.caseCreate, tenantId: TENANT, actorId: ACTOR, correlationId: "def33", schemaVersion: "1.0",
        payload: { id, tenantId: TENANT, caseNo: `WP/${id.slice(0, 6)}`, title: "Writ against demolition", court: "High Court" },
      });
      await q.drain();
      await q.stop();
    }
    const rows = (await asTenant((tx) => tx.execute(sql`
      SELECT payload FROM _outbox.messages WHERE tenant_id = ${TENANT} AND topic = ${EVENTS.matterCreated}`))) as unknown as Array<{ payload: unknown }>;
    expect(EVENTS.matterCreated).toBe("legal.matter.created");
    expect(rows).toHaveLength(1);
    const p = (typeof rows[0]!.payload === "string" ? JSON.parse(rows[0]!.payload) : rows[0]!.payload) as Record<string, unknown>;
    expect(p).toMatchObject({ id, sourceRefId: id, caseId: id, title: "Writ against demolition", court: "High Court" });
  });
});
