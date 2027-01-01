/**
 * Evidence integrity (§22/§40/§41/§54) — REAL DB (RLS, as the least-privileged service role), real routes,
 * real consumers over a MemoryQueue. Covers: the new FORCE-RLS tables, custody chain append + verify +
 * append-only trigger, legal hold blocking disposal (sync 409 AND the consumer's own re-check), the
 * objection decider != raiser maker-checker, sealing/confidentiality on detail+list, and access audit.
 * Requires a disposable Postgres with migrations 0001..0031 applied (DATABASE_URL, see vitest.config.ts).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { MemoryQueue, type Queue, type Handler } from "@civitasone/queue";
import { withTenantConsumer } from "@civitasone/db";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { sqlClient } from "../src/shared/db.js";
import { queue as appQueue } from "../src/shared/infra.js";
import { registerEvidenceConsumers } from "../src/modules/evidence/consumer.js";
import { drainAllQueues, drainOrFail } from "../../../vitest.drain";

const SECRET = process.env.JWT_SECRET as string;
const T = randomUUID();
const OTHER = randomUUID();
const CASE_ID = randomUUID();
const EV = randomUUID();       // plain exhibit, submitted by ADVOCATE
const EV_HELD = randomUUID();  // exhibit that gets a legal hold
const ADVOCATE = randomUUID();
const JUDGE = randomUUID();
const JUDGE2 = randomUUID();
const REGISTRAR = randomUUID();

const hdr = (roles: string[], actor: string, tid = T) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid, roles, sid: "s-evint" }, SECRET, 3600)}`,
  "x-tenant-id": tid,
});

let app: FastifyInstance;
let q: Queue;
const published: string[] = [];

/** Run `fn` with app.tenant_id set, in a tx (RLS applies to the service role). */
async function asTenant<R>(tid: string | null, fn: (sql: any) => Promise<R>): Promise<R> {
  return sqlClient.begin(async (sql: any) => {
    if (tid) await sql`select set_config('app.tenant_id', ${tid}, true)`;
    return fn(sql);
  }) as Promise<R>;
}

async function settle() { await drainOrFail(q); }

async function call(method: "GET" | "POST" | "PATCH", url: string, roles: string[], actor: string, body?: unknown) {
  const res = await app.inject({ method, url, headers: hdr(roles, actor), ...(body !== undefined ? { payload: body as object } : {}) });
  await settle();
  return res;
}
const evRow = async (id: string) => (await asTenant(T, (sql) => sql`SELECT * FROM court.evidence WHERE id = ${id}`))[0]!;

beforeAll(async () => {
  app = await buildApp();
  q = new MemoryQueue();
  const raw = q.subscribe.bind(q);
  q.subscribe = ((topic: string, handler: Handler) => raw(topic, withTenantConsumer(handler) as Handler)) as typeof q.subscribe;
  registerEvidenceConsumers((topic, handler) => (q.subscribe as unknown as (t: string, h: unknown) => void)(topic, handler));
  await q.start();
  // Route commands -> local MemoryQueue consumers (the app queue is otherwise a separate instance).
  vi.spyOn(appQueue, "publish").mockImplementation((async (topic: string, msg: any) => {
    published.push(topic);
    return q.publish(topic, msg);
  }) as never);
  await asTenant(T, async (sql) => {
    await sql`INSERT INTO court.cases (id, tenant_id, cnr_number, case_type, status, title)
      VALUES (${CASE_ID}, ${T}, ${"CNR-" + CASE_ID.slice(0, 8)}, 'civil', 'filed', 'Evidence integrity case')`;
    for (const id of [EV, EV_HELD]) {
      await sql`INSERT INTO court.evidence (id, tenant_id, case_id, title, storage_ref, content_hash, submitted_by, created_by)
        VALUES (${id}, ${T}, ${CASE_ID}, ${"Exhibit " + id.slice(0, 4)}, ${"s3://ev/" + id}, ${"a".repeat(64)}, ${ADVOCATE}, ${ADVOCATE})`;
    }
  });
});
afterEach(() => { published.length = 0; });
afterAll(async () => {
  vi.restoreAllMocks();
  await q.stop();
  await app.close();
  await drainAllQueues();
  await sqlClient.end();
});

