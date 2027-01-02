/**
 * Employee claims (LTC / medical / CEA / TA-DA): idempotent consumers. Each handler is one tenant-scoped
 * transaction that dedups on the message id, locks the claim row and RE-CHECKS what the route pre-checked. A
 * refused maker-checker attempt is audited and moves nothing. Payment is RECORDED as an approved
 * payroll.payroll_reimbursements row: the payroll run pays it (collectAdHocEarnings) and the run unwind
 * releases it, exactly like every other reimbursement.
 */
import { randomUUID } from "node:crypto";
import type { Queue } from "@civitasone/queue";
import { NonRetryableError } from "@civitasone/queue";
import { sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { audit } from "../payroll/consumer.js";
import { currentPeriodIst } from "../advances/policy.js";
import * as repo from "./repo.js";
import { effectiveRules } from "./entitlement-rules.js";
import {
  claimProvisional, computeEntitlement, decideClaimSanction, decideClaimVerify, ltcBlockYear, normChildRef, ltcTaxExemption, REIMBURSEMENT_CATEGORY, type ClaimDetails, type ClaimType, type LtcDetails,
} from "./entitlement.js";
import type { RecordPaymentBody, RejectClaimBody, SanctionClaimBody, SetRuleBody, VerifyClaimBody } from "./validators.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const ex = (tx: Tx): repo.Ex => tx as unknown as repo.Ex;

/** Indian FY label for a YYYY-MM period: April starts the year (2026-09 -> 2026-27). */
function fyOf(period: string): string {
  const y = Number(period.slice(0, 4));
  const start = Number(period.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function isUniqueViolation(err: unknown): boolean {
  const code = (e: unknown): unknown => (e && typeof e === "object" ? (e as { code?: unknown }).code : undefined);
  return code(err) === "23505" || code(err && typeof err === "object" ? (err as { cause?: unknown }).cause : undefined) === "23505";
}

export function registerClaimConsumers(queue: Queue): void {
  queue.subscribe(COMMANDS.claimSubmit, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; employeeId: string; claimType: ClaimType; details: ClaimDetails; payLevel: number };
    await db.transaction(async (tx) => {
      if (p.tenantId !== msg.tenantId) throw new NonRetryableError(`TENANT_MISMATCH: claim ${p.id} rejected`);
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.advisoryLock(ex(tx), `claim:${p.tenantId}:${p.employeeId}`);
      const overrides = await repo.loadOverrides(ex(tx), p.tenantId);
      const blockYear = p.claimType === "ltc" ? ltcBlockYear((p.details as LtcDetails).journeyDate) : null;
      const cea = p.claimType === "cea" ? (p.details as { academicYear: string; childRef: string }) : null;
      const prior = await repo.priorUsage(ex(tx), p.tenantId, p.employeeId, {
        blockYear, academicYear: cea?.academicYear ?? null, childRef: cea ? normChildRef(cea.childRef) : null, excludeId: null,
      });
      const r = computeEntitlement(p.claimType, p.payLevel, p.details, effectiveRules(overrides), prior);
      if (r.issues.length > 0) throw new NonRetryableError(`CLAIM_NOT_ADMISSIBLE: ${r.issues.map((i) => i.code).join(",")} (claim ${p.id})`);
      const claimNo = await repo.allocateClaimNo(ex(tx), p.tenantId);
      const breakdown = JSON.stringify({ lines: r.lines, entitledClass: r.entitledClass, provisional: claimProvisional(p.claimType, p.details, overrides) });
      try {
        await tx.execute(sql`
          INSERT INTO claims.claims (id, tenant_id, claim_no, employee_id, claim_type, status, pay_level, details, claimed_minor,
            entitlement_minor, entitlement_breakdown, block_year, academic_year, child_ref, submitted_by)
          VALUES (${p.id}::uuid, ${p.tenantId}::uuid, ${claimNo}, ${p.employeeId}::uuid, ${p.claimType}, 'submitted', ${p.payLevel},
            ${JSON.stringify(p.details)}::jsonb, ${r.claimedMinor.toString()}::bigint, ${r.entitlementMinor.toString()}::bigint,
            ${breakdown}::jsonb, ${r.blockYear}, ${r.academicYear}, ${r.childRef}, ${msg.actorId}::uuid)
          ON CONFLICT (id) DO NOTHING`);
      } catch (err) {
        if (isUniqueViolation(err)) throw new NonRetryableError(`CEA_DUPLICATE: a live CEA claim already exists for this child and academic year (claim ${p.id})`);
        throw err;
      }
      await audit(tx, msg, "submit", "claim", p.id, {
        claimNo, claimType: p.claimType, employeeId: p.employeeId, payLevel: p.payLevel,
        claimedMinor: r.claimedMinor.toString(), entitlementMinor: r.entitlementMinor.toString(),
      });
    });
  });

  queue.subscribe(COMMANDS.claimVerify, async (msg) => {
    const p = msg.payload as { id: string; actorEmployeeId?: string | null } & VerifyClaimBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const claim = await repo.getClaim(ex(tx), msg.tenantId, p.id, true);
      if (!claim) throw new NonRetryableError(`claim ${p.id} not found`);
      const decision = decideClaimVerify(claim, msg.actorId, p.actorEmployeeId ?? null);
      if (!decision.allowed) { await audit(tx, msg, "verify_refused", "claim", p.id, { code: decision.code }); return; }
      await tx.execute(sql`
        UPDATE claims.claims SET status = 'verified', verified_by = ${msg.actorId}::uuid, verified_at = now(), verification_note = ${p.note ?? null},
               updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status = 'submitted'`);
      await audit(tx, msg, "verify", "claim", p.id, p.note ? { note: p.note } : undefined);
    });
  });

  queue.subscribe(COMMANDS.claimSanction, async (msg) => {
    const p = msg.payload as { id: string; actorEmployeeId: string | null } & SanctionClaimBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const claim = await repo.getClaim(ex(tx), msg.tenantId, p.id, true);
      if (!claim) throw new NonRetryableError(`claim ${p.id} not found`);
      const decision = decideClaimSanction(claim, msg.actorId, p.actorEmployeeId ?? null);
      const approved = p.approvedMinor === undefined ? claim.entitlementMinor : BigInt(p.approvedMinor);
      if (!decision.allowed || approved > claim.entitlementMinor || approved <= 0n) {
        await audit(tx, msg, "sanction_refused", "claim", p.id, { code: decision.allowed ? "APPROVED_OUT_OF_LIMITS" : decision.code });
        return;
      }
      await tx.execute(sql`
        UPDATE claims.claims SET status = 'sanctioned', approved_minor = ${approved.toString()}::bigint, sanctioned_by = ${msg.actorId}::uuid,
               sanctioned_at = now(), sanction_remarks = ${p.remarks}, updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status = 'verified'`);
      await enqueue(tx, {
        topic: EVENTS.claimSanctioned, eventType: EVENTS.claimSanctioned,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { claimId: p.id, employeeId: claim.employeeId, claimType: claim.claimType, approvedMinor: approved.toString() },
      });
      await audit(tx, msg, "sanction", "claim", p.id, { claimNo: claim.claimNo, approvedMinor: approved.toString(), remarks: p.remarks });
    });
  });

  queue.subscribe(COMMANDS.claimReject, async (msg) => {
    const p = msg.payload as { id: string } & RejectClaimBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const done = Array.from(await tx.execute(sql`
        UPDATE claims.claims SET status = 'rejected', rejected_by = ${msg.actorId}::uuid, rejected_at = now(), reject_reason = ${p.reason},
               updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status IN ('submitted','verified') RETURNING id`) as Iterable<unknown>);
      await audit(tx, msg, done.length === 0 ? "reject_refused" : "reject", "claim", p.id, { reason: p.reason });
    });
  });

  queue.subscribe(COMMANDS.claimRecordPayment, async (msg) => {
    const p = msg.payload as { id: string } & RecordPaymentBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const claim = await repo.getClaim(ex(tx), msg.tenantId, p.id, true);
      if (!claim) throw new NonRetryableError(`claim ${p.id} not found`);
      if (claim.status !== "sanctioned" || claim.approvedMinor === null) {
        await audit(tx, msg, "record_payment_refused", "claim", p.id, { status: claim.status });
        return;
      }
      const period = p.period ?? currentPeriodIst();
      const reimbursementId = randomUUID();
      // The run pays approved reimbursements due in/before its month, exactly once (paid_in_run_id).
      await tx.execute(sql`
        INSERT INTO payroll.payroll_reimbursements (id, tenant_id, employee_id, category, amount_minor, bill_ref, period, status, approved_by, created_by)
        VALUES (${reimbursementId}::uuid, ${msg.tenantId}::uuid, ${claim.employeeId}::uuid, ${REIMBURSEMENT_CATEGORY[claim.claimType]},
                ${claim.approvedMinor.toString()}::bigint, ${claim.claimNo}, ${period}, 'approved', ${claim.sanctionedBy}::uuid, ${msg.actorId}::uuid)`);
      await tx.execute(sql`
        UPDATE claims.claims SET status = 'payment_recorded', payment_period = ${period}, payment_recorded_by = ${msg.actorId}::uuid,
               payment_recorded_at = now(), reimbursement_id = ${reimbursementId}::uuid, updated_at = now(), version = version + 1
         WHERE id = ${p.id}::uuid AND tenant_id = ${msg.tenantId}::uuid AND status = 'sanctioned'`);
      // LTC: feed the existing Sec 10(5) exemption tracker (same rule the hrms.claim.approved consumer applies).
      if (claim.claimType === "ltc" && claim.blockYear) {
        const d = claim.details as unknown as LtcDetails;
        const used = Array.from(await tx.execute(sql`
          SELECT count(*)::int AS n FROM payroll.ltc_exemptions
           WHERE tenant_id = ${msg.tenantId}::uuid AND employee_id = ${claim.employeeId}::uuid AND block_year = ${claim.blockYear}`) as Iterable<{ n: number }>)[0]?.n ?? 0;
        const ex10 = ltcTaxExemption({ approvedFareMinor: claim.approvedMinor, entitlementMinor: claim.entitlementMinor, ltcType: d.journeyType, blockYear: claim.blockYear, usedInBlock: used });
        await tx.execute(sql`
          INSERT INTO payroll.ltc_exemptions (tenant_id, employee_id, fy, claim_id, block_year, ltc_type, approved_fare_minor, exempt_amount_minor)
          SELECT ${msg.tenantId}::uuid, ${claim.employeeId}::uuid, ${fyOf(period)}, ${p.id}::uuid, ${claim.blockYear}, ${d.journeyType},
                 ${claim.approvedMinor.toString()}::bigint, ${ex10.exemptMinor.toString()}::bigint
           WHERE NOT EXISTS (SELECT 1 FROM payroll.ltc_exemptions WHERE claim_id = ${p.id}::uuid)`);
      }
      await enqueue(tx, {
        topic: EVENTS.claimPaymentRecorded, eventType: EVENTS.claimPaymentRecorded,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { claimId: p.id, employeeId: claim.employeeId, claimType: claim.claimType, amountMinor: claim.approvedMinor.toString(), period, reimbursementId },
      });
      await audit(tx, msg, "record_payment", "claim", p.id, { claimNo: claim.claimNo, amountMinor: claim.approvedMinor.toString(), period, reimbursementId });
    });
  });

  queue.subscribe(COMMANDS.claimRuleSet, async (msg) => {
    const p = msg.payload as { id: string; code: string } & SetRuleBody;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.execute(sql`DELETE FROM claims.entitlement_overrides WHERE tenant_id = ${msg.tenantId}::uuid AND rule_code = ${p.code}`);
      for (const r of p.rows) {
        await tx.execute(sql`
          INSERT INTO claims.entitlement_overrides (tenant_id, rule_code, pay_level_from, pay_level_to, value, text_value, change_reason, updated_by)
          VALUES (${msg.tenantId}::uuid, ${p.code}, ${r.payLevelFrom}, ${r.payLevelTo}, ${r.value === null ? null : String(r.value)}::bigint, ${r.textValue}, ${p.changeReason}, ${msg.actorId}::uuid)`);
      }
      await audit(tx, msg, "set_rule", "claim_rule", `${msg.tenantId}:${p.code}`, { reason: p.changeReason, rows: p.rows.length });
    });
  });
}
