/**
 * evidence integrity consumers (§22/§40/§41/§54). Every handler is ONE db.transaction:
 * markProcessed first (idempotent), row-lock the evidence item, business write + custody
 * append + outbox event + audit in the same tx. Domain refusals are NonRetryableError.
 */
import { NonRetryableError, type CommandEnvelope } from "@civitasone/queue";
import { eq, and } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed, versionedUpdate } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { evidence, evidenceLegalHold, evidenceObjection } from "./schema.js";
import * as irepo from "./integrity-repo.js";
import { appendCustody } from "./custody.js";
import { verifyEvidenceDsc } from "./integrity-dsc.js";
import {
  assertClassificationChange, assertDeciderNotRaiser, assertHoldReleasable, assertNoActiveHold,
  assertNotDisposed, assertObjectionTransition, assertSealable, assertUnsealable, assertAppendableKind,
  nextVersionNo, unsealTarget,
  type Classification, type ObjectionStatus,
} from "./integrity-domain.js";

type Reg = <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>) => void;
type Msg<P> = CommandEnvelope<P>;
type Tx = Parameters<typeof markProcessed>[0];
type Meta = { tenantId: string; actorId: string; correlationId: string };

const nr = (m: string) => new NonRetryableError(m);

function checkVersion(current: number, expected: number, id: string): void {
  if (current !== expected) throw nr(`VERSION_CONFLICT: evidence ${id} expected v${expected}, found v${current}`);
}

async function audit(tx: Tx, msg: Meta, action: string, resourceId: string): Promise<void> {
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "court", action, resourceType: "court_evidence", resourceId, outcome: "success" },
  });
}
async function emit(tx: Tx, msg: Meta, topic: string, payload: Record<string, unknown>): Promise<void> {
  await enqueue(tx, { topic, eventType: topic, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload });
}

/** idempotency + lock + not-found + not-disposed preamble shared by every mutating handler. */
async function withEvidence<P extends { tenantId: string }>(
  msg: Msg<P>, evidenceId: string, opts: { allowDisposed?: boolean },
  fn: (tx: any, ev: NonNullable<Awaited<ReturnType<typeof irepo.lockEvidence>>>) => Promise<void>,
): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;
    const ev = await irepo.lockEvidence(tx as never, msg.payload.tenantId, evidenceId);
    if (!ev) throw nr(`EVIDENCE_NOT_FOUND: ${evidenceId}`);
    if (!opts.allowDisposed) {
      try { assertNotDisposed(ev.disposedAt); } catch (e) { throw nr((e as Error).message); }
    }
    await fn(tx, ev);
  });
}

