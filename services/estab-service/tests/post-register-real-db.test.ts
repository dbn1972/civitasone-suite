/**
 * Establishment post-register (sanctioned-strength control) — real Postgres, real HTTP routes, real command
 * publishers and the real consumers on the app's SHARED in-memory queue.
 *
 * Covers: post creation with maker-checker (self-approval refused at the route AND at the consumer), abolition,
 * upgrade/downgrade, temporary sanction; cadre strength + vacancy (sanctioned - filled) as of a date; the
 * reservation roster (200-point) incl. backlog / carry-forward; post-based salary budget by unit; tenant isolation.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { buildApp } from "../src/app.js";
import { db, sqlClient } from "../src/shared/db.js";
import { queue } from "../src/shared/infra.js";
import { registerPostRegisterConsumers } from "../src/modules/posts/consumer.js";
import { cadres, sanctionedPosts, postProposals, postFilledCounts, rosters, rosterPoints } from "../src/modules/posts/schema.js";
import { generateRosterPoints, rosterReport, assertRosterPoints, DomainError, activeAsOf, assertLevelDirection } from "../src/modules/posts/domain.js";
import { COMMANDS } from "../src/topics.js";

const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const MAKER = randomUUID();     // Sunita Verma, Under Secretary (Estt.)
const CHECKER = randomUUID();   // Rakesh Menon, Deputy Secretary (Estt.)

const as = (actor: string, tenant = TENANT) => ({
  authorization: `Bearer ${signToken({ sub: actor, tid: tenant, roles: ["estab_officer"], sid: "s1" }, SECRET, 3600)}`,
  "x-tenant-id": tenant,
});
const BASE = "/v1/estab/post-register";

let app: FastifyInstance;
beforeAll(async () => {
  registerPostRegisterConsumers(queue);
  app = await buildApp();
  await app.ready();
});
afterAll(async () => {
  for (const t of [TENANT, OTHER_TENANT]) {
    await runWithTenant(t, () => db.transaction(async (tx) => {
      await tx.delete(rosterPoints).where(eq(rosterPoints.tenantId, t));
      await tx.delete(rosters).where(eq(rosters.tenantId, t));
      await tx.delete(postFilledCounts).where(eq(postFilledCounts.tenantId, t));
      await tx.delete(postProposals).where(eq(postProposals.tenantId, t));
      await tx.delete(sanctionedPosts).where(eq(sanctionedPosts.tenantId, t));
      await tx.delete(cadres).where(eq(cadres.tenantId, t));
    }));
    await sqlClient`DELETE FROM _outbox.messages WHERE tenant_id = ${t}`;
  }
  await app.close();
  await sqlClient.end();
});

async function call(method: "GET" | "POST", url: string, headers: Record<string, string>, payload?: unknown) {
  const res = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  await queue.drain();
  return res;
}
const idOf = (res: { json: () => Record<string, unknown> }): string => {
  const b = res.json();
  return String((b.data as { id?: string } | undefined)?.id ?? b.id);
};
const dataOf = (res: { json: () => Record<string, unknown> }) => res.json().data as Record<string, any>;

/** maker proposes, checker approves; returns the proposal id. */
async function sanction(body: Record<string, unknown>): Promise<string> {
  const p = await call("POST", `${BASE}/proposals`, as(MAKER), body);
  expect(p.statusCode).toBe(202);
  const id = idOf(p);
  const a = await call("POST", `${BASE}/proposals/${id}/approve`, as(CHECKER));
  expect(a.statusCode).toBe(202);
  return id;
}
const proposalOf = async (id: string) => dataOf(await call("GET", `${BASE}/proposals/${id}`, as(CHECKER)));
const postByNumber = async (n: string) => {
  const res = (await call("GET", `${BASE}/posts?limit=200`, as(CHECKER))).json().data as Record<string, any>[];
  return res.find((p) => p.postNumber === n)!;
};

let gbMin: string;   // Group B Ministerial
let gcGen: string;   // Group C
let soPost: string;  // Section Officer line
let udcPost: string; // Upper Division Clerk line

