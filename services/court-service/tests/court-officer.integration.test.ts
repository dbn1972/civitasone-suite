/**
 * Court Officer & Staff master + officer<->court mapping history (§8) — REAL Postgres (RLS under the
 * non-superuser court_svc role), real consumers on the APP's shared queue (subscribeConsumers +
 * queue.start, the same queue the routes publish to), real routes.
 *
 * Proves: FORCE-RLS; config-driven designations (§47); officer CRUD through the command bus (202 ->
 * consumer -> row + event + audit) with optimistic-lock 409; assign / additional charge / transfer /
 * substitute / end; HISTORY PRESERVED (transfer closes+opens, DB trigger refuses DELETE and edits of
 * closed or identity columns); as-of / who-held-the-court / active-kind queries; overlap 409;
 * soft-deactivate refused while in post.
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
const COURT_A = randomUUID(); // Tehsil Court, Sadar (Lucknow)
const COURT_B = randomUUID(); // SDM Court, Mohanlalganj
const COURT_C = randomUUID(); // Court of Collector, Lucknow

const hdr = (roles: string[], tid = T) => ({
  authorization: `Bearer ${signToken({ sub: ADMIN, tid, roles, sid: "s-officer" }, SECRET, 3600)}`,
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
const events = async (topic: string) => rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = ${topic}`);

async function cleanup() {
  for (const tid of [T, OTHER]) {
    await asTenant(tid, async (sql) => {
      await sql`select set_config('app.history_purge', 'on', true)`; // retention-style purge is the ONLY delete path
      await sql`DELETE FROM court.court_officer_assignment WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.court_officer WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.config_entries WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM court.courts WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${tid}`;
    });
  }
}

const post = (url: string, payload: unknown, h = admin()) => app.inject({ method: "POST", url, headers: h, payload: payload as never });
const patch = (url: string, payload: unknown, h = admin()) => app.inject({ method: "PATCH", url, headers: h, payload: payload as never });
const get = (url: string, h = admin()) => app.inject({ method: "GET", url, headers: h });

const ids: Record<string, string> = {};
async function registerOfficer(key: string, body: Record<string, unknown>): Promise<string> {
  const r = await post("/v1/court/officers", body);
  expect(r.statusCode).toBe(202);
  await drainAllQueues();
  ids[key] = r.json().officerId;
  return ids[key]!;
}
async function assignmentsOf(officerId: string) {
  return (await get(`/v1/court/officers/${officerId}/assignments`)).json().items as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

beforeAll(async () => {
  app = await buildApp();
  subscribeConsumers();
  await queue.start();
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT_A}, ${T}, 'Tehsil Court, Sadar, Lucknow', 'tehsil_court')`;
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT_B}, ${T}, 'SDM Court, Mohanlalganj', 'sdm_court')`;
    await sql`INSERT INTO court.courts (id, tenant_id, name, court_type) VALUES (${COURT_C}, ${T}, 'Court of the Collector, Lucknow', 'collector_court')`;
  });
});

afterAll(async () => {
  await queue.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("RLS + append-only history on the new tables", () => {
  it("ENABLE + FORCE row level security on both", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname IN ('court_officer','court_officer_assignment')`;
    expect(r.length).toBe(2);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("an UNSET tenant GUC and another tenant see nothing", async () => {
    const id = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.court_officer (id, tenant_id, officer_code, full_name, designation) VALUES (${id}, ${T}, 'RLS-1', 'Shri Mohan Lal Gupta', 'nazir')`);
    expect((await sqlClient`SELECT id FROM court.court_officer WHERE id = ${id}`).length).toBe(0);
    expect((await rows(OTHER, (sql) => sql`SELECT id FROM court.court_officer WHERE id = ${id}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_officer WHERE id = ${id}`)).length).toBe(1);
    await asTenant(T, (sql) => sql`DELETE FROM court.court_officer WHERE id = ${id}`);
  });
  it("the DB trigger refuses DELETE and edits of identity / closed rows", async () => {
    const oid = randomUUID(); const aid = randomUUID();
    await asTenant(T, async (sql) => {
      await sql`INSERT INTO court.court_officer (id, tenant_id, officer_code, full_name, designation) VALUES (${oid}, ${T}, 'TRG-1', 'Smt. Kavita Mishra', 'court_reader')`;
      await sql`INSERT INTO court.court_officer_assignment (id, tenant_id, officer_id, court_id, designation, effective_from)
        VALUES (${aid}, ${T}, ${oid}, ${COURT_A}, 'court_reader', '2026-04-01')`;
    });
    await expect(asTenant(T, (sql) => sql`DELETE FROM court.court_officer_assignment WHERE id = ${aid}`)).rejects.toThrow(/append-only/);
    await expect(asTenant(T, (sql) => sql`UPDATE court.court_officer_assignment SET court_id = ${COURT_B} WHERE id = ${aid}`)).rejects.toThrow(/immutable/);
    await expect(asTenant(T, (sql) => sql`UPDATE court.court_officer_assignment SET effective_from = '2026-01-01' WHERE id = ${aid}`)).rejects.toThrow(/immutable/);
    // closing is allowed once; afterwards the record is frozen
    await asTenant(T, (sql) => sql`UPDATE court.court_officer_assignment SET effective_to = '2026-06-30', ended_at = now(), end_reason = 'ended' WHERE id = ${aid}`);
    await expect(asTenant(T, (sql) => sql`UPDATE court.court_officer_assignment SET effective_to = '2026-12-31' WHERE id = ${aid}`)).rejects.toThrow(/closed history/);
    await expect(asTenant(T, (sql) => sql`UPDATE court.court_officer_assignment SET workload_limit = 5 WHERE id = ${aid}`)).rejects.toThrow(/closed history/);
    // CHECKs: end_reason only with ended_at; period order
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_officer_assignment (id, tenant_id, officer_id, court_id, designation, effective_from, effective_to)
      VALUES (${randomUUID()}, ${T}, ${oid}, ${COURT_A}, 'court_reader', '2026-06-10', '2026-06-01')`)).rejects.toThrow();
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_officer_assignment (id, tenant_id, officer_id, court_id, designation, effective_from, end_reason)
      VALUES (${randomUUID()}, ${T}, ${oid}, ${COURT_A}, 'court_reader', '2026-06-10', 'ended')`)).rejects.toThrow();
    await asTenant(T, async (sql) => {
      await sql`select set_config('app.history_purge', 'on', true)`;
      await sql`DELETE FROM court.court_officer_assignment WHERE id = ${aid}`;
      await sql`DELETE FROM court.court_officer WHERE id = ${oid}`;
    });
  });
});

describe("designations are tenant config (§47), not a code enum", () => {
  it("with no config the §8.1 fallback applies", async () => {
    const r = (await get("/v1/court/officers/designations")).json();
    expect(r.items).toEqual(expect.arrayContaining(["tehsildar", "naib_tehsildar", "nazir", "presiding_officer"]));
    expect(r.items).not.toContain("tribunal_registrar");
  });
  it("an unknown designation is refused (422) until the tenant adds it to the officer_designation master", async () => {
    const body = { officerCode: "CC-REG-001", fullName: "Shri Anil Kumar Verma", designation: "tribunal_registrar" };
    expect((await post("/v1/court/officers", body)).statusCode).toBe(422);
    const setDesignation = (k: string, label: string) => post("/v1/court/config", { namespace: "officer_designation", configKey: k, label, value: { label } });
    expect((await setDesignation("tribunal_registrar", "Tribunal Registrar")).statusCode).toBe(202);
    await drainAllQueues();
    // the tenant set is now AUTHORITATIVE (replaces the fallback) — so add the designations this suite uses too
    for (const [k, label] of [["tehsildar", "Tehsildar"], ["naib_tehsildar", "Naib Tehsildar"], ["sdm", "Sub-Divisional Magistrate"], ["collector", "Collector"], ["court_reader", "Court Reader"], ["nazir", "Nazir"]] as const) {
      expect((await setDesignation(k, label)).statusCode).toBe(202);
    }
    await drainAllQueues();
    const eff = (await get("/v1/court/officers/designations")).json().items as string[];
    expect(eff).toContain("tribunal_registrar");
    expect(eff).not.toContain("judge"); // restricted to the tenant's own set
    expect((await post("/v1/court/officers", body)).statusCode).toBe(202);
    await drainAllQueues();
    expect((await post("/v1/court/officers", { ...body, officerCode: "CC-JDG-002", designation: "judge" })).statusCode).toBe(422);
  });
});

describe("officer master through the command bus", () => {
  it("registers an officer: row + event + audit; the event carries no name/contact", async () => {
    const id = await registerOfficer("anita", {
      officerCode: "UP-TEH-0412", fullName: "Smt. Anita Sharma", designation: "tehsildar",
      email: "anita.sharma@up.gov.in", phone: "+91-9415012345", dscRef: "DSC-NIC-2025-118342", employeeRef: "UPRS/2014/0412", activeFrom: "2014-07-01",
    });
    const o = (await get(`/v1/court/officers/${id}`)).json();
    expect(o).toMatchObject({ officerCode: "UP-TEH-0412", fullName: "Smt. Anita Sharma", designation: "tehsildar", status: "active", version: 1, dscRef: "DSC-NIC-2025-118342" });
    const ev = (await events("court.officer.registered")).filter((e) => e.payload.officerCode === "UP-TEH-0412");
    expect(ev.length).toBe(1);
    expect(JSON.stringify(ev[0].payload)).not.toMatch(/Anita|anita\.sharma|9415012345/);
    expect((await rows(T, (sql) => sql`SELECT 1 FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'action' = 'register_officer' AND payload->>'resourceId' = ${id}`)).length).toBe(1);
  });
  it("registers the rest of the roster", async () => {
    await registerOfficer("naib", { officerCode: "UP-NTH-0877", fullName: "Shri Rajesh Kumar Yadav", designation: "naib_tehsildar" });
    await registerOfficer("sdm", { officerCode: "UP-SDM-0231", fullName: "Shri R. Venkatesan", designation: "sdm" });
    await registerOfficer("collector", { officerCode: "UP-COL-0019", fullName: "Smt. Meenakshi Iyer", designation: "collector" });
    await registerOfficer("reader", { officerCode: "UP-RDR-1290", fullName: "Shri Suresh Chandra Dubey", designation: "court_reader" });
  });
  it("duplicate officer code -> 409; unknown id -> 404; bad date / email -> 400", async () => {
    expect((await post("/v1/court/officers", { officerCode: "up-teh-0412", fullName: "Someone Else", designation: "tehsildar" })).statusCode).toBe(409);
    expect((await get(`/v1/court/officers/${randomUUID()}`)).statusCode).toBe(404);
    expect((await post("/v1/court/officers", { officerCode: "X-1", fullName: "Y", designation: "tehsildar", activeFrom: "2026-02-30" })).statusCode).toBe(400);
    expect((await post("/v1/court/officers", { officerCode: "X-2", fullName: "Y", designation: "tehsildar", email: "not-an-email" })).statusCode).toBe(400);
  });
  it("amend: stale expectedVersion -> 409; correct version updates and bumps version", async () => {
    const id = ids.anita!;
    expect((await patch(`/v1/court/officers/${id}`, { phone: "+91-9415099999", expectedVersion: 7 })).statusCode).toBe(409);
    expect((await patch(`/v1/court/officers/${id}`, { phone: "+91-9415099999", dscRef: null, expectedVersion: 1 })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/officers/${id}`)).json()).toMatchObject({ phone: "+91-9415099999", dscRef: null, version: 2, fullName: "Smt. Anita Sharma" });
    expect((await events("court.officer.updated")).length).toBe(1);
  });
  it("list filters by designation and free text", async () => {
    expect((await get("/v1/court/officers?designation=sdm")).json().items.map((o: { officerCode: string }) => o.officerCode)).toEqual(["UP-SDM-0231"]);
    expect((await get("/v1/court/officers?q=venkat")).json().count).toBe(1);
  });
  it("read-only roles cannot write; other tenants cannot see the roster", async () => {
    expect((await post("/v1/court/officers", { officerCode: "Z-1", fullName: "Z Z", designation: "tehsildar" }, hdr(["court_clerk"]))).statusCode).toBe(403);
    expect((await get("/v1/court/officers", hdr(["court_admin"], OTHER))).json().count).toBe(0);
  });
});

describe("assignment lifecycle + preserved history", () => {
  it("assigns an officer to a court (regular post) — event + audit; validates court and period", async () => {
    const r = await post(`/v1/court/officers/${ids.anita}/assignments`, {
      courtId: COURT_A, effectiveFrom: "2026-04-01", jurisdiction: { tehsil: "Sadar", district: "Lucknow" },
      allocationRulesRef: "alloc-rule-revenue-civil-01", workloadLimit: 250, authorisationOrderRef: "GO/Rev/2026/1187", authorisationOrderDate: "2026-03-25", dscRef: "DSC-NIC-2026-0042",
    });
    expect(r.statusCode).toBe(202);
    ids.a1 = r.json().assignmentId;
    await drainAllQueues();
    const list = await assignmentsOf(ids.anita!);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: ids.a1, courtId: COURT_A, designation: "tehsildar", assignmentType: "regular", effectiveFrom: "2026-04-01", effectiveTo: null,
      workloadLimit: 250, authorisationOrderRef: "GO/Rev/2026/1187", additionalCharge: false, jurisdiction: { tehsil: "Sadar", district: "Lucknow" },
    });
    expect((await events("court.officer.assigned")).length).toBe(1);
    expect((await post(`/v1/court/officers/${ids.anita}/assignments`, { courtId: randomUUID(), effectiveFrom: "2026-04-01" })).statusCode).toBe(404);
    expect((await post(`/v1/court/officers/${ids.anita}/assignments`, { courtId: COURT_B, effectiveFrom: "2026-05-01", effectiveTo: "2026-04-01" })).statusCode).toBe(400);
    expect((await post(`/v1/court/officers/${ids.anita}/assignments`, { courtId: COURT_B, effectiveFrom: "2026-05-01", designation: "not_a_role" })).statusCode).toBe(422);
    expect((await post(`/v1/court/officers/${ids.anita}/assignments`, { courtId: COURT_B, effectiveFrom: "2026-05-01", assignmentType: "delegation" })).statusCode).toBe(400);
  });

  it("a second overlapping REGULAR post is refused (409); an additional charge is allowed", async () => {
    expect((await post(`/v1/court/officers/${ids.anita}/assignments`, { courtId: COURT_B, effectiveFrom: "2026-08-01" })).statusCode).toBe(409);
    const r = await post(`/v1/court/officers/${ids.anita}/additional-charge`, { courtId: COURT_B, designation: "sdm", effectiveFrom: "2026-08-01", effectiveTo: "2026-10-31", reason: "Additional charge during vacancy of SDM post" });
    expect(r.statusCode).toBe(202);
    ids.ac = r.json().assignmentId;
    await drainAllQueues();
    expect((await events("court.officer.additional_charge_set")).length).toBe(1);
    const ac = (await assignmentsOf(ids.anita!)).find((a) => a.id === ids.ac)!;
    expect(ac).toMatchObject({ assignmentType: "additional_charge", additionalCharge: true, designation: "sdm" });
    // the exact same additional charge again overlaps itself -> 409
    expect((await post(`/v1/court/officers/${ids.anita}/additional-charge`, { courtId: COURT_B, designation: "sdm", effectiveFrom: "2026-09-01" })).statusCode).toBe(409);
  });

  it("who-held-the-court as of a date, and active additional-charge lookup", async () => {
    const h = async (court: string, asOf: string) => (await get(`/v1/court/officers/courts/${court}/holders?asOf=${asOf}`)).json();
    expect((await h(COURT_A, "2026-03-31")).count).toBe(0);
    const on = await h(COURT_A, "2026-04-01");
    expect(on.items.map((i: { officer: { officerCode: string } }) => i.officer.officerCode)).toEqual(["UP-TEH-0412"]);
    expect(on.items[0].officer.fullName).toBe("Smt. Anita Sharma");
    expect((await h(COURT_B, "2026-07-31")).count).toBe(0);
    expect((await h(COURT_B, "2026-08-01")).items[0]).toMatchObject({ assignmentType: "additional_charge", additionalCharge: true });
    expect((await h(COURT_B, "2026-11-01")).count).toBe(0);
    const active = (await get("/v1/court/officers/assignments/active?kind=additional_charge&asOf=2026-09-15")).json();
    expect(active.items.map((i: { id: string }) => i.id)).toEqual([ids.ac]);
    expect((await get("/v1/court/officers/assignments/active?kind=additional_charge&asOf=2026-12-01")).json().count).toBe(0);
    expect((await get("/v1/court/officers/assignments/active?kind=bogus")).statusCode).toBe(400);
  });

  it("substitute cover: covered holder is flagged only while the substitute is active; the covered record is untouched", async () => {
    const before = (await get(`/v1/court/officers/assignments/${ids.a1}`)).json();
    const r = await post(`/v1/court/officers/assignments/${ids.a1}/substitute`, {
      substituteOfficerId: ids.naib, effectiveFrom: "2026-06-01", effectiveTo: "2026-06-15", reason: "Earned leave of the Tehsildar", authorisationOrderRef: "DM/Lko/2026/Leave-77",
    });
    expect(r.statusCode).toBe(202);
    ids.sub = r.json().assignmentId;
    await drainAllQueues();
    expect((await events("court.officer.substitute_set")).length).toBe(1);
    const during = (await get(`/v1/court/officers/courts/${COURT_A}/holders?asOf=2026-06-10`)).json();
    expect(during.items.map((i: { id: string }) => i.id).sort()).toEqual([ids.a1, ids.sub].sort());
    expect(during.items.find((i: { id: string }) => i.id === ids.a1)).toMatchObject({ covered: true, coveredBy: [ids.sub] });
    expect(during.items.find((i: { id: string }) => i.id === ids.sub)).toMatchObject({ assignmentType: "substitute", substituteForAssignmentId: ids.a1, substituteForOfficerId: ids.anita });
    expect((await get(`/v1/court/officers/courts/${COURT_A}/holders?asOf=2026-06-20`)).json().items.find((i: { id: string }) => i.id === ids.a1).covered).toBe(false);
    expect((await get(`/v1/court/officers/assignments/${ids.a1}`)).json().version).toBe(before.version); // covered assignment not modified
    const act = (await get("/v1/court/officers/assignments/active?kind=substitute&asOf=2026-06-10")).json();
    expect(act.items.map((i: { id: string }) => i.id)).toEqual([ids.sub]);
    // rules: self-substitution, outside the covered period, a substitute of a substitute
    expect((await post(`/v1/court/officers/assignments/${ids.a1}/substitute`, { substituteOfficerId: ids.anita, effectiveFrom: "2026-07-01", effectiveTo: "2026-07-05" })).statusCode).toBe(422);
    expect((await post(`/v1/court/officers/assignments/${ids.a1}/substitute`, { substituteOfficerId: ids.naib, effectiveFrom: "2026-03-01", effectiveTo: "2026-03-05" })).statusCode).toBe(422);
    expect((await post(`/v1/court/officers/assignments/${ids.sub}/substitute`, { substituteOfficerId: ids.reader, effectiveFrom: "2026-06-02", effectiveTo: "2026-06-03" })).statusCode).toBe(422);
  });

  it("TRANSFER closes the predecessor the day before and opens a linked successor — nothing is deleted", async () => {
    const cur = (await get(`/v1/court/officers/assignments/${ids.a1}`)).json();
    expect((await post(`/v1/court/officers/assignments/${ids.a1}/transfer`, { toCourtId: COURT_C, designation: "tehsildar", effectiveFrom: "2026-11-01", expectedVersion: cur.version + 3 })).statusCode).toBe(409);
    expect((await post(`/v1/court/officers/assignments/${ids.a1}/transfer`, { toCourtId: COURT_A, effectiveFrom: "2026-11-01", expectedVersion: cur.version })).statusCode).toBe(422); // same court + designation
    const r = await post(`/v1/court/officers/assignments/${ids.a1}/transfer`, {
      toCourtId: COURT_C, designation: "tehsildar", effectiveFrom: "2026-11-01", expectedVersion: cur.version, authorisationOrderRef: "GO/Rev/2026/2210", authorisationOrderDate: "2026-10-20",
    });
    expect(r.statusCode).toBe(202);
    ids.a2 = r.json().newAssignmentId;
    await drainAllQueues();
    const hist = await assignmentsOf(ids.anita!);
    const old = hist.find((a) => a.id === ids.a1)!;
    const next = hist.find((a) => a.id === ids.a2)!;
    expect(old).toMatchObject({ effectiveTo: "2026-10-31", endReason: "transferred", courtId: COURT_A });
    expect(old.endedAt).toBeTruthy();
    expect(old.endedBy).toBe(ADMIN);
    expect(next).toMatchObject({ courtId: COURT_C, effectiveFrom: "2026-11-01", effectiveTo: null, predecessorAssignmentId: ids.a1, endReason: null, authorisationOrderRef: "GO/Rev/2026/2210" });
    // ordered history: regular(A) -> additional charge(B) -> regular(C) by start date; both regular rows still present
    expect(hist.map((a) => a.id)).toEqual([ids.a1, ids.ac, ids.a2]);
    const ev = await events("court.officer.transferred");
    expect(ev.length).toBe(1);
    expect(ev[0].payload).toMatchObject({ fromAssignmentId: ids.a1, toAssignmentId: ids.a2, fromCourtId: COURT_A, toCourtId: COURT_C });
    // a closed assignment cannot be transferred or ended again (409/422 at pre-check)
    expect((await post(`/v1/court/officers/assignments/${ids.a1}/end`, { effectiveTo: "2026-09-30", expectedVersion: old.version })).statusCode).toBe(409);
  });

  it("as-of queries reconstruct who held each court across the transfer (no gap, no double-hold)", async () => {
    const codes = async (court: string, asOf: string) =>
      ((await get(`/v1/court/officers/courts/${court}/holders?asOf=${asOf}`)).json().items as Array<{ officer: { officerCode: string } }>).map((i) => i.officer.officerCode);
    expect(await codes(COURT_A, "2026-10-31")).toEqual(["UP-TEH-0412"]);
    expect(await codes(COURT_A, "2026-11-01")).toEqual([]);
    expect(await codes(COURT_C, "2026-10-31")).toEqual([]);
    expect(await codes(COURT_C, "2026-11-01")).toEqual(["UP-TEH-0412"]);
    const filtered = (await get(`/v1/court/officers/courts/${COURT_A}/holders?asOf=2026-06-10&assignmentType=regular`)).json();
    expect(filtered.count).toBe(1);
    expect(filtered.items[0]).toMatchObject({ covered: true }); // cover still visible under a type filter
    const byOfficer = (await get(`/v1/court/officers/${ids.anita}/assignments?asOf=2026-09-01`)).json();
    expect(byOfficer.items.map((a: { id: string }) => a.id).sort()).toEqual([ids.a1, ids.ac].sort());
    const courtHistory = (await get(`/v1/court/officers/courts/${COURT_A}/history`)).json();
    expect(courtHistory.items.map((a: { id: string }) => a.id)).toEqual([ids.a1, ids.sub]);
    expect(courtHistory.items[0].officer.officerCode).toBe("UP-TEH-0412");
  });

  it("END: shortens an open-ended assignment, closes it with end_reason, emits the event; cannot lengthen; stale version 409", async () => {
    const r1 = await post(`/v1/court/officers/${ids.collector}/assignments`, { courtId: COURT_C, effectiveFrom: "2026-05-01", authorisationOrderRef: "GO/Appt/2026/311" });
    ids.col = r1.json().assignmentId;
    await drainAllQueues();
    const cur = (await get(`/v1/court/officers/assignments/${ids.col}`)).json();
    expect((await post(`/v1/court/officers/assignments/${ids.col}/end`, { effectiveTo: "2026-04-01", expectedVersion: cur.version })).statusCode).toBe(422);
    expect((await post(`/v1/court/officers/assignments/${ids.col}/end`, { effectiveTo: "2026-12-31", expectedVersion: cur.version + 2 })).statusCode).toBe(409);
    expect((await post(`/v1/court/officers/assignments/${ids.col}/end`, { effectiveTo: "2026-12-31", reason: "Promoted as Divisional Commissioner", expectedVersion: cur.version })).statusCode).toBe(202);
    await drainAllQueues();
    const ended = (await get(`/v1/court/officers/assignments/${ids.col}`)).json();
    expect(ended).toMatchObject({ effectiveTo: "2026-12-31", endReason: "ended", reason: "Promoted as Divisional Commissioner", version: cur.version + 1 });
    expect((await events("court.officer.assignment_ended")).length).toBe(1);
    expect((await get(`/v1/court/officers/courts/${COURT_C}/holders?asOf=2027-01-01`)).json().items.map((i: { id: string }) => i.id)).toEqual([ids.a2]);
    expect((await get(`/v1/court/officers/assignments/${randomUUID()}`)).statusCode).toBe(404);
  });

  it("delegation carries the delegating officer; unknown delegator is refused", async () => {
    const r = await post(`/v1/court/officers/${ids.sdm}/assignments`, { courtId: COURT_B, assignmentType: "delegation", delegatedByOfficerId: ids.collector, effectiveFrom: "2027-01-05", effectiveTo: "2027-01-20", authorisationOrderRef: "DM/Lko/2027/Del-03" });
    expect(r.statusCode).toBe(202);
    await drainAllQueues();
    const d = (await get(`/v1/court/officers/assignments/${r.json().assignmentId}`)).json();
    expect(d).toMatchObject({ assignmentType: "delegation", delegatedByOfficerId: ids.collector, designation: "sdm" });
    expect((await post(`/v1/court/officers/${ids.sdm}/assignments`, { courtId: COURT_B, assignmentType: "delegation", delegatedByOfficerId: randomUUID(), effectiveFrom: "2027-02-01" })).statusCode).toBe(404);
  });

  it("concurrent conflicting assigns serialise on the officer row: exactly one wins", async () => {
    await registerOfficer("racer", { officerCode: "UP-NTH-0999", fullName: "Shri Ashok Pratap Singh", designation: "naib_tehsildar" });
    const [x, y] = await Promise.all([
      post(`/v1/court/officers/${ids.racer}/assignments`, { courtId: COURT_A, effectiveFrom: "2027-03-01" }),
      post(`/v1/court/officers/${ids.racer}/assignments`, { courtId: COURT_B, effectiveFrom: "2027-03-15" }),
    ]);
    expect([x.statusCode, y.statusCode].every((c) => c === 202 || c === 409)).toBe(true);
    await drainAllQueues();
    expect((await assignmentsOf(ids.racer!)).length).toBe(1);
  });

  it("DEACTIVATE is soft and refused while the officer is in post; allowed once their posts end; never deletes", async () => {
    const o = (await get(`/v1/court/officers/${ids.reader}`)).json();
    const a = await post(`/v1/court/officers/${ids.reader}/assignments`, { courtId: COURT_A, effectiveFrom: "2026-04-01" });
    await drainAllQueues();
    expect((await post(`/v1/court/officers/${ids.reader}/deactivate`, { expectedVersion: o.version })).statusCode).toBe(409);
    const cur = (await get(`/v1/court/officers/assignments/${a.json().assignmentId}`)).json();
    expect((await post(`/v1/court/officers/assignments/${a.json().assignmentId}/end`, { effectiveTo: "2026-09-30", expectedVersion: cur.version })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await post(`/v1/court/officers/${ids.reader}/deactivate`, { expectedVersion: o.version })).statusCode).toBe(202);
    await drainAllQueues();
    const after = (await get(`/v1/court/officers/${ids.reader}`)).json();
    expect(after.status).toBe("inactive");
    expect((await events("court.officer.deactivated")).length).toBe(1);
    // an inactive officer cannot receive a new assignment; history is intact; reactivation restores it
    expect((await post(`/v1/court/officers/${ids.reader}/assignments`, { courtId: COURT_B, effectiveFrom: "2027-01-01" })).statusCode).toBe(422);
    expect((await assignmentsOf(ids.reader!)).length).toBe(1);
    expect((await post(`/v1/court/officers/${ids.reader}/reactivate`, { expectedVersion: after.version })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/officers/${ids.reader}`)).json().status).toBe("active");
  });

  it("nothing in the suite hard-deleted any history: every assignment row created is still present", async () => {
    const all = await rows(T, (sql) => sql`SELECT id, ended_at, effective_to FROM court.court_officer_assignment WHERE tenant_id = ${T}`);
    const present = new Set(all.map((r) => r.id));
    for (const k of ["a1", "a2", "ac", "sub", "col"]) expect(present.has(ids[k]!)).toBe(true);
    expect(all.find((r) => r.id === ids.a1)!.ended_at).toBeTruthy();
  });
});
