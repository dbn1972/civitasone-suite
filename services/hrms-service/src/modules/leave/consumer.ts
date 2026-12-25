import type { Queue } from "@civitasone/queue";
import { randomUUID } from "node:crypto";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { closeWorkflowForRef } from "../../shared/workflow-close.js";
import { and, eq } from "drizzle-orm";
import { COMMANDS, EVENTS } from "../../topics.js";
import { hrmsLeaveApps, hrmsLeaveAllocs } from "./schema.js";
import * as repo from "./repo.js";
import { assertSufficientLeaveBalance, assertLeaveAppStatusTransition, effectiveBalanceDays, exactAppliedDays, blockingOverlaps, DomainError, type LeaveDayPart } from "./domain.js";
import { resolveAccumulationCap } from "./rules-engine.js";
import { markLeaveDaysOnAttendance } from "../attendance/leave-sync.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { pino } from "pino";
import { SAFE_LOG_SERIALIZERS } from "../../shared/safe-error-log.js";
import { registerCompOffConsumers } from "./comp-off-consumer.js";
import { registerLeaveTypeAdminConsumers } from "./type-admin-consumer.js";

const log = pino({ name: "hrms-leave-consumer", serializers: SAFE_LOG_SERIALIZERS });

const AUDIT = "audit.event.record";
const WORKFLOW_CREATE = "workflow.instance.create";
// Emitted by workflow-service's instances consumer when a requested
// definitionCode has no active workflow.definitions row for the tenant
// (its own "R13" fail-closed path: it persists a `rejected` *workflow
// instance*, records history, and emits this -- but never touches the
// domain row that asked for routing in the first place). Subscribed to
// below so a leave application whose routing silently failed doesn't sit
// on a bare "pending" status forever with nothing telling anyone.
const WORKFLOW_INSTANCE_REJECTED = "workflow.instance.rejected";
const LEAVE_WORKFLOW_NAME = "Leave Approval Workflow";

