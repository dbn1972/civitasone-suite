import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { assertCaseOpenForHearing } from "../hearing/domain.js";
import * as repo from "./repo.js";
import * as service from "./service.js";
import { adjournment } from "./schema.js";
import {
  assertRequesterKindAllowed, assertHearingAdjournable, assertAdjournmentTransition, assertAdjournmentChecker,
  assertNextDateValid, assertCostAllowed, defaultAttribution, type DelayAttribution,
} from "./domain.js";

type RequestPayload = {
  adjournmentId: string; tenantId: string; hearingId: string; caseId: string; requestDate: string; hearingDate: string | null;
  previousAdjournmentCount: number; requestedByKind: string; requestingPartyId: string | null; reason: string;
  supportingDocRef: string | null; delayAttribution: DelayAttribution;
};
type AmendPayload = {
  adjournmentId: string; tenantId: string; reason?: string; supportingDocRef?: string;
  delayAttribution?: DelayAttribution; expectedVersion: number;
};
type DecidePayload = {
  adjournmentId: string; tenantId: string; decision: "approved" | "rejected"; nextHearingDate?: string;
  costImposedMinor?: string; delayAttribution?: DelayAttribution; officerRemarks?: string; expectedVersion: number; asOf: string;
};

/** A lost optimistic-lock race is a permanent outcome — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`ADJOURNMENT_VERSION_CONFLICT: ${e.message}`);
    throw e;
  }
}

const RESOURCE = "court_adjournment";

/**
 * adjournment consumers — each handler is ONE tenant-scoped tx: markProcessed dedupe → read →
 * NonRetryable on not-found / version-conflict / illegal transition / maker-checker violation →
 * version-guarded write → domain events + audit together. Alerts are COMPUTED flags emitted as
 * producer-only events; no notification is delivered here. The SLA/limitation impact is a
 * recorded projection — no limitation clock or SLA tracker is mutated.
 */
