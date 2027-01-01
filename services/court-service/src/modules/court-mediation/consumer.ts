import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed, versionedUpdate, VersionConflictError } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { courtMediation, courtMediationSession } from "./schema.js";
import { assertTransition, consentAllowsSessions, isOpen, parsePaise, type MediationStatus } from "./domain.js";

type Base = { tenantId: string; id: string };
type Ctx = { tenantId: string; actorId: string; correlationId: string };
type Tx = Parameters<typeof markProcessed>[0];

/**
 * Event + audit in the caller's tx. CONFIDENTIALITY: neither the event nor the audit payload may carry
 * note content — notes are never passed to emit().
 */
async function emit(
  tx: Tx, ctx: Ctx, topic: string | null, payload: Record<string, unknown>,
  audit: { action: string; resourceType: string; resourceId: string },
): Promise<void> {
  if (topic) await enqueue(tx, { topic, eventType: topic, tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId, payload });
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: ctx.tenantId, actorId: ctx.actorId, correlationId: ctx.correlationId,
    payload: { service: "court", ...audit, outcome: "success" },
  });
}

/** A lost optimistic-lock race is a permanent outcome — dead-letter, never retry. */
async function guarded(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    if (e instanceof VersionConflictError) throw new NonRetryableError(`MEDIATION_VERSION_CONFLICT: ${e.message}`);
    throw e;
  }
}

/** Mirror of the command-layer mediator scoping: a `scoped` (mediator-only) actor must be THIS mediation's assigned mediator. */
function assertScope(scoped: boolean | undefined, cur: repo.MediationRow, actorId: string): void {
  if (scoped && (cur.mediatorActorId === null || cur.mediatorActorId !== actorId)) {
    throw new NonRetryableError("MEDIATION_NOTES_FORBIDDEN: only the mediator assigned to this mediation may act on it");
  }
}

function transition(from: string, to: MediationStatus): void {
  try { assertTransition(from, to); } catch (e) { throw new NonRetryableError((e as Error).message); }
}

async function loadLocked(tx: Tx, p: Base): Promise<repo.MediationRow> {
  const cur = await repo.getMediationForUpdateTx(tx as never, p.tenantId, p.id);
  if (!cur) throw new NonRetryableError(`MEDIATION_NOT_FOUND: ${p.id}`);
  return cur;
}

