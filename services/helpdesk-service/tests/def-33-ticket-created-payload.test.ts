/**
 * DEF-33 (real Postgres): every helpdesk.ticket.created now carries `id` + `sourceRefId` (= ticketId) alongside
 * `subject`, the fields workflow-service's case registry reads. Before, only `ticketId` was sent, so the registry's
 * `p.sourceRefId ?? p.id` was undefined and every helpdesk ticket was silently skipped.
 */
import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { runWithTenant, withTenantConsumer } from "@civitasone/db";
import { MemoryQueue, type Queue, type Handler } from "@civitasone/queue";
import { db, sqlClient } from "../src/shared/db.js";
import { tickets } from "../src/modules/tickets/schema.js";
import { outboxSchema } from "../src/shared/outbox.js";
import { registerTicketConsumers, registerCitizenRequestConsumer } from "../src/modules/tickets/consumer.js";
import { COMMANDS, CONSUMES, EVENTS } from "../src/topics.js";

const { outboxMessages } = outboxSchema;
const TENANT = "aaaaaaaa-3535-4000-8000-000000035001";
const ACTOR = "00000000-aaaa-4000-8000-000000035001";

function wire<Q extends Queue>(q: Q): Q {
  const raw = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) => raw(topic, withTenantConsumer(handler) as Handler)) as typeof q.subscribe;
  return q;
}
async function wipe() {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(tickets).where(eq(tickets.tenantId, TENANT));
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
  }));
}
async function created(): Promise<Array<Record<string, unknown>>> {
  const rows = await runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, TENANT))));
  return rows.filter((r) => r.topic === EVENTS.ticketCreated).map((r) => r.payload as Record<string, unknown>);
}
async function run(register: (q: Queue) => void, topic: string, payload: Record<string, unknown>) {
  const q = wire(new MemoryQueue({ maxAttempts: 1 }));
  register(q);
  await q.start();
  await q.publish(topic, { messageId: randomUUID(), type: topic, tenantId: TENANT, actorId: ACTOR, correlationId: "def33", schemaVersion: "1.0", payload });
  await q.drain();
  await q.stop();
}

beforeEach(wipe);
afterAll(async () => { await wipe(); await sqlClient.end(); });

describe("helpdesk.ticket.created payload (DEF-33)", () => {
  it("telephony missed-call ticket: id and sourceRefId equal ticketId, subject present", async () => {
    await run(registerTicketConsumers, CONSUMES.telephonyCallMissed, { callId: randomUUID(), tenantId: TENANT, callerNumber: "9990001111" });
    const [p] = await created();
    expect(p).toBeDefined();
    expect(p!.ticketId).toEqual(expect.any(String));
    expect(p).toMatchObject({ id: p!.ticketId, sourceRefId: p!.ticketId, subject: expect.any(String) });
  });

  it("citizen.request.created -> linked ticket: id/sourceRefId/subject carried, original requestId kept", async () => {
    const requestId = randomUUID();
    await run(registerCitizenRequestConsumer, CONSUMES.citizenRequestCreated, { requestId, subject: "Pothole on MG Road", tenantId: TENANT, citizenId: randomUUID() });
    const [p] = await created();
    expect(p).toMatchObject({ source: "citizen", requestId, subject: "Pothole on MG Road" });
    expect(p!.id).toBe(p!.ticketId);
    expect(p!.sourceRefId).toBe(p!.ticketId);
    // the citizen requestId is stored on the ticket (source/source_ref) ...
    const row = await runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(tickets).where(eq(tickets.tenantId, TENANT))));
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ id: p!.ticketId, source: "citizen", sourceRef: requestId });
    // ... and a re-emitted citizen.request.created (new messageId) never opens a second ticket
    await run(registerCitizenRequestConsumer, CONSUMES.citizenRequestCreated, { requestId, subject: "Pothole on MG Road", tenantId: TENANT, citizenId: randomUUID() });
    expect(await runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(tickets).where(eq(tickets.tenantId, TENANT))))).toHaveLength(1);
    expect(await created()).toHaveLength(1);
  });

  it("direct create command: id/sourceRefId equal the ticket id", async () => {
    const id = randomUUID();
    await run(registerTicketConsumers, COMMANDS.createTicket, { id, tenantId: TENANT, subject: "Printer down", status: "open", priority: "Medium" });
    const [p] = await created();
    expect(p).toMatchObject({ ticketId: id, id, sourceRefId: id, subject: "Printer down" });
  });
});
