/**
 * DPC + cadre seniority consumers. Every handler: idempotent (markProcessed), one transaction with its audit event,
 * re-asserts what the route checked. Refusals are COMMITTED with a 'denied' audit (a throw would roll it back).
 *
 *   hrms.seniority.generate_cadre  rank a cadre/grade as of a date -> a new VERSION (older unapproved version superseded)
 *   hrms.dpc.screen                open a DPC case: generate the list, screen every officer (service + APAR benchmark)
 *   hrms.dpc.prepare_panel         record fit / unfit / deferred per eligible officer; empanel the first N fit by seniority
 *   hrms.dpc.record_meeting        meeting date, members, minutes
 *   hrms.dpc.propose_order         maker: a promotion order for every empanelled officer
 *   hrms.dpc.decide_order          checker (!= proposer): approve -> promotion + designation + grade seniority; reject
 */
import { randomUUID } from "node:crypto";
import { pino } from "pino";
import { and, eq, desc, inArray, isNotNull, sql } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { istToday } from "@civitasone/schemas/validators";
import { SAFE_LOG_SERIALIZERS } from "../../shared/safe-error-log.js";
import { db } from "../../shared/db.js";
import { actorIsSubject } from "../../shared/subject-guard.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { COMMANDS } from "../../topics.js";
import { hrmsEmployees } from "../employee/schema.js";
import { hrmsAppraisals } from "../appraisals/schema.js";
import { hrmsRosterPoints } from "../reservation/schema.js";
import { hrmsPromotions } from "../lifecycle/schema.js";
import { hrmsServiceBookEntries } from "../service-book/schema.js";
import * as lifecycleRepo from "../lifecycle/repo.js";
import { hrmsSeniorityLists, hrmsSeniorityListEntries } from "./schema.js";
import { hrmsGradeSeniority, hrmsDpcCases, hrmsDpcCandidates, hrmsDpcPromotionOrders } from "./dpc-schema.js";
import { TIE_BREAK_RULE, rankSeniority, screenCandidate, assignPanel, monthsBetween, type RankedCandidate, type Recommendation } from "./dpc-engine.js";

const log = pino({ name: "dpc-consumer", serializers: SAFE_LOG_SERIALIZERS });
const AUDIT = "audit.event.record";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Msg = { tenantId: string; actorId: string; correlationId: string; messageId: string };
const SERVING = ["probation", "confirmed", "deputation", "on_leave", "suspended"];

export interface GenerateCadrePayload { id: string; designationId: string; departmentId: string | null; asOf: string }
export interface DpcScreenPayload {
  id: string; listId: string; vacancyYear: string; departmentId: string | null; feederDesignationId: string; targetDesignationId: string;
  asOf: string; vacancies: number; minQualifyingYears: number; aparBenchmarkGrade: number; aparYears: number; remarks: string | null;
}
export interface PanelPayload { id: string; recommendations: { employeeId: string; recommendation: Recommendation; remarks: string | null }[] }
export interface MeetingPayload { id: string; meetingDate: string; venue: string | null; chairperson: string; members: string[]; minutes: string }
export interface ProposeOrderPayload { id: string; orderRef: string; effectiveDate: string }
export interface DecideOrderPayload { id: string; decision: "approve" | "reject"; note: string | null }

async function audit(tx: Tx, msg: Msg, action: string, resourceType: string, resourceId: string, outcome: "success" | "denied", metadata: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT, eventType: AUDIT, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "hrms", action, resourceType, resourceId, outcome, metadata },
  });
}