const SO = { postNumber: "SP/ESTB/2025/014", designation: "Section Officer", payLevel: "Level 8", orgUnit: "Establishment Division", office: "Ministry Secretariat, Shastri Bhawan, New Delhi", sanctionedCount: 6, sanctionOrderDate: "2025-03-14", annualPayPaise: 84_000_000, annualAllowancesPaise: 24_000_000, costBasis: "Pay Matrix Level 8 entry x 12 + DA 50% + HRA 24% + TA (FY 2025-26 estimate)" };
const UDC = { postNumber: "SP/ESTB/2025/015", designation: "Upper Division Clerk", payLevel: "Level 4", orgUnit: "Establishment Division", office: "Ministry Secretariat, Shastri Bhawan, New Delhi", sanctionedCount: 10, sanctionOrderDate: "2025-03-14", annualPayPaise: 42_000_000, annualAllowancesPaise: 13_000_000, costBasis: "Pay Matrix Level 4 entry x 12 + DA + HRA (FY 2025-26 estimate)" };
const ASST = { postNumber: "SP/ESTB/2025/016", designation: "Assistant", payLevel: "Level 7", orgUnit: "Accounts Division", office: "Ministry Secretariat, Shastri Bhawan, New Delhi", sanctionedCount: 8, sanctionOrderDate: "2025-03-14", annualPayPaise: 66_000_000, annualAllowancesPaise: 19_000_000 };
const GO = "GO No. 12/4/2025-Estt(Pay-II) dated 14.03.2025";

describe("post creation is maker-checker", () => {
  it("creates the cadres", async () => {
    const a = await call("POST", `${BASE}/cadres`, as(MAKER), { code: "GB-MIN", name: "Group B Ministerial", serviceGroup: "Group B" });
    const b = await call("POST", `${BASE}/cadres`, as(MAKER), { code: "GC-GEN", name: "Group C", serviceGroup: "Group C" });
    expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
    gbMin = idOf(a); gcGen = idOf(b);
    expect((await call("POST", `${BASE}/cadres`, as(MAKER), { code: "GB-MIN", name: "dup", serviceGroup: "Group B" })).statusCode).toBe(409);
    expect(dataOf(await call("GET", `${BASE}/cadres`, as(MAKER))) as unknown).toHaveLength(2);
  });

  it("the proposer cannot approve their own proposal: 403 and the register is unchanged", async () => {
    const p = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "create", sanctionOrderRef: GO, effectiveDate: "2025-04-01", details: { ...SO, cadreId: gbMin } });
    expect(p.statusCode).toBe(202);
    const id = idOf(p);
    expect((await proposalOf(id)).status).toBe("pending");
    const self = await call("POST", `${BASE}/proposals/${id}/approve`, as(MAKER));
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("MAKER_CHECKER_VIOLATION");
    expect((await call("GET", `${BASE}/posts`, as(MAKER))).json().data).toHaveLength(0);
    const ok = await call("POST", `${BASE}/proposals/${id}/approve`, as(CHECKER));
    expect(ok.statusCode).toBe(202);
    const pr = await proposalOf(id);
    expect(pr.status).toBe("approved");
    expect(pr.decidedBy).toBe(CHECKER);
    soPost = pr.newPostId;
    expect((await postByNumber(SO.postNumber)).sanctionedCount).toBe(6);
    // an already-decided proposal cannot be decided again
    expect((await call("POST", `${BASE}/proposals/${id}/approve`, as(CHECKER))).statusCode).toBe(409);
  });

  it("the consumer refuses a maker's own approval even if the route is bypassed", async () => {
    const p = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "create", sanctionOrderRef: GO, effectiveDate: "2025-04-01", details: { ...UDC, cadreId: gcGen } });
    const id = idOf(p);
    await queue.publish(COMMANDS.postApprove, {
      messageId: randomUUID(), type: COMMANDS.postApprove, tenantId: TENANT, actorId: MAKER, correlationId: "c", schemaVersion: "1.0",
      payload: { tenantId: TENANT, id },
    }).catch(() => undefined);
    await queue.drain();
    expect((await proposalOf(id)).status).toBe("pending");
    const posts = (await call("GET", `${BASE}/posts?limit=200`, as(MAKER))).json().data as { postNumber: string }[];
    expect(posts.map((x) => x.postNumber)).not.toContain(UDC.postNumber);
    // a bypass reject without remarks is refused by the consumer (no "undefined" stored)
    await queue.publish(COMMANDS.postReject, {
      messageId: randomUUID(), type: COMMANDS.postReject, tenantId: TENANT, actorId: CHECKER, correlationId: "c", schemaVersion: "1.0",
      payload: { tenantId: TENANT, id },
    }).catch(() => undefined);
    await queue.drain();
    expect((await proposalOf(id)).status).toBe("pending");
    // reject needs a reason, and is also maker-checker
    expect((await call("POST", `${BASE}/proposals/${id}/reject`, as(CHECKER), {})).statusCode).toBe(400);
    expect((await call("POST", `${BASE}/proposals/${id}/reject`, as(MAKER), { remarks: "withdrawn" })).statusCode).toBe(403);
    // checker approves it properly
    expect((await call("POST", `${BASE}/proposals/${id}/approve`, as(CHECKER))).statusCode).toBe(202);
    udcPost = (await proposalOf(id)).newPostId;
  });

  it("duplicate post numbers, unknown cadres and unknown targets are refused synchronously", async () => {
    const dup = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "create", sanctionOrderRef: GO, effectiveDate: "2025-04-01", details: { ...SO, cadreId: gbMin } });
    expect(dup.statusCode).toBe(409);
    const nocad = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "create", sanctionOrderRef: GO, effectiveDate: "2025-04-01", details: { ...SO, postNumber: "SP/ESTB/2025/099", cadreId: randomUUID() } });
    expect(nocad.statusCode).toBe(404);
    const notgt = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "abolish", sanctionOrderRef: GO, effectiveDate: "2026-01-01", targetPostId: randomUUID() });
    expect(notgt.statusCode).toBe(404);
  });
});

