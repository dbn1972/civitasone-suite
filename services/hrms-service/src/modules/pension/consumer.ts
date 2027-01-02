/**
 * Pension case consumers. Every handler is idempotent (markProcessed), runs in ONE transaction with its audit
 * event, and RE-ASSERTS what the route checked (the world can move between publish and consume): the case is in
 * the expected state and checker != maker. A refusal is COMMITTED with a 'denied' audit and returned, never
 * thrown (a throw would roll the audit back with the transaction).
 *
 *   hrms.pension.initiate               open a case and compute it (status computed)
 *   hrms.pension.calculate              recompute a case that has not been proposed for sanction
 *   hrms.pension_case.propose_sanction  maker: computed/returned -> pending_sanction
 *   hrms.pension.approve                checker: approve -> sanctioned + PPO issued; reject -> returned
 *   hrms.pension_case.revision_propose  maker: a pay-commission revision of a sanctioned pension
 *   hrms.pension_case.revision_decide   checker: applies the revision to the case and the PPO
 *   hrms.pension_case.family_propose    maker: family pension award after a death
 *   hrms.pension_case.family_decide     checker: sanctions it
 *
 * These replace the earlier stub handlers for initiate / approve / calculate, which recorded a "success" audit
 * event without persisting anything.
 */
import { pino } from "pino";
import { and, eq, sql } from "drizzle-orm";
import type { Queue } from "@civitasone/queue";
import { istToday } from "@civitasone/schemas/validators";
import { SAFE_LOG_SERIALIZERS } from "../../shared/safe-error-log.js";
import { db } from "../../shared/db.js";
import { actorIsSubject } from "../../shared/subject-guard.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { COMMANDS } from "../../topics.js";
import { computeCaseBenefits, familyPensionOn, revisePension, formatPpoNumber, type CaseInput } from "./case-engine.js";
import { hrmsPensionCases, hrmsPensionPpo, hrmsPensionRevisions, hrmsFamilyPensionAwards } from "./case-schema.js";
import * as repo from "./case-repo.js";
import type { CaseInputPayload, DecidePayload, RevisionProposePayload, FamilyProposePayload } from "./case-commands.js";

const log = pino({ name: "pension-consumer", serializers: SAFE_LOG_SERIALIZERS });
const AUDIT = "audit.event.record";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Msg = { tenantId: string; actorId: string; correlationId: string; messageId: string };

async function audit(tx: Tx, msg: Msg, action: string, resourceType: string, resourceId: string, outcome: "success" | "denied", metadata: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT, eventType: AUDIT, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "hrms", action, resourceType, resourceId, outcome, metadata },
  });
}

function toEngineInput(p: CaseInputPayload): CaseInput {
  const input: CaseInput = {
    retirementType: p.retirementType, pensionScheme: p.pensionScheme, dateOfJoining: p.dateOfJoining, retirementDate: p.retirementDate,
    lastBasicMinor: BigInt(p.lastBasicMinor), daRatePct: p.daRatePct, commutePct: p.commutePct, nonQualifyingDays: p.nonQualifyingDays,
    elBalanceDays: p.elBalanceDays,
  };
  if (p.dateOfBirth) input.dateOfBirth = p.dateOfBirth;
  if (p.ageNextBirthday !== undefined) input.ageNextBirthday = p.ageNextBirthday;
  if (p.avgEmolumentsMinor !== undefined) input.avgEmolumentsMinor = BigInt(p.avgEmolumentsMinor);
  if (p.elEncashmentCapDays !== null) input.elEncashmentCapDays = p.elEncashmentCapDays;
  return input;
}

const inputColumns = (p: CaseInputPayload) => ({
  retirementType: p.retirementType, pensionScheme: p.pensionScheme, retirementDate: p.retirementDate, dateOfJoining: p.dateOfJoining,
  dateOfBirth: p.dateOfBirth, lastBasicMinor: BigInt(p.lastBasicMinor), daRatePct: String(p.daRatePct), nonQualifyingDays: p.nonQualifyingDays,
  elBalanceDays: p.elBalanceDays, elEncashmentCapDays: p.elEncashmentCapDays,
});