/** Load, rank and persist a cadre/grade list as the next version of its scope. */
export async function generateCadreList(tx: Tx, tenantId: string, actorId: string, p: GenerateCadrePayload): Promise<{ versionNo: number; ranked: RankedCandidate[] }> {
  const conds = [eq(hrmsEmployees.tenantId, tenantId), eq(hrmsEmployees.designationId, p.designationId), inArray(hrmsEmployees.status, SERVING)];
  if (p.departmentId) conds.push(eq(hrmsEmployees.departmentId, p.departmentId));
  const emps = await tx.select().from(hrmsEmployees).where(and(...conds));
  const ids = emps.map((e) => e.id);
  const inGrade = ids.length ? await tx.select().from(hrmsGradeSeniority).where(and(eq(hrmsGradeSeniority.tenantId, tenantId), eq(hrmsGradeSeniority.designationId, p.designationId), inArray(hrmsGradeSeniority.employeeId, ids))) : [];
  const dateInGrade = new Map(inGrade.map((g) => [g.employeeId, g.seniorityDate]));
  const points = ids.length ? await tx.select({ employeeId: hrmsRosterPoints.employeeId, pointNo: sql<number>`min(${hrmsRosterPoints.pointNo})` }).from(hrmsRosterPoints)
    .where(and(eq(hrmsRosterPoints.tenantId, tenantId), inArray(hrmsRosterPoints.employeeId, ids))).groupBy(hrmsRosterPoints.employeeId) : [];
  const roster = new Map(points.map((r) => [r.employeeId as string, Number(r.pointNo)]));

  const ranked = rankSeniority(emps.map((e) => ({
    employeeId: e.id, employeeNo: e.employeeNo, fullName: e.fullName, designationId: e.designationId, departmentId: e.departmentId,
    dateOfJoining: String(e.dateOfJoining), dateOfBirth: e.dateOfBirth ? String(e.dateOfBirth) : null,
    dateInGrade: dateInGrade.get(e.id) ?? String(e.dateOfJoining), rosterPoint: roster.get(e.id) ?? null,
  })));

  const scopeKey = `${p.designationId}|${p.departmentId ?? "*"}`;
  const [{ maxV } = { maxV: 0 }] = await tx.select({ maxV: sql<number>`coalesce(max(${hrmsSeniorityLists.versionNo}), 0)` }).from(hrmsSeniorityLists)
    .where(and(eq(hrmsSeniorityLists.tenantId, tenantId), eq(hrmsSeniorityLists.scopeKey, scopeKey)));
  const versionNo = Number(maxV) + 1;
  await tx.update(hrmsSeniorityLists).set({ status: "superseded", updatedAt: new Date() })
    .where(and(eq(hrmsSeniorityLists.tenantId, tenantId), eq(hrmsSeniorityLists.scopeKey, scopeKey), eq(hrmsSeniorityLists.status, "generated")));
  await tx.insert(hrmsSeniorityLists).values({
    id: p.id, tenantId, departmentId: p.departmentId, designationId: p.designationId, asOf: p.asOf, status: "generated", entryCount: ranked.length,
    generatedBy: actorId, scopeKey, versionNo, tieBreakRule: TIE_BREAK_RULE,
  });
  if (ranked.length) {
    await tx.insert(hrmsSeniorityListEntries).values(ranked.map((r) => ({
      tenantId, seniorityListId: p.id, rank: r.rank, employeeId: r.employeeId, employeeNo: r.employeeNo, fullName: r.fullName,
      designationId: r.designationId, departmentId: r.departmentId, dateOfJoining: r.dateOfJoining, dateOfBirth: r.dateOfBirth,
      qualifyingYears: (monthsBetween(r.dateInGrade, p.asOf) / 12).toFixed(2), dateInGrade: r.dateInGrade, rosterPoint: r.rosterPoint, tieBreakTrace: r.tieBreakTrace,
    })));
  }
  return { versionNo, ranked };
}

