import { randomUUID } from "node:crypto";
import type { Queue } from "@civitasone/queue";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { COMMANDS, EVENTS } from "../../topics.js";
import * as repo from "./repo.js";
import {
  assertGrievanceTransition, assertGrievanceAssignable, inferPriority, inferDepartmentRef,
  shouldAutoEscalate, GRIEVANCE_ESCALATION_SLA_DAYS, resolveEscalationTarget,
} from "./domain.js";

export function registerGrievanceConsumers(rawQueue: Queue): void {
  // #146 NOBYPASSRLS: every handler must run inside the message's tenant
  // context so wrapWithTenantGuc sets app.tenant_id (RLS) in db.transaction().
  const queue = tenantScoped(rawQueue);
  queue.subscribe(COMMANDS.grievanceRegister, async (msg) => {
    const p = msg.payload as {
      id: string; tenantId: string; citizenId: string;
      category: string; subject: string; description: string;
      complainantName?: string;
      complainantContact?: Array<{ kind: "mobile" | "email"; value: string }>;
      filedOnBehalf?: boolean;
      dpdpConsent?: { given: boolean; noticeVersion: string; purpose: string };
    };
    const priority = inferPriority(p.category);
    const departmentRef = inferDepartmentRef(p.category);
    // GAP-CITIZEN-GRIEVANCES-NEW-02: an officer filing for a different citizen is
    // "on behalf". Derive the flag server-side: trust the actor identity, not a
    // client claim alone — on-behalf is true when the client asked for it OR the
    // filing actor differs from the complainant citizen.
    const filedOnBehalf = p.filedOnBehalf === true || msg.actorId !== p.citizenId;
    const complainantContact = Array.isArray(p.complainantContact) ? p.complainantContact : [];
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      await repo.insertGrievance(tx, {
        id: p.id, tenantId: p.tenantId, citizenId: p.citizenId,
        category: p.category, subject: p.subject, description: p.description,
        priority, departmentRef,
        // CIT-SELF: queue to the department; never to the filer/complainant. An officer
        // claims it later via the assign command.
        assignedTo: null, status: "assigned",
        filedByActor: msg.actorId, filedOnBehalf,
        complainantName: p.complainantName ?? null, complainantContact,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await repo.insertAction(tx, {
        tenantId: p.tenantId, grievanceId: p.id, officerId: msg.actorId,
        actionType: "auto_assign", note: `Queued to ${departmentRef}`,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      // DPDP: persist the consent record in the tamper-evident audit chain; the
      // server (not the client) stamps the authoritative time. Contact + filing
      // attribution are recorded on the audit payload too (never logged as PII).
      await audit(tx, msg, "register", "citizen_grievance", p.id, {
        ...(p.dpdpConsent ? { dpdpConsent: { ...p.dpdpConsent, recordedAt: new Date().toISOString() } } : {}),
        ...(p.complainantName ? { complainantName: p.complainantName } : {}),
        filedOnBehalf, filedByActor: msg.actorId,
        ...(complainantContact.length > 0 ? { complainantContactKinds: complainantContact.map((c) => c.kind) } : {}),
      });
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.id));
  });

  queue.subscribe(COMMANDS.grievanceAssign, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; assignedTo: string; departmentRef?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const g = await repo.findGrievanceByIdTx(tx, p.id, msg.tenantId);
      if (!g) return;
      assertGrievanceAssignable(g.status);
      // CIT-SELF: defence in depth behind the route check - never assign to the complainant.
      if (p.assignedTo === g.citizenId) return;
      await repo.updateGrievance(tx, p.id, msg.tenantId, {
        status: "assigned", assignedTo: p.assignedTo,
        departmentRef: p.departmentRef ?? g.departmentRef,
        updatedBy: msg.actorId,
      });
      await repo.insertAction(tx, {
        tenantId: p.tenantId, grievanceId: p.id, officerId: msg.actorId,
        actionType: "assign", note: `Assigned to ${p.assignedTo}`,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await audit(tx, msg, "assign", "citizen_grievance", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.id));
  });

  queue.subscribe(COMMANDS.grievanceAction, async (msg) => {
    const p = msg.payload as {
      id: string; grievanceId: string; tenantId: string;
      actionType: string; note?: string; status?: "in_progress" | "resolved";
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const g = await repo.findGrievanceByIdTx(tx, p.grievanceId, msg.tenantId);
      if (!g) return;
      if (p.status) assertGrievanceTransition(g.status, p.status);
      await repo.insertAction(tx, {
        id: p.id, tenantId: p.tenantId, grievanceId: p.grievanceId,
        officerId: msg.actorId, actionType: p.actionType, note: p.note ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      if (p.status) {
        await repo.updateGrievance(tx, p.grievanceId, msg.tenantId, { status: p.status, updatedBy: msg.actorId });
      }
      await audit(tx, msg, "action", "citizen_grievance", p.grievanceId);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.grievanceId));
  });

  queue.subscribe(COMMANDS.grievanceResolve, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; note?: string };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const g = await repo.findGrievanceByIdTx(tx, p.id, msg.tenantId);
      if (!g) return;
      assertGrievanceTransition(g.status, "resolved");
      await repo.updateGrievance(tx, p.id, msg.tenantId, { status: "resolved", updatedBy: msg.actorId });
      await repo.insertAction(tx, {
        tenantId: p.tenantId, grievanceId: p.id, officerId: msg.actorId,
        actionType: "resolve", note: p.note ?? null,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.grievanceResolved, eventType: EVENTS.grievanceResolved,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { grievanceId: p.id, citizenId: g.citizenId },
      });
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: EVENTS.grievanceResolved,
          recipient: g.citizenId ?? p.id,
          recipientId: g.citizenId ?? undefined,
          variables: { grievanceId: p.id },
        }),
      });
      await audit(tx, msg, "resolve", "citizen_grievance", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.id));
  });

  queue.subscribe(COMMANDS.grievanceEscalate, async (msg) => {
    const p = msg.payload as {
      id: string; grievanceId: string; tenantId: string; reason: string; escalatedTo?: string;
    };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const g = await repo.findGrievanceByIdTx(tx, p.grievanceId, msg.tenantId);
      if (!g) return;
      const target = resolveEscalationTarget({
        explicit: p.escalatedTo, assignedTo: g.assignedTo, citizenId: g.citizenId, departmentRef: g.departmentRef,
      });
      await repo.insertEscalation(tx, {
        id: p.id, tenantId: p.tenantId, grievanceId: p.grievanceId,
        level: 1, reason: p.reason, escalatedTo: target.escalatedTo, escalatedToRef: target.escalatedToRef, status: "open",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.grievanceEscalated, eventType: EVENTS.grievanceEscalated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { grievanceId: p.grievanceId, reason: p.reason },
      });
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: EVENTS.grievanceEscalated,
          recipient: target.escalatedTo ?? target.escalatedToRef,
          ...(target.escalatedTo ? { recipientId: target.escalatedTo } : {}),
          variables: { grievanceId: p.grievanceId, reason: p.reason },
        }),
      });
      await audit(tx, msg, "escalate", "citizen_grievance", p.grievanceId);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.grievanceId));
  });

  queue.subscribe(COMMANDS.grievanceReopen, async (msg) => {
    const p = msg.payload as { id: string; tenantId: string; reason: string; ownerCitizenId?: string | null };
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const g = await repo.findGrievanceByIdTx(tx, p.id, msg.tenantId);
      if (!g) return;
      // P0-1: re-assert ownership binding established at the route (defence in depth).
      if (p.ownerCitizenId != null && g.citizenId !== p.ownerCitizenId) return;
      assertGrievanceTransition(g.status, "reopened");
      await repo.updateGrievance(tx, p.id, msg.tenantId, { status: "reopened", updatedBy: msg.actorId });
      await repo.insertAction(tx, {
        tenantId: p.tenantId, grievanceId: p.id, officerId: msg.actorId,
        actionType: "reopen", note: p.reason,
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.grievanceReopened, eventType: EVENTS.grievanceReopened,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { grievanceId: p.id, reason: p.reason },
      });
      await audit(tx, msg, "reopen", "citizen_grievance", p.id);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.id));
  });

  queue.subscribe(COMMANDS.grievanceSlaCheck, async (msg) => {
    const p = msg.payload as { grievanceId: string; tenantId: string; slaDays?: number };
    const slaDays = p.slaDays ?? GRIEVANCE_ESCALATION_SLA_DAYS;
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const g = await repo.findGrievanceByIdTx(tx, p.grievanceId, msg.tenantId);
      if (!g || !shouldAutoEscalate(g.status, g.updatedAt, slaDays)) return;
      const escalationId = randomUUID();
      const target = resolveEscalationTarget({
        assignedTo: g.assignedTo, citizenId: g.citizenId, departmentRef: g.departmentRef,
      });
      await repo.insertEscalation(tx, {
        id: escalationId, tenantId: p.tenantId, grievanceId: p.grievanceId,
        level: 1, reason: `SLA breach after ${slaDays} days in assigned state`,
        escalatedTo: target.escalatedTo, escalatedToRef: target.escalatedToRef, status: "open",
        createdBy: msg.actorId, updatedBy: msg.actorId,
      });
      await enqueue(tx, {
        topic: EVENTS.grievanceEscalated, eventType: EVENTS.grievanceEscalated,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: { grievanceId: p.grievanceId, reason: "auto_escalation" },
      });
      await enqueue(tx, {
        topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: buildNotificationPayload({
          eventType: EVENTS.grievanceEscalated,
          recipient: target.escalatedTo ?? target.escalatedToRef,
          ...(target.escalatedTo ? { recipientId: target.escalatedTo } : {}),
          variables: { grievanceId: p.grievanceId, reason: "auto_escalation" },
        }),
      });
      await audit(tx, msg, "auto_escalate", "citizen_grievance", p.grievanceId);
    });
    await cache.invalidate(cache.makeKey(msg.tenantId, "grievance", p.grievanceId));
  });
}

async function audit(
  tx: any, msg: any, action: string, resourceType: string, resourceId: string,
  newValue?: Record<string, unknown>,
): Promise<void> {
  await enqueue(tx, {
    topic: "audit.event.record", eventType: "audit.event.record",
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "citizen", action, resourceType, resourceId, outcome: "success", ...(newValue ? { newValue } : {}) },
  });
}