describe("RLS on the new tables", () => {
  it("every new table is ENABLE + FORCE row level security", async () => {
    const rows = await sqlClient`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
      WHERE relnamespace = 'court'::regnamespace
        AND relname IN ('evidence_custody_event','evidence_version','evidence_objection','evidence_legal_hold')`;
    expect(rows).toHaveLength(4);
    for (const r of rows) { expect(r.relrowsecurity).toBe(true); expect(r.relforcerowsecurity).toBe(true); }
  });

  it("custody rows are invisible to another tenant and to an unset tenant GUC (fail closed)", async () => {
    await call("POST", `/v1/court/evidence/${EV}/custody`, ["registrar"], REGISTRAR, { action: "received", holder: "Malkhana" });
    expect((await asTenant(T, (s) => s`SELECT 1 FROM court.evidence_custody_event WHERE evidence_id = ${EV}`)).length).toBeGreaterThan(0);
    expect(await asTenant(OTHER, (s) => s`SELECT 1 FROM court.evidence_custody_event WHERE evidence_id = ${EV}`)).toHaveLength(0);
    expect(await asTenant(null, (s) => s`SELECT 1 FROM court.evidence_custody_event`)).toHaveLength(0);
  });
});

describe("chain of custody", () => {
  it("appends genesis + events, verifies, and tracks the holder", async () => {
    await call("POST", `/v1/court/evidence/${EV}/custody/transfer`, ["court_clerk"], REGISTRAR, { toHolder: "Forensic Lab", note: "sent for analysis" });
    const verify = await call("GET", `/v1/court/evidence/${EV}/custody/verify`, ["registrar"], REGISTRAR);
    expect(verify.statusCode).toBe(200);
    const v = verify.json();
    expect(v.valid).toBe(true);
    expect(v.length).toBeGreaterThanOrEqual(3); // genesis submitted + received + transferred
    const list = (await call("GET", `/v1/court/evidence/${EV}/custody`, ["registrar"], REGISTRAR)).json().items as Array<{ seq: number; action: string; prevHash: string; entryHash: string }>;
    expect(list[0]).toMatchObject({ seq: 1, action: "submitted", prevHash: "0".repeat(64) });
    expect(list[1]!.prevHash).toBe(list[0]!.entryHash);
    expect((await evRow(EV)).current_holder).toBe("Forensic Lab");
  });

  it("the log is append-only at the DB layer (UPDATE refused)", async () => {
    await expect(asTenant(T, (s) => s`UPDATE court.evidence_custody_event SET note = 'tampered' WHERE evidence_id = ${EV}`))
      .rejects.toThrow(/append-only/);
  });

  it("a ruling is appended to the chain and the chain still verifies", async () => {
    const before = await evRow(EV);
    const res = await call("PATCH", `/v1/court/evidence/${EV}/rule`, ["judge"], JUDGE, { ruling: "admitted", expectedVersion: before.version });
    expect(res.statusCode).toBe(202);
    const items = (await call("GET", `/v1/court/evidence/${EV}/custody`, ["judge"], JUDGE)).json().items as Array<{ action: string }>;
    expect(items.map((i) => i.action)).toContain("admitted");
    expect((await call("GET", `/v1/court/evidence/${EV}/custody/verify`, ["judge"], JUDGE)).json().valid).toBe(true);
  });
});

