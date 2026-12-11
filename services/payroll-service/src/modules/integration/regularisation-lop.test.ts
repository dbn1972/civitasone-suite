import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db, sqlClient } from "../../shared/db.js";
import { queue } from "../../shared/infra.js";
import { CONSUMED_EVENTS } from "../../topics.js";
import { registerIntegrationConsumers } from "./consumer.js";
import { getLopForMonthsTx } from "./lop-repo.js";
import { lopDeductionMinor } from "./lop-math.js";

// The engagement-exemption gate is an HTTP call to hrms; it is not under test here.
vi.mock("../../shared/hrms-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shared/hrms-client.js")>()),
  fetchAttendanceLopApplies: async () => true,
}));

const memQueue = queue as unknown as MemoryQueue;

/**
 * HR-D3 regression: hrms.attendance.regularisation.approved was emitted but
 * never consumed, so payroll's LOP ledger kept the day the employee was
 * excused for and the slip over-deducted (UAT HR-07). Real consumers, real
 * migrated Postgres (RLS-enforced).
 */
describe("hrms.attendance.regularisation.approved corrects the payroll LOP ledger", () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const employeeId = randomUUID();
  const actorId = randomUUID();
  const month = "2026-08";

  beforeAll(async () => {
    registerIntegrationConsumers(queue);
    await queue.start();
  });
  afterAll(async () => {
    await queue.stop();
    await sqlClient.end();
  });

  const send = async (tenant: string, type: string, payload: Record<string, unknown>, messageId: ReturnType<typeof randomUUID> = randomUUID()) => {
    await queue.publish(type, {
      messageId, type, tenantId: tenant, actorId, correlationId: randomUUID(), schemaVersion: "1.0", payload,
    });
    await memQueue.drain();
    return messageId;
  };
  const absent = (day: string, emp = employeeId, tenant = tenantId) =>
    send(tenant, CONSUMED_EVENTS.attendanceMarked, { employeeId: emp, attendanceDate: `${month}-${day}`, status: "absent" });
  const lopDays = async (emp = employeeId, tenant = tenantId) =>
    (await runWithTenant(tenant, () => db.transaction((tx) => getLopForMonthsTx(tx, tenant, [emp], month)))).get(emp)?.days ?? 0;
  const regularise = (day: string, requestedStatus: string, previousStatus: string | null, messageId?: ReturnType<typeof randomUUID>, emp = employeeId, tenant = tenantId) =>
    send(tenant, CONSUMED_EVENTS.regularisationApproved, {
      regularisationId: randomUUID(), employeeId: emp, attendanceDate: `${month}-${day}`,
      requestedStatus, previousStatus, outcome: "approved",
    }, messageId);

  it("reverses a regularised absent day, idempotently, and the slip deduction drops accordingly", async () => {
    await absent("03"); await absent("04"); await absent("05");
    expect(await lopDays()).toBe(3);
    const base = 3_000_000n; // Rs 30,000 payable base, 30-day month => Rs 1,000/day
    const stale = lopDeductionMinor(base, await lopDays(), 30n);
    expect(stale).toBe(300_000n);

    const mid = randomUUID();
    await regularise("04", "present", "absent", mid);
    expect(await lopDays()).toBe(2);
    await regularise("04", "present", "absent", mid); // redelivery of the same message
    expect(await lopDays()).toBe(2);

    const fixed = lopDeductionMinor(base, await lopDays(), 30n);
    expect(fixed).toBe(200_000n);
    expect(fixed).toBeLessThan(stale);
  });

  it("present->absent adds a day; absent->half_day nets zero; a no-row regularisation to present is a no-op", async () => {
    const before = await lopDays();
    await regularise("10", "absent", "present");
    expect(await lopDays()).toBe(before + 1);
    await regularise("10", "half_day", "absent");
    expect(await lopDays()).toBe(before + 1);
    await regularise("11", "present", null);
    expect(await lopDays()).toBe(before + 1);
  });

  it("never drives the ledger below zero and is tenant-scoped", async () => {
    const emp2 = randomUUID();
    await absent("03", emp2, otherTenantId);
    expect(await lopDays(emp2, otherTenantId)).toBe(1);
    // Same employee id under the wrong tenant must not touch the other tenant's ledger.
    await regularise("03", "present", "absent", undefined, emp2, tenantId);
    expect(await lopDays(emp2, otherTenantId)).toBe(1);
    await regularise("03", "present", "absent", undefined, emp2, otherTenantId);
    await regularise("03", "present", "absent", undefined, emp2, otherTenantId);
    expect(await lopDays(emp2, otherTenantId)).toBe(0);
  });

  it("negative correction with no attendance ledger row writes nothing, so compute still honours the live HRMS feed", async () => {
    const emp3 = randomUUID();
    await regularise("03", "present", "absent", undefined, emp3);
    const map = await runWithTenant(tenantId, () => db.transaction((tx) => getLopForMonthsTx(tx, tenantId, [emp3], month)));
    expect(map.has(emp3)).toBe(false); // no row => hasLedger false => feed used (payroll/consumer.ts)
  });

  it("ignores legacy events that carry no status information (cannot be applied safely)", async () => {
    const before = await lopDays();
    await send(tenantId, CONSUMED_EVENTS.regularisationApproved, {
      regularisationId: randomUUID(), employeeId, attendanceDate: `${month}-03`, outcome: "approved",
    });
    expect(await lopDays()).toBe(before);
  });
});
