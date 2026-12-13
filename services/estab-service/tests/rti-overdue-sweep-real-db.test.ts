/**
 * DEF-59 (UAT EST-08, CIT-06): the RTI overdue sweep emits `estab.rti.overdue` exactly once for a pending
 * RTI past its statutory deadline, never for an in-time / responded one, and not again on a re-run.
 * Real database; the sweep claims each request and enqueues the event in one transaction.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sqlClient } from "../src/shared/db.js";
import { sweepOverdueRti, istDateString } from "../src/modules/legal/sweep.js";
import { EVENTS } from "../src/topics.js";

const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const CPIO = randomUUID();
const ACTOR = randomUUID();
const NOW = new Date("2026-12-12T06:00:00Z");

type Tx = typeof sqlClient;

async function seedRti(tenant: string, rtiNo: string, deadline: string, status = "pending"): Promise<string> {
  const id = randomUUID();
  await sqlClient.begin(async (s) => {
    const tx = s as unknown as Tx;
    await tx`select set_config('app.tenant_id', ${tenant}, true)`;
    await tx`INSERT INTO legal.estab_rti_requests
      (id, tenant_id, rti_no, applicant, subject, cpio_ref, deadline, status, created_by, updated_by)
      VALUES (${id}, ${tenant}, ${rtiNo}, 'A. Citizen', 'Subject', ${CPIO}, ${deadline}::date, ${status}, ${ACTOR}, ${ACTOR})`;
  });
  return id;
}

async function overdueEventsFor(tenant: string, rtiId: string): Promise<number> {
  return sqlClient.begin(async (s) => {
    const tx = s as unknown as Tx;
    await tx`select set_config('app.tenant_id', ${tenant}, true)`;
    const rows = await tx<Array<{ n: string }>>`
      SELECT count(*)::text AS n FROM _outbox.messages
      WHERE tenant_id = ${tenant} AND topic = ${EVENTS.rtiOverdue} AND payload->>'rtiId' = ${rtiId}`;
    return Number(rows[0]!.n);
  });
}

async function wipe(): Promise<void> {
  await sqlClient.begin(async (s) => {
    const tx = s as unknown as Tx;
    for (const t of [TENANT, OTHER_TENANT]) {
      await tx`select set_config('app.tenant_id', ${t}, true)`;
      await tx`DELETE FROM _outbox.messages WHERE tenant_id = ${t}`;
      await tx`DELETE FROM legal.estab_rti_requests WHERE tenant_id = ${t}`;
    }
  });
}

beforeAll(wipe);
afterAll(async () => { await wipe(); await sqlClient.end(); });

describe("RTI overdue sweep (DEF-59)", () => {
  it("emits estab.rti.overdue exactly once for an overdue RTI, not for in-time or responded ones, and not on re-run", async () => {
    const overdue = await seedRti(TENANT, "RTI-OVERDUE-1", "2026-12-01");
    const dueToday = await seedRti(TENANT, "RTI-DUE-TODAY", "2026-12-12"); // deadline day itself is still in time
    const inTime = await seedRti(TENANT, "RTI-INTIME-1", "2026-12-20");
    const responded = await seedRti(TENANT, "RTI-RESPONDED-1", "2026-11-01", "responded");
    const otherTenantOverdue = await seedRti(OTHER_TENANT, "RTI-OVERDUE-2", "2026-11-15");

    const first = await sweepOverdueRti(NOW);
    expect(first.failedTenants).toBe(0);
    expect(first.emitted).toBeGreaterThanOrEqual(2);

    expect(await overdueEventsFor(TENANT, overdue)).toBe(1);
    expect(await overdueEventsFor(OTHER_TENANT, otherTenantOverdue)).toBe(1);
    expect(await overdueEventsFor(TENANT, dueToday)).toBe(0);
    expect(await overdueEventsFor(TENANT, inTime)).toBe(0);
    expect(await overdueEventsFor(TENANT, responded)).toBe(0);

    // Re-running (and a later sweep) must not re-emit for the same request.
    await sweepOverdueRti(NOW);
    await sweepOverdueRti(new Date("2026-12-13T06:00:00Z"));
    expect(await overdueEventsFor(TENANT, overdue)).toBe(1);
    expect(await overdueEventsFor(OTHER_TENANT, otherTenantOverdue)).toBe(1);

    // The day after its deadline the "due today" request becomes overdue and is alerted exactly once.
    expect(await overdueEventsFor(TENANT, dueToday)).toBe(1);
  });

  it("carries rtiId, rtiNo, cpioRef, deadline and daysOverdue, and leaves the request pending so the CPIO can still respond", async () => {
    const id = await seedRti(TENANT, "RTI-PAYLOAD-1", "2026-12-02");
    await sweepOverdueRti(NOW);
    const { payload, status } = await sqlClient.begin(async (s) => {
      const tx = s as unknown as Tx;
      await tx`select set_config('app.tenant_id', ${TENANT}, true)`;
      const ev = await tx<Array<{ payload: Record<string, unknown> }>>`
        SELECT payload FROM _outbox.messages WHERE tenant_id = ${TENANT} AND topic = ${EVENTS.rtiOverdue} AND payload->>'rtiId' = ${id}`;
      const st = await tx<Array<{ status: string }>>`SELECT status FROM legal.estab_rti_requests WHERE id = ${id}`;
      return { payload: ev[0]!.payload, status: st[0]!.status };
    });
    expect(payload).toMatchObject({ rtiId: id, rtiNo: "RTI-PAYLOAD-1", cpioRef: CPIO, daysOverdue: 10 });
    expect(String(payload.deadline)).toContain("2026-12-02");
    expect(status).toBe("pending");
  });

  it("uses the IST calendar date: a deadline day is still in time until IST midnight (18:30 UTC)", async () => {
    expect(istDateString(new Date("2026-12-12T18:29:59Z"))).toBe("2026-12-12");
    expect(istDateString(new Date("2026-12-12T18:30:00Z"))).toBe("2026-12-13");
    const id = await seedRti(TENANT, "RTI-IST-BOUNDARY", "2026-12-12");
    // 23:30 IST on 12 Dec (18:00 UTC): deadline day not yet passed.
    await sweepOverdueRti(new Date("2026-12-12T18:00:00Z"));
    expect(await overdueEventsFor(TENANT, id)).toBe(0);
    // 00:30 IST on 13 Dec (19:00 UTC, still 12 Dec in UTC): now overdue.
    await sweepOverdueRti(new Date("2026-12-12T19:00:00Z"));
    expect(await overdueEventsFor(TENANT, id)).toBe(1);
  });
});
