import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import { httpError, type ErrorCode } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { deterministicId, COURT_NAMESPACE } from "../court-registry/domain.js";
import { istDateOf } from "../limitation-sla/domain.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import {
  deriveOfficerId, deriveAssignmentId, assertDesignationAllowed, assertOfficerAssignable, assertPeriod,
  assertNoConflict, assertEndable, transferCloseDate, assertSubstituteWithin, OfficerRuleError,
} from "./domain.js";
import {
  registerOfficerBody, updateOfficerBody, versionBody, assignBody, additionalChargeBody, endAssignmentBody,
  transferBody, substituteBody,
  type RegisterOfficerBody, type UpdateOfficerBody, type VersionBody, type AssignBody, type AdditionalChargeBody,
  type EndAssignmentBody, type TransferBody, type SubstituteBody,
} from "./validators.js";

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId,
    correlationId: ctx.correlationId, schemaVersion: "1.0", payload: { ...payload, tenantId: ctx.tenantId },
  });
}
const mid = (ctx: RequestContext, key: string): string => deterministicId(COURT_NAMESPACE, `${ctx.tenantId}:${key}`);

/** Rule violations found by the synchronous pre-check become HTTP errors (the consumer re-checks authoritatively). */
async function rules<T>(fn: () => T | Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof OfficerRuleError) throw httpError(e.code as ErrorCode, e.message);
    throw e;
  }
}

const drop = <T extends Record<string, unknown>>(o: T): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

async function needOfficer(ctx: RequestContext, id: string) {
  const o = await repo.getOfficer(ctx.tenantId, id);
  if (!o) throw httpError("OFFICER_NOT_FOUND", `Officer not found: ${id}`);
  return o;
}
function checkOfficerVersion(cur: { version: number }, expected: number): void {
  if (cur.version !== expected) throw httpError("OFFICER_VERSION_CONFLICT", `Expected version ${expected}, found ${cur.version}`);
}
async function needAssignment(ctx: RequestContext, id: string) {
  const a = await repo.getAssignment(ctx.tenantId, id);
  if (!a) throw httpError("ASSIGNMENT_NOT_FOUND", `Assignment not found: ${id}`);
  return a;
}
function checkAssignmentVersion(cur: { version: number }, expected: number): void {
  if (cur.version !== expected) throw httpError("ASSIGNMENT_VERSION_CONFLICT", `Expected version ${expected}, found ${cur.version}`);
}

/** Shared read for designation + court + existing mappings — one scopedRead, no nesting. */
async function loadAssignContext(ctx: RequestContext, officerId: string, courtIds: string[]) {
  return scopedRead(async (tx) => ({
    designations: await service.resolveDesignationsTx(tx, ctx.tenantId),
    existing: await repo.listAssignmentsByOfficerTx(tx, ctx.tenantId, officerId),
    courtsOk: await Promise.all(courtIds.map((c) => repo.courtExistsTx(tx, ctx.tenantId, c))),
  }));
}

// ─── Officer master ─────────────────────────────────────────────────────────────

export async function registerOfficer(ctx: RequestContext, input: RegisterOfficerBody) {
  const b = registerOfficerBody.parse(input);
  const id = deriveOfficerId(ctx.tenantId, b.officerCode);
  if (await repo.getOfficer(ctx.tenantId, id)) throw httpError("OFFICER_CODE_EXISTS", `Officer code already registered: ${b.officerCode}`);
  await rules(async () => assertDesignationAllowed(b.designation, await scopedRead((tx) => service.resolveDesignationsTx(tx, ctx.tenantId))));
  await publish(ctx, COMMANDS.registerOfficer, id, { id, ...drop({ ...b, officerCode: b.officerCode.trim() }) });
  return { accepted: true as const, officerId: id };
}

