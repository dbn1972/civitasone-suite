import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import { courtOfficer, courtOfficerAssignment } from "./schema.js";
import {
  assertDesignationAllowed, assertOfficerAssignable, assertPeriod, assertNoConflict, assertEndable,
  transferCloseDate, assertSubstituteWithin, OfficerRuleError,
} from "./domain.js";

type Base = { tenantId: string };
type Detail = {
  dscRef?: string; jurisdiction?: Record<string, unknown>; allocationRulesRef?: string; workloadLimit?: number;
  authorisationOrderRef?: string; authorisationOrderDate?: string; reason?: string;
};
type RegisterP = Base & {
  id: string; officerCode: string; fullName: string; designation: string; userId?: string; employeeRef?: string;
  email?: string; phone?: string; dscRef?: string; activeFrom?: string; activeTo?: string;
};
type UpdateP = Base & {
  id: string; expectedVersion: number; fullName?: string; designation?: string; userId?: string | null; employeeRef?: string | null;
  email?: string | null; phone?: string | null; dscRef?: string | null; activeFrom?: string | null; activeTo?: string | null;
};
type DeactivateP = Base & { id: string; expectedVersion: number; today: string };
type ReactivateP = Base & { id: string; expectedVersion: number };
type AssignP = Base & Detail & {
  id: string; officerId: string; courtId: string; designation: string; assignmentType: string;
  effectiveFrom: string; effectiveTo?: string; delegatedByOfficerId?: string;
};
type EndP = Base & { id: string; expectedVersion: number; effectiveTo: string; reason?: string };
type TransferP = Base & Detail & {
  id: string; newId: string; expectedVersion: number; toCourtId: string; designation: string; effectiveFrom: string; effectiveTo?: string;
};
type SubstituteP = Base & Detail & {
  id: string; coveredAssignmentId: string; substituteOfficerId: string; designation: string; effectiveFrom: string; effectiveTo?: string;
};

type Ctx = { tenantId: string; actorId: string; correlationId: string };
type Tx = Parameters<typeof markProcessed>[0];

async function emit(
  tx: Tx, ctx: Ctx, topic: string, payload: Record<string, unknown>,
  audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  await enqueue(tx, { topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload });
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...audit, outcome: "success" },
  });
}

/** Lost optimistic-lock races and business-rule violations are permanent outcomes — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`OFFICER_VERSION_CONFLICT: ${e.message}`);
    if (e instanceof OfficerRuleError) throw new NonRetryableError(e.message);
    throw e;
  }
}

const detailRow = (p: Detail) => ({
  dscRef: p.dscRef ?? null, jurisdiction: p.jurisdiction ?? null, allocationRulesRef: p.allocationRulesRef ?? null,
  workloadLimit: p.workloadLimit ?? null, authorisationOrderRef: p.authorisationOrderRef ?? null,
  authorisationOrderDate: p.authorisationOrderDate ?? null, reason: p.reason ?? null,
});

/**
 * court-officer consumers — each handler is ONE tenant-scoped tx: markProcessed dedupe -> officer
 * ROW LOCK (serialises every mapping write for that officer, so the overlap check is race-free) ->
 * NonRetryable on not-found/invalid -> version-guarded write -> event + audit together.
 * History is never deleted: ending/transferring only closes a record (the DB trigger enforces it).
 */
