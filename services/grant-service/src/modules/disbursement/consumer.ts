import { randomUUID } from "node:crypto";
import type { Queue } from "@civitasone/queue";
import { NonRetryableError } from "@civitasone/queue";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, CONSUMED_EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as appRepo from "../application/repo.js";
import * as schemeRepo from "../scheme/repo.js";
import * as ucRepo from "../utilisation/repo.js";
import { assertDisbursementWithinApproved, canRetryDisbursement, MAX_DISBURSEMENT_RETRIES, isSchemeReleasable, effectiveGrantStatus, isRealRailReference, allowUnverifiedRailReference } from "./domain.js";
import { eftFundContext } from "./fund-context.js";

async function notifyDisbursementOutcome(
  tx: Parameters<typeof enqueue>[0],
  msg: { tenantId: string; actorId: string; correlationId: string },
  applicationId: string,
  eventType: string,
  variables: Record<string, string>,
): Promise<void> {
  const app = await appRepo.findApplicationByIdTx(tx, applicationId, msg.tenantId);
  if (!app) return;
  await enqueue(tx, {
    topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: buildNotificationPayload({
      eventType,
      recipient: app.beneficiaryId,
      recipientId: app.beneficiaryId,
      variables,
    }),
  });
}

/**
 * V4-D-04: compensation for a terminally failed payout. The scheme budget was reserved and the installment flipped to
 * `disbursed` at initiation; the money never left, so give the reservation back and re-open the installment for release.
 * Callers invoke this only for the one delivery that actually moved the disbursement to `failed`
 * (repo.failInitiatedDisbursementTx), so it runs exactly once.
 */
async function compensateFailedDisbursement(
  tx: Parameters<typeof enqueue>[0],
  disbursement: { installmentId: string; tenantId: string; amountMinor: bigint },
  actorId: string,
): Promise<void> {
  const installment = await repo.findInstallmentByIdTx(tx, disbursement.installmentId, disbursement.tenantId);
  if (!installment) return;
  const app = await appRepo.findApplicationByIdTx(tx, installment.applicationId, disbursement.tenantId);
  if (app?.schemeId) {
    await schemeRepo.releaseSchemeBudget(tx, app.schemeId, disbursement.tenantId, disbursement.amountMinor);
  }
  await repo.updateInstallment(tx, disbursement.installmentId, { status: "pending", updatedBy: actorId });
}

