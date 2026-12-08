/**
 * DEF-33 (real Postgres): a submitted citizen service request emits citizen.request.created — the topic workflow's
 * case registry, helpdesk (linked ticket) and notification (acknowledgement) all subscribe to and nothing emitted.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { registerServiceRequestConsumers } from "../src/modules/requests/consumer.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const TENANT = "aaaaaaaa-3434-4000-8000-000000034001";
const ACTOR = "cccccccc-3434-4000-8000-000000034001";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const asTenant = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => runWithTenant(TENANT, () => db.transaction(fn)) as Promise<T>;

afterAll(async () => {
  await asTenant(async (tx) => {
    await tx.execute(sql`DELETE FROM _outbox.messages WHERE tenant_id = ${TENANT}`);
    await tx.execute(sql`DELETE FROM requests.citizen_request_status_history WHERE tenant_id = ${TENANT}`);
    await tx.execute(sql`DELETE FROM requests.citizen_requests WHERE tenant_id = ${TENANT}`);
  });
  await sqlClient.end();
});

describe("citizen.request.created (DEF-33)", () => {
  it("is emitted on request submit with the id/sourceRefId/requestId/subject every subscriber reads", async () => {
    const id = randomUUID();
    const q = new MemoryQueue({ maxAttempts: 1 });
    registerServiceRequestConsumers(q);
    await q.start();
    await q.publish(COMMANDS.serviceRequestSubmit, {
      messageId: id, type: COMMANDS.serviceRequestSubmit, tenantId: TENANT, actorId: ACTOR, correlationId: "def33", schemaVersion: "1.0",
      payload: { id, tenantId: TENANT, citizenId: randomUUID(), subject: "Birth certificate copy", description: "need a copy", category: "certificates" },
    });
    await q.drain();
    await q.stop();
    const rows = (await asTenant((tx) => tx.execute(sql`
      SELECT payload FROM _outbox.messages WHERE tenant_id = ${TENANT} AND topic = ${EVENTS.requestCreated}`))) as unknown as Array<{ payload: unknown }>;
    expect(EVENTS.requestCreated).toBe("citizen.request.created");
    expect(rows).toHaveLength(1);
    const p = (typeof rows[0]!.payload === "string" ? JSON.parse(rows[0]!.payload) : rows[0]!.payload) as Record<string, unknown>;
    expect(p).toMatchObject({ id, requestId: id, sourceRefId: id, subject: "Birth certificate copy", title: "Birth certificate copy", category: "certificates" });
  });
});
