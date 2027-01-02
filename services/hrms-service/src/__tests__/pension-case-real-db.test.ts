/**
 * Pension case end to end, real Postgres, no mocks (migration 0276).
 *
 *  - a superannuation case computes pension, commutation (restored after 15 years), DCRG (the existing gratuity
 *    rules) and EL encashment (capped by the tenant's effective-dated EL policy) in bigint paise;
 *  - sanction is maker-checker: the officer who opened/proposed it cannot sanction (403 at the route, and a
 *    committed "denied" audit when the command is forced past it); a different officer sanctions, and the PPO
 *    is issued in the same transaction;
 *  - a pay-commission revision (fitment factor) is itself maker-checker and updates case + PPO;
 *  - voluntary retirement applies the 20-year gate and the 5-year weightage; premature needs 10 years;
 *  - family pension is enhanced then normal.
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
import { registerPensionConsumers } from "../modules/pension/consumer.js";
import { hrmsPensionCases, hrmsPensionPpo } from "../modules/pension/case-schema.js";
import { hrmsEmployees, hrmsDepartments, hrmsDesignations } from "../modules/employee/schema.js";
import type { FastifyInstance } from "fastify";
import type { MemoryQueue } from "@civitasone/queue";

registerPensionConsumers(queue);
const drain = async (): Promise<void> => { await (queue as unknown as MemoryQueue).drain(); };

const TENANT = randomUUID();
const MAKER = randomUUID();     // hr_admin: may propose and (in principle) decide -> proves the maker-checker rule, not a role gap
const CHECKER = randomUUID();   // finance_officer
const SECRET = process.env.JWT_SECRET ?? "test_secret_for_civitasone_32chr";
const deptId = randomUUID();
const desigId = randomUUID();
let app: FastifyInstance;

const hdr = (sub: string, role: string) => ({
  authorization: `Bearer ${signToken({ sub, tid: TENANT, roles: [role], sid: "s-pen" }, SECRET)}`,
  "content-type": "application/json",
});
const maker = () => hdr(MAKER, "hr_admin");
const checker = () => hdr(CHECKER, "finance_officer");

async function seedEmployee(no: string, name: string, over: Partial<typeof hrmsEmployees.$inferInsert>): Promise<string> {
  const id = randomUUID();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsEmployees).values({
      id, tenantId: TENANT, employeeNo: no, fullName: name, departmentId: deptId, designationId: desigId,
      dateOfJoining: "1994-07-01", status: "confirmed", employeeType: "permanent", pensionScheme: "GPF",
      createdBy: MAKER, updatedBy: MAKER, ...over,
    });
  }));
  return id;
}

const caseRow = (id: string) => runWithTenant(TENANT, () => db.transaction(async (tx) =>
  (await tx.select().from(hrmsPensionCases).where(and(eq(hrmsPensionCases.tenantId, TENANT), eq(hrmsPensionCases.id, id))))[0]));

async function openCase(body: Record<string, unknown>): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/v1/hrms/pension-cases", headers: maker(), payload: body });
  expect(res.statusCode).toBe(202);
  await drain();
  return res.json().id as string;
}

let sunitaId: string; let caseId: string;

beforeAll(async () => {
  app = await buildApp();
  await runWithTenant(TENANT, () => db.transaction(async (tx) => {
    await tx.insert(hrmsDepartments).values({ id: deptId, tenantId: TENANT, code: "PEN1", name: "Ministry of Finance (Revenue)", createdBy: MAKER, updatedBy: MAKER });
    await tx.insert(hrmsDesignations).values({ id: desigId, tenantId: TENANT, code: "PENS1", name: "Assistant Section Officer (Group B Ministerial)", payGrade: "Level 10", createdBy: MAKER, updatedBy: MAKER });
  }));
  // Basic Rs 92,000 (Pay Level 10), DoB 15-Aug-1966 -> superannuation 31-Aug-2026
  sunitaId = await seedEmployee("MOF-0187", "Ramesh Chandra Tiwari", { dateOfBirth: "1966-08-15", basicMinor: 9_200_000n });
});

describe("pension case: superannuation with commutation and sanction", () => {
  it("computes pension, commutation, DCRG and EL encashment in paise", async () => {
    caseId = await openCase({ employeeId: sunitaId, retirementType: "superannuation", retirementDate: "2026-08-31", daRatePct: 50, commutePct: 40, elBalanceDays: 240 });
    const row = await caseRow(caseId);
    expect(row).toMatchObject({ status: "computed", eligible: true, qualifyingHalfYears: 64, retirementType: "superannuation" });
    // avg emoluments = 92,000 x 1.5 = 1,38,000; pension = 50% = Rs 69,000 = 6,900,000 paise
    expect(row!.avgEmolumentsMinor).toBe(13_800_000n);
    expect(row!.monthlyPensionMinor).toBe(6_900_000n);
    // 40% commuted = 2,760,000/month; age next birthday 61 -> factor 8.194 -> 2,760,000 x 12 x 8.194
    expect(row!.commutedMonthlyMinor).toBe(2_760_000n);
    expect(row!.commutedValueMinor).toBe(271_385_280n);
    expect(row!.residualPensionMinor).toBe(4_140_000n);
    expect(row!.commutationRestoreOn).toBe("2041-08-31"); // retirement + 15 years
    // DCRG (existing gratuity rules): 1/4 x (basic+DA) x 64 half-years = 220,800,000 paise, under both caps
    expect(row!.dcrgMinor).toBe(220_800_000n);
    // EL: (basic+DA)/30 x min(240, 300-day policy ceiling)
    expect(row!.elEncashmentMinor).toBe(110_400_000n);
    expect(row!.familyPensionNormalMinor).toBe(2_760_000n); // 30% of last basic
    expect(row!.familyPensionEnhancedMinor).toBe(4_600_000n); // 50%

    const dup = await app.inject({ method: "POST", url: "/v1/hrms/pension-cases", headers: maker(), payload: { employeeId: sunitaId, retirementType: "superannuation", retirementDate: "2026-08-31" } });
    expect(dup.statusCode).toBe(409);
  });

  it("reduces the payable pension until the 15-year restoration date, then restores it", async () => {
    const at = async (asOf: string) => (await app.inject({ method: "GET", url: `/v1/hrms/pension-cases/${caseId}?asOf=${asOf}`, headers: maker() })).json().payable;
    expect(await at("2026-09-01")).toMatchObject({ phase: "reduced", monthlyMinor: "4140000" });
    expect(await at("2041-08-30")).toMatchObject({ phase: "reduced", monthlyMinor: "4140000" });
    expect(await at("2041-08-31")).toMatchObject({ phase: "restored", monthlyMinor: "6900000" });
  });

  it("enforces maker-checker on sanction and issues the PPO on approval", async () => {
    const prop = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${caseId}/propose-sanction`, headers: maker(), payload: {} });
    expect(prop.statusCode).toBe(202);
    await drain();
    expect(await caseRow(caseId)).toMatchObject({ status: "pending_sanction", proposedBy: MAKER });

    // the proposer (who also holds a checker role) is refused at the route ...
    const self = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${caseId}/sanction`, headers: maker(), payload: { decision: "approve" } });
    expect(self.statusCode).toBe(403);
    expect(self.json().code).toBe("MAKER_CHECKER");
    // ... and the command forced past the route is refused by the consumer (still pending, nothing issued)
    await queue.publish(COMMANDS.pensionApprove, {
      messageId: randomUUID(), type: COMMANDS.pensionApprove, tenantId: TENANT, actorId: MAKER, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id: caseId, decision: "approve", note: null },
    });
    await drain();
    expect((await caseRow(caseId))!.status).toBe("pending_sanction");
    expect((await runWithTenant(TENANT, () => db.transaction((tx) => tx.select().from(hrmsPensionPpo).where(eq(hrmsPensionPpo.caseId, caseId))))).length).toBe(0);

    const ok = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${caseId}/sanction`, headers: checker(), payload: { decision: "approve", note: "Sanctioned vide order 12/Pen/2026" } });
    expect(ok.statusCode).toBe(202);
    await drain();
    const row = await caseRow(caseId);
    expect(row).toMatchObject({ status: "sanctioned", sanctionedBy: CHECKER, proposedBy: MAKER, ppoNumber: "PPO/2027/000001" });
    const detail = (await app.inject({ method: "GET", url: `/v1/hrms/pension-cases/${caseId}`, headers: checker() })).json();
    expect(detail.ppo).toMatchObject({ ppoNumber: "PPO/2027/000001", revisionNo: 0 });
    expect(detail.ppo.snapshot).toMatchObject({ monthlyPensionMinor: "6900000", dcrgMinor: "220800000" });
    const again = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${caseId}/sanction`, headers: checker(), payload: { decision: "approve" } });
    expect(again.statusCode).toBe(409); // already sanctioned
  });

  it("revises a sanctioned pension on a pay-commission event with maker-checker", async () => {
    const body = { eventCode: "8th_cpc", effectiveFrom: "2027-01-01", fitmentFactorBps: 25700, reason: "8th CPC fitment factor 2.57 notified by DoP&PW" };
    const prop = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${caseId}/revisions`, headers: maker(), payload: body });
    expect(prop.statusCode).toBe(202);
    await drain();
    const revId = prop.json().id as string;
    const self = await app.inject({ method: "POST", url: `/v1/hrms/pension-revisions/${revId}/decide`, headers: hdr(MAKER, "hr_admin"), payload: { decision: "approve" } });
    expect(self.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: `/v1/hrms/pension-revisions/${revId}/decide`, headers: checker(), payload: { decision: "approve" } });
    expect(ok.statusCode).toBe(202);
    await drain();
    const row = await caseRow(caseId);
    expect(row!.monthlyPensionMinor).toBe(17_733_000n);   // 6,900,000 x 2.57
    expect(row!.residualPensionMinor).toBe(10_639_800n);  // 4,140,000 x 2.57
    expect(row!.commutedMonthlyMinor).toBe(7_093_200n);
    const detail = (await app.inject({ method: "GET", url: `/v1/hrms/pension-cases/${caseId}`, headers: checker() })).json();
    expect(detail.ppo.revisionNo).toBe(1);
    expect(detail.ppo.snapshot.revisions[0]).toMatchObject({ eventCode: "8TH_CPC", revisedMonthlyMinor: "17733000" });
  });
});

describe("pension case: voluntary, premature and family pension", () => {
  it("voluntary retirement: 20-year gate, 5-year weightage, proportionate pension", async () => {
    // DoJ 1-Jan-2000, DoB 10-Mar-1975 (superannuation 31-Mar-2035), retires 29-Feb-2024 with 24.2 years -> 48 half-years + 10 weightage
    const emp = await seedEmployee("MOF-0231", "Kavita Rao", { dateOfJoining: "2000-01-01", dateOfBirth: "1975-03-10", basicMinor: 6_600_000n });
    const id = await openCase({ employeeId: emp, retirementType: "voluntary", retirementDate: "2024-02-29", daRatePct: 50, commutePct: 0 });
    const row = await caseRow(id);
    expect(row).toMatchObject({ eligible: true, qualifyingHalfYears: 48, weightageHalfYears: 10, retirementType: "voluntary" });
    // avg 99,000 x 58/66 = 87,000; pension = 50% = 43,500 = 4,350,000 paise
    expect(row!.monthlyPensionMinor).toBe(4_350_000n);
    expect(row!.commutedValueMinor).toBe(0n);
    expect(row!.dcrgMinor).toBe(48n * 9_900_000n / 4n); // gratuity on actual service, no weightage
  });

  it("voluntary below 20 years and premature below 10 years are not eligible and cannot be proposed", async () => {
    const emp = await seedEmployee("MOF-0310", "Anil Kumar Mishra", { dateOfJoining: "2012-04-01", dateOfBirth: "1985-01-20", basicMinor: 5_000_000n });
    const id = await openCase({ employeeId: emp, retirementType: "voluntary", retirementDate: "2026-12-31" });
    expect(await caseRow(id)).toMatchObject({ eligible: false, status: "computed", monthlyPensionMinor: 0n, dcrgMinor: 0n });
    const prop = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${id}/propose-sanction`, headers: maker(), payload: {} });
    expect(prop.statusCode).toBe(422);
    const emp2 = await seedEmployee("MOF-0312", "Deepa Nair", { dateOfJoining: "2019-04-01", dateOfBirth: "1990-01-20", basicMinor: 5_000_000n });
    const id2 = await openCase({ employeeId: emp2, retirementType: "premature", retirementDate: "2026-12-31" });
    expect(await caseRow(id2)).toMatchObject({ eligible: false });
  });

  it("family pension: enhanced 50% then normal 30%, sanctioned by a different officer", async () => {
    const emp = await seedEmployee("MOF-0144", "Mohan Lal Gupta", { dateOfJoining: "1998-02-01", dateOfBirth: "1970-05-05", basicMinor: 7_800_000n });
    const prop = await app.inject({ method: "POST", url: "/v1/hrms/family-pension-awards", headers: maker(), payload: { employeeId: emp, beneficiaryName: "Savita Gupta", relationship: "spouse", deathDate: "2026-12-15" } });
    expect(prop.statusCode).toBe(202);
    await drain();
    const id = prop.json().id as string;
    const self = await app.inject({ method: "POST", url: `/v1/hrms/family-pension-awards/${id}/decide`, headers: maker(), payload: { decision: "approve" } });
    expect(self.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: `/v1/hrms/family-pension-awards/${id}/decide`, headers: checker(), payload: { decision: "approve" } });
    expect(ok.statusCode).toBe(202);
    await drain();
    const list = (await app.inject({ method: "GET", url: `/v1/hrms/family-pension-awards?employeeId=${emp}`, headers: checker() })).json().data;
    expect(list[0]).toMatchObject({ status: "sanctioned", enhancedUntil: "2033-12-15", enhancedMonthlyMinor: "3900000", normalMonthlyMinor: "2340000" });
    expect(list[0].current).toMatchObject({ phase: "enhanced", monthlyMinor: "3900000" });
  });
});

describe("pension case: self-interest", () => {
  it("the pensioner's own login cannot sanction their pension, even with a checker role", async () => {
    const SELF = randomUUID();
    const emp = await seedEmployee("MOF-0420", "Harpreet Kaur Gill", { dateOfJoining: "1996-04-01", dateOfBirth: "1966-11-20", basicMinor: 8_100_000n, userRef: SELF });
    const id = await openCase({ employeeId: emp, retirementType: "superannuation", retirementDate: "2026-11-30", daRatePct: 50 });
    const prop = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${id}/propose-sanction`, headers: maker(), payload: {} });
    expect(prop.statusCode).toBe(202);
    await drain();
    const own = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${id}/sanction`, headers: hdr(SELF, "finance_officer"), payload: { decision: "approve" } });
    expect(own.statusCode).toBe(403);
    expect(own.json().code).toBe("SELF_INTEREST");
    await queue.publish(COMMANDS.pensionApprove, {
      messageId: randomUUID(), type: COMMANDS.pensionApprove, tenantId: TENANT, actorId: SELF, correlationId: randomUUID(), schemaVersion: "1.0",
      payload: { id, decision: "approve", note: null },
    });
    await drain();
    expect((await caseRow(id))!.status).toBe("pending_sanction");
    const ok = await app.inject({ method: "POST", url: `/v1/hrms/pension-cases/${id}/sanction`, headers: checker(), payload: { decision: "approve" } });
    expect(ok.statusCode).toBe(202);
    await drain();
    expect((await caseRow(id))!.status).toBe("sanctioned");
  });
});