describe("legal hold blocks disposal (§54)", () => {
  it("dispose is refused 409 EVIDENCE_LEGAL_HOLD while a hold is active, and allowed after release", async () => {
    const place = await call("POST", `/v1/court/evidence/${EV_HELD}/legal-hold`, ["judge"], JUDGE, { reason: "Pending appeal CRL-1" });
    expect(place.statusCode).toBe(202);
    const holdId = place.json().id as string;
    const hold = (await asTenant(T, (s) => s`SELECT * FROM court.evidence_legal_hold WHERE id = ${holdId}`))[0]!;
    expect(hold.status).toBe("active");

    const v1 = (await evRow(EV_HELD)).version;
    const refused = await call("POST", `/v1/court/evidence/${EV_HELD}/dispose`, ["court_admin"], REGISTRAR, { reason: "retention elapsed", expectedVersion: v1 });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("EVIDENCE_LEGAL_HOLD");
    expect((await evRow(EV_HELD)).disposed_at).toBeNull();

    // Defence in depth: even a command published straight to the queue (bypassing the route pre-check) is refused by the consumer.
    await q.publish("court.evidence.dispose", {
      messageId: randomUUID(), type: "court.evidence.dispose", tenantId: T, actorId: REGISTRAR, correlationId: "c", schemaVersion: "1.0",
      payload: { evidenceId: EV_HELD, tenantId: T, reason: "bypass attempt", expectedVersion: v1 },
    } as never);
    await settle();
    expect((await evRow(EV_HELD)).disposed_at).toBeNull();

    const rel = await call("POST", `/v1/court/evidence-legal-holds/${holdId}/release`, ["judge"], JUDGE, { releaseReason: "Appeal disposed", expectedVersion: hold.version });
    expect(rel.statusCode).toBe(202);
    expect((await asTenant(T, (s) => s`SELECT status FROM court.evidence_legal_hold WHERE id = ${holdId}`))[0]!.status).toBe("released");

    const ok = await call("POST", `/v1/court/evidence/${EV_HELD}/dispose`, ["court_admin"], REGISTRAR, { reason: "retention elapsed", expectedVersion: (await evRow(EV_HELD)).version });
    expect(ok.statusCode).toBe(202);
    expect((await evRow(EV_HELD)).disposed_at).not.toBeNull();
    expect((await call("GET", `/v1/court/evidence/${EV_HELD}/custody/verify`, ["registrar"], REGISTRAR)).json().valid).toBe(true);
  });

  it("a case-level hold blocks disposal of every exhibit in the case", async () => {
    const e3 = randomUUID();
    await asTenant(T, (s) => s`INSERT INTO court.evidence (id, tenant_id, case_id, title, submitted_by) VALUES (${e3}, ${T}, ${CASE_ID}, 'Case-held', ${ADVOCATE})`);
    const place = await call("POST", `/v1/court/cases/${CASE_ID}/evidence-legal-hold`, ["court_admin"], JUDGE, { reason: "Case under investigation" });
    expect(place.statusCode).toBe(202);
    const r = await call("POST", `/v1/court/evidence/${e3}/dispose`, ["court_admin"], REGISTRAR, { reason: "x", expectedVersion: 1 });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe("EVIDENCE_LEGAL_HOLD");
    await asTenant(T, (s) => s`UPDATE court.evidence_legal_hold SET status = 'released' WHERE case_id = ${CASE_ID} AND evidence_id IS NULL`);
  });
});

describe("objections (decider != raiser)", () => {
  it("the raiser cannot rule on their own objection (403); a different judge can", async () => {
    const raise = await call("POST", `/v1/court/evidence/${EV}/objections`, ["advocate"], ADVOCATE, { grounds: "Hearsay / not authenticated" });
    expect(raise.statusCode).toBe(202);
    const oid = raise.json().id as string;
    const obj = (await asTenant(T, (s) => s`SELECT * FROM court.evidence_objection WHERE id = ${oid}`))[0]!;
    expect(obj.status).toBe("raised");

    // super_admin + court_admin may rule, but NOT the same actor who raised it.
    const self = await call("PATCH", `/v1/court/evidence-objections/${oid}/decide`, ["court_admin"], ADVOCATE, { decision: "sustained", expectedVersion: obj.version });
    expect(self.statusCode).toBe(403);
    expect(self.json().error.code).toBe("MAKER_CHECKER_VIOLATION");
    expect((await asTenant(T, (s) => s`SELECT status FROM court.evidence_objection WHERE id = ${oid}`))[0]!.status).toBe("raised");

    const ok = await call("PATCH", `/v1/court/evidence-objections/${oid}/decide`, ["judge"], JUDGE2, { decision: "overruled", remarks: "Foundation laid", expectedVersion: obj.version });
    expect(ok.statusCode).toBe(202);
    const after = (await asTenant(T, (s) => s`SELECT * FROM court.evidence_objection WHERE id = ${oid}`))[0]!;
    expect(after.status).toBe("overruled");
    expect(after.decided_by).toBe(JUDGE2);

    // terminal: a second, different ruling is refused (422) and nothing changes
    const again = await call("PATCH", `/v1/court/evidence-objections/${oid}/decide`, ["judge"], JUDGE, { decision: "sustained", expectedVersion: after.version });
    expect(again.statusCode).toBe(422);
  });
});

