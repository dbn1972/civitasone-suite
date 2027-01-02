/**
 * Pension cases -- the end-to-end retirement flow on top of the pension engine.
 *
 *  POST /v1/hrms/pension-cases                       open + compute a case (superannuation | voluntary | premature)
 *  POST /v1/hrms/pension-cases/:id/recalculate       recompute before it is put forward for sanction
 *  POST /v1/hrms/pension-cases/:id/propose-sanction  maker: put the computed case forward
 *  POST /v1/hrms/pension-cases/:id/sanction          checker: approve (issues the PPO) or return; never the maker
 *  GET  /v1/hrms/pension-cases[?employeeId&status]   list
 *  GET  /v1/hrms/pension-cases/:id[?asOf=]           detail + payable on a date (reduced until restoration) + PPO + revisions
 *  POST /v1/hrms/pension-cases/:id/revisions         maker: revise on a pay-commission event (fitment factor)
 *  POST /v1/hrms/pension-revisions/:id/decide        checker
 *  POST /v1/hrms/family-pension-awards               maker: family pension after a death
 *  POST /v1/hrms/family-pension-awards/:id/decide    checker
 *  GET  /v1/hrms/family-pension-awards[?employeeId]  list, with the phase (enhanced|normal) on today's date
 *
 * Writes answer 202 and are applied by consumer.ts. The routes pre-check what they can so a doomed request
 * answers 4xx, not a false 202. Money is paise; bigint travels as a decimal string.
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { eq, and } from "drizzle-orm";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { istToday } from "@civitasone/schemas/validators";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { actorIsSubject } from "../../shared/subject-guard.js";
import { hrmsEmployees } from "../employee/schema.js";
import * as serviceBookRepo from "../service-book/repo.js";
import { resolveVersionAsOf } from "../leave/policy-version-repo.js";
import { summariseNonQualifying } from "./engine.js";
import { pensionPayableOn, familyPensionOn, type RetirementType } from "./case-engine.js";
import * as repo from "./case-repo.js";
import * as cmd from "./case-commands.js";
import { openCaseBody, recalcCaseBody, decideBody, revisionBody, familyAwardBody, caseIdParam, caseListQuery, payableQuery, type OpenCaseBody } from "./case-validators.js";

const MAKER_ROLES = ["hr_admin", "hr_officer", "super_admin"];
const CHECKER_ROLES = ["hr_admin", "super_admin", "finance_officer"];
const READ_ROLES = ["hr_admin", "hr_officer", "super_admin", "finance_officer", "payroll_admin"];

async function buildInput(ctx: { tenantId: string }, id: string, employeeId: string, b: Omit<OpenCaseBody, "employeeId">): Promise<cmd.CaseInputPayload> {
  const [emp] = await scopedRead((tx) => tx.select().from(hrmsEmployees).where(and(eq(hrmsEmployees.id, employeeId), eq(hrmsEmployees.tenantId, ctx.tenantId))).limit(1));
  if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
  const sb = await serviceBookRepo.listServiceBookEntries(ctx.tenantId, employeeId);
  const nonQualifying = summariseNonQualifying(sb.map((e) => ({ entryType: e.entryType, effectiveDate: e.effectiveDate, description: e.description })));
  // The EL encashment ceiling is the tenant's effective-dated EL policy on the RETIREMENT date, not a constant.
  const el = await resolveVersionAsOf(ctx.tenantId, "EL", b.retirementDate);
  const elCap = el.encashmentRule === "on_retirement" || el.encashmentRule === "any" ? el.encashmentMaxDays : 0;
  const p: cmd.CaseInputPayload = {
    id, employeeId, retirementType: b.retirementType as RetirementType, pensionScheme: emp.pensionScheme, retirementDate: b.retirementDate,
    dateOfJoining: String(emp.dateOfJoining), dateOfBirth: emp.dateOfBirth ? String(emp.dateOfBirth) : null,
    lastBasicMinor: emp.basicMinor.toString(), daRatePct: b.daRatePct, commutePct: b.commutePct, nonQualifyingDays: nonQualifying.totalDays,
    elBalanceDays: b.elBalanceDays, elEncashmentCapDays: elCap,
  };
  if (b.ageNextBirthday !== undefined) p.ageNextBirthday = b.ageNextBirthday;
  if (b.avgEmolumentsMinor !== undefined) p.avgEmolumentsMinor = String(b.avgEmolumentsMinor);
  return p;
}

export async function pensionCaseRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/hrms/pension-cases", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, MAKER_ROLES);
    const body = openCaseBody.parse(req.body);
    const existing = await scopedRead((tx) => repo.findCaseByEmployee(tx, ctx.tenantId, body.employeeId));
    if (existing) throw new HttpError(409, "PENSION_CASE_EXISTS", `a pension case already exists for this employee (${existing.id}, ${existing.status})`);
    const { employeeId, ...rest } = body;
    const payload = await buildInput(ctx, randomUUID(), employeeId, rest);
    return sendAccepted(reply, acceptedResponseSchema, await cmd.openPensionCase(ctx, payload));
  });

  app.post("/v1/hrms/pension-cases/:id/recalculate", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, MAKER_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = recalcCaseBody.parse(req.body ?? {});
    const row = await scopedRead((tx) => repo.findCase(tx, ctx.tenantId, id));
    if (!row) throw new HttpError(404, "NOT_FOUND", "pension case not found");
    if (row.status !== "computed" && row.status !== "returned") throw new HttpError(409, "CASE_LOCKED", `a case that is ${row.status} cannot be recalculated`);
    const merged = {
      retirementType: body.retirementType ?? (row.retirementType as RetirementType), retirementDate: body.retirementDate ?? String(row.retirementDate),
      daRatePct: body.daRatePct ?? Number(row.daRatePct), commutePct: body.commutePct ?? Number(row.commutePct),
      elBalanceDays: body.elBalanceDays ?? row.elBalanceDays, ageNextBirthday: body.ageNextBirthday, avgEmolumentsMinor: body.avgEmolumentsMinor,
    } as Omit<OpenCaseBody, "employeeId">;
    const payload = await buildInput(ctx, id, row.employeeId, merged);
    return sendAccepted(reply, acceptedResponseSchema, await cmd.recalculatePensionCase(ctx, payload));
  });

  app.post("/v1/hrms/pension-cases/:id/propose-sanction", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, MAKER_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const row = await scopedRead((tx) => repo.findCase(tx, ctx.tenantId, id));
    if (!row) throw new HttpError(404, "NOT_FOUND", "pension case not found");
    if (!row.eligible) throw new HttpError(422, "NOT_ELIGIBLE", row.ineligibleReason ?? "no pension is payable on this case");
    if (row.status !== "computed" && row.status !== "returned") throw new HttpError(409, "CASE_LOCKED", `a case that is ${row.status} cannot be proposed`);
    return sendAccepted(reply, acceptedResponseSchema, await cmd.proposePensionSanction(ctx, id));
  });

  app.post("/v1/hrms/pension-cases/:id/sanction", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CHECKER_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = decideBody.parse(req.body);
    const row = await scopedRead((tx) => repo.findCase(tx, ctx.tenantId, id));
    if (!row) throw new HttpError(404, "NOT_FOUND", "pension case not found");
    if (row.status !== "pending_sanction") throw new HttpError(409, "NOT_PENDING", `this case is ${row.status}, not awaiting sanction`);
    if (row.proposedBy === ctx.actorId || row.createdBy === ctx.actorId) {
      throw new HttpError(403, "MAKER_CHECKER", "the officer who opened or proposed a pension case cannot sanction it");
    }
    if (await scopedRead((tx) => actorIsSubject(tx, ctx.tenantId, row.employeeId, ctx.actorId))) throw new HttpError(403, "SELF_INTEREST", "the officer the pension is for cannot sanction it");
    return sendAccepted(reply, acceptedResponseSchema, await cmd.decidePensionSanction(ctx, { id, ...body }));
  });

  app.get("/v1/hrms/pension-cases", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = caseListQuery.parse(req.query);
    const rows = await scopedRead((tx) => repo.listCases(tx, ctx.tenantId, q));
    return reply.send({ data: repo.jsonSafe(rows) });
  });

  app.get("/v1/hrms/pension-cases/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const q = payableQuery.parse(req.query);
    const asOf = q.asOf ?? istToday();
    const out = await scopedRead(async (tx) => {
      const row = await repo.findCase(tx, ctx.tenantId, id);
      if (!row) return null;
      return { row, ppo: await repo.findPpo(tx, ctx.tenantId, id), revisions: await repo.listRevisions(tx, ctx.tenantId, id) };
    });
    if (!out) throw new HttpError(404, "NOT_FOUND", "pension case not found");
    req.log.info({ event: "pension.case.read", caseId: id, actorId: ctx.actorId, tenantId: ctx.tenantId }, "pension case read");
    const payable = out.row.commutationRestoreOn
      ? pensionPayableOn({ monthlyPensionMinor: out.row.monthlyPensionMinor, residualPensionMinor: out.row.residualPensionMinor, commutedValueMinor: out.row.commutedValueMinor, commutationRestoreOn: String(out.row.commutationRestoreOn) }, asOf)
      : null;
    return reply.send(repo.jsonSafe({ case: out.row, payable: payable ? { asOf, ...payable } : null, ppo: out.ppo, revisions: out.revisions }));
  });

  app.post("/v1/hrms/pension-cases/:id/revisions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, MAKER_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = revisionBody.parse(req.body);
    const row = await scopedRead((tx) => repo.findCase(tx, ctx.tenantId, id));
    if (!row) throw new HttpError(404, "NOT_FOUND", "pension case not found");
    if (row.status !== "sanctioned") throw new HttpError(409, "NOT_SANCTIONED", "only a sanctioned pension can be revised");
    if (body.effectiveFrom < String(row.retirementDate)) throw new HttpError(422, "EFFECTIVE_BEFORE_RETIREMENT", "a revision cannot take effect before the retirement date");
    return sendAccepted(reply, acceptedResponseSchema, await cmd.proposePensionRevision(ctx, { id: randomUUID(), caseId: id, ...body }));
  });

  app.post("/v1/hrms/pension-revisions/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CHECKER_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = decideBody.parse(req.body);
    const rev = await scopedRead((tx) => repo.findRevision(tx, ctx.tenantId, id));
    if (!rev) throw new HttpError(404, "NOT_FOUND", "pension revision not found");
    if (rev.status !== "pending") throw new HttpError(409, "ALREADY_DECIDED", `this revision is already ${rev.status}`);
    if (rev.proposedBy === ctx.actorId) throw new HttpError(403, "MAKER_CHECKER", "the officer who proposed a revision cannot decide it");
    const revCase = await scopedRead((tx) => repo.findCase(tx, ctx.tenantId, rev.caseId));
    if (revCase && (await scopedRead((tx) => actorIsSubject(tx, ctx.tenantId, revCase.employeeId, ctx.actorId)))) throw new HttpError(403, "SELF_INTEREST", "the pensioner cannot decide a revision of their own pension");
    return sendAccepted(reply, acceptedResponseSchema, await cmd.decidePensionRevision(ctx, { id, ...body }));
  });

  app.post("/v1/hrms/family-pension-awards", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, MAKER_ROLES);
    const body = familyAwardBody.parse(req.body);
    const { emp, existing, kase } = await scopedRead(async (tx) => {
      const [emp] = await tx.select().from(hrmsEmployees).where(and(eq(hrmsEmployees.id, body.employeeId), eq(hrmsEmployees.tenantId, ctx.tenantId))).limit(1);
      const awards = await repo.listFamilyAwards(tx, ctx.tenantId, body.employeeId);
      return { emp, existing: awards.find((a) => a.status !== "rejected") ?? null, kase: await repo.findCaseByEmployee(tx, ctx.tenantId, body.employeeId) };
    });
    if (!emp) throw new HttpError(404, "NOT_FOUND", "employee not found");
    if (existing) throw new HttpError(409, "FAMILY_AWARD_EXISTS", `a family pension award already exists for this employee (${existing.id}, ${existing.status})`);
    // Family pension is on the last basic pay; an employee who retired is measured on the sanctioned case's last basic.
    const lastBasic = kase?.lastBasicMinor ?? emp.basicMinor;
    const payload: cmd.FamilyProposePayload = {
      id: randomUUID(), employeeId: body.employeeId, caseId: kase?.id ?? null, beneficiaryName: body.beneficiaryName, relationship: body.relationship,
      deathDate: body.deathDate, deceasedDob: emp.dateOfBirth ? String(emp.dateOfBirth) : null, lastBasicMinor: lastBasic.toString(),
    };
    return sendAccepted(reply, acceptedResponseSchema, await cmd.proposeFamilyAward(ctx, payload));
  });

  app.post("/v1/hrms/family-pension-awards/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CHECKER_ROLES);
    const { id } = caseIdParam.parse(req.params);
    const body = decideBody.parse(req.body);
    const row = await scopedRead((tx) => repo.findFamilyAward(tx, ctx.tenantId, id));
    if (!row) throw new HttpError(404, "NOT_FOUND", "family pension award not found");
    if (row.status !== "pending") throw new HttpError(409, "ALREADY_DECIDED", `this award is already ${row.status}`);
    if (row.proposedBy === ctx.actorId) throw new HttpError(403, "MAKER_CHECKER", "the officer who proposed a family pension award cannot sanction it");
    if (await scopedRead((tx) => actorIsSubject(tx, ctx.tenantId, row.employeeId, ctx.actorId))) throw new HttpError(403, "SELF_INTEREST", "the deceased officer's own login cannot sanction the family pension");
    return sendAccepted(reply, acceptedResponseSchema, await cmd.decideFamilyAward(ctx, { id, ...body }));
  });

  app.get("/v1/hrms/family-pension-awards", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = caseListQuery.pick({ employeeId: true }).parse(req.query);
    const rows = await scopedRead((tx) => repo.listFamilyAwards(tx, ctx.tenantId, q.employeeId));
    const today = istToday();
    return reply.send(repo.jsonSafe({
      data: rows.map((r) => ({ ...r, current: familyPensionOn({ deathDate: String(r.deathDate), deceasedDob: r.deceasedDob ? String(r.deceasedDob) : null, lastBasicMinor: r.lastBasicMinor }, today) })),
    }));
  });
}
