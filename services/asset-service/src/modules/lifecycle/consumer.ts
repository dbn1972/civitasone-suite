import type { Queue } from "@civitasone/queue";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed, CommandRefusal } from "../../shared/outbox.js";
import { subscribeRecorded, recordSuccess } from "../../shared/command-results.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as registerRepo from "../register/repo.js";
import * as verificationRepo from "../verification/repo.js";
import { computeDisposalGainLoss, assertAssetTransferable, assertAssetDisposable, DomainError } from "./domain.js";

const AUDIT_TOPIC = "audit.event.record";
const GL_TOPIC    = "finance.gl.post";

/**
 * DEF-30: these handlers used to catch + log every failure, so a failed command was
 * acked and silently dropped after the 202 (the asset register diverged from what the
 * caller was told). They now let failures propagate: the queue retries a transient
 * error and dead-letters it once retries are exhausted, and the onOutcome hook
 * (subscribeRecorded) records the terminal status for GET /v1/assets/commands/:id.
 * A deterministic business refusal is thrown as a CommandRefusal (non-retryable ->
 * dead-lettered at once, 'rejected' outcome) instead of burning retries.
 * markProcessed stays inside the transaction: a failure rolls it back with the
 * writes, so a legitimate redelivery re-attempts, while a redelivery of an
 * already-applied message is a no-op (no double-apply).
 */
function refuse(err: unknown): unknown {
  if (err instanceof DomainError) return new CommandRefusal(err.code, {}, `${err.code}: ${err.message}`, err); // outcome code is parsed from a leading CODE: token
  return err;
}

/** Run a domain assertion, converting its DomainError into a non-retryable refusal. */
function guard(fn: () => void): void {
  try { fn(); } catch (err) { throw refuse(err); }
}

const notFound = (what: string) =>
  new CommandRefusal("ASSET_NOT_FOUND_OR_CROSS_TENANT", {}, `ASSET_NOT_FOUND_OR_CROSS_TENANT: cannot ${what} a missing or cross-tenant asset`);
const approvalRequired = () =>
  new CommandRefusal("COMMITTEE_APPROVAL_REQUIRED", {}, "COMMITTEE_APPROVAL_REQUIRED: Asset write-off requires committee approval per GFR Rule 173.");

