/**
 * SmartTransfer transfer lifecycle — real Postgres, end to end through the HTTP routes, the SHARED memory queue,
 * the transactional outbox relay and every command consumer:
 *
 *   cycle -> request (draft/submitted/eligible) -> preference + counselling -> draw -> scenario -> run
 *   (run.requested -> solve.requested -> assignments + evidence) -> assignment accept/lock -> order (maker-checker,
 *   authority ladder) -> publish -> relieving (LPC trigger) -> joining (closes) -> appeal (modified => re-order)
 *
 * for INTER-DISTRICT (full chain + appeal), DEPUTATION and INTER-CADRE. The consumers run against the app's shared
 * queue (registerAllConsumers(queue)); the outbox relay is pumped manually (relayOnce on the BYPASSRLS scanner pool)
 * so solve.requested / domain events travel exactly as the worker would carry them.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { relayOnce, outboxMessages } from "@civitasone/outbox";
import { runWithTenant } from "@civitasone/db";
import { smartTransferContractPack } from "@civitasone/events/contracts";
import { buildApp } from "../src/app.js";
import { queue } from "../src/shared/infra.js";
import { db, sqlClient } from "../src/shared/db.js";
import { scannerDb, scannerSqlClient } from "../src/shared/scanner-db.js";
import { registerAllConsumers } from "../src/consumers.js";
import { orders, relievingRecords, joiningRecords, draws, evidence, assignments, preferences } from "../src/modules/movement/schema.js";
import { runDraw } from "../src/modules/preference/domain.js";
import { authHeader, stubCompositionFetch } from "./_helpers.js";

const T = randomUUID();
const J = randomUUID();
const actor = (roles: string[]) => ({ id: randomUUID(), roles });
const ADMIN = actor(["smarttransfer_admin"]);
const MAKER = actor(["smarttransfer_approver"]); // L1 only
const REQUESTER = actor(["smarttransfer_approver"]); // raises E2's request, also L1
const APPROVER = actor(["smarttransfer_approver", "dept_head"]); // L2 (cadre-controlling)
const HEAD = actor(["smarttransfer_head"]); // L3 (state government)
const APPEAL_AUTH = actor(["dept_head"]);
const USER = actor(["smarttransfer_user"]); // read/raise only — no authority rung

let app: FastifyInstance;
let restoreFetch: () => void;

beforeAll(async () => {
  restoreFetch = stubCompositionFetch(() => ({ configured: true, data: [{ name: "smarttransfer" }] }));
  app = await buildApp();
  await app.ready();
  registerAllConsumers(queue); // the app's SHARED queue — NOT a private MemoryQueue
});
afterAll(async () => {
  restoreFetch();
  await app.close();
  await sqlClient.end();
  await scannerSqlClient.end();
});

// ── harness ────────────────────────────────────────────────────────────────
async function api(method: "GET" | "POST", url: string, who: { id: string; roles: string[] }, body?: unknown) {
  const res = await app.inject({ method, url, headers: authHeader(T, who.id, who.roles, [J]), ...(body !== undefined ? { payload: body as object } : {}) });
  return { status: res.statusCode, json: res.json() as Record<string, any> };
}
/** Pump: relay the outbox (scanner pool) into the shared queue and drain consumers until quiescent. */
async function settle() {
  for (let i = 0; i < 12; i++) {
    await queue.drain();
    const n = await relayOnce(scannerDb as never, queue, 100, "smarttransfer");
    await queue.drain();
    if (n === 0) return;
  }
}
type Cmd = { accepted: Record<string, any>; status: string; code?: string };
/** POST a command, settle, and return its terminal D-20 status. */
async function cmd(url: string, who: { id: string; roles: string[] }, body?: unknown): Promise<Cmd> {
  const r = await api("POST", url, who, body ?? {});
  expect(r.status, `${url} -> ${JSON.stringify(r.json)}`).toBe(202);
  await settle();
  const st = await api("GET", r.json.statusUrl, who);
  expect(st.status).toBe(200);
  return { accepted: r.json, status: st.json.data.status, code: st.json.data.code };
}
async function ok(url: string, who: { id: string; roles: string[] }, body?: unknown) {
  const c = await cmd(url, who, body);
  expect(c.status, `${url}: ${c.code}`).toBe("succeeded");
  return c.accepted;
}
const get = async (url: string, who = ADMIN) => (await api("GET", url, who)).json.data;

const CADRE = "Group B Ministerial";
const profile = (over: Record<string, unknown> = {}) => ({
  cadre: CADRE,
  district: "Cuttack",
  currentPostSince: "2019-06-01T00:00:00.000Z",
  disciplinaryHold: false,
  sourceOfficeId: randomUUID(),
  designation: "Senior Assistant",
  ...over,
});
const CAL = { opensAt: "2026-06-01T00:00:00.000Z", freezesAt: "2026-08-01T00:00:00.000Z", closesAt: "2026-09-30T00:00:00.000Z" };

