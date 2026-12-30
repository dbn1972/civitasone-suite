import { randomUUID } from "node:crypto";
import { NonRetryableError, type Queue } from "@civitasone/queue";
import { pino } from "pino";
import { SAFE_LOG_SERIALIZERS } from "../../shared/safe-error-log.js";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import { hrmsAttendance, hrmsOvertimeRequests, hrmsWfhRequests, hrmsShiftChangeRequests, hrmsAttendanceRegularisations, hrmsShifts } from "./schema.js";
import * as repo from "./repo.js";
import { resolveEmployeeForActor } from "../employee/actor-link.js";

const log = pino({ name: "hrms-f3-attendance", serializers: SAFE_LOG_SERIALIZERS });

/**
 * F3 leftover fix (batch 2, resweep). routes.ts published five writes
 * (`attendance_routes__0..4`) with no consumer registered at all — the F3
 * code-gen sweep that produced the other hrms consumers never reached this
 * module, so every regularisation approve/reject and overtime create/approve/
 * reject silently no-op'd after the route replied 202.
 *
 * `attendance_routes__0`/`__1` (regularisation approve/reject) restore the
 * atomic `WHERE status='pending'` guarded update + domain-event enqueue +
 * cache invalidation that used to run synchronously in routes.ts
 * (`repo.updateRegularisationStatus`, `EVENTS.regularisationApproved` /
 * `regularisationRejected`, `cache.listKey(tenantId, "attendance_reg",
 * "list:100")`). The route now performs the same existence + status='pending'
 * check itself before publishing (see routes.ts), so reaching this consumer
 * with a stale/already-decided regularisation is only possible under a race;
 * that case is logged and skipped rather than thrown, matching the
 * established leftover-consumer convention for benign races.
 *
 * Bug fix: `attendance_routes__0` (approve) used to stop at flipping this
 * request's own status — it never actually applied the correction to
 * hrms_attendance, so an approved regularisation left the employee's
 * attendance record for that date completely unchanged (e.g. still
 * "absent"). It now also upserts hrms_attendance with the regularisation's
 * requestedStatus. No consumer anywhere subscribes to the
 * EVENTS.regularisationApproved event this case already enqueues (confirmed
 * by inspection — grep the whole hrms-service tree for it), so that event
 * was never actually closing this loop either.
 *
 * `attendance_routes__2` (create overtime request) restores the plain insert
 * that used to run synchronously; the route now generates the id upfront so
 * it can reply 202 with it.
 *
 * `attendance_routes__3`/`__4` (overtime approve/reject) restore the
 * conditional update; the route now pre-checks existence AND status itself
 * (status-integrity fix — see routes.ts and repo.updateOvertimeStatus), so a
 * missing-or-already-decided row here (again, only a race) is logged and
 * skipped rather than thrown.
 *
 * WAVE-4 gap closure: `attendance_routes__5`/`__6`/`__7` (WFH create/approve/
 * reject) and `__8`/`__9`/`__10` (shift-change create/approve/reject) follow
 * the exact same shape as `__2`/`__3`/`__4` above (plain insert on create;
 * conditional update on approve/reject). Like `__3`/`__4` after the status-
 * integrity fix above, the approve/reject updates here carry a
 * `status = 'pending'` guard in their WHERE clause -- routes.ts already
 * re-checks status==='pending' synchronously before publishing, so this is
 * defense in depth against the same race the regularisation consumer above
 * guards against with its own WHERE clause; a guard miss here is therefore
 * only ever a race and is logged and skipped, same convention as every other
 * case in this file.
 */
/**
 * Maker != checker, re-asserted where the decision is applied (the route also
 * checks, but a request can be published by anything that reaches the queue):
 * inside the transaction, refuse when the request's owner is the deciding
 * actor's own employee record.
 */
async function refuseOwnRegularisation(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0], tenantId: string, regId: string, deciderEmployeeId: string | null,
): Promise<void> {
  if (!deciderEmployeeId) return;
  const rows = await tx.select({ employeeId: hrmsAttendanceRegularisations.employeeId }).from(hrmsAttendanceRegularisations)
    .where(and(eq(hrmsAttendanceRegularisations.tenantId, tenantId), eq(hrmsAttendanceRegularisations.id, regId))).limit(1);
  if (rows[0]?.employeeId === deciderEmployeeId) {
    throw new NonRetryableError("SELF_APPROVAL_FORBIDDEN: a regularisation request cannot be decided by the employee it is for");
  }
}

