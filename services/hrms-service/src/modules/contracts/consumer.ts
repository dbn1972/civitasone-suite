import { pino } from "pino";
import { SAFE_LOG_SERIALIZERS } from "../../shared/safe-error-log.js";
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, CONSUMED_EVENTS, SERVICE } from "../../topics.js";
import { hrmsContracts, hrmsContractRenewals, hrmsContractNotifications } from "./schema.js";
import { assertValidTransition, canRenew, DomainError, calculateDurationMonths } from "./domain.js";
import { employeeTypeMaster, engagementCatalogue, contractRulesFor } from "../employee/engagement-policy.js";
import {
  getContractById,
  getContractByIdTx,
  getActiveContractForEmployeeTx,
  getPendingRenewalForContractTx,
  getNextContractNo,
  getRenewalById,
  getRenewalByIdTx,
  getContractConfigTx,
  getContractHistoryTx,
} from "./repo.js";
import * as employeeRepo from "../employee/repo.js";
import { resolveEmployeeForActor } from "../employee/actor-link.js";
import { eq, and } from "drizzle-orm";
import {
  syncEmployeeContractProjection, reconcileTenantProjection, isProjectionEnabled, invalidateEmployeeCache,
} from "./projection.js";
import { resolveLapsePolicy, LAPSE_FLAGGED_MARK } from "./policy.js";
import type { ContractStatus } from "./types.js";
import { uuidV5 } from "../../shared/ids.js";

const log = pino({ name: "contract-consumer", serializers: SAFE_LOG_SERIALIZERS });
const AUDIT = "audit.event.record";
const NOTIFICATION_SEND = "notification.send";

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Segregation of duties for contract renewal (owner decision 2026-10-14): an
 * actor never renews their own contract, whatever their role. Enforced HERE in
 * the consumer (not only the route) so every producer path -- single renew and
 * bulk-renew -- is covered. The actor's own hrms_employees.id is resolved ONCE
 * before the transaction opens (resolveEmployeeForActor opens its own
 * transaction; nesting it would be the pool-exhaustion deadlock class that
 * contracts-nested-tx-deadlock.test.ts guards), and the comparison runs inside
 * the transaction that holds the markProcessed insert, so a violation rolls
 * the dedup row back together with everything else. An actor with no linked
 * employee record (system / service actor) cannot own a contract, so null.
 */
async function resolveActingEmployeeId(tenantId: string, actorId: string): Promise<string | null> {
  return (await resolveEmployeeForActor(tenantId, actorId))?.id ?? null;
}

function assertNotSelfRenewal(actingEmployeeId: string | null, contractEmployeeId: string, contractId: string): void {
  if (actingEmployeeId !== null && actingEmployeeId === contractEmployeeId) {
    throw new NonRetryableError(
      `SELF_RENEWAL_FORBIDDEN: actor cannot renew their own contract ${contractId}; another approver must initiate it`,
    );
  }
}

async function audit(
  tx: any,
  msg: any,
  action: string,
  resourceType: string,
  resourceId: string,
  extra?: Record<string, unknown>,
): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT,
    eventType: AUDIT,
    tenantId: msg.tenantId,
    actorId: msg.actorId,
    correlationId: msg.correlationId,
    payload: { service: SERVICE, action, resourceType, resourceId, outcome: "success", ...extra },
  });
}

function contractCacheKey(tenantId: string, id: string): string {
  return cache.makeKey(tenantId, "contract", id);
}

function employeeActiveCacheKey(tenantId: string, employeeId: string): string {
  return `${SERVICE}:${tenantId}:contract:employee:${employeeId}:active`;
}

function employeeHistoryCacheKey(tenantId: string, employeeId: string): string {
  return `${SERVICE}:${tenantId}:contract:employee:${employeeId}:history`;
}

function renewalCacheKey(tenantId: string, id: string): string {
  return `${SERVICE}:${tenantId}:contract:renewal:${id}`;
}

function dashboardCacheKey(tenantId: string): string {
  return `${SERVICE}:${tenantId}:contract:dashboard:expiring`;
}

// ─── Registration ────────────────────────────────────────────────────────────