describe("classification downgrade + DSC staleness", () => {
  it("court_admin can upgrade but not downgrade; the bench can downgrade", async () => {
    const e = randomUUID();
    await asTenant(T, (s2) => s2`INSERT INTO court.evidence (id, tenant_id, case_id, title, submitted_by) VALUES (${e}, ${T}, ${CASE_ID}, 'Cls', ${ADVOCATE})`);
    expect((await call("PATCH", `/v1/court/evidence/${e}/classification`, ["court_admin"], REGISTRAR, { classification: "confidential", expectedVersion: 1 })).statusCode).toBe(202);
    const v = (await evRow(e)).version;
    expect((await call("PATCH", `/v1/court/evidence/${e}/classification`, ["court_admin"], REGISTRAR, { classification: "public", expectedVersion: v })).statusCode).toBe(403);
    expect((await evRow(e)).classification).toBe("confidential");
    expect((await call("PATCH", `/v1/court/evidence/${e}/classification`, ["judge"], JUDGE, { classification: "public", expectedVersion: v })).statusCode).toBe(202);
  });

  it("makeCurrent clears a now-stale DSC and records it in custody", async () => {
    const e = randomUUID();
    await asTenant(T, (s2) => s2`INSERT INTO court.evidence (id, tenant_id, case_id, title, storage_ref, content_hash, submitted_by, dsc_signature, dsc_signer_cn, dsc_verified_at)
      VALUES (${e}, ${T}, ${CASE_ID}, 'Signed', 's3://ev/s', ${"e".repeat(64)}, ${ADVOCATE}, 'sig', 'Registrar', now())`);
    const r = await call("POST", `/v1/court/evidence/${e}/versions`, ["registrar"], REGISTRAR, { kind: "amended", storageRef: "s3://ev/s2", contentHash: "f".repeat(64), makeCurrent: true, expectedVersion: 1 });
    expect(r.statusCode).toBe(202);
    const row = await evRow(e);
    expect(row.dsc_signature).toBeNull();
    expect(row.dsc_verified_at).toBeNull();
    const acts = (await asTenant(T, (s2) => s2`SELECT action FROM court.evidence_custody_event WHERE evidence_id = ${e}`)).map((x: any) => x.action);
    expect(acts).toContain("dsc_invalidated");
  });
});