async function openCycle(name: string): Promise<string> {
  await ok("/v1/smarttransfer/cycles", ADMIN, { name, movementTypeId: randomUUID(), calendar: CAL });
  const list = await get("/v1/smarttransfer/cycles?pageSize=100");
  const id = list.find((c: { name: string }) => c.name === name).id as string;
  await ok(`/v1/smarttransfer/cycles/${id}/open`, ADMIN);
  return id;
}
/** create -> submit -> validate; returns the request id. */
async function raise(cycleId: string, employeeId: string, body: Record<string, unknown>, who = ADMIN): Promise<string> {
  const a = await ok("/v1/smarttransfer/requests", who, { cycleId, employeeId, initiation: "admin", reasonCode: "ADMINISTRATIVE_EXIGENCY", ...body });
  await ok(`/v1/smarttransfer/requests/${a.id}/submit`, who);
  await ok(`/v1/smarttransfer/requests/${a.id}/validate`, who);
  return a.id as string;
}
async function prefer(requestId: string, postIds: string[], who = ADMIN) {
  return cmd("/v1/smarttransfer/preferences", who, { requestId, items: postIds.map((postId, i) => ({ postId, rank: i + 1 })) });
}
async function solveRun(cycleId: string, capacity: Record<string, number>, seed = 7) {
  const sc = await ok("/v1/smarttransfer/scenarios", ADMIN, { cycleId, name: `Scenario ${randomUUID().slice(0, 6)}`, capacity });
  const run = await ok("/v1/smarttransfer/runs", ADMIN, { scenarioId: sc.id, seed });
  const row = await get(`/v1/smarttransfer/runs/${run.runId}`);
  return { runId: run.runId as string, run: row };
}
async function assignmentsOf(runId: string) {
  return (await get(`/v1/smarttransfer/assignments?runId=${runId}&pageSize=100`)) as Array<Record<string, any>>;
}
const fromDb = <R>(fn: () => Promise<R>) => runWithTenant(T, fn);

