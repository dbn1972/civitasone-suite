/**
 * Leave policy versions: propose (maker) and decide (checker). Each handler is idempotent (markProcessed),
 * runs in ONE transaction with its audit event, and RE-ASSERTS what the route checked (the world can move
 * between publish and consume): the version is still pending, the effective date is still later than every
 * live version, and checker != maker. A refusal is COMMITTED with a 'denied' audit and returned, never thrown
 * (a throw would roll the audit back with the transaction).
 */
import { type Queue } from "@civitasone/queue";
import { and, eq, sql } from "drizzle-orm";
import { istToday } from "@civitasone/schemas/validators";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { COMMANDS } from "../../topics.js";
import { hrmsLeavePolicies } from "./policy-version-schema.js";
import * as repo from "./policy-version-repo.js";
import type { ProposeVersionPayload, DecideVersionPayload } from "./policy-version-commands.js";

const AUDIT = "audit.event.record";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Msg = { tenantId: string; actorId: string; correlationId: string; messageId: string };

async function audit(tx: Tx, msg: Msg, action: string, resourceId: string, outcome: "success" | "denied", metadata: Record<string, unknown>): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT, eventType: AUDIT, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "hrms", action, resourceType: "leave_policy_version", resourceId, outcome, metadata },
  });
}

export function registerLeavePolicyVersionConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);

  queue.subscribe(COMMANDS.leavePolicyVersionPropose, async (msg) => {
    const p = msg.payload as ProposeVersionPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const latest = await repo.latestEffectiveFromTx(tx, msg.tenantId, p.leaveTypeCode);
      if (p.effectiveFrom <= latest) {
        await audit(tx, msg, "propose", p.id, "denied", { leaveTypeCode: p.leaveTypeCode, why: `effective date ${p.effectiveFrom} is not after the latest version (${latest})` });
        return;
      }
      const inserted = await tx.insert(hrmsLeavePolicies).values({
        id: p.id, tenantId: msg.tenantId, leaveTypeCode: p.leaveTypeCode, effectiveFrom: p.effectiveFrom,
        status: "pending", source: "configured", accrualFrequency: p.accrualFrequency,
        accrualPerPeriod: String(p.accrualPerPeriod), accrualPerCompletedMonth: String(p.accrualPerCompletedMonth),
        maxDaysPerYear: p.maxDaysPerYear, maxAccumulation: p.maxAccumulation, carryForward: p.carryForward,
        carryForwardCap: p.carryForwardCap, encashmentRule: p.encashmentRule, encashmentMaxDays: p.encashmentMaxDays,
        minServiceMonths: p.minServiceMonths, countMethod: p.countMethod, maxContinuousDays: p.maxContinuousDays,
        sandwichRule: p.sandwichRule, prefixSuffixRule: p.prefixSuffixRule,
        halfPayConversionRatio: p.halfPayConversionRatio == null ? null : String(p.halfPayConversionRatio),
        reason: p.reason, requestedBy: msg.actorId, createdBy: msg.actorId, updatedBy: msg.actorId,
      }).onConflictDoNothing().returning({ id: hrmsLeavePolicies.id });
      if (inserted.length === 0) return; // lost on the (tenant, code, effective_from) unique index: no row, so no audit claims one
      await audit(tx, msg, "propose", p.id, "success", { leaveTypeCode: p.leaveTypeCode, effectiveFrom: p.effectiveFrom, reason: p.reason });
    });
  });

  queue.subscribe(COMMANDS.leavePolicyVersionDecide, async (msg) => {
    const p = msg.payload as DecideVersionPayload;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const row = await repo.findVersionRow(tx, msg.tenantId, p.id, true);
      if (!row || row.status !== "pending") return; // unknown, or already decided (replay / double click)
      const meta = { leaveTypeCode: row.leaveTypeCode, effectiveFrom: String(row.effectiveFrom), requestedBy: row.requestedBy };
      if (row.requestedBy === msg.actorId) {
        await audit(tx, msg, `decide_${p.decision}`, row.id, "denied", { ...meta, why: "maker-checker: the proposer cannot decide their own policy version" });
        return;
      }
      if (p.decision === "approve" && String(row.effectiveFrom) < istToday()) {
        // Approving now would apply the version retroactively to dates already decided under the older policy: propose a fresh version.
        await audit(tx, msg, "decide_approve", row.id, "denied", { ...meta, why: "the effective date has already passed; applications decided under the older policy must not change" });
        return;
      }
      const status = p.decision === "approve" ? "approved" : "rejected";
      const now = new Date();
      await tx.update(hrmsLeavePolicies).set({
        status, decidedBy: msg.actorId, decidedAt: now, decisionNote: p.note, updatedBy: msg.actorId, updatedAt: now,
        version: sql`${hrmsLeavePolicies.version} + 1`,
      }).where(and(eq(hrmsLeavePolicies.tenantId, msg.tenantId), eq(hrmsLeavePolicies.id, row.id)));
      await audit(tx, msg, p.decision, row.id, "success", { ...meta, decidedBy: msg.actorId, note: p.note });
    });
  });
}
