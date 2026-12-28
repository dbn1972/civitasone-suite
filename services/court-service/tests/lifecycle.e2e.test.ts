/**
 * FULL-LIFECYCLE walkthrough — one real run composing the whole adjudication
 * chain through the REAL stack (route → in-memory queue → worker → consumer →
 * db.transaction under RLS), as the non-superuser court_svc role:
 *   create court → register case (+party) → schedule hearing → submit filing →
 *   record order → submit-for-approval → approve+issue (maker-checker) →
 *   request certified copy.
 * Plus a NEGATIVE proof: the order maker cannot self-issue (§35.5) end to end.
 *
 * Opt-in via COURT_E2E=1. Default `vitest run` skips (DB is mocked there).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { signToken } from "@civitasone/auth";
import { signDetachedPkcs7, generateTestDscKeypair } from "@civitasone/render";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { subscribeConsumers } from "../src/worker.js";
import { queue } from "../src/shared/infra.js";
import { drainAllQueues } from "../../../vitest.drain";
import { sqlClient } from "../src/shared/db.js";
import { canonicalOrderContent } from "../src/modules/order-issuance/dsc-verify.js";

// GAP-COURT-ORDERS-02: a legitimate checker approval needs a REAL DSC signature
// over the order's canonical content (server-side crypto verification).
const DSC_KP = generateTestDscKeypair({ cn: "Lifecycle Checker DSC" });

const RUN = process.env.COURT_E2E === "1";
const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";

const TENANT = randomUUID();
const MAKER = "aaaa0001-0000-4000-8000-000000000001";  // records/submits the order
const CHECKER = "bbbb0002-0000-4000-8000-000000000002"; // approves+issues (must differ)

function tok(actor: string): string {
  return signToken({ sub: actor, tid: TENANT, roles: ["super_admin"], sid: "sess-lc" }, SECRET, 3600);
}
function cnr(): string {
  return ("DLHC" + randomUUID().replace(/-/g, "")).slice(0, 16).toUpperCase();
}

let app: FastifyInstance;

async function POST(url: string, actor: string, body: unknown): Promise<{ code: number; json: any }> {
  const res = await app.inject({ method: "POST", url, headers: { authorization: `Bearer ${tok(actor)}`, "content-type": "application/json" }, payload: body as object });
  return { code: res.statusCode, json: res.statusCode < 300 ? res.json() : undefined };
}
async function PATCH(url: string, actor: string, body: unknown): Promise<number> {
  const res = await app.inject({ method: "PATCH", url, headers: { authorization: `Bearer ${tok(actor)}`, "content-type": "application/json" }, payload: body as object });
  return res.statusCode;
}
async function GET(url: string, actor = MAKER): Promise<{ code: number; json: any }> {
  const res = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${tok(actor)}` } });
  return { code: res.statusCode, json: res.statusCode < 300 ? res.json() : undefined };
}
// `tries` is only a failure bound: the loop returns the moment `pred` holds. 60 x 25ms (1.5s) was shorter than one
// queue -> consumer -> RLS-transaction hop on a starved shared CI runner, so step 7 reported "not issued" while the
// consumer was still working. 800 x 25ms = 20s (inside the 30s test timeout) still fails if it never happens.
async function waitFor(pred: () => Promise<boolean>, tries = 800, gap = 25): Promise<boolean> {
  for (let i = 0; i < tries; i++) { if (await pred()) return true; await new Promise((r) => setTimeout(r, gap)); }
  return false;
}

// REAL detached DSC signature over an order's server-canonical content.
async function signOrderDsc(id: string): Promise<string> {
  const row = await sqlClient.begin(async (sql) => {
    await sql`select set_config('app.tenant_id', ${TENANT}, true)`;
    const rows = await sql`select id, case_id, order_type, order_text, order_date from court.orders where id = ${id} and tenant_id = ${TENANT}`;
    return rows[0] as { id: string; case_id: string; order_type: string | null; order_text: string | null; order_date: string | Date | null };
  });
  const content = canonicalOrderContent({
    id: row.id,
    caseId: row.case_id,
    orderType: row.order_type,
    orderText: row.order_text,
    orderDate: row.order_date == null ? null : typeof row.order_date === "string" ? row.order_date : new Date(row.order_date).toISOString().slice(0, 10),
  });
  return signDetachedPkcs7({ content, privateKeyPem: DSC_KP.privateKeyPem, certificatePem: DSC_KP.certificatePem });
}

// CI-GATED: COURT_E2E — Gated on COURT_E2E=1, which ci.yml's Tests job sets ('1') next to a bootstrapped Postgres, so this suite RUNS in standard CI; the guard only sees the skipIf (skips only on local runs without COURT_E2E).
describe.skipIf(!RUN)("court-service FULL-LIFECYCLE walkthrough (e2e, real stack, RLS)", () => {
  let courtId = "";
  let caseId = "";
  let orderId = "";

  beforeAll(async () => {
    subscribeConsumers();
    await queue.start();
    app = await buildApp();
  });
  afterAll(async () => {
    await queue.stop();
    await sqlClient.begin(async (sql) => {
      await sql`select set_config('app.tenant_id', ${TENANT}, true)`;
      for (const t of ["certified_copies", "orders", "filings", "hearings", "case_parties", "case_state_transitions", "cases", "courts"]) {
        await sql.unsafe(`delete from court.${t} where tenant_id = $1`, [TENANT]);
      }
    });
    await app.close();
    await sqlClient.end();
  });

  it("1. creates a court", async () => {
    const r = await POST("/v1/court/courts", MAKER, { name: "Lifecycle Tehsildar Court", courtType: "tehsildar" });
    expect(r.code).toBe(202);
    courtId = r.json.courtId;
    expect(await waitFor(async () => (await GET("/v1/court/courts")).json.items.some((c: any) => c.id === courtId))).toBe(true);
  });

  it("2. registers a case with a party", async () => {
    const r = await POST("/v1/court/cases", MAKER, {
      cnrNumber: cnr(), caseType: "civil", filingDate: "2026-07-11", title: "Ramesh v. State", courtId,
      parties: [{ partyRole: "petitioner", name: "Ramesh Kumar" }],
    });
    expect(r.code).toBe(202);
    caseId = r.json.caseId;
    expect(await waitFor(async () => (await GET(`/v1/court/cases/${caseId}`)).code === 200)).toBe(true);
  });

  it("3. schedules a hearing", async () => {
    const r = await POST(`/v1/court/cases/${caseId}/hearings`, MAKER, { scheduledAt: "2026-08-01T10:30:00.000Z", purpose: "arguments" });
    expect(r.code).toBe(202);
    expect(await waitFor(async () => ((await GET(`/v1/court/cases/${caseId}/hearings`)).json.items?.length ?? 0) >= 1)).toBe(true);
  });

  it("4. submits a filing", async () => {
    const r = await POST(`/v1/court/cases/${caseId}/filings`, MAKER, { filingType: "petition", filingFeeMinor: 0, courtFeeMinor: 0 });
    expect(r.code).toBe(202);
    expect(await waitFor(async () => ((await GET(`/v1/court/cases/${caseId}/filings`)).json.items?.length ?? 0) >= 1)).toBe(true);
  });

  it("5. records an order (draft)", async () => {
    const r = await POST(`/v1/court/cases/${caseId}/orders`, MAKER, { orderType: "final_order", orderText: "Petition allowed.", orderDate: "2026-08-15" });
    expect(r.code).toBe(202);
    orderId = r.json.orderId;
    expect(await waitFor(async () => (await GET(`/v1/court/orders/${orderId}`)).json?.status === "draft")).toBe(true);
  });

  it("6. submits the order for approval → pending_approval", async () => {
    await drainAllQueues(); // settle step 5's cascades so `version` below is the committed one
    const cur = (await GET(`/v1/court/orders/${orderId}`)).json;
    expect(await PATCH(`/v1/court/orders/${orderId}/submit-for-approval`, MAKER, { expectedVersion: cur.version })).toBe(202);
    expect(await waitFor(async () => (await GET(`/v1/court/orders/${orderId}`)).json?.status === "pending_approval")).toBe(true);
  });

  it("7. a DIFFERENT officer approves + issues (maker-checker satisfied) → issued", async () => {
    // Settle every in-flight handler (step 6's submit + its cascades) BEFORE reading the version the checker
    // approves against: the consumer rejects with VERSION_CONFLICT (non-retryable -> DLQ, never issued) if anything
    // bumps the order between the read and the approve. Draining makes that window deterministic.
    await drainAllQueues();
    const cur = (await GET(`/v1/court/orders/${orderId}`)).json;
    const dsc = await signOrderDsc(orderId);
    expect(await PATCH(`/v1/court/orders/${orderId}/approve-issue`, CHECKER, { dscSignature: dsc, issuedDate: "2026-08-16", expectedVersion: cur.version })).toBe(202);
    await drainAllQueues(); // the approve-issue consumer has run to completion (or DLQ'd) before we assert
    expect(await waitFor(async () => (await GET(`/v1/court/orders/${orderId}`)).json?.status === "issued")).toBe(true);
  });

  it("8. requests a certified copy of the issued order", async () => {
    const r = await POST(`/v1/court/cases/${caseId}/certified-copies`, MAKER, { caseId, orderId, applicantName: "Ramesh Kumar", copiesCount: 2 });
    expect(r.code).toBe(202);
    const copyId = r.json.copyId;
    expect(await waitFor(async () => (await GET(`/v1/court/certified-copies/${copyId}`)).json?.item?.status === "requested")).toBe(true);
  });

  it("NEGATIVE: the order MAKER cannot self-issue (§35.5) — stays pending_approval", async () => {
    // record + submit a second order as MAKER, then MAKER tries to approve-issue it.
    const rec = await POST(`/v1/court/cases/${caseId}/orders`, MAKER, { orderType: "interim", orderText: "Interim relief.", orderDate: "2026-08-20" });
    const oid = rec.json.orderId;
    expect(await waitFor(async () => (await GET(`/v1/court/orders/${oid}`)).json?.status === "draft")).toBe(true);
    const v1 = (await GET(`/v1/court/orders/${oid}`)).json.version;
    await PATCH(`/v1/court/orders/${oid}/submit-for-approval`, MAKER, { expectedVersion: v1 });
    expect(await waitFor(async () => (await GET(`/v1/court/orders/${oid}`)).json?.status === "pending_approval")).toBe(true);
    const v2 = (await GET(`/v1/court/orders/${oid}`)).json.version;
    // MAKER (== created_by) approves — maker-checker must REJECT (dead-lettered).
    await PATCH(`/v1/court/orders/${oid}/approve-issue`, MAKER, { dscSignature: "DSC:self", issuedDate: "2026-08-21", expectedVersion: v2 });
    const became = await waitFor(async () => (await GET(`/v1/court/orders/${oid}`)).json?.status === "issued", 12, 25);
    expect(became).toBe(false); // never issued — self-approval blocked end to end
    expect((await GET(`/v1/court/orders/${oid}`)).json.status).toBe("pending_approval");
  });
});