export function registerAdjournmentConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  // Record an adjournment request against a hearing (§20).
  register<RequestPayload>(COMMANDS.requestAdjournment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const hearing = await repo.getHearingRefTx(tx, p.tenantId, p.hearingId);
      if (!hearing || hearing.caseId !== p.caseId) throw new NonRetryableError(`HEARING_NOT_FOUND: ${p.hearingId}`);
      const c = await repo.getCaseRefTx(tx, p.tenantId, p.caseId);
      if (!c) throw new NonRetryableError(`CASE_NOT_FOUND: ${p.caseId}`);
      try {
        assertCaseOpenForHearing(p.caseId, c.status);
        assertHearingAdjournable(hearing.status);
        assertRequesterKindAllowed(p.requestedByKind, await service.loadAllowedRequesterKinds(tx, p.tenantId));
      } catch (e) { throw new NonRetryableError((e as Error).message); }
      if (await repo.hasOpenForHearingTx(tx, p.tenantId, p.hearingId)) {
        throw new NonRetryableError(`ADJOURNMENT_DUPLICATE_OPEN: hearing ${p.hearingId} already has an undecided request`);
      }

      const ev = await service.evaluate(tx, {
        tenantId: p.tenantId, caseId: p.caseId, hearingDate: p.hearingDate, nextHearingDate: null, asOf: p.requestDate,
        requester: { partyId: p.requestingPartyId, kind: p.requestedByKind }, includeCurrentInRequesterCount: true,
      });
      await repo.insertAdjournmentTx(tx, {
        id: p.adjournmentId, tenantId: p.tenantId, caseId: p.caseId, hearingId: p.hearingId, hearingDate: p.hearingDate,
        requestedByKind: p.requestedByKind, requestingPartyId: p.requestingPartyId, requestedByActor: msg.actorId,
        reason: p.reason, supportingDocRef: p.supportingDocRef, delayAttribution: p.delayAttribution ?? defaultAttribution(p.requestedByKind),
        previousAdjournmentCount: ev.previousApprovedCount, requestDate: p.requestDate, status: "requested",
        alertFlags: ev.flags, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await service.emit(tx, ctx, EVENTS.adjournmentRequested, {
        adjournmentId: p.adjournmentId, caseId: p.caseId, hearingId: p.hearingId, requestedByKind: p.requestedByKind,
        requestingPartyId: p.requestingPartyId, delayAttribution: p.delayAttribution,
        previousAdjournmentCount: ev.previousApprovedCount, alertFlags: ev.flags,
      }, { action: "request_adjournment", resourceType: RESOURCE, resourceId: p.adjournmentId });
      if (ev.flags.includes("ADJOURNMENT_LIMIT_EXCEEDED")) {
        await service.emit(tx, ctx, EVENTS.adjournmentLimitExceeded, {
          adjournmentId: p.adjournmentId, caseId: p.caseId, previousApprovedCount: ev.previousApprovedCount, maxPerCase: ev.policy.maxPerCase,
        }, { action: "adjournment_limit_exceeded", resourceType: RESOURCE, resourceId: p.adjournmentId });
      }
    }));
  });

  // Amend an undecided request.
  register<AmendPayload>(COMMANDS.amendAdjournment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getAdjournmentByIdTx(tx, p.tenantId, p.adjournmentId);
      if (!cur) throw new NonRetryableError(`ADJOURNMENT_NOT_FOUND: ${p.adjournmentId}`);
      if (cur.status !== "requested") throw new NonRetryableError(`ADJOURNMENT_INVALID_TRANSITION: adjournment is '${cur.status}'`);
      if (cur.version !== p.expectedVersion) {
        throw new NonRetryableError(`ADJOURNMENT_VERSION_CONFLICT: adjournment ${cur.id} expected v${p.expectedVersion}, found v${cur.version}`);
      }
      await versionedUpdate(tx, adjournment, {
        id: cur.id, tenantId: p.tenantId, expectedVersion: cur.version,
        set: {
          reason: p.reason ?? cur.reason, supportingDocRef: p.supportingDocRef ?? cur.supportingDocRef,
          delayAttribution: p.delayAttribution ?? cur.delayAttribution, updatedBy: msg.actorId, updatedAt: new Date(),
        },
        entity: "adjournment",
      });
      await service.auditOnly(tx, ctx, { action: "amend_adjournment", resourceType: RESOURCE, resourceId: cur.id });
    }));
  });

  // Decide a request — maker-checker: decider != requester, enforced before any write.
  register<DecidePayload>(COMMANDS.decideAdjournment, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await repo.getAdjournmentByIdTx(tx, p.tenantId, p.adjournmentId);
      if (!cur) throw new NonRetryableError(`ADJOURNMENT_NOT_FOUND: ${p.adjournmentId}`);
      if (cur.status === p.decision) return; // already decided this way
      if (cur.version !== p.expectedVersion) {
        throw new NonRetryableError(`ADJOURNMENT_VERSION_CONFLICT: adjournment ${cur.id} expected v${p.expectedVersion}, found v${cur.version}`);
      }
      const cost = BigInt(p.costImposedMinor ?? "0");
      try {
        assertAdjournmentChecker(cur.requestedByActor, msg.actorId);
        assertAdjournmentTransition(cur.status, p.decision);
        assertCostAllowed(p.decision, cost);
        if (p.decision === "approved") {
          if (!p.nextHearingDate) throw new Error("ADJOURNMENT_INVALID: nextHearingDate is required to approve");
          assertNextDateValid(p.nextHearingDate, cur.requestDate);
        }
      } catch (e) { throw new NonRetryableError((e as Error).message); }

      const attribution = p.delayAttribution ?? cur.delayAttribution;
      if (p.decision === "rejected") {
        await versionedUpdate(tx, adjournment, {
          id: cur.id, tenantId: p.tenantId, expectedVersion: cur.version,
          set: { status: "rejected", decidedBy: msg.actorId, decidedAt: new Date(), officerRemarks: p.officerRemarks ?? null, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "adjournment",
        });
        await service.emit(tx, ctx, EVENTS.adjournmentRejected, {
          adjournmentId: cur.id, caseId: cur.caseId, hearingId: cur.hearingId, officerRemarks: p.officerRemarks ?? null,
        }, { action: "reject_adjournment", resourceType: RESOURCE, resourceId: cur.id });
        return;
      }

      const next = p.nextHearingDate!;
      const ev = await service.evaluate(tx, {
        tenantId: p.tenantId, caseId: cur.caseId, hearingDate: cur.hearingDate, nextHearingDate: next, asOf: p.asOf,
        requester: { partyId: cur.requestingPartyId, kind: cur.requestedByKind }, excludeId: cur.id, includeCurrentInRequesterCount: true,
      });
      const impact = ev.impact!;
      await versionedUpdate(tx, adjournment, {
        id: cur.id, tenantId: p.tenantId, expectedVersion: cur.version,
        set: {
          status: "approved", decidedBy: msg.actorId, decidedAt: new Date(), nextHearingDate: next, costImposedMinor: cost,
          delayAttribution: attribution, officerRemarks: p.officerRemarks ?? null,
          delayDays: impact.delayDays, slaTargetDate: impact.slaTargetDate, slaBreachProjected: impact.slaBreachProjected,
          limitationDueDate: impact.limitationDueDate, limitationAtRisk: impact.limitationAtRisk, alertFlags: ev.flags,
          updatedBy: msg.actorId, updatedAt: new Date(),
        },
        entity: "adjournment",
      });
      const impactPayload = {
        delayDays: impact.delayDays, slaTargetDate: impact.slaTargetDate, slaDaysToTargetAfter: impact.slaDaysToTargetAfter,
        slaBreachProjected: impact.slaBreachProjected, limitationDueDate: impact.limitationDueDate,
        limitationDaysToDueAfter: impact.limitationDaysToDueAfter, limitationAtRisk: impact.limitationAtRisk,
      };
      await service.emit(tx, ctx, EVENTS.adjournmentApproved, {
        adjournmentId: cur.id, caseId: cur.caseId, hearingId: cur.hearingId, nextHearingDate: next,
        delayDays: impact.delayDays, costImposedMinor: cost.toString(), delayAttribution: attribution,
        impact: impactPayload, alertFlags: ev.flags,
      }, { action: "approve_adjournment", resourceType: RESOURCE, resourceId: cur.id });
      if (cost > 0n) {
        await service.emit(tx, ctx, EVENTS.adjournmentCostImposed, {
          adjournmentId: cur.id, caseId: cur.caseId, hearingId: cur.hearingId, costImposedMinor: cost.toString(), delayAttribution: attribution,
        }, { action: "impose_adjournment_cost", resourceType: RESOURCE, resourceId: cur.id });
      }
      if (ev.flags.includes("DISPOSAL_AT_RISK")) {
        await service.emit(tx, ctx, EVENTS.adjournmentDisposalAtRisk, {
          adjournmentId: cur.id, caseId: cur.caseId, nextHearingDate: next,
          slaBreachProjected: impact.slaBreachProjected, slaTargetDate: impact.slaTargetDate,
          limitationAtRisk: impact.limitationAtRisk, limitationDueDate: impact.limitationDueDate,
        }, { action: "adjournment_disposal_at_risk", resourceType: RESOURCE, resourceId: cur.id });
      }
    }));
  });
}
