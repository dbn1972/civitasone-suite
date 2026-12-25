import type { Queue } from "@civitasone/queue";
import { pino } from "pino";
import { SAFE_LOG_SERIALIZERS } from "../../shared/safe-error-log.js";
import { and, eq } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { markProcessed, enqueue } from "../../shared/outbox.js";
import { COMMANDS } from "../../topics.js";
import { buildLoanSchedule } from "./loans-emi.js";
import { pgSchema, uuid, varchar, integer, bigint, timestamp, text, date } from "drizzle-orm/pg-core";

const log = pino({ name: "hrms-loans-consumer", serializers: SAFE_LOG_SERIALIZERS });

const employeeSchema = pgSchema("employee");
const hrmsLoans = employeeSchema.table("hrms_loans", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  loanType: varchar("loan_type", { length: 32 }).notNull(),
  sanctionedAmountMinor: bigint("sanctioned_amount_minor", { mode: "bigint" }).notNull().default(0n),
  disbursedAmountMinor: bigint("disbursed_amount_minor", { mode: "bigint" }).notNull().default(0n),
  outstandingMinor: bigint("outstanding_minor", { mode: "bigint" }).notNull().default(0n),
  interestRateBps: integer("interest_rate_bps").notNull().default(0),
  emiMinor: bigint("emi_minor", { mode: "bigint" }).notNull().default(0n),
  totalEmis: integer("total_emis").notNull().default(0),
  emisPaid: integer("emis_paid").notNull().default(0),
  sanctionDate: date("sanction_date").notNull(),
  firstEmiDate: date("first_emi_date"),
  lastEmiDate: date("last_emi_date"),
  purpose: text("purpose"),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  approvedBy: uuid("approved_by"),
  createdBy: uuid("created_by").notNull(),
  version: integer("version").notNull().default(1),
});
const hrmsSalaryAdvances = employeeSchema.table("hrms_salary_advances", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull().default(0n),
  purpose: varchar("purpose", { length: 200 }).notNull(),
  recoveryMonths: integer("recovery_months").notNull().default(1),
  emiMinor: bigint("emi_minor", { mode: "bigint" }).notNull().default(0n),
  recoveredMinor: bigint("recovered_minor", { mode: "bigint" }).notNull().default(0n),
  requestDate: date("request_date").notNull(),
  approvedBy: uuid("approved_by"),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  rejectedBy: uuid("rejected_by"),
  rejectionReason: varchar("rejection_reason", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull(),
  version: integer("version").notNull().default(1),
});

const AUDIT = "audit.event.record";