export function registerLifecycleConsumers(rawQueue: Queue): void {
  // #146 regression fix: run every handler inside the message tenant context so
  // NOBYPASSRLS + FORCE RLS accepts consumer writes (telephony PR #152 pattern).
  const queue = tenantScoped(rawQueue);
  subscribeRecorded(queue, COMMANDS.assetTransfer, async (msg) => {
    const p = msg.payload as {
      id: string; assetId: string; tenantId: string;
      fromLocation: string; toLocation: string; transferDate: string; notes?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) {
        await recordSuccess(tx, msg, COMMANDS.assetTransfer, "asset_transfer", p.id);
        return;
      }
      const asset = await registerRepo.findAssetByIdTx(tx, p.assetId, p.tenantId);
      if (!asset) throw notFound("transfer");
      guard(() => assertAssetTransferable(asset.status));
      await repo.insertTransfer(tx, {
        id: p.id, tenantId: p.tenantId, assetId: p.assetId,
        fromLocation: p.fromLocation, toLocation: p.toLocation, transferDate: p.transferDate,
        notes: p.notes ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await registerRepo.updateAssetLocation(tx, p.assetId, p.tenantId, p.toLocation, msg.actorId);
      await enqueue(tx, {
        topic: EVENTS.assetTransferred, eventType: EVENTS.assetTransferred,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { assetId: p.assetId, fromLocation: p.fromLocation, toLocation: p.toLocation },
      });
      await audit(tx, msg, "transfer", "asset", p.assetId);
      await recordSuccess(tx, msg, COMMANDS.assetTransfer, "asset_transfer", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "asset", p.assetId));
  });

  subscribeRecorded(queue, COMMANDS.assetDispose, async (msg) => {
    const p = msg.payload as {
      id: string; assetId: string; tenantId: string;
      disposalDate: string; disposalMethod: string;
      proceedsMinor: number; currency: string; notes?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) {
        await recordSuccess(tx, msg, COMMANDS.assetDispose, "asset_disposal", p.id);
        return;
      }
      const asset = await registerRepo.findAssetByIdTx(tx, p.assetId, p.tenantId);
      if (!asset) throw notFound("dispose");
      guard(() => assertAssetDisposable(asset.status));
      const approval = await verificationRepo.findApprovedWriteoffTx(tx, p.tenantId, p.assetId);
      if (!approval) throw approvalRequired();
      const gainLoss = computeDisposalGainLoss(
        BigInt(p.proceedsMinor),
        asset.bookValue
      );
      await repo.insertDisposal(tx, {
        id: p.id, tenantId: p.tenantId, assetId: p.assetId,
        disposalDate: p.disposalDate, disposalMethod: p.disposalMethod,
        proceedsMinor: BigInt(p.proceedsMinor), currency: p.currency,
        gainLossMinor: gainLoss,
        notes: p.notes ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await registerRepo.updateAssetStatus(tx, p.assetId, p.tenantId, "disposed", msg.actorId);
      await enqueue(tx, {
        topic: GL_TOPIC, eventType: GL_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          assetId: p.assetId,
          acquisitionCost: asset.acquisitionCost.toString(),
          accumulatedDep:  asset.accumulatedDep.toString(),
          proceeds:        p.proceedsMinor,
          gainLoss:        gainLoss.toString(),
          currency:        p.currency,
          type:            "asset_disposal",
          // UAT T-PERIOD D-12: the disposal is dated on the disposal date (not the day finance happens to process it),
          // and finance needs to know whether the acquisition was ever capitalised in the GL: on the accrual basis a
          // disposal of an asset whose cost never reached the fixed-asset head would drive that head negative.
          disposalDate:    p.disposalDate,
          capitalised:     asset.glPostStatus === "posted",
        },
      });
      await enqueue(tx, {
        topic: EVENTS.assetDisposed, eventType: EVENTS.assetDisposed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { assetId: p.assetId, gainLossMinor: gainLoss.toString() },
      });
      await audit(tx, msg, "dispose", "asset", p.assetId);
      await recordSuccess(tx, msg, COMMANDS.assetDispose, "asset_disposal", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "asset", p.assetId));
  });

  subscribeRecorded(queue, COMMANDS.disposalSubmitApproval, async (msg) => {
    const p = msg.payload as {
      id: string; assetId: string; tenantId: string;
      disposalDate: string; disposalMethod: string;
      proceedsMinor: number; currency: string; notes?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) {
        await recordSuccess(tx, msg, COMMANDS.disposalSubmitApproval, "pending_disposal", p.id);
        return;
      }
      const asset = await registerRepo.findAssetByIdTx(tx, p.assetId, p.tenantId);
      if (!asset) throw notFound("submit for disposal");
      guard(() => assertAssetDisposable(asset.status));
      const approval = await verificationRepo.findApprovedWriteoffTx(tx, p.tenantId, p.assetId);
      if (!approval) throw approvalRequired();
      const existing = await repo.findActivePendingDisposal(tx, p.tenantId, p.assetId);
      if (existing) {
        throw new CommandRefusal("DISPOSAL_ALREADY_PENDING", {}, "DISPOSAL_ALREADY_PENDING: a disposal for this asset is already awaiting an eOffice decision");
      }
      await repo.insertPendingDisposal(tx, {
        id: p.id, tenantId: p.tenantId, assetId: p.assetId,
        disposalDate: p.disposalDate, disposalMethod: p.disposalMethod,
        proceedsMinor: BigInt(p.proceedsMinor), currency: p.currency,
        notes: p.notes ?? null, workflowStatus: "pending", createdBy: msg.actorId,
      });
      await audit(tx, msg, "submit_for_eoffice_approval", "asset_disposal", p.id);
      await recordSuccess(tx, msg, COMMANDS.disposalSubmitApproval, "pending_disposal", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "asset", p.assetId));
  });
}

async function audit(tx: any, msg: any, action: string, resourceType: string, resourceId: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "asset", action, resourceType, resourceId, outcome: "success" },
  });
}