export function registerContractConsumers(queue: Queue): void {
  // ─── 6.1 Contract Lifecycle Commands ─────────────────────────────────────

  queue.subscribe(COMMANDS.contractCreate, async (msg) => {
    const p = msg.payload as {
      id: string;
      tenantId: string;
      employeeId: string;
      startDate: string;
      endDate: string;
      terms: Record<string, unknown>;
    };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Validate employee type is "contract"
      const employee = await employeeRepo.findByIdTx(tx, p.employeeId, p.tenantId);
      if (!employee) {
        throw new NonRetryableError(`Employee not found: ${p.employeeId}`);
      }
      const rules = contractRulesFor(
        employee.employeeType,
        (await tx.select().from(employeeTypeMaster).where(eq(employeeTypeMaster.tenantId, p.tenantId))) as unknown as Record<string, unknown>[],
        (await tx.select().from(engagementCatalogue)) as unknown as Record<string, unknown>[],
      );
      if (!rules.eligible) {
        throw new NonRetryableError(
          `Employee ${p.employeeId} is type '${employee.employeeType}', expected contractual staff`,
        );
      }
      if (rules.maxMonths != null && calculateDurationMonths(p.startDate, p.endDate) > rules.maxMonths) {
        throw new NonRetryableError(
          `Contract for employee ${p.employeeId} exceeds the ${rules.maxMonths}-month maximum`,
        );
      }

      // Check no active contract exists
      const existing = await getActiveContractForEmployeeTx(tx, p.tenantId, p.employeeId);
      if (existing) {
        throw new NonRetryableError(
          `Active contract already exists for employee ${p.employeeId}: ${existing.id}`,
        );
      }

      // Generate contract number
      const contractNo = await getNextContractNo(tx, p.tenantId);

      // Insert contract (status: draft)
      await tx.insert(hrmsContracts).values({
        id: p.id,
        tenantId: p.tenantId,
        employeeId: p.employeeId,
        contractNo,
        startDate: p.startDate,
        endDate: p.endDate,
        terms: p.terms,
        renewalCount: 0,
        status: "draft",
        previousContractId: null,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });

      // Emit contractCreated event + audit
      await enqueue(tx, {
        topic: EVENTS.contractCreated,
        eventType: EVENTS.contractCreated,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { contractId: p.id, contractNo, employeeId: p.employeeId, tenantId: p.tenantId },
      });
      await audit(tx, msg, "create", "contract", p.id);
    });

    // Cache invalidation after transaction commits
    await cache.invalidate(contractCacheKey(p.tenantId, p.id));
    await cache.invalidate(employeeActiveCacheKey(p.tenantId, p.employeeId));
    await cache.invalidate(employeeHistoryCacheKey(p.tenantId, p.employeeId));
    await cache.invalidate(dashboardCacheKey(p.tenantId));
    log.info({ messageId: msg.messageId, contractId: p.id }, "contract created");
  });

  queue.subscribe(COMMANDS.contractActivate, async (msg) => {
    const p = msg.payload as {
      tenantId: string;
      contractId: string;
    };

    let projEmp: string | null = null; // set only when this delivery really did the work (not an idempotent skip)
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const contract = await getContractByIdTx(tx, p.tenantId, p.contractId);
      if (!contract) {
        throw new NonRetryableError(`Contract not found: ${p.contractId}`);
      }

      try {
        assertValidTransition(contract.status as ContractStatus, "active");
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(err.message);
        throw err;
      }

      await tx
        .update(hrmsContracts)
        .set({ status: "active", updatedBy: msg.actorId, updatedAt: new Date() })
        .where(
          and(eq(hrmsContracts.id, p.contractId), eq(hrmsContracts.tenantId, p.tenantId)),
        );

      await audit(tx, msg, "activate", "contract", p.contractId);
      await syncEmployeeContractProjection(tx, p.tenantId, contract.employeeId); // S8 G5 (no-op unless tenant opted in)
      projEmp = contract.employeeId;
    });

    await cache.invalidate(contractCacheKey(p.tenantId, p.contractId));
    await cache.invalidate(dashboardCacheKey(p.tenantId));
    if (projEmp) await invalidateEmployeeCache(p.tenantId, projEmp);
    log.info({ messageId: msg.messageId, contractId: p.contractId }, "contract activated");
  });

  queue.subscribe(COMMANDS.contractTerminate, async (msg) => {
    const p = msg.payload as {
      tenantId: string;
      contractId: string;
    };

    let projEmp: string | null = null; // set only when this delivery really did the work (not an idempotent skip)
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const contract = await getContractByIdTx(tx, p.tenantId, p.contractId);
      if (!contract) {
        throw new NonRetryableError(`Contract not found: ${p.contractId}`);
      }

      try {
        assertValidTransition(contract.status as ContractStatus, "terminated");
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(err.message);
        throw err;
      }

      await tx
        .update(hrmsContracts)
        .set({ status: "terminated", updatedBy: msg.actorId, updatedAt: new Date() })
        .where(
          and(eq(hrmsContracts.id, p.contractId), eq(hrmsContracts.tenantId, p.tenantId)),
        );

      await audit(tx, msg, "terminate", "contract", p.contractId);
      await syncEmployeeContractProjection(tx, p.tenantId, contract.employeeId);
      projEmp = contract.employeeId;
    });

    await cache.invalidate(contractCacheKey(p.tenantId, p.contractId));
    await cache.invalidate(dashboardCacheKey(p.tenantId));
    if (projEmp) await invalidateEmployeeCache(p.tenantId, projEmp);
    log.info({ messageId: msg.messageId, contractId: p.contractId }, "contract terminated");
  });

  // ─── 6.2 Renewal Initiation ────────────────────────────────────────────────

  queue.subscribe(COMMANDS.contractRenewalInitiate, async (msg) => {
    const p = msg.payload as {
      id: string;
      tenantId: string;
      contractId: string;
      newEndDate: string;
      newTerms: Record<string, unknown>;
      initiatedBy: string;
    };

    const actingEmployeeId = await resolveActingEmployeeId(p.tenantId, msg.actorId);

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const contract = await getContractByIdTx(tx, p.tenantId, p.contractId);
      if (!contract) {
        throw new NonRetryableError(`Contract not found: ${p.contractId}`);
      }
      assertNotSelfRenewal(actingEmployeeId, contract.employeeId, p.contractId);

      const status = contract.status as ContractStatus;

      // If escalated, transition to expiring first
      if (status === "escalated") {
        try {
          assertValidTransition("escalated", "expiring");
        } catch (err) {
          if (err instanceof DomainError) throw new NonRetryableError(err.message);
          throw err;
        }
        await tx
          .update(hrmsContracts)
          .set({ status: "expiring", updatedBy: msg.actorId, updatedAt: new Date() })
          .where(
            and(eq(hrmsContracts.id, p.contractId), eq(hrmsContracts.tenantId, p.tenantId)),
          );
      } else if (status !== "active" && status !== "expiring") {
        throw new NonRetryableError(
          `Contract ${p.contractId} status '${status}' is not valid for renewal (must be active, expiring, or escalated)`,
        );
      }

      // Check no pending renewal exists
      const pendingRenewal = await getPendingRenewalForContractTx(tx, p.tenantId, p.contractId);
      if (pendingRenewal) {
        throw new NonRetryableError(
          `Pending renewal already exists for contract ${p.contractId}: ${pendingRenewal.id}`,
        );
      }

      // Check max duration not exceeded
      const config = await getContractConfigTx(tx, p.tenantId);
      const history = await getContractHistoryTx(tx, p.tenantId, contract.employeeId) ?? [];
      const maxMonths = (config as any)?.maxContractMonths ?? null;
      const eligibility = canRenew(
        history.map((c: any) => ({ startDate: c.startDate, endDate: c.endDate })),
        p.newEndDate,
        maxMonths,
      );
      if (!eligibility.allowed) {
        throw new NonRetryableError(
          `Max contract duration exceeded: total ${eligibility.totalMonths} months exceeds limit of ${eligibility.maxMonths} months`,
        );
      }

      // Determine renewal number
      const renewalNumber = (contract.renewalCount as number) + 1;

      // Create Renewal Record
      const approvalChain = (config as any)?.approvalChain ?? [];
      await tx.insert(hrmsContractRenewals).values({
        id: p.id,
        tenantId: p.tenantId,
        contractId: p.contractId,
        renewalNumber,
        initiatedBy: p.initiatedBy ?? msg.actorId,
        status: "pending_approval",
        newEndDate: p.newEndDate,
        originalTerms: contract.terms as Record<string, unknown>,
        newTerms: p.newTerms,
        approvalChain,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });

      // Submit to workflow-service via outbox (HTTP POST is handled by relay/integration)
      await enqueue(tx, {
        topic: "workflow.instance.create",
        eventType: "workflow.instance.create",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          entityType: "contract_renewal",
          entityId: p.id,
          tenantId: p.tenantId,
          approvalChain,
          context: {
            contractId: p.contractId,
            contractNo: contract.contractNo,
            employeeId: contract.employeeId,
            newEndDate: p.newEndDate,
            newTerms: p.newTerms,
          },
        },
      });

      await audit(tx, msg, "renewal_initiate", "contract_renewal", p.id);
    });

    await cache.invalidate(contractCacheKey(p.tenantId, p.contractId));
    await cache.invalidate(renewalCacheKey(p.tenantId, p.id));
    await cache.invalidate(dashboardCacheKey(p.tenantId));
    log.info({ messageId: msg.messageId, renewalId: p.id }, "contract renewal initiated");
  });

  // ─── 6.3 Renewal Decision Callback ─────────────────────────────────────────

  queue.subscribe(CONSUMED_EVENTS.contractRenewalDecided, async (msg) => {
    const p = msg.payload as {
      tenantId: string;
      renewalId: string;
      decision: "approved" | "rejected";
      decidedBy: string;
      rejectionReason?: string;
      budgetCheck?: { available: boolean; shortfallMinor?: number; budgetRef?: string };
    };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const renewal = await getRenewalByIdTx(tx, p.tenantId, p.renewalId);
      if (!renewal) {
        throw new NonRetryableError(`Renewal not found: ${p.renewalId}`);
      }

      const contract = await getContractByIdTx(tx, p.tenantId, renewal.contractId);
      if (!contract) {
        throw new NonRetryableError(`Contract not found: ${renewal.contractId}`);
      }

      // Budget check: if finance step flagged insufficient
      if (p.budgetCheck && !p.budgetCheck.available) {
        await tx
          .update(hrmsContractRenewals)
          .set({
            status: "budget_insufficient",
            budgetRef: p.budgetCheck.budgetRef ?? null,
            updatedBy: msg.actorId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(hrmsContractRenewals.id, p.renewalId),
              eq(hrmsContractRenewals.tenantId, p.tenantId),
            ),
          );

        // Notify about budget insufficiency
        await enqueue(tx, {
          topic: NOTIFICATION_SEND,
          eventType: NOTIFICATION_SEND,
          tenantId: p.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            tenantId: p.tenantId,
            recipients: [contract.employeeId],
            channels: ["email", "in_app"],
            template: "contract_renewal_budget_insufficient",
            data: {
              contractNo: contract.contractNo,
              shortfallMinor: p.budgetCheck.shortfallMinor,
            },
          },
        });

        await audit(tx, msg, "renewal_budget_insufficient", "contract_renewal", p.renewalId);
        return;
      }

      if (p.decision === "approved") {
        // Update renewal to approved
        await tx
          .update(hrmsContractRenewals)
          .set({
            status: "approved",
            approvedBy: p.decidedBy,
            approvedAt: new Date(),
            updatedBy: msg.actorId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(hrmsContractRenewals.id, p.renewalId),
              eq(hrmsContractRenewals.tenantId, p.tenantId),
            ),
          );

        // Create new contract linked via previousContractId
        const newContractNo = await getNextContractNo(tx, p.tenantId);
        const newContractId = crypto.randomUUID();

        await tx.insert(hrmsContracts).values({
          id: newContractId,
          tenantId: p.tenantId,
          employeeId: contract.employeeId,
          contractNo: newContractNo,
          startDate: contract.endDate, // new contract starts where old ended
          endDate: renewal.newEndDate,
          terms: renewal.newTerms as Record<string, unknown>,
          renewalCount: (contract.renewalCount as number) + 1,
          status: "draft",
          previousContractId: contract.id,
          createdBy: msg.actorId,
          updatedBy: msg.actorId,
        });

        // Update renewal with new contract reference
        await tx
          .update(hrmsContractRenewals)
          .set({ newContractId })
          .where(
            and(
              eq(hrmsContractRenewals.id, p.renewalId),
              eq(hrmsContractRenewals.tenantId, p.tenantId),
            ),
          );

        // Transition old contract to "renewed"
        await tx
          .update(hrmsContracts)
          .set({ status: "renewed", updatedBy: msg.actorId, updatedAt: new Date() })
          .where(
            and(eq(hrmsContracts.id, contract.id), eq(hrmsContracts.tenantId, p.tenantId)),
          );

        // Emit contractRenewed event
        await enqueue(tx, {
          topic: EVENTS.contractRenewed,
          eventType: EVENTS.contractRenewed,
          tenantId: p.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            contractId: contract.id,
            newContractId,
            renewalId: p.renewalId,
            employeeId: contract.employeeId,
            tenantId: p.tenantId,
          },
        });

        await audit(tx, msg, "renewal_approved", "contract_renewal", p.renewalId);
        await syncEmployeeContractProjection(tx, p.tenantId, contract.employeeId);
      } else {
        // Decision is "rejected"
        await tx
          .update(hrmsContractRenewals)
          .set({
            status: "rejected",
            rejectedBy: p.decidedBy,
            rejectedAt: new Date(),
            rejectionReason: p.rejectionReason ?? null,
            updatedBy: msg.actorId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(hrmsContractRenewals.id, p.renewalId),
              eq(hrmsContractRenewals.tenantId, p.tenantId),
            ),
          );

        // Notify about rejection
        await enqueue(tx, {
          topic: NOTIFICATION_SEND,
          eventType: NOTIFICATION_SEND,
          tenantId: p.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            tenantId: p.tenantId,
            recipients: [contract.employeeId],
            channels: ["email", "in_app"],
            template: "contract_renewal_rejected",
            data: {
              contractNo: contract.contractNo,
              rejectionReason: p.rejectionReason,
            },
          },
        });

        await audit(tx, msg, "renewal_rejected", "contract_renewal", p.renewalId);
      }
    });

    await cache.invalidate(renewalCacheKey(p.tenantId, p.renewalId));
    await cache.invalidate(dashboardCacheKey(p.tenantId));
    // Invalidate contract caches (renewal affects contract status)
    const renewal = await getRenewalById(p.tenantId, p.renewalId);
    if (renewal) {
      await cache.invalidate(contractCacheKey(p.tenantId, renewal.contractId));
      const contract = await getContractById(p.tenantId, renewal.contractId);
      if (contract) {
        await cache.invalidate(employeeActiveCacheKey(p.tenantId, contract.employeeId));
        await cache.invalidate(employeeHistoryCacheKey(p.tenantId, contract.employeeId));
        await invalidateEmployeeCache(p.tenantId, contract.employeeId);
      }
    }
    log.info({ messageId: msg.messageId, renewalId: p.renewalId, decision: p.decision }, "contract renewal decided");
  });

  // ─── 6.4 Bulk Renewal ──────────────────────────────────────────────────────

  queue.subscribe(COMMANDS.contractRenewalBulk, async (msg) => {
    // TX-009: this handler processes each contract in its OWN transaction
    // (by design -- one bad contract must not roll back its siblings), so it
    // can't be gated by a single wrapping db.transaction the way every other
    // handler in this file is (contractCreate, contractActivate, etc. all
    // start with `if (!(await markProcessed(tx, msg.messageId))) return;`
    // inside their one transaction). This handler had NO message-level dedup
    // at all: a redelivered bulk-renewal message -- a real at-least-once
    // retry after a crash, or a delayed dead-letter replay -- re-ran the
    // entire loop. The per-contract "pending renewal already exists" check
    // below only blocks a second renewal while the FIRST one from this same
    // message is still undecided; once that renewal has been approved or
    // rejected, a late redelivery of the original message sails past that
    // check and creates a brand-new, genuinely duplicate renewal record for
    // a real employee contract.
    //
    // review-fix (post-merge-review of this same PR): an EARLIER version of
    // this fix closed the hole above with a single, dedicated
    // `markProcessed(tx, msg.messageId)` gate committed in its OWN
    // transaction BEFORE this loop even started. That over-corrected: if the
    // process crashed/threw partway through the loop -- AFTER that early
    // gate had already committed -- a redelivery of the identical message
    // would see `isNew = false` and return immediately, permanently and
    // silently skipping every contract not yet reached, with no error and no
    // further retry (trading the original duplicate-record bug for a
    // silent-incomplete-bulk-operation bug).
    //
    // Fixed by dropping the single message-level gate entirely and giving
    // EACH contract its own permanent idempotency key instead, derived (not
    // random) via `uuidV5` from `${msg.messageId}:${contractId}` --
    // services/asset-service/src/shared/ids.ts's `uuidV5` is the established
    // pattern in this codebase for exactly this: `_inbox.processed.message_id`
    // is a uuid column, so a composite string key can't be inserted as-is and
    // must be derived through a stable hash first. `markProcessed` on that
    // per-contract key is the FIRST statement inside each contract's own
    // transaction below -- the same placement convention every single-item
    // handler in this file already uses for `msg.messageId` -- so:
    //   - a contract whose transaction already committed (in an earlier
    //     delivery of this same message) is skipped here with no
    //     re-validation and no duplicate insert, REGARDLESS of whether its
    //     renewal has since been decided (strictly stronger than the old
    //     "pending renewal already exists" check, which only protects an
    //     undecided renewal);
    //   - a contract never reached, or whose attempt threw and rolled back
    //     (rollback takes the per-contract markProcessed insert with it,
    //     same as any other handler here), runs fresh on redelivery instead
    //     of being silently skipped.
    // The bulk_renewal_complete summary audit below stays unconditional (as
    // before this review-fix): a redelivery that resumes a partially-done
    // bulk operation records its own summary, with per-contract results that
    // now distinguish `alreadyProcessed` from a fresh success/failure --
    // unlike the pre-fix bug, this is an accurate account of THIS delivery,
    // not a contradictory duplicate.
    const p = msg.payload as {
      tenantId: string;
      contractIds: string[];
      newEndDate: string;
      newTerms: Record<string, unknown>;
      initiatedBy: string;
    };

    const results: Array<{
      contractId: string;
      success: boolean;
      renewalId?: string;
      error?: string;
      alreadyProcessed?: boolean;
    }> = [];

    const actingEmployeeId = await resolveActingEmployeeId(p.tenantId, msg.actorId);

    for (const contractId of p.contractIds) {
      try {
        const renewalId = crypto.randomUUID();
        // Per-contract idempotency key: deterministic, so a redelivery of
        // this SAME bulk message maps contractId to the SAME key every time.
        const contractKey = uuidV5(`${msg.messageId}:${contractId}`);

        const isNewContract = await db.transaction(async (tx) => {
          if (!(await markProcessed(tx, contractKey))) return false;

          // Validate contract independently
          const contract = await getContractByIdTx(tx, p.tenantId, contractId);
          if (!contract) {
            throw new NonRetryableError(`Contract not found: ${contractId}`);
          }
          assertNotSelfRenewal(actingEmployeeId, contract.employeeId, contractId);

          const status = contract.status as ContractStatus;
          if (status === "escalated" && resolveLapsePolicy(await getContractConfigTx(tx, p.tenantId)).action === "flag_only") {
            // S8 G5: a flag_only tenant leaves lapsed contracts escalated; HR must be able to renew them. Other tenants keep refusing it.
            try {
              assertValidTransition("escalated", "expiring");
            } catch (err) {
              if (err instanceof DomainError) throw new NonRetryableError(err.message);
              throw err;
            }
            await tx
              .update(hrmsContracts)
              .set({ status: "expiring", updatedBy: msg.actorId, updatedAt: new Date() })
              .where(and(eq(hrmsContracts.id, contractId), eq(hrmsContracts.tenantId, p.tenantId)));
          } else if (status !== "active" && status !== "expiring") {
            throw new NonRetryableError(
              `Contract ${contractId} status '${status}' is not valid for renewal`,
            );
          }

          // Check no pending renewal
          const pendingRenewal = await getPendingRenewalForContractTx(tx, p.tenantId, contractId);
          if (pendingRenewal) {
            throw new NonRetryableError(`Pending renewal already exists for contract ${contractId}`);
          }

          // Check max duration
          const config = await getContractConfigTx(tx, p.tenantId);
          const history = await getContractHistoryTx(tx, p.tenantId, contract.employeeId) ?? [];
          const maxMonths = (config as any)?.maxContractMonths ?? null;
          const eligibility = canRenew(
            history.map((c: any) => ({ startDate: c.startDate, endDate: c.endDate })),
            p.newEndDate,
            maxMonths,
          );
          if (!eligibility.allowed) {
            throw new NonRetryableError(
              `Max duration exceeded for contract ${contractId}`,
            );
          }

          const renewalNumber = (contract.renewalCount as number) + 1;
          const approvalChain = (config as any)?.approvalChain ?? [];

          // Create individual renewal record
          await tx.insert(hrmsContractRenewals).values({
            id: renewalId,
            tenantId: p.tenantId,
            contractId,
            renewalNumber,
            initiatedBy: p.initiatedBy ?? msg.actorId,
            status: "pending_approval",
            newEndDate: p.newEndDate,
            originalTerms: contract.terms as Record<string, unknown>,
            newTerms: p.newTerms,
            approvalChain,
            createdBy: msg.actorId,
            updatedBy: msg.actorId,
          });

          await audit(tx, msg, "bulk_renewal_initiate", "contract_renewal", renewalId);
          return true;
        });

        if (!isNewContract) {
          // Already committed in an earlier delivery of this same message --
          // do not reprocess or duplicate.
          results.push({ contractId, success: true, alreadyProcessed: true });
          continue;
        }

        results.push({ contractId, success: true, renewalId });
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        results.push({ contractId, success: false, error: errorMsg });
        log.warn({ contractId, error: errorMsg }, "bulk renewal: contract failed");
      }
    }

    // Emit audit for the bulk operation
    await db.transaction(async (tx) => {
      await audit(tx, msg, "bulk_renewal_complete", "contract_renewal_bulk", msg.messageId, {
        total: p.contractIds.length,
        succeeded: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
        results,
      });
    });

    await cache.invalidate(dashboardCacheKey(p.tenantId));
    log.info(
      { messageId: msg.messageId, total: p.contractIds.length, succeeded: results.filter((r) => r.success).length },
      "bulk renewal processed",
    );
  });

  // ─── 6.5 Auto-Separation ──────────────────────────────────────────────────

  queue.subscribe(COMMANDS.contractAutoSeparate, async (msg) => {
    const p = msg.payload as {
      tenantId: string;
      contractId: string;
    };

    let projEmp: string | null = null; // set only when this delivery really did the work (not an idempotent skip)
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const contract = await getContractByIdTx(tx, p.tenantId, p.contractId);
      if (!contract) {
        throw new NonRetryableError(`Contract not found: ${p.contractId}`);
      }

      const config = await getContractConfigTx(tx, p.tenantId);
      const autoSeparationEnabled = (config as any)?.autoSeparationEnabled ?? true;

      // S8 G5: a flag_only tenant never auto-separates, whoever published this command (the nightly detector or a manual trigger).
      if (resolveLapsePolicy(config).action === "flag_only") {
        await audit(tx, msg, "auto_separate_skipped", "contract", p.contractId, { reason: "lapse_action_flag_only" });
        // The policy may have flipped after the detector already expired the contract: tell HR once (deduped through the
        // lapse-flag marker the detector uses) so nothing is silently stuck needing a decision.
        const already = await tx.select({ id: hrmsContractNotifications.id }).from(hrmsContractNotifications)
          .where(and(eq(hrmsContractNotifications.tenantId, p.tenantId), eq(hrmsContractNotifications.contractId, p.contractId), eq(hrmsContractNotifications.milestone, LAPSE_FLAGGED_MARK)))
          .limit(1);
        if (already.length === 0) {
          await enqueue(tx, {
            topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND, tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              tenantId: p.tenantId, recipients: [contract.employeeId], roles: ["hr_admin"], channels: ["email", "in_app"],
              template: "contract_lapsed_flagged",
              data: { contractId: p.contractId, contractNo: contract.contractNo, employeeId: contract.employeeId, endDate: contract.endDate, status: contract.status },
            },
          });
          await tx.insert(hrmsContractNotifications).values({ tenantId: p.tenantId, contractId: p.contractId, milestone: LAPSE_FLAGGED_MARK });
          await audit(tx, msg, "lapse_flagged", "contract", p.contractId, { reason: "lapse_action_flag_only" });
        }
        return;
      }

      if (autoSeparationEnabled) {
        // Publish separation command
        await enqueue(tx, {
          topic: COMMANDS.lifecycleSeparate,
          eventType: COMMANDS.lifecycleSeparate,
          tenantId: p.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            tenantId: p.tenantId,
            employeeId: contract.employeeId,
            separationType: "contract_expiry",
            contractId: p.contractId,
            effectiveDate: contract.endDate,
          },
        });

        // Transition contract to expired
        await tx
          .update(hrmsContracts)
          .set({ status: "expired", updatedBy: msg.actorId, updatedAt: new Date() })
          .where(
            and(eq(hrmsContracts.id, p.contractId), eq(hrmsContracts.tenantId, p.tenantId)),
          );

        // Emit contractSeparated event
        await enqueue(tx, {
          topic: EVENTS.contractSeparated,
          eventType: EVENTS.contractSeparated,
          tenantId: p.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            contractId: p.contractId,
            employeeId: contract.employeeId,
            tenantId: p.tenantId,
            separationType: "contract_expiry",
          },
        });

        await audit(tx, msg, "auto_separate", "contract", p.contractId);
        await syncEmployeeContractProjection(tx, p.tenantId, contract.employeeId);
        projEmp = contract.employeeId;
      } else {
        // Auto-separation disabled: send alert notification to HR_Admin only
        await enqueue(tx, {
          topic: NOTIFICATION_SEND,
          eventType: NOTIFICATION_SEND,
          tenantId: p.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            tenantId: p.tenantId,
            recipients: [],
            roles: ["hr_admin"],
            channels: ["email", "in_app"],
            template: "contract_expiry_alert_no_separation",
            data: {
              contractId: p.contractId,
              contractNo: contract.contractNo,
              employeeId: contract.employeeId,
              endDate: contract.endDate,
            },
          },
        });

        await audit(tx, msg, "auto_separate_skipped", "contract", p.contractId, {
          reason: "auto_separation_disabled",
        });
      }
    });

    await cache.invalidate(contractCacheKey(p.tenantId, p.contractId));
    await cache.invalidate(dashboardCacheKey(p.tenantId));
    if (projEmp) await invalidateEmployeeCache(p.tenantId, projEmp);
    log.info({ messageId: msg.messageId, contractId: p.contractId }, "contract auto-separation processed");
  });

  // ─── S8 G5: rebuild the employee contract/project read-model (tenant opt-in; idempotent) ───────────────

  queue.subscribe(COMMANDS.contractProjectionReconcile, async (msg) => {
    const p = msg.payload as { tenantId: string };
    let repairedIds: string[] = [];
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      if (!(await isProjectionEnabled(tx, p.tenantId))) return;
      const r = await reconcileTenantProjection(tx, p.tenantId, true);
      repairedIds = r.repairedIds;
      await audit(tx, msg, "projection_reconcile", "contract_config", p.tenantId, { checked: r.checked, drifted: r.drifted, repaired: r.repaired });
    });
    for (const id of repairedIds) await invalidateEmployeeCache(p.tenantId, id);
    log.info({ messageId: msg.messageId, repaired: repairedIds.length }, "employee contract projection reconciled");
  });

  log.info("contract consumers registered");
}