export function registerPensionConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);

  queue.subscribe(COMMANDS.pensionInitiate, async (msg) => {
    const p = msg.payload as CaseInputPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const benefits = computeCaseBenefits(toEngineInput(p));
      const inserted = await tx.insert(hrmsPensionCases).values({
        id: p.id, tenantId: msg.tenantId, employeeId: p.employeeId, ...inputColumns(p), ...repo.benefitColumns(benefits),
        status: "computed", createdBy: msg.actorId, updatedBy: msg.actorId,
      }).onConflictDoNothing().returning({ id: hrmsPensionCases.id }); // one case per employee: a concurrent second open loses on the unique index
      if (inserted.length === 0) {
        await audit(tx, msg, "initiate", "pension_case", p.id, "denied", { employeeId: p.employeeId, why: "a pension case already exists for this employee" });
        return;
      }
      await audit(tx, msg, "initiate", "pension_case", p.id, "success", {
        employeeId: p.employeeId, retirementType: p.retirementType, retirementDate: p.retirementDate, eligible: benefits.eligible,
        monthlyPensionMinor: benefits.monthlyPensionMinor.toString(), dcrgMinor: benefits.dcrgMinor.toString(),
      });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "pension", p.employeeId));
    log.info({ messageId: msg.messageId }, "pension case opened");
  });

  queue.subscribe(COMMANDS.pensionCalculate, async (msg) => {
    const p = msg.payload as CaseInputPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findCase(tx, msg.tenantId, p.id, true);
      if (!row) { await audit(tx, msg, "calculate", "pension_case", p.id, "denied", { why: "pension case not found" }); return; }
      if (row.status !== "computed" && row.status !== "returned") {
        await audit(tx, msg, "calculate", "pension_case", row.id, "denied", { why: `a case that is ${row.status} can no longer be recalculated` });
        return;
      }
      const benefits = computeCaseBenefits(toEngineInput(p));
      await tx.update(hrmsPensionCases).set({
        ...inputColumns(p), ...repo.benefitColumns(benefits), status: "computed", proposedBy: null, proposedAt: null, decisionNote: null,
        updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${hrmsPensionCases.version} + 1`,
      }).where(and(eq(hrmsPensionCases.tenantId, msg.tenantId), eq(hrmsPensionCases.id, row.id)));
      await audit(tx, msg, "calculate", "pension_case", row.id, "success", {
        employeeId: row.employeeId, eligible: benefits.eligible, monthlyPensionMinor: benefits.monthlyPensionMinor.toString(),
      });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "pension", p.employeeId));
  });

  // Maker: put a computed case forward for sanction.
  queue.subscribe(COMMANDS.pensionCaseProposeSanction, async (msg) => {
    const p = msg.payload as { id: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findCase(tx, msg.tenantId, p.id, true);
      if (!row) { await audit(tx, msg, "propose_sanction", "pension_case", p.id, "denied", { why: "pension case not found" }); return; }
      if ((row.status !== "computed" && row.status !== "returned") || !row.eligible) {
        await audit(tx, msg, "propose_sanction", "pension_case", row.id, "denied", { why: row.eligible ? `a case that is ${row.status} cannot be proposed` : `not eligible: ${row.ineligibleReason ?? "no pension payable"}` });
        return;
      }
      await tx.update(hrmsPensionCases).set({
        status: "pending_sanction", proposedBy: msg.actorId, proposedAt: new Date(), decisionNote: null,
        updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${hrmsPensionCases.version} + 1`,
      }).where(and(eq(hrmsPensionCases.tenantId, msg.tenantId), eq(hrmsPensionCases.id, row.id)));
      await audit(tx, msg, "propose_sanction", "pension_case", row.id, "success", { employeeId: row.employeeId, monthlyPensionMinor: row.monthlyPensionMinor.toString() });
    });
  });

  // Checker: sanction (issues the PPO in the same transaction) or return for rework.
  queue.subscribe(COMMANDS.pensionApprove, async (msg) => {
    const p = msg.payload as DecidePayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findCase(tx, msg.tenantId, p.id, true);
      if (!row || row.status !== "pending_sanction") return; // unknown, or already decided (replay / double click)
      const meta = { employeeId: row.employeeId, proposedBy: row.proposedBy, initiatedBy: row.createdBy };
      if (row.proposedBy === msg.actorId || row.createdBy === msg.actorId) {
        await audit(tx, msg, `sanction_${p.decision}`, "pension_case", row.id, "denied", { ...meta, why: "maker-checker: the officer who opened or proposed the case cannot sanction it" });
        return;
      }
      if (await actorIsSubject(tx, msg.tenantId, row.employeeId, msg.actorId)) {
        await audit(tx, msg, `sanction_${p.decision}`, "pension_case", row.id, "denied", { ...meta, why: "self-interest: the officer the pension is for cannot sanction it" });
        return;
      }
      const now = new Date();
      if (p.decision === "reject") {
        await tx.update(hrmsPensionCases).set({ status: "returned", decisionNote: p.note, updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsPensionCases.version} + 1` })
          .where(and(eq(hrmsPensionCases.tenantId, msg.tenantId), eq(hrmsPensionCases.id, row.id)));
        await audit(tx, msg, "sanction_reject", "pension_case", row.id, "success", { ...meta, note: p.note });
        return;
      }
      const today = istToday();
      const year = Number(today.slice(0, 4));
      const ppoNumber = formatPpoNumber(year, await repo.nextPpoSeq(tx, msg.tenantId, year));
      await tx.update(hrmsPensionCases).set({
        status: "sanctioned", sanctionedBy: msg.actorId, sanctionedAt: now, decisionNote: p.note, ppoNumber,
        updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsPensionCases.version} + 1`,
      }).where(and(eq(hrmsPensionCases.tenantId, msg.tenantId), eq(hrmsPensionCases.id, row.id)));
      await tx.insert(hrmsPensionPpo).values({
        id: msg.messageId, tenantId: msg.tenantId, caseId: row.id, employeeId: row.employeeId, ppoNumber, issuedOn: today, issuedBy: msg.actorId,
        snapshot: repo.jsonSafe({
          retirementType: row.retirementType, retirementDate: row.retirementDate, pensionScheme: row.pensionScheme,
          monthlyPensionMinor: row.monthlyPensionMinor, commutedValueMinor: row.commutedValueMinor, residualPensionMinor: row.residualPensionMinor,
          commutationRestoreOn: row.commutationRestoreOn, dcrgMinor: row.dcrgMinor, elEncashmentMinor: row.elEncashmentMinor,
          familyPensionNormalMinor: row.familyPensionNormalMinor, familyPensionEnhancedMinor: row.familyPensionEnhancedMinor, revisions: [],
        }) as Record<string, unknown>,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "sanction_approve", "pension_case", row.id, "success", { ...meta, ppoNumber, monthlyPensionMinor: row.monthlyPensionMinor.toString(), dcrgMinor: row.dcrgMinor.toString() });
    });
    const decided = await db.transaction(async (tx) => repo.findCase(tx, msg.tenantId, p.id));
    if (decided) await cache.invalidate(cache.makeKey(msg.tenantId, "pension", decided.employeeId));
  });

  queue.subscribe(COMMANDS.pensionCaseRevisionPropose, async (msg) => {
    const p = msg.payload as RevisionProposePayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findCase(tx, msg.tenantId, p.caseId, true);
      if (!row || row.status !== "sanctioned") { await audit(tx, msg, "revision_propose", "pension_case", p.caseId, "denied", { why: "only a sanctioned pension can be revised" }); return; }
      if (p.effectiveFrom < row.retirementDate) { await audit(tx, msg, "revision_propose", "pension_case", row.id, "denied", { why: "a revision cannot take effect before the retirement date" }); return; }
      const inserted = await tx.insert(hrmsPensionRevisions).values({
        id: p.id, tenantId: msg.tenantId, caseId: row.id, eventCode: p.eventCode, effectiveFrom: p.effectiveFrom, fitmentFactorBps: p.fitmentFactorBps, reason: p.reason,
        previousMonthlyMinor: row.monthlyPensionMinor, revisedMonthlyMinor: revisePension(row.monthlyPensionMinor, p.fitmentFactorBps),
        previousResidualMinor: row.residualPensionMinor, revisedResidualMinor: revisePension(row.residualPensionMinor, p.fitmentFactorBps),
        status: "pending", proposedBy: msg.actorId, createdBy: msg.actorId, updatedBy: msg.actorId,
      }).onConflictDoNothing().returning({ id: hrmsPensionRevisions.id });
      if (inserted.length === 0) { await audit(tx, msg, "revision_propose", "pension_case", row.id, "denied", { eventCode: p.eventCode, why: "a revision is already pending, or this event was already applied" }); return; }
      await audit(tx, msg, "revision_propose", "pension_case", row.id, "success", { revisionId: p.id, eventCode: p.eventCode, fitmentFactorBps: p.fitmentFactorBps, effectiveFrom: p.effectiveFrom });
    });
  });

  queue.subscribe(COMMANDS.pensionCaseRevisionDecide, async (msg) => {
    const p = msg.payload as DecidePayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const rev = await repo.findRevision(tx, msg.tenantId, p.id, true);
      if (!rev || rev.status !== "pending") return;
      if (rev.proposedBy === msg.actorId) {
        await audit(tx, msg, `revision_${p.decision}`, "pension_case", rev.caseId, "denied", { revisionId: rev.id, why: "maker-checker: the proposer cannot decide their own revision" });
        return;
      }
      const revCase = await repo.findCase(tx, msg.tenantId, rev.caseId);
      if (revCase && (await actorIsSubject(tx, msg.tenantId, revCase.employeeId, msg.actorId))) {
        await audit(tx, msg, `revision_${p.decision}`, "pension_case", rev.caseId, "denied", { revisionId: rev.id, why: "self-interest: the pensioner cannot decide a revision of their own pension" });
        return;
      }
      const now = new Date();
      await tx.update(hrmsPensionRevisions).set({
        status: p.decision === "approve" ? "approved" : "rejected", decidedBy: msg.actorId, decidedAt: now, decisionNote: p.note,
        updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsPensionRevisions.version} + 1`,
      }).where(and(eq(hrmsPensionRevisions.tenantId, msg.tenantId), eq(hrmsPensionRevisions.id, rev.id)));
      if (p.decision === "approve") {
        const revisedCommuted = rev.revisedMonthlyMinor - rev.revisedResidualMinor;
        await tx.update(hrmsPensionCases).set({
          monthlyPensionMinor: rev.revisedMonthlyMinor, residualPensionMinor: rev.revisedResidualMinor, commutedMonthlyMinor: revisedCommuted,
          updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsPensionCases.version} + 1`,
        }).where(and(eq(hrmsPensionCases.tenantId, msg.tenantId), eq(hrmsPensionCases.id, rev.caseId)));
        const entry = repo.jsonSafe({
          revisionId: rev.id, eventCode: rev.eventCode, effectiveFrom: rev.effectiveFrom, fitmentFactorBps: rev.fitmentFactorBps,
          previousMonthlyMinor: rev.previousMonthlyMinor, revisedMonthlyMinor: rev.revisedMonthlyMinor, revisedResidualMinor: rev.revisedResidualMinor,
        });
        await tx.update(hrmsPensionPpo).set({
          revisionNo: sql`${hrmsPensionPpo.revisionNo} + 1`,
          snapshot: sql`jsonb_set(${hrmsPensionPpo.snapshot}, '{revisions}', coalesce(${hrmsPensionPpo.snapshot}->'revisions', '[]'::jsonb) || ${JSON.stringify(entry)}::jsonb)`,
          updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsPensionPpo.version} + 1`,
        }).where(and(eq(hrmsPensionPpo.tenantId, msg.tenantId), eq(hrmsPensionPpo.caseId, rev.caseId)));
      }
      await audit(tx, msg, `revision_${p.decision}`, "pension_case", rev.caseId, "success", {
        revisionId: rev.id, eventCode: rev.eventCode, proposedBy: rev.proposedBy, revisedMonthlyMinor: rev.revisedMonthlyMinor.toString(), note: p.note,
      });
    });
  });

  queue.subscribe(COMMANDS.pensionCaseFamilyPropose, async (msg) => {
    const p = msg.payload as FamilyProposePayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const lastBasic = BigInt(p.lastBasicMinor);
      const at = familyPensionOn({ deathDate: p.deathDate, deceasedDob: p.deceasedDob, lastBasicMinor: lastBasic }, p.deathDate);
      const normal = familyPensionOn({ deathDate: p.deathDate, deceasedDob: p.deceasedDob, lastBasicMinor: lastBasic }, "9999-12-31");
      const inserted = await tx.insert(hrmsFamilyPensionAwards).values({
        id: p.id, tenantId: msg.tenantId, employeeId: p.employeeId, caseId: p.caseId, beneficiaryName: p.beneficiaryName, relationship: p.relationship,
        deathDate: p.deathDate, deceasedDob: p.deceasedDob, lastBasicMinor: lastBasic, enhancedMonthlyMinor: at.monthlyMinor, normalMonthlyMinor: normal.monthlyMinor,
        enhancedUntil: at.enhancedUntil, status: "pending", proposedBy: msg.actorId, createdBy: msg.actorId, updatedBy: msg.actorId,
      }).onConflictDoNothing().returning({ id: hrmsFamilyPensionAwards.id });
      if (inserted.length === 0) { await audit(tx, msg, "family_propose", "family_pension_award", p.id, "denied", { employeeId: p.employeeId, why: "a family pension award already exists for this employee" }); return; }
      await audit(tx, msg, "family_propose", "family_pension_award", p.id, "success", { employeeId: p.employeeId, relationship: p.relationship, deathDate: p.deathDate, enhancedUntil: at.enhancedUntil });
    });
  });

  queue.subscribe(COMMANDS.pensionCaseFamilyDecide, async (msg) => {
    const p = msg.payload as DecidePayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findFamilyAward(tx, msg.tenantId, p.id, true);
      if (!row || row.status !== "pending") return;
      if (row.proposedBy === msg.actorId) {
        await audit(tx, msg, `family_${p.decision}`, "family_pension_award", row.id, "denied", { why: "maker-checker: the proposer cannot sanction their own family pension award" });
        return;
      }
      if (await actorIsSubject(tx, msg.tenantId, row.employeeId, msg.actorId)) {
        await audit(tx, msg, `family_${p.decision}`, "family_pension_award", row.id, "denied", { why: "self-interest: the deceased officer's own login cannot sanction the family pension" });
        return;
      }
      const now = new Date();
      await tx.update(hrmsFamilyPensionAwards).set({
        status: p.decision === "approve" ? "sanctioned" : "rejected", decidedBy: msg.actorId, decidedAt: now, decisionNote: p.note,
        updatedBy: msg.actorId, updatedAt: now, version: sql`${hrmsFamilyPensionAwards.version} + 1`,
      }).where(and(eq(hrmsFamilyPensionAwards.tenantId, msg.tenantId), eq(hrmsFamilyPensionAwards.id, row.id)));
      await audit(tx, msg, `family_${p.decision}`, "family_pension_award", row.id, "success", { employeeId: row.employeeId, proposedBy: row.proposedBy, note: p.note });
    });
  });

  log.info("pension consumers registered");
}