export function registerDpcConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);

  queue.subscribe(COMMANDS.seniorityGenerateCadre, async (msg) => {
    const p = msg.payload as GenerateCadrePayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const { versionNo, ranked } = await generateCadreList(tx, msg.tenantId, msg.actorId, p);
      await audit(tx, msg, "generate_cadre_list", "seniority_list", p.id, "success", { versionNo, entryCount: ranked.length, asOf: p.asOf, tieBreakRule: TIE_BREAK_RULE });
    });
  });

  queue.subscribe(COMMANDS.dpcScreen, async (msg) => {
    const p = msg.payload as DpcScreenPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const { ranked } = await generateCadreList(tx, msg.tenantId, msg.actorId, { id: p.listId, designationId: p.feederDesignationId, departmentId: p.departmentId, asOf: p.asOf });
      await tx.insert(hrmsDpcCases).values({
        id: p.id, tenantId: msg.tenantId, vacancyYear: p.vacancyYear, departmentId: p.departmentId, feederDesignationId: p.feederDesignationId,
        targetDesignationId: p.targetDesignationId, asOf: p.asOf, vacancies: p.vacancies, minQualifyingYears: String(p.minQualifyingYears),
        aparBenchmarkGrade: String(p.aparBenchmarkGrade), aparYears: p.aparYears, seniorityListId: p.listId, status: "screened", remarks: p.remarks,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      let eligible = 0;
      for (const r of ranked) {
        const emp = (await tx.select({ status: hrmsEmployees.status }).from(hrmsEmployees).where(and(eq(hrmsEmployees.tenantId, msg.tenantId), eq(hrmsEmployees.id, r.employeeId))).limit(1))[0];
        const grades = await tx.select({ g: hrmsAppraisals.overallGrade }).from(hrmsAppraisals)
          .where(and(eq(hrmsAppraisals.tenantId, msg.tenantId), eq(hrmsAppraisals.employeeId, r.employeeId), isNotNull(hrmsAppraisals.overallGrade), isNotNull(hrmsAppraisals.disclosedAt)))
          .orderBy(desc(hrmsAppraisals.appraisalPeriod));
        const s = screenCandidate({
          dateInGrade: r.dateInGrade, asOf: p.asOf, minQualifyingYears: p.minQualifyingYears, aparGradesNewestFirst: grades.map((x) => Number(x.g)),
          aparYears: p.aparYears, aparBenchmarkGrade: p.aparBenchmarkGrade, employeeStatus: emp?.status ?? "confirmed",
        });
        if (s.eligible) eligible++;
        await tx.insert(hrmsDpcCandidates).values({
          id: randomUUID(), tenantId: msg.tenantId, dpcCaseId: p.id, employeeId: r.employeeId, seniorityRank: r.rank, dateInGrade: r.dateInGrade,
          qualifyingYears: s.qualifyingYears.toFixed(2), aparCount: s.aparCount, aparMinGrade: s.aparMin === null ? null : s.aparMin.toFixed(2),
          aparAvgGrade: s.aparAvg === null ? null : s.aparAvg.toFixed(2), eligible: s.eligible, ineligibleReasons: s.reasons,
        });
      }
      await audit(tx, msg, "dpc_screen", "dpc_case", p.id, "success", { candidates: ranked.length, eligible, vacancies: p.vacancies, listId: p.listId });
    });
  });

  queue.subscribe(COMMANDS.dpcPreparePanel, async (msg) => {
    const p = msg.payload as PanelPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const c = (await tx.select().from(hrmsDpcCases).where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, p.id))).for("update").limit(1))[0];
      if (!c || (c.status !== "screened" && c.status !== "panel_prepared")) {
        await audit(tx, msg, "dpc_panel", "dpc_case", p.id, "denied", { why: c ? `a DPC that is ${c.status} can no longer change its panel` : "DPC case not found" });
        return;
      }
      const cands = await tx.select().from(hrmsDpcCandidates).where(and(eq(hrmsDpcCandidates.tenantId, msg.tenantId), eq(hrmsDpcCandidates.dpcCaseId, p.id)));
      const byEmp = new Map(cands.map((x) => [x.employeeId, x]));
      const bad = p.recommendations.find((r) => !byEmp.get(r.employeeId)?.eligible);
      if (bad) { await audit(tx, msg, "dpc_panel", "dpc_case", p.id, "denied", { why: "only officers screened as eligible can be considered", employeeId: bad.employeeId }); return; }
      for (const r of p.recommendations) {
        await tx.update(hrmsDpcCandidates).set({ recommendation: r.recommendation, recommendationRemarks: r.remarks })
          .where(and(eq(hrmsDpcCandidates.tenantId, msg.tenantId), eq(hrmsDpcCandidates.dpcCaseId, p.id), eq(hrmsDpcCandidates.employeeId, r.employeeId)));
      }
      const fresh = await tx.select().from(hrmsDpcCandidates).where(and(eq(hrmsDpcCandidates.tenantId, msg.tenantId), eq(hrmsDpcCandidates.dpcCaseId, p.id)));
      const panel = assignPanel(fresh.map((x) => ({ employeeId: x.employeeId, seniorityRank: x.seniorityRank, eligible: x.eligible, recommendation: x.recommendation as Recommendation })), c.vacancies);
      for (const [employeeId, v] of panel) {
        await tx.update(hrmsDpcCandidates).set({ panelPosition: v.panelPosition, empanelled: v.empanelled })
          .where(and(eq(hrmsDpcCandidates.tenantId, msg.tenantId), eq(hrmsDpcCandidates.dpcCaseId, p.id), eq(hrmsDpcCandidates.employeeId, employeeId)));
      }
      await tx.update(hrmsDpcCases).set({ status: "panel_prepared", panelPreparedBy: msg.actorId, panelPreparedAt: new Date(), updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${hrmsDpcCases.version} + 1` })
        .where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, p.id)));
      await audit(tx, msg, "dpc_panel", "dpc_case", p.id, "success", { empanelled: [...panel.values()].filter((v) => v.empanelled).length, vacancies: c.vacancies });
    });
  });

  queue.subscribe(COMMANDS.dpcRecordMeeting, async (msg) => {
    const p = msg.payload as MeetingPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const c = (await tx.select().from(hrmsDpcCases).where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, p.id))).for("update").limit(1))[0];
      if (!c || c.status !== "panel_prepared") {
        await audit(tx, msg, "dpc_meeting", "dpc_case", p.id, "denied", { why: c ? `the meeting needs a prepared panel; this DPC is ${c.status}` : "DPC case not found" });
        return;
      }
      await tx.update(hrmsDpcCases).set({
        status: "held", meetingDate: p.meetingDate, venue: p.venue, chairperson: p.chairperson, members: p.members, minutes: p.minutes,
        meetingRecordedBy: msg.actorId, updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${hrmsDpcCases.version} + 1`,
      }).where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, p.id)));
      await audit(tx, msg, "dpc_meeting", "dpc_case", p.id, "success", { meetingDate: p.meetingDate, members: p.members.length });
    });
  });

  queue.subscribe(COMMANDS.dpcProposeOrder, async (msg) => {
    const p = msg.payload as ProposeOrderPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const c = (await tx.select().from(hrmsDpcCases).where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, p.id))).for("update").limit(1))[0];
      if (!c || c.status !== "held") {
        await audit(tx, msg, "dpc_propose_order", "dpc_case", p.id, "denied", { why: c ? `promotion orders follow the DPC meeting; this DPC is ${c.status}` : "DPC case not found" });
        return;
      }
      const panel = await tx.select().from(hrmsDpcCandidates).where(and(eq(hrmsDpcCandidates.tenantId, msg.tenantId), eq(hrmsDpcCandidates.dpcCaseId, p.id), eq(hrmsDpcCandidates.empanelled, true)));
      for (const e of panel) {
        await tx.insert(hrmsDpcPromotionOrders).values({
          id: randomUUID(), tenantId: msg.tenantId, dpcCaseId: p.id, employeeId: e.employeeId, fromDesigId: c.feederDesignationId, toDesigId: c.targetDesignationId,
          panelPosition: e.panelPosition ?? 0, orderRef: p.orderRef, effectiveDate: p.effectiveDate, status: "proposed", proposedBy: msg.actorId,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      }
      await tx.update(hrmsDpcCases).set({ status: "orders_proposed", updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${hrmsDpcCases.version} + 1` })
        .where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, p.id)));
      await audit(tx, msg, "dpc_propose_order", "dpc_case", p.id, "success", { orders: panel.length, orderRef: p.orderRef, effectiveDate: p.effectiveDate });
    });
  });

  queue.subscribe(COMMANDS.dpcDecideOrder, async (msg) => {
    const p = msg.payload as DecideOrderPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const o = (await tx.select().from(hrmsDpcPromotionOrders).where(and(eq(hrmsDpcPromotionOrders.tenantId, msg.tenantId), eq(hrmsDpcPromotionOrders.id, p.id))).for("update").limit(1))[0];
      if (!o || o.status !== "proposed") return; // unknown or already decided (replay / double click)
      if (o.proposedBy === msg.actorId) {
        await audit(tx, msg, `dpc_order_${p.decision}`, "dpc_promotion_order", o.id, "denied", { employeeId: o.employeeId, proposedBy: o.proposedBy, why: "maker-checker: the officer who proposed the promotion order cannot decide it" });
        return;
      }
      if (await actorIsSubject(tx, msg.tenantId, o.employeeId, msg.actorId)) {
        await audit(tx, msg, `dpc_order_${p.decision}`, "dpc_promotion_order", o.id, "denied", { employeeId: o.employeeId, why: "self-interest: the officer being promoted cannot decide their own promotion order" });
        return;
      }
      const now = new Date();
      if (p.decision === "reject") {
        await tx.update(hrmsDpcPromotionOrders).set({ status: "rejected", decidedBy: msg.actorId, decidedAt: now, decisionNote: p.note, updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsDpcPromotionOrders.version} + 1` })
          .where(and(eq(hrmsDpcPromotionOrders.tenantId, msg.tenantId), eq(hrmsDpcPromotionOrders.id, o.id)));
      } else {
        const promotionId = randomUUID();
        const due = lifecycleRepo.isEffectiveDateDue(o.effectiveDate, istToday());
        await tx.insert(hrmsPromotions).values({
          id: promotionId, tenantId: msg.tenantId, employeeId: o.employeeId, fromDesigId: o.fromDesigId, toDesigId: o.toDesigId, effectiveDate: o.effectiveDate,
          orderRef: o.orderRef, newBasicMinor: o.newBasicMinor, status: due ? "completed" : "pending_effective", createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        // Same effect the lifecycle module applies: the designation (grade) moves now, or the effective-date scheduler moves it on the day.
        if (due) await lifecycleRepo.applyPromotionEffect(tx as never, { tenantId: msg.tenantId, employeeId: o.employeeId, toDesigId: o.toDesigId, newBasicMinor: o.newBasicMinor }, msg.actorId);
        await tx.insert(hrmsServiceBookEntries).values({
          tenantId: msg.tenantId, employeeId: o.employeeId, entryType: "promotion", effectiveDate: o.effectiveDate,
          description: `Promoted on the recommendation of the DPC (panel position ${o.panelPosition})`, recordedBy: msg.actorId, documentRef: o.orderRef,
        });
        // Seniority in the NEW grade starts on the promotion's effective date.
        await tx.insert(hrmsGradeSeniority).values({
          id: randomUUID(), tenantId: msg.tenantId, employeeId: o.employeeId, designationId: o.toDesigId, seniorityDate: o.effectiveDate,
          source: "promotion", dpcCaseId: o.dpcCaseId, orderId: o.id, panelRank: o.panelPosition, createdBy: msg.actorId,
        }).onConflictDoNothing();
        await tx.update(hrmsDpcPromotionOrders).set({ status: "approved", decidedBy: msg.actorId, decidedAt: now, decisionNote: p.note, promotionId, updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsDpcPromotionOrders.version} + 1` })
          .where(and(eq(hrmsDpcPromotionOrders.tenantId, msg.tenantId), eq(hrmsDpcPromotionOrders.id, o.id)));
      }
      const open = await tx.select({ id: hrmsDpcPromotionOrders.id }).from(hrmsDpcPromotionOrders)
        .where(and(eq(hrmsDpcPromotionOrders.tenantId, msg.tenantId), eq(hrmsDpcPromotionOrders.dpcCaseId, o.dpcCaseId), eq(hrmsDpcPromotionOrders.status, "proposed")));
      if (open.length === 0) {
        await tx.update(hrmsDpcCases).set({ status: "closed", updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsDpcCases.version} + 1` })
          .where(and(eq(hrmsDpcCases.tenantId, msg.tenantId), eq(hrmsDpcCases.id, o.dpcCaseId)));
      }
      await audit(tx, msg, `dpc_order_${p.decision}`, "dpc_promotion_order", o.id, "success", { employeeId: o.employeeId, proposedBy: o.proposedBy, panelPosition: o.panelPosition, note: p.note });
    });
    log.info({ messageId: msg.messageId }, "dpc order decision processed");
  });
}
