/**
 * Court-room master + availability query — REAL Postgres (RLS under the non-superuser court_svc
 * role), real consumers on the APP's shared queue (subscribeConsumers + queue.start, the same
 * queue the routes publish to), real routes. Mirrors working-calendar.integration.test.ts.
 *
 * Proves:
 *   - both new tables are FORCE-RLS (unset GUC / other tenant see nothing); CHECK constraints hold
 *   - room CRUD through the command bus (202 -> consumer -> row + event + audit): create, duplicate
 *     code 409, unknown court 404, validation 400/422, optimistic-lock 409 on amend/deactivate,
 *     soft decommission (terminal)
 *   - blackout set/cancel (date-range and datetime-range) through the command bus
 *   - the availability query: status + operating hours + blackout windows, slot overlap/adjacency
 *   - tenant isolation and role gating
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { subscribeConsumers } from "../src/worker.js";
import { drainAllQueues } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const OTHER = randomUUID();
const ADMIN = randomUUID();
const COURT = randomUUID();   // District Court Complex, Nagpur
const COURT_B = randomUUID(); // Civil Court, Pune (same room code allowed)

const hdr = (roles: string[], tid = T) => ({
  authorization: `Bearer ${signToken({ sub: ADMIN, tid, roles, sid: "s-room" }, SECRET, 3600)}`,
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
  for (const tid of [T, OTHER]) {
    await asTenant(tid, async (sql) => {
      await sql`DELETE FROM court.court_room_blackout WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.court_room WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.courts WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${tid}`;
    });
  }
}

const post = (url: string, payload: unknown, h = admin()) => app.inject({ method: "POST", url, headers: h, payload: payload as never });
const patch = (url: string, payload: unknown, h = admin()) => app.inject({ method: "PATCH", url, headers: h, payload: payload as never });
const get = (url: string, h = admin()) => app.inject({ method: "GET", url, headers: h });

const ROOM3 = {
  courtId: COURT, roomCode: "cr-03", name: "Court Room No. 3", roomType: "physical", capacity: 60,
  building: "District Court Complex, Nagpur", floor: "Second Floor", location: "Civil Lines, Nagpur 440001",
  vcEnabled: true, facilities: { projector: true, witnessBox: true, wheelchairAccessible: true, vcEquipment: "Poly Studio X50" },
  openingTime: "10:00", closingTime: "17:00",
};

beforeAll(async () => {
  app = await buildApp();
  subscribeConsumers();
  await queue.start();
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT}, ${T}, 'District Court, Nagpur', 'district_court')`;
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT_B}, ${T}, 'Civil Court, Pune', 'district_court')`;
  });
});

afterAll(async () => {
  await queue.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("RLS + constraints on the new tables", () => {
  const TABLES = ["court_room", "court_room_blackout"];
  it("ENABLE + FORCE row level security on both", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = ANY(${TABLES})`;
    expect(r.length).toBe(2);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("an UNSET tenant GUC and another tenant see nothing; the owner tenant sees its row", async () => {
    const id = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.court_room (id, tenant_id, court_id, room_code, name, capacity)
      VALUES (${id}, ${T}, ${COURT}, 'RLS-1', 'Court Room No. 9', 40)`);
    expect((await sqlClient`SELECT id FROM court.court_room WHERE id = ${id}`).length).toBe(0);
    expect((await rows(OTHER, (sql) => sql`SELECT id FROM court.court_room WHERE id = ${id}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_room WHERE id = ${id}`)).length).toBe(1);
    await asTenant(T, (sql) => sql`DELETE FROM court.court_room WHERE id = ${id}`);
  });
  it("CHECK constraints reject bad rows (hours order, virtual without VC, blackout range, duplicate code)", async () => {
    const ins = (over: string) => asTenant(T, (sql) => sql.unsafe(
      `INSERT INTO court.court_room (id, tenant_id, court_id, room_code, name, capacity ${over.split("|")[0]})
       VALUES ('${randomUUID()}', '${T}', '${COURT}', '${randomUUID().slice(0, 8)}', 'Court Room No. 11', 10 ${over.split("|")[1]})`));
    await expect(ins(", opening_time, closing_time|, '17:00', '10:00'")).rejects.toThrow();
    await expect(ins(", opening_time|, '10:00'")).rejects.toThrow();
    await expect(ins(", room_type, vc_enabled|, 'virtual', false")).rejects.toThrow();
    await expect(ins(", status|, 'closed'")).rejects.toThrow();
    const rid = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.court_room (id, tenant_id, court_id, room_code, name, capacity) VALUES (${rid}, ${T}, ${COURT}, 'DUP-1', 'Court Room No. 12', 5)`);
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_room (id, tenant_id, court_id, room_code, name, capacity) VALUES (${randomUUID()}, ${T}, ${COURT}, 'dup-1', 'Court Room No. 13', 5)`)).rejects.toThrow();
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_room_blackout (id, tenant_id, room_id, reason, start_at, end_at)
      VALUES (${randomUUID()}, ${T}, ${rid}, 'bad', '2027-03-15T10:00:00Z', '2027-03-15T10:00:00Z')`)).rejects.toThrow();
    await asTenant(T, (sql) => sql`DELETE FROM court.court_room WHERE id = ${rid}`);
  });
});

describe("room master CRUD through the command bus", () => {
  let roomId = "";

  it("creates a room (202) -> row + event + audit; code is normalised to upper-case", async () => {
    const res = await post("/v1/court/rooms", ROOM3);
    expect(res.statusCode).toBe(202);
    roomId = res.json().roomId;
    await drainAllQueues();
    const r = (await get(`/v1/court/rooms/${roomId}`)).json();
    expect(r).toMatchObject({
      roomCode: "CR-03", name: "Court Room No. 3", roomType: "physical", capacity: 60, vcEnabled: true,
      status: "active", version: 1, courtId: COURT, openingTime: "10:00:00", closingTime: "17:00:00",
      facilities: { projector: true, witnessBox: true, wheelchairAccessible: true, vcEquipment: "Poly Studio X50" },
    });
    expect((await events("court.room.created")).length).toBe(1);
    expect((await rows(T, (sql) => sql`SELECT 1 FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'action' = 'create_court_room'`)).length).toBe(1);
  });

  it("duplicate room code in the same court -> 409; same code in another court is fine", async () => {
    const dup = await post("/v1/court/rooms", { ...ROOM3, roomCode: "CR-03", name: "Another" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("ROOM_CODE_EXISTS");
    const other = await post("/v1/court/rooms", { courtId: COURT_B, roomCode: "CR-03", name: "Court Room No. 3", capacity: 45 });
    expect(other.statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/rooms?courtId=${COURT_B}`)).json().count).toBe(1);
  });

  it("validation: unknown court 404, bad input 400, virtual room defaults VC on, contradiction rejected", async () => {
    expect((await post("/v1/court/rooms", { ...ROOM3, courtId: randomUUID(), roomCode: "X-1" })).statusCode).toBe(404);
    expect((await post("/v1/court/rooms", { ...ROOM3, roomCode: "X-2", capacity: 0 })).statusCode).toBe(400);
    expect((await post("/v1/court/rooms", { ...ROOM3, roomCode: "X-3", openingTime: "10:00", closingTime: undefined })).statusCode).toBe(400);
    expect((await post("/v1/court/rooms", { ...ROOM3, roomCode: "X-4", openingTime: "17:00", closingTime: "10:00" })).statusCode).toBe(400);
    expect((await post("/v1/court/rooms", { ...ROOM3, roomCode: "X-5", roomType: "virtual", vcEnabled: false })).statusCode).toBe(400);
    expect((await post("/v1/court/rooms", { ...ROOM3, roomCode: "X-6", facilities: { nested: { a: 1 } } })).statusCode).toBe(400);
    const v = await post("/v1/court/rooms", { courtId: COURT, roomCode: "VC-1", name: "Virtual Court Room 1", roomType: "virtual", capacity: 200 });
    expect(v.statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/rooms/${v.json().roomId}`)).json()).toMatchObject({ roomType: "virtual", vcEnabled: true, openingTime: null, closingTime: null });
  });

  it("list filters by court, type, status and vcEnabled", async () => {
    expect((await get(`/v1/court/rooms?courtId=${COURT}`)).json().count).toBe(2);
    expect((await get(`/v1/court/rooms?courtId=${COURT}&roomType=virtual`)).json().items.map((i: { roomCode: string }) => i.roomCode)).toEqual(["VC-1"]);
    expect((await get(`/v1/court/rooms?courtId=${COURT}&vcEnabled=true&status=active`)).json().count).toBe(2);
    expect((await get("/v1/court/rooms?status=decommissioned")).json().count).toBe(0);
  });

  it("amend: stale version -> 409; correct version updates fields + emits updated{changed}", async () => {
    expect((await patch(`/v1/court/rooms/${roomId}`, { capacity: 70, expectedVersion: 9 })).statusCode).toBe(409);
    const res = await patch(`/v1/court/rooms/${roomId}`, { capacity: 70, floor: "Third Floor", facilities: { projector: true, witnessBox: true }, expectedVersion: 1 });
    expect(res.statusCode).toBe(202);
    await drainAllQueues();
    const r = (await get(`/v1/court/rooms/${roomId}`)).json();
    expect(r).toMatchObject({ capacity: 70, floor: "Third Floor", version: 2, facilities: { projector: true, witnessBox: true } });
    const ev = (await events("court.room.updated")).map((e) => e.payload).find((p) => p.roomId === roomId);
    expect(ev.changed.sort()).toEqual(["capacity", "facilities", "floor"]);
    expect((await patch(`/v1/court/rooms/${randomUUID()}`, { capacity: 5, expectedVersion: 1 })).statusCode).toBe(404);
  });

  it("amend invariants: cannot make a room virtual-without-VC, cannot set decommissioned, hours must stay ordered", async () => {
    expect((await patch(`/v1/court/rooms/${roomId}`, { vcEnabled: false, roomType: "hybrid", expectedVersion: 2 })).statusCode).toBe(422);
    expect((await patch(`/v1/court/rooms/${roomId}`, { status: "decommissioned", expectedVersion: 2 })).statusCode).toBe(400);
    expect((await patch(`/v1/court/rooms/${roomId}`, { closingTime: "09:00", expectedVersion: 2 })).statusCode).toBe(422);
    // clearing both hours is allowed (open all day)
    expect((await patch(`/v1/court/rooms/${roomId}`, { openingTime: null, closingTime: null, expectedVersion: 2 })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/rooms/${roomId}`)).json()).toMatchObject({ openingTime: null, closingTime: null, version: 3 });
    // restore 10:00-17:00
    expect((await patch(`/v1/court/rooms/${roomId}`, { openingTime: "10:00", closingTime: "17:00", expectedVersion: 3 })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/rooms/${roomId}`)).json().version).toBe(4);
  });

  it("role gating: clerk reads but cannot write; unauthenticated tenant sees nothing", async () => {
    expect((await post("/v1/court/rooms", { ...ROOM3, roomCode: "Z-1" }, hdr(["court_clerk"]))).statusCode).toBe(403);
    expect((await get("/v1/court/rooms", hdr(["court_clerk"]))).statusCode).toBe(200);
    expect((await get("/v1/court/rooms", hdr(["court_admin"], OTHER))).json().count).toBe(0);
    expect((await get(`/v1/court/rooms/${roomId}`, hdr(["court_admin"], OTHER))).statusCode).toBe(404);
  });

  describe("availability query", () => {
    const avail = async (qs: string) => (await get(`/v1/court/rooms/${roomId}/availability?${qs}`));
    let blackoutA = ""; let blackoutAVersion = 1;

    it("plain day: available, operating window 10:00-17:00, one free window", async () => {
      const r = (await avail("date=2027-03-15")).json();
      expect(r).toMatchObject({ roomId, date: "2027-03-15", available: true, reasons: [], operatingWindow: { from: "10:00", to: "17:00" }, freeWindows: [{ from: "10:00", to: "17:00" }] });
    });

    it("slot outside operating hours is unavailable", async () => {
      const r = (await avail("date=2027-03-15&from=08:00&to=09:00")).json();
      expect(r.available).toBe(false);
      expect(r.reasons[0].code).toBe("OUTSIDE_OPERATING_HOURS");
      expect((await avail("date=2027-03-15&from=10:00&to=11:00")).json().available).toBe(true);
    });

    it("a datetime blackout (IST 12:00-14:00 maintenance) blocks overlapping slots only", async () => {
      const res = await post(`/v1/court/rooms/${roomId}/blackouts`, {
        kind: "maintenance", reason: "Air-conditioning servicing", startAt: "2027-03-15T12:00:00+05:30", endAt: "2027-03-15T14:00:00+05:30" });
      expect(res.statusCode).toBe(202);
      blackoutA = res.json().blackoutId;
      await drainAllQueues();
      const day = (await avail("date=2027-03-15")).json();
      expect(day.available).toBe(true);
      expect(day.freeWindows).toEqual([{ from: "10:00", to: "12:00" }, { from: "14:00", to: "17:00" }]);
      const hit = (await avail("date=2027-03-15&from=11:30&to=12:30")).json();
      expect(hit).toMatchObject({ available: false, reasons: [{ code: "BLACKOUT", detail: { blackoutIds: [blackoutA] } }] });
      expect((await avail("date=2027-03-15&from=11:00&to=12:00")).json().available).toBe(true);
      expect((await avail("date=2027-03-16&from=12:30&to=13:30")).json().available).toBe(true); // other day unaffected
      expect((await events("court.room.blackout_set")).map((e) => e.payload.action)).toEqual(["created"]);
      // idempotent duplicate
      expect((await post(`/v1/court/rooms/${roomId}/blackouts`, {
        kind: "maintenance", reason: "Air-conditioning servicing", startAt: "2027-03-15T12:00:00+05:30", endAt: "2027-03-15T14:00:00+05:30" })).json().blackoutId).toBe(blackoutA);
      await drainAllQueues();
      expect((await get(`/v1/court/rooms/${roomId}/blackouts`)).json().count).toBe(1);
    });

    it("cancel: stale version 409; correct version frees the window and is evented", async () => {
      expect((await post(`/v1/court/rooms/${roomId}/blackouts/${blackoutA}/cancel`, { expectedVersion: 9 })).statusCode).toBe(409);
      blackoutAVersion = (await get(`/v1/court/rooms/${roomId}/blackouts`)).json().items[0].version;
      expect((await post(`/v1/court/rooms/${roomId}/blackouts/${blackoutA}/cancel`, { expectedVersion: blackoutAVersion })).statusCode).toBe(202);
      await drainAllQueues();
      expect((await avail("date=2027-03-15&from=11:30&to=12:30")).json().available).toBe(true);
      expect((await get(`/v1/court/rooms/${roomId}/blackouts`)).json().count).toBe(0);
      expect((await get(`/v1/court/rooms/${roomId}/blackouts?includeInactive=true`)).json().count).toBe(1);
      expect((await events("court.room.blackout_set")).map((e) => e.payload.action).sort()).toEqual(["cancelled", "created"]);
      expect((await post(`/v1/court/rooms/${roomId}/blackouts/${randomUUID()}/cancel`, { expectedVersion: 1 })).statusCode).toBe(404);
      // recreating the identical cancelled window is refused (409) and emits nothing further
      const again = await post(`/v1/court/rooms/${roomId}/blackouts`, {
        kind: "maintenance", reason: "Air-conditioning servicing", startAt: "2027-03-15T12:00:00+05:30", endAt: "2027-03-15T14:00:00+05:30" });
      expect(again.statusCode).toBe(409);
      expect(again.json().error.code).toBe("ROOM_BLACKOUT_CANCELLED");
      await drainAllQueues();
      expect((await events("court.room.blackout_set")).length).toBe(2);
      expect((await avail("date=2027-03-15&from=12:00&to=13:00")).json().available).toBe(true);
      // a slightly different window is a new blackout and works
      expect((await post(`/v1/court/rooms/${roomId}/blackouts`, { kind: "maintenance", reason: "AC servicing (rescheduled)", startAt: "2027-03-15T12:00:00+05:30", endAt: "2027-03-15T14:30:00+05:30" })).statusCode).toBe(202);
      await drainAllQueues();
      expect((await avail("date=2027-03-15&from=12:00&to=13:00")).json().available).toBe(false);
      const list = (await get(`/v1/court/rooms/${roomId}/blackouts`)).json().items;
      expect((await post(`/v1/court/rooms/${roomId}/blackouts/${list[0].id}/cancel`, { expectedVersion: list[0].version })).statusCode).toBe(202);
      await drainAllQueues();
      expect((await events("court.room.blackout_set")).length).toBe(4);
    });

    it("a whole-day date-range blackout (renovation 16-17 Mar) blacks out the room; 18 Mar is free", async () => {
      const res = await post(`/v1/court/rooms/${roomId}/blackouts`, { kind: "renovation", reason: "Flooring renovation", startDate: "2027-03-16", endDate: "2027-03-17" });
      expect(res.statusCode).toBe(202);
      await drainAllQueues();
      const d16 = (await avail("date=2027-03-16")).json();
      expect(d16).toMatchObject({ available: false, freeWindows: [], reasons: [{ code: "FULLY_BLACKED_OUT" }] });
      expect((await avail("date=2027-03-17")).json().available).toBe(false);
      expect((await avail("date=2027-03-18")).json().available).toBe(true);
      expect((await avail("date=2027-03-15")).json().available).toBe(true);
    });

    it("blackout input validation", async () => {
      const b = (p: object) => post(`/v1/court/rooms/${roomId}/blackouts`, { reason: "x", ...p });
      expect((await b({})).statusCode).toBe(400);
      expect((await b({ startDate: "2027-03-20" })).statusCode).toBe(400);
      expect((await b({ startDate: "2027-03-20", endDate: "2027-03-19" })).statusCode).toBe(400);
      expect((await b({ startDate: "2027-03-20", endDate: "2027-03-20", startAt: "2027-03-20T10:00:00Z", endAt: "2027-03-20T11:00:00Z" })).statusCode).toBe(400);
      expect((await b({ startAt: "2027-03-20T11:00:00Z", endAt: "2027-03-20T10:00:00Z" })).statusCode).toBe(400);
      expect((await post(`/v1/court/rooms/${randomUUID()}/blackouts`, { reason: "x", startDate: "2027-03-20", endDate: "2027-03-20" })).statusCode).toBe(404);
    });

    it("availability input validation / unknown room", async () => {
      expect((await avail("date=2027-02-30")).statusCode).toBe(400);
      expect((await avail("date=2027-03-15&from=10:00")).statusCode).toBe(400);
      expect((await avail("date=2027-03-15&from=11:00&to=10:00")).statusCode).toBe(422);
      expect((await get(`/v1/court/rooms/${randomUUID()}/availability?date=2027-03-15`)).statusCode).toBe(404);
    });

    it("under_maintenance status makes the room unavailable; restoring active re-opens it", async () => {
      expect((await patch(`/v1/court/rooms/${roomId}`, { status: "under_maintenance", expectedVersion: 4 })).statusCode).toBe(202);
      await drainAllQueues();
      expect((await avail("date=2027-03-19")).json()).toMatchObject({ available: false, reasons: [{ code: "ROOM_UNDER_MAINTENANCE" }] });
      const ev = (await events("court.room.updated")).map((e) => e.payload).find((p) => p.status === "under_maintenance");
      expect(ev).toMatchObject({ previousStatus: "active", changed: ["status"] });
      expect((await patch(`/v1/court/rooms/${roomId}`, { status: "active", expectedVersion: 5 })).statusCode).toBe(202);
      await drainAllQueues();
      expect((await avail("date=2027-03-19")).json().available).toBe(true);
    });

    it("decommission (soft, terminal): stale 409; then unavailable, unmodifiable, no new blackouts", async () => {
      expect((await post(`/v1/court/rooms/${roomId}/deactivate`, { expectedVersion: 99 })).statusCode).toBe(409);
      expect((await post(`/v1/court/rooms/${roomId}/deactivate`, { expectedVersion: 6 })).statusCode).toBe(202);
      await drainAllQueues();
      expect((await get(`/v1/court/rooms/${roomId}`)).json().status).toBe("decommissioned");
      expect((await avail("date=2027-03-19")).json()).toMatchObject({ available: false, reasons: [{ code: "ROOM_DECOMMISSIONED" }] });
      expect((await patch(`/v1/court/rooms/${roomId}`, { status: "active", expectedVersion: 7 })).statusCode).toBe(422);
      const noStatus = await patch(`/v1/court/rooms/${roomId}`, { name: "Renamed after decommission", expectedVersion: 7 });
      expect(noStatus.statusCode).toBe(422);
      expect(noStatus.json().error.code).toBe("ROOM_INVALID");
      expect((await get(`/v1/court/rooms/${roomId}`)).json().name).toBe("Court Room No. 3");
      expect((await events("court.room.updated")).filter((e) => e.payload.roomId === roomId && e.payload.status === "decommissioned").length).toBe(0);
      expect((await post(`/v1/court/rooms/${roomId}/blackouts`, { reason: "x", startDate: "2027-04-01", endDate: "2027-04-01" })).statusCode).toBe(422);
      expect((await events("court.room.deactivated")).length).toBe(1);
      expect((await get(`/v1/court/rooms?courtId=${COURT}&status=decommissioned`)).json().count).toBe(1);
    });
  });
});
