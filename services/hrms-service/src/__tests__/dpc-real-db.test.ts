/**
 * Cadre seniority + DPC end to end on real Postgres, no mocks (migration 0277).
 *  - the cadre list is deterministic, versioned, and records its tie-break trace;
 *  - a DPC screens service + APAR benchmark, prepares a panel (fit/unfit/deferred), records the meeting,
 *    proposes a promotion order; approval is maker-checker (403 on self-approval, denied audit when forced);
 *  - approval moves the officer's designation (grade) and starts their seniority in the new grade.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { signToken } from "@civitasone/auth";
import { runWithTenant } from "@civitasone/db";
import { db } from "../shared/db.js";
import { queue } from "../shared/infra.js";
import { buildApp } from "../app.js";
import { COMMANDS } from "../topics.js";
import { registerDpcConsumers } from "../modules/seniority/dpc-consumer.js";
import { hrmsDpcPromotionOrders } from "../modules/seniority/dpc-schema.js";
import { hrmsEmployees, hrmsDepartments, hrmsDesignations } from "../modules/employee/schema.js";
import { hrmsAppraisals } from "../modules/appraisals/schema.js";
import type { FastifyInstance } from "fastify";
import type { MemoryQueue } from "@civitasone/queue";

registerDpcConsumers(queue);
const drain = async (): Promise<void> => { await (queue as unknown as MemoryQueue).drain(); };

const TENANT = randomUUID();
const MAKER = randomUUID();     // hr_admin: can also decide -> proves the maker-checker rule, not a role gap
const CHECKER = randomUUID();   // a different hr_admin
const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const deptId = randomUUID(); const asoId = randomUUID(); const soId = randomUUID();
const ids: Record<string, string> = {};
let app: FastifyInstance;
const hdr = (sub: string, role = "hr_admin") => ({ authorization: `Bearer ${signToken({ sub, tid: TENANT, roles: [role], sid: "s-dpc" }, SECRET)}`, "content-type": "application/json" });

async function officer(key: string, no: string, name: string, desig: string, o: Partial<typeof hrmsEmployees.$inferInsert>): Promise<void> {
  const id = randomUUID(); ids[key] = id;
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsEmployees).values({ id, tenantId: TENANT, employeeNo: no, fullName: name, departmentId: deptId, designationId: desig, dateOfJoining: "2015-06-01",
      status: "confirmed", employeeType: "permanent", pensionScheme: "GPF", basicMinor: 4_750_000n, createdBy: MAKER, updatedBy: MAKER, ...o });
  }));
}
async function apars(key: string, grades: number[]): Promise<void> {
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    for (const [i, g] of grades.entries()) {
      await tx.insert(hrmsAppraisals).values({ tenantId: TENANT, employeeId: ids[key]!, appraisalPeriod: `${2021 + i}-${String(22 + i)}`, overallGrade: g.toFixed(2), status: "disclosed", disclosedAt: new Date(), createdBy: MAKER, updatedBy: MAKER } as never);
    }
  }));
}
const get = async (url: string, who = MAKER) => (await app.inject({ method: "GET", url, headers: hdr(who) })).json();
const desigOf = (key: string) => runWithTenant(TENANT, () => db.transaction(async (tx) => (await tx.select({ d: hrmsEmployees.designationId }).from(hrmsEmployees).where(and(eq(hrmsEmployees.tenantId, TENANT), eq(hrmsEmployees.id, ids[key]!))))[0]!.d));

let caseId = ""; let firstListId = "";

beforeAll(async () => {
  app = await buildApp();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsDepartments).values({ id: deptId, tenantId: TENANT, code: "CSS1", name: "Central Secretariat Service - Ministry of Home Affairs", createdBy: MAKER, updatedBy: MAKER });
    await tx.insert(hrmsDesignations).values([
      { id: asoId, tenantId: TENANT, code: "ASO", name: "Assistant Section Officer (Group B Ministerial)", payGrade: "Level 7", createdBy: MAKER, updatedBy: MAKER },
      { id: soId, tenantId: TENANT, code: "SO", name: "Section Officer (Group B Gazetted)", payGrade: "Level 8", createdBy: MAKER, updatedBy: MAKER },
    ]);
  }));
  await officer("meena", "MHA-2101", "Meena Kumari Sharma", asoId, { dateOfBirth: "1984-02-11" });
  await officer("rajesh", "MHA-2102", "Rajesh Singh Rawat", asoId, { dateOfBirth: "1985-03-10" });
  await officer("farhan", "MHA-2103", "Farhan Ali Khan", asoId, { dateOfBirth: "1988-01-01" });
  await officer("suresh", "MHA-2104", "Suresh Patil", asoId, { dateOfBirth: "1988-01-01" });
  await officer("lakshmi", "MHA-2105", "Lakshmi Iyer", asoId, { dateOfBirth: "1992-07-21", dateOfJoining: "2024-01-10" });
  await officer("anita", "MHA-1990", "Anita Deshmukh", soId, { dateOfBirth: "1980-09-02", dateOfJoining: "2012-03-01" });
  await apars("meena", [8, 8.5, 7.5, 9, 8]); await apars("rajesh", [8, 6, 8, 8, 8]);
  await apars("farhan", [7.5, 8, 7, 8, 9]); await apars("suresh", [8, 8, 8, 7.5, 7]); await apars("lakshmi", [8, 8]);
});

describe("cadre seniority list", () => {
  it("ranks a cadre deterministically with a tie-break trace, and versions it", async () => {
    const gen = () => app.inject({ method: "POST", url: "/v1/hrms/seniority/cadre-lists", headers: hdr(MAKER), payload: { designationId: asoId, asOf: "2026-12-31" } });
    expect((await gen()).statusCode).toBe(202); await drain();
    expect((await gen()).statusCode).toBe(202); await drain();
    const lists = (await get(`/v1/hrms/seniority/cadre-lists?designationId=${asoId}`)).data as { id: string; versionNo: number; status: string }[];
    const v = (n: number) => lists.find((l) => l.versionNo === n)!;
    expect(lists.map((l) => l.versionNo).sort()).toEqual([1, 2]);
    expect(v(1).status).toBe("superseded");
    expect(v(2).status).toBe("generated");
    firstListId = v(2).id;
    const a = await get(`/v1/hrms/seniority/cadre-lists/${v(1).id}`); const b = await get(`/v1/hrms/seniority/cadre-lists/${v(2).id}`);
    const order = ["MHA-2101", "MHA-2102", "MHA-2103", "MHA-2104", "MHA-2105"];
    expect(a.entries.map((e: { employeeNo: string }) => e.employeeNo)).toEqual(order);
    expect(b.entries.map((e: { employeeNo: string }) => e.employeeNo)).toEqual(order);
    expect(b.tieBreakRule).toContain("date_of_birth");
    // Lakshmi joined in 2024; Farhan/Suresh tie on date in grade AND birth date, so employee number decides
    expect(b.entries[2].tieBreakTrace).toBe("after #2 on date_of_birth");
    expect(b.entries[3].tieBreakTrace).toBe("after #3 on employee_no");
    expect(b.entries[4].tieBreakTrace).toBe("after #4 on date_in_grade");
  });
});

describe("DPC: screening, panel, meeting, promotion order", () => {
  it("screens service and APAR benchmark", async () => {
    const res = await app.inject({ method: "POST", url: "/v1/hrms/dpc/cases", headers: hdr(MAKER), payload: {
      vacancyYear: "2026-27", departmentId: deptId, feederDesignationId: asoId, targetDesignationId: soId, asOf: "2026-12-31", vacancies: 2,
      minQualifyingYears: 3, aparBenchmarkGrade: 7, aparYears: 5, remarks: "Promotion of ASO to Section Officer against 2026-27 vacancies" } });
    expect(res.statusCode).toBe(202); await drain();
    caseId = res.json().id;
    const d = await get(`/v1/hrms/dpc/cases/${caseId}`);
    expect(d.case.status).toBe("screened");
    const by = Object.fromEntries(d.candidates.map((c: { employeeId: string }) => [c.employeeId, c]));
    expect(by[ids.meena!]).toMatchObject({ eligible: true, seniorityRank: 1, aparCount: 5 });
    expect(by[ids.rajesh!].eligible).toBe(false);
    expect(by[ids.rajesh!].ineligibleReasons.join(" ")).toContain("below the benchmark grade 7");
    expect(by[ids.farhan!].eligible).toBe(true);
    expect(by[ids.suresh!].eligible).toBe(true);
    expect(by[ids.lakshmi!].eligible).toBe(false);
    expect(by[ids.lakshmi!].ineligibleReasons.join(" ")).toContain("qualifying service");
  });

  it("prepares the panel: fit/unfit/deferred, the first two fit by seniority are empanelled", async () => {
    const bad = await app.inject({ method: "POST", url: `/v1/hrms/dpc/cases/${caseId}/panel`, headers: hdr(MAKER), payload: { recommendations: [{ employeeId: ids.rajesh, recommendation: "fit" }] } });
    expect(bad.statusCode).toBe(422);
    const ok = await app.inject({ method: "POST", url: `/v1/hrms/dpc/cases/${caseId}/panel`, headers: hdr(MAKER), payload: { recommendations: [
      { employeeId: ids.meena, recommendation: "fit", remarks: "Consistently Very Good or above" },
      { employeeId: ids.farhan, recommendation: "deferred", remarks: "Vigilance clearance awaited" },
      { employeeId: ids.suresh, recommendation: "fit" } ] } });
    expect(ok.statusCode).toBe(202); await drain();
    const d = await get(`/v1/hrms/dpc/cases/${caseId}`);
    const by = Object.fromEntries(d.candidates.map((c: { employeeId: string }) => [c.employeeId, c]));
    expect(by[ids.meena!]).toMatchObject({ recommendation: "fit", panelPosition: 1, empanelled: true });
    expect(by[ids.suresh!]).toMatchObject({ recommendation: "fit", panelPosition: 2, empanelled: true });
    expect(by[ids.farhan!]).toMatchObject({ recommendation: "deferred", panelPosition: null, empanelled: false });
    expect(d.case.status).toBe("panel_prepared");
  });

  it("orders cannot be proposed before the meeting; the meeting is recorded with minutes", async () => {
    const early = await app.inject({ method: "POST", url: `/v1/hrms/dpc/cases/${caseId}/promotion-orders`, headers: hdr(MAKER), payload: { orderRef: "MHA/DPC/2026-27/11", effectiveDate: "2026-12-31" } });
    expect(early.statusCode).toBe(409);
    const m = await app.inject({ method: "POST", url: `/v1/hrms/dpc/cases/${caseId}/meeting`, headers: hdr(MAKER), payload: {
      meetingDate: "2026-12-20", venue: "Committee Room 2, North Block", chairperson: "Shri R. K. Malhotra, Joint Secretary (Admin)",
      members: ["Smt. Sunita Rao, Director (Establishment)", "Shri P. Venkataraman, Deputy Secretary"], minutes: "The Committee considered the record of all eligible officers and recommended two officers as fit against two vacancies." } });
    expect(m.statusCode).toBe(202); await drain();
    const d = await get(`/v1/hrms/dpc/cases/${caseId}`);
    expect(d.case).toMatchObject({ status: "held", meetingDate: "2026-12-20", chairperson: expect.stringContaining("Malhotra") });
    expect(d.case.minutes).toContain("two vacancies");
  });

  it("promotion order: maker-checker, then the grade and seniority change", async () => {
    const prop = await app.inject({ method: "POST", url: `/v1/hrms/dpc/cases/${caseId}/promotion-orders`, headers: hdr(MAKER), payload: { orderRef: "MHA/DPC/2026-27/11", effectiveDate: "2026-12-31" } });
    expect(prop.statusCode).toBe(202); await drain();
    const d = await get(`/v1/hrms/dpc/cases/${caseId}`);
    expect(d.case.status).toBe("orders_proposed");
    expect(d.orders.map((o: { panelPosition: number }) => o.panelPosition)).toEqual([1, 2]);
    const order = d.orders[0] as { id: string; employeeId: string };

    const self = await app.inject({ method: "POST", url: `/v1/hrms/dpc/promotion-orders/${order.id}/decide`, headers: hdr(MAKER), payload: { decision: "approve" } });
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("MAKER_CHECKER");
    // forced past the route, the consumer refuses too: nothing changes
    await queue.publish(COMMANDS.dpcDecideOrder, { messageId: randomUUID(), type: COMMANDS.dpcDecideOrder, tenantId: TENANT, actorId: MAKER, correlationId: randomUUID(), schemaVersion: "1.0", payload: { id: order.id, decision: "approve", note: null } });
    await drain();
    const still = await runWithTenant(TENANT, () => db.transaction(async (tx) => (await tx.select().from(hrmsDpcPromotionOrders).where(eq(hrmsDpcPromotionOrders.id, order.id)))[0]!));
    expect(still.status).toBe("proposed");
    expect(await desigOf("meena")).toBe(asoId);

    // self-interest: Suresh's own login (an HR admin) cannot decide Suresh's promotion order
    const SUBJECT = randomUUID();
    await runWithTenant(TENANT, () => db.transaction(async (tx) => { await tx.update(hrmsEmployees).set({ userRef: SUBJECT }).where(and(eq(hrmsEmployees.tenantId, TENANT), eq(hrmsEmployees.id, ids.suresh!))); }));
    const ownOrder = d.orders[1] as { id: string };
    const subj = await app.inject({ method: "POST", url: `/v1/hrms/dpc/promotion-orders/${ownOrder.id}/decide`, headers: hdr(SUBJECT), payload: { decision: "approve" } });
    expect(subj.statusCode).toBe(403);
    expect(subj.json().code).toBe("SELF_INTEREST");
    await queue.publish(COMMANDS.dpcDecideOrder, { messageId: randomUUID(), type: COMMANDS.dpcDecideOrder, tenantId: TENANT, actorId: SUBJECT, correlationId: randomUUID(), schemaVersion: "1.0", payload: { id: ownOrder.id, decision: "approve", note: null } });
    await drain();
    expect(await desigOf("suresh")).toBe(asoId);

    const ok = await app.inject({ method: "POST", url: `/v1/hrms/dpc/promotion-orders/${order.id}/decide`, headers: hdr(CHECKER), payload: { decision: "approve", note: "Approved by the Appointing Authority" } });
    expect(ok.statusCode).toBe(202); await drain();
    expect(await desigOf("meena")).toBe(soId);
    expect(await desigOf("suresh")).toBe(asoId); // second order still pending
    const second = d.orders[1] as { id: string };
    const rej = await app.inject({ method: "POST", url: `/v1/hrms/dpc/promotion-orders/${second.id}/decide`, headers: hdr(CHECKER), payload: { decision: "reject", note: "Vigilance case registered after the meeting" } });
    expect(rej.statusCode).toBe(202); await drain();
    expect(await desigOf("suresh")).toBe(asoId);
    const after = await get(`/v1/hrms/dpc/cases/${caseId}`);
    expect(after.case.status).toBe("closed");
    expect(after.orders.map((o: { status: string }) => o.status)).toEqual(["approved", "rejected"]);
    const again = await app.inject({ method: "POST", url: `/v1/hrms/dpc/promotion-orders/${order.id}/decide`, headers: hdr(CHECKER), payload: { decision: "approve" } });
    expect(again.statusCode).toBe(409);
  });

  it("the promoted officer ranks in the new grade from the promotion date, behind longer-serving Section Officers", async () => {
    const gen = await app.inject({ method: "POST", url: "/v1/hrms/seniority/cadre-lists", headers: hdr(MAKER), payload: { designationId: soId, asOf: "2027-01-01" } });
    expect(gen.statusCode).toBe(202); await drain();
    const lists = (await get(`/v1/hrms/seniority/cadre-lists?designationId=${soId}`)).data as { id: string }[];
    const l = await get(`/v1/hrms/seniority/cadre-lists/${lists[0]!.id}`);
    expect(l.entries.map((e: { employeeNo: string; dateInGrade: string }) => [e.employeeNo, e.dateInGrade])).toEqual([["MHA-1990", "2012-03-01"], ["MHA-2101", "2026-12-31"]]);
    expect(firstListId).not.toBe("");
  });
});
