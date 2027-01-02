import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { idempotentId } from "@civitasone/auth";
import { queue } from "../../shared/infra.js";
import { scopedRead } from "../../shared/db.js";
import { HttpError } from "../../shared/context.js";
import { COMMANDS } from "../../topics.js";
import * as repo from "./repo.js";
import { effectiveRules } from "./entitlement-rules.js";
import { claimProvisional, computeEntitlement, decideClaimSanction, decideClaimVerify, normChildRef, type ClaimDetails, type EntitlementResult } from "./entitlement.js";
import type { RecordPaymentBody, RejectClaimBody, SanctionClaimBody, SetRuleBody, SubmitClaimBody, VerifyClaimBody } from "./validators.js";

const AUDIT_TOPIC = "audit.event.record";
export type Accepted = { id: string; status: string; correlationId: string };
const accepted = (ctx: RequestContext, id: string): Accepted => ({ id, status: "accepted", correlationId: ctx.correlationId });

async function publish(ctx: RequestContext, topic: string, messageId: string, payload: Record<string, unknown>): Promise<void> {
  await queue.publish(topic, {
    messageId, type: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0", payload,
  });
}

/** Entitlement in the request path: the same pure computation the consumer re-runs under an employee lock. */
export async function previewClaim(ctx: RequestContext, body: SubmitClaimBody, payLevel: number): Promise<{ result: EntitlementResult; provisional: boolean }> {
  return scopedRead(async (tx) => {
    const overrides = await repo.loadOverrides(tx, ctx.tenantId);
    const partial = body.claimType === "ltc" ? (await import("./entitlement.js")).ltcBlockYear(body.details.journeyDate) : null;
    const prior = await repo.priorUsage(tx, ctx.tenantId, body.employeeId, {
      blockYear: partial, academicYear: body.claimType === "cea" ? body.details.academicYear : null,
      childRef: body.claimType === "cea" ? normChildRef(body.details.childRef) : null, excludeId: null,
    });
    const result = computeEntitlement(body.claimType, payLevel, body.details as ClaimDetails, effectiveRules(overrides), prior);
    return { result, provisional: claimProvisional(body.claimType, body.details, overrides) };
  });
}

export async function submitClaim(ctx: RequestContext, body: SubmitClaimBody, payLevel: number): Promise<Accepted> {
  const id = idempotentId(ctx);
  const { result } = await previewClaim(ctx, body, payLevel);
  if (result.issues.length > 0) throw new HttpError(422, "CLAIM_NOT_ADMISSIBLE", result.issues.map((i) => `${i.code}: ${i.message}`).join("; "));
  await publish(ctx, COMMANDS.claimSubmit, id, { id, tenantId: ctx.tenantId, ...body, payLevel });
  return accepted(ctx, id);
}

export async function verifyClaim(ctx: RequestContext, id: string, body: VerifyClaimBody, actorEmployeeId: string | null): Promise<Accepted> {
  const claim = await scopedRead((tx) => repo.getClaim(tx, ctx.tenantId, id));
  if (!claim) throw new HttpError(404, "NOT_FOUND", "claim not found");
  const decision = decideClaimVerify(claim, ctx.actorId, actorEmployeeId);
  if (!decision.allowed) {
    if (decision.code === "SELF_VERIFY_FORBIDDEN") {
      await publish(ctx, AUDIT_TOPIC, randomUUID(), {
        service: "payroll", action: "verify", resourceType: "claim", resourceId: id, outcome: "denied", denialCode: decision.code, employeeId: claim.employeeId,
      });
    }
    throw new HttpError(decision.status, decision.code, decision.message);
  }
  await publish(ctx, COMMANDS.claimVerify, randomUUID(), { tenantId: ctx.tenantId, id, ...body, actorEmployeeId });
  return accepted(ctx, id);
}

export async function sanctionClaim(ctx: RequestContext, id: string, body: SanctionClaimBody, actorEmployeeId: string | null): Promise<Accepted> {
  const claim = await scopedRead((tx) => repo.getClaim(tx, ctx.tenantId, id));
  if (!claim) throw new HttpError(404, "NOT_FOUND", "claim not found");
  const decision = decideClaimSanction(claim, ctx.actorId, actorEmployeeId);
  if (!decision.allowed) {
    if (decision.code === "SELF_SANCTION_FORBIDDEN") {
      await publish(ctx, AUDIT_TOPIC, randomUUID(), {
        service: "payroll", action: "sanction", resourceType: "claim", resourceId: id, outcome: "denied", denialCode: decision.code, employeeId: claim.employeeId,
      });
    }
    throw new HttpError(decision.status, decision.code, decision.message);
  }
  if (body.approvedMinor !== undefined && BigInt(body.approvedMinor) > claim.entitlementMinor) {
    throw new HttpError(422, "APPROVED_EXCEEDS_ENTITLEMENT", `approved amount exceeds the computed entitlement of ${claim.entitlementMinor} paise`);
  }
  if (claim.entitlementMinor <= 0n) throw new HttpError(422, "NOTHING_ENTITLED", "the computed entitlement is nil, so there is nothing to sanction");
  await publish(ctx, COMMANDS.claimSanction, randomUUID(), { tenantId: ctx.tenantId, id, ...body, actorEmployeeId });
  return accepted(ctx, id);
}

export async function rejectClaim(ctx: RequestContext, id: string, body: RejectClaimBody): Promise<Accepted> {
  const claim = await scopedRead((tx) => repo.getClaim(tx, ctx.tenantId, id));
  if (!claim) throw new HttpError(404, "NOT_FOUND", "claim not found");
  if (claim.status !== "submitted" && claim.status !== "verified") throw new HttpError(409, "CLAIM_NOT_PENDING", `claim in status '${claim.status}' cannot be rejected`);
  await publish(ctx, COMMANDS.claimReject, randomUUID(), { tenantId: ctx.tenantId, id, ...body });
  return accepted(ctx, id);
}

export async function recordClaimPayment(ctx: RequestContext, id: string, body: RecordPaymentBody): Promise<Accepted> {
  const claim = await scopedRead((tx) => repo.getClaim(tx, ctx.tenantId, id));
  if (!claim) throw new HttpError(404, "NOT_FOUND", "claim not found");
  if (claim.status !== "sanctioned") throw new HttpError(409, "CLAIM_NOT_SANCTIONED", `claim in status '${claim.status}' has no sanctioned payment to record`);
  await publish(ctx, COMMANDS.claimRecordPayment, randomUUID(), { tenantId: ctx.tenantId, id, ...body });
  return accepted(ctx, id);
}

export async function setClaimRule(ctx: RequestContext, code: string, body: SetRuleBody): Promise<Accepted> {
  const id = randomUUID();
  await publish(ctx, COMMANDS.claimRuleSet, id, { id, tenantId: ctx.tenantId, code, ...body });
  return accepted(ctx, id);
}
