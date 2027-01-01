/**
 * Mediation & Settlement (§29) — REAL Postgres (RLS under the non-superuser court_svc role), real consumers on
 * the APP's shared queue (subscribeConsumers + queue.start), real routes. Mirrors working-calendar.integration.test.ts.
 *
 * Proves: FORCE-RLS on the 4 tables; refer -> assign -> consent -> session -> settle -> compromise-reference lifecycle
 * through the command bus (202 -> consumer -> row + event + audit); optimistic-lock 409; BigInt-paise money beyond 2^53;
 * and THE CONFIDENTIALITY MODEL: judge / registrar / court_clerk / court_admin / super_admin get 403 on notes, a
 * judge-who-is-also-mediator gets 403, a non-assigned mediator gets 403, only the assigned mediator reads, a party
 * principal sees only shared notes, the note body is CIPHERTEXT at rest and never in any outbox event/audit payload,
 * and the bench-readable detail never exposes notes.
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
const OTHER_T = randomUUID();
const CASE = randomUUID();
const CASE2 = randomUUID();
const CASE3 = randomUUID();
const JUDGE = randomUUID();
const REGISTRAR = randomUUID();
const CLERK = randomUUID();
const ADMIN = randomUUID();
const MEDIATOR = randomUUID();       // the assigned mediator's login principal
const MEDIATOR_REF = randomUUID();   // external-mediator record id (loosely coupled, by id)
const OTHER_MEDIATOR = randomUUID();
const PARTY1 = randomUUID();
const PARTY2 = randomUUID();
const PARTY1_ACTOR = randomUUID();   // petitioner's advocate principal
const STRANGER_ADV = randomUUID();

const SECRET_NOTE = "Respondent privately open to Rs 4.5 lakh; petitioner unwilling to waive costs — do not disclose to the bench";
const SHARED_NOTE = "Both sides agreed to exchange the boundary survey before the next sitting";

const hdr = (roles: string[], actor: string, tid = T) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-med" }, SECRET, 3600)}`,
  "x-tenant-id": tid, "content-type": "application/json",
});
const asRegistrar = () => hdr(["registrar"], REGISTRAR);
const asJudge = () => hdr(["judge"], JUDGE);
const asMediator = () => hdr(["mediator"], MEDIATOR);

let app: FastifyInstance;
async function asTenant<R>(tid: string, fn: (sql: typeof sqlClient) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql as unknown as typeof sqlClient);
  }) as Promise<R>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rows = async (tid: string, q: (sql: any) => Promise<any[]>): Promise<any[]> => asTenant(tid, (sql) => q(sql));
const events = (topic: string) => rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = ${topic}`);

const post = (url: string, payload: unknown, h = asRegistrar()) => app.inject({ method: "POST", url, headers: h, payload: payload as never });
const patch = (url: string, payload: unknown, h = asMediator()) => app.inject({ method: "PATCH", url, headers: h, payload: payload as never });
const get = (url: string, h = asRegistrar()) => app.inject({ method: "GET", url, headers: h });

async function cleanup() {
  for (const tid of [T, OTHER_T]) {
    await asTenant(tid, async (sql) => {
      for (const t of ["court_mediation_note", "court_mediation_session", "court_mediation_consent", "court_mediation"]) {
        await sql.unsafe(`DELETE FROM court.${t} WHERE tenant_id = '${tid}'`);
      }
      await sql`DELETE FROM court.cases WHERE tenant_id = ${tid}`;
      await sql`DELETE FROM _outbox.messages WHERE tenant_id = ${tid}`;
    });
  }
}

let MID = "";
let MSESSION = "";

beforeAll(async () => {
  app = await buildApp();
  subscribeConsumers();
  await queue.start();
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date)
      VALUES (${CASE}, ${T}, 'UPLK010045672026', 'civil', 'pending', 'pending', 'Ram Prakash v. Shyam Narayan (boundary dispute)', '2026-08-11')`;
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date)
      VALUES (${CASE2}, ${T}, 'UPLK010051232026', 'civil', 'pending', 'pending', 'Meena Devi v. Ramesh Gupta', '2026-09-02')`;
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, stage, title, filing_date)
      VALUES (${CASE3}, ${T}, 'UPLK010067892026', 'civil', 'pending', 'pending', 'Savitri Devi v. Harish Chandra (partition)', '2026-10-05')`;
  });
});

afterAll(async () => {
  await queue.stop();
  await cleanup();
  await app.close();
  await sqlClient.end();
});

describe("RLS on the new tables", () => {
  const TABLES = ["court_mediation", "court_mediation_consent", "court_mediation_session", "court_mediation_note"];
  it("ENABLE + FORCE row level security on all four", async () => {
    const r = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'court' AND relname = ANY(${TABLES})`;
    expect(r.length).toBe(4);
    for (const row of r) { expect(row.relrowsecurity).toBe(true); expect(row.relforcerowsecurity).toBe(true); }
  });
  it("an UNSET tenant GUC and another tenant see nothing (notes table included)", async () => {
    const id = randomUUID();
    const med = randomUUID();
    await asTenant(T, (sql) => sql`INSERT INTO court.court_mediation_note (id, tenant_id, mediation_id, author_actor_id, body_enc)
      VALUES (${id}, ${T}, ${med}, ${MEDIATOR}, 'enc:v2:x')`);
    expect((await sqlClient`SELECT id FROM court.court_mediation_note WHERE id = ${id}`).length).toBe(0);
    expect((await rows(OTHER_T, (sql) => sql`SELECT id FROM court.court_mediation_note WHERE id = ${id}`)).length).toBe(0);
    expect((await rows(T, (sql) => sql`SELECT id FROM court.court_mediation_note WHERE id = ${id}`)).length).toBe(1);
    await asTenant(T, (sql) => sql`DELETE FROM court.court_mediation_note WHERE id = ${id}`);
  });
  it("CHECK constraints reject a negative amount and an outcome on an unheld session", async () => {
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_mediation (id, tenant_id, case_id, referred_by, referral_date, referral_reason, settlement_amount_minor)
      VALUES (${randomUUID()}, ${T}, ${randomUUID()}, ${JUDGE}, '2027-01-05', 'parties willing to explore amicable settlement', -5)`)).rejects.toThrow();
    await expect(asTenant(T, (sql) => sql`INSERT INTO court.court_mediation_session (id, tenant_id, mediation_id, session_no, session_date, mode, status, outcome)
      VALUES (${randomUUID()}, ${T}, ${randomUUID()}, 1, '2027-01-10', 'physical', 'scheduled', 'settled')`)).rejects.toThrow();
  });
});

describe("referral + mediator assignment", () => {
  it("role gate: a court_clerk cannot refer (403); a judge can; an unknown case is 404; bad input 400", async () => {
    expect((await post(`/v1/court/cases/${CASE}/mediations`, { referralDate: "2027-01-05", referralReason: "parties willing to explore amicable settlement" }, hdr(["court_clerk"], CLERK))).statusCode).toBe(403);
    expect((await post(`/v1/court/cases/${randomUUID()}/mediations`, { referralDate: "2027-01-05", referralReason: "parties willing to explore amicable settlement" }, asJudge())).statusCode).toBe(404);
    expect((await post(`/v1/court/cases/${CASE}/mediations`, { referralDate: "2027-02-30", referralReason: "x" }, asJudge())).statusCode).toBe(400);
  });
  it("a judge refers the case (202 -> row + mediation.referred event + audit)", async () => {
    const res = await post(`/v1/court/cases/${CASE}/mediations`, {
      referralDate: "2027-01-05", referralReason: "parties willing to explore amicable settlement", referralMode: "court_referred",
    }, asJudge());
    expect(res.statusCode).toBe(202);
    MID = res.json().mediationId;
    await drainAllQueues();
    const m = (await get(`/v1/court/mediations/${MID}`)).json();
    expect(m.mediation).toMatchObject({ caseId: CASE, status: "referred", referredBy: JUDGE, referralMode: "court_referred", version: 1 });
    expect((await events("court.mediation.referred")).length).toBe(1);
    expect((await rows(T, (sql) => sql`SELECT 1 FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'action' = 'refer_mediation'`)).length).toBe(1);
  });
  it("a second OPEN mediation for the same case is refused", async () => {
    expect((await post(`/v1/court/cases/${CASE}/mediations`, { referralDate: "2027-01-06", referralReason: "second attempt" }, asJudge())).statusCode).toBe(422);
  });
  it("sessions/consent cannot precede mediator assignment (422)", async () => {
    expect((await post(`/v1/court/mediations/${MID}/consents`, { partyId: PARTY1, decision: "consented", decidedOn: "2027-01-07" })).statusCode).toBe(422);
  });
  it("assign: a judge may NOT assign (403); stale version 409; registrar assigns by id (202)", async () => {
    const body = { mediatorRefType: "external_mediator", mediatorRefId: MEDIATOR_REF, mediatorActorId: MEDIATOR, mediatorName: "Justice (Retd.) K. Subramaniam, Mediator" };
    expect((await post(`/v1/court/mediations/${MID}/mediator`, { ...body, expectedVersion: 1 }, asJudge())).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${MID}/mediator`, { ...body, expectedVersion: 9 })).statusCode).toBe(409);
    expect((await post(`/v1/court/mediations/${MID}/mediator`, { ...body, expectedVersion: 1 })).statusCode).toBe(202);
    await drainAllQueues();
    const m = (await get(`/v1/court/mediations/${MID}`)).json().mediation;
    expect(m).toMatchObject({ status: "mediator_assigned", mediatorRefType: "external_mediator", mediatorRefId: MEDIATOR_REF, mediatorName: "Justice (Retd.) K. Subramaniam, Mediator", version: 2 });
    const ev = await events("court.mediation.mediator_assigned");
    expect(ev.length).toBe(1);
    expect(ev[0].payload).toMatchObject({ mediationId: MID, mediatorRefId: MEDIATOR_REF });
  });
});

describe("consent + sessions", () => {
  it("no session before any consent (422)", async () => {
    expect((await post(`/v1/court/mediations/${MID}/sessions`, { sessionDate: "2027-01-12", mode: "physical" }, asMediator())).statusCode).toBe(422);
  });
  it("per-party consent captured (upsert per party); the event carries no note content", async () => {
    expect((await post(`/v1/court/mediations/${MID}/consents`, { partyId: PARTY1, partyActorId: PARTY1_ACTOR, decision: "consented", decidedOn: "2027-01-08" })).statusCode).toBe(202);
    expect((await post(`/v1/court/mediations/${MID}/consents`, { partyId: PARTY2, decision: "consented", decidedOn: "2027-01-08" }, asMediator())).statusCode).toBe(202);
    await drainAllQueues();
    const d = (await get(`/v1/court/mediations/${MID}`)).json();
    expect(d.consents.map((c: { partyId: string; decision: string }) => [c.partyId, c.decision]).sort()).toEqual([[PARTY1, "consented"], [PARTY2, "consented"]].sort());
    expect((await events("court.mediation.consented")).length).toBe(2);
  });
  it("a session is scheduled (202), then recorded held with attendance + outcome (optimistic lock)", async () => {
    const res = await post(`/v1/court/mediations/${MID}/sessions`, { sessionDate: "2027-01-12", mode: "physical", locationRef: "Mediation Centre, Lucknow Bench", status: "scheduled" }, asMediator());
    expect(res.statusCode).toBe(202);
    MSESSION = res.json().sessionId;
    await drainAllQueues();
    let d = (await get(`/v1/court/mediations/${MID}`)).json();
    expect(d.sessions).toHaveLength(1);
    expect(d.sessions[0]).toMatchObject({ sessionNo: 1, status: "scheduled", mode: "physical" });
    expect(d.mediation.status).toBe("mediator_assigned"); // scheduling alone does not open the mediation
    expect((await patch(`/v1/court/mediations/${MID}/sessions/${MSESSION}`, { status: "held", expectedVersion: 7 })).statusCode).toBe(409);
    expect((await patch(`/v1/court/mediations/${MID}/sessions/${MSESSION}`, { status: "scheduled", outcome: "continued", expectedVersion: 1 })).statusCode).toBe(422);
    expect((await patch(`/v1/court/mediations/${MID}/sessions/${MSESSION}`, { status: "held", attendedPartyIds: [PARTY1, PARTY2], mediatorAttended: true, outcome: "adjourned", expectedVersion: 1 })).statusCode).toBe(202);
    await drainAllQueues();
    d = (await get(`/v1/court/mediations/${MID}`)).json();
    expect(d.sessions[0]).toMatchObject({ status: "held", mediatorAttended: true, outcome: "adjourned", version: 2 });
    expect(d.sessions[0].attendedPartyIds.sort()).toEqual([PARTY1, PARTY2].sort());
    expect(d.mediation.status).toBe("in_session");
    const ev = await events("court.mediation.session_recorded");
    expect(ev.length).toBe(2);
    for (const e of ev) expect(Object.keys(e.payload).sort()).toEqual(["caseId", "mediationId", "mode", "outcome", "sessionId", "sessionNo", "status"]);
  });
  it("a declined party blocks further sessions (422)", async () => {
    expect((await post(`/v1/court/mediations/${MID}/consents`, { partyId: randomUUID(), decision: "declined", decidedOn: "2027-01-13" })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await post(`/v1/court/mediations/${MID}/sessions`, { sessionDate: "2027-01-19", mode: "virtual" }, asMediator())).statusCode).toBe(422);
    // retract the decline (same party cannot be un-declined without id, so flip via a fresh consent for THAT party)
    const declined = (await get(`/v1/court/mediations/${MID}`)).json().consents.find((c: { decision: string }) => c.decision === "declined");
    expect((await post(`/v1/court/mediations/${MID}/consents`, { partyId: declined.partyId, decision: "consented", decidedOn: "2027-01-14" })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/mediations/${MID}`)).json().consents.find((c: { partyId: string }) => c.partyId === declined.partyId)).toMatchObject({ decision: "consented", version: 2 });
  });
});

describe("CONFIDENTIAL NOTES — mediation privilege", () => {
  it("only the assigned mediator may WRITE notes: judge / registrar / other mediator / advocate all refused", async () => {
    const b = { body: SECRET_NOTE, visibility: "mediator_only" };
    expect((await post(`/v1/court/mediations/${MID}/notes`, b, asJudge())).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${MID}/notes`, b, asRegistrar())).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${MID}/notes`, b, hdr(["advocate"], PARTY1_ACTOR))).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${MID}/notes`, b, hdr(["mediator"], OTHER_MEDIATOR))).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${MID}/notes`, b, hdr(["judge", "mediator"], MEDIATOR))).statusCode).toBe(403);
  });
  it("the assigned mediator writes a private note and a shared note (202)", async () => {
    expect((await post(`/v1/court/mediations/${MID}/notes`, { body: SECRET_NOTE, visibility: "mediator_only", sessionId: MSESSION }, asMediator())).statusCode).toBe(202);
    expect((await post(`/v1/court/mediations/${MID}/notes`, { body: SHARED_NOTE, visibility: "shared_with_parties" }, asMediator())).statusCode).toBe(202);
    await drainAllQueues();
  });
  it("a JUDGE / bench role gets 403 on the notes (the required explicit test)", async () => {
    const r = await get(`/v1/court/mediations/${MID}/notes`, asJudge());
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain("Rs 4.5 lakh");
    expect(r.body).not.toContain("boundary survey");
  });
  it("registrar, court_clerk, court_admin and super_admin are ALL denied (403)", async () => {
    for (const [roles, actor] of [[["registrar"], REGISTRAR], [["court_clerk"], CLERK], [["court_admin"], ADMIN], [["super_admin"], ADMIN]] as const) {
      const r = await get(`/v1/court/mediations/${MID}/notes`, hdr([...roles], actor));
      expect(r.statusCode, roles.join()).toBe(403);
    }
  });
  it("a judge who ALSO holds the mediator role — even as the assigned mediator — is denied (403)", async () => {
    expect((await get(`/v1/court/mediations/${MID}/notes`, hdr(["judge", "mediator"], MEDIATOR))).statusCode).toBe(403);
  });
  it("a mediator NOT assigned to this mediation is denied (403)", async () => {
    expect((await get(`/v1/court/mediations/${MID}/notes`, hdr(["mediator"], OTHER_MEDIATOR))).statusCode).toBe(403);
  });
  it("an advocate who is not a party principal is denied (403)", async () => {
    expect((await get(`/v1/court/mediations/${MID}/notes`, hdr(["advocate"], STRANGER_ADV))).statusCode).toBe(403);
  });
  it("another tenant's mediator cannot read it (404: RLS hides the mediation)", async () => {
    expect((await get(`/v1/court/mediations/${MID}/notes`, hdr(["mediator"], MEDIATOR, OTHER_T))).statusCode).toBe(404);
  });
  it("the assigned mediator reads ALL notes, decrypted, no-store, and the read is audited (no content in the audit)", async () => {
    const r = await get(`/v1/court/mediations/${MID}/notes`, asMediator());
    expect(r.statusCode).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    const j = r.json();
    expect(j.scope).toBe("all");
    expect(j.items.map((n: { body: string }) => n.body).sort()).toEqual([SECRET_NOTE, SHARED_NOTE].sort());
    await drainAllQueues();
    const audit = await rows(T, (sql) => sql`SELECT payload FROM _outbox.messages WHERE tenant_id = ${T} AND topic = 'audit.event.record' AND payload->>'resourceType' = 'court_mediation_note'`);
    expect(audit.some((a) => String(a.payload.action).startsWith("read_mediation_notes:all:2"))).toBe(true);
    expect(audit.some((a) => String(a.payload.action) === "add_mediation_note")).toBe(true);
  });
  it("a party's principal sees ONLY the note the mediator shared", async () => {
    const r = await get(`/v1/court/mediations/${MID}/notes`, hdr(["advocate"], PARTY1_ACTOR));
    expect(r.statusCode).toBe(200);
    expect(r.json().scope).toBe("shared_only");
    expect(r.json().items.map((n: { body: string }) => n.body)).toEqual([SHARED_NOTE]);
  });
  it("note content is CIPHERTEXT at rest and appears in NO outbox event or audit payload", async () => {
    const at = await rows(T, (sql) => sql`SELECT body_enc FROM court.court_mediation_note WHERE tenant_id = ${T} AND mediation_id = ${MID}`);
    expect(at).toHaveLength(2);
    for (const n of at) { expect(n.body_enc.startsWith("enc:v2:")).toBe(true); expect(n.body_enc).not.toContain("lakh"); }
    const out = await rows(T, (sql) => sql`SELECT topic, payload::text AS p FROM _outbox.messages WHERE tenant_id = ${T}`);
    expect(out.length).toBeGreaterThan(5);
    for (const m of out) { expect(m.p).not.toContain("4.5 lakh"); expect(m.p).not.toContain("boundary survey"); }
    expect(out.some((m) => m.topic.startsWith("court.mediation.note"))).toBe(false);
  });
  it("the bench-readable detail and list NEVER expose notes (not even a count)", async () => {
    for (const h of [asJudge(), asRegistrar()]) {
      const d = await get(`/v1/court/mediations/${MID}`, h);
      expect(d.statusCode).toBe(200);
      expect(d.body).not.toMatch(/lakh|boundary survey|body_enc|bodyEnc|noteCount|notes/i);
      const l = await get(`/v1/court/cases/${CASE}/mediations`, h);
      expect(l.statusCode).toBe(200);
      expect(l.body).not.toMatch(/lakh|boundary survey|bodyEnc|notes/i);
    }
  });
});

describe("outcome: settlement (BigInt paise) -> compromise reference", () => {
  it("settle: role gate, stale version 409, bad amount 422; a >2^53 paise amount round-trips exactly", async () => {
    const body = { settlementSummary: "Respondent to pay the agreed sum in two instalments; boundary pillars to be re-fixed jointly", settlementDate: "2027-01-20", lokAdalatRef: "LOK-ADALAT-LKO-2027-02-13/14" };
    expect((await post(`/v1/court/mediations/${MID}/settle`, { ...body, settlementAmountMinor: "450000000", expectedVersion: 3 }, asJudge())).statusCode).toBe(403);
    const cur = (await get(`/v1/court/mediations/${MID}`)).json().mediation.version;
    expect((await post(`/v1/court/mediations/${MID}/settle`, { ...body, expectedVersion: cur + 9 }, asMediator())).statusCode).toBe(409);
    expect((await post(`/v1/court/mediations/${MID}/settle`, { ...body, settlementAmountMinor: "-5", expectedVersion: cur }, asMediator())).statusCode).toBe(422);
    expect((await post(`/v1/court/mediations/${MID}/settle`, { ...body, settlementAmountMinor: "12.50", expectedVersion: cur }, asMediator())).statusCode).toBe(422);
    expect((await post(`/v1/court/mediations/${MID}/settle`, { ...body, settlementAmountMinor: "9007199254740993", expectedVersion: cur }, asMediator())).statusCode).toBe(202);
    await drainAllQueues();
    const m = (await get(`/v1/court/mediations/${MID}`)).json().mediation;
    expect(m).toMatchObject({ status: "settled", settlementAmountMinor: "9007199254740993", lokAdalatRef: "LOK-ADALAT-LKO-2027-02-13/14" });
    const raw = await rows(T, (sql) => sql`SELECT settlement_amount_minor::text AS a FROM court.court_mediation WHERE id = ${MID}`);
    expect(raw[0].a).toBe("9007199254740993");
    const ev = await events("court.mediation.settled");
    expect(ev[0].payload).toMatchObject({ settlementAmountMinor: "9007199254740993", mediationId: MID });
  });
  it("no failing or re-settling a settled mediation (422); compromise reference emits the hand-off event (no decree here)", async () => {
    const v = (await get(`/v1/court/mediations/${MID}`)).json().mediation.version;
    expect((await post(`/v1/court/mediations/${MID}/fail`, { failureReasonCode: "no_consensus", expectedVersion: v }, asMediator())).statusCode).toBe(422);
    expect((await post(`/v1/court/mediations/${MID}/compromise-reference`, { expectedVersion: v }, asJudge())).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${MID}/compromise-reference`, { expectedVersion: v })).statusCode).toBe(202);
    await drainAllQueues();
    const m = (await get(`/v1/court/mediations/${MID}`)).json().mediation;
    expect(m.status).toBe("compromise_referred");
    expect(m.compromiseReferredAt).toBeTruthy();
    const ev = await events("court.mediation.compromise_referred");
    expect(ev).toHaveLength(1);
    expect(ev[0].payload).toMatchObject({ mediationId: MID, caseId: CASE, settlementAmountMinor: "9007199254740993", settlementDate: "2027-01-20" });
    // terminal: cannot return to court afterwards
    expect((await post(`/v1/court/mediations/${MID}/return-to-court`, { expectedVersion: m.version })).statusCode).toBe(422);
    // the order module, not this service, creates the decree
    expect((await rows(T, (sql) => sql`SELECT 1 FROM court.orders WHERE tenant_id = ${T} AND case_id = ${CASE}`)).length).toBe(0);
  });
  it("notes remain denied to the bench after the mediation is closed", async () => {
    expect((await get(`/v1/court/mediations/${MID}/notes`, asJudge())).statusCode).toBe(403);
  });
});

describe("failure report -> return to court (second case)", () => {
  let M2 = "";
  it("refer (Lok Adalat mode), assign, then FAIL with a reason CODE; free-text failure is rejected", async () => {
    const res = await post(`/v1/court/cases/${CASE2}/mediations`, {
      referralDate: "2027-01-09", referralReason: "Matrimonial maintenance dispute; parties request Lok Adalat settlement", referralMode: "lok_adalat", lokAdalatRef: "LOK-ADALAT-LKO-2027-02-13",
    }, asRegistrar());
    expect(res.statusCode).toBe(202);
    M2 = res.json().mediationId;
    await drainAllQueues();
    expect((await post(`/v1/court/mediations/${M2}/mediator`, { mediatorRefType: "court_officer", mediatorRefId: MEDIATOR, expectedVersion: 1 })).statusCode).toBe(202);
    await drainAllQueues();
    const m = (await get(`/v1/court/mediations/${M2}`)).json().mediation;
    expect(m).toMatchObject({ status: "mediator_assigned", mediatorActorId: MEDIATOR, lokAdalatRef: "LOK-ADALAT-LKO-2027-02-13" });
    expect((await post(`/v1/court/mediations/${M2}/fail`, { failureReasonCode: "they hate each other", expectedVersion: m.version }, asMediator())).statusCode).toBe(400);
    expect((await post(`/v1/court/mediations/${M2}/fail`, { failureReasonCode: "non_appearance", expectedVersion: m.version }, asMediator())).statusCode).toBe(202);
    await drainAllQueues();
    expect((await events("court.mediation.failed")).map((e) => e.payload)).toEqual([{ mediationId: M2, caseId: CASE2, failureReasonCode: "non_appearance" }]);
  });
  it("return-to-court from failed (202), then a new mediation may be opened on the case", async () => {
    const v = (await get(`/v1/court/mediations/${M2}`)).json().mediation.version;
    expect((await post(`/v1/court/mediations/${M2}/return-to-court`, { expectedVersion: v + 3 })).statusCode).toBe(409);
    expect((await post(`/v1/court/mediations/${M2}/return-to-court`, { expectedVersion: v })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/mediations/${M2}`)).json().mediation.status).toBe("returned_to_court");
    expect((await events("court.mediation.returned_to_court"))[0].payload).toMatchObject({ mediationId: M2, fromStatus: "failed" });
    expect((await post(`/v1/court/cases/${CASE2}/mediations`, { referralDate: "2027-02-01", referralReason: "fresh attempt after Lok Adalat" }, asJudge())).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/cases/${CASE2}/mediations`)).json().count).toBe(2);
  });
});

describe("mediator scoping + session/consent state-machine guards (review fixes)", () => {
  let M3 = "";
  let S3 = "";
  const asOther = () => hdr(["mediator"], OTHER_MEDIATOR);
  const detail = async () => (await get(`/v1/court/mediations/${M3}`)).json();

  it("set-up: refer, assign MEDIATOR, the ASSIGNED mediator records consent (202)", async () => {
    M3 = (await post(`/v1/court/cases/${CASE3}/mediations`, { referralDate: "2027-02-02", referralReason: "Partition suit; parties willing to explore amicable settlement" }, asJudge())).json().mediationId;
    await drainAllQueues();
    expect((await post(`/v1/court/mediations/${M3}/mediator`, { mediatorRefType: "external_mediator", mediatorRefId: MEDIATOR_REF, mediatorActorId: MEDIATOR, expectedVersion: 1 })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY1, decision: "consented", decidedOn: "2027-02-03" }, asMediator())).statusCode).toBe(202);
    await drainAllQueues();
    expect((await detail()).consents).toHaveLength(1);
  });

  it("a NON-assigned mediator gets 403 on consent, session, session-update, settle and fail", async () => {
    expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY2, partyActorId: OTHER_MEDIATOR, decision: "consented", decidedOn: "2027-02-03" }, asOther())).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${M3}/sessions`, { sessionDate: "2027-02-10", mode: "virtual" }, asOther())).statusCode).toBe(403);
    S3 = (await post(`/v1/court/mediations/${M3}/sessions`, { sessionDate: "2027-02-10", mode: "virtual" }, asMediator())).json().sessionId;
    await drainAllQueues();
    expect((await patch(`/v1/court/mediations/${M3}/sessions/${S3}`, { status: "held", expectedVersion: 1 }, asOther())).statusCode).toBe(403);
    const v = (await detail()).mediation.version;
    expect((await post(`/v1/court/mediations/${M3}/settle`, { settlementSummary: "Partition by metes and bounds", settlementDate: "2027-02-12", expectedVersion: v }, asOther())).statusCode).toBe(403);
    expect((await post(`/v1/court/mediations/${M3}/fail`, { failureReasonCode: "no_consensus", expectedVersion: v }, asOther())).statusCode).toBe(403);
    await drainAllQueues();
    const d = await detail();
    expect(d.consents).toHaveLength(1);            // the attacker's consent (with a planted partyActorId) never landed
    expect(d.sessions).toHaveLength(1);
    expect(d.mediation.status).toBe("mediator_assigned");
    // and the planted principal gets no shared-note access
    expect((await get(`/v1/court/mediations/${M3}/notes`, hdr(["advocate"], OTHER_MEDIATOR))).statusCode).toBe(403);
  });

  it("the CONSUMER re-checks scoping: a forged scoped command from a non-assigned actor is dead-lettered, not applied", async () => {
    await queue.publish("court.mediation.consent.record", {
      messageId: randomUUID(), type: "court.mediation.consent.record", tenantId: T, actorId: OTHER_MEDIATOR, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { tenantId: T, id: M3, scoped: true, partyId: PARTY2, partyActorId: OTHER_MEDIATOR, decision: "consented", decidedOn: "2027-02-03" },
    });
    await drainAllQueues();
    expect((await detail()).consents).toHaveLength(1);
  });

  it("note sessionId must belong to the mediation (422)", async () => {
    expect((await post(`/v1/court/mediations/${M3}/notes`, { body: "Parties exchanged documents", sessionId: randomUUID() }, asMediator())).statusCode).toBe(422);
    expect((await post(`/v1/court/mediations/${M3}/notes`, { body: "Parties exchanged documents", sessionId: S3 }, asMediator())).statusCode).toBe(202);
  });

  it("same-day consented -> declined -> consented is NOT deduped: the party ends consented (version 3)", async () => {
    for (const decision of ["consented", "declined", "consented"]) {
      expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY2, decision, decidedOn: "2027-02-04" })).statusCode).toBe(202);
      await drainAllQueues();
    }
    const c = (await detail()).consents.find((x: { partyId: string }) => x.partyId === PARTY2);
    expect(c).toMatchObject({ decision: "consented" });
    expect(c.version).toBe(3);
  });

  it("re-recording consent WITHOUT partyActorId preserves the earlier principal (note access kept)", async () => {
    expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY1, partyActorId: PARTY1_ACTOR, decision: "consented", decidedOn: "2027-02-05" })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY1, decision: "consented", decidedOn: "2027-02-06" })).statusCode).toBe(202);
    await drainAllQueues();
    expect((await get(`/v1/court/mediations/${M3}/notes`, hdr(["advocate"], PARTY1_ACTOR))).statusCode).toBe(200);
  });

  it("updateSession->held is refused while a party has declined (422), and does not advance the mediation", async () => {
    expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY2, decision: "declined", decidedOn: "2027-02-07" })).statusCode).toBe(202);
    await drainAllQueues();
    const s = (await detail()).sessions[0];
    expect((await patch(`/v1/court/mediations/${M3}/sessions/${S3}`, { status: "held", expectedVersion: s.version }, asMediator())).statusCode).toBe(422);
    const d = await detail();
    expect(d.sessions[0].status).toBe("scheduled");
    expect(d.mediation.status).toBe("mediator_assigned");
  });

  it("updateSession->held is refused once the mediation is failed (422): nothing moves", async () => {
    expect((await post(`/v1/court/mediations/${M3}/consents`, { partyId: PARTY2, decision: "consented", decidedOn: "2027-02-08" })).statusCode).toBe(202);
    await drainAllQueues();
    const v = (await detail()).mediation.version;
    expect((await post(`/v1/court/mediations/${M3}/fail`, { failureReasonCode: "no_consensus", expectedVersion: v }, asMediator())).statusCode).toBe(202);
    await drainAllQueues();
    const s = (await detail()).sessions[0];
    expect((await patch(`/v1/court/mediations/${M3}/sessions/${S3}`, { status: "held", expectedVersion: s.version }, asMediator())).statusCode).toBe(422);
    const d = await detail();
    expect(d.sessions[0].status).toBe("scheduled");
    expect(d.mediation.status).toBe("failed");
  });
});