describe("cadre strength + vacancy as of a date", () => {
  it("registers a third line and computes sanctioned strength by cadre as of dates", async () => {
    await sanction({ actionType: "create", sanctionOrderRef: GO, effectiveDate: "2025-07-01", details: { ...ASST, cadreId: gbMin } });
    const before = dataOf(await call("GET", `${BASE}/strength?asOf=2025-03-31`, as(MAKER)));
    expect(before.totalSanctioned).toBe(0);
    const mid = dataOf(await call("GET", `${BASE}/strength?asOf=2025-05-01&groupBy=cadre`, as(MAKER)));
    expect(mid.totalSanctioned).toBe(16);                       // SO 6 + UDC 10 (Assistant not yet in force)
    const now = dataOf(await call("GET", `${BASE}/strength?asOf=2026-01-01&groupBy=cadre`, as(MAKER)));
    const by = Object.fromEntries(now.rows.map((r: any) => [r.label, r.sanctioned]));
    expect(by).toEqual({ "Group B Ministerial": 14, "Group C": 10 });
    const office = dataOf(await call("GET", `${BASE}/strength?asOf=2026-01-01&groupBy=unit`, as(MAKER)));
    expect(Object.fromEntries(office.rows.map((r: any) => [r.label, r.sanctioned]))).toEqual({ "Accounts Division": 8, "Establishment Division": 16 });
  });

  it("vacancy = sanctioned - filled, using the latest reported count on or before the date", async () => {
    const so = await postByNumber(SO.postNumber);
    expect((await call("POST", `${BASE}/posts/${so.id}/filled-count`, as(MAKER), { asOfDate: "2025-06-30", filledCount: 4 })).statusCode).toBe(202);
    expect((await call("POST", `${BASE}/posts/${so.id}/filled-count`, as(MAKER), { asOfDate: "2026-01-01", filledCount: 5 })).statusCode).toBe(202);
    expect((await call("POST", `${BASE}/posts/${udcPost}/filled-count`, as(MAKER), { asOfDate: "2025-06-30", filledCount: 10 })).statusCode).toBe(202);
    expect((await call("POST", `${BASE}/posts/${randomUUID()}/filled-count`, as(MAKER), { asOfDate: "2025-06-30", filledCount: 1 })).statusCode).toBe(404);

    const v1 = dataOf(await call("GET", `${BASE}/vacancies?asOf=2025-09-01&groupBy=cadre`, as(MAKER)));
    const r1 = Object.fromEntries(v1.rows.map((r: any) => [r.label, r]));
    expect(r1["Group B Ministerial"]).toMatchObject({ sanctioned: 14, filled: 4, vacant: 10, unreportedLines: 1 }); // Assistant line has no report yet
    expect(r1["Group C"]).toMatchObject({ sanctioned: 10, filled: 10, vacant: 0 });

    const v2 = dataOf(await call("GET", `${BASE}/vacancies?asOf=2026-02-01&groupBy=grade`, as(MAKER)));
    const so2 = v2.rows.find((r: any) => r.label === "Level 8");
    expect(so2).toMatchObject({ sanctioned: 6, filled: 5, vacant: 1 });
    expect(v2.totals).toMatchObject({ sanctioned: 24, filled: 15, vacant: 9 });

    // over-filling is reported as excess, never netted against another line's vacancy
    await call("POST", `${BASE}/posts/${udcPost}/filled-count`, as(MAKER), { asOfDate: "2026-03-01", filledCount: 12 });
    const v3 = dataOf(await call("GET", `${BASE}/vacancies?asOf=2026-03-15&groupBy=cadre`, as(MAKER)));
    expect(v3.rows.find((r: any) => r.label === "Group C")).toMatchObject({ vacant: 0, excess: 2 });
    // and the earlier date is unaffected (as-of is point-in-time)
    expect(dataOf(await call("GET", `${BASE}/vacancies?asOf=2026-02-01&groupBy=cadre`, as(MAKER))).rows.find((r: any) => r.label === "Group C")).toMatchObject({ filled: 10, excess: 0 });
  });
});

