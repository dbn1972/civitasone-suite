import type { Queue } from "@civitasone/queue";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import * as schemeRepo from "../scheme/repo.js";
import { checkEligibility, schemeWindowViolation, approvedAmountViolation } from "../scheme/domain.js";
import * as beneficiaryRepo from "../beneficiary/repo.js";
import { assertTransition, isReviewerSubmitter } from "./domain.js";

/** Indian financial year (Apr-Mar) for a given date, formatted e.g. "2026-27". */
function indianFinancialYear(now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const startYear = now.getUTCMonth() >= 3 ? y : y - 1; // months are 0-based; Apr = 3
  const endYY = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endYY}`;
}

export function registerApplicationConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.applicationSubmit, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; schemeId: string;
      beneficiaryId: string; purpose: string; amountRequestedMinor: number; currency?: string;
    };

    // DEF-27: scheme status + open/close window, re-asserted here (the command-side check can be stale by the time the
    // consumer runs). A refused submission is an auditable rejection event, never a silently inserted application.
    const scheme = await schemeRepo.findSchemeById(p.schemeId, p.tenantId);
    const windowBlock = scheme ? schemeWindowViolation(scheme, new Date()) : { code: "SCHEME_NOT_FOUND", message: "scheme not found" };
    if (windowBlock) {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        await enqueue(tx, {
          topic: EVENTS.applicationRejected, eventType: EVENTS.applicationRejected,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { applicationId: p.id, reason: `${windowBlock.code}: ${windowBlock.message}` },
        });
        await audit(tx, msg, "submit_blocked", "grant_application", p.id, "failure", { code: windowBlock.code });
      });
      return;
    }

    // Eligibility check — runs before DB write
    const criteria = await schemeRepo.findCriteriaByScheme(p.schemeId, p.tenantId);
    if (criteria.length > 0) {
      const ben = await beneficiaryRepo.findBeneficiaryById(p.beneficiaryId, p.tenantId);
      if (ben) {
        const profile: import("../scheme/domain.js").BeneficiaryProfile = {
          incomeAnnualMinor: ben.incomeAnnualMinor,
        };
        if (ben.age != null) profile.age = ben.age;
        if (ben.category) profile.category = ben.category;
        if (ben.geography) profile.geography = ben.geography;
        const result = checkEligibility(criteria, profile);
        if (!result.eligible) {
          await db.transaction(async (tx) => {
            if (!(await markProcessed(tx, msg.messageId))) return;
            await enqueue(tx, {
              topic: EVENTS.applicationRejected, eventType: EVENTS.applicationRejected,
              tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: { applicationId: p.id, reason: `eligibility_failed: ${result.reason}` },
            });
            await audit(tx, msg, "eligibility_rejected", "grant_application", p.id, "failure");
          });
          return;
        }
      }
    }

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const grantNo = await repo.allocateSanctionNo(tx, p.tenantId, indianFinancialYear());
      await repo.insertApplication(tx, {
        id: p.id, tenantId: p.tenantId, grantNo, schemeId: p.schemeId,
        beneficiaryId: p.beneficiaryId, purpose: p.purpose,
        amountRequestedMinor: BigInt(p.amountRequestedMinor),
        amountApprovedMinor: 0n,
        currency: p.currency ?? "INR",
        status: "submitted",
        submittedAt: new Date(),
        submittedBy: msg.actorId,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "submit", "grant_application", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "application", p.id));
  });

  queue.subscribe(COMMANDS.applicationScore, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; reviewerRef: string;
      technicalScore: number; financialScore: number; recommendation?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findApplicationByIdTx(tx, p.id, p.tenantId);
      if (!app) return;
      // P0-4 SoD (defence in depth): never record a score when scorer == submitter.
      if ((app.submittedBy && app.submittedBy === msg.actorId) || isReviewerSubmitter(p.reviewerRef, app.submittedBy)) {
        await enqueue(tx, {
          topic: EVENTS.applicationRejected, eventType: "grant.application.score_sod_violation",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { applicationId: p.id, reason: "SOD_VIOLATION: scorer must differ from submitter" },
        });
        await audit(tx, msg, "score", "grant_application", p.id, "failure");
        return;
      }
      // First score moves submitted -> under_review. An application already under review can be
      // scored again (another panel reviewer, or a reviewer revising): append the score without a
      // status change. Terminal states still fail assertTransition.
      if (app.status !== "under_review") {
        assertTransition(app.status, "under_review");
        await repo.updateApplication(tx, p.id, { status: "under_review", updatedBy: msg.actorId });
      }
      const totalScore = (p.technicalScore + p.financialScore) / 2;
      await repo.insertScore(tx, {
        tenantId: p.tenantId,
        applicationId: p.id,
        reviewerRef: p.reviewerRef,
        technicalScore: p.technicalScore.toString(),
        financialScore: p.financialScore.toString(),
        totalScore: totalScore.toString(),
        recommendation: p.recommendation ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "score", "grant_application", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "application", p.id));
  });

  queue.subscribe(COMMANDS.applicationApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; amountApprovedMinor: number; approvedBy?: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findApplicationByIdTx(tx, p.id, p.tenantId);
      if (!app) return;
      // P0-4 SoD (defence in depth): never approve when approver == submitter.
      const approver = p.approvedBy ?? msg.actorId;
      if (app.submittedBy && app.submittedBy === approver) {
        await enqueue(tx, {
          topic: EVENTS.applicationRejected, eventType: "grant.application.sod_violation",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { applicationId: p.id, reason: "SOD_VIOLATION: approver must differ from submitter" },
        });
        await audit(tx, msg, "approve", "grant_application", p.id, "failure");
        return;
      }
      // DEF-27: amount vs request and scheme limits; scheme still active with the submission inside its window.
      const scheme = await schemeRepo.findSchemeByIdTx(tx, app.schemeId, app.tenantId);
      const blocked = scheme
        ? (schemeWindowViolation(scheme, app.submittedAt ?? new Date())
            ?? approvedAmountViolation(app.amountRequestedMinor, BigInt(p.amountApprovedMinor), scheme))
        : null; // unknown scheme: fall through, like the command and the release gates
      if (blocked) {
        await enqueue(tx, {
          topic: EVENTS.applicationRejected, eventType: "grant.application.approval_blocked",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { applicationId: p.id, reason: `${blocked.code}: ${blocked.message}` },
        });
        await audit(tx, msg, "approve", "grant_application", p.id, "failure", { code: blocked.code });
        return;
      }
      assertTransition(app.status, "approved");
      await repo.updateApplication(tx, p.id, {
        status: "approved",
        amountApprovedMinor: BigInt(p.amountApprovedMinor),
        approvedAt: new Date(),
        approvedBy: approver,
        updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.applicationApproved, eventType: EVENTS.applicationApproved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { applicationId: p.id, amountApprovedMinor: p.amountApprovedMinor },
      });
      const beneficiary = await beneficiaryRepo.findBeneficiaryByIdTx(tx, app.beneficiaryId, app.tenantId);
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: EVENTS.applicationApproved,
          recipient: beneficiary?.id ?? app.beneficiaryId,
          recipientId: app.beneficiaryId,
          variables: {
            applicationId: p.id,
            amountApprovedMinor: String(p.amountApprovedMinor),
          },
        }),
      });
      await audit(tx, msg, "approve", "grant_application", p.id, "success", p.reason ? { reason: p.reason } : undefined);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "application", p.id));
  });

  queue.subscribe(COMMANDS.applicationReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findApplicationByIdTx(tx, p.id, p.tenantId);
      if (!app) return;
      assertTransition(app.status, "rejected");
      await repo.updateApplication(tx, p.id, {
        status: "rejected",
        rejectionReason: p.reason,
        rejectedAt: new Date(),
        updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.applicationRejected, eventType: EVENTS.applicationRejected,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { applicationId: p.id, reason: p.reason },
      });
      await audit(tx, msg, "reject", "grant_application", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "application", p.id));
  });
  queue.subscribe(COMMANDS.applicationWithdraw, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; withdrawnBy: string; reason?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findApplicationByIdTx(tx, p.id, p.tenantId);
      if (!app) return;
      assertTransition(app.status, "withdrawn");
      await repo.updateApplication(tx, p.id, {
        status: "withdrawn",
        withdrawnAt: new Date(),
        updatedBy: p.withdrawnBy,
      });
      await enqueue(tx, {
        topic: EVENTS.applicationWithdrawn, eventType: EVENTS.applicationWithdrawn,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { applicationId: p.id, reason: p.reason ?? null },
      });
      await audit(tx, msg, "withdraw", "grant_application", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "application", p.id));
  });

  queue.subscribe(COMMANDS.applicationAssignReviewer, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; assignedBy: string; reviewerRef: string; reviewerName?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findApplicationByIdTx(tx, p.id, p.tenantId);
      if (!app) return;
      // P0-4 SoD (defence in depth): the assigner must not be the applicant.
      if ((app.submittedBy && app.submittedBy === p.assignedBy) || isReviewerSubmitter(p.reviewerRef, app.submittedBy)) {
        await enqueue(tx, {
          topic: EVENTS.applicationRejected, eventType: "grant.application.assign_reviewer_sod_violation",
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { applicationId: p.id, reason: "SOD_VIOLATION: reviewer assignment must differ from submitter" },
        });
        await audit(tx, msg, "assign_reviewer", "grant_application", p.id, "failure");
        return;
      }
      await repo.updateApplication(tx, p.id, {
        reviewerRef: p.reviewerRef,
        assignedAt: new Date(),
        updatedBy: p.assignedBy,
      });
      await audit(tx, msg, "assign_reviewer", "grant_application", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "application", p.id));
  });
}

async function audit(tx: Parameters<typeof enqueue>[0], msg: { tenantId: string; actorId: string; correlationId: string }, action: string, resourceType: string, resourceId: string, outcome: "success" | "failure" = "success", detail?: Record<string, unknown>): Promise<void> { await enqueue(tx, {
  topic: "audit.event.record", eventType: "audit.event.record",
  tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
  payload: { service: "grant", action, resourceType, resourceId, outcome, ...(detail ? { detail } : {}) },
}); }