export async function updateOfficer(ctx: RequestContext, id: string, input: UpdateOfficerBody) {
  const b = updateOfficerBody.parse(input);
  const cur = await needOfficer(ctx, id);
  checkOfficerVersion(cur, b.expectedVersion);
  if (b.designation) {
    const d = b.designation;
    await rules(async () => assertDesignationAllowed(d, await scopedRead((tx) => service.resolveDesignationsTx(tx, ctx.tenantId))));
  }
  const from = b.activeFrom === undefined ? cur.activeFrom : b.activeFrom;
  const to = b.activeTo === undefined ? cur.activeTo : b.activeTo;
  if (from && to && to < from) throw httpError("OFFICER_INVALID", "activeTo must not precede activeFrom");
  await publish(ctx, COMMANDS.updateOfficer, mid(ctx, `officer-update:${id}:${b.expectedVersion}`), { id, ...b });
  return { accepted: true as const, officerId: id };
}

export async function deactivateOfficer(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await needOfficer(ctx, id);
  checkOfficerVersion(cur, b.expectedVersion);
  const today = istDateOf(new Date());
  const open = await scopedRead((tx) => repo.countOpenAssignmentsTx(tx, ctx.tenantId, id, today));
  if (open > 0) throw httpError("OFFICER_HAS_OPEN_ASSIGNMENTS", `Officer holds ${open} open assignment(s); end or transfer them first`);
  await publish(ctx, COMMANDS.deactivateOfficer, mid(ctx, `officer-deactivate:${id}:${b.expectedVersion}`), { id, expectedVersion: b.expectedVersion, today });
  return { accepted: true as const, officerId: id };
}

export async function reactivateOfficer(ctx: RequestContext, id: string, input: VersionBody) {
  const b = versionBody.parse(input);
  const cur = await needOfficer(ctx, id);
  checkOfficerVersion(cur, b.expectedVersion);
  await publish(ctx, COMMANDS.reactivateOfficer, mid(ctx, `officer-reactivate:${id}:${b.expectedVersion}`), { id, expectedVersion: b.expectedVersion });
  return { accepted: true as const, officerId: id };
}

// ─── Assignment lifecycle ───────────────────────────────────────────────────────

export async function assignOfficer(ctx: RequestContext, officerId: string, input: AssignBody | (AdditionalChargeBody & { assignmentType: "additional_charge" })) {
  const b = assignBody.parse(input);
  const officer = await needOfficer(ctx, officerId);
  const designation = b.designation ?? officer.designation;
  const effectiveTo = b.effectiveTo ?? null;
  const c = await loadAssignContext(ctx, officerId, [b.courtId]);
  if (!c.courtsOk[0]) throw httpError("COURT_NOT_FOUND", `Court not found: ${b.courtId}`);
  await rules(() => {
    assertPeriod(b.effectiveFrom, effectiveTo);
    assertDesignationAllowed(designation, c.designations);
    assertOfficerAssignable(officer, b.effectiveFrom, effectiveTo);
    assertNoConflict(c.existing, { officerId, courtId: b.courtId, designation, assignmentType: b.assignmentType, effectiveFrom: b.effectiveFrom, effectiveTo });
  });
  if (b.delegatedByOfficerId) await needOfficer(ctx, b.delegatedByOfficerId);
  const id = deriveAssignmentId(ctx.tenantId, { officerId, courtId: b.courtId, designation, assignmentType: b.assignmentType, effectiveFrom: b.effectiveFrom });
  await publish(ctx, COMMANDS.assignOfficer, id, { id, officerId, ...drop({ ...b, designation, effectiveTo: b.effectiveTo }) });
  return { accepted: true as const, assignmentId: id };
}

export async function setAdditionalCharge(ctx: RequestContext, officerId: string, input: AdditionalChargeBody) {
  const b = additionalChargeBody.parse(input);
  return assignOfficer(ctx, officerId, { ...b, assignmentType: "additional_charge" });
}

