import { NonRetryableError, type Queue, type CommandEnvelope } from "@civitasone/queue";
import { tenantTransaction } from "@civitasone/db";
import { outstandingSanctionsTx } from "./sanction-outstanding.js";
import { assertSanctionWithinAllocationTx, sanctionPreRead, sanctionPreReadFor } from "./sanction-control.js";
import { db } from "../../shared/db.js";
import { runWithTenant } from "@civitasone/db";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { minorString } from "@civitasone/schemas/money";
import { assertValidFY, assertReappropriationValid, assertSanctionApproverDistinct, isSanctionAwaitingDecision, DomainError } from "./domain.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { todayIST, currentFyIST } from "../../shared/ist-date.js";

const AUDIT_TOPIC = "audit.event.record";

export type AllocationDistributionCreatePayload = {
  id: string; tenantId: string; allocationId: string; fromOfficeId: string; toOfficeId: string;
  amountMinor: number; currency: string; conditions?: string | null; effectiveFrom?: string;
};

/**
 * Distribution-create consumer logic, pulled out of registerBudgetConsumers's
 * inline sub() callback and exported so tests/distribution-lock-race.test.ts
 * can invoke the EXACT production code path directly and concurrently --
 * bypassing the HTTP layer and MemoryQueue's fire-and-forget setTimeout(0)
 * delivery (see @civitasone/queue-service's bus.ts), whose scheduling and I/O
 * jitter made the previous end-to-end race test only reproduce the race ~12%
 * of runs (see distribution-routes.test.ts's "concurrent distributions"
 * test). Calling this directly under a real Promise.all lets a test force
 * two invocations to race lockAllocationByIdTx's SELECT ... FOR UPDATE for
 * real, every run.
 *
 * `hooks.afterSumRead` is a test-only seam: production callers never pass it
 * (defaults to a no-op), so behaviour here is byte-for-byte identical to what
 * `sub(COMMANDS.allocationDistributionCreate, ...)` registered before this
 * refactor. A test uses it to pause the transaction right after `distributed`
 * has been captured (the value that becomes stale if a racing transaction
 * commits before this one resumes) and BEFORE assertWithinAllocation/insert
 * consume it -- i.e. exactly the TOCTOU gap the row lock exists to close.
 * Pausing any earlier (e.g. right after the lock call, before the sum read)
 * would NOT reproduce the bug: on resume this transaction would simply read
 * the now-current sum and correctly reject itself. Pausing here with a
 * STALE `distributed` already in hand is what lets a second, unlocked
 * transaction's insert land invisibly and both transactions jointly overdraw.
 */
export async function handleAllocationDistributionCreate(
  msg: CommandEnvelope<AllocationDistributionCreatePayload>,
  hooks: { afterSumRead?: () => Promise<void> } = {},
): Promise<void> {
  const repo = await import("./distribution-repo.js");
  const { assertWithinAllocation } = await import("./distribution-domain.js");
  const { DomainError } = await import("./domain.js");
  const p = msg.payload;
  await db.transaction(async (tx) => {
    if (!(await markProcessed(tx, msg.messageId))) return;
    const alloc = await repo.lockAllocationByIdTx(tx, p.allocationId, p.tenantId);
    if (!alloc) throw new DomainError("NOT_FOUND", "parent allocation not found");
    const distributed = await repo.sumDistributedTx(tx, p.allocationId, p.tenantId);
    await hooks.afterSumRead?.();
    assertWithinAllocation(alloc.allocatedMinor, distributed, BigInt(p.amountMinor));
    await repo.insertDistribution(tx, {
      id: p.id, tenantId: p.tenantId, allocationId: p.allocationId, fy: alloc.fy, headId: alloc.headId,
      fromOfficeId: p.fromOfficeId, toOfficeId: p.toOfficeId, amountMinor: BigInt(p.amountMinor),
      currency: p.currency, conditions: p.conditions ?? null, status: "draft",
      effectiveFrom: p.effectiveFrom ?? todayIST(),
      createdBy: msg.actorId, updatedBy: msg.actorId,
    });
    await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "allocation_distribution", p.id);
  });
}