describe("abolition, upgrade/downgrade and temporary sanction", () => {
  it("abolition ends the line the day before the effective date; strength drops from that date", async () => {
    const id = await sanction({ actionType: "abolish", sanctionOrderRef: "GO No. 7/2/2026-Estt(Pay-II) dated 20.02.2026", effectiveDate: "2026-04-01", targetPostId: udcPost });
    expect((await proposalOf(id)).status).toBe("approved");
    const post = dataOf(await call("GET", `${BASE}/posts/${udcPost}`, as(MAKER)));
    expect(post).toMatchObject({ status: "abolished", effectiveTo: "2026-03-31", endReason: "abolish" });
    const on = dataOf(await call("GET", `${BASE}/strength?asOf=2026-03-31`, as(MAKER)));
    const off = dataOf(await call("GET", `${BASE}/strength?asOf=2026-04-01`, as(MAKER)));
    expect(on.totalSanctioned - off.totalSanctioned).toBe(10);
    // an abolished line cannot be abolished again
    const again = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "abolish", sanctionOrderRef: GO, effectiveDate: "2026-05-01", targetPostId: udcPost });
    expect(again.statusCode).toBe(409);
  });

  it("an abolition needs a different approver too", async () => {
    const so = await postByNumber(SO.postNumber);
    const p = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "abolish", sanctionOrderRef: GO, effectiveDate: "2026-08-01", targetPostId: so.id });
    const id = idOf(p);
    expect((await call("POST", `${BASE}/proposals/${id}/approve`, as(MAKER))).statusCode).toBe(403);
    expect((await call("POST", `${BASE}/proposals/${id}/reject`, as(CHECKER), { remarks: "Not recommended by the Staff Inspection Unit" })).statusCode).toBe(202);
    const pr = await proposalOf(id);
    expect(pr.status).toBe("rejected");
    expect((await postByNumber(SO.postNumber)).status).toBe("active");
  });

  it("upgrade supersedes the line with a higher pay level; a same/lower level is refused", async () => {
    const so = await postByNumber(SO.postNumber);
    const bad = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "upgrade", sanctionOrderRef: GO, effectiveDate: "2026-07-01", targetPostId: so.id, details: { postNumber: "SP/ESTB/2026/021", sanctionOrderDate: "2026-06-10", payLevel: "Level 8" } });
    expect(bad.statusCode).toBe(409);
    expect(bad.json().code).toBe("LEVEL_NOT_HIGHER");
    await sanction({ actionType: "upgrade", sanctionOrderRef: "GO No. 19/6/2026-Estt(Pay-II) dated 10.06.2026", effectiveDate: "2026-07-01", targetPostId: so.id,
      details: { postNumber: "SP/ESTB/2026/021", sanctionOrderDate: "2026-06-10", payLevel: "Level 10", designation: "Under Secretary (Ministerial)", annualPayPaise: 120_000_000, annualAllowancesPaise: 36_000_000 } });
    const old = dataOf(await call("GET", `${BASE}/posts/${so.id}`, as(MAKER)));
    expect(old).toMatchObject({ status: "upgraded", effectiveTo: "2026-06-30" });
    const neu = await postByNumber("SP/ESTB/2026/021");
    expect(neu).toMatchObject({ payLevel: "Level 10", sanctionedCount: 6, supersedesPostId: so.id, effectiveFrom: "2026-07-01", cadreId: gbMin });
    // strength is continuous across the changeover, but the grade mix changes
    const june = dataOf(await call("GET", `${BASE}/strength?asOf=2026-06-30&groupBy=grade`, as(MAKER)));
    const july = dataOf(await call("GET", `${BASE}/strength?asOf=2026-07-01&groupBy=grade`, as(MAKER)));
    expect(june.rows.find((r: any) => r.label === "Level 8").sanctioned).toBe(6);
    expect(july.rows.find((r: any) => r.label === "Level 8")).toBeUndefined();
    expect(july.rows.find((r: any) => r.label === "Level 10").sanctioned).toBe(6);
    // the re-designated line inherits the reported filled count, so vacancy is continuous across the changeover
    const v = dataOf(await call("GET", `${BASE}/vacancies?asOf=2026-07-15&groupBy=grade`, as(MAKER)));
    expect(v.rows.find((r: any) => r.label === "Level 10")).toMatchObject({ sanctioned: 6, filled: 5, vacant: 1, unreportedLines: 0 });
    // downgrade must lower the level
    const wrong = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "downgrade", sanctionOrderRef: GO, effectiveDate: "2026-09-01", targetPostId: neu.id, details: { postNumber: "SP/ESTB/2026/040", sanctionOrderDate: "2026-08-01", payLevel: "Level 11" } });
    expect(wrong.statusCode).toBe(409);
    await sanction({ actionType: "downgrade", sanctionOrderRef: GO, effectiveDate: "2026-09-01", targetPostId: neu.id, details: { postNumber: "SP/ESTB/2026/040", sanctionOrderDate: "2026-08-01", payLevel: "Level 9" } });
    expect((await postByNumber("SP/ESTB/2026/040")).payLevel).toBe("Level 9");
  });

  it("a temporary sanction lapses on its end date and needs one", async () => {
    const noEnd = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "temporary", sanctionOrderRef: GO, effectiveDate: "2026-01-01", details: { ...UDC, postNumber: "SP/ESTB/2026/031", cadreId: gcGen, sanctionedCount: 3 } });
    expect(noEnd.statusCode).toBe(400);
    // end date before the effective date: refused at the route...
    const badEnd = await call("POST", `${BASE}/proposals`, as(MAKER), { actionType: "temporary", sanctionOrderRef: GO, effectiveDate: "2026-01-01", details: { ...UDC, postNumber: "SP/ESTB/2026/032", cadreId: gcGen, sanctionedCount: 3, effectiveTo: "2025-12-31" } });
    expect(badEnd.statusCode).toBe(422);
    expect(badEnd.json().code).toBe("INVALID_PERIOD");
    // ...and by the consumer if the route is bypassed: no stuck pending proposal is created
    const bypassId = randomUUID();
    await queue.publish(COMMANDS.postPropose, {
      messageId: randomUUID(), type: COMMANDS.postPropose, tenantId: TENANT, actorId: MAKER, correlationId: "c", schemaVersion: "1.0",
      payload: { tenantId: TENANT, id: bypassId, newPostId: randomUUID(), actionType: "temporary", sanctionOrderRef: GO, effectiveDate: "2026-01-01",
        details: { ...UDC, postNumber: "SP/ESTB/2026/033", cadreId: gcGen, sanctionedCount: 3, effectiveTo: "2025-12-31" } },
    }).catch(() => undefined);
    await queue.drain();
    expect((await call("GET", `${BASE}/proposals/${bypassId}`, as(CHECKER))).statusCode).toBe(404);
    await sanction({ actionType: "temporary", sanctionOrderRef: "GO No. 3/1/2026-Estt(Pay-II) dated 05.01.2026 (temporary, Census cell)", effectiveDate: "2026-01-01",
      details: { ...UDC, postNumber: "SP/ESTB/2026/031", cadreId: gcGen, sanctionedCount: 3, effectiveTo: "2026-06-30", designation: "Data Entry Operator (temporary)", payLevel: "Level 4" } });
    const tmp = await postByNumber("SP/ESTB/2026/031");
    expect(tmp).toMatchObject({ postType: "temporary", effectiveTo: "2026-06-30" });
    const last = dataOf(await call("GET", `${BASE}/strength?asOf=2026-06-30&groupBy=cadre`, as(MAKER)));
    const gone = dataOf(await call("GET", `${BASE}/strength?asOf=2026-07-01&groupBy=cadre`, as(MAKER)));
    expect(last.rows.find((r: any) => r.label === "Group C").sanctioned).toBe(3);   // UDC abolished from 2026-04-01
    expect(gone.rows.find((r: any) => r.label === "Group C")).toBeUndefined();
  });
});

