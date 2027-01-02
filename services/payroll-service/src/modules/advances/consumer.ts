/**
 * Government advances: idempotent command consumers. Every handler opens one tenant-scoped transaction,
 * dedups on the message id (markProcessed), takes the advance row FOR UPDATE and RE-CHECKS the rule the route
 * pre-checked (the route's check is not race-safe). A refused maker-checker attempt is audited and moves
 * nothing (no throw: a throw would roll the audit row back and dead-letter a legitimate later attempt).
 */
import type { Queue } from "@civitasone/queue";
import { NonRetryableError } from "@civitasone/queue";
import { sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { audit } from "../payroll/consumer.js";
import * as repo from "./repo.js";
import {
  addMonths, buildSchedule, checkAdvanceEligibility, currentPeriodIst, decideDisburse, decideSanction, foreclosureQuote, maxEligibleMinor,
} from "./policy.js";
import type { DisburseAdvanceBody, ForecloseAdvanceBody, RejectAdvanceBody, SanctionAdvanceBody, SetAdvanceTypeBody } from "./validators.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const ex = (tx: Tx): repo.Ex => tx as unknown as repo.Ex;

export function registerAdvanceConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.advanceApply, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; typeCode: string; requestedMinor: number;
      principalInstalments: number; purpose?: string; basicPayMinor: string | null; payLevel: number | null;
    };
    await db.transaction(async (tx) => {
      if (p.tenantId !== msg.tenantId) throw new NonRetryableError(`TENANT_MISMATCH: advance ${p.id} rejected`);
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.advisoryLock(ex(tx), `advance:${p.tenantId}:${p.employeeId}`);
      const rule = await repo.loadRule(ex(tx), p.tenantId, p.typeCode);
      if (!rule) throw new NonRetryableError(`ADVANCE_TYPE_UNKNOWN: ${p.typeCode}`);
      const basic = p.basicPayMinor === null ? null : BigInt(p.basicPayMinor);
      const result = checkAdvanceEligibility({
        rule, requestedMinor: BigInt(p.requestedMinor), principalInstalments: p.principalInstalments, basicPayMinor: basic,
        activeSameType: await repo.countActiveOfType(ex(tx), p.tenantId, p.employeeId, p.typeCode),
        existingMonthlyMinor: await repo.existingMonthlyCommitment(ex(tx), p.tenantId, p.employeeId, null),
        grossMinor: await repo.latestGrossMinor(ex(tx), p.tenantId, p.employeeId),
      });
      if (!result.eligible) throw new NonRetryableError(`ADVANCE_NOT_ELIGIBLE: ${result.issues.map((i) => i.code).join(",")} (advance ${p.id})`);
      const advanceNo = await repo.allocateAdvanceNo(ex(tx), p.tenantId);
      const eligibility = JSON.stringify({
        eligible: true, checkedAt: new Date().toISOString(), maxEligibleMinor: result.maxEligibleMinor === null ? null : result.maxEligibleMinor.toString(),
        ruleProvisional: rule.provisional,
      });
      await tx.execute(sql`
        INSERT INTO loans.advances (id, tenant_id, advance_no, employee_id, type_code, status, purpose, requested_minor,
          principal_instalments, interest_instalments, interest_rate_bps, pay_level, basic_pay_minor, eligibility, applied_by)
        VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${advanceNo}, ${p.employeeId}::uuid, ${p.typeCode}, 'applied', ${p.purpose ?? null},
          ${String(p.requestedMinor)}::bigint, ${p.principalInstalments}, 0, ${rule.interestRateBps}, ${p.payLevel},
          ${basic === null ? null : basic.toString()}::bigint, ${eligibility}::jsonb, ${msg.actorId}::uuid)
        ON CONFLICT (id) DO NOTHING`);
      await audit(tx, msg, "apply", "advance", p.id, { advanceNo, typeCode: p.typeCode, employeeId: p.employeeId, requestedMinor: String(p.requestedMinor) });
    });
  });

  queue.subscribe(COMMANDS.advanceSanction, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; actorEmployeeId: string | null } & SanctionAdvanceBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const adv = await repo.getAdvance(ex(tx), msg.tenantId, p.id, true);
      if (!adv) throw new NonRetryableError(`advance ${p.id} not found`);
      const decision = decideSanction(adv, msg.actorId, p.actorEmployeeId ?? null);
      if (!decision.allowed) { await audit(tx, msg, "sanction_refused", "advance", p.id, { code: decision.code }); return; }
      const rule = await repo.loadRule(ex(tx), msg.tenantId, adv.typeCode);
      if (!rule) throw new NonRetryableError(`ADVANCE_TYPE_UNKNOWN: ${adv.typeCode}`);
      const sanctioned = p.sanctionedMinor === undefined ? adv.requestedMinor : BigInt(p.sanctionedMinor);
      const max = maxEligibleMinor(rule, adv.basicPayMinor);
      const instalments = p.principalInstalments ?? adv.principalInstalments;
      if (sanctioned > adv.requestedMinor || (max !== null && sanctioned > max) || instalments > rule.maxPrincipalInstalments || sanctioned < BigInt(instalments)) {
        await audit(tx, msg, "sanction_refused", "advance", p.id, { code: "SANCTION_OUT_OF_LIMITS" });
        return;
      }
      const interestInstalments = rule.interestRateBps > 0 ? Math.min(p.interestInstalments ?? rule.maxInterestInstalments, rule.maxInterestInstalments) : 0;
      if (rule.interestRateBps > 0 && interestInstalments < 1) {
        // Zero interest rows would forgive the interest that recomputeAdvance still accrues.
        await audit(tx, msg, "sanction_refused", "advance", p.id, { code: "INTEREST_INSTALMENTS_REQUIRED" });
        return;
      }
      await tx.execute(sql`
        UPDATE loans.advances SET status = 'sanctioned', sanctioned_minor = ${sanctioned.toString()}::bigint,
               principal_instalments = ${instalments}, interest_instalments = ${interestInstalments},
               interest_rate_bps = ${rule.interestRateBps}, sanctioned_by = ${msg.actorId}::uuid, sanctioned_at = now(),
               sanction_remarks = ${p.remarks}, updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status = 'applied'`);
      await enqueue(tx, {
        topic: EVENTS.advanceSanctioned, eventType: EVENTS.advanceSanctioned,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { advanceId: p.id, employeeId: adv.employeeId, typeCode: adv.typeCode, sanctionedMinor: sanctioned.toString() },
      });
      await audit(tx, msg, "sanction", "advance", p.id, { advanceNo: adv.advanceNo, sanctionedMinor: sanctioned.toString(), remarks: p.remarks });
    });
  });

  queue.subscribe(COMMANDS.advanceReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string } & RejectAdvanceBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const done = Array.from(await tx.execute(sql`
        UPDATE loans.advances SET status = 'rejected', rejected_by = ${msg.actorId}::uuid, rejected_at = now(), reject_reason = ${p.reason},
               updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status = 'applied' RETURNING id`) as Iterable<unknown>);
      if (done.length === 0) { await audit(tx, msg, "reject_refused", "advance", p.id); return; }
      await audit(tx, msg, "reject", "advance", p.id, { reason: p.reason });
    });
  });

  queue.subscribe(COMMANDS.advanceDisburse, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; actorEmployeeId?: string | null } & DisburseAdvanceBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const adv = await repo.getAdvance(ex(tx), msg.tenantId, p.id, true);
      if (!adv) throw new NonRetryableError(`advance ${p.id} not found`);
      const sod = decideDisburse(adv, msg.actorId, p.actorEmployeeId ?? null);
      if (adv.status !== "sanctioned" || !sod.allowed || adv.sanctionedMinor === null) {
        await audit(tx, msg, "disburse_refused", "advance", p.id, { status: adv.status, ...(sod.allowed ? {} : { code: sod.code }) });
        return;
      }
      const firstPeriod = p.recoveryStartPeriod ?? addMonths(currentPeriodIst(), 1);
      let rows;
      try {
        rows = buildSchedule({
          principalMinor: adv.sanctionedMinor, rateBps: adv.interestRateBps,
          principalInstalments: adv.principalInstalments, interestInstalments: adv.interestInstalments, firstPeriod,
        });
      } catch (err) {
        throw new NonRetryableError(`ADVANCE_SCHEDULE_INVALID: ${err instanceof Error ? err.message : String(err)} (advance ${p.id})`);
      }
      for (const r of rows) {
        await tx.execute(sql`
          INSERT INTO loans.advance_schedule (tenant_id, advance_id, seq, kind, due_period, amount_minor, interest_accrued_minor)
          VALUES (${msg.tenantId}::uuid, ${p.id}::uuid, ${r.seq}, ${r.kind}, ${r.duePeriod}, ${r.amountMinor.toString()}::bigint, ${r.interestAccruedMinor.toString()}::bigint)`);
      }
      await tx.execute(sql`
        UPDATE loans.advances SET status = 'disbursed', principal_outstanding_minor = ${adv.sanctionedMinor.toString()}::bigint,
               recovery_start_period = ${firstPeriod}, disbursed_by = ${msg.actorId}::uuid, disbursed_at = now(),
               updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid`);
      await enqueue(tx, {
        topic: EVENTS.advanceDisbursed, eventType: EVENTS.advanceDisbursed,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { advanceId: p.id, employeeId: adv.employeeId, typeCode: adv.typeCode, principalMinor: adv.sanctionedMinor.toString(), recoveryStartPeriod: firstPeriod },
      });
      await audit(tx, msg, "disburse", "advance", p.id, { advanceNo: adv.advanceNo, instalments: rows.length, recoveryStartPeriod: firstPeriod, ...(p.reason ? { reason: p.reason } : {}) });
    });
  });

  queue.subscribe(COMMANDS.advanceForeclose, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string } & ForecloseAdvanceBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // Same lock order as a payroll run (schedule rows, then the advance row): wait out any in-flight run BEFORE
      // reading the balances, so the quote can never be computed from a stale, about-to-change outstanding.
      await tx.execute(sql`SELECT id FROM loans.advance_schedule WHERE advance_id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid ORDER BY seq FOR UPDATE`);
      const adv = await repo.getAdvance(ex(tx), msg.tenantId, p.id, true);
      if (!adv) throw new NonRetryableError(`advance ${p.id} not found`);
      if (adv.status !== "disbursed") { await audit(tx, msg, "foreclose_refused", "advance", p.id, { status: adv.status }); return; }
      const period = p.period ?? currentPeriodIst();
      const quote = foreclosureQuote({
        principalOutstandingMinor: adv.principalOutstandingMinor, interestAccruedMinor: adv.interestAccruedMinor,
        interestRecoveredMinor: adv.interestRecoveredMinor, rateBps: adv.interestRateBps,
      });
      await tx.execute(sql`UPDATE loans.advance_schedule SET status = 'foreclosed' WHERE advance_id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status = 'pending'`);
      if (p.mode === "lump_sum") {
        for (const [kind, amt] of [["principal", quote.principalMinor], ["interest", quote.interestMinor]] as const) {
          if (amt <= 0n) continue;
          await tx.execute(sql`
            INSERT INTO loans.advance_recovery_postings (tenant_id, advance_id, schedule_id, run_id, kind, amount_minor, period, source, created_by)
            VALUES (${msg.tenantId}::uuid, ${p.id}::uuid, NULL, NULL, ${kind}, ${amt.toString()}::bigint, ${period}, 'foreclosure_receipt', ${msg.actorId}::uuid)`);
        }
        await tx.execute(sql`UPDATE loans.advances SET foreclosure_receipt_ref = ${p.receiptRef} WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid`);
      } else {
        const seq = Array.from(await tx.execute(sql`SELECT COALESCE(MAX(seq), 0)::int AS m FROM loans.advance_schedule WHERE advance_id = ${p.id}::uuid`) as Iterable<{ m: number }>)[0]!.m;
        let next = seq + 1;
        for (const [kind, amt] of [["principal", quote.principalMinor], ["interest", quote.interestMinor]] as const) {
          if (amt <= 0n) continue;
          await tx.execute(sql`
            INSERT INTO loans.advance_schedule (tenant_id, advance_id, seq, kind, due_period, amount_minor, immediate)
            VALUES (${msg.tenantId}::uuid, ${p.id}::uuid, ${next++}, ${kind}, ${period}, ${amt.toString()}::bigint, true)`);
        }
      }
      await repo.recomputeAdvance(ex(tx), msg.tenantId, p.id);
      await audit(tx, msg, "foreclose", "advance", p.id, {
        mode: p.mode, reason: p.reason, principalMinor: quote.principalMinor.toString(), interestMinor: quote.interestMinor.toString(),
        ...(p.mode === "lump_sum" ? { receiptRef: p.receiptRef } : {}),
      });
    });
  });

  queue.subscribe(COMMANDS.advanceTypeSet, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; code: string } & SetAdvanceTypeBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const before = await repo.loadRule(ex(tx), msg.tenantId, p.code);
      await tx.execute(sql`
        INSERT INTO loans.advance_type_overrides (tenant_id, type_code, name, interest_rate_bps, max_principal_minor, max_basic_multiple,
          max_principal_instalments, max_interest_instalments, one_active_per_type, active, change_reason, updated_by)
        VALUES (${msg.tenantId}::uuid, ${p.code}, ${p.name}, ${p.interestRateBps}, ${p.maxPrincipalMinor === null ? null : String(p.maxPrincipalMinor)}::bigint,
          ${p.maxBasicMultiple}, ${p.maxPrincipalInstalments}, ${p.maxInterestInstalments}, ${p.oneActivePerType}, ${p.active}, ${p.changeReason}, ${msg.actorId}::uuid)
        ON CONFLICT (tenant_id, type_code) DO UPDATE SET name = EXCLUDED.name, interest_rate_bps = EXCLUDED.interest_rate_bps,
          max_principal_minor = EXCLUDED.max_principal_minor, max_basic_multiple = EXCLUDED.max_basic_multiple,
          max_principal_instalments = EXCLUDED.max_principal_instalments, max_interest_instalments = EXCLUDED.max_interest_instalments,
          one_active_per_type = EXCLUDED.one_active_per_type, active = EXCLUDED.active, change_reason = EXCLUDED.change_reason,
          updated_by = EXCLUDED.updated_by, updated_at = now()`);
      await audit(tx, msg, "set_type_rule", "advance_type", `${msg.tenantId}:${p.code}`, {
        reason: p.changeReason, before: before ? { rateBps: before.interestRateBps, maxPrincipalMinor: before.maxPrincipalMinor?.toString() ?? null, provisional: before.provisional } : null,
        after: { rateBps: p.interestRateBps, maxPrincipalMinor: p.maxPrincipalMinor === null ? null : String(p.maxPrincipalMinor), active: p.active },
      });
    });
  });
}
