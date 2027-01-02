/**
 *  POST /v1/hrms/seniority/cadre-lists               rank a cadre/grade as of a date -> new VERSION of that scope
 *  GET  /v1/hrms/seniority/cadre-lists[?designationId] version summaries
 *  GET  /v1/hrms/seniority/cadre-lists/:id           the ranked entries with the tie-break trace
 *  POST /v1/hrms/dpc/cases                           open a DPC: generate the list + screen eligibility
 *  GET  /v1/hrms/dpc/cases[?status]                  list;   GET /v1/hrms/dpc/cases/:id  candidates + orders
 *  POST /v1/hrms/dpc/cases/:id/panel                 fit / unfit / deferred per eligible officer
 *  POST /v1/hrms/dpc/cases/:id/meeting               meeting record + minutes
 *  POST /v1/hrms/dpc/cases/:id/promotion-orders      maker: proposes an order for every empanelled officer
 *  POST /v1/hrms/dpc/promotion-orders/:id/decide     checker (never the proposer)
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { RequestContext } from "@civitasone/types";
import { z } from "zod";
import { and, eq, desc, asc } from "drizzle-orm";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { istToday } from "@civitasone/schemas/validators";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { actorIsSubject } from "../../shared/subject-guard.js";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { hrmsSeniorityLists, hrmsSeniorityListEntries } from "./schema.js";
import { hrmsDpcCases, hrmsDpcCandidates, hrmsDpcPromotionOrders } from "./dpc-schema.js";

const MAKER_ROLES = ["hr_admin", "hr_officer", "super_admin"];
const CHECKER_ROLES = ["hr_admin", "super_admin"];
const READ_ROLES = ["hr_admin", "hr_officer", "super_admin"];
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const idParam = z.object({ id: z.string().uuid() });

// OWNER DECISIONS, surfaced as request fields with these defaults: 5 years APAR window, benchmark grade 7 ("Very Good"
// on the 1..10 SPARROW scale, per DoPT's "Very Good" benchmark for promotion to Group B/A), 3 years feeder service.
const screenBody = z.object({
  vacancyYear: z.string().regex(/^\d{4}-\d{2}$/), departmentId: z.string().uuid().optional(), feederDesignationId: z.string().uuid(), targetDesignationId: z.string().uuid(),
  asOf: iso.optional(), vacancies: z.number().int().min(1).max(500), minQualifyingYears: z.number().min(0).max(40).default(3),
  aparBenchmarkGrade: z.number().min(1).max(10).default(7), aparYears: z.number().int().min(1).max(10).default(5), remarks: z.string().max(1000).optional(),
});
const cadreBody = z.object({ designationId: z.string().uuid(), departmentId: z.string().uuid().optional(), asOf: iso.optional() });
const panelBody = z.object({ recommendations: z.array(z.object({ employeeId: z.string().uuid(), recommendation: z.enum(["fit", "unfit", "deferred"]), remarks: z.string().max(1000).optional() })).min(1).max(1000) });
const meetingBody = z.object({ meetingDate: iso, venue: z.string().max(200).optional(), chairperson: z.string().min(2).max(200), members: z.array(z.string().min(2).max(200)).min(1).max(20), minutes: z.string().min(10).max(20000) });
const orderBody = z.object({ orderRef: z.string().min(3).max(100), effectiveDate: iso });
const decideBody = z.object({ decision: z.enum(["approve", "reject"]), note: z.string().max(1000).optional() });

async function publish(ctx: RequestContext, topic: string, id: string, payload: object) {
  await queue.publish(topic, { messageId: randomUUID(), type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0", payload });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export async function dpcRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/hrms/seniority/cadre-lists", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, MAKER_ROLES);
    const b = cadreBody.parse(req.body);
    const id = randomUUID();
    return sendAccepted(reply, acceptedResponseSchema, await publish(ctx, COMMANDS.seniorityGenerateCadre, id, { id, designationId: b.designationId, departmentId: b.departmentId ?? null, asOf: b.asOf ?? istToday() }));
  });

  app.get("/v1/hrms/seniority/cadre-lists", async (req) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const q = z.object({ designationId: z.string().uuid().optional() }).parse(req.query);
    const rows = await scopedRead((tx) => tx.select().from(hrmsSeniorityLists).where(q.designationId ? and(eq(hrmsSeniorityLists.tenantId, ctx.tenantId), eq(hrmsSeniorityLists.designationId, q.designationId)) : eq(hrmsSeniorityLists.tenantId, ctx.tenantId)).orderBy(desc(hrmsSeniorityLists.generatedAt)));
    return { data: rows.filter((r) => r.scopeKey).map((r) => ({ id: r.id, designationId: r.designationId, departmentId: r.departmentId, asOf: r.asOf, versionNo: r.versionNo, status: r.status, entryCount: r.entryCount, tieBreakRule: r.tieBreakRule })) };
  });

  app.get("/v1/hrms/seniority/cadre-lists/:id", async (req) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const [list] = await scopedRead((tx) => tx.select().from(hrmsSeniorityLists).where(and(eq(hrmsSeniorityLists.tenantId, ctx.tenantId), eq(hrmsSeniorityLists.id, id))).limit(1));
    if (!list) throw new HttpError(404, "NOT_FOUND", "seniority list not found");
    const entries = await scopedRead((tx) => tx.select().from(hrmsSeniorityListEntries).where(and(eq(hrmsSeniorityListEntries.tenantId, ctx.tenantId), eq(hrmsSeniorityListEntries.seniorityListId, id))).orderBy(asc(hrmsSeniorityListEntries.rank)));
    return { id: list.id, versionNo: list.versionNo, status: list.status, asOf: list.asOf, tieBreakRule: list.tieBreakRule, entries: entries.map((e) => ({ rank: e.rank, employeeId: e.employeeId, employeeNo: e.employeeNo, fullName: e.fullName, dateInGrade: e.dateInGrade, dateOfBirth: e.dateOfBirth, rosterPoint: e.rosterPoint, tieBreakTrace: e.tieBreakTrace })) };
  });

  app.post("/v1/hrms/dpc/cases", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, MAKER_ROLES);
    const b = screenBody.parse(req.body);
    if (b.feederDesignationId === b.targetDesignationId) throw new HttpError(422, "INVALID_GRADES", "the feeder and the target grade must differ");
    const id = randomUUID();
    return sendAccepted(reply, acceptedResponseSchema, await publish(ctx, COMMANDS.dpcScreen, id, {
      id, listId: randomUUID(), vacancyYear: b.vacancyYear, departmentId: b.departmentId ?? null, feederDesignationId: b.feederDesignationId, targetDesignationId: b.targetDesignationId,
      asOf: b.asOf ?? istToday(), vacancies: b.vacancies, minQualifyingYears: b.minQualifyingYears, aparBenchmarkGrade: b.aparBenchmarkGrade, aparYears: b.aparYears, remarks: b.remarks ?? null,
    }));
  });

  app.get("/v1/hrms/dpc/cases", async (req) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const q = z.object({ status: z.string().optional() }).parse(req.query);
    const rows = await scopedRead((tx) => tx.select().from(hrmsDpcCases).where(q.status ? and(eq(hrmsDpcCases.tenantId, ctx.tenantId), eq(hrmsDpcCases.status, q.status)) : eq(hrmsDpcCases.tenantId, ctx.tenantId)).orderBy(desc(hrmsDpcCases.createdAt)));
    return { data: rows };
  });

  app.get("/v1/hrms/dpc/cases/:id", async (req) => {
    const ctx = resolveContext(req); requireRole(ctx, READ_ROLES);
    const { id } = idParam.parse(req.params);
    const [c] = await scopedRead((tx) => tx.select().from(hrmsDpcCases).where(and(eq(hrmsDpcCases.tenantId, ctx.tenantId), eq(hrmsDpcCases.id, id))).limit(1));
    if (!c) throw new HttpError(404, "NOT_FOUND", "DPC case not found");
    const candidates = await scopedRead((tx) => tx.select().from(hrmsDpcCandidates).where(and(eq(hrmsDpcCandidates.tenantId, ctx.tenantId), eq(hrmsDpcCandidates.dpcCaseId, id))).orderBy(asc(hrmsDpcCandidates.seniorityRank)));
    const orders = await scopedRead((tx) => tx.select().from(hrmsDpcPromotionOrders).where(and(eq(hrmsDpcPromotionOrders.tenantId, ctx.tenantId), eq(hrmsDpcPromotionOrders.dpcCaseId, id))).orderBy(asc(hrmsDpcPromotionOrders.panelPosition)));
    return { case: c, candidates, orders };
  });

  async function loadCase(ctx: RequestContext, id: string) {
    const [c] = await scopedRead((tx) => tx.select().from(hrmsDpcCases).where(and(eq(hrmsDpcCases.tenantId, ctx.tenantId), eq(hrmsDpcCases.id, id))).limit(1));
    if (!c) throw new HttpError(404, "NOT_FOUND", "DPC case not found");
    return c;
  }

  app.post("/v1/hrms/dpc/cases/:id/panel", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, MAKER_ROLES);
    const { id } = idParam.parse(req.params);
    const b = panelBody.parse(req.body);
    const c = await loadCase(ctx, id);
    if (c.status !== "screened" && c.status !== "panel_prepared") throw new HttpError(409, "DPC_LOCKED", `a DPC that is ${c.status} can no longer change its panel`);
    const cands = await scopedRead((tx) => tx.select().from(hrmsDpcCandidates).where(and(eq(hrmsDpcCandidates.tenantId, ctx.tenantId), eq(hrmsDpcCandidates.dpcCaseId, id))));
    const elig = new Map(cands.map((x) => [x.employeeId, x.eligible]));
    const bad = b.recommendations.find((r) => elig.get(r.employeeId) !== true);
    if (bad) throw new HttpError(422, "NOT_ELIGIBLE", `officer ${bad.employeeId} was not screened as eligible`);
    return sendAccepted(reply, acceptedResponseSchema, await publish(ctx, COMMANDS.dpcPreparePanel, id, { id, recommendations: b.recommendations.map((r) => ({ ...r, remarks: r.remarks ?? null })) }));
  });

  app.post("/v1/hrms/dpc/cases/:id/meeting", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, MAKER_ROLES);
    const { id } = idParam.parse(req.params);
    const b = meetingBody.parse(req.body);
    const c = await loadCase(ctx, id);
    if (c.status !== "panel_prepared") throw new HttpError(409, "DPC_STATE", `the meeting needs a prepared panel; this DPC is ${c.status}`);
    return sendAccepted(reply, acceptedResponseSchema, await publish(ctx, COMMANDS.dpcRecordMeeting, id, { id, ...b, venue: b.venue ?? null }));
  });

  app.post("/v1/hrms/dpc/cases/:id/promotion-orders", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, MAKER_ROLES);
    const { id } = idParam.parse(req.params);
    const b = orderBody.parse(req.body);
    const c = await loadCase(ctx, id);
    if (c.status !== "held") throw new HttpError(409, "DPC_STATE", `promotion orders follow the DPC meeting; this DPC is ${c.status}`);
    return sendAccepted(reply, acceptedResponseSchema, await publish(ctx, COMMANDS.dpcProposeOrder, id, { id, ...b }));
  });

  app.post("/v1/hrms/dpc/promotion-orders/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req); requireRole(ctx, CHECKER_ROLES);
    const { id } = idParam.parse(req.params);
    const b = decideBody.parse(req.body);
    const [o] = await scopedRead((tx) => tx.select().from(hrmsDpcPromotionOrders).where(and(eq(hrmsDpcPromotionOrders.tenantId, ctx.tenantId), eq(hrmsDpcPromotionOrders.id, id))).limit(1));
    if (!o) throw new HttpError(404, "NOT_FOUND", "promotion order not found");
    if (o.status !== "proposed") throw new HttpError(409, "ALREADY_DECIDED", `this promotion order is already ${o.status}`);
    if (o.proposedBy === ctx.actorId) throw new HttpError(403, "MAKER_CHECKER", "the officer who proposed a promotion order cannot approve it");
    if (await scopedRead((tx) => actorIsSubject(tx, ctx.tenantId, o.employeeId, ctx.actorId))) throw new HttpError(403, "SELF_INTEREST", "the officer being promoted cannot decide their own promotion order");
    return sendAccepted(reply, acceptedResponseSchema, await publish(ctx, COMMANDS.dpcDecideOrder, id, { id, decision: b.decision, note: b.note ?? null }));
  });
}