describe("lifecycle — INTER-DISTRICT (full chain + appeal that modifies an order)", () => {
  const E1 = randomUUID(), E2 = randomUUID(), E3 = randomUUID(), E4 = randomUUID(), E5 = randomUUID();
  const PA = randomUUID(), PB = randomUUID(), PC = randomUUID();
  let cycleId: string, r1: string, r2: string, runId: string;
  let o1: string, o2: string;

  it("requests: eligible / ineligible verdicts are reasoned and replayable; duplicates and closed cycles are refused", async () => {
    cycleId = await openCycle("Annual General Transfer 2026-27 — Group B Ministerial");
    const target = { district: "Ganjam", cadre: CADRE };
    r1 = await raise(cycleId, E1, { movementKind: "inter_district", profile: profile(), target });
    r2 = await raise(cycleId, E2, { movementKind: "inter_district", profile: profile(), target }, REQUESTER);
    await raise(cycleId, E3, { movementKind: "inter_district", profile: profile({ district: "Khordha" }), target: { district: "Cuttack", cadre: CADRE } });
    const r4 = await raise(cycleId, E4, { movementKind: "inter_district", profile: profile({ currentPostSince: "2025-01-15T00:00:00.000Z" }), target });
    const r5 = await raise(cycleId, E5, { movementKind: "inter_district", profile: profile({ disciplinaryHold: true }), target });
    expect((await get(`/v1/smarttransfer/requests/${r1}`)).status).toBe("eligible");
    const bad4 = await get(`/v1/smarttransfer/requests/${r4}`);
    expect(bad4.status).toBe("ineligible");
    expect(bad4.eligibility.reasons).toEqual(["TENURE_BELOW_MINIMUM"]);
    expect(bad4.eligibility.asOf).toBe(CAL.freezesAt); // replayable: cycle freeze instant, not the wall clock
    expect((await get(`/v1/smarttransfer/requests/${r5}`)).eligibility.reasons).toEqual(["DISCIPLINARY_HOLD"]);
    expect(bad4.details.history.map((h: { status: string }) => h.status)).toEqual(["draft", "submitted", "validated", "ineligible"]);
    expect(bad4.requiredAuthority).toBe("appointing_authority");

    const dup = await cmd("/v1/smarttransfer/requests", ADMIN, { cycleId, employeeId: E1, movementKind: "inter_district", initiation: "self", reasonCode: "PERSONAL", profile: profile(), target });
    expect([dup.status, dup.code]).toEqual(["rejected", "REQUEST_ALREADY_EXISTS"]);
    // out of order: validating a request that is not 'submitted' is refused
    const again = await cmd(`/v1/smarttransfer/requests/${r1}/validate`, ADMIN);
    expect([again.status, again.code]).toEqual(["rejected", "INVALID_STATE"]);
    // requests need an OPEN cycle
    await ok("/v1/smarttransfer/cycles", ADMIN, { name: "Draft cycle", movementTypeId: randomUUID(), calendar: CAL });
    const draftId = (await get("/v1/smarttransfer/cycles?pageSize=100")).find((c: { name: string }) => c.name === "Draft cycle").id;
    const closed = await cmd("/v1/smarttransfer/requests", ADMIN, { cycleId: draftId, employeeId: randomUUID(), movementKind: "inter_district", initiation: "self", reasonCode: "PERSONAL", profile: profile(), target });
    expect([closed.status, closed.code]).toEqual(["rejected", "CYCLE_NOT_OPEN"]);
    // an ineligible request cannot rank preferences
    const blocked = await prefer(r4, [PA]);
    expect([blocked.status, blocked.code]).toEqual(["rejected", "REQUEST_NOT_ELIGIBLE"]);
  });

  it("preference + counselling + deterministic seeded draw (seed recorded, reproducible, no re-draw)", async () => {
    expect((await prefer(r1, [PA, PB])).status).toBe("succeeded");
    expect((await prefer(r2, [PA, PB])).status).toBe("succeeded");
    expect((await prefer((await get(`/v1/smarttransfer/requests?employeeId=${E3}`))[0].id, [PC, PB])).status).toBe("succeeded");
    const dupPref = await prefer(r1, [PB]);
    expect([dupPref.status, dupPref.code]).toEqual(["rejected", "PREFERENCE_ALREADY_SUBMITTED"]);

    const prefs = (await get(`/v1/smarttransfer/preferences?cycleId=${cycleId}`)) as Array<{ id: string; employeeId: string }>;
    const p2 = prefs.find((p) => p.employeeId === E2)!;
    await ok(`/v1/smarttransfer/preferences/${p2.id}/counsel`, ADMIN, { sessionOn: "2026-07-10T10:00:00.000Z", outcome: "confirmed", notes: "Counselled on Ganjam posting; family in Cuttack." });
    const counselled = await get(`/v1/smarttransfer/preferences/${p2.id}`);
    expect(counselled.status).toBe("counselled");
    expect(counselled.items.map((i: { rank: number }) => i.rank)).toEqual([1, 2]);
    const twice = await cmd(`/v1/smarttransfer/preferences/${p2.id}/counsel`, ADMIN, { sessionOn: "2026-07-11T10:00:00.000Z", outcome: "confirmed" });
    expect(twice.code).toBe("INVALID_STATE");

    // PA is contested (E1, E2 for 1 vacancy): draw with an explicit, recorded seed.
    const seed = 20260801;
    await ok("/v1/smarttransfer/draws", ADMIN, { cycleId, postId: PA, vacancies: 1, seed });
    const [d] = await fromDb(() => db.transaction((tx) => tx.select().from(draws).where(eq(draws.cycleId, cycleId))));
    expect(d!.seed).toBe(seed);
    expect(d!.algorithm).toBe("sha256-ticket-v1");
    expect(d!.candidates).toEqual([E1, E2].sort());
    const replay = runDraw(seed, PA, [E2, E1], 1); // any input order, same result
    expect(d!.winners).toEqual(replay.winners);
    expect(d!.resultHash).toBe(replay.resultHash);
    const redraw = await cmd("/v1/smarttransfer/draws", ADMIN, { cycleId, postId: PA, vacancies: 1, seed: 1 });
    expect([redraw.status, redraw.code]).toEqual(["rejected", "DRAW_ALREADY_EXECUTED"]);
  });

  it("scenario + run: run.requested -> solve.requested -> assignments + evidence; draw winners honoured; replay identical", async () => {
    const { runId: id, run } = await solveRun(cycleId, { [PA]: 1, [PB]: 2, [PC]: 1 });
    runId = id;
    expect(run.status).toBe("completed");
    expect(run.seed).toBe(7);
    const rows = await assignmentsOf(runId);
    expect(rows.length).toBe(3);
    const [draw] = await fromDb(() => db.transaction((tx) => tx.select().from(draws).where(eq(draws.cycleId, cycleId))));
    const winner = draw!.winners[0]!;
    const loser = winner === E1 ? E2 : E1;
    expect(rows.find((a) => a.employeeId === winner)).toMatchObject({ postId: PA, source: "draw", status: "proposed" });
    expect(rows.find((a) => a.employeeId === loser)).toMatchObject({ postId: PB, rank: 2, source: "solver" });
    expect(rows.find((a) => a.employeeId === E3)).toMatchObject({ postId: PC });
    expect(run.result).toMatchObject({ assigned: 3, unassigned: 0, solver: "serial-dictatorship-v1" });

    const ev = await fromDb(() => db.transaction((tx) => tx.select().from(evidence).where(eq(evidence.runId, runId))));
    expect(ev.length).toBe(1);
    expect(ev[0]!.snapshotHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ev[0]!.details).toMatchObject({ solverVersion: "serial-dictatorship-v1", seed: 7 });

    const second = await solveRun(cycleId, { [PA]: 1, [PB]: 2, [PC]: 1 }, 7); // same seed + inputs => same output hash
    expect(second.run.result.outputHash).toBe(run.result.outputHash);
  });

  it("assignment accept / lock / override; an unaccepted assignment cannot be ordered", async () => {
    const rows = await assignmentsOf(runId);
    const a1 = rows.find((a) => a.employeeId === E1)!;
    const a2 = rows.find((a) => a.employeeId === E2)!;
    const a3 = rows.find((a) => a.employeeId === E3)!;
    const early = await cmd("/v1/smarttransfer/orders", MAKER, { assignmentId: a1.id, effectiveDate: "2026-09-01" });
    expect([early.status, early.code]).toEqual(["rejected", "ASSIGNMENT_NOT_ACCEPTED"]);
    await ok(`/v1/smarttransfer/assignments/${a1.id}/accept`, ADMIN);
    await ok(`/v1/smarttransfer/assignments/${a1.id}/lock`, ADMIN);
    await ok(`/v1/smarttransfer/assignments/${a2.id}/override`, ADMIN, { postId: a2.postId, reasonCode: "SPOUSE_POSTING" });
    expect(await get(`/v1/smarttransfer/assignments/${a2.id}`)).toMatchObject({ status: "accepted", overridden: true, overrideReason: "SPOUSE_POSTING" });
    const relock = await cmd(`/v1/smarttransfer/assignments/${a3.id}/lock`, ADMIN); // proposed cannot be locked
    expect(relock.code).toBe("INVALID_STATE");
    (globalThis as any).__a = { a1: a1.id, a2: a2.id };
  });

  it("order: number sequence + maker-checker (maker, requester barred), then publish opens relieving/joining", async () => {
    const { a1, a2 } = (globalThis as any).__a;
    o1 = (await ok("/v1/smarttransfer/orders", MAKER, { assignmentId: a1, effectiveDate: "2026-09-01" })).id;
    o2 = (await ok("/v1/smarttransfer/orders", MAKER, { assignmentId: a2, effectiveDate: "2026-09-01" })).id;
    const ord1 = await get(`/v1/smarttransfer/orders/${o1}`);
    expect(ord1).toMatchObject({ status: "drafted", movementKind: "inter_district", requiredAuthority: "appointing_authority", makerId: MAKER.id });
    expect(ord1.orderNumber).toBe("TRF-ID/2026-27/00001");
    expect((await get(`/v1/smarttransfer/orders/${o2}`)).orderNumber).toBe("TRF-ID/2026-27/00002");
    expect(ord1.terms).toMatchObject({ fromDistrict: "Cuttack", toDistrict: "Ganjam" });
    const dupOrder = await cmd("/v1/smarttransfer/orders", MAKER, { assignmentId: a1, effectiveDate: "2026-09-01" });
    expect(dupOrder.status).not.toBe("succeeded"); // one live order per assignment (partial unique index)

    // SoD #1: the maker cannot approve their own order.
    const selfApprove = await cmd(`/v1/smarttransfer/orders/${o1}/approve`, MAKER);
    expect([selfApprove.status, selfApprove.code]).toEqual(["rejected", "SOD_VIOLATION"]);
    // SoD #2: the person who raised the request cannot approve the order.
    const reqApprove = await cmd(`/v1/smarttransfer/orders/${o2}/approve`, REQUESTER);
    expect([reqApprove.status, reqApprove.code]).toEqual(["rejected", "SOD_VIOLATION"]);
    // Not approved => cannot publish.
    const early = await cmd(`/v1/smarttransfer/orders/${o1}/publish`, MAKER);
    expect([early.status, early.code]).toEqual(["rejected", "INVALID_STATE"]);
    // A clerk-level caller lacks the authority role outright (403 at the route).
    const forbidden = await api("POST", `/v1/smarttransfer/orders/${o1}/approve`, ADMIN);
    expect(forbidden.status).toBe(403);

    for (const o of [o1, o2]) {
      await ok(`/v1/smarttransfer/orders/${o}/approve`, APPROVER);
      await ok(`/v1/smarttransfer/orders/${o}/publish`, MAKER);
    }
    const issued = await get(`/v1/smarttransfer/orders/${o1}`);
    expect(issued).toMatchObject({ status: "issued", approvedBy: APPROVER.id });
    expect(issued.issuedAt).toBeTruthy();
    const rel = await fromDb(() => db.transaction((tx) => tx.select().from(relievingRecords).where(eq(relievingRecords.orderId, o1))));
    const joi = await fromDb(() => db.transaction((tx) => tx.select().from(joiningRecords).where(eq(joiningRecords.orderId, o1))));
    expect([rel[0]!.status, joi[0]!.status]).toEqual(["pending", "pending"]);
    expect((await get(`/v1/smarttransfer/requests/${r1}`)).status).toBe("ordered");
  });

  it("relieving (LPC trigger) then joining (closes the movement); out-of-order joining is refused", async () => {
    const early = await cmd("/v1/smarttransfer/joinings", ADMIN, { orderId: o1, joinedOn: "2026-09-03T10:00:00.000Z", destOfficeId: randomUUID(), joiningReportRef: "JR/2026/118" });
    expect([early.status, early.code]).toEqual(["rejected", "NOT_RELIEVED"]);
    const premature = await cmd("/v1/smarttransfer/relievings", ADMIN, { orderId: o1, relievedOn: "2026-08-20T09:00:00.000Z", sourceOfficeId: randomUUID(), handover: { handedOverTo: "Senior Assistant, Revenue Section", chargeReportRef: "CR/77" } });
    expect([premature.status, premature.code]).toEqual(["rejected", "RELIEVED_BEFORE_EFFECTIVE_DATE"]);

    const sourceOfficeId = randomUUID();
    await ok("/v1/smarttransfer/relievings", ADMIN, {
      orderId: o1, relievedOn: "2026-09-01T09:00:00.000Z", sourceOfficeId, relievingOrderRef: "Collectorate Cuttack Memo No. 4412",
      handover: { handedOverTo: "Senior Assistant, Revenue Section", chargeReportRef: "CR/2026/77" },
    });
    const rel = await fromDb(() => db.transaction((tx) => tx.select().from(relievingRecords).where(eq(relievingRecords.orderId, o1))));
    expect(rel[0]).toMatchObject({ status: "relieved", sourceOfficeId });
    expect((rel[0]!.data as any).lpc.status).toBe("triggered");
    expect((await get(`/v1/smarttransfer/orders/${o1}`)).status).toBe("relieved");
    const twice = await cmd("/v1/smarttransfer/relievings", ADMIN, { orderId: o1, relievedOn: "2026-09-01T09:00:00.000Z", sourceOfficeId, handover: { handedOverTo: "x", chargeReportRef: "y" } });
    expect(twice.code).toBe("ORDER_NOT_ISSUED");

    const before = await cmd("/v1/smarttransfer/joinings", ADMIN, { orderId: o1, joinedOn: "2026-08-31T10:00:00.000Z", destOfficeId: randomUUID(), joiningReportRef: "JR/2026/118" });
    expect([before.status, before.code]).toEqual(["rejected", "JOINED_BEFORE_RELIEVED"]);
    const destOfficeId = randomUUID();
    await ok("/v1/smarttransfer/joinings", ADMIN, { orderId: o1, joinedOn: "2026-09-04T10:30:00.000Z", destOfficeId, reportedOn: "2026-09-04T10:00:00.000Z", joiningReportRef: "JR/2026/118" });
    expect(await get(`/v1/smarttransfer/orders/${o1}`)).toMatchObject({ status: "closed" });
    const joi = await fromDb(() => db.transaction((tx) => tx.select().from(joiningRecords).where(eq(joiningRecords.orderId, o1))));
    expect(joi[0]).toMatchObject({ status: "joined", destOfficeId });
    expect((joi[0]!.data as any).chargeAssumedOn).toBe("2026-09-04T10:30:00.000Z");
    expect((await get(`/v1/smarttransfer/requests/${r1}`)).status).toBe("closed");
  });

  it("appeal: SoD on the appeal authority; a 'modified' outcome supersedes the order and drafts a re-order that is maker-checked again", async () => {
    const a = await ok("/v1/smarttransfer/appeals", ADMIN, { orderId: o2, groundCode: "SPOUSE_POSTED_AT_SOURCE", statement: "Spouse is a teacher posted at the source station; request posting to Khordha." });
    const dupOpen = await cmd("/v1/smarttransfer/appeals", ADMIN, { orderId: o2, groundCode: "OTHER", statement: "second" });
    expect([dupOpen.status, dupOpen.code]).toEqual(["rejected", "APPEAL_ALREADY_OPEN"]);

    const PD = randomUUID(); // modified destination
    const L1 = await api("POST", `/v1/smarttransfer/appeals/${a.id}/decide`, MAKER, { outcome: "upheld", reasonCode: "X" });
    expect(L1.status).toBe(403); // appointing-authority-level role cannot decide appeals
    const conflicted = await cmd(`/v1/smarttransfer/appeals/${a.id}/decide`, APPROVER, { outcome: "modified", reasonCode: "SPOUSE_GROUND_ACCEPTED", modifiedPostId: PD, effectiveDate: "2026-09-10" });
    expect([conflicted.status, conflicted.code]).toEqual(["rejected", "SOD_VIOLATION"]); // APPROVER approved the original order
    const missing = await api("POST", `/v1/smarttransfer/appeals/${a.id}/decide`, APPEAL_AUTH, { outcome: "modified", reasonCode: "X" });
    expect(missing.status).toBe(400);

    const decided = await ok(`/v1/smarttransfer/appeals/${a.id}/decide`, APPEAL_AUTH, { outcome: "modified", reasonCode: "SPOUSE_GROUND_ACCEPTED", modifiedPostId: PD, effectiveDate: "2026-09-10" });
    const appeal = await get(`/v1/smarttransfer/appeals/${a.id}`);
    expect(appeal).toMatchObject({ status: "decided", outcome: "modified", decidedBy: APPEAL_AUTH.id, modifiedPostId: PD, resultingOrderId: decided.reorderId });
    expect(await get(`/v1/smarttransfer/orders/${o2}`)).toMatchObject({ status: "superseded", reasonCode: "APPEAL_MODIFIED" });
    const re = await get(`/v1/smarttransfer/orders/${decided.reorderId}`);
    expect(re).toMatchObject({ status: "drafted", postId: PD, supersedesOrderId: o2, makerId: APPEAL_AUTH.id, movementKind: "inter_district" });
    expect(re.orderNumber).toBe("TRF-ID/2026-27/00003");
    const selfApprove = await cmd(`/v1/smarttransfer/orders/${decided.reorderId}/approve`, APPEAL_AUTH);
    expect(selfApprove.code).toBe("SOD_VIOLATION");
    await ok(`/v1/smarttransfer/orders/${decided.reorderId}/approve`, APPROVER);
    await ok(`/v1/smarttransfer/orders/${decided.reorderId}/publish`, MAKER);
    expect((await get(`/v1/smarttransfer/orders/${decided.reorderId}`)).status).toBe("issued");
    // the superseded order's pending relieving/joining were cancelled
    const oldRel = await fromDb(() => db.transaction((tx) => tx.select().from(relievingRecords).where(eq(relievingRecords.orderId, o2))));
    expect(oldRel[0]!.status).toBe("cancelled");
    const decidedAgain = await cmd(`/v1/smarttransfer/appeals/${a.id}/decide`, APPEAL_AUTH, { outcome: "rejected", reasonCode: "X" });
    expect(decidedAgain.code).toBe("INVALID_STATE");
  });

  it("every emitted smarttransfer.* event satisfies its FROZEN contract (payload + envelope tenant)", async () => {
    const rows = await fromDb(() => db.transaction((tx) => tx.select().from(outboxMessages).where(eq(outboxMessages.tenantId, T))));
    const pack = new Map(smartTransferContractPack.map((c) => [c.topic, c]));
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.topic.startsWith("smarttransfer.")) continue;
      const c = pack.get(r.topic);
      expect(c, `no frozen contract for ${r.topic}`).toBeDefined();
      const v = c!.validate(r.payload);
      expect(v.ok, `${r.topic}: ${JSON.stringify(v)}`).toBe(true);
      expect((r.payload as { tenantId: string }).tenantId).toBe(T);
      seen.add(r.topic);
    }
    for (const t of [
      "smarttransfer.request.submitted", "smarttransfer.preference.submitted", "smarttransfer.scenario.created",
      "smarttransfer.solve.requested", "smarttransfer.assignment.proposed", "smarttransfer.evidence.recorded", "smarttransfer.run.completed",
      "smarttransfer.order.drafted", "smarttransfer.order.issued", "smarttransfer.order.cancelled",
      "smarttransfer.relieving.recorded", "smarttransfer.joining.recorded", "smarttransfer.appeal.submitted", "smarttransfer.appeal.decided",
    ]) expect(seen.has(t), `missing ${t}`).toBe(true);
    expect(rows.some((r) => r.topic === "audit.event.record")).toBe(true);
  });
});

