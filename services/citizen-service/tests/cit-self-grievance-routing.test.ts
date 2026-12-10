/**
 * CIT-SELF: a registered grievance is queued to its department (never assigned to the
 * complainant/filer) and every escalation carries a routing target.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../src/shared/db.js";
import { outboxMessages, processed } from "../src/shared/outbox.js";
import { citizenGrievances, citizenEscalations } from "../src/modules/grievance/schema.js";
import { registerGrievanceConsumers } from "../src/modules/grievance/consumer.js";
import { resolveEscalationTarget } from "../src/modules/grievance/domain.js";
import { COMMANDS } from "../src/topics.js";

const TENANT = "cc001111-1111-4000-8000-0000000c0301";
const CITIZEN = "cc00aaaa-1111-4000-8000-0000000c030a";
const OFFICER = "cc00aaaa-1111-4000-8000-0000000c030b";
const GID = "cc002222-1111-4000-8000-000000000c31";
const ids = new Set<string>();

async function cleanup(): Promise<void> {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.delete(citizenEscalations).where(eq(citizenEscalations.tenantId, TENANT));
    await tx.delete(citizenGrievances).where(eq(citizenGrievances.tenantId, TENANT));
    await tx.delete(outboxMessages).where(eq(outboxMessages.tenantId, TENANT));
  }));
  if (ids.size > 0) { await db.delete(processed).where(inArray(processed.messageId, [...ids])); ids.clear(); }
}

async function deliver(actor: string, topic: string, messageId: string, payload: unknown): Promise<void> {
  ids.add(messageId);
  const q = new MemoryQueue();
  registerGrievanceConsumers(q);
  await q.start();
  await q.publish(topic, {
    messageId, type: topic, tenantId: TENANT, actorId: actor,
    correlationId: `corr-${messageId}`, schemaVersion: "1.0", payload,
  });
  await q.drain();
  await q.stop();
}

const rows = () => runWithTenant(TENANT, () => db.transaction(async (tx) => ({
  g: await tx.select().from(citizenGrievances).where(eq(citizenGrievances.tenantId, TENANT)),
  e: await tx.select().from(citizenEscalations).where(eq(citizenEscalations.tenantId, TENANT)),
})));

const reg = { id: GID, tenantId: TENANT, citizenId: CITIZEN, category: "Water Supply", subject: "No water", description: "Pipeline disrupted" };

beforeAll(cleanup);
afterAll(async () => { await cleanup(); await sqlClient.end(); });

describe("resolveEscalationTarget", () => {
  it("never targets the complainant", () => {
    const t = resolveEscalationTarget({ explicit: CITIZEN, assignedTo: CITIZEN, citizenId: CITIZEN, departmentRef: "dept:water" });
    expect(t).toEqual({ escalatedTo: null, escalatedToRef: "dept:water" });
  });
  it("prefers explicit, then assignee, and always sets a queue ref", () => {
    expect(resolveEscalationTarget({ explicit: OFFICER, assignedTo: "x", citizenId: CITIZEN }).escalatedTo).toBe(OFFICER);
    expect(resolveEscalationTarget({ assignedTo: OFFICER, citizenId: CITIZEN })).toEqual({ escalatedTo: OFFICER, escalatedToRef: "dept:general" });
  });
});

describe("CIT-SELF consumer", () => {
  beforeEach(cleanup);

  it("register queues to the department, not the filer", async () => {
    await deliver(CITIZEN, COMMANDS.grievanceRegister, "cc003333-1111-4000-8000-000000000e01", reg);
    const { g } = await rows();
    expect(g[0]?.assignedTo).toBeNull();
    expect(g[0]?.status).toBe("assigned");
    expect(g[0]?.departmentRef).toBe("dept:water");
  });

  it("an officer filing on behalf is not assigned either", async () => {
    await deliver(OFFICER, COMMANDS.grievanceRegister, "cc003333-1111-4000-8000-000000000e02", reg);
    expect((await rows()).g[0]?.assignedTo).toBeNull();
  });

  it("escalation of a queued grievance populates the department queue target", async () => {
    await deliver(CITIZEN, COMMANDS.grievanceRegister, "cc003333-1111-4000-8000-000000000e03", reg);
    await deliver(OFFICER, COMMANDS.grievanceEscalate, "cc003333-1111-4000-8000-000000000e04",
      { id: "cc004444-1111-4000-8000-000000000e01", grievanceId: GID, tenantId: TENANT, reason: "slow" });
    const { e } = await rows();
    expect(e[0]?.escalatedToRef).toBe("dept:water");
    expect(e[0]?.escalatedTo).toBeNull();
  });

  it("escalation names the current assignee when one exists", async () => {
    await deliver(CITIZEN, COMMANDS.grievanceRegister, "cc003333-1111-4000-8000-000000000e05", reg);
    await deliver(OFFICER, COMMANDS.grievanceAssign, "cc003333-1111-4000-8000-000000000e06",
      { id: GID, tenantId: TENANT, assignedTo: OFFICER });
    await deliver(OFFICER, COMMANDS.grievanceEscalate, "cc003333-1111-4000-8000-000000000e07",
      { id: "cc004444-1111-4000-8000-000000000e02", grievanceId: GID, tenantId: TENANT, reason: "slow" });
    expect((await rows()).e[0]?.escalatedTo).toBe(OFFICER);
  });

  it("assign to the complainant is ignored by the consumer", async () => {
    await deliver(CITIZEN, COMMANDS.grievanceRegister, "cc003333-1111-4000-8000-000000000e08", reg);
    await deliver(OFFICER, COMMANDS.grievanceAssign, "cc003333-1111-4000-8000-000000000e09",
      { id: GID, tenantId: TENANT, assignedTo: CITIZEN });
    expect((await rows()).g[0]?.assignedTo).toBeNull();
  });
});
