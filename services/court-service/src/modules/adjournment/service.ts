/**
 * adjournment service — transactional building blocks shared by the command pre-check, the
 * consumer and the read routes. Every function takes the CALLER's tx (no nesting).
 * All limits/vocabulary come from config-registry (§47); the wall clock is injected.
 */
import { enqueue } from "../../shared/outbox.js";
import * as configRepo from "../config-registry/repo.js";
import { effectiveAllowed } from "../config-registry/domain.js";
import { istDateOf } from "../limitation-sla/domain.js";
import * as repo from "./repo.js";
import {
  ADJOURNMENT_REQUESTER_NAMESPACE, ADJOURNMENT_POLICY_NAMESPACE, DEFAULT_REQUESTER_KINDS,
  adjournmentPolicyConfigKeys, resolveAdjournmentPolicy, computeImpact, evaluateAlerts,
  type AdjournmentPolicy, type AdjournmentImpact, type AlertFlag,
} from "./domain.js";

export type Tx = repo.Writer;
export type EventCtx = { tenantId: string; actorId: string; correlationId: string };

/** Domain event + audit-chain record, in the caller's tx. */
export async function emit(
  tx: Tx, ctx: EventCtx, topic: string, payload: Record<string, unknown>,
  audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  await enqueue(tx as never, {
    topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload,
  });
  await auditOnly(tx, ctx, audit);
}

/** Audit-chain record with no domain event (e.g. an amendment). */
export async function auditOnly(
  tx: Tx, ctx: EventCtx, audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  await enqueue(tx as never, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...audit, outcome: "success" },
  });
}

export async function loadAllowedRequesterKinds(tx: Tx, tenantId: string): Promise<Set<string>> {
  const configured = await configRepo.listActiveKeys(tx as never, tenantId, ADJOURNMENT_REQUESTER_NAMESPACE);
  return effectiveAllowed(configured, DEFAULT_REQUESTER_KINDS);
}

export async function loadPolicy(tx: Tx, tenantId: string, caseType: string | null): Promise<AdjournmentPolicy> {
  const values: unknown[] = [];
  for (const key of adjournmentPolicyConfigKeys(caseType)) {
    values.push(await configRepo.getConfigValueOnTx(tx as never, tenantId, ADJOURNMENT_POLICY_NAMESPACE, key));
  }
  return resolveAdjournmentPolicy(values);
}

export type Evaluation = { flags: AlertFlag[]; impact: AdjournmentImpact | null; policy: AdjournmentPolicy; previousApprovedCount: number };

/**
 * Gather the read-only context (policy, counts, SLA, limitation, reserved order) and evaluate
 * the alert flags + impact for an adjournment. `nextHearingDate` null ⇒ no impact yet.
 * `excludeId` excludes the adjournment itself from the counts (decision time).
 */
export async function evaluate(
  tx: Tx, input: {
    tenantId: string; caseId: string; hearingDate: string | null; nextHearingDate: string | null; asOf: string;
    requester: { partyId: string | null; kind: string }; excludeId?: string; includeCurrentInRequesterCount: boolean;
  },
): Promise<Evaluation> {
  const c = await repo.getCaseRefTx(tx, input.tenantId, input.caseId);
  const policy = await loadPolicy(tx, input.tenantId, c?.caseType ?? null);
  const previousApprovedCount = await repo.countApprovedByCaseTx(tx, input.tenantId, input.caseId, input.excludeId);
  const others = await repo.countRequesterOnCaseTx(tx, input.tenantId, input.caseId, input.requester, input.excludeId);
  const requesterCount = others + (input.includeCurrentInRequesterCount ? 1 : 0);
  const reservedOn = await repo.getOpenReservedOnTx(tx, input.tenantId, input.caseId);
  let impact: AdjournmentImpact | null = null;
  if (input.nextHearingDate) {
    impact = computeImpact({
      hearingDate: input.hearingDate, nextHearingDate: input.nextHearingDate,
      sla: (await repo.getDisposalSlaTx(tx, input.tenantId, input.caseId)) ?? null,
      limitationDueDate: await repo.getNearestLimitationDueTx(tx, input.tenantId, input.caseId),
    });
  }
  const flags = evaluateAlerts({
    policy, previousApprovedCount, requesterCount, caseFilingDate: c?.filingDate ?? null,
    reservedOn, impact, asOf: input.asOf,
  });
  return { flags, impact, policy, previousApprovedCount };
}

/** IST date of a hearing's scheduled instant (courts run on IST). */
export function hearingDateOf(scheduled: Date | null): string | null {
  return scheduled ? istDateOf(scheduled) : null;
}

/** Case-level alert summary for the read API: current flags derived from the case's adjournment history. */
export async function caseAlertSummary(
  tx: Tx, tenantId: string, caseId: string,
  rows: { status: string; requestedByKind: string; requestingPartyId: string | null; alertFlags: string[] }[], asOf: string,
): Promise<{ approvedCount: number; policy: AdjournmentPolicy; flags: AlertFlag[] }> {
  const c = await repo.getCaseRefTx(tx, tenantId, caseId);
  const policy = await loadPolicy(tx, tenantId, c?.caseType ?? null);
  const approvedCount = rows.filter((r) => r.status === "approved").length;
  const perRequester = new Map<string, number>();
  for (const r of rows.filter((x) => x.status !== "rejected")) {
    const k = r.requestingPartyId ?? `kind:${r.requestedByKind}`;
    perRequester.set(k, (perRequester.get(k) ?? 0) + 1);
  }
  const flags = new Set<AlertFlag>(evaluateAlerts({
    policy, previousApprovedCount: Math.max(0, approvedCount - 1), requesterCount: Math.max(0, ...perRequester.values()),
    caseFilingDate: c?.filingDate ?? null, reservedOn: await repo.getOpenReservedOnTx(tx, tenantId, caseId), impact: null, asOf,
  }));
  // Disposal-at-risk is only knowable from a decided impact — surface it if any approved adjournment recorded it.
  if (rows.some((r) => r.status === "approved" && r.alertFlags.includes("DISPOSAL_AT_RISK"))) flags.add("DISPOSAL_AT_RISK");
  return { approvedCount, policy, flags: [...flags] };
}