describe("post-based salary budget", () => {
  it("rolls up sanctioned strength x annual cost per unit and cadre, as of a date, in paise", async () => {
    // as of 2026-02-01: SO x6 (pay 84.0M + allow 24.0M paise), UDC x10 (42.0M + 13.0M), Asst x8 (66.0M + 19.0M),
    // plus the temporary Census-cell line x3 (UDC cost basis) that is in force 2026-01-01..2026-06-30
    const tmp = 3n * (42_000_000n + 13_000_000n);
    const so = 6n * (84_000_000n + 24_000_000n);
    const udc = 10n * (42_000_000n + 13_000_000n);
    const asst = 8n * (66_000_000n + 19_000_000n);
    const byUnit = dataOf(await call("GET", `${BASE}/budget?asOf=2026-02-01&groupBy=unit`, as(MAKER)));
    const unit = Object.fromEntries(byUnit.rows.map((r: any) => [r.label, r.totalPaise]));
    expect(unit).toEqual({ "Establishment Division": (so + udc + tmp).toString(), "Accounts Division": asst.toString() });
    expect(byUnit.totalPaise).toBe((so + udc + tmp + asst).toString());
    const byCadre = dataOf(await call("GET", `${BASE}/budget?asOf=2026-02-01&groupBy=cadre`, as(MAKER)));
    expect(Object.fromEntries(byCadre.rows.map((r: any) => [r.label, r.totalPaise]))).toEqual({
      "Group B Ministerial": (so + asst).toString(), "Group C": (udc + tmp).toString(),
    });
    // after the upgrade (Level 10) and UDC abolition the unit budget follows the new cost
    const later = dataOf(await call("GET", `${BASE}/budget?asOf=2026-07-15&groupBy=unit`, as(MAKER)));
    expect(later.rows.find((r: any) => r.label === "Establishment Division").totalPaise).toBe((6n * (120_000_000n + 36_000_000n)).toString());
  });

  it("cost can be re-set on an active line; it is audited and validated", async () => {
    const asst = await postByNumber(ASST.postNumber);
    expect((await call("POST", `${BASE}/posts/${asst.id}/cost`, as(MAKER), { annualPayPaise: -1, annualAllowancesPaise: 0 })).statusCode).toBe(400);
    expect((await call("POST", `${BASE}/posts/${asst.id}/cost`, as(MAKER), { annualPayPaise: 70_000_000, annualAllowancesPaise: 20_000_000, costBasis: "Revised DA 53% from Jan 2026" })).statusCode).toBe(202);
    expect(dataOf(await call("GET", `${BASE}/posts/${asst.id}`, as(MAKER)))).toMatchObject({ annualPayPaise: "70000000", annualAllowancesPaise: "20000000" });
    const b = dataOf(await call("GET", `${BASE}/budget?asOf=2026-02-01&groupBy=unit`, as(MAKER)));
    expect(b.rows.find((r: any) => r.label === "Accounts Division").totalPaise).toBe((8n * 90_000_000n).toString());
    const inForce = (await call("GET", `${BASE}/posts?asOf=2026-02-01&limit=200`, as(MAKER))).json().data as { postNumber: string }[];
    expect(inForce.map((p) => p.postNumber).sort()).toEqual([ASST.postNumber, SO.postNumber, UDC.postNumber, "SP/ESTB/2026/031"].sort());
    // an ended line refuses a cost change
    expect((await call("POST", `${BASE}/posts/${udcPost}/cost`, as(MAKER), { annualPayPaise: 1, annualAllowancesPaise: 1 })).statusCode).toBe(409);
  });
});