export function registerF3_attendance_Consumers(queue: Queue): void {
  queue.subscribe(COMMANDS.f3RouteWrite, async (msg) => {
    const p = msg.payload as Record<string, any>;
    const op = String(p.op ?? "");
    const ops = new Set([
      "attendance_routes__0",
      "attendance_routes__1",
      "attendance_routes__2",
      "attendance_routes__3",
      "attendance_routes__4",
      "attendance_routes__5",
      "attendance_routes__6",
      "attendance_routes__7",
      "attendance_routes__8",
      "attendance_routes__9",
      "attendance_routes__10",
      "attendance_shifts__create",
      "attendance_shifts__update",
    ]);
    if (!ops.has(op)) return;
    const body = p.body ?? {};
    const params = p.params ?? {};
    const id = (p.id as string) || (params.id as string);
    // approved_by on hrms_wfh_requests / hrms_shift_change_requests REFERENCES
    // employee.hrms_employees(id) (migration 0107_wfh_shift_tables.sql), but
    // msg.actorId is the approver's JWT subject (login id), a separate id
    // space linked only via hrms_employees.user_ref (#1649). Writing the raw
    // actorId there violated the FK whenever the two differ, which is always
    // in a real deployment: the consumer threw, the approve was silently
    // dropped and the request stayed 'pending' even though the route had
    // answered 202. Resolve the approver's linked employee row the same way
    // apar/f3-consumer.ts does. An approver with no linked row (e.g. an HR
    // admin who is not on the employee roll) records approved_by = NULL; the
    // actor is still captured in updated_by.
    const approverEmployeeId = op === "attendance_routes__0" || op === "attendance_routes__1" || op === "attendance_routes__6" || op === "attendance_routes__9"
      ? (await resolveEmployeeForActor(p.tenantId, msg.actorId))?.id ?? null
      : null;
    let invalidateRegList = false;
    // Approving a regularisation upserts hrms_attendance, so the cached tenant-wide list is stale too (CLOS3-S5-19).
    let invalidateAttendanceList = false;
    let empMonthKey: string | null = null;
    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        switch (op) {
          case "attendance_shifts__create": {
            await tx.insert(hrmsShifts).values({
              id, tenantId: p.tenantId, name: String(body.name).trim(),
              startTime: body.startTime, endTime: body.endTime, graceMins: body.graceMins ?? 0,
              createdBy: msg.actorId, updatedBy: msg.actorId,
            });
            await enqueue(tx, {
              topic: "audit.event.record", eventType: "audit.event.record",
              tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: {
                service: "hrms", action: "create", resourceType: "shift", resourceId: id, outcome: "success",
                metadata: { name: body.name, startTime: body.startTime, endTime: body.endTime, graceMins: body.graceMins ?? 0 },
              },
            });
            break;
          }
          case "attendance_shifts__update": {
            const before = (await tx.select().from(hrmsShifts)
              .where(and(eq(hrmsShifts.id, id), eq(hrmsShifts.tenantId, p.tenantId))).limit(1))[0];
            if (!before) {
              log.warn({ op, id, messageId: msg.messageId }, "shift missing before async update");
              return;
            }
            const patch: Record<string, unknown> = {};
            if (body.name !== undefined) patch.name = String(body.name).trim();
            if (body.startTime !== undefined) patch.startTime = body.startTime;
            if (body.endTime !== undefined) patch.endTime = body.endTime;
            if (body.graceMins !== undefined) patch.graceMins = body.graceMins;
            await tx.update(hrmsShifts)
              .set({ ...patch, updatedBy: msg.actorId, updatedAt: new Date(), version: sql`${hrmsShifts.version} + 1` })
              .where(and(eq(hrmsShifts.id, id), eq(hrmsShifts.tenantId, p.tenantId)));
            await enqueue(tx, {
              topic: "audit.event.record", eventType: "audit.event.record",
              tenantId: p.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: {
                service: "hrms", action: "update", resourceType: "shift", resourceId: id, outcome: "success",
                metadata: {
                  before: { name: before.name, startTime: before.startTime, endTime: before.endTime, graceMins: before.graceMins },
                  after: patch,
                },
              },
            });
            break;
          }
          case "attendance_routes__0": {
            const regId = (params.id as string) || id;
            await refuseOwnRegularisation(tx, p.tenantId, regId, approverEmployeeId);
            const updated = await repo.updateRegularisationStatus(tx, p.tenantId, regId, "approved", msg.actorId, body.reason);
            if (!updated) {
              log.warn({ op, regId, messageId: msg.messageId }, "regularisation already decided or missing before async approve");
              return;
            }
            // Bug fix: approving a regularisation previously only flipped
            // this request's own status — it never touched hrms_attendance,
            // so the employee's attendance record for the date kept
            // whatever it was before (e.g. still "absent") regardless of
            // what correction was approved. upsertAttendance both corrects
            // an existing row and creates one if none existed yet for the
            // date (e.g. the employee never punched in at all, which is
            // itself a common reason to file a regularisation — so this
            // deliberately does NOT require a pre-existing attendance row).
            // HR-D3: capture the status being replaced so payroll can reverse
            // exactly the LOP that status contributed (null = no row existed).
            const priorRows = await tx.select({ status: hrmsAttendance.status }).from(hrmsAttendance)
              .where(and(
                eq(hrmsAttendance.tenantId, p.tenantId),
                eq(hrmsAttendance.employeeId, updated.employeeId),
                eq(hrmsAttendance.attendanceDate, updated.date),
              )).limit(1);
            const previousStatus = priorRows[0]?.status ?? null;
            await repo.upsertAttendance(tx, {
              id: randomUUID(),
              tenantId: p.tenantId,
              employeeId: updated.employeeId,
              attendanceDate: updated.date,
              status: updated.requestedStatus,
              source: "regularisation",
              createdBy: msg.actorId,
              updatedBy: msg.actorId,
            });
            await enqueue(tx, {
              topic: EVENTS.regularisationApproved,
              eventType: EVENTS.regularisationApproved,
              tenantId: p.tenantId,
              actorId: msg.actorId,
              correlationId: msg.correlationId,
              payload: {
                regularisationId: regId,
                employeeId: updated.employeeId,
                actorId: msg.actorId,
                attendanceDate: updated.date,
                requestedStatus: updated.requestedStatus,
                previousStatus,
                outcome: "approved",
                timestamp: new Date().toISOString(),
              },
            });
            invalidateRegList = true;
            invalidateAttendanceList = true;
            // getAttendanceByEmpAndMonth reads a per-employee-month key that
            // the "attendance" resource sweep does not cover; invalidated after commit.
            empMonthKey = `${updated.employeeId}:${String(updated.date).slice(0, 7)}`;
            break;
          }
          case "attendance_routes__1": {
            const regId = (params.id as string) || id;
            await refuseOwnRegularisation(tx, p.tenantId, regId, approverEmployeeId);
            const updated = await repo.updateRegularisationStatus(tx, p.tenantId, regId, "rejected", msg.actorId, body.reason);
            if (!updated) {
              log.warn({ op, regId, messageId: msg.messageId }, "regularisation already decided or missing before async reject");
              return;
            }
            await enqueue(tx, {
              topic: EVENTS.regularisationRejected,
              eventType: EVENTS.regularisationRejected,
              tenantId: p.tenantId,
              actorId: msg.actorId,
              correlationId: msg.correlationId,
              payload: {
                regularisationId: regId,
                employeeId: updated.employeeId,
                actorId: msg.actorId,
                attendanceDate: updated.date,
                outcome: "rejected",
                timestamp: new Date().toISOString(),
              },
            });
            invalidateRegList = true;
            break;
          }
          case "attendance_routes__2": {
            await tx.insert(hrmsOvertimeRequests).values({
              id, tenantId: p.tenantId, employeeId: body.employeeId,
              requestDate: body.requestDate, hoursRequested: String(body.hoursRequested),
              reason: body.reason ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
            });
            break;
          }
          case "attendance_routes__3": {
            const otId = (params.id as string) || id;
            // Status-guard fix: this used to be a blind UPDATE keyed only on
            // id+tenantId, so an already-decided request (approved or
            // rejected) could be silently re-approved with no error --
            // illegal state reversal. repo.updateOvertimeStatus adds the
            // same WHERE status='pending' guard used by
            // updateRegularisationStatus above; the route now also
            // pre-checks status itself (see routes.ts), so a null result
            // here is only reachable under a race and is logged and skipped
            // rather than thrown, matching that established convention.
            const updated = await repo.updateOvertimeStatus(tx, p.tenantId, otId, "approved", msg.actorId);
            if (!updated) {
              log.warn({ op, otId, messageId: msg.messageId }, "overtime request missing or already decided before async approve");
            }
            break;
          }
          case "attendance_routes__4": {
            const otId = (params.id as string) || id;
            // Status-guard fix — same reasoning as attendance_routes__3 above.
            const updated = await repo.updateOvertimeStatus(tx, p.tenantId, otId, "rejected", msg.actorId, body.reason ?? null);
            if (!updated) {
              log.warn({ op, otId, messageId: msg.messageId }, "overtime request missing or already decided before async reject");
            }
            break;
          }
          case "attendance_routes__5": {
            await tx.insert(hrmsWfhRequests).values({
              id, tenantId: p.tenantId, employeeId: body.employeeId,
              fromDate: body.fromDate, toDate: body.toDate,
              reason: body.reason ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
            });
            break;
          }
          case "attendance_routes__6": {
            const reqId = (params.id as string) || id;
            // status='pending' guard: routes.ts already re-checks this
            // synchronously before publishing, so a miss here is only ever a
            // race (concurrent decide) -- log and skip, same convention as
            // the regularisation cases above, not overtime's unguarded
            // update.
            const [updated] = await tx.update(hrmsWfhRequests)
              .set({ status: "approved", approvedBy: approverEmployeeId, approvedAt: new Date(),
                     updatedBy: msg.actorId, updatedAt: new Date() })
              .where(and(
                eq(hrmsWfhRequests.id, reqId), eq(hrmsWfhRequests.tenantId, p.tenantId),
                eq(hrmsWfhRequests.status, "pending"),
              ))
              .returning({ id: hrmsWfhRequests.id });
            if (!updated) {
              log.warn({ op, reqId, messageId: msg.messageId }, "WFH request already decided or missing before async approve");
            }
            break;
          }
          case "attendance_routes__7": {
            const reqId = (params.id as string) || id;
            const [updated] = await tx.update(hrmsWfhRequests)
              .set({ status: "rejected", rejectionReason: body.reason ?? null,
                     updatedBy: msg.actorId, updatedAt: new Date() })
              .where(and(
                eq(hrmsWfhRequests.id, reqId), eq(hrmsWfhRequests.tenantId, p.tenantId),
                eq(hrmsWfhRequests.status, "pending"),
              ))
              .returning({ id: hrmsWfhRequests.id });
            if (!updated) {
              log.warn({ op, reqId, messageId: msg.messageId }, "WFH request already decided or missing before async reject");
            }
            break;
          }
          case "attendance_routes__8": {
            await tx.insert(hrmsShiftChangeRequests).values({
              id, tenantId: p.tenantId, employeeId: body.employeeId,
              currentShift: body.currentShift, requestedShift: body.requestedShift,
              effectiveDate: body.effectiveDate,
              reason: body.reason ?? null, createdBy: msg.actorId, updatedBy: msg.actorId,
            });
            break;
          }
          case "attendance_routes__9": {
            const reqId = (params.id as string) || id;
            const [updated] = await tx.update(hrmsShiftChangeRequests)
              .set({ status: "approved", approvedBy: approverEmployeeId, approvedAt: new Date(),
                     updatedBy: msg.actorId, updatedAt: new Date() })
              .where(and(
                eq(hrmsShiftChangeRequests.id, reqId), eq(hrmsShiftChangeRequests.tenantId, p.tenantId),
                eq(hrmsShiftChangeRequests.status, "pending"),
              ))
              .returning({ id: hrmsShiftChangeRequests.id });
            if (!updated) {
              log.warn({ op, reqId, messageId: msg.messageId }, "shift-change request already decided or missing before async approve");
            }
            break;
          }
          case "attendance_routes__10": {
            const reqId = (params.id as string) || id;
            const [updated] = await tx.update(hrmsShiftChangeRequests)
              .set({ status: "rejected", rejectionReason: body.reason ?? null,
                     updatedBy: msg.actorId, updatedAt: new Date() })
              .where(and(
                eq(hrmsShiftChangeRequests.id, reqId), eq(hrmsShiftChangeRequests.tenantId, p.tenantId),
                eq(hrmsShiftChangeRequests.status, "pending"),
              ))
              .returning({ id: hrmsShiftChangeRequests.id });
            if (!updated) {
              log.warn({ op, reqId, messageId: msg.messageId }, "shift-change request already decided or missing before async reject");
            }
            break;
          }
        }
      });
      if (invalidateRegList) {
        await cache.invalidate(cache.listKey(p.tenantId, "attendance_reg", "list:100"));
      }
      if (invalidateAttendanceList) {
        await cache.invalidateResource(p.tenantId, "attendance");
      }
      if (empMonthKey) {
        await cache.invalidate(cache.makeKey(p.tenantId, "attendance_emp_month", empMonthKey));
      }
    } catch (err) {
      log.error({ err, op, messageId: msg.messageId }, "f3RouteWrite failed");
      throw err;
    }
  });
}