export function registerLoanConsumers(q: Queue): void {
  // GAP-HR-LOANS-02: audit-on-export. Mirrors medical/consumer.ts's
  // medicalClaimsListRead subscriber (routes may not write to Postgres).
  q.subscribe(COMMANDS.loanExportRecorded, async (msg) => {
    const p = msg.payload as { rowCount?: number; filter?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await enqueue(tx, {
        topic: AUDIT, eventType: AUDIT,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "hrms", action: "export", resourceType: "loan", resourceId: "tenant_list",
          outcome: "success", rowCount: p.rowCount ?? 0, ...(p.filter ? { filter: p.filter } : {}),
        },
      });
    });
    log.info({ messageId: msg.messageId }, "loans export audit recorded");
  });

  q.subscribe(COMMANDS.loanCreate, async (msg) => {
    const p = msg.payload as Record<string, any>;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.insert(hrmsLoans).values({
        id: p.id, tenantId: p.tenantId, employeeId: p.employeeId, loanType: p.loanType,
        sanctionedAmountMinor: BigInt(p.sanctionedAmountMinor),
        // Maker-checker: a new loan is only a request. Nothing is disbursed
        // (and nothing is outstanding) until a second actor approves it and
        // it is then explicitly disbursed (loanApprove / loanDisburse below).
        disbursedAmountMinor: 0n,
        outstandingMinor: 0n,
        interestRateBps: p.interestRateBps, emiMinor: BigInt(p.emiMinor),
        totalEmis: p.totalEmis, emisPaid: 0, sanctionDate: p.sanctionDate,
        firstEmiDate: p.firstEmiDate ?? null, purpose: p.purpose ?? null,
        status: "pending", createdBy: msg.actorId,
      });
    });
  });
  // pending -> approved. Status-guarded atomically in the UPDATE (the route's
  // pre-check is only a fast-fail); same shape as salaryAdvanceApprove below.
  q.subscribe(COMMANDS.loanApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const updated = await tx.update(hrmsLoans).set({ status: "approved", approvedBy: msg.actorId })
        .where(and(eq(hrmsLoans.id, p.id), eq(hrmsLoans.tenantId, p.tenantId), eq(hrmsLoans.status, "pending")))
        .returning({ id: hrmsLoans.id });
      if (!updated[0]) log.warn({ loanId: p.id, messageId: msg.messageId }, "loan not pending before async approve");
    });
  });
  // approved -> active. Only an approved loan can be disbursed; the amount
  // outstanding is the total repayable (principal + interest) so that EMI
  // recoveries reconcile to zero on the final instalment.
  q.subscribe(COMMANDS.loanDisburse, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const [loan] = await tx.select().from(hrmsLoans).where(and(eq(hrmsLoans.id, p.id), eq(hrmsLoans.tenantId, p.tenantId), eq(hrmsLoans.status, "approved")));
      if (!loan) {
        log.warn({ loanId: p.id, messageId: msg.messageId }, "loan not approved before async disburse");
        return;
      }
      const sched = buildLoanSchedule(Number(loan.sanctionedAmountMinor), loan.interestRateBps, loan.totalEmis);
      await tx.update(hrmsLoans).set({
        status: "active",
        disbursedAmountMinor: loan.sanctionedAmountMinor,
        outstandingMinor: BigInt(sched.totalPayableMinor),
        emiMinor: BigInt(sched.emiMinor),
      }).where(and(eq(hrmsLoans.id, p.id), eq(hrmsLoans.tenantId, p.tenantId), eq(hrmsLoans.status, "approved")));
    });
  });
  q.subscribe(COMMANDS.loanEmiPaid, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const [loan] = await tx.select().from(hrmsLoans).where(and(eq(hrmsLoans.id, p.id), eq(hrmsLoans.tenantId, p.tenantId)));
      if (!loan) return;
      const newPaid = loan.emisPaid + 1;
      // The final instalment clears the remaining balance (absorbs the
      // rounding remainder of the reducing-balance schedule).
      const newOutstanding = newPaid >= loan.totalEmis ? 0n : loan.outstandingMinor - loan.emiMinor;
      const newStatus = newOutstanding <= 0n ? "completed" : "active";
      // Status-guard fix: this UPDATE's WHERE clause used to check only
      // `id` (not even tenantId) -- a payment could be recorded against a
      // loan in ANY status, including one already "completed" (fully
      // repaid), which would keep decrementing outstandingMinor below zero
      // and bumping emisPaid past totalEmis on a stray/duplicate
      // payroll-deduction retry. Mirror attendance/repo.ts's
      // updateRegularisationStatus / updateOvertimeStatus: re-check
      // `status='active'` atomically as part of the UPDATE's own WHERE
      // clause (a separate read-then-write would still race), restore
      // tenantId to the WHERE clause to match every other guarded update in
      // this codebase, and treat zero rows affected as a benign
      // already-closed race -- log and skip rather than throw, matching
      // this service's sibling f3 consumers (attendance/f3-consumer.ts).
      const updated = await tx.update(hrmsLoans).set({
        outstandingMinor: newOutstanding < 0n ? 0n : newOutstanding,
        emisPaid: newPaid, status: newStatus,
      }).where(and(
        eq(hrmsLoans.id, p.id),
        eq(hrmsLoans.tenantId, p.tenantId),
        eq(hrmsLoans.status, "active"),
      )).returning({ id: hrmsLoans.id });
      if (!updated[0]) {
        log.warn({ loanId: p.id, messageId: msg.messageId }, "loan already closed/not active before async EMI payment");
      }
    });
  });
  q.subscribe(COMMANDS.salaryAdvanceCreate, async (msg) => {
    const p = msg.payload as Record<string, any>;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await tx.insert(hrmsSalaryAdvances).values({
        id: p.id, tenantId: p.tenantId, employeeId: p.employeeId,
        amountMinor: BigInt(p.amountMinor), purpose: p.purpose,
        recoveryMonths: p.recoveryMonths, emiMinor: BigInt(p.emiMinor),
        recoveredMinor: 0n, requestDate: p.requestDate, status: "pending", createdBy: msg.actorId,
      });
    });
  });
  q.subscribe(COMMANDS.salaryAdvanceApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // Status-guard: only a still-"pending" advance may be approved -- the
      // route's own pre-check (loans-routes.ts) already rejects a decided
      // advance synchronously, but the async write is the actual authority,
      // so it must re-assert the same guard atomically rather than trust
      // the route's read to still be true by the time this runs.
      const updated = await tx.update(hrmsSalaryAdvances).set({ status: "active", approvedBy: msg.actorId })
        .where(and(
          eq(hrmsSalaryAdvances.id, p.id),
          eq(hrmsSalaryAdvances.tenantId, p.tenantId),
          eq(hrmsSalaryAdvances.status, "pending"),
        )).returning({ id: hrmsSalaryAdvances.id });
      if (!updated[0]) {
        log.warn({ advanceId: p.id, messageId: msg.messageId }, "salary advance already decided before async approve");
      }
    });
  });
  // GAP-HR-ADVANCES-02: no reject path existed at all before. Mirrors the
  // approve consumer above exactly (same status-guard, same benign-race
  // handling), writing rejectedBy/rejectionReason instead of approvedBy.
  q.subscribe(COMMANDS.salaryAdvanceReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const updated = await tx.update(hrmsSalaryAdvances).set({
        status: "rejected", rejectedBy: msg.actorId, rejectionReason: p.reason,
      }).where(and(
        eq(hrmsSalaryAdvances.id, p.id),
        eq(hrmsSalaryAdvances.tenantId, p.tenantId),
        eq(hrmsSalaryAdvances.status, "pending"),
      )).returning({ id: hrmsSalaryAdvances.id });
      if (!updated[0]) {
        log.warn({ advanceId: p.id, messageId: msg.messageId }, "salary advance already decided before async reject");
      }
    });
  });
}
