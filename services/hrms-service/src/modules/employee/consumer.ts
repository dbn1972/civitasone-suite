import { sql } from "drizzle-orm";
import { NonRetryableError, type CommandOutcome, type Queue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { CommandRefusal, enqueue, markProcessed } from "../../shared/outbox.js";
import { HttpError } from "../../shared/context.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import { isExitedStatus } from "./status.js";
import { defaultPensionScheme, hireSchemeVerdict } from "./pension-scheme.js";
import { resolveEngagementCategoryTx } from "./engagement-policy.js";
import { assertEligibleManager, isSameEmployeeId } from "./manager-eligibility.js";
import { maskValue } from "../../shared/pii-mask.js";
import { openSealed } from "../bulk-import/sensitive.js";
import { PiiDecryptError } from "../../shared/pii-crypto.js";
import { uanBlindIndex } from "../../shared/blind-index.js";
import * as lifecycleRepo from "../lifecycle/repo.js";
import * as serviceBookRepo from "../service-book/repo.js";
import { computePension, elEncashment, qualifyingService } from "../pension/engine.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { payProfileAtDateTx } from "../pay-profile/repo.js";
import * as importRepo from "../bulk-import/repo.js";
import { classifyCreateFailure, failureCodeFromOutcome, IMPORT_FAILURE } from "../bulk-import/failure.js";

const AUDIT = "audit.event.record";

/**
 * Default Dearness Allowance rate (% of basic) used when computing separation
 * settlement (DCRG + EL encashment). The separation command does not carry a DA
 * rate, so we apply the current CCS DA rate as a documented default. EL balance
 * is taken from the separation payload's `encashmentDays` (capped at 300 by the
 * EL encashment formula).
 */
const DEFAULT_DA_RATE_PCT = 50;

/** ISO 'YYYY-MM-DD' for "today", used to decide whether an effectiveDate is due. */
function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * GAP-HR-EMPLOYEES-IMPORT-02: when a create command that came from a bulk import ends WITHOUT
 * creating the employee (a terminal refusal, or retries exhausted), record that on its import row so
 * the batch status route can name it. Runs from the queue's onOutcome hook, which fires outside any
 * handler -- hence its own tenant context and transaction. Only a stable code is stored, never the
 * error text. A no-op for a create that was not part of an import (no matching row).
 */
async function recordImportRowOutcome(outcome: CommandOutcome): Promise<void> {
  if (outcome.status === "succeeded") return;
  const code = failureCodeFromOutcome(outcome);
  await runWithTenant(outcome.tenantId, () =>
    db.transaction((tx) => importRepo.markRowFailed(tx, outcome.tenantId, outcome.messageId, code)),
  );
}

export function registerEmployeeConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  queue.subscribe(COMMANDS.employeeCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeNo: string; fullName: string;
      departmentId: string; designationId: string; dateOfJoining: string;
      employeeType: string; basicMinor: number; currency: string;
      dateOfBirth?: string; gender?: string; pan?: string; aadhaarRef?: string;
      mobile?: string; email?: string; bankAccountNo?: string; bankIfsc?: string;
      payStructureId?: string;
      // GAP-HR-EMPLOYEES-IMPORT-05: set by the bulk-import route, which resolves
      // a row's managerEmployeeNo to this id (tenant-scoped) before queueing.
      // The single-row create path writes managerId directly in commands.ts and
      // never reaches this consumer.
      managerId?: string;
      legalEntityId?: string; costCenterId?: string; locationId?: string;
      esicIpNumber?: string; uanNumber?: string; pran?: string; gstin?: string; sacCode?: string; agencyRef?: string; napsId?: string;
      pensionScheme?: string;
      // GAP-HR-EMPLOYEES-IMPORT-02: set only by POST /v1/hrms/employees/bulk.
      importBatchId?: string;
    };
    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        // GAP-HR-EMPLOYEES-IMPORT-05: the route resolved this id moments ago, but
        // this consumer runs async off a queue, so re-verify it still names an
        // employee in THIS tenant right before writing (same defence-in-depth the
        // confirm consumer applies to its precondition). A manager that vanished
        // in between fails the message loudly rather than creating an employee
        // whose reportingTo points at nothing -- and so does a manager who has
        // since exited (terminated / separated / retired), the same rule the
        // PATCH path enforces (manager-eligibility.ts). Either is a permanent
        // refusal of THIS message, so it is a CommandRefusal (a NonRetryableError:
        // dead-lettered at once instead of burning retries, reported on the
        // import row as INVALID_REFERENCE rather than a generic CREATE_FAILED).
        if (p.managerId) {
          const manager = await repo.findByIdTx(tx, p.managerId, p.tenantId);
          if (!manager) {
            throw new CommandRefusal(IMPORT_FAILURE.INVALID_REFERENCE, {}, `${IMPORT_FAILURE.INVALID_REFERENCE}: manager ${p.managerId} not found in this tenant`);
          }
          if (isExitedStatus(manager.status)) {
            throw new CommandRefusal(IMPORT_FAILURE.INVALID_REFERENCE, {}, `${IMPORT_FAILURE.INVALID_REFERENCE}: manager ${p.managerId} has status '${manager.status}' and has left the organisation`);
          }
        }
        // A sealed value that cannot be opened is a permanent, named refusal (not a generic CREATE_FAILED / retry loop).
        const open = (v: string): string => {
          try { return openSealed(v); } catch (e) {
            if (!(e instanceof PiiDecryptError)) throw e;
            const code = e.message.includes("no PII key") ? IMPORT_FAILURE.PII_KEY_UNKNOWN : IMPORT_FAILURE.PII_UNREADABLE;
            throw new CommandRefusal(code, {}, `${code}: a sealed identifier in this row cannot be opened`);
          }
        };
        // UAT D1/D2: category-aware default + the same hire eligibility as the single-row create.
        const typeCategory = await resolveEngagementCategoryTx(tx as never, p.tenantId, p.employeeType);
        if (p.pensionScheme) {
          const hv = hireSchemeVerdict({ employeeType: p.employeeType, category: typeCategory, dateOfJoining: p.dateOfJoining, scheme: p.pensionScheme });
          if (!hv.ok) throw new CommandRefusal(IMPORT_FAILURE.INVALID_REFERENCE, {}, `${hv.code}: ${hv.reason}`);
        }
        await repo.insertEmployee(tx, {
          id: p.id, tenantId: p.tenantId, employeeNo: p.employeeNo, fullName: p.fullName,
          departmentId: p.departmentId, designationId: p.designationId,
          dateOfJoining: p.dateOfJoining, employeeType: p.employeeType as "permanent",
          // UAT b18 D1: same hire rule as the single-row create (commands.ts).
          pensionScheme: p.pensionScheme ?? defaultPensionScheme({ dateOfJoining: p.dateOfJoining, employeeType: p.employeeType, category: typeCategory }),
          basicMinor: BigInt(p.basicMinor), currency: p.currency as "INR", status: "probation",
          dateOfBirth: p.dateOfBirth ?? null, gender: p.gender ?? null,
          // G6: bulk import seals PAN / bank / UAN for the queue; open them here, the column type seals them for storage.
          // (Plaintext passes through, so a message queued before this change still loads.)
          pan: p.pan ? open(p.pan) : null,
          aadhaarRef: p.aadhaarRef ?? null, mobile: p.mobile ?? null, email: p.email ?? null,
          bankAccountNo: p.bankAccountNo ? open(p.bankAccountNo) : null, bankIfsc: p.bankIfsc ? open(p.bankIfsc) : null,
          payStructureId: p.payStructureId ?? null,
          managerId: p.managerId ?? null,
          ...(p.legalEntityId ? { legalEntityId: p.legalEntityId } : {}),
          ...(p.costCenterId ? { costCenterId: p.costCenterId } : {}),
          ...(p.locationId ? { locationId: p.locationId } : {}),
          esicIpNumber: p.esicIpNumber ?? null, uanNumber: p.uanNumber ? open(p.uanNumber) : null, pran: p.pran ?? null,
          uanBidx: p.uanNumber ? uanBlindIndex(p.tenantId, open(p.uanNumber)) : null,
          gstin: p.gstin ?? null, sacCode: p.sacCode ?? null,
          agencyRef: p.agencyRef ?? null, napsId: p.napsId ?? null,
          createdBy: msg.actorId, updatedBy: msg.actorId,
        });
        await enqueue(tx, {
          topic: EVENTS.employeeCreated, eventType: EVENTS.employeeCreated,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { employeeId: p.id, employeeNo: p.employeeNo, tenantId: p.tenantId },
        });
        await audit(tx, msg, "create", "employee", p.id);
        // Same transaction as the insert: the import row reads 'created' if and only if the employee exists.
        if (p.importBatchId) await importRepo.markRowCreated(tx, p.tenantId, msg.messageId);
      });
    } catch (err) {
      // A constraint violation (duplicate employee number, vanished department, bad value) can never
      // succeed on a retry: refuse it with a stable code instead of burning retries on it. Anything
      // else (connection loss, deadlock) is rethrown untouched and retried as before.
      throw classifyCreateFailure(err);
    }
    await cache.invalidate(cache.makeKey(msg.tenantId, "employee", p.id));
    // M1: invalidate list cache so new employee appears in paginated lists
    await cache.invalidateResource(msg.tenantId, "employee");
  }, { onOutcome: recordImportRowOutcome });

  queue.subscribe(COMMANDS.employeeConfirm, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; confirmationDate: string; overrideRemark?: string;
      orderRef: string; authority?: string; remark?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // SEC CRITICAL (status-integrity fix): confirmEmployee used to write
      // status: "confirmed" unconditionally, with no check on the employee's
      // prior state — a terminated/separated/retired employee (or one already
      // confirmed) could be silently "re-confirmed". The route now performs a
      // synchronous pre-check (employee/routes.ts) for the common case, but
      // this consumer runs async off a queue, so it re-verifies the
      // precondition here too, immediately before writing, and enforces it
      // atomically via updateEmployeeIfStatus's WHERE-guarded UPDATE — closing
      // the race window between the route's read and this write (e.g. a
      // concurrent separate/terminate landing in between; hrms_employees has
      // no version bump on plain writes for the guard to lean on instead).
      // "probation" is the only state confirmation is ever valid from — every
      // other status (including "confirmed" itself) is rejected.
      const emp = await repo.findByIdTx(tx, p.id, p.tenantId);
      if (!emp) throw new HttpError(404, "NOT_FOUND", `employee ${p.id} not found`);
      if (emp.status !== "probation") {
        throw new HttpError(
          409,
          "INVALID_STATUS_TRANSITION",
          `employee ${p.id} cannot be confirmed from status '${emp.status}' — only an employee in 'probation' status can be confirmed`,
        );
      }
      const applied = await repo.updateEmployeeIfStatus(tx, p.id, p.tenantId, "probation", {
        status: "confirmed", confirmationDate: p.confirmationDate, updatedBy: msg.actorId,
      });
      if (!applied) {
        throw new HttpError(409, "EMPLOYEE_STATUS_CONFLICT", `employee ${p.id} status changed since it was read; refusing to confirm`);
      }
      // GAP-HR-CONFIRMATION-02: the confirmation itself is now a service-book
      // entry (Acceptance: "shows in the service book and audit log"), not
      // just an audit line -- documentRef carries orderRef so it's visible
      // and searchable the same way every other service-book entry is.
      const description = [
        "Service confirmed on completion of probation.",
        p.authority ? `Authority: ${p.authority}.` : null,
        p.remark ? `Remark: ${p.remark}` : null,
      ].filter(Boolean).join(" ");
      await serviceBookRepo.insertServiceBookEntry(tx, {
        tenantId: p.tenantId,
        employeeId: p.id,
        entryType: "confirmation",
        effectiveDate: p.confirmationDate,
        description,
        recordedBy: msg.actorId,
        documentRef: p.orderRef,
      });
      await audit(tx, msg, "confirm", "employee", p.id, { orderRef: p.orderRef, authority: p.authority, remark: p.remark, overrideRemark: p.overrideRemark ?? null });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "employee", p.id));
    // M1: status change visible in list
    await cache.invalidateResource(msg.tenantId, "employee");
  });

  // GAP-HR-CONFIRMATION-01: the reporting manager's confirmation recommendation. The route has already
  // checked the actor is the employee's reporting manager and that the employee is on probation; this
  // re-checks the status (the consumer is async) and appends a history row.
  queue.subscribe(COMMANDS.employeeConfirmationRecommend, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; recommendation: "recommended" | "not_recommended"; remark?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const emp = await repo.findByIdTx(tx, p.id, p.tenantId);
      if (!emp) throw new HttpError(404, "NOT_FOUND", `employee ${p.id} not found`);
      if (emp.status !== "probation") {
        throw new HttpError(409, "EMPLOYEE_STATUS_CONFLICT", `employee ${p.id} is no longer on probation; recommendation not recorded`);
      }
      await repo.insertConfirmationRecommendation(tx, {
        tenantId: p.tenantId, employeeId: p.id, recommendation: p.recommendation, remark: p.remark ?? null,
        recordedBy: msg.actorId, createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "confirmation_recommend", "employee", p.id, { recommendation: p.recommendation, remark: p.remark ?? null });
    });
  });

  // GAP-HR-CONFIRMATION-05: probation-extension record. previousEndDate is
  // computed here (server-side, from the same source of truth the route's
  // pre-check used), never trusted from the message payload.
  queue.subscribe(COMMANDS.employeeProbationExtend, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; newEndDate: string; reason: string; orderRef?: string };
    const previousEndDate = (await repo.findCurrentProbationEnd(p.id, p.tenantId)) ?? p.newEndDate;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertProbationExtension(tx, {
        tenantId: p.tenantId,
        employeeId: p.id,
        previousEndDate,
        newEndDate: p.newEndDate,
        reason: p.reason,
        orderRef: p.orderRef ?? null,
        createdBy: msg.actorId,
        updatedBy: msg.actorId,
      });
      await audit(tx, msg, "probation_extend", "employee", p.id, { previousEndDate, newEndDate: p.newEndDate });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "employee", p.id));
  });

  queue.subscribe(COMMANDS.employeeTransfer, async (msg) => {
    const p = msg.payload as {
      employeeId: string; tenantId: string; fromDeptId: string; toDeptId: string;
      fromDesigId?: string; toDesigId?: string; effectiveDate: string; orderRef?: string;
      payStructureId?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // Effective-dating fix (migration 0144): a transfer whose effectiveDate
      // is still in the future must NOT be applied to the employee master
      // yet — it is recorded "pending_effective" and picked up later by the
      // scheduler (lifecycle/effective-scheduler.ts) once that date arrives.
      // A transfer effective today or earlier keeps the prior immediate-
      // apply behaviour (still "completed" the moment it's recorded).
      const due = lifecycleRepo.isEffectiveDateDue(p.effectiveDate, todayISO());
      await lifecycleRepo.insertTransfer(tx, {
        id: msg.messageId, tenantId: p.tenantId, employeeId: p.employeeId,
        fromDeptId: p.fromDeptId, toDeptId: p.toDeptId,
        fromDesigId: p.fromDesigId ?? null, toDesigId: p.toDesigId ?? null,
        // HIGH fix: a transfer that changes department can imply a different
        // pay scale/structure. payStructureId is caller-supplied (mirrors how
        // it's supplied at hire time -- there is no automatic
        // department->pay-structure derivation anywhere in this codebase).
        // Recorded on the transfer row itself (not just applied immediately
        // below) so a deferred transfer's intended pay-structure survives
        // until the scheduler later applies it -- see applyTransferEffect.
        payStructureId: p.payStructureId ?? null,
        effectiveDate: p.effectiveDate, orderRef: p.orderRef ?? null,
        status: due ? "completed" : "pending_effective",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (due) {
        // Previously ALSO set status: "transferred" directly on this update —
        // that value was never part of the canonical employee status
        // contract (employee/status.ts's EMPLOYEE_STATUSES / the
        // hrms_employees_status_check CHECK constraint added by migration
        // 0025, never widened for it the way "no_show" was in migration
        // 0130). That write always violated the CHECK constraint, so this
        // WHOLE transaction — including the transfer record and the
        // markProcessed insert above — silently rolled back on every direct
        // transfer; nothing here ever actually persisted. applyTransferEffect
        // (shared with the eOffice-approved transfer path, which never had
        // this bug) applies departmentId/designationId/payStructureId, and
        // only once the effective date is actually due — a future-dated
        // transfer stays "pending_effective" and is picked up later by the
        // scheduler (lifecycle/effective-scheduler.ts), per the effective-
        // dating fix.
        await lifecycleRepo.applyTransferEffect(tx, {
          tenantId: p.tenantId, employeeId: p.employeeId, toDeptId: p.toDeptId,
          toDesigId: p.toDesigId ?? null, payStructureId: p.payStructureId ?? null,
          // ST-M01-09: supply the from-office + effective date + order ref so
          // applyTransferEffect can record the posting ledger span (only acts
          // when WORKFORCE_CORE_LEDGER_ENABLED is on; otherwise ignored).
          fromDeptId: p.fromDeptId, effectiveDate: p.effectiveDate,
          orderRef: p.orderRef ?? null, actorCorrelationId: msg.correlationId,
        }, msg.actorId);
        // HIGH fix: previously no event was published after a transfer at all
        // (unlike create/update/separate). Published once the transfer has
        // actually taken effect -- i.e. under the same `due` gate as the
        // employee-master update just above, since nothing has happened to
        // the employee yet for a transfer that's still only pending_effective.
        await enqueue(tx, {
          topic: EVENTS.employeeTransferred, eventType: EVENTS.employeeTransferred,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            employeeId: p.employeeId, fromDeptId: p.fromDeptId, toDeptId: p.toDeptId,
            fromDesigId: p.fromDesigId ?? null, toDesigId: p.toDesigId ?? null,
            payStructureId: p.payStructureId ?? null, effectiveDate: p.effectiveDate,
          },
        });
      }
      await audit(tx, msg, "transfer", "employee", p.employeeId);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "employee", p.employeeId));
    // M1: department change visible in list (transfer no longer writes status -- see HIGH fix above)
    await cache.invalidateResource(msg.tenantId, "employee");
  });

  // eOffice loop — record a transfer REQUEST in `pending_approval` rather than
  // mutating the employee master. The eFile is raised against this transfer id
  // (source_ref_type "hr_transfer"); the decision arrives on
  // hrms.transfer.file_decided and is applied by the eoffice-consumer.
  queue.subscribe(COMMANDS.employeeTransferSubmitApproval, async (msg) => {
    const p = msg.payload as {
      id: string; employeeId: string; tenantId: string; fromDeptId: string; toDeptId: string;
      fromDesigId?: string; toDesigId?: string; effectiveDate: string; orderRef?: string;
      payStructureId?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await lifecycleRepo.insertTransfer(tx, {
        id: p.id, tenantId: p.tenantId, employeeId: p.employeeId,
        fromDeptId: p.fromDeptId, toDeptId: p.toDeptId,
        fromDesigId: p.fromDesigId ?? null, toDesigId: p.toDesigId ?? null,
        // HIGH fix: carried on the pending request so the eOffice decision
        // consumer (lifecycle/eoffice-consumer.ts) can apply it once approved
        // -- submission and decision are separated in time, so this can't be
        // re-supplied at approval; it has to survive on the row itself.
        payStructureId: p.payStructureId ?? null,
        effectiveDate: p.effectiveDate, orderRef: p.orderRef ?? null,
        status: "pending_approval",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "submit_for_eoffice_approval", "transfer", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "transfer", p.id));
  });

  // eOffice loop — record a promotion REQUEST in `pending_approval` rather than
  // mutating the employee master. The eFile is raised against this promotion id
  // (source_ref_type "hr_promotion"); the decision arrives on
  // hrms.promotion.file_decided and is applied by the promotion eoffice-consumer.
  queue.subscribe(COMMANDS.employeePromotionSubmitApproval, async (msg) => {
    const p = msg.payload as {
      id: string; employeeId: string; tenantId: string;
      fromDesigId: string; toDesigId: string; effectiveDate: string;
      orderRef?: string; newBasicMinor?: number;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await lifecycleRepo.insertPromotion(tx, {
        id: p.id, tenantId: p.tenantId, employeeId: p.employeeId,
        fromDesigId: p.fromDesigId, toDesigId: p.toDesigId,
        effectiveDate: p.effectiveDate, orderRef: p.orderRef ?? null,
        newBasicMinor: p.newBasicMinor !== undefined ? BigInt(p.newBasicMinor) : null,
        status: "pending_approval",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "submit_for_eoffice_approval", "promotion", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "promotion", p.id));
  });

  queue.subscribe(COMMANDS.employeeSeparate, async (msg) => {
    const p = msg.payload as {
      employeeId: string; tenantId: string; separationType: string;
      effectiveDate: string; lastWorkingDate?: string; encashmentDays: number; remarks?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const emp = await repo.findByIdTx(tx, p.employeeId, p.tenantId);
      const basicMinor = emp?.basicMinor ?? 0n;

      // Settlement computation (CCS rules):
      //  - EL encashment = (Basic+DA)/30 * min(EL_balance, 300 days)
      //  - DCRG (gratuity) = 1/4 * (Basic+DA) * completed_half_years, capped
      //    at 16.5x emoluments and at Rs 20,00,000. Computed via the pension
      //    engine using last-drawn emoluments (GPF/old-scheme defined benefit).
      const encashmentMinor = elEncashment(basicMinor, DEFAULT_DA_RATE_PCT, p.encashmentDays);

      // H2 — DCRG / retirement gratuity is NOT payable on every separation.
      // Under CCS (Pension) Rules, retirement gratuity requires (a) a qualifying
      // separation cause AND (b) a minimum of 5 years' qualifying service. For
      // resignation / dismissal / removal the gratuity is forfeited (set to 0).
      // Eligible causes: superannuation/retirement, voluntary retirement (VRS),
      // death and invalidation. Forfeited: resignation, dismissal, removal,
      // termination. (Synonyms included to match the separation command enum.)
      const GRATUITY_ELIGIBLE_TYPES = new Set([
        "retirement", "superannuation", "vrs", "voluntary_retirement", "death", "invalidation",
      ]);
      const MIN_QUALIFYING_HALF_YEARS = 10; // 5 years
      let gratuityMinor = 0n;
      if (emp) {
        const sep = (p.separationType ?? "").toLowerCase();
        const qualifies = qualifyingService(emp.dateOfJoining, p.effectiveDate);
        const causeEligible = GRATUITY_ELIGIBLE_TYPES.has(sep);
        const serviceEligible = qualifies.halfYears >= MIN_QUALIFYING_HALF_YEARS;
        if (causeEligible && serviceEligible) {
          const pension = computePension({
            pensionScheme: emp.pensionScheme,
            dateOfJoining: emp.dateOfJoining,
            retirementDate: p.effectiveDate,
            lastBasicMinor: basicMinor,
            daRatePct: DEFAULT_DA_RATE_PCT,
          });
          gratuityMinor = pension.dcrg.payableMinor;
        }
        // else: forfeited / not yet qualified -> gratuity remains 0n.
      }

      await lifecycleRepo.insertSeparation(tx, {
        id: msg.messageId, tenantId: p.tenantId, employeeId: p.employeeId,
        separationType: p.separationType, effectiveDate: p.effectiveDate,
        lastWorkingDate: p.lastWorkingDate ?? null, encashmentDays: p.encashmentDays,
        encashmentMinor, gratuityMinor,
        remarks: p.remarks ?? null, status: "initiated",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await repo.updateEmployee(tx, p.employeeId, { status: "separated", updatedBy: msg.actorId });
      // PAY-PROFILES: the approved pay profile in force on the separation
      // date, so payroll settles F&F on the right basis even when the
      // employee was never paid a slip under it (e.g. a deputed-IN employee
      // separating in their first month). Omitted when there is none.
      const sepProfile = await payProfileAtDateTx(tx, p.tenantId, p.employeeId, p.effectiveDate);
      await enqueue(tx, {
        topic: EVENTS.employeeSeparated, eventType: EVENTS.employeeSeparated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          employeeId: p.employeeId,
          separationType: p.separationType,
          effectiveDate: p.effectiveDate,
          encashmentDays: p.encashmentDays,
          basicMinor: emp?.basicMinor?.toString() ?? "0",
          dateOfJoining: emp?.dateOfJoining ?? p.effectiveDate,
          // payroll-service's integration/consumer.ts uses this to compute
          // the F&F settlement's TDS true-up under the employee's own
          // elected regime instead of guessing "new" for everyone.
          taxRegime: emp?.taxRegime ?? "new",
          ...(sepProfile ? { payProfile: sepProfile } : {}),
        },
      });
      await audit(tx, msg, "separate", "employee", p.employeeId);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "employee", p.employeeId));
    // M1: status change (separated) visible in list
    await cache.invalidateResource(msg.tenantId, "employee");
  });

  queue.subscribe(COMMANDS.employeeUpdate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string;
      fullName?: string;
      mobile?: string | null; email?: string;
      bankAccountNo?: string; bankIfsc?: string | null;
      basicMinor?: string; payStructureId?: string; managerId?: string;
      esicIpNumber?: string; uanNumber?: string | null; pran?: string; gstin?: string; sacCode?: string; agencyRef?: string; napsId?: string;
      // GAP-HR-EMPLOYEES-DETAIL-EDIT-03
      reason?: string;
      // GAP-HR-EMPLOYEES-NEW-01
      serviceGrade?: string; maritalStatus?: string; bloodGroup?: string; shift?: string; costCenterId?: string; workStateCode?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // SEC CRITICAL (status-integrity fix): this generic profile-update path
      // had NO status check at all — a terminated/separated/retired
      // employee's mobile/email/bank-account/IFSC etc. could still be edited
      // by any HR-role actor. Safer default: block the update entirely once
      // an employee has permanently exited (isExitedStatus — terminated,
      // separated, retired), rather than trying to allow-list which fields
      // are "safe" post-exit. There is no separate audited exception path for
      // post-exit corrections in this module today (fnf-route.ts's
      // /fnf-calculate is a pure read-only calculator, not a write path), so
      // this is a hard block, not a partial one.
      const emp = await repo.findByIdTx(tx, p.id, p.tenantId);
      if (!emp) throw new HttpError(404, "NOT_FOUND", `employee ${p.id} not found`);
      if (isExitedStatus(emp.status)) {
        throw new HttpError(
          409,
          "EMPLOYEE_EXITED",
          `employee ${p.id} has status '${emp.status}' and can no longer be updated via this endpoint`,
        );
      }
      // GAP-HR-EMPLOYEES-DETAIL-EDIT-05: race-safety re-check of the route's
      // synchronous managerId pre-check (the manager may have exited, or been
      // re-pointed under this employee, between the 202 and now). A refusal is
      // deterministic, so it is non-retryable rather than burning retries.
      if (p.managerId !== undefined && !isSameEmployeeId(p.managerId, emp.managerId)) {
        try {
          await assertEligibleManager(
            async (eid) => {
              const row = await repo.findByIdTx(tx, eid, p.tenantId);
              return row ? { status: row.status, managerId: row.managerId ?? null } : null;
            },
            p.id,
            p.managerId,
          );
        } catch (err) {
          if (err instanceof HttpError) throw new NonRetryableError(`[${err.code}] ${err.message}`, err);
          throw err;
        }
      }
      const patch: Parameters<typeof repo.updateEmployee>[2] = { updatedBy: msg.actorId };
      const changedFields: string[] = [];
      // UAT b23 name correction. Re-checked here (the route pre-check is only a fast fail): the
      // exited block above already ran, so a separated employee never reaches this point.
      const newName = p.fullName !== undefined && p.fullName !== emp.fullName ? p.fullName : undefined;
      if (newName !== undefined) {
        if (emp.userRef != null && emp.userRef === msg.actorId) throw new NonRetryableError("[SELF_CORRECTION_NOT_ALLOWED] an employee cannot correct their own name");
        if (!p.reason) throw new NonRetryableError("[REASON_REQUIRED] a reason is required to correct a name");
        patch.fullName = newName; changedFields.push("fullName");
      }
      if (p.mobile      !== undefined) { patch.mobile      = p.mobile; changedFields.push("mobile"); }
      if (p.email       !== undefined) { patch.email       = p.email; changedFields.push("email"); }
      if (p.bankAccountNo !== undefined) { patch.bankAccountNo = p.bankAccountNo; changedFields.push("bankAccountNo"); }
      if (p.bankIfsc    !== undefined) { patch.bankIfsc    = p.bankIfsc; changedFields.push("bankIfsc"); }
      if (p.basicMinor  !== undefined) { patch.basicMinor  = BigInt(p.basicMinor); changedFields.push("basicMinor"); }
      if (p.esicIpNumber !== undefined) { patch.esicIpNumber = p.esicIpNumber; changedFields.push("esicIpNumber"); }
      if (p.uanNumber   !== undefined) { patch.uanNumber   = p.uanNumber; patch.uanBidx = uanBlindIndex(msg.tenantId, p.uanNumber); changedFields.push("uanNumber"); }
      if (p.pran        !== undefined) { patch.pran        = p.pran; changedFields.push("pran"); }
      if (p.gstin       !== undefined) { patch.gstin       = p.gstin; changedFields.push("gstin"); }
      if (p.sacCode     !== undefined) { patch.sacCode     = p.sacCode; changedFields.push("sacCode"); }
      if (p.agencyRef   !== undefined) { patch.agencyRef   = p.agencyRef; changedFields.push("agencyRef"); }
      if (p.napsId      !== undefined) { patch.napsId      = p.napsId; changedFields.push("napsId"); }
      if (p.payStructureId !== undefined) { patch.payStructureId = p.payStructureId; changedFields.push("payStructureId"); }
      if (p.managerId    !== undefined) { patch.managerId    = p.managerId; changedFields.push("managerId"); }
      if (p.serviceGrade  !== undefined) { patch.serviceGrade  = p.serviceGrade;  changedFields.push("serviceGrade"); }
      if (p.maritalStatus !== undefined) { patch.maritalStatus = p.maritalStatus; changedFields.push("maritalStatus"); }
      if (p.bloodGroup    !== undefined) { patch.bloodGroup    = p.bloodGroup;    changedFields.push("bloodGroup"); }
      if (p.shift         !== undefined) { patch.shift         = p.shift;         changedFields.push("shift"); }
      if (p.costCenterId  !== undefined) { patch.costCenterId  = p.costCenterId;  changedFields.push("costCenterId"); }
      if (p.workStateCode !== undefined) { patch.workStateCode = p.workStateCode; changedFields.push("workStateCode"); }
      if (patch.basicMinor !== undefined) {
        // Concurrency guard: this generic profile-update path lets an HR
        // admin edit basicMinor directly (PATCH /v1/hrms/employees/:id),
        // which can race the pay-matrix annual increment, the direct
        // promotion route, or the eOffice-approved promotion path — all
        // independent, asynchronous writers of the same field. Read the
        // row's current version fresh, inside this transaction, and use it
        // as an optimistic-concurrency precondition so this write can never
        // silently clobber (or be silently clobbered by) one of those. Every
        // other field on this path keeps the existing blind-overwrite
        // behaviour — only basicMinor needs this. See employee/repo.ts
        // updateEmployeeVersioned.
        const emp = await repo.findVersionForUpdate(tx, p.id, p.tenantId);
        if (!emp) throw new HttpError(404, "NOT_FOUND", `employee ${p.id} not found`);
        await repo.updateEmployeeVersioned(tx, p.id, p.tenantId, emp.version, patch, msg.actorId);
      } else {
        await repo.updateEmployee(tx, p.id, patch);
      }
      await enqueue(tx, {
        topic: EVENTS.employeeUpdated, eventType: EVENTS.employeeUpdated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { employeeId: p.id, tenantId: p.tenantId, changedFields },
      });
      // GAP-HR-EMPLOYEES-DETAIL-EDIT-03: the audit trail for this route used
      // to carry only {service,action,resourceType,resourceId,outcome} -- no
      // record of WHAT changed, let alone the old/new values, for a route
      // that can move salary bank details. changedFields was already
      // computed above (for the domain event) but never reached the audit
      // payload. Sensitive fields (bank/UAN/ESIC/PRAN) get masked old->new
      // (last 4 digits only, via the same maskValue used on every read path
      // -- the full number is never written to the audit log; the IFSC is the
      // exception, a public branch code stored in full); non-sensitive
      // changed fields (mobile/email/managerId/...) are named but not
      // valued, since audit readers don't need the old value for those and
      // this keeps the payload small. `reason` is routes.ts-enforced
      // whenever a sensitive field is present, so it's always here when it
      // matters and simply omitted otherwise.
      const sensitiveOldNew: Record<string, { old: string | undefined; new: string | undefined }> = {};
      if (p.bankAccountNo !== undefined) sensitiveOldNew.bankAccountNo = { old: maskValue(emp.bankAccountNo ?? undefined), new: maskValue(p.bankAccountNo) };
      // Owner decision 3 (2026-10-14): an IFSC is a public branch code -- stored in full
      // in the audit diff (the account number above stays masked).
      if (p.bankIfsc !== undefined) sensitiveOldNew.bankIfsc = { old: emp.bankIfsc ?? undefined, new: p.bankIfsc ?? undefined };
      if (p.uanNumber !== undefined) sensitiveOldNew.uanNumber = { old: maskValue(emp.uanNumber ?? undefined), new: maskValue(p.uanNumber ?? undefined) };
      if (p.esicIpNumber !== undefined) sensitiveOldNew.esicIpNumber = { old: maskValue(emp.esicIpNumber ?? undefined), new: maskValue(p.esicIpNumber) };
      if (p.pran !== undefined) sensitiveOldNew.pran = { old: maskValue(emp.pran ?? undefined), new: maskValue(p.pran) };
      if (newName !== undefined) {
        // Denormalised copies: LIVE credentials / working lists follow the corrected name in the
        // same transaction -- non-revoked ID cards and the due lists from today on. Historical
        // artefacts keep the name they were issued/generated with: seniority-list snapshots,
        // past due-list runs, payslips and the payroll register. Visiting cards read the
        // employee master unless the holder set a display-name override.
        await tx.execute(sql`UPDATE hrms.id_cards SET holder_name = ${newName}, updated_at = NOW()
          WHERE tenant_id = ${p.tenantId} AND employee_id = ${p.id} AND status IN ('draft', 'active', 'suspended')`);
        await tx.execute(sql`UPDATE scheduler.hrms_due_list SET full_name = ${newName}
          WHERE tenant_id = ${p.tenantId} AND employee_id = ${p.id} AND run_date >= CURRENT_DATE`);
        await audit(tx, msg, "correct_name", "employee", p.id, {
          reason: p.reason, oldValue: emp.fullName, newValue: newName, employeeNo: emp.employeeNo,
        });
      }
      await audit(tx, msg, "update", "employee", p.id, {
        changedFields,
        ...(p.reason ? { reason: p.reason } : {}),
        ...(Object.keys(sensitiveOldNew).length > 0 ? { sensitiveOldNew } : {}),
      });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "employee", p.id));
    // M1: any field change may affect list display (name, email, status-derived fields)
    await cache.invalidateResource(msg.tenantId, "employee");
  });
}

async function audit(
  tx: any, msg: any, action: string, resourceType: string, resourceId: string,
  // GAP-HR-EMPLOYEES-DETAIL-EDIT-03: optional so every pre-existing caller
  // (which passed exactly 5 args) keeps compiling and behaving identically.
  extra?: Record<string, unknown>,
): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT, eventType: AUDIT,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "hrms", action, resourceType, resourceId, outcome: "success", ...extra },
  });
}