export function registerBudgetConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  // Tenant context: every command carries tenantId in its envelope. Wrap each
  // handler in runWithTenant so the db.transaction() GUC (app.tenant_id) is set
  // and FORCE ROW LEVEL SECURITY writes/reads are scoped to the message tenant.
  const sub = <T>(topic: string, handler: (msg: CommandEnvelope<T>) => Promise<void>): void =>
    queue.subscribe<T>(topic, async (msg) => { await runWithTenant(msg.tenantId, () => handler(msg)); });
  sub(COMMANDS.budgetCreate, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; headId: string; fy: string; beMinor: number };
    await tenantTransaction(db, p.tenantId, async (tx) => {
      if (!(await markProcessed(tx as Parameters<typeof markProcessed>[0], msg.messageId))) return;
      assertValidFY(p.fy);
      // B23: a (tenant, head, fy) duplicate that slips past the route check (two concurrent creates) can never
      // succeed on retry: refuse it once, as a permanent error, instead of 5 retries into the DLQ.
      // D-F1: the formal BE replaces a pristine row the allocation derived (otherwise the unique index refuses a second row).
      const adopted = await repo.adoptDerivedBudgetTx(tx as unknown as Parameters<typeof repo.adoptDerivedBudgetTx>[0], {
        tenantId: p.tenantId, headId: p.headId, fy: p.fy, beMinor: BigInt(p.beMinor), actorId: msg.actorId,
      });
      if (adopted) {
        await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "budget", adopted);
        return;
      }
      try {
        await repo.insertBudget(tx as Parameters<typeof repo.insertBudget>[0], {
          id: p.id, tenantId: p.tenantId, headId: p.headId, fy: p.fy,
          beMinor: BigInt(p.beMinor), reMinor: BigInt(p.beMinor),
          allocatedMinor: 0n, utilisedMinor: 0n, currency: "INR",
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      } catch (err) {
        const e = err as { code?: string; cause?: { code?: string } };
        if (e.code === "23505" || e.cause?.code === "23505") {
          throw new NonRetryableError(`[finance/budget] BUDGET_EXISTS: head ${p.headId} already has a budget for FY ${p.fy}`, err instanceof Error ? err : undefined);
        }
        throw err;
      }
      await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "budget", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "budget", `${(msg.payload as any).headId}:${(msg.payload as any).fy}`));
  });

  sub(COMMANDS.budgetReappropriate, async (msg) => {
    // Zero-sum re-appropriation (GFR Rule 10): move `amountMinor` paise from the
    // source budget's savings (p.fromBudgetId) to the target budget (p.id).
    const p = msg.payload as { id: string; tenantId: string; fromBudgetId: string; amountMinor: number; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const source = await repo.findBudgetByIdTx(tx, p.fromBudgetId);
      if (!source || source.tenantId !== p.tenantId) {
        throw new DomainError("SOURCE_NOT_FOUND", `re-appropriation source budget ${p.fromBudgetId} not found`);
      }
      const amount = BigInt(p.amountMinor);
      // Validate against the source head's savings before touching any row.
      assertReappropriationValid({ reMinor: source.reMinor, utilisedMinor: source.utilisedMinor }, amount);
      const moved = await repo.transferBudgetReMinorGuarded(tx, p.fromBudgetId, p.id, amount, p.tenantId, msg.actorId);
      if (!moved) {
        throw new DomainError("INSUFFICIENT_SAVINGS", `source budget ${p.fromBudgetId} lacks savings for ${amount} paise`);
      }
      await audit(tx as Parameters<typeof enqueue>[0], msg, "re_appropriate", "budget", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "budget", p.id));
    await cache.invalidate(cache.makeKey(msg.tenantId, "budget", p.fromBudgetId));
  });

  sub(COMMANDS.sanctionCreate, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; sanctionNo: string; purpose: string; headId: string; amountMinor: number; currency?: string };
    const createFy = currentFyIST();
    const createPre = await sanctionPreRead(p.tenantId, p.headId, createFy);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // R11 (maker-checker): a sanction is created as `pending_approval`. It does
      // NOT self-approve and does NOT emit sanction.approved here — a separate
      // checker (finance.sanction.approve, SoD-guarded) or the eOffice decision
      // loop moves it to `approved` and emits the event. A single officer can no
      // longer raise an already-sanctioned amount.
      // UAT T-EDGE TE-02: never raise a sanction beyond what the head allocation still has available.
      try {
        await assertSanctionWithinAllocationTx(tx, p.tenantId, { id: p.id, headId: p.headId, amountMinor: BigInt(p.amountMinor) }, createFy, createPre);
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(`[finance/budget] ${err.message}`, err);
        throw err;
      }
      // UAT b24: finance_sanctions is UNIQUE (tenant_id, sanction_no). A duplicate that slips past the route check
      // (two concurrent creates) can never succeed on retry: refuse it once as a permanent error, not 5 retries into the DLQ.
      try {
        await repo.insertSanction(tx, {
          id: p.id, tenantId: p.tenantId, sanctionNo: p.sanctionNo, purpose: p.purpose,
          headId: p.headId, amountMinor: BigInt(p.amountMinor),
          currency: p.currency ?? "INR", status: "pending_approval",
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      } catch (err) {
        const e = err as { code?: string; cause?: { code?: string } };
        if (e.code === "23505" || e.cause?.code === "23505") {
          throw new NonRetryableError(`[finance/budget] DUPLICATE_SANCTION_NO: sanction number ${p.sanctionNo} already exists for this tenant`, err instanceof Error ? err : undefined);
        }
        throw err;
      }
      await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "sanction", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "sanction", p.id));
  });

  sub(COMMANDS.sanctionApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason?: string };
    // UAT T-EDGE TE-02: books-based committed / expended for the head, read before the locking transaction.
    const approveFy = currentFyIST();
    const approvePre = await sanctionPreReadFor(p.tenantId, p.id, approveFy);
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const sanction = await repo.findSanctionByIdTx(tx, p.id);
      // H2: IDOR / not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!sanction || sanction.tenantId !== p.tenantId)
        throw new NonRetryableError(`[finance/budget] IDOR or not-found: id=${p.id} tenant=${p.tenantId}`);
      // Only a pending sanction can be approved (idempotent on redelivery).
      if (sanction.status === "approved") return;  // true idempotent redelivery
      if (sanction.status !== "pending_approval" && sanction.status !== "draft")
        throw new NonRetryableError(`[finance/budget] INVALID_SANCTION_STATE: id=${p.id} status=${sanction.status}`);
      // R11 SoD: the approving officer (checker) must differ from the creator
      // (maker). Same-officer approval is the maker-checker bypass we are closing.
      assertSanctionApproverDistinct(sanction.createdBy, msg.actorId);
      // GAP-FINANCE-BUDGET-SANCTIONS-DETAIL-01: a sanction whose eOffice file is
      // in flight is approved only by the eOffice decision, never directly.
      // Conditional update: still pending AND no file in flight, atomically.
      // UAT T-EDGE TE-02: the sanction must fit what the head allocation still has available, checked under the
      // allocation row lock (sanction-control.ts; the synchronous route applies the same rule).
      try {
        await assertSanctionWithinAllocationTx(tx, p.tenantId, { id: p.id, headId: sanction.headId, amountMinor: sanction.amountMinor }, approveFy, approvePre ?? { committedMinor: 0n, expendedMinor: 0n });
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(`[finance/budget] ${err.message}`, err);
        throw err;
      }
      if (!(await repo.approveSanctionIfNoEfile(tx, p.id, p.tenantId, msg.actorId))) {
        throw new NonRetryableError(`[finance/budget] EFILE_IN_FLIGHT_OR_STATE_CHANGED: id=${p.id} cannot be approved directly`);
      }
      await enqueue(tx, {
        topic: EVENTS.sanctionApproved, eventType: EVENTS.sanctionApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { sanctionId: p.id, headId: sanction.headId, amountMinor: minorString(sanction.amountMinor) },
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "approve", "sanction", p.id, p.reason ? { reason: p.reason } : undefined);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "sanction", p.id));
  });

  sub(COMMANDS.sanctionReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const sanction = await repo.findSanctionByIdTx(tx, p.id);
      if (!sanction || sanction.tenantId !== p.tenantId)
        throw new NonRetryableError(`[finance/budget] IDOR or not-found: id=${p.id} tenant=${p.tenantId}`);
      // UAT bundle 22 (W1): only a sanction still awaiting a decision can be rejected. An approved sanction is
      // final: a late or racing reject must not flip it to cancelled (it kept approved_by before).
      if (!isSanctionAwaitingDecision(sanction.status))
        throw new NonRetryableError(`[finance/budget] INVALID_SANCTION_STATE: id=${p.id} status=${sanction.status} (only a pending sanction can be rejected)`);
      assertSanctionApproverDistinct(sanction.createdBy, msg.actorId);
      // W2: the rejected state, with the checker's reason; one guarded UPDATE so it cannot race an approval.
      if (!(await repo.rejectSanctionIfPending(tx, p.id, p.tenantId, msg.actorId, p.reason ?? null)))
        throw new NonRetryableError(`[finance/budget] INVALID_SANCTION_STATE: id=${p.id} was decided while the rejection ran`);
      await audit(tx as Parameters<typeof enqueue>[0], msg, "reject", "sanction", p.id, p.reason ? { reason: p.reason } : undefined);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "sanction", p.id));
  });

  sub(COMMANDS.sanctionSubmitApproval, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; fileNo?: string | null };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const sanction = await repo.findSanctionByIdTx(tx, p.id);
      // H2: IDOR / not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!sanction || sanction.tenantId !== p.tenantId)
        throw new NonRetryableError(`[finance/budget] IDOR or not-found: id=${p.id} tenant=${p.tenantId}`);
      // A decided sanction is never pulled back to pending by a late submit.
      if (!isSanctionAwaitingDecision(sanction.status))
        throw new NonRetryableError(`[finance/budget] INVALID_SANCTION_STATE: id=${p.id} status=${sanction.status}`);
      // Records that an eOffice file is now deciding this sanction (direct approve is refused meanwhile).
      await repo.updateSanction(tx, p.id, {
        status: "pending_approval", updatedBy: msg.actorId,
        efileSubmittedAt: new Date(), efileFileNo: p.fileNo ?? null,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "submit_for_eoffice_approval", "sanction", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "sanction", p.id));
  });

  sub(COMMANDS.reappropriationSubmitApproval, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; fromBudgetId: string; toBudgetId: string; headId?: string; amountMinor: number; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertReappropriation(tx, {
        id: p.id, tenantId: p.tenantId, budgetId: p.toBudgetId, fromBudgetId: p.fromBudgetId,
        headId: p.headId ?? null,
        amountMinor: BigInt(p.amountMinor), reason: p.reason, status: "pending_approval",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "submit_for_eoffice_approval", "reappropriation", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "reappropriation", p.id));
  });
  // ── F3 CQRS: allocation / distribution / formulation ──────────────────────
  sub(COMMANDS.budgetAllocationUpsert, async (msg) => {
    const { upsertAllocation, syncBudgetProvisionTx } = await import("./allocation-repo.js");
    const p = msg.payload as {
      id: string; tenantId: string; headId: string; fy: string; allocatedMinor: number;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // #2464 review (TE-02): an allocation may not be reduced below what is already committed, spent and sanctioned.
      const { findAllocationTx } = await import("./allocation-repo.js");
      const existing = await findAllocationTx(tx, p.tenantId, p.headId, p.fy);
      if (existing && BigInt(p.allocatedMinor) < existing.allocatedMinor) {
        const sanctioned = await outstandingSanctionsTx(tx, p.tenantId, p.headId, p.fy);
        const floor = existing.committedMinor + existing.actualMinor + sanctioned;
        if (BigInt(p.allocatedMinor) < floor) {
          throw new NonRetryableError(`[finance/budget] ALLOCATION_BELOW_COMMITMENTS: allocation for head ${p.headId} ${p.fy} cannot go below ${floor} paise (committed ${existing.committedMinor} + expended ${existing.actualMinor} + approved sanctions ${sanctioned})`);
        }
      }
      await upsertAllocation(tx, {
        id: p.id, tenantId: p.tenantId, headId: p.headId, fy: p.fy,
        allocatedMinor: BigInt(p.allocatedMinor),
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // D-F1: the allocation authorises spend: keep the BE/RE provision row the journal control reads in step with it.
      await syncBudgetProvisionTx(tx, {
        tenantId: p.tenantId, headId: p.headId, fy: p.fy, previousMinor: existing?.allocatedMinor ?? null,
        newMinor: BigInt(p.allocatedMinor), actorId: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "upsert", "budget_allocation", p.id);
    });
  });

  sub(COMMANDS.budgetAllocationReappropriate, async (msg) => {
    const allocRepo = await import("./allocation-repo.js");
    const { DomainError } = await import("./domain.js");
    const p = msg.payload as {
      id: string; tenantId: string; fy: string; fromHeadId: string; toHeadId: string;
      amountMinor: number; reason?: string; toAllocId: string; logId: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const from = await allocRepo.findAllocationTx(tx, p.tenantId, p.fromHeadId, p.fy);
      if (!from) throw new DomainError("NOT_FOUND", "source allocation not found");
      let to = await allocRepo.findAllocationTx(tx, p.tenantId, p.toHeadId, p.fy);
      if (!to) {
        await allocRepo.upsertAllocation(tx, {
          id: p.toAllocId, tenantId: p.tenantId, headId: p.toHeadId, fy: p.fy,
          allocatedMinor: 0n, createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        to = await allocRepo.findAllocationTx(tx, p.tenantId, p.toHeadId, p.fy);
      }
      const moved = await allocRepo.moveAllocationGuarded(tx, from.id, to!.id, BigInt(p.amountMinor));
      if (!moved) throw new DomainError("REAPPROPRIATION_EXCEEDS_BALANCE", "re-appropriation exceeds source available balance");
      // D-F1: a head that gained its first allocation through re-appropriation still needs its BE/RE provision row
      // (same pristine-follow rule as the allocation upsert on both legs; the formal RE re-appropriation is untouched).
      const amt = BigInt(p.amountMinor);
      const legs: Array<[string, bigint, bigint]> = [
        [p.fromHeadId, from.allocatedMinor, from.allocatedMinor - amt], [p.toHeadId, to!.allocatedMinor, to!.allocatedMinor + amt],
      ];
      for (const [headId, before, after] of legs) {
        await allocRepo.syncBudgetProvisionTx(tx, { tenantId: p.tenantId, headId, fy: p.fy, previousMinor: before, newMinor: after, actorId: msg.actorId });
      }
      await allocRepo.logReappropriation(tx, {
        id: p.logId, tenantId: p.tenantId, fy: p.fy,
        fromHeadId: p.fromHeadId, toHeadId: p.toHeadId,
        amountMinor: BigInt(p.amountMinor),
        ...(p.reason ? { reason: p.reason } : {}),
        createdBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "reappropriate", "budget_allocation", p.id);
    });
  });

  sub(COMMANDS.allocationDistributionCreate, handleAllocationDistributionCreate);

  sub(COMMANDS.allocationDistributionIssue, async (msg) => {
    const repo = await import("./distribution-repo.js");
    const { assertDistributionTransition } = await import("./distribution-domain.js");
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findDistributionByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertDistributionTransition(row.status as any, "issued");
      await repo.updateDistribution(tx, p.id, { status: "issued", issuedBy: msg.actorId, issuedAt: new Date(), updatedBy: msg.actorId });
      await enqueue(tx, {
        topic: EVENTS.allocationDistributed, eventType: EVENTS.allocationDistributed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          distributionId: p.id, allocationId: row.allocationId, headId: row.headId, fy: row.fy,
          toOfficeId: row.toOfficeId, amountMinor: row.amountMinor.toString(),
          effectiveFrom: row.effectiveFrom,
        },
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "issue", "allocation_distribution", p.id);
    });
  });

  sub(COMMANDS.allocationDistributionAcknowledge, async (msg) => {
    const repo = await import("./distribution-repo.js");
    const { assertDistributionTransition, assertAcknowledgerDistinct } = await import("./distribution-domain.js");
    const p = msg.payload as { id: string; tenantId: string; note?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findDistributionByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertDistributionTransition(row.status as any, "acknowledged");
      assertAcknowledgerDistinct(row.issuedBy ?? row.createdBy, msg.actorId);
      await repo.updateDistribution(tx, p.id, {
        status: "acknowledged", acknowledgedBy: msg.actorId, acknowledgedAt: new Date(),
        acknowledgeNote: p.note ?? null, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "acknowledge", "allocation_distribution", p.id);
    });
  });

  sub(COMMANDS.budgetProposalCreate, async (msg) => {
    const repo = await import("./formulation-repo.js");
    const p = msg.payload as {
      id: string; tenantId: string; fy: string; deptCode: string; headId: string;
      ceilingMinor: number; proposedMinor: number; currency: string; justification: string; effectiveFrom?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertProposal(tx, {
        id: p.id, tenantId: p.tenantId, fy: p.fy, deptCode: p.deptCode, headId: p.headId,
        ceilingMinor: BigInt(p.ceilingMinor), proposedMinor: BigInt(p.proposedMinor),
        currency: p.currency, justification: p.justification, status: "draft",
        effectiveFrom: p.effectiveFrom ?? todayIST(),
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "budget_proposal", p.id);
    });
  });

  sub(COMMANDS.budgetProposalSubmit, async (msg) => {
    const repo = await import("./formulation-repo.js");
    const { assertProposalTransition } = await import("./formulation-domain.js");
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findProposalByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertProposalTransition(row.status as any, "submitted");
      await repo.updateProposal(tx, p.id, { status: "submitted", updatedBy: msg.actorId });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "transition_submitted", "budget_proposal", p.id);
    });
  });

  sub(COMMANDS.budgetProposalReview, async (msg) => {
    const repo = await import("./formulation-repo.js");
    const { assertProposalTransition } = await import("./formulation-domain.js");
    const p = msg.payload as { id: string; tenantId: string; decision: "accept" | "return"; note?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const to = p.decision === "accept" ? "under_review" : "returned";
      const row = await repo.findProposalByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertProposalTransition(row.status as any, to as any);
      await repo.updateProposal(tx, p.id, {
        status: to, reviewNote: p.note ?? null, reviewedBy: msg.actorId, reviewedAt: new Date(), updatedBy: msg.actorId,
      } as any);
      await audit(tx as Parameters<typeof enqueue>[0], msg, `transition_${to}`, "budget_proposal", p.id);
    });
  });

  sub(COMMANDS.budgetProposalRevise, async (msg) => {
    const repo = await import("./formulation-repo.js");
    const { nextVersion } = await import("./formulation-domain.js");
    const p = msg.payload as {
      id: string; tenantId: string; parentId: string; proposedMinor: number;
      ceilingMinor?: number; justification: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const parent = await repo.findProposalByIdTx(tx, p.parentId, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!parent) throw new NonRetryableError(`[finance/budget] entity ${p.parentId} not found for tenant ${p.tenantId}`);
      const ceiling = p.ceilingMinor !== undefined ? BigInt(p.ceilingMinor) : parent.ceilingMinor;
      await repo.insertProposal(tx, {
        id: p.id, tenantId: p.tenantId, fy: parent.fy, deptCode: parent.deptCode, headId: parent.headId,
        ceilingMinor: ceiling, proposedMinor: BigInt(p.proposedMinor), currency: parent.currency,
        justification: p.justification, status: "draft", parentId: parent.id,
        effectiveFrom: parent.effectiveFrom, version: nextVersion(parent.version),
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "revise", "budget_proposal", p.id);
    });
  });

  sub(COMMANDS.budgetProposalApprove, async (msg) => {
    const repo = await import("./formulation-repo.js");
    const { assertProposalTransition, assertProposalApproverDistinct } = await import("./formulation-domain.js");
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findProposalByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertProposalTransition(row.status as any, "approved");
      assertProposalApproverDistinct(row.createdBy, msg.actorId);
      await repo.updateProposal(tx, p.id, {
        status: "approved", approvedBy: msg.actorId, approvedAt: new Date(), updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.proposalApproved, eventType: EVENTS.proposalApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          proposalId: p.id, headId: row.headId, fy: row.fy, deptCode: row.deptCode,
          proposedMinor: row.proposedMinor.toString(),
        },
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "approve", "budget_proposal", p.id);
    });
  });

  // ── F3 CQRS residuals: outcome / supplementary ────────────────────────────
  sub(COMMANDS.budgetOutcomeCreate, async (msg) => {
    const outcomeRepo = await import("./outcome-repo.js");
    const p = msg.payload as {
      id: string; tenantId: string; headId: string; fy: string;
      allocationId: string | null; schemeId: string | null;
      outputDesc: string; outcomeDesc: string; indicator: string; unit: string;
      polarity?: "higher_is_better" | "lower_is_better";
      baselineValue: number; targetValue: number; allocatedMinor: number;
      currency: string; effectiveFrom: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await outcomeRepo.insertOutcome(tx, {
        polarity: p.polarity ?? "higher_is_better",
        id: p.id, tenantId: p.tenantId, headId: p.headId, fy: p.fy,
        allocationId: p.allocationId, schemeId: p.schemeId,
        outputDesc: p.outputDesc, outcomeDesc: p.outcomeDesc,
        indicator: p.indicator, unit: p.unit,
        baselineValue: BigInt(p.baselineValue), targetValue: BigInt(p.targetValue),
        achievedValue: 0n, allocatedMinor: BigInt(p.allocatedMinor),
        currency: p.currency, status: "active",
        effectiveFrom: p.effectiveFrom,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "budget_outcome", p.id);
    });
  });

  sub(COMMANDS.budgetOutcomeAchievement, async (msg) => {
    const outcomeRepo = await import("./outcome-repo.js");
    const { DomainError } = await import("./domain.js");
    const p = msg.payload as { id: string; tenantId: string; achievedValue: number };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await outcomeRepo.findOutcomeByIdTx(tx, p.id, p.tenantId);
      if (!row) throw new DomainError("NOT_FOUND", "outcome not found");
      if (row.status === "evaluated" || row.status === "closed") {
        throw new DomainError("OUTCOME_ALREADY_EVALUATED", `achievement is locked once the outcome is ${row.status}`);
      }
      await outcomeRepo.updateOutcome(tx, p.id, {
        achievedValue: BigInt(p.achievedValue), achievementRecorded: true, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "record_achievement", "budget_outcome", p.id);
    });
  });

  sub(COMMANDS.budgetOutcomeEvaluate, async (msg) => {
    const outcomeRepo = await import("./outcome-repo.js");
    const { assertEvaluatorDistinct, classifyAchievement } = await import("./outcome-domain.js");
    const p = msg.payload as { id: string; tenantId: string; note: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await outcomeRepo.findOutcomeByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertEvaluatorDistinct(row.createdBy, msg.actorId);
      const rating = classifyAchievement(
        { targetValue: row.targetValue, baselineValue: row.baselineValue, polarity: row.polarity as "higher_is_better" | "lower_is_better" },
        row.achievedValue,
      );
      await outcomeRepo.updateOutcome(tx, p.id, {
        status: "evaluated", evaluationRating: rating, evaluationNote: p.note,
        evaluatedBy: msg.actorId, evaluatedAt: new Date(), updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.outcomeEvaluated, eventType: EVENTS.outcomeEvaluated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          outcomeId: p.id, headId: row.headId, fy: row.fy, rating,
          achievedValue: row.achievedValue.toString(), targetValue: row.targetValue.toString(),
        },
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "evaluate", "budget_outcome", p.id);
    });
  });

  // GAP-FINANCE-BUDGET-DEMAND-GRANTS-04: replace a draft demand's head-wise lines.
  // The demand row is locked FOR UPDATE and status/total re-checked in the same
  // transaction, so concurrent edits or an edit racing a status change cannot both land.
  sub(COMMANDS.demandLinesSet, async (msg) => {
    const dl = await import("./demand-lines.js");
    const p = msg.payload as { tenantId: string; demandId: string; lines: Array<{ headCode: string; amountMinor: string }> };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      try {
        await dl.replaceDemandLinesTx(tx as Parameters<typeof dl.replaceDemandLinesTx>[0], {
          tenantId: p.tenantId, demandId: p.demandId, actorId: msg.actorId,
          lines: p.lines.map((l) => ({ headCode: l.headCode, amountMinor: BigInt(l.amountMinor) })),
        });
      } catch (err) {
        if (err instanceof dl.DemandLinesError) {
          // Lost a concurrent edit or the demand changed state: replaceDemandLinesTx throws before it writes, so
          // nothing is applied. Record the rejection (visible in the audit trail) instead of dropping it silently.
          await enqueue(tx, {
            topic: "audit.event.record", eventType: "audit.event.record",
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              service: "finance", action: "set_lines_rejected", resourceType: "demand_grant", resourceId: p.demandId,
              outcome: "failure", details: { code: err.code, message: err.message },
            },
          });
          return;
        }
        throw err;
      }
      await audit(tx as Parameters<typeof enqueue>[0], msg, "set_lines", "demand_grant", p.demandId);
    });
  });

  sub(COMMANDS.supplementaryCreate, async (msg) => {
    const suppRepo = await import("./supplementary-repo.js");
    const p = msg.payload as {
      id: string; tenantId: string; fy: string; budgetId: string; headId: string;
      amountMinor: number; limitMinor: number; currency: string; kind: string;
      authority: string; reason: string; effectiveFrom: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await suppRepo.insertSupplementary(tx, {
        id: p.id, tenantId: p.tenantId, fy: p.fy, budgetId: p.budgetId, headId: p.headId,
        amountMinor: BigInt(p.amountMinor), limitMinor: BigInt(p.limitMinor),
        currency: p.currency, kind: p.kind, authority: p.authority, reason: p.reason,
        status: "pending_approval", effectiveFrom: p.effectiveFrom,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "create", "supplementary_demand", p.id);
    });
  });

  sub(COMMANDS.supplementaryApprove, async (msg) => {
    const suppRepo = await import("./supplementary-repo.js");
    const budgetRepo = await import("./repo.js");
    const {
      assertSupplementaryTransition, assertSupplementaryApproverDistinct,
    } = await import("./supplementary-domain.js");
    const { DomainError } = await import("./domain.js");
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await suppRepo.findSupplementaryByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertSupplementaryTransition(row.status as any, "approved");
      assertSupplementaryApproverDistinct(row.createdBy, msg.actorId);
      const budget = await budgetRepo.findBudgetByIdTx(tx, row.budgetId);
      if (!budget || budget.tenantId !== p.tenantId) {
        throw new DomainError("NOT_FOUND", "target budget not found");
      }
      const applied = await suppRepo.applySupplementaryToBudget(tx as any, row.budgetId, p.tenantId, row.amountMinor, msg.actorId);
      if (!applied) throw new DomainError("APPLY_FAILED", "could not apply supplementary to budget");
      await suppRepo.updateSupplementary(tx, p.id, {
        status: "approved", approvedBy: msg.actorId, approvedAt: new Date(), updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.supplementaryApproved, eventType: EVENTS.supplementaryApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          supplementaryId: p.id, budgetId: row.budgetId, headId: row.headId, fy: row.fy,
          amountMinor: row.amountMinor.toString(), kind: row.kind, authority: row.authority,
        },
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "approve", "supplementary_demand", p.id);
    });
  });

  sub(COMMANDS.supplementaryReject, async (msg) => {
    const suppRepo = await import("./supplementary-repo.js");
    const { assertSupplementaryTransition } = await import("./supplementary-domain.js");
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await suppRepo.findSupplementaryByIdTx(tx, p.id, p.tenantId);
      // H2: not-found — throw to roll back markProcessed and trigger retry/DLQ.
      if (!row) throw new NonRetryableError(`[finance/budget] entity ${p.id} not found for tenant ${p.tenantId}`);
      assertSupplementaryTransition(row.status as any, "rejected");
      await suppRepo.updateSupplementary(tx, p.id, {
        status: "rejected", rejectReason: p.reason, updatedBy: msg.actorId,
      });
      await audit(tx as Parameters<typeof enqueue>[0], msg, "reject", "supplementary_demand", p.id);
    });
  });

  // GAP2-FINANCE-CHART-OF-ACCOUNTS-07: budget-head (chart-of-accounts) create.
  // The route validates (parent/level, admin control-flag gate) and publishes;
  // this consumer performs the insert and enqueues the audit event in ONE
  // transaction — no route handler writes to Postgres directly anymore.
  sub(COMMANDS.accountCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; code: string; name: string; level: number;
      hoaCode?: string | null; classification?: string | null; parentId?: string | null; isControl?: boolean;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertHead(tx as Parameters<typeof repo.insertHead>[0], {
        id: p.id, tenantId: p.tenantId,
        code: p.code, name: p.name, level: p.level,
        hoaCode: p.hoaCode ?? null, classification: p.classification ?? null,
        parentId: p.parentId ?? null,
        isControl: p.isControl ?? false,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // Flagging a head as a control account gates manual journals, so the
      // control change is audited with its old -> new value, same as before.
      if (p.isControl) await auditHeadControl(tx, msg, p.id, false, true);
    });
    await cache.invalidateResource(msg.tenantId, "accounts");
  });

  // GAP2-FINANCE-CHART-OF-ACCOUNTS-07: budget-head update (name / classification
  // / isControl). Mirrors the old route transaction: re-read the before value
  // inside the tx so the control-flag audit records what was actually replaced.
  sub(COMMANDS.accountUpdate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; name?: string; classification?: string | null; isControl?: boolean;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const before = await repo.findHeadByIdTx(tx as Parameters<typeof repo.findHeadByIdTx>[0], p.id);
      if (!before || before.tenantId !== p.tenantId) {
        throw new NonRetryableError(`[finance/budget] head ${p.id} not found for tenant ${p.tenantId}`);
      }
      const patch: Record<string, unknown> = { updatedBy: msg.actorId };
      if (p.name !== undefined) patch.name = p.name;
      if (p.classification !== undefined) patch.classification = p.classification;
      if (p.isControl !== undefined) patch.isControl = p.isControl;
      await repo.updateHead(tx as Parameters<typeof repo.updateHead>[0], p.id, patch as Parameters<typeof repo.updateHead>[2]);
      // Only a genuine control-flag change is audited (old -> new), matching the
      // original route; a plain rename or an unchanged isControl writes none.
      if (p.isControl !== undefined && before.isControl !== p.isControl) {
        await auditHeadControl(tx, msg, p.id, before.isControl, p.isControl === true);
      }
    });
    await cache.invalidateResource(msg.tenantId, "accounts");
  });

}

/** Audit a control-flag change on a budget head (old -> new), in-transaction. */
async function auditHeadControl(
  tx: Parameters<typeof enqueue>[0],
  msg: CommandEnvelope<unknown>,
  headId: string,
  oldValue: boolean,
  newValue: boolean,
): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: {
      service: "finance", action: "update_head_control", resourceType: "finance_head", resourceId: headId,
      outcome: "success", details: { isControl: { old: oldValue, new: newValue } },
    },
  });
}

async function audit(tx: Parameters<typeof enqueue>[0], msg: Pick<CommandEnvelope, "tenantId" | "actorId" | "correlationId">, action: string, resourceType: string, resourceId: string, details?: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "finance", action, resourceType, resourceId, outcome: "success", ...(details ? { details } : {}) },
  });
}
