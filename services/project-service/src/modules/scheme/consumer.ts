import type { Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { assertFundReleaseWithinAllocation, assertFundReleaseCanDisburse } from "./domain.js";
import { tenantScoped } from "../../shared/tenant-queue.js";

const AUDIT_TOPIC = "audit.event.record";

export function registerSchemeConsumers(queue: Queue): void {
  // RLS (#146): every handler must run inside the message's tenant context.
  queue = tenantScoped(queue);
  queue.subscribe(COMMANDS.schemeCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; code: string; name: string; type?: string;
      fundingPattern?: string; totalOutlayMinor?: number; sanctionRef?: string;
      // COMP-016 follow-up (migration 0021): pure-display fields, see the
      // matching comment on scheme/schema.ts's projectSchemes.nodalOfficer.
      nodalOfficer?: string; department?: string; beneficiaries?: number;
      startDate?: string; endDate?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertScheme(tx, {
        id: p.id, tenantId: p.tenantId, code: p.code, name: p.name,
        type: p.type ?? "css", fundingPattern: p.fundingPattern ?? "100",
        totalOutlayMinor: BigInt(p.totalOutlayMinor ?? 0),
        sanctionRef: p.sanctionRef ?? null,
        // Persisted as NULL (not fabricated) when the caller doesn't supply
        // them — same ?? null convention as sanctionRef above, and the same
        // convention project/consumer.ts's COMMANDS.projectCreate handler
        // already uses for its own optional startDate/endDate.
        nodalOfficer: p.nodalOfficer ?? null,
        department: p.department ?? null,
        beneficiaries: p.beneficiaries ?? null,
        startDate: p.startDate ?? null,
        endDate: p.endDate ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.schemeCreated, eventType: EVENTS.schemeCreated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          schemeId: p.id, code: p.code, name: p.name,
          sanctionRef: p.sanctionRef ?? null,
          totalOutlayMinor: String(p.totalOutlayMinor ?? 0),
        },
      });
      await audit(tx, msg, "create", "scheme", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "scheme", p.id));
  });

  queue.subscribe(COMMANDS.schemeComponentCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; schemeId: string; code: string; name: string;
      allocationMinor: number; weightPct?: number;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertComponent(tx, {
        id: p.id, schemeId: p.schemeId, tenantId: p.tenantId,
        code: p.code, name: p.name,
        allocationMinor: BigInt(p.allocationMinor),
        weightPct: String(p.weightPct ?? 0),
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "create", "scheme_component", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "scheme", p.schemeId));
  });

  queue.subscribe(COMMANDS.fundReleaseCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; schemeId: string; componentId: string;
      releaseNo: string; amountMinor: number; toEntity?: string; pfmsRef?: string;
    };
    const amount = BigInt(p.amountMinor);

    // P1-4: perform the allocation check + releasedMinor increment atomically against a
    // FOR UPDATE locked component row inside the tx, so concurrent releases cannot over-allocate.
    let rejected: string | null = null;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const component = await repo.lockComponentByIdTx(tx, p.componentId, p.tenantId);
      if (!component) {
        rejected = "component not found";
        await enqueue(tx, {
          topic: EVENTS.fundReleaseAllocationExceeded, eventType: EVENTS.fundReleaseAllocationExceeded,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { releaseId: p.id, componentId: p.componentId, reason: "component not found" },
        });
        return;
      }

      try {
        assertFundReleaseWithinAllocation(
          component.allocationMinor ?? 0n,
          component.releasedMinor ?? 0n,
          amount
        );
      } catch (err) {
        rejected = String(err);
        await enqueue(tx, {
          topic: EVENTS.fundReleaseAllocationExceeded, eventType: EVENTS.fundReleaseAllocationExceeded,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { releaseId: p.id, componentId: p.componentId, amountMinor: p.amountMinor, reason: String(err) },
        });
        return;
      }

      await repo.insertFundRelease(tx, {
        id: p.id, schemeId: p.schemeId, componentId: p.componentId, tenantId: p.tenantId,
        releaseNo: p.releaseNo, amountMinor: amount, currency: "INR",
        status: "pending", toEntity: p.toEntity ?? "agency",
        pfmsRef: p.pfmsRef ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // DEF-28: creation only RESERVES the allocation (so concurrent pending releases cannot
      // over-allocate). The release is PENDING; nothing downstream fires until a distinct
      // checker approves it (fundReleaseApproved is emitted by the approve handler only).
      await repo.incrementComponentReleasedTx(tx, p.componentId, amount);
      await audit(tx, msg, "create", "fund_release", p.id);
    });
    void rejected;
    await cache.invalidate(cache.makeKey(msg.tenantId, "scheme", p.schemeId));
  });

  queue.subscribe(COMMANDS.fundReleaseApprove, async (msg) => {
    const p = msg.payload as { rId: string; tenantId: string; schemeId: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const release = await repo.findFundReleaseByIdTx(tx, p.rId, p.tenantId);
      if (!release) throw new Error(`fund release ${p.rId} not found`);
      // DEF-28 maker-checker, defence in depth (a replayed/forged message cannot self-approve).
      if (release.createdBy && release.createdBy === msg.actorId) {
        await enqueue(tx, {
          topic: EVENTS.fundReleaseSodViolation, eventType: EVENTS.fundReleaseSodViolation,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { releaseId: p.rId, schemeId: p.schemeId, createdBy: release.createdBy, reason: "approver equals requester (separation of duties)" },
        });
        await audit(tx, msg, "approve_rejected", "fund_release", p.rId, "SOD_VIOLATION: approver equals requester");
        return;
      }
      // Atomic: conditional UPDATE ... WHERE status='pending'. If a concurrent approve/return
      // already decided it (or it was decided before we read), this is an idempotent no-op:
      // no event, no allocation change.
      const won = await repo.decidePendingFundReleaseTx(tx, p.rId, p.tenantId, {
        status: "approved", sanctionedBy: msg.actorId, sanctionedAt: new Date(), updatedBy: msg.actorId,
      });
      if (!won) return;
      await enqueue(tx, {
        topic: EVENTS.fundReleaseApproved, eventType: EVENTS.fundReleaseApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          releaseId: p.rId, schemeId: release.schemeId, componentId: release.componentId,
          amountMinor: Number(release.amountMinor ?? 0n), toEntity: release.toEntity, approvedBy: msg.actorId,
        },
      });
      await audit(tx, msg, "approve", "fund_release", p.rId, p.reason);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "scheme", p.schemeId));
  });

  queue.subscribe(COMMANDS.fundReleaseReturn, async (msg) => {
    const p = msg.payload as { rId: string; tenantId: string; schemeId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const release = await repo.findFundReleaseByIdTx(tx, p.rId, p.tenantId);
      if (!release) throw new Error(`fund release ${p.rId} not found`);
      if (release.createdBy && release.createdBy === msg.actorId) {
        await enqueue(tx, {
          topic: EVENTS.fundReleaseSodViolation, eventType: EVENTS.fundReleaseSodViolation,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { releaseId: p.rId, schemeId: p.schemeId, createdBy: release.createdBy, reason: "returner equals requester (separation of duties)" },
        });
        await audit(tx, msg, "return_rejected", "fund_release", p.rId, "SOD_VIOLATION: returner equals requester");
        return;
      }
      const won = await repo.decidePendingFundReleaseTx(tx, p.rId, p.tenantId, {
        status: "returned", updatedBy: msg.actorId,
      });
      if (!won) return; // already decided concurrently: idempotent no-op, allocation untouched
      // Give back the allocation reserved at creation (runs at most once: only the winner gets here).
      await repo.incrementComponentReleasedTx(tx, release.componentId, -(release.amountMinor ?? 0n));
      await enqueue(tx, {
        topic: EVENTS.fundReleaseReturned, eventType: EVENTS.fundReleaseReturned,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { releaseId: p.rId, schemeId: release.schemeId, componentId: release.componentId, reason: p.reason },
      });
      await audit(tx, msg, "return", "fund_release", p.rId, p.reason);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "scheme", p.schemeId));
  });

  queue.subscribe(COMMANDS.fundReleaseDisburse, async (msg) => {
    const p = msg.payload as { rId: string; tenantId: string; schemeId: string; pfmsRef?: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const release = await repo.findFundReleaseByIdTx(tx, p.rId, p.tenantId);
      if (!release) throw new Error(`fund release ${p.rId} not found`);
      // GAP2-PROJECTS-FUND-RELEASES-07: separation of duties, defence in depth.
      // Even if a message reaches the consumer (replay/forged), the actor who
      // created the release must not disburse it. On violation, emit an
      // auditable rejection event and do NOT flip the status to 'disbursed'.
      if (release.createdBy && release.createdBy === msg.actorId) {
        await enqueue(tx, {
          topic: EVENTS.fundReleaseSodViolation, eventType: EVENTS.fundReleaseSodViolation,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { releaseId: p.rId, schemeId: p.schemeId, createdBy: release.createdBy, reason: "disburser equals creator (separation of duties)" },
        });
        await audit(tx, msg, "disburse_rejected", "fund_release", p.rId, "SOD_VIOLATION: disburser equals creator");
        return;
      }
      assertFundReleaseCanDisburse(release.status ?? "pending");
      await repo.updateFundReleaseTx(tx, p.rId, {
        status: "disbursed",
        pfmsRef: p.pfmsRef ?? release.pfmsRef,
        disbursedAt: new Date(),
        updatedBy: msg.actorId,
        version: (release.version ?? 1) + 1,
      });
      // P0-5: roll the disbursed amount up onto the scheme's released_minor (read but never written before).
      await repo.incrementSchemeReleasedTx(tx, release.schemeId, release.amountMinor ?? 0n);
      await enqueue(tx, {
        topic: EVENTS.fundReleaseDisbursed, eventType: EVENTS.fundReleaseDisbursed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { releaseId: p.rId, schemeId: p.schemeId },
      });
      await audit(tx, msg, "disburse", "fund_release", p.rId, p.reason);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "scheme", p.schemeId));
  });
}

async function audit(tx: any, msg: any, action: string, resourceType: string, resourceId: string, reason?: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "project", action, resourceType, resourceId, outcome: "success", ...(reason ? { reason } : {}) },
  });
}
