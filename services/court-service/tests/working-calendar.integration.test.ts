/**
 * Working Calendar master + limitation-sla rollover — REAL Postgres (RLS under the non-superuser
 * court_svc role), real consumers on the APP's shared queue (subscribeConsumers + queue.start, the
 * same queue the routes publish to), real routes. Mirrors limitation-sla.integration.test.ts.
 *
 * Proves:
 *   - the 3 new tables are FORCE-RLS (unset GUC / other tenant see nothing)
 *   - holiday / vacation / weekly-off CRUD through the command bus (202 -> consumer -> row + event + audit),
 *     optimistic-lock 409, soft deactivate, validation 400
 *   - court-specific -> tenant-default resolution (weekly-off override; holidays/vacations union)
 *   - limitation clock rolls a Sunday due date to the next working day (holiday + court vacation aware)
 *   - a tenant with NO calendar keeps the raw due date (no regression)
 *   - a reserved-order expected date rolls past a holiday
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { subscribeConsumers } from "../src/worker.js";
import { istDateOf, addDaysIso } from "../src/modules/limitation-sla/domain.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();        // tenant WITH a working calendar
const NOCAL = randomUUID();    // tenant with NO calendar configured
const ADMIN = randomUUID();
const COURT = randomUUID();    // has a court-specific vacation
const COURT2 = randomUUID();   // has a court-specific weekly-off override (Sunday only)
const CASE_C1 = randomUUID();
const CASE_C2 = randomUUID();
const CASE_NOCAL = randomUUID();
const CASE_LIFE = randomUUID();

const hdr = (roles: string[], tid = T, actor = ADMIN) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-wcal" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});
const admin = () => hdr(["court_admin"]);

let app: FastifyInstance;

async function asTenant<R>(tid: string, fn: (sql: typeof sqlClient) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<R>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = async (tid: string, q: (sql: any) => Promise<any[]>): Promise<any[]> => asTenant(tid, (sql) => q(sql));
const events = async (topic: string) =>
  rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = ${topic}`);

async function cleanup() {
  for (const tid of [T, NOCAL]) {
    await asTenant(tid, async (sql) => {
      for (const t of ["reserved_order", "sla_tracker", "limitation_clock", "orders", "court_holiday", "court_vacation", "court_working_calendar_config"]) {
        await sql.unsafe(`DELETE FROM court.${t} WHERE tenant_id = '${tid}'`);
      }
      await sql`DELETE FROM court.case_state_transitions WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.config_entries WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.cases WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.courts WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${tid}`;
    });
  }
}

const post = (url: string, payload: unknown, h = admin()) => app.inject({ method: "POST", url, headers: h, payload: payload as never });
const put = (url: string, payload: unknown, h = admin()) => app.inject({ method: "PUT", url, headers: h, payload: payload as never });
const patch = (url: string, payload: unknown, h = admin()) => app.inject({ method: "PATCH", url, headers: h, payload: payload as never });
const get = (url: string, h = admin()) => app.inject({ method: "GET", url, headers: h });

beforeAll(async () => {
  app = await buildApp();
  subscribeConsumers();
  await queue.start();

  const seedTenant = async (tid: string, caseId: string, courtId: string | null, cnr: string) => {
    await asTenant(tid, async (sql) => {
      if (courtId) await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${courtId}, ${tid}, 'District Court, Lucknow', 'district_court')`;
      await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date, court_id)
        VALUES (${caseId}, ${tid}, ${cnr}, 'revenue_appeal', 'disposed', 'disposed', 'Ram Lal v. State of U.P.', '2026-06-01', ${courtId})`;
      // Issued order 2027-01-01 (Fri) -> default appeal limitation 30d -> raw due Sunday 2027-01-31.
      await sql`INSERT INTO court.orders (id, tenant_id, case_id, order_type, order_date, status)
        VALUES (${randomUUID()}, ${tid}, ${caseId}, 'final_order', '2027-01-01', 'issued')`;
    });
  };
  await seedTenant(T, CASE_C1, COURT, "WCALC1000000001");
  await asTenant(T, (sql) => sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT2}, ${T}, 'Civil Court, Allahabad', 'district_court')`);
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date, court_id)
      VALUES (${CASE_C2}, ${T}, 'WCALC2000000001', 'revenue_appeal', 'disposed', 'disposed', 'Sita Devi v. Collector', '2026-06-01', ${COURT2})`;
    await sql`INSERT INTO court.orders (id, tenant_id, case_id, order_type, order_date, status)
      VALUES (${randomUUID()}, ${T}, ${CASE_C2}, 'final_order', '2027-01-01', 'issued')`;
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date, court_id)
      VALUES (${CASE_LIFE}, ${T}, 'WCALLIFE0000001', 'civil', 'pending', 'pending', 'Mohan v. Mohan', '2026-12-01', ${COURT})`;
    await sql`INSERT INTO court.config_entries (id, tenant_id, namespace, config_key, value, active)
      VALUES (${randomUUID()}, ${T}, 'reserved_order_limit', 'default', '{"maxDays":45}'::jsonb, true)`;
  });
  await seedTenant(NOCAL, CASE_NOCAL, null, "WCALNOCAL000001");
});

afterAll(async () => {
  await queue.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("RLS on the new tables", () => {
  const TABLES = ["court_working_calendar_config", "court_holiday", "court_vacation"];
  it("ENABLE + FORCE row level security on all three", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = ANY(${TABLES})`;
    expect(r.length).toBe(3);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("an UNSET tenant GUC and another tenant see nothing; the owner tenant sees its row", async () => {
    const id = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.court_holiday (id, tenant_id, holiday_date, name) VALUES (${id}, ${T}, '2027-10-02', 'Gandhi Jayanti')`);
    expect((await sqlClient`SELECT id FROM court.court_holiday WHERE id = ${id}`).length).toBe(0);
    expect((await rows(NOCAL, (sql) => sql`SELECT id FROM court.court_holiday WHERE id = ${id}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_holiday WHERE id = ${id}`)).length).toBe(1);
    await asTenant(T, (sql) => sql`DELETE FROM court.court_holiday WHERE id = ${id}`);
  });
  it("the vacation range CHECK and the weekly-off CHECK reject bad rows", async () => {
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_vacation (id, tenant_id, name, start_date, end_date)
      VALUES (${randomUUID()}, ${T}, 'bad', '2027-06-10', '2027-06-01')`)).rejects.toThrow();
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_working_calendar_config (id, tenant_id, weekly_off_days)
      VALUES (${randomUUID()}, ${T}, ARRAY[0,1,2,3,4,5,6])`)).rejects.toThrow();
  });
});

describe("no calendar configured => raw calendar days (no regression)", () => {
  it("resolve reports calendarConfigured=false and is the identity", async () => {
    const r = await get("/v1/court/working-calendar/resolve?date=2027-01-31", hdr(["court_admin"], NOCAL));
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ calendarConfigured: false, nextWorkingDay: "2027-01-31" });
  });
  it("a Sunday due date stays the raw Sunday 2027-01-31", async () => {
    const res = await post(`/v1/court/cases/${CASE_NOCAL}/limitation`, { triggerKind: "appeal_order_date" }, hdr(["registrar"], NOCAL));
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const c = await rows(NOCAL, (sql) => sql`SELECT due_date::text AS due, original_due_date::text AS orig FROM court.limitation_clock WHERE case_id = ${CASE_NOCAL}`);
    expect(c).toEqual([{ due: "2027-01-31", orig: "2027-01-31" }]);
  });
});

describe("calendar master CRUD through the command bus", () => {
  let republicDay = "";
  let versionOfRepublic = 1;

  it("tenant-default weekly-off config (Sat/Sun) is written + audited + event emitted", async () => {
    expect((await get("/v1/court/working-calendar/config")).json()).toMatchObject({ configured: false, config: { weeklyOffDays: [0, 6] } });
    const res = await put("/v1/court/working-calendar/config", { weeklyOffDays: [6, 0], rolloverEnabled: true });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const cfg = (await get("/v1/court/working-calendar/config")).json();
    expect(cfg).toMatchObject({ configured: true, config: { weeklyOffDays: [0, 6], rolloverEnabled: true, version: 1 } });
    expect((await events("court.calendar.config_saved")).length).toBe(1);
    expect((await rows(T, (sql) => sql`SELECT 1 FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'action' = 'upsert_calendar_config'`)).length).toBe(1);
  });

  it("changing an existing config needs expectedVersion (409), then succeeds with it", async () => {
    expect((await put("/v1/court/working-calendar/config", { weeklyOffDays: [0, 6] })).statusCode).toBe(409);
    expect((await put("/v1/court/working-calendar/config", { weeklyOffDays: [0, 6], expectedVersion: 99 })).statusCode).toBe(409);
    expect((await put("/v1/court/working-calendar/config", { weeklyOffDays: [0, 6], rolloverEnabled: true, expectedVersion: 1 })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get("/v1/court/working-calendar/config")).json().config.version).toBe(2);
  });

  it("rejects an all-week-off config and out-of-range weekdays (400)", async () => {
    expect((await put("/v1/court/working-calendar/config", { weeklyOffDays: [0, 1, 2, 3, 4, 5, 6] })).statusCode).toBe(400);
    expect((await put("/v1/court/working-calendar/config", { weeklyOffDays: [9] })).statusCode).toBe(400);
  });

  it("creates a recurring national holiday (Republic Day) for the tenant default", async () => {
    const res = await post("/v1/court/working-calendar/holidays", { holidayDate: "2027-01-26", name: "Republic Day", scope: "national", recurringAnnual: true });
    expect(res.statusCode).toBe(202);
    republicDay = res.json().holidayId;
    await drainAllQueues();
    const list = (await get("/v1/court/working-calendar/holidays?courtId=default")).json();
    expect(list.items.map((h: { name: string }) => h.name)).toEqual(["Republic Day"]);
    expect(list.items[0]).toMatchObject({ scope: "national", recurringAnnual: true, active: true, courtId: null });
    versionOfRepublic = list.items[0].version;
    // a duplicate create is idempotent (same deterministic id)
    expect((await post("/v1/court/working-calendar/holidays", { holidayDate: "2027-01-26", name: "Republic Day", scope: "national", recurringAnnual: true })).json().holidayId).toBe(republicDay);
    await drainAllQueues();
    expect((await get("/v1/court/working-calendar/holidays?courtId=default")).json().count).toBe(1);
  });

  it("a court-scoped holiday requires a courtId (400); validation of the date (400)", async () => {
    expect((await post("/v1/court/working-calendar/holidays", { holidayDate: "2027-03-01", name: "Local Mela", scope: "court" })).statusCode).toBe(400);
    expect((await post("/v1/court/working-calendar/holidays", { holidayDate: "2027-02-30", name: "Bad" })).statusCode).toBe(400);
  });

  it("amend: stale version -> 409; correct version -> name updated", async () => {
    expect((await patch(`/v1/court/working-calendar/holidays/${republicDay}`, { name: "Republic Day (Gantantra Diwas)", expectedVersion: versionOfRepublic + 5 })).statusCode).toBe(409);
    const res = await patch(`/v1/court/working-calendar/holidays/${republicDay}`, { name: "Republic Day (Gantantra Diwas)", expectedVersion: versionOfRepublic });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const h = (await get("/v1/court/working-calendar/holidays?courtId=default")).json().items[0];
    expect(h).toMatchObject({ name: "Republic Day (Gantantra Diwas)", version: versionOfRepublic + 1 });
    expect((await patch(`/v1/court/working-calendar/holidays/${randomUUID()}`, { name: "x", expectedVersion: 1 })).statusCode).toBe(404);
  });

  it("court-specific vacation (Winter Vacation) for COURT; tenant-level read roles cannot write", async () => {
    const res = await post("/v1/court/working-calendar/vacations", { courtId: COURT, name: "Winter Vacation", startDate: "2027-02-01", endDate: "2027-02-03" });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const v = (await get(`/v1/court/working-calendar/vacations?courtId=${COURT}`)).json();
    expect(v.items).toHaveLength(1);
    expect(v.items[0]).toMatchObject({ name: "Winter Vacation", startDate: "2027-02-01", endDate: "2027-02-03" });
    expect((await post("/v1/court/working-calendar/vacations", { name: "x", startDate: "2027-02-01", endDate: "2027-02-03" }, hdr(["court_clerk"]))).statusCode).toBe(403);
    expect((await post("/v1/court/working-calendar/vacations", { name: "Bad", startDate: "2027-02-05", endDate: "2027-02-03" })).statusCode).toBe(400);
  });

  it("COURT2 gets its own weekly-off override (Sunday only)", async () => {
    expect((await put("/v1/court/working-calendar/config", { courtId: COURT2, weeklyOffDays: [0] })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/working-calendar/config?courtId=${COURT2}`)).json()).toMatchObject({ configured: true, config: { weeklyOffDays: [0] } });
  });

  it("resolve: court-specific -> tenant default (weekly-off override; holidays union; vacations per court)", async () => {
    const c1 = (await get(`/v1/court/working-calendar/resolve?courtId=${COURT}&date=2027-01-26`)).json();
    expect(c1).toMatchObject({ calendarConfigured: true, weeklyOffDays: [0, 6], holidayCount: 1, vacationCount: 1, isWorkingDay: false, nextWorkingDay: "2027-01-27" });
    const c2 = (await get(`/v1/court/working-calendar/resolve?courtId=${COURT2}&date=2027-01-30`)).json();
    expect(c2).toMatchObject({ weeklyOffDays: [0], vacationCount: 0, isWorkingDay: true }); // Saturday works in COURT2
    const add = (await get(`/v1/court/working-calendar/resolve?courtId=${COURT}&date=2027-01-22&addWorkingDays=5`)).json();
    expect(add.shifted).toBe("2027-02-04"); // Mon25, Wed27, Thu28, Fri29, then Feb1-3 vacation -> Thu Feb4
  });
});

describe("limitation clock rolls to the next working day", () => {
  it("COURT (Sat/Sun off + Winter Vacation 1-3 Feb): raw Sunday 2027-01-31 -> Thursday 2027-02-04", async () => {
    const res = await post(`/v1/court/cases/${CASE_C1}/limitation`, { triggerKind: "appeal_order_date" }, hdr(["registrar"]));
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const c = await rows(T, (sql) => sql`SELECT due_date::text AS due, original_due_date::text AS orig FROM court.limitation_clock WHERE case_id = ${CASE_C1}`);
    expect(c).toEqual([{ due: "2027-02-04", orig: "2027-02-04" }]);
    const ev = (await events("court.limitation.computed")).map((e) => e.payload).find((p) => p.caseId === CASE_C1);
    expect(ev).toMatchObject({ dueDate: "2027-02-04", rawDueDate: "2027-01-31", rolledOver: true });
  });

  it("COURT2 (Sunday-only off, no vacation): raw Sunday 2027-01-31 -> Monday 2027-02-01", async () => {
    expect((await post(`/v1/court/cases/${CASE_C2}/limitation`, { triggerKind: "appeal_order_date" }, hdr(["registrar"]))).statusCode).toBe(202);
    await drainAllQueues();
    const c = await rows(T, (sql) => sql`SELECT due_date::text AS due FROM court.limitation_clock WHERE case_id = ${CASE_C2}`);
    expect(c).toEqual([{ due: "2027-02-01" }]);
  });

  it("the appeal gate honours the rolled date (filing on the rolled due date is in time)", async () => {
    const appeal = (filedDate: string) => app.inject({ method: "POST", url: "/v1/court/appeals", headers: hdr(["registrar"]), payload: {
      originalCaseId: CASE_C1, appealType: "appeal", grounds: "Order is contrary to the record", filedDate } });
    expect((await appeal("2027-02-04")).statusCode).toBe(202);
    const late = await appeal("2027-02-05");
    expect(late.statusCode).toBe(422);
    expect(late.json().error.details).toMatchObject({ dueDate: "2027-02-04", delayDays: 1 });
    await drainAllQueues();
  });
});

describe("reserved-order expected pronouncement date rolls past a holiday", () => {
  it("45 days from today lands on a holiday -> expected date is the next working day", async () => {
    const today = istDateOf(new Date());
    const raw = addDaysIso(today, 45);
    expect((await post("/v1/court/working-calendar/holidays", { courtId: COURT, holidayDate: raw, name: "Court Foundation Day", scope: "court" })).statusCode).toBe(202);
    await drainAllQueues();
    const v = (await rows(T, (sql) => sql`SELECT version FROM court.cases WHERE id = ${CASE_LIFE}`))[0].version as number;
    const res = await app.inject({ method: "PATCH", url: `/v1/court/cases/${CASE_LIFE}/status`, headers: hdr(["registrar"]), payload: { toStatus: "reserved", expectedVersion: v } });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const r = await rows(T, (sql) => sql`SELECT expected_pronouncement_date::text AS expected, original_expected_date::text AS orig FROM court.reserved_order WHERE case_id = ${CASE_LIFE}`);
    expect(r).toHaveLength(1);
    expect(r[0].expected).not.toBe(raw);
    expect(r[0].expected > raw).toBe(true);
    expect(r[0].orig).toBe(r[0].expected);
    const chk = (await get(`/v1/court/working-calendar/resolve?courtId=${COURT}&date=${r[0].expected}`)).json();
    expect(chk.isWorkingDay).toBe(true);
  });
});

describe("deactivate (soft) removes a holiday from the effective calendar", () => {
  it("deactivated holiday no longer blocks the day; list hides it unless includeInactive", async () => {
    const list = (await get("/v1/court/working-calendar/holidays?courtId=default")).json();
    const h = list.items[0];
    expect((await post(`/v1/court/working-calendar/holidays/${h.id}/deactivate`, { expectedVersion: h.version + 7 })).statusCode).toBe(409);
    expect((await post(`/v1/court/working-calendar/holidays/${h.id}/deactivate`, { expectedVersion: h.version })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get("/v1/court/working-calendar/holidays?courtId=default")).json().count).toBe(0);
    expect((await get("/v1/court/working-calendar/holidays?courtId=default&includeInactive=true")).json().count).toBe(1);
    expect((await get(`/v1/court/working-calendar/resolve?courtId=${COURT2}&date=2027-01-26`)).json().isWorkingDay).toBe(true);
    expect((await events("court.calendar.holiday_deactivated")).length).toBe(1);
  });
});

describe("tenant isolation", () => {
  it("another tenant cannot see this tenant's calendar rows", async () => {
    expect((await get("/v1/court/working-calendar/vacations", hdr(["court_admin"], NOCAL))).json().count).toBe(0);
    expect((await get("/v1/court/working-calendar/holidays", hdr(["court_admin"], NOCAL))).json().count).toBe(0);
  });
});
