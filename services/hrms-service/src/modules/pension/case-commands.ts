import { randomUUID } from "node:crypto";
import type { RequestContext } from "@civitasone/types";
import { queue } from "../../shared/infra.js";
import { COMMANDS } from "../../topics.js";
import type { RetirementType } from "./case-engine.js";

export type Accepted = { id: string; status: string; correlationId: string };

/** Everything the consumer needs to compute a case: a snapshot taken by the route, so the consumer is self-contained and replay-safe. */
export interface CaseInputPayload {
  id: string; employeeId: string; retirementType: RetirementType; pensionScheme: string; retirementDate: string;
  dateOfJoining: string; dateOfBirth: string | null;
  /** paise, as a decimal string (bigint does not survive JSON). */
  lastBasicMinor: string; daRatePct: number; commutePct: number; nonQualifyingDays: number;
  elBalanceDays: number; elEncashmentCapDays: number | null; ageNextBirthday?: number; avgEmolumentsMinor?: string;
}
export interface DecidePayload { id: string; decision: "approve" | "reject"; note: string | null }
export interface RevisionProposePayload { id: string; caseId: string; eventCode: string; effectiveFrom: string; fitmentFactorBps: number; reason: string }
export interface FamilyProposePayload {
  id: string; employeeId: string; caseId: string | null; beneficiaryName: string; relationship: string; deathDate: string;
  deceasedDob: string | null; lastBasicMinor: string;
}

async function publish(ctx: RequestContext, topic: string, id: string, payload: object): Promise<Accepted> {
  await queue.publish(topic, {
    messageId: randomUUID(), type: topic,
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, schemaVersion: "1.0",
    payload,
  });
  return { id, status: "accepted", correlationId: ctx.correlationId };
}

export const openPensionCase = (ctx: RequestContext, p: CaseInputPayload) => publish(ctx, COMMANDS.pensionInitiate, p.id, p);
export const recalculatePensionCase = (ctx: RequestContext, p: CaseInputPayload) => publish(ctx, COMMANDS.pensionCalculate, p.id, p);
export const proposePensionSanction = (ctx: RequestContext, id: string) => publish(ctx, COMMANDS.pensionCaseProposeSanction, id, { id });
export const decidePensionSanction = (ctx: RequestContext, p: DecidePayload) => publish(ctx, COMMANDS.pensionApprove, p.id, p);
export const proposePensionRevision = (ctx: RequestContext, p: RevisionProposePayload) => publish(ctx, COMMANDS.pensionCaseRevisionPropose, p.id, p);
export const decidePensionRevision = (ctx: RequestContext, p: DecidePayload) => publish(ctx, COMMANDS.pensionCaseRevisionDecide, p.id, p);
export const proposeFamilyAward = (ctx: RequestContext, p: FamilyProposePayload) => publish(ctx, COMMANDS.pensionCaseFamilyPropose, p.id, p);
export const decideFamilyAward = (ctx: RequestContext, p: DecidePayload) => publish(ctx, COMMANDS.pensionCaseFamilyDecide, p.id, p);