/** One tenant-scoped tx per handler: markProcessed dedupe → locked read → NonRetryable on invalid → write → event + audit. */
export function registerCourtMediationConsumers(
  register: <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void,
): void {
  register<Base & { caseId: string; referredBy: string; referralDate: string; referralReason: string; referralMode: string; lokAdalatRef: string | null }>(
    COMMANDS.referMediation, async (msg) => {
      const p = msg.payload;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
        try {
          await repo.insertMediation(tx, {
            id: p.id, tenantId: p.tenantId, caseId: p.caseId, referredBy: p.referredBy, referralDate: p.referralDate,
            referralReason: p.referralReason, referralMode: p.referralMode, lokAdalatRef: p.lokAdalatRef,
            createdBy: msg.actorId, updatedBy: msg.actorId,
          });
        } catch (e) {
          if ((e as { code?: string }).code === "23505") throw new NonRetryableError("MEDIATION_INVALID: an open mediation already exists for this case");
          throw e;
        }
        await emit(tx, ctx, EVENTS.mediationReferred,
          { mediationId: p.id, caseId: p.caseId, referralMode: p.referralMode, referralDate: p.referralDate },
          { action: "refer_mediation", resourceType: "court_mediation", resourceId: p.id });
      });
    });

  register<Base & { expectedVersion: number; mediatorRefType: string; mediatorRefId: string; mediatorActorId: string; mediatorName: string | null }>(
    COMMANDS.assignMediator, async (msg) => {
      const p = msg.payload;
      await guarded(() => db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
        const cur = await loadLocked(tx, p);
        transition(cur.status, "mediator_assigned");
        await versionedUpdate(tx, courtMediation, {
          id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion, entity: "court_mediation",
          set: {
            status: "mediator_assigned", mediatorRefType: p.mediatorRefType, mediatorRefId: p.mediatorRefId,
            mediatorActorId: p.mediatorActorId, mediatorName: p.mediatorName, mediatorAssignedAt: new Date(),
            updatedBy: msg.actorId, updatedAt: new Date(),
          },
        });
        await emit(tx, ctx, EVENTS.mediationMediatorAssigned,
          { mediationId: p.id, caseId: cur.caseId, mediatorRefType: p.mediatorRefType, mediatorRefId: p.mediatorRefId },
          { action: "assign_mediator", resourceType: "court_mediation", resourceId: p.id });
      }));
    });

  register<Base & { scoped?: boolean; partyId: string; partyActorId: string | null; decision: string; decidedOn: string }>(
    COMMANDS.recordMediationConsent, async (msg) => {
      const p = msg.payload;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
        const cur = await loadLocked(tx, p);
        assertScope(p.scoped, cur, msg.actorId);
        if (cur.status !== "mediator_assigned" && cur.status !== "in_session") {
          throw new NonRetryableError(`MEDIATION_INVALID_TRANSITION: consent cannot be recorded while the mediation is '${cur.status}'`);
        }
        await repo.upsertConsent(tx, {
          tenantId: p.tenantId, mediationId: p.id, partyId: p.partyId, partyActorId: p.partyActorId,
          decision: p.decision, decidedOn: p.decidedOn, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        await emit(tx, ctx, EVENTS.mediationConsented,
          { mediationId: p.id, caseId: cur.caseId, partyId: p.partyId, decision: p.decision, decidedOn: p.decidedOn },
          { action: "record_mediation_consent", resourceType: "court_mediation", resourceId: p.id });
      });
    });

  register<Base & {
    scoped?: boolean; sessionId: string; sessionDate: string; mode: string; locationRef: string | null; status: string;
    attendedPartyIds: string[]; mediatorAttended: boolean; outcome: string | null;
  }>(COMMANDS.recordMediationSession, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await loadLocked(tx, p);
      assertScope(p.scoped, cur, msg.actorId);
      if (cur.status !== "mediator_assigned" && cur.status !== "in_session") {
        throw new NonRetryableError(`MEDIATION_INVALID_TRANSITION: a session cannot be recorded while the mediation is '${cur.status}'`);
      }
      const consents = await repo.listConsentsTx(tx, p.tenantId, p.id);
      const gate = consentAllowsSessions(consents.map((c) => c.decision));
      if (!gate.ok) throw new NonRetryableError(`MEDIATION_INVALID: sessions require consent: ${gate.reason}`);
      const sessionNo = await repo.nextSessionNoTx(tx, p.tenantId, p.id);
      await repo.insertSession(tx, {
        id: p.sessionId, tenantId: p.tenantId, mediationId: p.id, sessionNo, sessionDate: p.sessionDate, mode: p.mode,
        locationRef: p.locationRef, status: p.status, attendedPartyIds: p.attendedPartyIds, mediatorAttended: p.mediatorAttended,
        outcome: p.outcome, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // The first HELD session opens the mediation proper.
      if (p.status === "held" && cur.status === "mediator_assigned") {
        await versionedUpdate(tx, courtMediation, {
          id: p.id, tenantId: p.tenantId, expectedVersion: cur.version, entity: "court_mediation",
          set: { status: "in_session", updatedBy: msg.actorId, updatedAt: new Date() },
        });
      }
      await emit(tx, ctx, EVENTS.mediationSessionRecorded,
        { mediationId: p.id, caseId: cur.caseId, sessionId: p.sessionId, sessionNo, status: p.status, mode: p.mode, outcome: p.outcome },
        { action: "record_mediation_session", resourceType: "court_mediation_session", resourceId: p.sessionId });
    }));
  });

  register<Base & {
    scoped?: boolean; sessionId: string; expectedVersion: number; status?: string; attendedPartyIds?: string[]; mediatorAttended?: boolean; outcome?: string;
  }>(COMMANDS.updateMediationSession, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const med = await loadLocked(tx, p);
      assertScope(p.scoped, med, msg.actorId);
      if (!isOpen(med.status)) throw new NonRetryableError(`MEDIATION_INVALID_TRANSITION: a session cannot be updated while the mediation is '${med.status}'`);
      const s = await repo.getSessionTx(tx as never, p.tenantId, p.id, p.sessionId);
      if (!s) throw new NonRetryableError(`MEDIATION_NOT_FOUND: session ${p.sessionId}`);
      const status = p.status ?? s.status;
      const outcome = p.outcome ?? s.outcome;
      if (outcome !== null && status !== "held") throw new NonRetryableError("MEDIATION_INVALID: an outcome can only be recorded for a held session");
      if (status === "held") {
        const gate = consentAllowsSessions((await repo.listConsentsTx(tx, p.tenantId, p.id)).map((c) => c.decision));
        if (!gate.ok) throw new NonRetryableError(`MEDIATION_INVALID: sessions require consent: ${gate.reason}`);
      }
      if (s.status !== "scheduled" && status !== s.status) throw new NonRetryableError(`MEDIATION_INVALID_TRANSITION: session is already '${s.status}'`);
      await versionedUpdate(tx, courtMediationSession, {
        id: p.sessionId, tenantId: p.tenantId, expectedVersion: p.expectedVersion, entity: "court_mediation_session",
        set: {
          status, outcome, attendedPartyIds: p.attendedPartyIds ?? s.attendedPartyIds,
          mediatorAttended: p.mediatorAttended ?? s.mediatorAttended, updatedBy: msg.actorId, updatedAt: new Date(),
        },
      });
      if (status === "held" && med.status === "mediator_assigned") {
        await versionedUpdate(tx, courtMediation, {
          id: p.id, tenantId: p.tenantId, expectedVersion: med.version, entity: "court_mediation",
          set: { status: "in_session", updatedBy: msg.actorId, updatedAt: new Date() },
        });
      }
      await emit(tx, ctx, EVENTS.mediationSessionRecorded,
        { mediationId: p.id, caseId: med.caseId, sessionId: p.sessionId, sessionNo: s.sessionNo, status, mode: s.mode, outcome },
        { action: "update_mediation_session", resourceType: "court_mediation_session", resourceId: p.sessionId });
    }));
  });

  // CONFIDENTIAL note: no domain event (nothing downstream may learn of mediation content); a content-free audit only.
  register<Base & { noteId: string; sessionId: string | null; visibility: string; bodyEnc: string }>(
    COMMANDS.addMediationNote, async (msg) => {
      const p = msg.payload;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
        const cur = await loadLocked(tx, p);
        if (cur.mediatorActorId === null || cur.mediatorActorId !== msg.actorId) {
          throw new NonRetryableError("MEDIATION_NOTES_FORBIDDEN: only the assigned mediator may write mediation notes");
        }
        await repo.insertNote(tx, {
          id: p.noteId, tenantId: p.tenantId, mediationId: p.id, sessionId: p.sessionId, authorActorId: msg.actorId,
          visibility: p.visibility, bodyEnc: p.bodyEnc, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        await emit(tx, ctx, null, {}, { action: "add_mediation_note", resourceType: "court_mediation_note", resourceId: p.noteId });
      });
    });

  register<Base & { scoped?: boolean; expectedVersion: number; settlementSummary: string; settlementAmountMinor: string | null; settlementDate: string; lokAdalatRef: string | null }>(
    COMMANDS.settleMediation, async (msg) => {
      const p = msg.payload;
      await guarded(() => db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
        const cur = await loadLocked(tx, p);
        assertScope(p.scoped, cur, msg.actorId);
        transition(cur.status, "settled");
        let amount: bigint | null = null;
        try { amount = p.settlementAmountMinor === null ? null : parsePaise(p.settlementAmountMinor); } catch (e) { throw new NonRetryableError((e as Error).message); }
        await versionedUpdate(tx, courtMediation, {
          id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion, entity: "court_mediation",
          set: {
            status: "settled", settlementSummary: p.settlementSummary, settlementAmountMinor: amount, settlementDate: p.settlementDate,
            lokAdalatRef: p.lokAdalatRef ?? cur.lokAdalatRef, outcomeRecordedAt: new Date(), updatedBy: msg.actorId, updatedAt: new Date(),
          },
        });
        await emit(tx, ctx, EVENTS.mediationSettled,
          { mediationId: p.id, caseId: cur.caseId, settlementAmountMinor: amount === null ? null : amount.toString(), settlementDate: p.settlementDate, lokAdalatRef: p.lokAdalatRef ?? cur.lokAdalatRef },
          { action: "settle_mediation", resourceType: "court_mediation", resourceId: p.id });
      }));
    });

  register<Base & { scoped?: boolean; expectedVersion: number; failureReasonCode: string }>(COMMANDS.failMediation, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await loadLocked(tx, p);
      assertScope(p.scoped, cur, msg.actorId);
      transition(cur.status, "failed");
      await versionedUpdate(tx, courtMediation, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion, entity: "court_mediation",
        set: { status: "failed", failureReasonCode: p.failureReasonCode, outcomeRecordedAt: new Date(), updatedBy: msg.actorId, updatedAt: new Date() },
      });
      await emit(tx, ctx, EVENTS.mediationFailed,
        { mediationId: p.id, caseId: cur.caseId, failureReasonCode: p.failureReasonCode },
        { action: "fail_mediation", resourceType: "court_mediation", resourceId: p.id });
    }));
  });

  register<Base & { expectedVersion: number }>(COMMANDS.returnMediationToCourt, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await loadLocked(tx, p);
      transition(cur.status, "returned_to_court");
      await versionedUpdate(tx, courtMediation, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion, entity: "court_mediation",
        set: { status: "returned_to_court", returnedAt: new Date(), updatedBy: msg.actorId, updatedAt: new Date() },
      });
      await emit(tx, ctx, EVENTS.mediationReturnedToCourt,
        { mediationId: p.id, caseId: cur.caseId, fromStatus: cur.status },
        { action: "return_mediation_to_court", resourceType: "court_mediation", resourceId: p.id });
    }));
  });

  // Hand-off only: the order module (not this service) creates the compromise decree from this event.
  register<Base & { expectedVersion: number }>(COMMANDS.referMediationCompromise, async (msg) => {
    const p = msg.payload;
    await guarded(() => db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      const cur = await loadLocked(tx, p);
      transition(cur.status, "compromise_referred");
      await versionedUpdate(tx, courtMediation, {
        id: p.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion, entity: "court_mediation",
        set: { status: "compromise_referred", compromiseReferredAt: new Date(), updatedBy: msg.actorId, updatedAt: new Date() },
      });
      await emit(tx, ctx, EVENTS.mediationCompromiseReferred,
        {
          mediationId: p.id, caseId: cur.caseId, settlementSummary: cur.settlementSummary,
          settlementAmountMinor: cur.settlementAmountMinor === null ? null : cur.settlementAmountMinor.toString(),
          settlementDate: cur.settlementDate,
        },
        { action: "refer_mediation_compromise", resourceType: "court_mediation", resourceId: p.id });
    }));
  });

  // Access-audit of a confidential-note read (§40/§41): the route awaits this publish BEFORE returning notes.
  register<Base & { scope: string; count: number }>(COMMANDS.auditMediationNotesRead, async (msg) => {
    const p = msg.payload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const ctx = { tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId };
      await emit(tx, ctx, null, {}, { action: `read_mediation_notes:${p.scope}:${p.count}`, resourceType: "court_mediation_note", resourceId: p.id });
    });
  });
}
