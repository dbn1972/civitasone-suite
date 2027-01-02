import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { idempotentId } from "@civitasone/auth";
import { queue } from "../../shared/infra.js";
import { scopedRead } from "../../shared/db.js";
import { HttpError } from "../../shared/context.js";
import { COMMANDS } from "../../topics.js";
import * as repo from "./repo.js";
import { checkAdvanceEligibility, decideDisburse, decideSanction, maxEligibleMinor } from "./policy.js";
import type { ApplyAdvanceBody, DisburseAdvanceBody, ForecloseAdvanceBody, RejectAdvanceBody, SanctionAdvanceBody, SetAdvanceTypeBody } from "./validators.js";

const AUDIT_TOPIC = "audit.event.record";
export type Accepted = { id: string; status: string; correlationId: string };
const accepted = (ctx: RequestContext, id: string): Accepted => ({ id, status: "accepted", correlationId: ctx.correlationId });

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0", payload,
  });
}

/** Eligibility evaluated in the request path (immediate 422); consumer.ts re-runs it under an employee lock. */
export async function evaluateEligibility(
  ctx: RequestContext, body: ApplyAdvanceBody, basicPayMinor: bigint | null,
): Promise<{ rule: NonNullable<Awaited<ReturnType<typeof repo.loadRule>>>; result: ReturnType<typeof checkAdvanceEligibility> }> {
  return scopedRead(async (tx) => {
    const rule = await repo.loadRule(tx, ctx.tenantId, body.typeCode);
    if (!rule) throw new HttpError(422, "ADVANCE_TYPE_UNKNOWN", `no advance type '${body.typeCode}'`);
    const [activeSameType, existingMonthlyMinor, grossMinor] = await Promise.all([
      repo.countActiveOfType(tx, ctx.tenantId, body.employeeId, body.typeCode),
      repo.existingMonthlyCommitment(tx, ctx.tenantId, body.employeeId, null),
      repo.latestGrossMinor(tx, ctx.tenantId, body.employeeId),
    ]);
    const result = checkAdvanceEligibility({
      rule, requestedMinor: BigInt(body.requestedMinor), principalInstalments: body.principalInstalments,
      basicPayMinor, activeSameType, existingMonthlyMinor, grossMinor,
    });
    return { rule, result };
  });
}

export async function applyAdvance(
  ctx: RequestContext, body: ApplyAdvanceBody, pay: { basicPayMinor: bigint | null; payLevel: number | null },
): Promise<Accepted> {
  const id = idempotentId(ctx);
  const { result } = await evaluateEligibility(ctx, body, pay.basicPayMinor);
  if (!result.eligible) throw new HttpError(422, "ADVANCE_NOT_ELIGIBLE", result.issues.map((i) => `${i.code}: ${i.message}`).join("; "));
  await publish(ctx, COMMANDS.advanceApply, id, {
    id, tenantId: ctx.tenantId, ...body,
    basicPayMinor: pay.basicPayMinor === null ? null : pay.basicPayMinor.toString(), payLevel: pay.payLevel,
  });
  return accepted(ctx, id);
}

async function deniedAudit(ctx: RequestContext, action: string, id: string, employeeId: string, code: string): Promise<void> {
  // A blocked segregation-of-duties attempt is itself audit-worthy (queue-first, no Postgres write in the request path).
  await publish(ctx, AUDIT_TOPIC, randomUUID(), {
    service: "payroll", action, resourceType: "advance", resourceId: id, outcome: "denied", denialCode: code, employeeId,
  });
}