describe("versions, redaction, sealing + access", () => {
  it("adds a redacted version; a clerk is shown it (confidential) while the bench sees the original", async () => {
    const e = randomUUID();
    await asTenant(T, (s) => s`INSERT INTO court.evidence (id, tenant_id, case_id, title, storage_ref, content_hash, submitted_by)
      VALUES (${e}, ${T}, ${CASE_ID}, 'Medical record', 's3://ev/orig', ${"c".repeat(64)}, ${ADVOCATE})`);
    await call("PATCH", `/v1/court/evidence/${e}/classification`, ["judge"], JUDGE, { classification: "confidential", expectedVersion: 1 });
    expect((await evRow(e)).classification).toBe("confidential");

    // clerk: no redacted version yet -> denied
    expect((await call("GET", `/v1/court/evidence/${e}`, ["court_clerk"], REGISTRAR)).statusCode).toBe(404);

    const add = await call("POST", `/v1/court/evidence/${e}/versions`, ["registrar"], REGISTRAR,
      { kind: "redacted", storageRef: "s3://ev/redacted", contentHash: "d".repeat(64), expectedVersion: (await evRow(e)).version });
    expect(add.statusCode).toBe(202);
    const versions = await asTenant(T, (s) => s`SELECT version_no, kind FROM court.evidence_version WHERE evidence_id = ${e} ORDER BY version_no`);
    expect(versions.map((v: any) => v.kind)).toEqual(["original", "redacted"]);
    expect((await evRow(e)).redacted_version_no).toBe(2);

    const clerk = await call("GET", `/v1/court/evidence/${e}/download`, ["court_clerk"], REGISTRAR);
    expect(clerk.statusCode).toBe(200);
    expect(clerk.json()).toMatchObject({ view: "redacted", storageRef: "s3://ev/redacted" });
    const judge = await call("GET", `/v1/court/evidence/${e}/download`, ["judge"], JUDGE);
    expect(judge.json()).toMatchObject({ view: "full", storageRef: "s3://ev/orig" });
  });

  it("seal hides the item from non-bench (detail 403, omitted from list); unseal restores the prior class", async () => {
    const e = randomUUID();
    await asTenant(T, (s) => s`INSERT INTO court.evidence (id, tenant_id, case_id, title, submitted_by) VALUES (${e}, ${T}, ${CASE_ID}, 'Sealed doc', ${ADVOCATE})`);
    const seal = await call("POST", `/v1/court/evidence/${e}/seal`, ["judge"], JUDGE, { reason: "Juvenile identity", expectedVersion: 1 });
    expect(seal.statusCode).toBe(202);
    const row = await evRow(e);
    expect(row.classification).toBe("sealed");
    expect(row.pre_seal_classification).toBe("public");

    expect((await call("GET", `/v1/court/evidence/${e}`, ["registrar"], REGISTRAR)).statusCode).toBe(404);
    expect((await call("GET", `/v1/court/evidence/${e}`, ["advocate"], ADVOCATE)).statusCode).toBe(404);
    expect((await call("GET", `/v1/court/evidence/${e}`, ["judge"], JUDGE)).statusCode).toBe(200);
    const listFor = async (role: string, actor: string) =>
      ((await call("GET", `/v1/court/cases/${CASE_ID}/evidence`, [role], actor)).json().items as Array<{ id: string }>).map((i) => i.id);
    expect(await listFor("registrar", REGISTRAR)).not.toContain(e);
    expect(await listFor("judge", JUDGE)).toContain(e);

    // existence is not disclosed on WRITE endpoints either: a non-bench caller gets 404 (not 202/403) and nothing is written
    const custBefore = (await asTenant(T, (q2) => q2`SELECT 1 FROM court.evidence_custody_event WHERE evidence_id = ${e}`)).length;
    for (const [url, roles, body] of [
      [`/v1/court/evidence/${e}/objections`, ["registrar"], { grounds: "probe" }],
      [`/v1/court/evidence/${e}/custody`, ["registrar"], { action: "received" }],
      [`/v1/court/evidence/${e}/custody/transfer`, ["registrar"], { toHolder: "x" }],
      [`/v1/court/evidence/${e}/legal-hold`, ["court_admin"], { reason: "probe" }],
    ] as const) {
      const r = await call("POST", url, [...roles], REGISTRAR, body);
      expect(r.statusCode, url).toBe(404);
    }
    expect((await asTenant(T, (q2) => q2`SELECT 1 FROM court.evidence_custody_event WHERE evidence_id = ${e}`)).length).toBe(custBefore);
    expect((await asTenant(T, (q2) => q2`SELECT 1 FROM court.evidence_objection WHERE evidence_id = ${e}`))).toHaveLength(0);
    expect((await asTenant(T, (q2) => q2`SELECT 1 FROM court.evidence_legal_hold WHERE evidence_id = ${e}`))).toHaveLength(0);

    // only bench may unseal; registrar/court_admin cannot
    expect((await call("POST", `/v1/court/evidence/${e}/unseal`, ["court_admin"], REGISTRAR, { reason: "x", expectedVersion: row.version })).statusCode).toBe(403);
    const un = await call("POST", `/v1/court/evidence/${e}/unseal`, ["judge"], JUDGE, { reason: "Order dated 1 Jan", expectedVersion: row.version });
    expect(un.statusCode).toBe(202);
    expect((await evRow(e)).classification).toBe("public");
  });

  it("view/download/export/list each publish a §41 access-audit command (ids only), and the consumer appends an 'accessed' custody entry for item views", async () => {
    published.length = 0;
    await call("GET", `/v1/court/cases/${CASE_ID}/evidence`, ["judge"], JUDGE);
    await call("GET", `/v1/court/cases/${CASE_ID}/evidence/export`, ["judge"], JUDGE);
    await call("GET", `/v1/court/evidence/${EV}/download`, ["judge"], JUDGE);
    expect(published.filter((t) => t === "court.evidence.access_audit")).toHaveLength(3);
    const accessed = await asTenant(T, (s) => s`SELECT 1 FROM court.evidence_custody_event WHERE evidence_id = ${EV} AND action = 'accessed'`);
    expect(accessed.length).toBeGreaterThan(0);
    expect((await call("GET", `/v1/court/evidence/${EV}/custody/verify`, ["judge"], JUDGE)).json().valid).toBe(true);
  });

  it("access that cannot be audited is refused (503 AUDIT_UNAVAILABLE, fail closed)", async () => {
    const spy = vi.mocked(appQueue.publish);
    spy.mockRejectedValueOnce(new Error("queue down"));
    const res = await app.inject({ method: "GET", url: `/v1/court/evidence/${EV}`, headers: hdr(["judge"], JUDGE) });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("AUDIT_UNAVAILABLE");
  });
});