describe("reservation roster (200-point)", () => {
  let rosterId: string;
  it("generates a 200-point roster and reports per-category totals", async () => {
    const res = await call("POST", `${BASE}/rosters`, as(MAKER), { cadreId: gbMin, name: "200-point Roster — Section Officer (DR) 2026", model: "200_point" });
    expect(res.statusCode).toBe(202);
    rosterId = idOf(res);
    const r = dataOf(await call("GET", `${BASE}/rosters/${rosterId}`, as(MAKER)));
    expect(r.points).toHaveLength(200);
    const cats = Object.fromEntries(r.report.byCategory.map((c: any) => [c.category, c.total]));
    expect(cats).toEqual({ UR: 81, SC: 30, ST: 15, OBC: 54, EWS: 20 });
    expect(r.report.totals).toMatchObject({ total: 200, filled: 0, vacant: 200, backlog: 0 });
    expect(r.report.nextPoint).toBe(1);
  });

  it("fills points, marks a reserved vacancy as backlog, carries it forward, and reports it", async () => {
    const r0 = dataOf(await call("GET", `${BASE}/rosters/${rosterId}`, as(MAKER)));
    const pt = (cat: string, k = 0) => r0.points.filter((p: any) => p.category === cat)[k].pointNo as number;
    const ur = pt("UR"), sc1 = pt("SC"), sc2 = pt("SC", 1), st = pt("ST"), obc = pt("OBC");

    const fill = await call("POST", `${BASE}/rosters/${rosterId}/points/${ur}/fill`, as(MAKER), { incumbentRef: "Shri Anil Kapoor, DR 2026/UR/001", filledOn: "2026-05-04" });
    expect(fill.statusCode).toBe(202);
    await call("POST", `${BASE}/rosters/${rosterId}/points/${obc}/fill`, as(MAKER), { incumbentRef: "Smt. Kavita Rao, DR 2026/OBC/001", filledOn: "2026-05-04" });
    // a filled point cannot be filled again
    expect((await call("POST", `${BASE}/rosters/${rosterId}/points/${ur}/fill`, as(MAKER), { incumbentRef: "someone else", filledOn: "2026-05-05" })).statusCode).toBe(409);
    // UR can never be backlog
    const urBacklog = await call("POST", `${BASE}/rosters/${rosterId}/points/${pt("UR", 1)}/backlog`, as(MAKER), {});
    expect(urBacklog.statusCode).toBe(409);
    expect(urBacklog.json().code).toBe("UR_NOT_BACKLOG");
    // two unfilled SC points become backlog; one is carried forward from the earlier recruitment year
    expect((await call("POST", `${BASE}/rosters/${rosterId}/points/${sc1}/backlog`, as(MAKER), {})).statusCode).toBe(202);
    expect((await call("POST", `${BASE}/rosters/${rosterId}/points/${sc2}/backlog`, as(MAKER), {})).statusCode).toBe(202);
    expect((await call("POST", `${BASE}/rosters/${rosterId}/points/${sc2}/carry-forward`, as(MAKER), { fromYear: 2025 })).statusCode).toBe(202);
    // carry-forward needs a backlog point
    expect((await call("POST", `${BASE}/rosters/${rosterId}/points/${st}/carry-forward`, as(MAKER), { fromYear: 2025 })).statusCode).toBe(409);
    // a backlog point can later be filled
    await call("POST", `${BASE}/rosters/${rosterId}/points/${sc1}/fill`, as(MAKER), { incumbentRef: "Shri Mohan Lal, SC backlog drive 2026", filledOn: "2026-09-01" });

    const r = dataOf(await call("GET", `${BASE}/rosters/${rosterId}`, as(MAKER)));
    const by = Object.fromEntries(r.report.byCategory.map((c: any) => [c.category, c]));
    expect(by.UR).toMatchObject({ filled: 1, vacant: 80, backlog: 0 });
    expect(by.OBC).toMatchObject({ filled: 1, vacant: 53 });
    expect(by.SC).toMatchObject({ total: 30, filled: 1, vacant: 28, backlog: 0, carriedForward: 1 });
    expect(r.report.totals).toMatchObject({ filled: 3, carriedForward: 1 });
    const cf = r.points.find((p: any) => p.pointNo === sc2);
    expect(cf).toMatchObject({ status: "carried_forward", carriedFromYear: 2025 });
    expect(r.report.nextPoint).toBe(Math.min(...r.points.filter((p: any) => p.status !== "filled").map((p: any) => p.pointNo)));
  });

  it("rejects a malformed explicit roster and an unknown cadre", async () => {
    const short = await call("POST", `${BASE}/rosters`, as(MAKER), { cadreId: gbMin, name: "Broken 13-point", model: "13_point", points: [{ pointNo: 1, category: "UR" }] });
    expect(short.statusCode).toBe(422);
    expect((await call("POST", `${BASE}/rosters`, as(MAKER), { cadreId: randomUUID(), name: "Orphan roster", model: "100_point" })).statusCode).toBe(404);
  });
});