export async function sanctionAdvance(
  ctx: RequestContext, id: string, body: SanctionAdvanceBody, actorEmployeeId: string | null,
): Promise<Accepted> {
  const adv = await scopedRead((tx) => repo.getAdvance(tx, ctx.tenantId, id));
  if (!adv) throw new HttpError(404, "NOT_FOUND", "advance not found");
  const decision = decideSanction(adv, ctx.actorId, actorEmployeeId);
  if (!decision.allowed) {
    if (decision.code === "SELF_SANCTION_FORBIDDEN") await deniedAudit(ctx, "sanction", id, adv.employeeId, decision.code);
    throw new HttpError(decision.status, decision.code, decision.message);
  }
  const rule = await scopedRead((tx) => repo.loadRule(tx, ctx.tenantId, adv.typeCode));
  if (!rule) throw new HttpError(422, "ADVANCE_TYPE_UNKNOWN", `no advance type '${adv.typeCode}'`);
  const sanctioned = body.sanctionedMinor === undefined ? adv.requestedMinor : BigInt(body.sanctionedMinor);
  const max = maxEligibleMinor(rule, adv.basicPayMinor);
  if (sanctioned > adv.requestedMinor) throw new HttpError(422, "SANCTION_EXCEEDS_REQUEST", "the sanctioned amount cannot exceed the amount requested");
  if (max !== null && sanctioned > max) throw new HttpError(422, "EXCEEDS_SANCTION_LIMIT", `sanctioned ${sanctioned} paise exceeds the ${rule.name} limit of ${max} paise`);
  if ((body.principalInstalments ?? adv.principalInstalments) > rule.maxPrincipalInstalments) {
    throw new HttpError(422, "TOO_MANY_INSTALMENTS", `at most ${rule.maxPrincipalInstalments} principal instalments for ${rule.name}`);
  }
  if (rule.interestRateBps > 0 && Math.min(body.interestInstalments ?? rule.maxInterestInstalments, rule.maxInterestInstalments) < 1) {
    throw new HttpError(422, "INTEREST_INSTALMENTS_REQUIRED", `${rule.name} bears interest, so at least one interest instalment is required`);
  }
  await publish(ctx, COMMANDS.advanceSanction, randomUUID(), { tenantId: ctx.tenantId, id, ...body, actorEmployeeId });
  return accepted(ctx, id);
}

export async function rejectAdvance(ctx: RequestContext, id: string, body: RejectAdvanceBody): Promise<Accepted> {
  const adv = await scopedRead((tx) => repo.getAdvance(tx, ctx.tenantId, id));
  if (!adv) throw new HttpError(404, "NOT_FOUND", "advance not found");
  if (adv.status !== "applied") throw new HttpError(409, "ADVANCE_NOT_PENDING", `advance in status '${adv.status}' cannot be rejected`);
  await publish(ctx, COMMANDS.advanceReject, randomUUID(), { tenantId: ctx.tenantId, id, ...body });
  return accepted(ctx, id);
}

export async function disburseAdvance(ctx: RequestContext, id: string, body: DisburseAdvanceBody, actorEmployeeId: string | null): Promise<Accepted> {
  const adv = await scopedRead((tx) => repo.getAdvance(tx, ctx.tenantId, id));
  if (!adv) throw new HttpError(404, "NOT_FOUND", "advance not found");
  if (adv.status !== "sanctioned") throw new HttpError(409, "ADVANCE_NOT_DISBURSABLE", `advance in status '${adv.status}' cannot be disbursed`);
  const decision = decideDisburse(adv, ctx.actorId, actorEmployeeId);
  if (!decision.allowed) {
    await deniedAudit(ctx, "disburse", id, adv.employeeId, decision.code);
    throw new HttpError(403, decision.code, decision.message);
  }
  await publish(ctx, COMMANDS.advanceDisburse, randomUUID(), { tenantId: ctx.tenantId, id, ...body, actorEmployeeId });
  return accepted(ctx, id);
}

export async function forecloseAdvance(ctx: RequestContext, id: string, body: ForecloseAdvanceBody): Promise<Accepted> {
  const adv = await scopedRead((tx) => repo.getAdvance(tx, ctx.tenantId, id));
  if (!adv) throw new HttpError(404, "NOT_FOUND", "advance not found");
  if (adv.status !== "disbursed") throw new HttpError(409, "ADVANCE_NOT_FORECLOSABLE", `advance in status '${adv.status}' cannot be foreclosed`);
  await publish(ctx, COMMANDS.advanceForeclose, randomUUID(), { tenantId: ctx.tenantId, id, ...body });
  return accepted(ctx, id);
}

export async function setAdvanceType(ctx: RequestContext, code: string, body: SetAdvanceTypeBody): Promise<Accepted> {
  const id = randomUUID();
  await publish(ctx, COMMANDS.advanceTypeSet, id, { id, tenantId: ctx.tenantId, code, ...body });
  return accepted(ctx, id);
}
