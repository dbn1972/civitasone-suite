import { NonRetryableError, type Queue } from "@civitasone/queue";
import { eq, and, sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { randomUUID } from "node:crypto";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS, SERVICE } from "../../topics.js";
import { instalmentPlans, instalments, writeOffs, recoveryReferrals } from "./schema.js";
import { waivers } from "../trade-license/schema.js";
import { dcbEntries, demands } from "../assessment/schema.js";
import { getAssesseeOutstanding, getLatestDemandBalance, loadWaiverCapTx, lockDemandWaiversTx } from "./outstanding.js";
import { requireLapsedNoticeTx, istToday, loadNoticeDefaultTx, resolveNoticePeriod, NOTICE_SETTINGS_ROLES } from "./recovery-notice.js";
import { demandNotices, noticeSettings } from "./schema.js";
import {
  generateInstalmentSchedule,
  validateWriteOff,
  assertMakerChecker,
  validateRecoveryReferral,
  validateWaiver,
  DomainError,
  type WaiverComponent,
} from "./domain.js";

export function registerArrearsConsumers(queue: Queue): void {
  // ── instalmentPlanCreate ────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.instalmentPlanCreate, async (msg) => {
    const { assesseeId, instalmentCount, startDate } = msg.payload as {
      assesseeId: string;
      instalmentCount: number;
      startDate: string;
    };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Load outstanding balance for the assessee from DCB
      const outstanding = await getAssesseeOutstanding(tx, msg.tenantId, assesseeId);

      // Generate instalment schedule from domain
      const schedule = generateInstalmentSchedule(outstanding, instalmentCount, startDate);

      // Insert instalment plan
      const planRows = await tx.insert(instalmentPlans).values({
        tenantId: msg.tenantId,
        assesseeId,
        totalMinor: outstanding,
        instalmentCount,
        startDate,
        // Owner decision #3: pending until a DIFFERENT officer approves it.
        status: "pending",
        createdBy: msg.actorId,
      }).returning({ id: instalmentPlans.id });
      const planId = planRows[0]!.id;

      // Insert individual instalments
      for (const entry of schedule) {
        await tx.insert(instalments).values({
          tenantId: msg.tenantId,
          planId,
          sequenceNo: entry.sequenceNo,
          dueDate: entry.dueDate,
          amountMinor: entry.amountMinor,
        });
      }

      // Enqueue events
      await enqueue(tx, {
        topic: EVENTS.instalmentPlanCreated,
        eventType: EVENTS.instalmentPlanCreated,
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { planId, assesseeId, instalmentCount, startDate, totalMinor: outstanding.toString() },
      });
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "create", resourceType: "instalment_plan", resourceId: planId, outcome: "success", assesseeId },
      });
    });

    await cache.invalidate(`${SERVICE}:${msg.tenantId}:instalments:${assesseeId}`);
  });

  // ── instalmentPlanDecide (checker step, owner decision #3) ──────────────────
  // A DIFFERENT officer approves (-> active) or rejects (-> rejected) a pending
  // plan. markProcessed + guarded write + audit + event are ONE transaction.
  queue.subscribe(COMMANDS.instalmentPlanDecide, async (msg) => {
    const { planId, approve, reason } = msg.payload as { planId: string; approve: boolean; reason?: string };
    let assesseeId: string | undefined;

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const rows = await tx
        .select()
        .from(instalmentPlans)
        .where(and(eq(instalmentPlans.tenantId, msg.tenantId), eq(instalmentPlans.id, planId)))
        .limit(1);
      const plan = rows[0];
      if (!plan) return;

      // Only a PENDING plan can be decided; a replayed/second decide is a no-op.
      if (plan.status !== "pending") {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "decide", resourceType: "instalment_plan", outcome: "already_decided", resourceId: planId },
        });
        return;
      }

      // Segregation of duties, enforced in the consumer: the decider must differ from the maker.
      assertMakerChecker(plan.createdBy, msg.actorId);
      assesseeId = plan.assesseeId;

      const newStatus = approve ? "active" : "rejected";
      const claimed = await tx
        .update(instalmentPlans)
        .set({
          status: newStatus,
          checkerUserId: msg.actorId,
          decidedAt: new Date(),
          decisionReason: reason ?? null,
        })
        .where(and(eq(instalmentPlans.id, planId), eq(instalmentPlans.tenantId, msg.tenantId), eq(instalmentPlans.status, "pending")))
        .returning({ id: instalmentPlans.id });
      if (claimed.length === 0) return; // lost a race to another decider

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "decide", resourceType: "instalment_plan", resourceId: planId,
          outcome: approve ? "approved" : "rejected", reason: reason ?? null,
          assesseeId: plan.assesseeId, totalMinor: plan.totalMinor.toString(),
        },
      });
    });

    if (assesseeId) await cache.invalidate(`${SERVICE}:${msg.tenantId}:instalments:${assesseeId}`);
  });

  // ── writeOffCreate ──────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.writeOffCreate, async (msg) => {
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const { assesseeId, amountMinor, reason, demandId, financialYear } = msg.payload as {
        assesseeId: string;
        amountMinor: string;
        reason: string;
        demandId?: string;
        financialYear?: string;
      };

      const amount = BigInt(amountMinor);

      let outstanding: bigint;
      let resolvedFy: string | null = financialYear ?? null;
      if (demandId) {
        // Owner decision #6: the write-off is bound to ONE demand — it must
        // exist for the tenant and belong to this assessee, the FY is the
        // demand's own, and the cap is THAT demand's live balance.
        const demandRows = await tx
          .select({ assesseeId: demands.assesseeId, financialYear: demands.financialYear })
          .from(demands)
          .where(and(eq(demands.tenantId, msg.tenantId), eq(demands.id, demandId)))
          .limit(1);
        const demand = demandRows[0];
        if (!demand) throw new DomainError("DEMAND_NOT_FOUND", `Demand ${demandId} not found`);
        if (demand.assesseeId !== assesseeId) {
          throw new DomainError("DEMAND_ASSESSEE_MISMATCH", "The demand does not belong to this assessee");
        }
        resolvedFy = demand.financialYear;
        outstanding = await getLatestDemandBalance(tx, msg.tenantId, demandId);
      } else {
        // Legacy (pre-decision-#6) command shape: cap against the assessee total.
        outstanding = await getAssesseeOutstanding(tx, msg.tenantId, assesseeId);
      }

      // Domain validation
      validateWriteOff(amount, outstanding);

      // Insert write-off (status: pending, makerUserId: actorId)
      const writeOffRows = await tx.insert(writeOffs).values({
        tenantId: msg.tenantId,
        assesseeId,
        demandId: demandId ?? null,
        financialYear: resolvedFy,
        amountMinor: amount,
        reason,
        status: "pending",
        makerUserId: msg.actorId,
      }).returning({ id: writeOffs.id });

      // Audit
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "create", resourceType: "write_off", resourceId: writeOffRows[0]!.id, outcome: "success", demandId: demandId ?? null, financialYear: resolvedFy, amountMinor: amount.toString() },
      });
    });
  });

  // ── writeOffDecide ──────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.writeOffDecide, async (msg) => {
    const { writeOffId, approve, reason } = msg.payload as {
      writeOffId: string;
      approve: boolean;
      reason?: string;
    };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Load write-off
      const writeOffRows = await tx
        .select()
        .from(writeOffs)
        .where(and(eq(writeOffs.tenantId, msg.tenantId), eq(writeOffs.id, writeOffId)))
        .limit(1);
      const writeOff = writeOffRows[0];
      if (!writeOff) return;

      // Only a PENDING write-off can be decided: a second decide, or a reject
      // followed by an approve, used to re-apply the DCB reduction.
      if (writeOff.status !== "pending") {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "decide", resourceType: "write_off", resourceId: writeOffId, outcome: "already_decided", writeOffId },
        });
        return;
      }

      // Maker-checker enforcement
      assertMakerChecker(writeOff.makerUserId, msg.actorId);

      if (approve) {
        // Serialise approvals per assessee and RE-CHECK the outstanding balance
        // inside this transaction: several pending write-offs were each valid
        // against the balance at request time, but together they may exceed it.
        // An over-outstanding approval is refused (audited), leaving the write-off pending.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`writeoff:${msg.tenantId}:${writeOff.assesseeId}`}, 0))`);
        // Owner decision #6: a demand-linked write-off is re-checked against ITS
        // demand's live balance; a legacy row (no demand) against the assessee total.
        const outstandingNow = writeOff.demandId
          ? await getLatestDemandBalance(tx, msg.tenantId, writeOff.demandId)
          : await getAssesseeOutstanding(tx, msg.tenantId, writeOff.assesseeId);
        try {
          validateWriteOff(writeOff.amountMinor, outstandingNow);
        } catch (err) {
          if (!(err instanceof DomainError)) throw err;
          // Do not throw: that would roll back markProcessed too, so the command
          // would be redelivered and fail again with nothing recorded. Leave the
          // write-off pending and record the refusal in the audit trail.
          await enqueue(tx, {
            topic: "audit.event.record",
            eventType: "audit.event.record",
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: { service: SERVICE, action: "decide", resourceType: "write_off", resourceId: writeOffId, outcome: "exceeds_outstanding", writeOffId },
          });
          return;
        }
      }

      const newStatus = approve ? "approved" : "rejected";
      const claimed = await tx
        .update(writeOffs)
        .set({
          status: newStatus,
          checkerUserId: msg.actorId,
          decidedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(writeOffs.id, writeOffId), eq(writeOffs.tenantId, msg.tenantId), eq(writeOffs.status, "pending")))
        .returning({ id: writeOffs.id });
      if (claimed.length === 0) {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "decide", resourceType: "write_off", resourceId: writeOffId, outcome: "already_decided", writeOffId },
        });
        return;
      }

      if (approve) {
        // Insert DCB entry (type: write_off) — reduces balance. dcb balances are
        // per-demand running balances, so chain onto the written-off demand's
        // own ledger (or, for a legacy write-off with no demand, the assessee
        // pseudo-ledger), never the assessee total: otherwise the outstanding
        // sum (latest entry per demand) would double count.
        const targetDemandId = writeOff.demandId ?? writeOff.assesseeId;
        const currentBalance = await getLatestDemandBalance(tx, msg.tenantId, targetDemandId);
        const newBalance = currentBalance - writeOff.amountMinor;

        await tx.insert(dcbEntries).values({
          tenantId: msg.tenantId,
          assesseeId: writeOff.assesseeId,
          demandId: targetDemandId,
          entryType: "write_off",
          amountMinor: writeOff.amountMinor,
          balanceMinor: newBalance,
          referenceId: writeOffId,
          referenceType: "write_off",
          narration: `Write-off approved: ${reason ?? writeOff.reason}`,
          createdBy: msg.actorId,
        });

        await enqueue(tx, {
          topic: EVENTS.writeOffApplied,
          eventType: EVENTS.writeOffApplied,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            writeOffId, assesseeId: writeOff.assesseeId, amountMinor: writeOff.amountMinor.toString(),
            // DEF-25: finance books the write-off against the receivable; the demand ties it to the ledger line.
            ...(writeOff.demandId ? { demandId: writeOff.demandId } : {}),
          },
        });
      }

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "decide", resourceType: "write_off", resourceId: writeOffId, outcome: newStatus,
          demandId: writeOff.demandId ?? null, amountMinor: writeOff.amountMinor.toString(),
        },
      });
    });

    // Invalidate caches
    const writeOffRows = await db
      .select({ assesseeId: writeOffs.assesseeId })
      .from(writeOffs)
      .where(eq(writeOffs.id, writeOffId))
      .limit(1);
    const assesseeId = writeOffRows[0]?.assesseeId;
    if (assesseeId) {
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:instalments:${assesseeId}`);
      await cache.invalidate(`${SERVICE}:${msg.tenantId}:dcb:${assesseeId}`);
    }
  });

  // ── recoveryRefer ───────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.recoveryRefer, async (msg) => {
    const { assesseeId, reason } = msg.payload as {
      assesseeId: string;
      reason: string;
    };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // GAP-REVENUE-RECOVERY-01: never refer an assessee with no outstanding
      // arrears for coercive recovery. Fail closed on the current DCB balance.
      const outstanding = await getAssesseeOutstanding(tx, msg.tenantId, assesseeId);
      validateRecoveryReferral(BigInt(outstanding));

      // Owner decision #4: a referral is allowed only after a demand notice has
      // been served AND its notice period has lapsed. Fail closed otherwise.
      const notice = await requireLapsedNoticeTx(tx, msg.tenantId, assesseeId);

      // Insert recovery referral — PENDING. legal-service is NOT notified until a
      // DIFFERENT officer approves it (recoveryReferDecide below).
      const referralRows = await tx.insert(recoveryReferrals).values({
        tenantId: msg.tenantId,
        assesseeId,
        reason,
        status: "pending",
        noticeId: notice.id,
        createdBy: msg.actorId,
      }).returning({ id: recoveryReferrals.id });

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "create", resourceType: "recovery_referral", resourceId: referralRows[0]!.id, outcome: "pending",
          assesseeId, noticeNo: notice.noticeNo, outstandingMinor: BigInt(outstanding).toString(),
        },
      });
    });

    await cache.invalidate(`${SERVICE}:${msg.tenantId}:instalments:${assesseeId}`);
  });

  // ── recoveryReferDecide (checker step, owner decision #4) ───────────────────
  // A DIFFERENT officer approves (-> referred; legal-service is notified now) or
  // rejects (-> rejected). Eligibility (arrears still owed, notice still lapsed)
  // is re-checked at approval: if it no longer holds the referral stays pending
  // and the refusal is audited (not thrown: that would roll back markProcessed).
  queue.subscribe(COMMANDS.recoveryReferDecide, async (msg) => {
    const { referralId, approve, reason } = msg.payload as { referralId: string; approve: boolean; reason?: string };
    let assesseeId: string | undefined;

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      const rows = await tx
        .select()
        .from(recoveryReferrals)
        .where(and(eq(recoveryReferrals.tenantId, msg.tenantId), eq(recoveryReferrals.id, referralId)))
        .limit(1);
      const referral = rows[0];
      if (!referral) return;

      if (referral.status !== "pending") {
        await enqueue(tx, {
          topic: "audit.event.record",
          eventType: "audit.event.record",
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { service: SERVICE, action: "decide", resourceType: "recovery_referral", outcome: "already_decided", resourceId: referralId },
        });
        return;
      }

      assertMakerChecker(referral.createdBy, msg.actorId);
      assesseeId = referral.assesseeId;

      if (approve) {
        const outstandingNow = await getAssesseeOutstanding(tx, msg.tenantId, referral.assesseeId);
        let eligible = true;
        try {
          validateRecoveryReferral(BigInt(outstandingNow));
          await requireLapsedNoticeTx(tx, msg.tenantId, referral.assesseeId);
        } catch (err) {
          if (!(err instanceof DomainError)) throw err;
          eligible = false;
        }
        if (!eligible) {
          await enqueue(tx, {
            topic: "audit.event.record",
            eventType: "audit.event.record",
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: { service: SERVICE, action: "decide", resourceType: "recovery_referral", outcome: "no_longer_eligible", resourceId: referralId },
          });
          return;
        }
      }

      const newStatus = approve ? "referred" : "rejected";
      const claimed = await tx
        .update(recoveryReferrals)
        .set({ status: newStatus, checkerUserId: msg.actorId, decidedAt: new Date(), decisionReason: reason ?? null })
        .where(and(eq(recoveryReferrals.id, referralId), eq(recoveryReferrals.tenantId, msg.tenantId), eq(recoveryReferrals.status, "pending")))
        .returning({ id: recoveryReferrals.id });
      if (claimed.length === 0) return;

      if (approve) {
        await enqueue(tx, {
          topic: EVENTS.recoveryReferred,
          eventType: EVENTS.recoveryReferred,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: { referralId, assesseeId: referral.assesseeId, reason: referral.reason },
        });
      }
      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: {
          service: SERVICE, action: "decide", resourceType: "recovery_referral", resourceId: referralId,
          outcome: approve ? "approved" : "rejected", reason: reason ?? null, assesseeId: referral.assesseeId,
        },
      });
    });

    if (assesseeId) await cache.invalidate(`${SERVICE}:${msg.tenantId}:instalments:${assesseeId}`);
  });

  // ── demandNoticeServe (owner decision #4) ───────────────────────────────────
  queue.subscribe(COMMANDS.demandNoticeServe, async (msg) => {
    const { assesseeId, demandId, noticeNo, servedOn, noticePeriodDays } = msg.payload as {
      assesseeId: string;
      demandId?: string;
      noticeNo: string;
      servedOn: string;
      noticePeriodDays?: number;
    };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // A notice cannot have been served in the future.
      if (servedOn > istToday()) {
        throw new DomainError("NOTICE_DATE_IN_FUTURE", "A demand notice cannot be recorded as served on a future date");
      }

      // Owner decision F1: the tenant default (seeded 15) is the floor; an
      // officer may only lengthen it. Omitted -> the default itself.
      const tenantDefault = await loadNoticeDefaultTx(tx, msg.tenantId, { seed: true });
      const periodDays = resolveNoticePeriod(noticePeriodDays, tenantDefault.days);

      const noticeRows = await tx.insert(demandNotices).values({
        tenantId: msg.tenantId,
        assesseeId,
        demandId: demandId ?? null,
        noticeNo,
        servedOn,
        noticePeriodDays: periodDays,
        servedBy: msg.actorId,
      }).returning({ id: demandNotices.id });

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "serve", resourceType: "demand_notice", resourceId: noticeRows[0]!.id, outcome: "success", assesseeId, noticeNo, servedOn, noticePeriodDays: periodDays },
      });
    });
  });

  // ── noticeSettingsSet (owner decision F1) ───────────────────────────────────
  queue.subscribe(COMMANDS.noticeSettingsSet, async (msg) => {
    const { defaultNoticePeriodDays, actorRoles } = msg.payload as { defaultNoticePeriodDays: number; actorRoles?: string[] };

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // Only revenue_admin / finance_admin may change it (fails closed without roles).
      if (!(actorRoles ?? []).some((r) => (NOTICE_SETTINGS_ROLES as readonly string[]).includes(r))) {
        throw new DomainError("FORBIDDEN_ROLE", "Only a revenue_admin or finance_admin may change the default notice period");
      }
      if (!Number.isInteger(defaultNoticePeriodDays) || defaultNoticePeriodDays < 1 || defaultNoticePeriodDays > 365) {
        throw new DomainError("INVALID_NOTICE_PERIOD", "The default notice period must be between 1 and 365 days");
      }

      await tx
        .insert(noticeSettings)
        .values({ tenantId: msg.tenantId, defaultNoticePeriodDays, updatedBy: msg.actorId })
        .onConflictDoUpdate({
          target: noticeSettings.tenantId,
          set: { defaultNoticePeriodDays, updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${noticeSettings.version} + 1` },
        });

      await enqueue(tx, {
        topic: "audit.event.record",
        eventType: "audit.event.record",
        tenantId: msg.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: { service: SERVICE, action: "configure", resourceType: "notice_settings", resourceId: msg.tenantId, outcome: "success", defaultNoticePeriodDays },
      });
    });
  });

  // ── waiverCreate ────────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.waiverCreate, async (msg) => {
    const { demandId, amountMinor, reason, waiverType } = msg.payload as {
      demandId: string;
      amountMinor: string;
      reason: string;
      waiverType?: WaiverComponent;
    };
    // UAT B10-F86: the audit event names the waiver it created.
    const waiverId = randomUUID();

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // GAP-REVENUE-WAIVERS-01 (server-side cap): the penalty/interest cap was
      // previously enforced ONLY in the web form, so a crafted API request
      // could waive more than the demand's accrued penalty/interest (or a
      // non-positive amount). Enforce it here, the command authority: load the
      // tenant-scoped demand, cap at the chosen component(s), and reject
      // (fail closed) if the demand is missing or the amount is over the cap.
      const component: WaiverComponent = waiverType ?? "both";
      // Serialise per demand before reading the cap, else concurrent creates all pass (review of #2417).
      await lockDemandWaiversTx(tx, msg.tenantId, demandId);
      const cap = await loadWaiverCapTx(tx, msg.tenantId, demandId, component);
      // UAT B9-waiver: these were DomainErrors (retryable), so an over-cap waiver looped to the DLQ
      // with no record and no signal to the caller. The route now 422s first; a raced/direct publish
      // is rejected here once (NonRetryableError: logged at error level + 'rejected' outcome).
      if (cap === null) {
        throw new NonRetryableError(`DEMAND_NOT_FOUND: Demand ${demandId} not found for this tenant`);
      }
      try {
        validateWaiver(BigInt(amountMinor), cap);
      } catch (err) {
        if (err instanceof DomainError) throw new NonRetryableError(`${err.code}: ${err.message}`, err);
        throw err;
      }

      await tx.insert(waivers).values({
        id:          waiverId,
        tenantId:    msg.tenantId,
        demandId,
        // GAP2-PLATFORM-REVENUE-MONEY-01: waivers.amount_minor is bigint (drizzle
        // mode:"bigint"); pass a bigint, not String(...).
        amountMinor: BigInt(amountMinor),
        waiverType:  component,
        reason,
        status:      "pending",
        requestedBy: msg.actorId,
      });

      await enqueue(tx, {
        topic:         "audit.event.record",
        eventType:     "audit.event.record",
        tenantId:      msg.tenantId,
        actorId:       msg.actorId,
        correlationId: msg.correlationId,
        payload:       {
          service: SERVICE, action: "create", resourceType: "waiver", resourceId: waiverId, outcome: "success",
          demandId, amountMinor: String(amountMinor), waiverType: component,
        },
      });
    });

    await cache.invalidate(`${SERVICE}:${msg.tenantId}:waivers`);
  });

  // ── waiverDecide ─────────────────────────────────────────────────────────────
  queue.subscribe(COMMANDS.waiverDecide, async (msg) => {
    const { waiverId, approve, reason } = msg.payload as {
      waiverId: string;
      approve: boolean;
      reason?: string;
    };

    const newStatus = approve ? "approved" : "rejected";

    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;

      // GAP-REVENUE-WAIVERS-03: enforce maker != checker server-side (the UI
      // also hides the controls, but the server is the authority). Only decide a
      // still-pending waiver raised by a DIFFERENT officer; otherwise leave it
      // untouched and record the rejected attempt in the audit trail.
      const existing = await tx
        .select({
          requestedBy: waivers.requestedBy,
          status: waivers.status,
          demandId: waivers.demandId,
          amountMinor: waivers.amountMinor,
          waiverType: waivers.waiverType,
        })
        .from(waivers)
        .where(and(eq(waivers.tenantId, msg.tenantId), eq(waivers.id, waiverId)))
        .limit(1);
      const row = existing[0];
      const sameOfficer = !!row && row.requestedBy === msg.actorId;
      const notPending = !!row && row.status !== "pending";
      if (!row || sameOfficer || notPending) {
        await enqueue(tx, {
          topic:         "audit.event.record",
          eventType:     "audit.event.record",
          tenantId:      msg.tenantId,
          actorId:       msg.actorId,
          correlationId: msg.correlationId,
          payload:       {
            service: SERVICE,
            action: "decide",
            resourceType: "waiver",
            resourceId: waiverId,
            outcome: !row ? "not_found" : sameOfficer ? "maker_checker_violation" : "already_decided",
          },
        });
        return;
      }

      await tx
        .update(waivers)
        .set({
          status:          newStatus,
          decidedBy:       msg.actorId,
          decidedAt:       new Date(),
          decisionRemarks: reason ?? null,
          updatedAt:       new Date(),
        })
        .where(and(eq(waivers.tenantId, msg.tenantId), eq(waivers.id, waiverId)));

      if (approve) {
        // An approved waiver forgives accrued penalty/interest, so it MUST hit
        // the ledger: append a `waiver` entry (balance-reducing) chained onto
        // the demand's own running balance. Without this the demand, the DCB
        // summary and every instalment/outstanding figure kept the waived
        // amount forever. Same transaction as the status flip, so the two
        // cannot diverge; the pending->approved guard above makes it
        // once-only.
        const demandRows = await tx
          .select({ assesseeId: demands.assesseeId })
          .from(demands)
          .where(and(eq(demands.tenantId, msg.tenantId), eq(demands.id, row.demandId)))
          .limit(1);
        const demandRow = demandRows[0];
        if (!demandRow) {
          throw new DomainError("DEMAND_NOT_FOUND", `Demand ${row.demandId} for waiver ${waiverId} not found`);
        }
        const currentBalance = await getLatestDemandBalance(tx, msg.tenantId, row.demandId);
        await tx.insert(dcbEntries).values({
          tenantId: msg.tenantId,
          assesseeId: demandRow.assesseeId,
          demandId: row.demandId,
          entryType: "waiver",
          amountMinor: row.amountMinor,
          balanceMinor: currentBalance - row.amountMinor,
          referenceId: waiverId,
          referenceType: "waiver",
          narration: `Waiver approved (${row.waiverType}): ${reason ?? "no remarks"}`,
          createdBy: msg.actorId,
        });
        // DEF-25: finance releases the waived amount from the receivable (Dr contra-revenue / Cr receivable).
        await enqueue(tx, {
          topic: EVENTS.waiverApplied,
          eventType: EVENTS.waiverApplied,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            waiverId, demandId: row.demandId, assesseeId: demandRow.assesseeId,
            amountMinor: row.amountMinor.toString(), waiverType: row.waiverType,
          },
        });
        await cache.invalidate(`${SERVICE}:${msg.tenantId}:dcb:${demandRow.assesseeId}`);
      }

      await enqueue(tx, {
        topic:         "audit.event.record",
        eventType:     "audit.event.record",
        tenantId:      msg.tenantId,
        actorId:       msg.actorId,
        correlationId: msg.correlationId,
        payload:       {
          service: SERVICE, action: "decide", resourceType: "waiver", resourceId: waiverId, outcome: newStatus,
          demandId: row.demandId, amountMinor: row.amountMinor.toString(),
        },
      });
    });

    await cache.invalidate(`${SERVICE}:${msg.tenantId}:waivers`);
  });

}