export async function endAssignment(ctx: RequestContext, assignmentId: string, input: EndAssignmentBody) {
  const b = endAssignmentBody.parse(input);
  const cur = await needAssignment(ctx, assignmentId);
  checkAssignmentVersion(cur, b.expectedVersion);
  await rules(() => assertEndable(cur, b.effectiveTo));
  await publish(ctx, COMMANDS.endOfficerAssignment, mid(ctx, `officer-assignment-end:${assignmentId}:${b.expectedVersion}`), { id: assignmentId, ...b });
  return { accepted: true as const, assignmentId };
}

export async function transferAssignment(ctx: RequestContext, assignmentId: string, input: TransferBody) {
  const b = transferBody.parse(input);
  const cur = await needAssignment(ctx, assignmentId);
  checkAssignmentVersion(cur, b.expectedVersion);
  if (cur.assignmentType === "substitute") throw httpError("ASSIGNMENT_INVALID", "a substitute assignment cannot be transferred; end it instead");
  const officer = await needOfficer(ctx, cur.officerId);
  const designation = b.designation ?? cur.designation;
  const effectiveTo = b.effectiveTo ?? null;
  if (b.toCourtId === cur.courtId && designation === cur.designation) {
    throw httpError("ASSIGNMENT_INVALID", "a transfer must change the court or the designation");
  }
  const c = await loadAssignContext(ctx, cur.officerId, [b.toCourtId]);
  if (!c.courtsOk[0]) throw httpError("COURT_NOT_FOUND", `Court not found: ${b.toCourtId}`);
  await rules(() => {
    transferCloseDate(cur, b.effectiveFrom);
    assertPeriod(b.effectiveFrom, effectiveTo);
    assertDesignationAllowed(designation, c.designations);
    assertOfficerAssignable(officer, b.effectiveFrom, effectiveTo);
    assertNoConflict(c.existing, { officerId: cur.officerId, courtId: b.toCourtId, designation, assignmentType: cur.assignmentType, effectiveFrom: b.effectiveFrom, effectiveTo }, cur.id);
  });
  const newId = deriveAssignmentId(ctx.tenantId, { officerId: cur.officerId, courtId: b.toCourtId, designation, assignmentType: cur.assignmentType, effectiveFrom: b.effectiveFrom });
  await publish(ctx, COMMANDS.transferOfficer, mid(ctx, `officer-transfer:${assignmentId}:${b.expectedVersion}`),
    { id: assignmentId, newId, ...drop({ ...b, designation, effectiveTo: b.effectiveTo }) });
  return { accepted: true as const, assignmentId, newAssignmentId: newId };
}

export async function setSubstitute(ctx: RequestContext, assignmentId: string, input: SubstituteBody) {
  const b = substituteBody.parse(input);
  const orig = await needAssignment(ctx, assignmentId);
  if (orig.assignmentType === "substitute") throw httpError("ASSIGNMENT_INVALID", "a substitute assignment cannot itself be covered");
  if (b.substituteOfficerId === orig.officerId) throw httpError("ASSIGNMENT_INVALID", "an officer cannot substitute for themselves");
  const sub = await needOfficer(ctx, b.substituteOfficerId);
  const designation = b.designation ?? orig.designation;
  const effectiveTo = b.effectiveTo ?? null;
  const c = await loadAssignContext(ctx, sub.id, []);
  await rules(() => {
    assertSubstituteWithin(orig, b.effectiveFrom, effectiveTo);
    assertDesignationAllowed(designation, c.designations);
    assertOfficerAssignable(sub, b.effectiveFrom, effectiveTo);
    assertNoConflict(c.existing, { officerId: sub.id, courtId: orig.courtId, designation, assignmentType: "substitute", effectiveFrom: b.effectiveFrom, effectiveTo });
  });
  const id = deriveAssignmentId(ctx.tenantId, { officerId: sub.id, courtId: orig.courtId, designation, assignmentType: "substitute", effectiveFrom: b.effectiveFrom });
  await publish(ctx, COMMANDS.setOfficerSubstitute, id, {
    id, coveredAssignmentId: assignmentId, ...drop({ ...b, designation, effectiveTo: b.effectiveTo }),
  });
  return { accepted: true as const, assignmentId: id, coveredAssignmentId: assignmentId };
}