describe("lifecycle — DEPUTATION (deputation period, foreign-service terms, repatriation; state-government authority)", () => {
  it("full chain; approval needs the L3 authority; repatriation due date is fixed at joining", async () => {
    const cycleId = await openCycle("Deputation to Odisha State Road Development Corporation 2026-27");
    const EMP = randomUUID(), BAD = randomUUID(), POST = randomUUID();
    const terms = { periodMonths: 36, lienRetained: true, foreignServiceTermsRef: "Finance Dept. Resolution No. 14892/F dt. 12.05.2026" };
    const target = { org: "Odisha State Road Development Corporation, Bhubaneswar" };
    const rid = await raise(cycleId, EMP, { movementKind: "deputation", profile: profile({ designation: "Assistant Section Officer" }), target, terms });
    expect(await get(`/v1/smarttransfer/requests/${rid}`)).toMatchObject({ status: "eligible", requiredAuthority: "state_government" });

    // ineligible: no lien, over-long period, no foreign-service terms ref
    const badRid = await raise(cycleId, BAD, { movementKind: "deputation", profile: profile(), target, terms: { periodMonths: 84, lienRetained: false } });
    const bad = await get(`/v1/smarttransfer/requests/${badRid}`);
    expect(bad.status).toBe("ineligible");
    expect(bad.eligibility.reasons).toEqual(["DEPUTATION_PERIOD_INVALID", "DEPUTATION_LIEN_NOT_RETAINED", "FOREIGN_SERVICE_TERMS_MISSING"]);

    expect((await prefer(rid, [POST])).status).toBe("succeeded");
    const { run } = await solveRun(cycleId, { [POST]: 1 });
    expect(run.status).toBe("completed");
    const [asg] = await assignmentsOf(run.id);
    await ok(`/v1/smarttransfer/assignments/${asg!.id}/accept`, ADMIN);
    const oid = (await ok("/v1/smarttransfer/orders", MAKER, { assignmentId: asg!.id, effectiveDate: "2026-11-02" })).id;
    const order = await get(`/v1/smarttransfer/orders/${oid}`);
    expect(order.orderNumber).toBe("DEP/2026-27/00001"); // separate numbering scope per movement kind
    expect(order.terms).toMatchObject({ org: target.org, periodMonths: 36, lienRetained: true, foreignServiceTermsRef: terms.foreignServiceTermsRef });
    expect(order.requiredAuthority).toBe("state_government");

    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/approve`, APPROVER)).status).toBe(403); // L2 < L3
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/approve`, MAKER)).status).toBe(403);
    await ok(`/v1/smarttransfer/orders/${oid}/approve`, HEAD);
    // publish/cancel are guarded at the order's authority level too (L1 MAKER and L2 APPROVER are refused for deputation)
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/publish`, MAKER)).status).toBe(403);
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/publish`, APPROVER)).status).toBe(403);
    await ok(`/v1/smarttransfer/orders/${oid}/publish`, HEAD);
    await ok("/v1/smarttransfer/relievings", ADMIN, { orderId: oid, relievedOn: "2026-11-02T09:00:00.000Z", sourceOfficeId: randomUUID(), handover: { handedOverTo: "Section Officer, Establishment", chargeReportRef: "CR/2026/301" } });
    await ok("/v1/smarttransfer/joinings", ADMIN, { orderId: oid, joinedOn: "2026-11-05T10:00:00.000Z", destOfficeId: randomUUID(), joiningReportRef: "OSRDC/JR/2026/9" });
    const closed = await get(`/v1/smarttransfer/orders/${oid}`);
    expect(closed.status).toBe("closed");
    expect(closed.terms.repatriationDueOn).toBe("2029-11-05"); // joinedOn + 36 months

    // Appeal authority must be STRICTLY ABOVE the approving authority: for a deputation order (state_government) a
    // dept_head (or even smarttransfer_head) cannot decide, so a lower authority can never nullify a higher one's order.
    const ap = await ok("/v1/smarttransfer/appeals", ADMIN, { orderId: oid, groundCode: "PERSONAL_HARDSHIP", statement: "Request reconsideration of the deputation posting." });
    const body = { outcome: "modified", reasonCode: "X", modifiedPostId: randomUUID(), effectiveDate: "2026-12-01" };
    expect((await api("POST", `/v1/smarttransfer/appeals/${ap.id}/decide`, APPEAL_AUTH, body)).status).toBe(403);
    expect((await api("POST", `/v1/smarttransfer/appeals/${ap.id}/decide`, APPROVER, body)).status).toBe(403);
    expect((await api("POST", `/v1/smarttransfer/appeals/${ap.id}/decide`, HEAD, body)).status).toBe(403);
    expect((await get(`/v1/smarttransfer/orders/${oid}`)).status).toBe("closed"); // untouched
  });
});