export function registerDisbursementConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.installmentCreate, async (msg) => {
    const p = msg.payload as {
      applicationId: string; tenantId: string; currency: string;
      installments: Array<{ id: string; installmentNo: number; amountMinor: number; condition?: string; dueDate?: string }>;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      for (const inst of p.installments) {
        await repo.insertInstallment(tx, {
          id: inst.id, tenantId: p.tenantId, applicationId: p.applicationId,
          installmentNo: inst.installmentNo,
          amountMinor: BigInt(inst.amountMinor),
          currency: p.currency ?? "INR",
          status: "pending",
          condition: inst.condition ?? null,
          dueDate: inst.dueDate ?? null,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
      }
      await audit(tx, msg, "create_installments", "grant_installment", p.applicationId);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "installments", p.applicationId));
  });

  queue.subscribe(COMMANDS.disbursementInitiate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; installmentId: string;
      mode: string; beneficiaryBankRef?: string; reason?: string; requireApproval?: boolean; railReference?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const installment = await repo.findInstallmentByIdTx(tx, p.installmentId, p.tenantId);
      if (!installment) return;

      // Idempotency guard: installment already disbursed — reject duplicate
      if (installment.status === "disbursed") {
        await enqueue(tx, {
          topic: "grant.disbursement.duplicate", eventType: "grant.disbursement.duplicate",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { installmentId: p.installmentId, reason: "DUPLICATE_DISBURSEMENT: this installment has already been disbursed" },
        });
        return;
      }

      // Guard: total disbursed must not exceed approved amount
      // M1 FIX: use FOR UPDATE lock to prevent concurrent over-disbursement.
      const app = await appRepo.findApplicationByIdForUpdate(tx, installment.applicationId, installment.tenantId);

      // V4-D-03: an installment is paid at most once. The `disbursed` status above only flips at payout, so a
      // disbursement still held in pending_approval (or in flight / completed) must also count as a duplicate.
      // Checked AFTER the application row lock so two concurrent initiates for the same installment serialise here.
      // A failed or cancelled disbursement does not block a re-release.
      if (await repo.findActiveDisbursementForInstallmentTx(tx, p.installmentId, p.tenantId)) {
        await enqueue(tx, {
          topic: "grant.disbursement.duplicate", eventType: "grant.disbursement.duplicate",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { installmentId: p.installmentId, reason: "DUPLICATE_DISBURSEMENT: a disbursement for this installment is already pending, in flight or completed" },
        });
        return;
      }
      // GAP-GRANTS-INSTALLMENTS-03: audited, fail-closed rejection (no EFT, no budget reservation).
      const rejectRelease = async (reason: string, extra: Record<string, unknown> = {}) => {
        await enqueue(tx, {
          topic: "grant.disbursement.rejected", eventType: "grant.disbursement.rejected",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { installmentId: p.installmentId, applicationId: installment.applicationId, reason, ...extra },
        });
        await audit(tx, msg, "disburse", "grant_installment", p.installmentId, "failure", { reason: reason.split(":")[0] });
      };

      if (app) {
        // GAP-GRANTS-INSTALLMENTS-03: a withdrawn / rejected / cancelled / suspended grant is never released.
        const appGrantStatus = effectiveGrantStatus(app.status, null);
        if (appGrantStatus === "cancelled" || appGrantStatus === "suspended") {
          await rejectRelease(`GRANT_NOT_ACTIVE: cannot release an installment while the grant is ${app.status}`, { applicationStatus: app.status });
          return;
        }
        // GAP-GRANTS-INSTALLMENTS-03: never release while the funding scheme is
        // suspended or closed (a "suspended grant"). The UI blocks the control,
        // but the server is the authority — fail closed here with an auditable
        // rejection event (no EFT, no budget reservation).
        // Defensive: only look up the scheme when a schemeId is present — a
        // bare undefined id reaches the pg driver as an UNDEFINED_VALUE and
        // aborts the whole disburse transaction. An absent/unknown scheme
        // falls through to the other gates (isSchemeReleasable(null) === true).
        const schemeForStatus = app.schemeId
          ? await schemeRepo.findSchemeByIdTx(tx, app.schemeId, installment.tenantId)
          : null;
        if (schemeForStatus && !isSchemeReleasable(schemeForStatus.status)) {
          await enqueue(tx, {
            topic: "grant.disbursement.rejected", eventType: "grant.disbursement.rejected",
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              installmentId: p.installmentId,
              applicationId: installment.applicationId,
              schemeId: app.schemeId,
              schemeStatus: schemeForStatus.status,
              reason: `GRANT_NOT_ACTIVE: cannot release an installment while the scheme is ${schemeForStatus.status}`,
            },
          });
          await audit(tx, msg, "disburse", "grant_installment", p.installmentId, "failure", { reason: "GRANT_NOT_ACTIVE", schemeStatus: schemeForStatus.status });
          return;
        }
        const alreadyDisbursed = await repo.sumDisbursedForApplication(tx, installment.applicationId, installment.tenantId);
        try {
          assertDisbursementWithinApproved(app.amountApprovedMinor, alreadyDisbursed, installment.amountMinor);
        } catch {
          await enqueue(tx, {
            topic: EVENTS.disbursementExceedsApproved, eventType: EVENTS.disbursementExceedsApproved,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { installmentId: p.installmentId, approved: app.amountApprovedMinor.toString(), alreadyDisbursed: alreadyDisbursed.toString() },
          });
          return;
        }
      }

      // GAP-GRANTS-INSTALLMENTS-03: tranches are released in order - #3 never before #2.
      const earlierPending = await repo.findEarlierPendingInstallmentTx(tx, installment.applicationId, installment.tenantId, installment.installmentNo);
      if (earlierPending) {
        await rejectRelease(
          `OUT_OF_SEQUENCE: installment #${earlierPending.installmentNo} of this grant must be released before #${installment.installmentNo}`,
          { installmentNo: installment.installmentNo, blockingInstallmentNo: earlierPending.installmentNo },
        );
        return;
      }

      // PFMS critical rule: installment N+1 cannot be released unless a UC has been
      // submitted for the application (confirming utilisation of previous tranche).
      // Installment 1 (no = 1) is exempt from this gate; all subsequent installments require UC.
      if (installment.installmentNo > 1) {
        const ucExists = await ucRepo.hasSubmittedUcForApplicationTx(
          tx,
          installment.applicationId,
          installment.tenantId,
          installment.installmentNo,
        );
        if (!ucExists) {
          await enqueue(tx, {
            topic: EVENTS.ucGateBlocked, eventType: EVENTS.ucGateBlocked,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              installmentId: p.installmentId, installmentNo: installment.installmentNo,
              applicationId: installment.applicationId,
              reason: "UC_GATE_BLOCKED: the prior tranche's Utilisation Certificate must be submitted AND validated before releasing the next tranche (PFMS rule)",
            },
          });
          return;
        }
      }

      // P0-5 scheme budget control: atomically reserve this installment against the
      // scheme budget AFTER all rejection gates (duplicate / approved / UC) have
      // passed, so a blocked tranche never leaks budget. The conditional UPDATE only
      // succeeds when disbursed_minor + amount <= budget_minor (tenant-scoped), so
      // concurrent disbursements cannot overspend the envelope. Reject (no EFT) on failure.
      {
        const appForBudget = await appRepo.findApplicationByIdTx(tx, installment.applicationId, installment.tenantId);
        const schemeId = appForBudget?.schemeId;
        if (schemeId) {
          const reserved = await schemeRepo.reserveSchemeBudget(
            tx, schemeId, installment.tenantId, installment.amountMinor,
          );
          if (!reserved) {
            await enqueue(tx, {
              topic: EVENTS.schemeBudgetExceeded, eventType: EVENTS.schemeBudgetExceeded,
              tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: {
                installmentId: p.installmentId, schemeId,
                amountMinor: installment.amountMinor.toString(),
                reason: "SCHEME_BUDGET_EXCEEDED: disbursing this installment would exceed the scheme budget envelope",
              },
            });
            return;
          }
        }
      }

      // W1.3: Wire the real PFMS adapter for disbursement initiation.
      // In mock mode (default), returns a synthetic txnId. In sandbox/production,
      // calls the real PFMS e-Kuber API. Fail-closed when unconfigured.
      let pfmsTxnId: string;
      if (p.mode === "PFMS") {
        // `initiateDisbursement` is intentionally not called below anymore — see
        // the fail-closed comment in the isConfigured() branch.
        const { isConfigured } = await import("@civitasone/gov-adapters/pfms");
        if (isConfigured()) {
          // Resolve beneficiary details for PFMS submission. grant-service never
          // stores a full account number (DPDP masking — see beneficiary/schema.ts),
          // so a real (non-mock) PFMS call cannot be completed from local data alone.
          // Fail closed rather than send PFMS a blank/masked bank account: a rejected
          // or misrouted real disbursement to a citizen is worse than a loud failure
          // here, and this message will retry/DLQ instead of silently corrupting a
          // government payment request.
          // NonRetryableError: this is a permanent configuration/architecture gap,
          // not a transient failure — retrying with backoff would just fail the
          // same way every time and delay landing in the DLQ where a human can act
          // on it. See services/queue-service (bus.ts) for the retry-bypass contract.
          if (!p.beneficiaryBankRef) {
            throw new NonRetryableError(
              "PFMS_BANK_REF_MISSING: real PFMS disbursement requires beneficiaryBankRef",
            );
          }
          const beneficiary = await repo.findBeneficiaryByRef(tx, p.beneficiaryBankRef.replace(/^grant_bank_accounts:/, ""), p.tenantId);
          if (!beneficiary) {
            throw new NonRetryableError(
              `PFMS_BENEFICIARY_UNRESOLVED: no bank account found for ref ${p.beneficiaryBankRef}`,
            );
          }
          throw new NonRetryableError(
            "PFMS_FULL_ACCOUNT_UNAVAILABLE: grant-service only holds a masked account " +
            "number (account_no_masked); live PFMS submission needs the full account " +
            "number from a dedicated bank-details vault, which is not wired up yet. " +
            "Resolve via the vault integration before enabling PFMS_MODE=sandbox|production.",
          );
        } else {
          // Mock mode — generate a synthetic reference
          pfmsTxnId = `PFMS-MOCK-${p.id}`;
        }
      } else {
        pfmsTxnId = `${p.mode}-${p.id}`;
      }
      // R14: when approval-gated, hold the disbursement in pending_approval and
      // do NOT pay yet — the eOffice approval emits the single EFT. The scheme
      // budget is already reserved above (released on rejection). eft_emitted is
      // the idempotent guard that the disbursement is paid at most once.
      const gated = p.requireApproval === true;
      await repo.insertDisbursement(tx, {
        id: p.id, tenantId: p.tenantId, installmentId: p.installmentId,
        amountMinor: installment.amountMinor,
        currency: installment.currency,
        mode: p.mode, pfmsTxnId,
        // DEF-26: only an operator-supplied, real-looking reference (e.g. cheque number) is stored as the rail reference.
        railReference: isRealRailReference(p.railReference, { id: p.id, pfmsTxnId }) ? p.railReference!.trim() : null,
        beneficiaryBankRef: p.beneficiaryBankRef ?? null,
        status: gated ? "pending_approval" : "initiated",
        eftEmitted: !gated,
        retryCount: 0,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await repo.insertPfmsRecord(tx, {
        id: randomUUID(), tenantId: p.tenantId, disbursementId: p.id,
        pfmsTxnId, reconciled: false, rawResponse: null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (gated) {
        // Held for administrative approval — no payment, installment not yet disbursed.
        await audit(tx, msg, "disbursement_pending_approval", "grant_disbursement", p.id, "success", p.reason ? { reason: p.reason } : undefined);
      } else {
        // DEF-26: the scheme/fund the release is booked against rides in the payment command.
        const fundCtx = await eftFundContext(tx, installment.applicationId, p.tenantId);
        // Emit to finance-service for EFT payment — cannot call inside transaction (deadlock risk per CLAUDE.md §4)
        await enqueue(tx, {
          topic: "finance.payment.eft.initiate", eventType: "finance.payment.eft.initiate",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            disbursementId: p.id, installmentId: p.installmentId,
            amountMinor: installment.amountMinor.toString(), currency: installment.currency,
            pfmsTxnId, mode: p.mode,
            ...fundCtx,
            ...(p.railReference ? { railReference: p.railReference } : {}),
            // GAP-GRANTS-INSTALLMENTS-02: beneficiaryBankRef is now optional on
            // the disburse command (the UI sends `reason` instead), so it is
            // frequently undefined. The outbox payload is jsonb and the pg
            // driver rejects a literal `undefined` value — only include this
            // key when it is actually present.
            ...(p.beneficiaryBankRef != null ? { beneficiaryBankRef: p.beneficiaryBankRef } : {}),
          },
        });
        await repo.updateInstallment(tx, p.installmentId, { status: "disbursed", updatedBy: msg.actorId });
        await audit(tx, msg, "initiate_disbursement", "grant_disbursement", p.id, "success", p.reason ? { reason: p.reason } : undefined);
      }
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "installments", p.installmentId));
  });

  // Consumed from finance-service: finance.payment.made → mark disbursement completed
  queue.subscribe(CONSUMED_EVENTS.financePaid, async (msg) => {
    const p = msg.payload as { disbursementId?: string; pfmsTxnId?: string; outcome?: string; railReference?: string; fundId?: string };
    if (!p.disbursementId && !p.pfmsTxnId) return;
    const isSuccess = p.outcome !== "failure";
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const found = p.disbursementId
        ? await repo.findDisbursementByIdTx(tx, p.disbursementId, msg.tenantId)
        : await repo.findDisbursementByPfmsTxnIdTx(tx, p.pfmsTxnId!, msg.tenantId);
      if (!found) return;
      // V4-D-05: re-read FOR UPDATE inside the transaction and only act on an in-flight disbursement. A result that
      // arrives for a completed / failed / cancelled / not-yet-paid disbursement is a late or re-delivered event:
      // it must not move the state, re-emit outcome events, or re-issue an EFT (retryCount here is also the fresh value).
      const disbursement = await repo.lockDisbursementByIdTx(tx, found.id, msg.tenantId);
      if (!disbursement) return;
      if (disbursement.status !== "initiated") {
        await audit(tx, msg, "disbursement_result_ignored", "grant_disbursement", disbursement.id, "success",
          { status: disbursement.status, outcome: isSuccess ? "success" : "failure" });
        return;
      }

      // DEF-26: "paid" needs a REAL rail reference (from finance's confirmation, or recorded on the disbursement). The
      // PFMS-MOCK-/<mode>-<id> value this service generates is only a correlation key. Without one the disbursement stays
      // `initiated` (visible, auditable) until grant.pfms.reconcile / a later confirmation supplies it. Sandbox deployments
      // without a live rail opt in with GRANT_ALLOW_UNVERIFIED_RAIL_REF=true.
      let railReference: string | null = null;
      if (isSuccess) {
        const candidate = [p.railReference, disbursement.railReference].find((r) => isRealRailReference(r, disbursement));
        railReference = candidate ? candidate.trim() : (allowUnverifiedRailReference() ? (disbursement.pfmsTxnId ?? null) : null);
        if (!railReference) {
          await audit(tx, msg, "disbursement_awaiting_rail_reference", "grant_disbursement", disbursement.id, "failure",
            { reason: "RAIL_REFERENCE_REQUIRED: payment confirmed without a real payment-rail reference" });
          return;
        }
      }

      if (!isSuccess && canRetryDisbursement(disbursement.retryCount ?? 0)) {
        const nextRetry = (disbursement.retryCount ?? 0) + 1;
        await repo.updateDisbursement(tx, disbursement.id, {
          status: "initiated",
          retryCount: nextRetry,
          failureReason: `eft_failed: retry ${nextRetry}/${MAX_DISBURSEMENT_RETRIES}`,
          updatedBy: msg.actorId,
        });
        const installment = await repo.findInstallmentByIdTx(tx, disbursement.installmentId, disbursement.tenantId);
        if (installment) {
          const fundCtx = await eftFundContext(tx, installment.applicationId, disbursement.tenantId);
          await enqueue(tx, {
            topic: "finance.payment.eft.initiate", eventType: "finance.payment.eft.initiate",
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: {
              disbursementId: disbursement.id, installmentId: disbursement.installmentId,
              amountMinor: installment.amountMinor.toString(), currency: installment.currency,
              pfmsTxnId: disbursement.pfmsTxnId, mode: disbursement.mode,
              beneficiaryBankRef: disbursement.beneficiaryBankRef,
              ...fundCtx,
              ...(disbursement.railReference ? { railReference: disbursement.railReference } : {}),
            },
          });
        }
        await audit(tx, msg, "disbursement_retry", "grant_disbursement", disbursement.id);
        return;
      }

      if (isSuccess) {
        await repo.updateDisbursement(tx, disbursement.id, {
          status: "completed",
          disbursedAt: new Date(),
          failureReason: null,
          railReference,
          updatedBy: msg.actorId,
        });
      } else {
        // V4-D-04: terminal failure -- guarded transition, then give the budget back and re-open the installment.
        const failed = await repo.failInitiatedDisbursementTx(tx, disbursement.id, disbursement.tenantId, {
          failureReason: "finance.payment.made: outcome=failure", updatedBy: msg.actorId,
        });
        if (!failed) return;
        await compensateFailedDisbursement(tx, disbursement, msg.actorId);
      }
      if (isSuccess && disbursement.pfmsTxnId) {
        await repo.markPfmsReconciled(tx, disbursement.id);
      }
      const eventTopic = isSuccess ? EVENTS.disbursementCompleted : EVENTS.disbursementFailed;
      await enqueue(tx, {
        topic: eventTopic, eventType: eventTopic,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          disbursementId: disbursement.id, installmentId: disbursement.installmentId,
          ...(isSuccess && railReference ? { railReference } : {}),
        },
      });
      const installment = await repo.findInstallmentByIdTx(tx, disbursement.installmentId, disbursement.tenantId);
      if (installment) {
        await notifyDisbursementOutcome(tx, msg, installment.applicationId, eventTopic, {
          disbursementId: disbursement.id,
          installmentId: disbursement.installmentId,
        });
      }
      await audit(tx, msg, isSuccess ? "disbursement_completed" : "disbursement_failed", "grant_disbursement", disbursement.id, isSuccess ? "success" : "failure");
    });
  });

  queue.subscribe(COMMANDS.pfmsReconcile, async (msg) => {
    const p = msg.payload as {
      tenantId: string;
      records: Array<{ pfmsTxnId: string; status: string; rawResponse?: string; railReference?: string }>;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      for (const rec of p.records) {
        const found = await repo.findDisbursementByPfmsTxnIdTx(tx, rec.pfmsTxnId, p.tenantId);
        if (!found) continue;
        // V4-D-05: lock + validate the transition; only an in-flight disbursement accepts a reconcile result.
        const disbursement = await repo.lockDisbursementByIdTx(tx, found.id, p.tenantId);
        if (!disbursement) continue;
        if (disbursement.status !== "initiated") {
          await audit(tx, msg, "pfms_reconcile_ignored", "grant_disbursement", disbursement.id, "success",
            { status: disbursement.status, reconcileStatus: rec.status });
          continue;
        }
        const isSuccess = rec.status === "completed";
        // DEF-26: a completed reconcile record must carry a real rail reference (or the disbursement already holds one).
        let reconRail: string | null = null;
        if (isSuccess) {
          const candidate = [rec.railReference, disbursement.railReference].find((r) => isRealRailReference(r, disbursement));
          reconRail = candidate ? candidate.trim() : (allowUnverifiedRailReference() ? rec.pfmsTxnId : null);
          if (!reconRail) {
            await audit(tx, msg, "pfms_reconcile_missing_rail_reference", "grant_disbursement", disbursement.id, "failure",
              { reason: "RAIL_REFERENCE_REQUIRED: completed record carries no real payment-rail reference" });
            continue;
          }
        }
        if (isSuccess) {
          await repo.updateDisbursement(tx, disbursement.id, {
            status: "completed",
            disbursedAt: new Date(),
            failureReason: null,
            railReference: reconRail,
            updatedBy: msg.actorId,
          });
        } else {
          // V4-D-04: guarded failure transition + compensation, once per disbursement.
          const failed = await repo.failInitiatedDisbursementTx(tx, disbursement.id, disbursement.tenantId, {
            failureReason: `pfms_reconcile: ${rec.status}`, updatedBy: msg.actorId,
          });
          if (!failed) continue;
          await compensateFailedDisbursement(tx, disbursement, msg.actorId);
        }
        if (isSuccess) await repo.markPfmsReconciled(tx, disbursement.id);
        const eventTopic = isSuccess ? EVENTS.disbursementCompleted : EVENTS.disbursementFailed;
        await enqueue(tx, {
          topic: eventTopic, eventType: eventTopic,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { disbursementId: disbursement.id, pfmsTxnId: rec.pfmsTxnId, ...(reconRail ? { railReference: reconRail } : {}) },
        });
      }
      await audit(tx, msg, "pfms_reconcile", "grant_pfms_records", (msg.payload as { id?: string }).id ?? "batch");
    });
  });

  // Mark a disbursement as submitted to eOffice for administrative approval.
  // The decision returns on grant.disbursement.file_decided (see eoffice-consumer).
  queue.subscribe(COMMANDS.disbursementSubmitApproval, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const disbursement = await repo.findDisbursementByIdTx(tx, p.id, p.tenantId);
      if (!disbursement) return;
      await repo.updateDisbursement(tx, p.id, { status: "pending_approval", updatedBy: msg.actorId });
      await audit(tx, msg, "submit_for_eoffice_approval", "grant_disbursement", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "disbursement", p.id));
  });
}

async function audit(tx: Parameters<typeof enqueue>[0], msg: { tenantId: string; actorId: string; correlationId: string }, action: string, resourceType: string, resourceId: string, outcome: "success" | "failure" = "success", detail?: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "grant", action, resourceType, resourceId, outcome, ...(detail ? { detail } : {}) },
  });
}