describe("tenant isolation + authz", () => {
  it("another tenant sees none of this register", async () => {
    expect((await call("GET", `${BASE}/posts?limit=200`, as(MAKER, OTHER_TENANT))).json().data).toHaveLength(0);
    expect(dataOf(await call("GET", `${BASE}/strength?asOf=2026-02-01`, as(MAKER, OTHER_TENANT))).totalSanctioned).toBe(0);
    const so = await postByNumber(SO.postNumber);
    expect((await call("GET", `${BASE}/posts/${so.id}`, as(MAKER, OTHER_TENANT))).statusCode).toBe(404);
  });
  it("a caller without an establishment role is refused", async () => {
    const citizen = { authorization: `Bearer ${signToken({ sub: MAKER, tid: TENANT, roles: ["citizen"], sid: "s1" }, SECRET, 3600)}`, "x-tenant-id": TENANT };
    expect((await call("GET", `${BASE}/posts`, citizen)).statusCode).toBe(403);
    expect((await call("POST", `${BASE}/cadres`, citizen, { code: "X1", name: "x", serviceGroup: "Group C" })).statusCode).toBe(403);
  });
});

describe("domain (pure)", () => {
  it("activeAsOf is inclusive on both ends", () => {
    const p = { effectiveFrom: "2026-01-01", effectiveTo: "2026-06-30" };
    expect([activeAsOf(p, "2025-12-31"), activeAsOf(p, "2026-01-01"), activeAsOf(p, "2026-06-30"), activeAsOf(p, "2026-07-01")]).toEqual([false, true, true, false]);
  });
  it("generateRosterPoints is deterministic and exact for 200/100/13", () => {
    expect(generateRosterPoints(200)).toEqual(generateRosterPoints(200));
    for (const [n, model] of [[200, "200_point"], [100, "100_point"], [13, "13_point"]] as const) {
      const pts = generateRosterPoints(n);
      expect(pts).toHaveLength(n);
      expect(() => assertRosterPoints(model, pts)).not.toThrow();
      expect(rosterReport(pts.map((p) => ({ ...p, status: "vacant" }))).totals.total).toBe(n);
    }
    expect(() => assertRosterPoints("200_point", generateRosterPoints(100))).toThrow(DomainError);
  });
  it("level direction", () => {
    expect(() => assertLevelDirection("upgrade", "Level 6", "Level 7")).not.toThrow();
    expect(() => assertLevelDirection("upgrade", "Level 6", "Level 6")).toThrow(DomainError);
    expect(() => assertLevelDirection("downgrade", "Level 6", "Level 5")).not.toThrow();
    // 7th CPC Level 13A sits between 13 and 14
    expect(() => assertLevelDirection("upgrade", "Level 13", "Level 13A")).not.toThrow();
    expect(() => assertLevelDirection("upgrade", "Level 13A", "Level 14")).not.toThrow();
    expect(() => assertLevelDirection("downgrade", "Level 13A", "Level 13")).not.toThrow();
    expect(() => assertLevelDirection("upgrade", "Level 13A", "Level 13")).toThrow(DomainError);
  });
});