export function registerLeaveConsumers(rawQueue: Queue): void {
  const queue = tenantScoped(rawQueue);
  registerCompOffConsumers(rawQueue);
  registerLeaveTypeAdminConsumers(rawQueue);
  queue.subscribe(COMMANDS.leaveTypeCreate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; code: string; name: string; maxDays: number;
      isEncashable: boolean; carryForward: boolean; lopFractionBps: number;
      systemCode?: string | null; category?: string | null; genderRestriction?: string | null; description?: string | null;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertLeaveType(tx, {
        id: p.id, tenantId: p.tenantId, code: p.code, name: p.name,
        maxDays: p.maxDays, isEncashable: p.isEncashable, carryForward: p.carryForward,
        // HIGH fix (LOP-ignores-leave-type bug): persist the classification
        // validators.ts's createLeaveTypeBody now requires (defaulted to
        // 10000/fully-unpaid when the caller omits it) -- see schema.ts's
        // doc comment on this column.
        lopFractionBps: p.lopFractionBps,
        systemCode: p.systemCode ?? null, category: p.category ?? null,
        genderRestriction: p.genderRestriction ?? null, description: p.description ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "create", "leave_type", p.id);
    });
  });

  queue.subscribe(COMMANDS.leaveAllocate, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; leaveTypeId: string; fy: string; totalDays: number; balanceDays: number;
      // GAP-HR-LEAVE-ALLOCATE-01/03
      reason?: string; exceededTypeMax?: boolean;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // DOM-009: the EL (and any carry-forward-eligible) accumulation cap
      // used to only ever produce a WARNING at apply-time, while this — the
      // one place a balance is actually credited — let totalDays/balanceDays
      // grow past it unchecked. Resolve the tenant's admin-configured cap
      // (falling back to the platform default catalog, e.g. EL's 300-day
      // cap) and, if this allocation would exceed it, actually cap the
      // credited amount and record the excess as a lapse.
      const capInputs = await repo.findAccumulationCapInputsTx(tx, p.tenantId, p.employeeId, p.leaveTypeId);
      const cap = resolveAccumulationCap(capInputs.policyRow, capInputs.leaveCode);
      let totalDays = p.totalDays;
      let balanceDays = p.balanceDays;
      let lapsedDays = 0;
      if (cap.carryForward && cap.maxAccumulation > 0 && totalDays > cap.maxAccumulation) {
        lapsedDays = totalDays - cap.maxAccumulation;
        totalDays = cap.maxAccumulation;
        balanceDays = Math.min(balanceDays, cap.maxAccumulation);
      }
      await repo.insertLeaveAlloc(tx, {
        id: p.id, tenantId: p.tenantId, employeeId: p.employeeId,
        leaveTypeId: p.leaveTypeId, fy: p.fy, totalDays, balanceDays,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // GAP-HR-LEAVE-ALLOCATE-01/03: the audit event carries who it was for, how
      // much, the stated reason and whether it overrode the type's maximum.
      await enqueue(tx, {
        topic: AUDIT, eventType: AUDIT,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "hrms", action: "allocate", resourceType: "leave_alloc", resourceId: p.id, outcome: "success",
          metadata: {
            employeeId: p.employeeId, leaveTypeId: p.leaveTypeId, fy: p.fy,
            totalDays, reason: p.reason ?? null, exceededTypeMax: p.exceededTypeMax ?? false,
          },
        },
      });
      if (lapsedDays > 0) {
        await enqueue(tx, {
          topic: AUDIT, eventType: AUDIT,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "hrms", action: "lapse", resourceType: "leave_alloc", resourceId: p.id, outcome: "success",
            metadata: {
              employeeId: p.employeeId, leaveTypeId: p.leaveTypeId, fy: p.fy,
              requestedTotalDays: p.totalDays, cappedTotalDays: totalDays,
              maxAccumulation: cap.maxAccumulation, lapsedDays,
            },
          },
        });
      }
    });
  });

  // GAP-HR-LEAVE-APPLY-05: upsert the tenant's half-day / short-leave switch.
  // Idempotent (markProcessed) + audited in the same transaction.
  queue.subscribe(COMMANDS.leaveTenantConfigSet, async (msg) => {
    const p = msg.payload as { tenantId: string; halfDayEnabled: boolean; shortLeaveEnabled: boolean };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.upsertLeaveTenantConfig(tx, p.tenantId, { halfDayEnabled: p.halfDayEnabled, shortLeaveEnabled: p.shortLeaveEnabled }, msg.actorId);
      await enqueue(tx, {
        topic: AUDIT, eventType: AUDIT,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "hrms", action: "update", resourceType: "leave_tenant_config", resourceId: p.tenantId, outcome: "success",
          metadata: { halfDayEnabled: p.halfDayEnabled, shortLeaveEnabled: p.shortLeaveEnabled },
        },
      });
    });
  });

  queue.subscribe(COMMANDS.leaveApply, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; employeeId: string; leaveTypeId: string;
      allocId: string; fromDate: string; toDate: string; daysApplied: number; reason?: string;
      dayPart?: LeaveDayPart;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      // The route's overlap pre-check can race (two submits in flight). Serialise
      // this employee's applications and re-check inside the transaction; a clash
      // is recorded as a FAILED audit event and nothing is inserted. The only
      // pair that may share a date is first_half + second_half (blockingOverlaps).
      await repo.lockEmployeeLeave(tx, p.tenantId, p.employeeId);
      const clashes = blockingOverlaps(
        await repo.findOverlappingLeaveAppsTx(tx, p.tenantId, p.employeeId, p.fromDate, p.toDate),
        { fromDate: p.fromDate, toDate: p.toDate, dayPart: p.dayPart ?? "full" },
      );
      if (clashes.length > 0) {
        await enqueue(tx, {
          topic: AUDIT, eventType: AUDIT,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "hrms", action: "apply", resourceType: "leave_app", resourceId: p.id, outcome: "failure",
            metadata: { reason: "LEAVE_OVERLAP", clashesWith: clashes[0]!.id },
          },
        });
        // UAT b23 P2: a raced duplicate used to vanish after the 202; tell the applicant, same
        // shape as the INSUFFICIENT_LEAVE_BALANCE notice below.
        await enqueue(tx, {
          topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: buildNotificationPayload({
            eventType: "hrms.leave.apply_failed",
            recipient: p.employeeId,
            recipientId: p.employeeId,
            variables: { leaveAppId: p.id, reason: "LEAVE_OVERLAP", fromDate: p.fromDate, toDate: p.toDate },
          }),
        });
        return;
      }
      const alloc = await repo.findAllocByIdTx(tx, p.allocId);
      if (!alloc) throw new Error(`leave alloc ${p.allocId} not found`);
      if (alloc.status === "ended") {
        // S8-G3: the allocation was ended between the 202 and now. Record it as a refused application
        // (committed, not retried) rather than debiting an ended allocation.
        await enqueue(tx, {
          topic: AUDIT, eventType: AUDIT,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: { service: "hrms", action: "apply", resourceType: "leave_app", resourceId: p.id, outcome: "failure",
            metadata: { reason: "ALLOCATION_ENDED", allocId: p.allocId, employeeId: p.employeeId, leaveTypeId: p.leaveTypeId } },
        });
        await enqueue(tx, {
          topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: buildNotificationPayload({
            eventType: "hrms.leave.apply_failed", recipient: p.employeeId, recipientId: p.employeeId,
            variables: { leaveAppId: p.id, reason: "ALLOCATION_ENDED", fromDate: p.fromDate, toDate: p.toDate },
          }),
        });
        return;
      }
      try {
        assertSufficientLeaveBalance({ totalDays: alloc.totalDays, balanceDays: effectiveBalanceDays(alloc) }, p.daysApplied);
      } catch (err) {
        if (!(err instanceof DomainError) || err.code !== "INSUFFICIENT_LEAVE_BALANCE") throw err;
        // GAP-HR-LEAVE-APPLY-04: the API route now rejects an over-balance
        // request synchronously (422), so this only fires when the balance
        // dropped between the 202 and this consumer (a concurrent approval or
        // an HR adjustment). It used to THROW inside the transaction -- a
        // silent async failure the applicant never heard about, and a
        // message that retried to the DLQ. Record it as a FAILED audit event
        // and tell the applicant (same shape as the overlap clash above and
        // the routing_failed notice below), then commit nothing else.
        const balanceDays = effectiveBalanceDays(alloc);
        await enqueue(tx, {
          topic: AUDIT, eventType: AUDIT,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: {
            service: "hrms", action: "apply", resourceType: "leave_app", resourceId: p.id, outcome: "failure",
            metadata: {
              reason: "INSUFFICIENT_LEAVE_BALANCE", allocId: p.allocId,
              requestedDays: p.daysApplied, balanceDays, fromDate: p.fromDate, toDate: p.toDate,
            },
          },
        });
        // No dedicated template is registered for this event type; it falls
        // back to the system default exactly like "hrms.leave.routing_failed".
        await enqueue(tx, {
          topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: buildNotificationPayload({
            eventType: "hrms.leave.apply_failed",
            recipient: p.employeeId,
            recipientId: p.employeeId,
            variables: {
              leaveAppId: p.id, reason: "INSUFFICIENT_LEAVE_BALANCE",
              fromDate: p.fromDate, toDate: p.toDate,
              requestedDays: String(p.daysApplied), balanceDays: String(balanceDays),
            },
          }),
        });
        return;
      }
      // GAP-HR-LEAVE-APPLY-05: a fractional request keeps a whole-day CEIL
      // shadow in days_applied and the exact 0.5-unit figure in the new
      // numeric column; whole-day rows leave the new column NULL (unchanged).
      const fractional = !Number.isInteger(p.daysApplied);
      await repo.insertLeaveApp(tx, {
        id: p.id, tenantId: p.tenantId, employeeId: p.employeeId,
        leaveTypeId: p.leaveTypeId, allocId: p.allocId,
        fromDate: p.fromDate, toDate: p.toDate,
        daysApplied: Math.ceil(p.daysApplied),
        daysAppliedExact: fractional ? p.daysApplied.toFixed(1) : null,
        dayPart: p.dayPart ?? "full",
        reason: p.reason ?? null, status: "pending",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.leaveApplied, eventType: EVENTS.leaveApplied,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { leaveAppId: p.id, employeeId: p.employeeId, fromDate: p.fromDate, toDate: p.toDate },
      });
      const wfId = randomUUID();
      await enqueue(tx, {
        topic: WORKFLOW_CREATE, eventType: WORKFLOW_CREATE,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          id: wfId,
          tenantId: msg.tenantId,
          name: `${LEAVE_WORKFLOW_NAME} — ${p.id.slice(0, 8)}`,
          status: "active",
          definitionCode: "leave_approval",
          initialTaskName: "Reporting Officer Approval",
          version: 1,
          refType: "leave_app",
          refId: p.id,
        },
      });
      await audit(tx, msg, "apply", "leave_app", p.id);
    });
    // GAP-HR-LEAVE-HISTORY-01: getLeaveApplicationsByEmp now caches per
    // (employeeId, limit, offset) via listOrLoad instead of one blob per
    // employee via getOrLoad -- a single-key invalidate() targeting the old
    // makeKey() shape no longer matches any of these entries.
    // invalidateResource clears every cached page for this resource+tenant.
    await cache.invalidateResource(msg.tenantId, "leave_apps_emp");
    // CLOS3-S5-18: the HR/manager leave-requests list + status tiles read this resource.
    await cache.invalidateResource(msg.tenantId, "leave_request_detail");
  });

  // See WORKFLOW_INSTANCE_REJECTED's own comment above. Guarded to
  // refType === "leave_app": this exact event/topic also fires for every
  // OTHER domain that asks workflow-service to route something (finance/
  // procurement/file_noting/grant_disbursement/recruitment/contracts all
  // publish their own workflow.instance.create), and this handler only
  // knows how to react to leave applications.
  queue.subscribe(WORKFLOW_INSTANCE_REJECTED, async (msg) => {
    const p = msg.payload as {
      instanceId?: string; reason?: string; definitionCode?: string; refType?: string; refId?: string;
    };
    const refId = p.refId;
    if (p.refType !== "leave_app" || !refId) return;
    let notifyEmployeeId = "";
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findLeaveAppByIdTx(tx, refId, msg.tenantId);
      // Only a still-`pending` application can become routing_failed (see
      // domain.ts's transition map). If HR somehow already actioned it
      // through a different path, or this is a stale/replayed event
      // arriving after the fact, leave the real status alone rather than
      // clobbering a legitimate decision with a stale rejection signal.
      if (!app || app.status !== "pending") return;
      await repo.updateLeaveApp(tx, refId, { status: "routing_failed", updatedBy: msg.actorId });
      notifyEmployeeId = app.employeeId;
      await enqueue(tx, {
        topic: AUDIT, eventType: AUDIT,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "hrms", action: "routing_failed", resourceType: "leave_app", resourceId: refId,
          outcome: "failure",
          metadata: {
            reason: p.reason ?? "unknown", definitionCode: p.definitionCode ?? null,
            workflowInstanceId: p.instanceId ?? null,
          },
        },
      });
      // Proactively tell the applicant -- their own Leave History honestly
      // shows "routing_failed" once this transaction commits (see
      // queries.ts's mapLeaveStatus and the web leave/history page), but a
      // notification means they don't have to go looking for it. Falls
      // back to the system default template like the sibling
      // "hrms.leave.rejected" notification above already does -- no
      // dedicated template is registered for this event type either.
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: "hrms.leave.routing_failed",
          recipient: app.employeeId,
          recipientId: app.employeeId,
          variables: { leaveAppId: refId },
        }),
      });
    });
    if (notifyEmployeeId) {
      await cache.invalidate(cache.makeKey(msg.tenantId, "leave_app", refId));
      // See the leaveApply handler's own comment above on why this is
      // invalidateResource, not invalidate(makeKey(...)).
      await cache.invalidateResource(msg.tenantId, "leave_apps_emp");
      await cache.invalidateResource(msg.tenantId, "leave_request_detail");
    }
  });

  queue.subscribe(COMMANDS.leaveApprove, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; approvedBy: string };
    let employeeId = "";
    let fromDate = "";
    let toDate = "";
    try {
      await db.transaction(async (tx) => {
        if (!(await markProcessed(tx, msg.messageId))) return;
        const app = await repo.findLeaveAppByIdTx(tx, p.id, p.tenantId);
        if (!app) throw new Error(`leave app ${p.id} not found`);
        assertLeaveAppStatusTransition(app.status, "approved");
        employeeId = app.employeeId;
        fromDate = app.fromDate;
        toDate = app.toDate;
        // UAT 05-leave D1: re-enforce the balance check at APPROVE time. Apply-time
        // checks do not reserve balance, so two pendings (or an HR adjustment) can
        // jointly exceed it. debitLeaveBalance used to throw here, rolling back the
        // tx and retrying to the DLQ while the workflow task was already completed
        // -- the application sat on "pending" forever. Instead settle it as a
        // terminal, visible "rejected" (reason recorded), tell the applicant, and
        // close the approval task -- same shape as the reject handler.
        const approveAlloc = await repo.findAllocByIdTx(tx, app.allocId);
        const approveDays = exactAppliedDays(app);
        if (approveAlloc) {
          const balanceDays = effectiveBalanceDays(approveAlloc);
          try {
            assertSufficientLeaveBalance({ totalDays: approveAlloc.totalDays, balanceDays }, approveDays);
          } catch (err) {
            if (!(err instanceof DomainError) || err.code !== "INSUFFICIENT_LEAVE_BALANCE") throw err;
            const reason = `INSUFFICIENT_LEAVE_BALANCE: requested ${approveDays} days exceeds remaining balance of ${balanceDays} days`;
            await repo.updateLeaveApp(tx, p.id, { status: "rejected", rejectionReason: reason, updatedBy: msg.actorId });
            await enqueue(tx, {
              topic: AUDIT, eventType: AUDIT,
              tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: {
                service: "hrms", action: "approve", resourceType: "leave_app", resourceId: p.id, outcome: "failure",
                metadata: { reason: "INSUFFICIENT_LEAVE_BALANCE", allocId: app.allocId, requestedDays: approveDays, balanceDays },
              },
            });
            await enqueue(tx, {
              topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
              tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: buildNotificationPayload({
                eventType: "hrms.leave.rejected",
                recipient: app.employeeId,
                recipientId: app.employeeId,
                variables: { leaveAppId: p.id, reason },
              }),
            });
            await closeWorkflowForRef(tx, msg, "leave_app", p.id, "reject", reason);
            return;
          }
        }
        await repo.debitLeaveBalance(tx, app.allocId, approveDays);
        // H2: race-safe approve — WHERE id = $1 AND status = 'pending' ensures only
        // one concurrent worker succeeds; the other gets rowsAffected = 0 and aborts.
        const rowsAffected = await repo.approveLeaveApp(tx, p.id, { status: "approved", approvedBy: p.approvedBy, updatedBy: msg.actorId });
        if (rowsAffected === 0) throw new Error("LEAVE_ALREADY_PROCESSED");
        await markLeaveDaysOnAttendance(tx, {
          tenantId: p.tenantId,
          employeeId: app.employeeId,
          fromDate: app.fromDate,
          toDate: app.toDate,
          actorId: msg.actorId,
          // A half-day / short leave must not blank the whole day's attendance.
          dayPart: app.dayPart as LeaveDayPart,
        });
        await enqueue(tx, {
          topic: EVENTS.leaveApproved, eventType: EVENTS.leaveApproved,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          // HIGH fix (LOP-ignores-leave-type bug): leaveTypeId added so
          // payroll-service's integration/consumer.ts can resolve this
          // leave type's paid/unpaid classification (via the new internal
          // .../leave-types/:id/lop-fraction-bps lookup) before deciding how
          // much of daysApplied counts toward Loss-of-Pay -- previously
          // every approved day counted in full, regardless of leave type.
          // GAP-HR-LEAVE-APPLY-05: daysExact (0.5 granularity) is what payroll must
          // use for LOP; daysApplied stays the whole-day CEIL shadow for old consumers.
          payload: { leaveAppId: p.id, employeeId: app.employeeId, leaveTypeId: app.leaveTypeId, daysApplied: app.daysApplied, daysExact: exactAppliedDays(app), dayPart: app.dayPart, fromDate: app.fromDate, toDate: app.toDate },
        });
        await enqueue(tx, {
          topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: buildNotificationPayload({
            eventType: "hrms.leave.approved",
            recipient: app.employeeId,
            recipientId: app.employeeId,
            variables: { leaveAppId: p.id, days: String(exactAppliedDays(app)) },
          }),
        });
        await audit(tx, msg, "approve", "leave_app", p.id);
        // F125: a direct approve closes the open leave_approval inbox task.
        await closeWorkflowForRef(tx, msg, "leave_app", p.id, "approve");
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === "LEAVE_ALREADY_PROCESSED") {
        // Idempotent safety: another worker already approved this leave application.
        // Log and return without re-queueing — this is not a bug, just a concurrent duplicate.
        return;
      }
      throw err;
    }
    await cache.invalidate(cache.makeKey(msg.tenantId, "leave_app", p.id));
    if (employeeId) await cache.invalidate(cache.makeKey(msg.tenantId, "leave_apps_emp", employeeId));
    // Resource-wide: page keys include limit/offset/scope.
    await cache.invalidateResource(msg.tenantId, "leave_request_detail");
  });

  queue.subscribe(COMMANDS.leaveReject, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; rejectedBy: string; reason: string };
    let employeeId = "";
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const app = await repo.findLeaveAppByIdTx(tx, p.id, p.tenantId);
      if (!app) throw new Error(`leave app ${p.id} not found`);
      // Two legitimate paths can both reject the same leave (an HR direct
      // reject, then the workflow reject dispatch for the same application).
      // The loser must not throw into the DLQ: already rejected is an
      // idempotent no-op (no second notification/audit); approved/cancelled
      // is a logged no-op -- the decision already stands.
      if (app.status === "rejected") return;
      if (app.status === "approved" || app.status === "cancelled") {
        log.warn({ leaveAppId: p.id, status: app.status, messageId: msg.messageId }, "leave reject ignored: application already decided");
        return;
      }
      assertLeaveAppStatusTransition(app.status, "rejected");
      employeeId = app.employeeId;
      await repo.updateLeaveApp(tx, p.id, { status: "rejected", rejectionReason: p.reason?.trim() || null, updatedBy: msg.actorId });
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: "hrms.leave.rejected",
          recipient: app.employeeId,
          recipientId: app.employeeId,
          variables: { leaveAppId: p.id, reason: p.reason },
        }),
      });
      await audit(tx, msg, "reject", "leave_app", p.id);
      // F125: a direct reject closes the open leave_approval inbox task.
      await closeWorkflowForRef(tx, msg, "leave_app", p.id, "reject", p.reason);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "leave_app", p.id));
    if (employeeId) await cache.invalidate(cache.makeKey(msg.tenantId, "leave_apps_emp", employeeId));
    await cache.invalidateResource(msg.tenantId, "leave_request_detail");
  });

  queue.subscribe(COMMANDS.leaveCancel, async (msg) => {
    // GAP-HR-LEAVE-HISTORY-04: `reason` is new (optional — an existing
    // caller's body-less cancel still works; cancel-route.ts enforces it's
    // present specifically for an approved leave before this is ever
    // published). Threaded into the audit event and the approver
    // notification below, same as the reject handler already does.
    const p = msg.payload as { id: string; tenantId: string; reason?: string | null };
    let cancelledEmployeeId = "";
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const rows = await tx.select().from(hrmsLeaveApps)
        .where(and(eq(hrmsLeaveApps.id, p.id), eq(hrmsLeaveApps.tenantId, p.tenantId))).limit(1);
      const application = rows[0];
      if (!application) return;
      if (application.status === "cancelled") return;
      const wasApproved = application.status === "approved";
      cancelledEmployeeId = application.employeeId;
      await tx.update(hrmsLeaveApps)
        .set({ status: "cancelled", updatedAt: new Date(), updatedBy: msg.actorId })
        .where(eq(hrmsLeaveApps.id, p.id));
      if (wasApproved && application.daysApplied > 0) {
        const allocRows = await tx.select().from(hrmsLeaveAllocs)
          .where(eq(hrmsLeaveAllocs.id, application.allocId)).limit(1);
        const alloc = allocRows[0];
        if (alloc) {
          // HIGH fix: this used to be a plain JS read-modify-write
          // (`balanceDays: (alloc.balanceDays ?? 0) + application.daysApplied`)
          // instead of an atomic SQL-expression UPDATE. Two different approved
          // leave applications that share this same allocation can be
          // cancelled concurrently; under the old code both transactions could
          // read the same pre-cancel balanceDays before either committed, so
          // whichever transaction's blind SET landed last would silently
          // clobber the other's credit (a lost update — under-crediting the
          // employee's balance). repo.creditLeaveBalance uses the same
          // `sql`${balanceDays} + ${days}`` atomic-increment pattern already
          // used by debitLeaveBalance/creditLeaveBalance elsewhere in this
          // module's repo.ts (H7 fix) — safe under concurrency because
          // Postgres serializes the two UPDATEs via row-level locking on
          // commit instead of relying on an out-of-transaction JS read.
          await repo.creditLeaveBalance(tx, alloc.id, exactAppliedDays(application));
        }
      }
      // F125: a still-pending application cancelled before anyone decided it
      // must not leave its approval task in the inbox. An approved one's
      // instance is already completed; a draft never started one.
      if (application.status === "pending") {
        await closeWorkflowForRef(tx, msg, "leave_app", p.id, "reject", p.reason ? `cancelled: ${p.reason}` : "leave application cancelled");
      }
      await enqueue(tx, {
        topic: "audit.event.record", eventType: "audit.event.record",
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        // `reason` belongs under `metadata` -- packages/events/src/index.ts's
        // AuditEventPayload has no flat `reason` field (mirrors how the
        // WORKFLOW_INSTANCE_REJECTED handler above already nests its own
        // `reason` under metadata, not as a sibling of outcome/resourceId).
        payload: {
          service: "hrms", action: "cancel", resourceType: "leave_application", resourceId: p.id, outcome: "success",
          metadata: p.reason ? { reason: p.reason } : undefined,
        },
      });
      // Notify the original approver that the leave was cancelled
      if (application.approvedBy) {
        await enqueue(tx, {
          topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
          tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
          payload: buildNotificationPayload({
            eventType: "hrms.leave.cancelled",
            recipient: application.approvedBy,
            recipientId: application.approvedBy,
            // `variables` is Record<string,string> (packages/events/src/notification.ts)
            // -- no `undefined` values allowed, so fall back to an explicit
            // string the same way the routing_failed handler above does for
            // its own optional `reason`.
            variables: { leaveAppId: p.id, employeeId: application.employeeId, reason: p.reason ?? "No reason given" },
          }),
        });
      }
    });
    // Pre-existing gap noticed while touching this handler for
    // HISTORY-04: cancel never invalidated leave_app/leave_apps_emp at all
    // (every OTHER status-changing handler in this file does). Left
    // stale-for-up-to-TTL data on the very history page this cluster fixes
    // — fixing alongside since it's the same handler and the same cache
    // keys already being touched above for HISTORY-01.
    if (cancelledEmployeeId) {
      await cache.invalidate(cache.makeKey(msg.tenantId, "leave_app", p.id));
      await cache.invalidateResource(msg.tenantId, "leave_apps_emp");
      await cache.invalidateResource(msg.tenantId, "leave_request_detail");
    }
  });
}

async function audit(tx: any, msg: any, action: string, resourceType: string, resourceId: string): Promise<void> {
  await enqueue(tx, {
    topic: AUDIT, eventType: AUDIT,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "hrms", action, resourceType, resourceId, outcome: "success" },
  });
}