describe("lifecycle — INTER-CADRE (extra eligibility + higher authority)", () => {
  it("consent + longer tenure required; L1 cannot approve, cadre-controlling authority can", async () => {
    const cycleId = await openCycle("Inter-cadre absorption — Ministerial to Junior Clerk cadre 2026-27");
    const EMP = randomUUID(), NOCONSENT = randomUUID(), JUNIOR = randomUUID(), POST = randomUUID();
    const target = { cadre: "Group C Clerical", district: "Khordha" };
    const rid = await raise(cycleId, EMP, { movementKind: "inter_cadre", profile: profile({ currentPostSince: "2018-01-10T00:00:00.000Z" }), target, terms: { cadreChangeConsent: true } });
    expect(await get(`/v1/smarttransfer/requests/${rid}`)).toMatchObject({ status: "eligible", requiredAuthority: "cadre_controlling_authority" });
    const a = await get(`/v1/smarttransfer/requests/${await raise(cycleId, NOCONSENT, { movementKind: "inter_cadre", profile: profile(), target, terms: {} })}`);
    expect(a.eligibility.reasons).toEqual(["CADRE_CHANGE_CONSENT_MISSING"]);
    // 4 whole years (< 5 required for inter-cadre) although enough for inter-district
    const b = await get(`/v1/smarttransfer/requests/${await raise(cycleId, JUNIOR, { movementKind: "inter_cadre", profile: profile({ currentPostSince: "2022-03-01T00:00:00.000Z" }), target, terms: { cadreChangeConsent: true } })}`);
    expect(b.eligibility.reasons).toEqual(["TENURE_BELOW_MINIMUM"]);
    const same = await get(`/v1/smarttransfer/requests/${await raise(cycleId, randomUUID(), { movementKind: "inter_cadre", profile: profile(), target: { cadre: CADRE }, terms: { cadreChangeConsent: true } })}`);
    expect(same.eligibility.reasons).toEqual(["CADRE_NOT_DIFFERENT"]);

    expect((await prefer(rid, [POST])).status).toBe("succeeded");
    const { run } = await solveRun(cycleId, { [POST]: 1 });
    const [asg] = await assignmentsOf(run.id);
    await ok(`/v1/smarttransfer/assignments/${asg!.id}/accept`, ADMIN);
    const oid = (await ok("/v1/smarttransfer/orders", MAKER, { assignmentId: asg!.id, effectiveDate: "2027-01-04" })).id;
    const order = await get(`/v1/smarttransfer/orders/${oid}`);
    expect(order.orderNumber).toBe("TRF-IC/2026-27/00001");
    expect(order.terms).toMatchObject({ fromCadre: CADRE, toCadre: "Group C Clerical" });
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/approve`, REQUESTER)).status).toBe(403); // L1 role, L2 needed
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/approve`, APPEAL_AUTH)).status).toBe(202); // dept_head = L2
    await settle();
    const r = await get(`/v1/smarttransfer/orders/${oid}`);
    expect(r).toMatchObject({ status: "approved", approvedBy: APPEAL_AUTH.id });
    // cancel path: a published-but-unrelieved order can be withdrawn, closing its pending relieving/joining
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/publish`, MAKER)).status).toBe(403); // L1 < L2
    await ok(`/v1/smarttransfer/orders/${oid}/publish`, APPROVER);
    // a caller with no authority rung cannot cancel an issued order (nor touch its relieving/joining records)
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/cancel`, USER, { reasonCode: "X" })).status).toBe(403);
    expect((await api("POST", `/v1/smarttransfer/orders/${oid}/cancel`, MAKER, { reasonCode: "X" })).status).toBe(403);
    expect((await get(`/v1/smarttransfer/orders/${oid}`)).status).toBe("issued");
    await ok(`/v1/smarttransfer/orders/${oid}/cancel`, APPROVER, { reasonCode: "CADRE_CONTROLLING_AUTHORITY_WITHDRAWN" });
    expect((await get(`/v1/smarttransfer/orders/${oid}`)).status).toBe("cancelled");
    const rel = await fromDb(() => db.transaction((tx) => tx.select().from(relievingRecords).where(eq(relievingRecords.orderId, oid))));
    expect(rel[0]!.status).toBe("cancelled");
  });
});