export function registerCourtOfficerConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  const base = (msg: CommandEnvelope<Base>): Ctx => ({ tenantId: msg.payload.tenantId, actorId: msg.actorId, correlationId: msg.correlationId });

  register<RegisterP>(COMMANDS.registerOfficer, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      assertDesignationAllowed(p.designation, await service.resolveDesignationsTx(tx, p.tenantId));
      if (p.activeFrom && p.activeTo && p.activeTo < p.activeFrom) throw new OfficerRuleError("OFFICER_INVALID", "activeTo must not precede activeFrom");
      const inserted = await repo.insertOfficer(tx, {
        id: p.id, tenantId: p.tenantId, officerCode: p.officerCode, fullName: p.fullName, designation: p.designation,
        userId: p.userId ?? null, employeeRef: p.employeeRef ?? null, email: p.email ?? null, phone: p.phone ?? null,
        dscRef: p.dscRef ?? null, activeFrom: p.activeFrom ?? null, activeTo: p.activeTo ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (!inserted) throw new NonRetryableError(`OFFICER_CODE_EXISTS: ${p.officerCode}`);
      await emit(tx, ctx, EVENTS.officerRegistered, { officerId: p.id, officerCode: p.officerCode, designation: p.designation, action: "registered" },
        { action: "register_officer", resourceType: "court_officer", resourceId: p.id });
    }));
  });

  register<UpdateP>(COMMANDS.updateOfficer, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const cur = await repo.lockOfficerTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`OFFICER_NOT_FOUND: ${p.id}`);
      if (p.designation) assertDesignationAllowed(p.designation, await service.resolveDesignationsTx(tx, p.tenantId));
      const pick = <K extends keyof UpdateP & keyof typeof cur>(k: K) => (p[k] === undefined ? cur[k] : p[k]);
      const next = {
        fullName: p.fullName ?? cur.fullName, designation: p.designation ?? cur.designation,
        userId: pick("userId") as string | null, employeeRef: pick("employeeRef") as string | null,
        email: pick("email") as string | null, phone: pick("phone") as string | null, dscRef: pick("dscRef") as string | null,
        activeFrom: pick("activeFrom") as string | null, activeTo: pick("activeTo") as string | null,
      };
      if (next.activeFrom && next.activeTo && next.activeTo < next.activeFrom) throw new OfficerRuleError("OFFICER_INVALID", "activeTo must not precede activeFrom");
      await versionedUpdate(tx, courtOfficer, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { ...next, updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_officer",
      });
      await emit(tx, ctx, EVENTS.officerUpdated, { officerId: p.id, officerCode: cur.officerCode, designation: next.designation, action: "updated" },
        { action: "update_officer", resourceType: "court_officer", resourceId: p.id });
    }));
  });

  register<DeactivateP>(COMMANDS.deactivateOfficer, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const cur = await repo.lockOfficerTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`OFFICER_NOT_FOUND: ${p.id}`);
      if (cur.status === "inactive") return;
      if (await repo.countOpenAssignmentsTx(tx, p.tenantId, p.id, p.today) > 0) {
        throw new NonRetryableError("OFFICER_HAS_OPEN_ASSIGNMENTS: end or transfer the officer's assignments first");
      }
      await versionedUpdate(tx, courtOfficer, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { status: "inactive", updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_officer",
      });
      await emit(tx, ctx, EVENTS.officerDeactivated, { officerId: p.id, officerCode: cur.officerCode },
        { action: "deactivate_officer", resourceType: "court_officer", resourceId: p.id });
    }));
  });

  register<ReactivateP>(COMMANDS.reactivateOfficer, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const cur = await repo.lockOfficerTx(tx, p.tenantId, p.id);
      if (!cur) throw new NonRetryableError(`OFFICER_NOT_FOUND: ${p.id}`);
      if (cur.status === "active") return;
      await versionedUpdate(tx, courtOfficer, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { status: "active", updatedBy: msg.actorId, updatedAt: new Date() }, entity: "court_officer",
      });
      await emit(tx, ctx, EVENTS.officerReactivated, { officerId: p.id, officerCode: cur.officerCode },
        { action: "reactivate_officer", resourceType: "court_officer", resourceId: p.id });
    }));
  });

  register<AssignP>(COMMANDS.assignOfficer, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const officer = await repo.lockOfficerTx(tx, p.tenantId, p.officerId);
      if (!officer) throw new NonRetryableError(`OFFICER_NOT_FOUND: ${p.officerId}`);
      if (!(await repo.courtExistsTx(tx, p.tenantId, p.courtId))) throw new NonRetryableError(`COURT_NOT_FOUND: ${p.courtId}`);
      if (p.delegatedByOfficerId && !(await repo.getOfficerTx(tx, p.tenantId, p.delegatedByOfficerId))) {
        throw new NonRetryableError(`OFFICER_NOT_FOUND: delegating officer ${p.delegatedByOfficerId}`);
      }
      const effectiveTo = p.effectiveTo ?? null;
      assertPeriod(p.effectiveFrom, effectiveTo);
      assertDesignationAllowed(p.designation, await service.resolveDesignationsTx(tx, p.tenantId));
      assertOfficerAssignable(officer, p.effectiveFrom, effectiveTo);
      assertNoConflict(await repo.listAssignmentsByOfficerTx(tx, p.tenantId, p.officerId),
        { officerId: p.officerId, courtId: p.courtId, designation: p.designation, assignmentType: p.assignmentType, effectiveFrom: p.effectiveFrom, effectiveTo });
      await repo.insertAssignment(tx, {
        id: p.id, tenantId: p.tenantId, officerId: p.officerId, courtId: p.courtId, designation: p.designation,
        assignmentType: p.assignmentType, effectiveFrom: p.effectiveFrom, effectiveTo,
        delegatedByOfficerId: p.delegatedByOfficerId ?? null, ...detailRow(p), createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      const fact = { assignmentId: p.id, officerId: p.officerId, courtId: p.courtId, designation: p.designation, effectiveFrom: p.effectiveFrom, effectiveTo };
      const audit = { action: "assign_officer", resourceType: "court_officer_assignment", resourceId: p.id };
      if (p.assignmentType === "additional_charge") await emit(tx, ctx, EVENTS.officerAdditionalChargeSet, fact, { ...audit, action: "set_additional_charge" });
      else await emit(tx, ctx, EVENTS.officerAssigned, { ...fact, assignmentType: p.assignmentType }, audit);
    }));
  });

  register<EndP>(COMMANDS.endOfficerAssignment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const a0 = await repo.getAssignmentTx(tx, p.tenantId, p.id);
      if (!a0) throw new NonRetryableError(`ASSIGNMENT_NOT_FOUND: ${p.id}`);
      await repo.lockOfficerTx(tx, p.tenantId, a0.officerId);
      const a = await repo.getAssignmentTx(tx, p.tenantId, p.id);
      if (!a) throw new NonRetryableError(`ASSIGNMENT_NOT_FOUND: ${p.id}`);
      assertEndable(a, p.effectiveTo);
      await versionedUpdate(tx, courtOfficerAssignment, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { effectiveTo: p.effectiveTo, endedAt: new Date(), endedBy: msg.actorId, endReason: "ended", reason: p.reason ?? a.reason, updatedBy: msg.actorId, updatedAt: new Date() },
        entity: "court_officer_assignment",
      });
      await emit(tx, ctx, EVENTS.officerAssignmentEnded,
        { assignmentId: p.id, officerId: a.officerId, courtId: a.courtId, effectiveTo: p.effectiveTo, endReason: "ended" },
        { action: "end_officer_assignment", resourceType: "court_officer_assignment", resourceId: p.id });
    }));
  });

  register<TransferP>(COMMANDS.transferOfficer, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const a0 = await repo.getAssignmentTx(tx, p.tenantId, p.id);
      if (!a0) throw new NonRetryableError(`ASSIGNMENT_NOT_FOUND: ${p.id}`);
      const officer = await repo.lockOfficerTx(tx, p.tenantId, a0.officerId);
      if (!officer) throw new NonRetryableError(`OFFICER_NOT_FOUND: ${a0.officerId}`);
      const a = await repo.getAssignmentTx(tx, p.tenantId, p.id);
      if (!a) throw new NonRetryableError(`ASSIGNMENT_NOT_FOUND: ${p.id}`);
      if (a.assignmentType === "substitute") throw new OfficerRuleError("ASSIGNMENT_INVALID", "a substitute assignment cannot be transferred");
      if (p.toCourtId === a.courtId && p.designation === a.designation) throw new OfficerRuleError("ASSIGNMENT_INVALID", "a transfer must change the court or the designation");
      if (!(await repo.courtExistsTx(tx, p.tenantId, p.toCourtId))) throw new NonRetryableError(`COURT_NOT_FOUND: ${p.toCourtId}`);
      const effectiveTo = p.effectiveTo ?? null;
      const closeOn = transferCloseDate(a, p.effectiveFrom);
      assertPeriod(p.effectiveFrom, effectiveTo);
      assertDesignationAllowed(p.designation, await service.resolveDesignationsTx(tx, p.tenantId));
      assertOfficerAssignable(officer, p.effectiveFrom, effectiveTo);
      assertNoConflict(await repo.listAssignmentsByOfficerTx(tx, p.tenantId, a.officerId),
        { officerId: a.officerId, courtId: p.toCourtId, designation: p.designation, assignmentType: a.assignmentType, effectiveFrom: p.effectiveFrom, effectiveTo }, a.id);
      // 1) close the predecessor (history kept) ... 2) open its successor, linked back to it — one tx.
      await versionedUpdate(tx, courtOfficerAssignment, {
        id: a.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
        set: { effectiveTo: closeOn, endedAt: new Date(), endedBy: msg.actorId, endReason: "transferred", updatedBy: msg.actorId, updatedAt: new Date() },
        entity: "court_officer_assignment",
      });
      await repo.insertAssignment(tx, {
        id: p.newId, tenantId: p.tenantId, officerId: a.officerId, courtId: p.toCourtId, designation: p.designation,
        assignmentType: a.assignmentType, effectiveFrom: p.effectiveFrom, effectiveTo,
        predecessorAssignmentId: a.id, delegatedByOfficerId: a.delegatedByOfficerId,
        ...detailRow(p),
        dscRef: p.dscRef ?? a.dscRef, jurisdiction: p.jurisdiction ?? null, allocationRulesRef: p.allocationRulesRef ?? a.allocationRulesRef,
        workloadLimit: p.workloadLimit ?? a.workloadLimit, reason: p.reason ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, ctx, EVENTS.officerTransferred,
        { officerId: a.officerId, fromAssignmentId: a.id, toAssignmentId: p.newId, fromCourtId: a.courtId, toCourtId: p.toCourtId, designation: p.designation, effectiveFrom: p.effectiveFrom },
        { action: "transfer_officer", resourceType: "court_officer_assignment", resourceId: a.id });
    }));
  });

  register<SubstituteP>(COMMANDS.setOfficerSubstitute, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = base(msg);
      const sub = await repo.lockOfficerTx(tx, p.tenantId, p.substituteOfficerId);
      if (!sub) throw new NonRetryableError(`OFFICER_NOT_FOUND: ${p.substituteOfficerId}`);
      const orig = await repo.getAssignmentTx(tx, p.tenantId, p.coveredAssignmentId);
      if (!orig) throw new NonRetryableError(`ASSIGNMENT_NOT_FOUND: ${p.coveredAssignmentId}`);
      if (orig.assignmentType === "substitute" || orig.officerId === sub.id) throw new OfficerRuleError("ASSIGNMENT_INVALID", "invalid substitute target");
      const effectiveTo = p.effectiveTo ?? null;
      assertSubstituteWithin(orig, p.effectiveFrom, effectiveTo);
      assertDesignationAllowed(p.designation, await service.resolveDesignationsTx(tx, p.tenantId));
      assertOfficerAssignable(sub, p.effectiveFrom, effectiveTo);
      assertNoConflict(await repo.listAssignmentsByOfficerTx(tx, p.tenantId, sub.id),
        { officerId: sub.id, courtId: orig.courtId, designation: p.designation, assignmentType: "substitute", effectiveFrom: p.effectiveFrom, effectiveTo });
      await repo.insertAssignment(tx, {
        id: p.id, tenantId: p.tenantId, officerId: sub.id, courtId: orig.courtId, designation: p.designation,
        assignmentType: "substitute", effectiveFrom: p.effectiveFrom, effectiveTo,
        substituteForAssignmentId: orig.id, substituteForOfficerId: orig.officerId, ...detailRow(p),
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await emit(tx, ctx, EVENTS.officerSubstituteSet,
        { assignmentId: p.id, coveredAssignmentId: orig.id, coveredOfficerId: orig.officerId, substituteOfficerId: sub.id, courtId: orig.courtId, designation: p.designation, effectiveFrom: p.effectiveFrom, effectiveTo },
        { action: "set_officer_substitute", resourceType: "court_officer_assignment", resourceId: p.id });
    }));
  });
}