export function registerEvidenceIntegrityConsumers(register: Reg): void {
  // ── custody: record ──
  register<{ evidenceId: string; tenantId: string; action: "received" | "accessed" | "released"; holder?: string; note?: string }>(
    COMMANDS.recordEvidenceCustody, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        const toHolder = p.action === "received" ? (p.holder ?? msg.actorId) : null;
        const entry = await appendCustody(tx, {
          tenantId: p.tenantId, evidenceId: ev.id, action: p.action, actor: msg.actorId,
          fromHolder: ev.currentHolder ?? null, toHolder, note: p.note ?? null,
        });
        if (p.action === "received" || p.action === "released") {
          await tx.update(evidence).set({ currentHolder: toHolder }).where(and(eq(evidence.tenantId, p.tenantId), eq(evidence.id, ev.id)));
        }
        await emit(tx, msg, EVENTS.evidenceCustodyRecorded, { evidenceId: ev.id, caseId: ev.caseId, action: p.action, seq: entry.seq });
        await audit(tx, msg, `custody_${p.action}`, ev.id);
      });
    });

  // ── custody: transfer ──
  register<{ evidenceId: string; tenantId: string; toHolder: string; note?: string }>(
    COMMANDS.transferEvidenceCustody, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        const entry = await appendCustody(tx, {
          tenantId: p.tenantId, evidenceId: ev.id, action: "transferred", actor: msg.actorId,
          fromHolder: ev.currentHolder ?? null, toHolder: p.toHolder, note: p.note ?? null,
        });
        await tx.update(evidence).set({ currentHolder: p.toHolder }).where(and(eq(evidence.tenantId, p.tenantId), eq(evidence.id, ev.id)));
        await emit(tx, msg, EVENTS.evidenceCustodyRecorded, { evidenceId: ev.id, caseId: ev.caseId, action: "transferred", seq: entry.seq });
        await audit(tx, msg, "custody_transfer", ev.id);
      });
    });

  // ── legal hold: place (evidence-level, or case-level when evidenceId is null) ──
  register<{ holdId: string; tenantId: string; caseId: string; evidenceId: string | null; reason: string }>(
    COMMANDS.placeEvidenceLegalHold, async (msg) => {
      const p = msg.payload;
      const place = async (tx: any) => {
        if (!p.evidenceId) await irepo.lockCaseHolds(tx, p.tenantId, p.caseId); // case-level: serialise with dispose
        const inserted = await irepo.insertHold(tx, {
          id: p.holdId, tenantId: p.tenantId, caseId: p.caseId, evidenceId: p.evidenceId, reason: p.reason,
          status: "active", placedBy: msg.actorId, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        if (!inserted) return;
        if (p.evidenceId) await appendCustody(tx, { tenantId: p.tenantId, evidenceId: p.evidenceId, action: "hold_placed", actor: msg.actorId, note: p.reason });
        await emit(tx, msg, EVENTS.evidenceLegalHoldPlaced, { holdId: p.holdId, caseId: p.caseId, evidenceId: p.evidenceId });
        await audit(tx, msg, "legal_hold_place", p.evidenceId ?? p.caseId);
      };
      if (p.evidenceId) return withEvidence(msg, p.evidenceId, { allowDisposed: true }, (tx) => place(tx));
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await place(tx);
      });
    });

  // ── legal hold: release ──
  register<{ holdId: string; tenantId: string; releaseReason: string; expectedVersion: number }>(
    COMMANDS.releaseEvidenceLegalHold, async (msg) => {
      const p = msg.payload;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const hold = await irepo.getHoldTx(tx as never, p.tenantId, p.holdId);
        if (!hold) throw nr(`EVIDENCE_HOLD_NOT_FOUND: ${p.holdId}`);
        if (hold.status === "released") return;
        if (hold.version !== p.expectedVersion) throw nr(`VERSION_CONFLICT: hold ${p.holdId} expected v${p.expectedVersion}, found v${hold.version}`);
        try { assertHoldReleasable(hold.status); } catch (e) { throw nr((e as Error).message); }
        await versionedUpdate(tx, evidenceLegalHold, {
          id: p.holdId, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { status: "released", releasedBy: msg.actorId, releasedAt: new Date(), releaseReason: p.releaseReason, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "evidence_legal_hold",
        });
        if (hold.evidenceId) {
          await irepo.lockEvidence(tx as never, p.tenantId, hold.evidenceId);
          await appendCustody(tx, { tenantId: p.tenantId, evidenceId: hold.evidenceId, action: "hold_released", actor: msg.actorId, note: p.releaseReason });
        }
        await emit(tx, msg, EVENTS.evidenceLegalHoldReleased, { holdId: p.holdId, caseId: hold.caseId, evidenceId: hold.evidenceId });
        await audit(tx, msg, "legal_hold_release", hold.evidenceId ?? hold.caseId);
      });
    });

  // ── objection: raise ──
  register<{ objectionId: string; tenantId: string; evidenceId: string; grounds: string; raisedByParty?: string }>(
    COMMANDS.raiseEvidenceObjection, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        const inserted = await irepo.insertObjection(tx, {
          id: p.objectionId, tenantId: p.tenantId, evidenceId: ev.id, raisedBy: msg.actorId,
          raisedByParty: p.raisedByParty ?? null, grounds: p.grounds, status: "raised",
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        if (!inserted) return;
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "objection_raised", actor: msg.actorId, note: p.objectionId });
        await emit(tx, msg, EVENTS.evidenceObjectionRaised, { objectionId: p.objectionId, evidenceId: ev.id, caseId: ev.caseId });
        await audit(tx, msg, "objection_raise", ev.id);
      });
    });

  // ── objection: decide (maker-checker: decider != raiser) ──
  register<{ objectionId: string; evidenceId: string; tenantId: string; decision: "sustained" | "overruled"; remarks?: string; expectedVersion: number }>(
    COMMANDS.decideEvidenceObjection, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        const obj = await irepo.getObjectionTx(tx, p.tenantId, p.objectionId);
        if (!obj || obj.evidenceId !== ev.id) throw nr(`OBJECTION_NOT_FOUND: ${p.objectionId}`);
        try { assertDeciderNotRaiser(obj.raisedBy, msg.actorId); } catch (e) { throw nr((e as Error).message); }
        if (obj.status === p.decision) return;
        if (obj.version !== p.expectedVersion) throw nr(`VERSION_CONFLICT: objection ${p.objectionId} expected v${p.expectedVersion}, found v${obj.version}`);
        try { assertObjectionTransition(obj.status, p.decision as ObjectionStatus); } catch (e) { throw nr((e as Error).message); }
        await versionedUpdate(tx, evidenceObjection, {
          id: p.objectionId, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { status: p.decision, decidedBy: msg.actorId, decidedAt: new Date(), decisionRemarks: p.remarks ?? null, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "evidence_objection",
        });
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "objection_ruled", actor: msg.actorId, note: `${p.objectionId}:${p.decision}` });
        await emit(tx, msg, EVENTS.evidenceObjectionRuled, { objectionId: p.objectionId, evidenceId: ev.id, caseId: ev.caseId, decision: p.decision });
        await audit(tx, msg, "objection_decide", ev.id);
      });
    });

  // ── versions (amended / redacted) ──
  register<{ evidenceId: string; tenantId: string; kind: "amended" | "redacted"; storageRef: string; contentHash: string; note?: string; makeCurrent: boolean; expectedVersion: number }>(
    COMMANDS.addEvidenceVersion, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        try { assertAppendableKind(p.kind); } catch (e) { throw nr((e as Error).message); }
        checkVersion(ev.version, p.expectedVersion, ev.id);
        if (p.makeCurrent) {
          const holds = await irepo.listActiveHoldsTx(tx, p.tenantId, ev.caseId, ev.id);
          try { assertNoActiveHold("supersede_original", ev.id, holds); } catch (e) { throw nr((e as Error).message); }
        }
        let versions = await irepo.listVersionsTx(tx, p.tenantId, ev.id);
        if (versions.length === 0) { // lazily materialise version 1 = the original submission
          await irepo.insertVersion(tx, {
            tenantId: p.tenantId, evidenceId: ev.id, versionNo: 1, kind: "original",
            storageRef: ev.storageRef, contentHash: ev.contentHash, createdBy: ev.submittedBy ?? ev.createdBy,
          });
          versions = await irepo.listVersionsTx(tx, p.tenantId, ev.id);
        }
        const versionNo = nextVersionNo(versions);
        const dscStale = p.makeCurrent && ev.dscSignature != null;
        const hash = p.contentHash.toLowerCase();
        await irepo.insertVersion(tx, {
          tenantId: p.tenantId, evidenceId: ev.id, versionNo, kind: p.kind, storageRef: p.storageRef,
          contentHash: hash, note: p.note ?? null, createdBy: msg.actorId,
        });
        await versionedUpdate(tx, evidence, {
          id: ev.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: {
            ...(p.kind === "redacted" ? { redactedVersionNo: versionNo } : {}),
            ...(p.makeCurrent ? { currentVersionNo: versionNo, storageRef: p.storageRef, contentHash: hash } : {}),
            // A DSC covers the OLD hash/ref/version; never leave it vouching for content it no longer covers.
            ...(dscStale ? { dscSignature: null, dscSignerCn: null, dscChainTrusted: false, dscVerifiedAt: null } : {}),
            updatedBy: msg.actorId, updatedAt: new Date(),
          },
          entity: "evidence",
        });
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: p.kind === "redacted" ? "redacted" : "amended", actor: msg.actorId, note: `v${versionNo}` });
        if (dscStale) await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "dsc_invalidated", actor: msg.actorId, note: `superseded by v${versionNo}` });
        await emit(tx, msg, p.kind === "redacted" ? EVENTS.evidenceRedacted : EVENTS.evidenceVersionAdded, { evidenceId: ev.id, caseId: ev.caseId, versionNo, kind: p.kind, makeCurrent: p.makeCurrent, dscInvalidated: dscStale });
        await audit(tx, msg, `version_${p.kind}`, ev.id);
      });
    });

  // ── seal ──
  register<{ evidenceId: string; tenantId: string; reason: string; expectedVersion: number }>(
    COMMANDS.sealEvidence, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        if (ev.classification === "sealed") return; // idempotent
        checkVersion(ev.version, p.expectedVersion, ev.id);
        try { assertSealable(ev.classification); } catch (e) { throw nr((e as Error).message); }
        await versionedUpdate(tx, evidence, {
          id: ev.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { classification: "sealed", preSealClassification: ev.classification, sealedBy: msg.actorId, sealedAt: new Date(), sealReason: p.reason, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "evidence",
        });
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "sealed", actor: msg.actorId, note: p.reason });
        await emit(tx, msg, EVENTS.evidenceSealed, { evidenceId: ev.id, caseId: ev.caseId });
        await audit(tx, msg, "seal", ev.id);
      });
    });

  // ── unseal ──
  register<{ evidenceId: string; tenantId: string; reason: string; expectedVersion: number }>(
    COMMANDS.unsealEvidence, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        checkVersion(ev.version, p.expectedVersion, ev.id);
        try { assertUnsealable(ev.classification); } catch (e) { throw nr((e as Error).message); }
        const target = unsealTarget(ev.preSealClassification);
        await versionedUpdate(tx, evidence, {
          id: ev.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { classification: target, preSealClassification: null, sealedBy: null, sealedAt: null, sealReason: null, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "evidence",
        });
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "unsealed", actor: msg.actorId, note: p.reason });
        await emit(tx, msg, EVENTS.evidenceUnsealed, { evidenceId: ev.id, caseId: ev.caseId, classification: target });
        await audit(tx, msg, "unseal", ev.id);
      });
    });

  // ── classify (public | restricted | confidential) ──
  register<{ evidenceId: string; tenantId: string; classification: Classification; reason?: string; expectedVersion: number }>(
    COMMANDS.classifyEvidence, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        if (ev.classification === p.classification) return; // idempotent
        checkVersion(ev.version, p.expectedVersion, ev.id);
        try { assertClassificationChange(ev.classification, p.classification); } catch (e) { throw nr((e as Error).message); }
        await versionedUpdate(tx, evidence, {
          id: ev.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { classification: p.classification, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "evidence",
        });
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "classified", actor: msg.actorId, note: `${ev.classification}->${p.classification}${p.reason ? `: ${p.reason}` : ""}` });
        await emit(tx, msg, EVENTS.evidenceClassified, { evidenceId: ev.id, caseId: ev.caseId, classification: p.classification });
        await audit(tx, msg, "classify", ev.id);
      });
    });

  // ── DSC sign (re-verified here: the consumer, not the route, is authoritative) ──
  register<{ evidenceId: string; tenantId: string; dscSignature: string }>(
    COMMANDS.signEvidenceDsc, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, {}, async (tx, ev) => {
        const v = verifyEvidenceDsc({ id: ev.id, caseId: ev.caseId, contentHash: ev.contentHash, storageRef: ev.storageRef, currentVersionNo: ev.currentVersionNo }, p.dscSignature);
        if (!v.accepted) throw nr(`DSC_VERIFICATION_FAILED: ${(v.issues ?? []).join("; ") || "signature not accepted"}`);
        await tx.update(evidence).set({
          dscSignature: p.dscSignature, dscSignerCn: v.signerCN ?? null, dscChainTrusted: v.chainTrusted, dscVerifiedAt: new Date(), updatedBy: msg.actorId,
        }).where(and(eq(evidence.tenantId, p.tenantId), eq(evidence.id, ev.id)));
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "dsc_signed", actor: msg.actorId, note: `chainTrusted=${v.chainTrusted}` });
        await emit(tx, msg, EVENTS.evidenceDscSigned, { evidenceId: ev.id, caseId: ev.caseId, chainTrusted: v.chainTrusted });
        await audit(tx, msg, "dsc_sign", ev.id);
      });
    });

  // ── dispose (§54: refused while ANY active legal hold applies) ──
  register<{ evidenceId: string; tenantId: string; reason: string; expectedVersion: number }>(
    COMMANDS.disposeEvidence, async (msg) => {
      const p = msg.payload;
      await withEvidence(msg, p.evidenceId, { allowDisposed: true }, async (tx, ev) => {
        if (ev.disposedAt) return; // idempotent
        // Take the case hold lock BEFORE reading holds: a case-level hold committing concurrently is then seen.
        await irepo.lockCaseHolds(tx, p.tenantId, ev.caseId);
        const holds = await irepo.listActiveHoldsTx(tx, p.tenantId, ev.caseId, ev.id);
        try { assertNoActiveHold("dispose", ev.id, holds); } catch (e) { throw nr((e as Error).message); }
        checkVersion(ev.version, p.expectedVersion, ev.id);
        await versionedUpdate(tx, evidence, {
          id: ev.id, tenantId: p.tenantId, expectedVersion: p.expectedVersion,
          set: { disposedAt: new Date(), disposedBy: msg.actorId, disposalReason: p.reason, updatedBy: msg.actorId, updatedAt: new Date() },
          entity: "evidence",
        });
        await appendCustody(tx, { tenantId: p.tenantId, evidenceId: ev.id, action: "disposed", actor: msg.actorId, note: p.reason });
        await emit(tx, msg, EVENTS.evidenceDisposed, { evidenceId: ev.id, caseId: ev.caseId });
        await audit(tx, msg, "dispose", ev.id);
      });
    });

  // ── §41 access / download / export audit (ids only, never content) ──
  register<{ tenantId: string; surface: "list" | "detail" | "download" | "export"; evidenceIds: string[]; caseId?: string }>(
    COMMANDS.recordEvidenceAccess, async (msg) => {
      const p = msg.payload;
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        if (p.surface === "detail" || p.surface === "download") {
          for (const id of p.evidenceIds) {
            const ev = await irepo.lockEvidence(tx as never, p.tenantId, id);
            if (ev) await appendCustody(tx, { tenantId: p.tenantId, evidenceId: id, action: "accessed", actor: msg.actorId, note: p.surface });
          }
        }
        await emit(tx, msg, EVENTS.evidenceAccessed, { surface: p.surface, caseId: p.caseId ?? null, evidenceIds: p.evidenceIds });
        await enqueue(tx, {
          topic: "audit.event.record", eventType: "audit.event.record",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { service: "court", action: `access_${p.surface}`, resourceType: "court_evidence", resourceId: p.evidenceIds[0] ?? p.caseId ?? "", outcome: "success", count: p.evidenceIds.length },
        });
      });
    });
}