describe("lifecycle — SoD: the employee cannot approve their own transfer order", () => {
  it("employee-id == actor is refused (EMPLOYEE branch fires)", async () => {
    const cycleId = await openCycle("Annual General Transfer 2026-27 — employee self-approval check");
    const POST = randomUUID();
    // the employee record id coincides with an approver principal's id
    const rid = await raise(cycleId, APPROVER.id, { movementKind: "inter_district", profile: profile(), target: { district: "Khordha", cadre: CADRE } });
    expect((await prefer(rid, [POST])).status).toBe("succeeded");
    const { run } = await solveRun(cycleId, { [POST]: 1 });
    const [asg] = await assignmentsOf(run.id);
    await ok(`/v1/smarttransfer/assignments/${asg!.id}/accept`, ADMIN);
    const oid = (await ok("/v1/smarttransfer/orders", MAKER, { assignmentId: asg!.id, effectiveDate: "2026-09-01" })).id;
    const self = await cmd(`/v1/smarttransfer/orders/${oid}/approve`, APPROVER);
    expect([self.status, self.code]).toEqual(["rejected", "SOD_VIOLATION"]);
    expect((await get(`/v1/smarttransfer/orders/${oid}`)).status).toBe("drafted");
  });
});

describe("lifecycle — tenant + jurisdiction isolation", () => {
  it("another tenant sees none of this tenant's lifecycle rows", async () => {
    const other = randomUUID();
    for (const path of ["requests", "orders", "assignments", "runs", "appeals", "draws", "preferences", "relievings", "joinings", "scenarios"]) {
      const res = await app.inject({ method: "GET", url: `/v1/smarttransfer/${path}`, headers: authHeader(other, randomUUID(), ["smarttransfer_admin"], [J]) });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { data: unknown[] }).data).toEqual([]);
    }
    // a caller fenced to a different jurisdiction cannot read a row by id
    const mine = (await get("/v1/smarttransfer/orders"))[0].id as string;
    const res = await app.inject({ method: "GET", url: `/v1/smarttransfer/orders/${mine}`, headers: authHeader(T, randomUUID(), ["smarttransfer_admin"], [randomUUID()]) });
    expect(res.statusCode).toBe(404);
    // staff-only: citizens are excluded
    const citizen = await app.inject({ method: "GET", url: "/v1/smarttransfer/orders", headers: authHeader(T, randomUUID(), ["citizen"], [J]) });
    expect(citizen.statusCode).toBe(403);
    void assignments; void preferences;
  });
});
