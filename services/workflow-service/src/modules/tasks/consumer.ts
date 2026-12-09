import type { Queue, CommandEnvelope } from "@civitasone/queue";
import { randomUUID } from "node:crypto";
import { sql, eq, and } from "drizzle-orm";
import { pino } from "pino";
import { SAFE_LOG_SERIALIZERS } from "@civitasone/observability";
import { NOTIFICATION_SEND, buildNotificationPayload } from "@civitasone/events";
import { db } from "../../shared/db.js";
import { cache } from "../../shared/infra.js";
import { enqueue, markProcessed } from "../../shared/outbox.js";
import { TASK_ADMIN_ROLES } from "./repo.js";
import * as delegationRepo from "../delegations/repo.js";
import { todayIST } from "../../shared/dates.js";
import { computeDueAt } from "../../shared/sla.js";
import { normalizeContext } from "../../shared/condition.js";
import { COMMANDS, EVENTS, DISPATCH, TASK_RESOURCE } from "../../topics.js";
import * as repo from "./repo.js";
import { tasks as tasksTable } from "./schema.js";
import * as instanceRepo from "../instances/repo.js";
import * as defRepo from "../definitions/repo.js";
import * as historyRepo from "../history/repo.js";
import { resolveAssignee } from "../assignment/resolver.js";
import { subscribeWithDlq } from "../dlq/wrap.js";
import { tenantScoped } from "../../shared/tenant-queue.js";
import { SYSTEM_ACTOR_ID } from "./sweeper.js";
import { insertMessageSubscription, insertSignalSubscription } from "../messages/repo.js";
import { evaluateDecisionTable } from "../decisions/domain.js";
import * as decisionRepo from "../decisions/repo.js";
import { appendCompletedNode } from "../compensation/executor.js";
import type { TaskView } from "./schema.js";
import { checkMandatoryDocs } from "./doc-gate.js";
import { registerCloseByRefConsumer } from "./close-by-ref.js";
import { isStrictSodRefType } from "./sod.js";
import { checkTaskAuthority } from "../authority/enforce.js";
import * as authorityRepo from "../authority/repo.js";
import { isFinancialRefType, resolveRefAmount, type RemoteAmount } from "../../shared/amount-client.js";
import { REWORK_PREFIX, isReworkTask } from "./rework.js";
import type { InstanceRow } from "../instances/schema.js";

const log = pino({ name: "workflow-tasks-consumer", serializers: SAFE_LOG_SERIALIZERS });

const AUDIT_TOPIC = "audit.event.record";

// SECURITY C1 — maximum call-activity nesting depth (root instance = depth 0).
// A spawn that would push the child past this is rejected (fail the parent, no
// spawn) so a recursive/mutually-recursive call graph cannot fork-bomb.
const MAX_CALL_DEPTH = Math.max(1, Number(process.env.WORKFLOW_MAX_CALL_DEPTH ?? 10));

// Multi-instance fan-out cap: reject the instance if a collection exceeds this.
const MAX_MI_TASKS = Math.max(1, Number(process.env.WORKFLOW_MAX_MI_TASKS ?? 100));

// The transaction handle passed by drizzle's db.transaction() — needs
// select/insert/update + execute (for the assignment resolver's atomic cursor).
type Tx = Parameters<typeof repo.insert>[0] & Parameters<typeof defRepo.findNodeByKeyTx>[0]
  & Parameters<typeof resolveAssignee>[0];

type CompletePayload = TaskView & {
  decision?: string; sodOverride?: boolean; reason?: string;
  /** Set by the HTTP completeTask path (UAT #2445 review item 5); absent on system/engine completions. */
  authz?: { roles: string[]; assigneeAtCheck: string | null; roleDelegationIds?: string[]; assigneeDelegationIds?: string[] };
};

export function registerTasksConsumers(queue: Queue): void {
  // RLS (#146): run every handler inside the message's tenant context so
  // db.transaction() sets the app.tenant_id GUC (workflow_svc is NOBYPASSRLS).
  queue = tenantScoped(queue);
  registerCloseByRefConsumer(queue);
  // Gap 3 — wrap with the consumer-side DLQ policy: transient failures retry,
  // a poison message is dead-lettered after WORKFLOW_DLQ_MAX_ATTEMPTS attempts.
  subscribeWithDlq<CompletePayload>(queue, COMMANDS.completeTask, async (msg) => {
    // GAP-WORKFLOW-INSTANCES-DETAIL-02 — authoritative mandatory-document gate.
    // The cross-service read happens BEFORE the transaction (never an HTTP call
    // under the instance row lock); the refusal is audited inside it, atomically
    // with markProcessed. A transient "unavailable" result throws so the DLQ
    // policy retries rather than silently dropping or approving.
    const docGate = (msg.payload.decision ?? "approve") === "approve"
      ? await checkMandatoryDocs(msg.tenantId, msg.payload)
      : ({ ok: true } as const);
    if (!docGate.ok && docGate.reason === "unavailable") {
      throw new Error("mandatory-document checklist unavailable; will retry");
    }
    // DEF-35 — the amount of a FINANCIAL record (payroll run, asset disposal, procurement) is read from the
    // owning service BEFORE the transaction (never an HTTP call under the instance row lock). Only when this is a
    // human approve and the tenant has configured authority limits at all; unavailable => retry/dead-letter,
    // never a silent pass.
    let remoteAmount: Extract<RemoteAmount, { kind: "amount" }> | undefined;
    if ((msg.payload.decision ?? "approve") === "approve" && msg.payload.authz && msg.payload.refId && isFinancialRefType(msg.payload.refType)
        && (await authorityRepo.activeLimits(msg.tenantId)).some((l) => l.authorityType === "financial")) {
      const r = await resolveRefAmount(msg.tenantId, msg.payload.refType as string, msg.payload.refId);
      if (r.kind === "unavailable") throw new Error("authority amount unavailable from the owning service; will retry");
      remoteAmount = r;
    }
    await db.transaction(async (tx) => {
      if (!(await markProcessed(tx, msg.messageId))) return;
      const p = msg.payload;
      const decision = p.decision ?? "approve";
      const sodOverride = p.sodOverride ?? false;

      // H1 — serialize all branch closes / advances on this instance: take the
      // instance row lock FIRST, before any SoD read, completion, or join count,
      // so concurrent sibling completions run strictly one at a time per
      // instance. The locked row is the authoritative instance state below.
      const instance = await instanceRepo.lockByIdTx(tx, p.instanceId);

      // P0-2 — authoritative lifecycle gate. A task can only be completed while
      // its instance is active. If the instance was suspended or cancelled (or
      // already completed) between the HTTP pre-check and now, drop the command
      // without completing or advancing. Resume re-activates and a fresh
      // completeTask command will then pass.
      if (instance && instance.status !== "active") {
        await historyRepo.record(tx, {
          tenantId: p.tenantId,
          instanceId: p.instanceId,
          taskId: p.id,
          fromNode: p.nodeKey ?? instance.currentNode ?? null,
          toNode: null,
          action: "blocked",
          decision,
          actorId: msg.actorId,
          detail: { reason: "instance_not_active", instanceStatus: instance.status },
        });
        // UAT T-EDGE TE-08: the checker whose decision arrived after the instance was
        // decided / suspended was told 202 and never learned it was not applied.
        await notifyLateDecision(tx, msg, p, decision, instance.status === "completed" ? "already_decided" : `instance_${instance.status}`);
        return;
      }

      if (!docGate.ok) {
        await historyRepo.record(tx, {
          tenantId: p.tenantId,
          instanceId: p.instanceId,
          taskId: p.id,
          fromNode: p.nodeKey ?? instance?.currentNode ?? null,
          toNode: null,
          action: "blocked",
          decision,
          actorId: msg.actorId,
          detail: { reason: "mandatory_documents_missing", missingMandatory: docGate.missingMandatory },
        });
        return; // do not mark complete, do not advance
      }

      // UAT #2445 review item 5: the HTTP path authorised this actor against the task
      // as it was then. If the task was (re)assigned or claimed by someone else before
      // this command applied, refuse under the task row lock (an assignment UPDATE
      // serialises against it) unless the actor is that new assignee or an admin.
      if (p.authz && !p.authz.roles.some((r) => TASK_ADMIN_ROLES.includes(r))) {
        const locked = await repo.lockTaskTx(tx, p.id, p.tenantId);
        // UAT #2445 delta review item 3: a delegate's authority must still hold now.
        // A role delegation (the actor lacks the task role) must still be active; an
        // assignee delegation only matters while the task is not assigned to the actor.
        const today = todayIST();
        const roleIds = p.authz.roleDelegationIds ?? [];
        const assigneeIds = p.authz.assigneeDelegationIds ?? [];
        const roleLost = roleIds.length > 0 && (await delegationRepo.stillActiveIdsTx(tx, p.tenantId, roleIds, today)).length === 0;
        const assigneeLost = assigneeIds.length > 0 && locked?.assigneeId !== msg.actorId
          && (await delegationRepo.stillActiveIdsTx(tx, p.tenantId, assigneeIds, today)).length === 0;
        const reassigned = !!locked && (locked.assigneeId ?? null) !== (p.authz.assigneeAtCheck ?? null) && locked.assigneeId !== msg.actorId;
        if (locked && locked.status === "pending" && (reassigned || roleLost || assigneeLost)) {
          const why = reassigned ? "assignee_changed_before_apply" : "delegation_no_longer_active";
          await historyRepo.record(tx, {
            tenantId: p.tenantId,
            instanceId: p.instanceId,
            taskId: p.id,
            fromNode: p.nodeKey ?? instance?.currentNode ?? null,
            toNode: null,
            action: "blocked",
            decision,
            actorId: msg.actorId,
            detail: { reason: why },
          });
          await enqueue(tx, {
            topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { service: "workflow", action: "task.complete.denied", resourceType: "workflow_task", resourceId: p.id, outcome: "denied", reason: reassigned ? "ASSIGNEE_CHANGED" : "DELEGATION_NOT_ACTIVE" },
          });
          return; // do not mark complete, do not advance
        }
      }

      // W4: the maker's "correct and resubmit" task. Completing it is not a checker
      // decision, so it is exempt from maker-checker SoD; it re-opens the approver
      // task at the node the item was returned from.
      // Recognised from the LOCKED task row (no role, assigned to the initiator), not the key alone.
      const lockedForRework = instance && p.nodeKey?.startsWith(REWORK_PREFIX) ? await repo.lockTaskTx(tx, p.id, p.tenantId) : null;
      if (instance && isReworkTask(lockedForRework, instance)) {
        await handleResubmit(tx, msg, instance, p, decision);
        return;
      }

      // C2 — DURABLE SoD enforcement (the HTTP-handler pre-check is racy because
      // completed_by is only written here). Now that we hold the instance lock
      // and read prior completions FOR UPDATE, two back-to-back completions by
      // the same actor serialize and the second observes the first's completed
      // row. On violation: record an audit row and DO NOT complete/advance.
      // F102: a super_admin override never covers the initiator of a
      // maker-checker approval whose domain refuses self-approval (sod.ts).
      const strictOverride = sodOverride && instance != null && isStrictSodRefType(instance.refType);
      if ((!sodOverride || strictOverride) && instance) {
        const selfApproval = instance.createdBy === msg.actorId;
        // A Return is not an approval step: the checker who returned an item AT THIS NODE may decide it after
        // resubmission. A return at another (earlier) node still counts: no one may act at two levels.
        const priorByActor = strictOverride ? [] : (await repo.priorActorTasksTx(tx, p.instanceId, msg.actorId)).filter((t) => !(t.decision === "return" && t.nodeKey === p.nodeKey));
        if (selfApproval || priorByActor.length > 0) {
          await historyRepo.record(tx, {
            tenantId: p.tenantId,
            instanceId: p.instanceId,
            taskId: p.id,
            fromNode: p.nodeKey ?? instance.currentNode ?? null,
            toNode: null,
            action: "sod_violation",
            decision,
            actorId: msg.actorId,
            detail: selfApproval
              ? { sodViolation: "self_approval" }
              : { sodViolation: "repeat_actor" },
          });
          return; // do not mark complete, do not advance
        }
      }

      // DEF-35 — delegation-of-power: an APPROVE by a human actor is checked against the CAP-025 authority
      // matrix for the instance's amount (instance.context.amountMinor). Over the actor's limit it is
      // escalated to the covering office, or refused when none covers it; the task stays pending and
      // does not advance. Engine/system completions (no `authz`) are not an actor's decision.
      if (decision === "approve" && instance && p.authz) {
        const auth = await checkTaskAuthority(tx, { tenantId: p.tenantId, actorId: msg.actorId, roles: p.authz.roles, instance, remote: remoteAmount, financial: isFinancialRefType(instance.refType), onDate: todayIST() });
        if (auth.kind === "escalate" || auth.kind === "exceeded" || auth.kind === "invalid_amount") {
          const escalated = auth.kind === "escalate" && await repo.escalateToScopeTx(tx, p.id, p.tenantId, auth.to, msg.actorId);
          await historyRepo.record(tx, {
            tenantId: p.tenantId, instanceId: p.instanceId, taskId: p.id,
            fromNode: p.nodeKey ?? instance.currentNode ?? null, toNode: null,
            action: escalated ? "authority_escalated" : "blocked", decision, actorId: msg.actorId,
            detail: {
              reason: auth.kind === "invalid_amount" ? "authority_amount_invalid" : auth.kind === "exceeded" && auth.noLimit ? "no_authority_limit" : "authority_limit_exceeded",
              amountMinor: auth.kind === "invalid_amount" ? null : auth.amount.toString(),
              actorMaxMinor: auth.kind === "invalid_amount" ? null : auth.decision.actorMax.toString(),
              ...(escalated && auth.kind === "escalate" ? { escalatedTo: auth.to } : {}),
            },
          });
          await enqueue(tx as Parameters<typeof enqueue>[0], {
            topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
            tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
            payload: { service: "workflow", action: escalated ? "task.complete.escalated" : "task.complete.denied", resourceType: "workflow_task", resourceId: p.id, outcome: "denied", reason: auth.kind === "invalid_amount" ? "AUTHORITY_AMOUNT_INVALID" : auth.kind === "exceeded" && auth.noLimit ? "NO_AUTHORITY_LIMIT" : "AUTHORITY_LIMIT_EXCEEDED" },
          });
          if (escalated && auth.kind === "escalate") {
            await enqueue(tx as Parameters<typeof enqueue>[0], {
              topic: EVENTS.authorityEscalated, eventType: EVENTS.authorityEscalated,
              tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
              payload: { taskId: p.id, instanceId: p.instanceId, refType: instance.refType, refId: instance.refId, amountMinor: auth.amount.toString(), actorMaxMinor: auth.decision.actorMax.toString(), escalatedTo: auth.to },
            });
          }
          await notifyLateDecision(tx, msg, p, decision, escalated ? "authority_escalated" : auth.kind === "invalid_amount" ? "authority_amount_invalid" : auth.kind === "exceeded" && auth.noLimit ? "authority_none" : "authority_exceeded");
          return; // do not mark complete, do not advance
        }
      }

      // H2 — optimistic-locked completion (no-op on already-completed task).
      const updated = await repo.markCompleted(tx, p.id, p.tenantId, msg.actorId, decision, sodOverride);
      if (!updated) {
        // UAT T-EDGE TE-08: lost the race to another checker (optimistic lock): tell this one.
        await notifyLateDecision(tx, msg, p, decision, "already_decided");
        return;
      }

      // ---- audit: this task's transition (with SoD override flagged) ----
      await historyRepo.record(tx, {
        tenantId: p.tenantId,
        instanceId: p.instanceId,
        taskId: p.id,
        fromNode: p.nodeKey ?? instance?.currentNode ?? null,
        toNode: null,
        action: decision === "reject" ? "reject" : decision === "return" ? "return" : "complete",
        decision,
        actorId: msg.actorId,
        detail: {
          ...(sodOverride ? { sodOverride: true, overriddenBy: "super_admin" } : {}),
          ...(p.reason ? { reason: p.reason } : {}),
        },
      });

      // W6: a durable audit event for every approve / reject / return decision, keyed to the
      // item (target = refId) with actor, action, item ref and reason. Same transaction as the
      // decision, via the outbox helper (which sets the tenant GUC through db.transaction()).
      await enqueue(tx as Parameters<typeof enqueue>[0], {
        topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
        tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
        payload: {
          service: "workflow",
          action: `workflow.task.${decision}`,
          resourceType: instance?.refType ?? "workflow_task",
          resourceId: instance?.refId ?? p.id,
          outcome: "success",
          taskId: p.id,
          instanceId: p.instanceId,
          ...(p.reason ? { reason: p.reason } : {}),
          ...(sodOverride ? { sodOverride: true } : {}),
        },
      });

      // 11.3 — Track completed nodes for compensation handlers.
      const completedNodeKey = p.nodeKey ?? instance?.currentNode ?? null;
      if (completedNodeKey && instance && decision === "approve") {
        await appendCompletedNode(tx as Parameters<typeof appendCompletedNode>[0], instance.id, completedNodeKey);
      }

      if (decision === "reject" && instance) {
        await completeInstance(tx, msg, instance, "reject");
        // GAP-HR-LEAVE-APPROVALS-03: a rejected leave_app task must reject the
        // domain row too (previously only estab_file was dispatched, leaving
        // the application pending) and carry the approver's reason so the
        // applicant notification shows it -- same transaction as the decision.
        if (instance.refType === "leave_app" && instance.refId) {
          await enqueue(tx as Parameters<typeof enqueue>[0], {
            topic: DISPATCH.leaveReject,
            eventType: DISPATCH.leaveReject,
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: {
              id: instance.refId,
              tenantId: msg.tenantId,
              rejectedBy: msg.actorId,
              reason: p.reason ?? "Rejected by approver (no reason recorded)",
            },
          });
        }
        // B9-wf1: a rejected procurement plan / PO amendment task rejects the
        // record too (reason required by procurement; same fallback as leave).
        const procurementReject: Record<string, { topic: string; idKey: string }> = {
          procurement_plan: { topic: DISPATCH.planReject, idKey: "id" },
          procurement_po_amendment: { topic: DISPATCH.poAmendmentReject, idKey: "amendmentId" },
          // F102: an inbox reject rejects the indent / cancels the PO.
          procurement_indent: { topic: DISPATCH.indentReject, idKey: "id" },
          procurement_po: { topic: DISPATCH.poReject, idKey: "id" },
          // DEF-31: a rejected payroll run / asset disposal rejects the owning record too
          // (previously the instance closed "rejected" and the run/disposal stayed approvable).
          payroll_run: { topic: DISPATCH.payrollRunReject, idKey: "id" },
          asset_disposal: { topic: DISPATCH.assetDisposeReject, idKey: "pendingId" },
        };
        const rejectCfg = instance.refType ? procurementReject[instance.refType] : undefined;
        if (rejectCfg && instance.refId) {
          await enqueue(tx as Parameters<typeof enqueue>[0], {
            topic: rejectCfg.topic,
            eventType: rejectCfg.topic,
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: {
              [rejectCfg.idKey]: instance.refId,
              tenantId: msg.tenantId,
              rejectedBy: msg.actorId,
              reason: p.reason ?? "Rejected by approver (no reason recorded)",
            },
          });
        }
        if (instance.refType === "estab_file" && instance.refId) {
          await enqueue(tx as Parameters<typeof enqueue>[0], {
            topic: DISPATCH.fileReject,
            eventType: DISPATCH.fileReject,
            tenantId: msg.tenantId,
            actorId: msg.actorId,
            correlationId: msg.correlationId,
            payload: { fileId: instance.refId, tenantId: msg.tenantId, rejectedBy: msg.actorId },
          });
        }
      } else if (decision === "return" && instance?.definitionId && p.nodeKey) {
        // ---- return / rework: send work back to the immediately prior node ----
        await handleReturn(tx, msg, instance, p);
      } else if (decision === "approve" && instance?.definitionId && instance.currentNode) {
        await handleAdvance(tx, msg, instance, p);
      } else if (decision === "approve" && instance?.refType && instance.refId) {
        await dispatchDomainApprove(tx, msg, instance.refType, instance.refId);
        await completeInstance(tx, msg, instance, "approve");
      } else if (decision === "approve" && instance) {
        await completeInstance(tx, msg, instance, "approve");
      }

      await emit(tx, msg, EVENTS.taskCompleted, {
        taskId: p.id,
        instanceId: p.instanceId,
        decision,
        refType: instance?.refType,
        refId: instance?.refId,
        ...(p.reason ? { reason: p.reason } : {}),
      }, "complete", p.id, {
        recipient: p.roleRef ?? msg.actorId,
        variables: {
          taskId: p.id,
          instanceId: p.instanceId,
          decision,
          summary: `Task ${decision === "reject" ? "rejected" : decision === "return" ? "returned" : "completed"}: ${p.name}`,
          link: `/workflow/tasks/${p.id}`,
        },
      });

      // G2 — per-level green note. On each APPROVE of an estab_file task, signal
      // estab to auto-create a signed (green), hash-chained note for this level,
      // so the file accumulates the SO→US→DS noting chain as the workflow
      // progresses (not just one note greened at the terminal step).
      if (decision === "approve" && instance?.refType === "estab_file" && instance.refId) {
        await enqueue(tx as Parameters<typeof enqueue>[0], {
          topic: DISPATCH.fileLevelApproved,
          eventType: DISPATCH.fileLevelApproved,
          tenantId: msg.tenantId,
          actorId: msg.actorId,
          correlationId: msg.correlationId,
          payload: {
            fileId: instance.refId,
            nodeKey: p.nodeKey ?? null,
            roleRef: p.roleRef ?? null,
            levelName: p.name ?? null,
          },
        });
      }
    });
    await cache.put(cache.makeKey(msg.tenantId, TASK_RESOURCE, msg.payload.id), msg.payload);
    await cache.invalidateResource(msg.tenantId, TASK_RESOURCE);
  });
}

/**
 * Edge-driven forward progression from the just-completed node. Branch
 * semantics are decided by the SOURCE node's nodeType (see advanceFrom), NOT by
 * the number of matching edges:
 *  - xor/exclusive -> at most ONE successor (lowest sort_order matching edge).
 *  - split/parallel -> fan out to EVERY matching edge.
 *  - 0 matching edges -> terminal: dispatch domain approval / complete.
 */
async function handleAdvance(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  p: CompletePayload,
): Promise<void> {
  const fromNode = p.nodeKey ?? instance.currentNode!;

  // 12 — Multi-instance completion: if the completed task is part of an MI group,
  // delegate to the MI completion handler (which manages sequential spawn / completion
  // condition evaluation / cancellation).
  const miHandled = await handleMiCompletion(tx, msg, instance, p);
  if (miHandled) return;

  const srcNode = await defRepo.findNodeByKeyTx(tx, instance.definitionId!, fromNode);
  const isParallel = srcNode?.nodeType === "split" || srcNode?.nodeType === "parallel";
  await advanceFrom(tx, msg, instance, fromNode, isParallel ? "branch" : "advance");
}

/**
 * Resolve edges out of `fromNode` and enter each target. A target may be a
 * gateway (split/join) which is processed automatically rather than producing a
 * human task.
 */
async function advanceFrom(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  fromNode: string,
  action: string,
): Promise<void> {
  const context = normalizeContext(instance.context);
  const matched = await defRepo.resolveNextNodesTx(tx, instance.definitionId!, fromNode, context);

  // M1 — branch fan-out is governed by the SOURCE node type, not edge count.
  // A split/parallel node fans out to every matching edge; any other node type
  // (xor/exclusive/task/linear) is exclusive and advances to exactly ONE
  // successor — the matching edge with the lowest sort_order. Without this an
  // xor node with overlapping conditions (or an always-true default edge) would
  // wrongly spawn multiple branches.
  const srcNode = await defRepo.findNodeByKeyTx(tx, instance.definitionId!, fromNode);
  const isParallel = srcNode?.nodeType === "split" || srcNode?.nodeType === "parallel";
  const targets = isParallel ? matched : matched.slice(0, 1);

  if (targets.length === 0) {
    if (instance.refType && instance.refId) {
      await dispatchDomainApprove(tx, msg, instance.refType, instance.refId);
    }
    await completeInstance(tx, msg, instance, "approve");
    return;
  }

  const splitAction = isParallel && targets.length > 1 ? "split" : action;
  for (const targetKey of targets) {
    await enterNode(tx, msg, instance, fromNode, targetKey, splitAction);
  }
}

/**
 * Enter a node. Gateways auto-process; task nodes create a human task.
 *  - split: record the split and immediately fan out to its successors.
 *  - join:  only proceed once all sibling branches have closed; the last
 *           branch to arrive auto-advances past the join.
 *  - task:  create a pending task at the node.
 */
async function enterNode(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  fromNode: string,
  nodeKey: string,
  action: string,
): Promise<void> {
  const node = await defRepo.findNodeByKeyTx(tx, instance.definitionId!, nodeKey);
  if (!node) return;

  if (node.nodeType === "split") {
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: nodeKey, action: "split", decision: null, actorId: msg.actorId, detail: {},
    });
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    await advanceFrom(tx, msg, instance, nodeKey, "split"); // fan out
    return;
  }

  if (node.nodeType === "join") {
    // openElsewhere = pending tasks still open on this instance (sibling branches)
    const openElsewhere = await repo.countOpenTasks(tx, instance.id);
    if (openElsewhere > 0) {
      await historyRepo.record(tx, {
        tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
        fromNode, toNode: nodeKey, action: "join", decision: null, actorId: msg.actorId,
        detail: { waiting: true, openBranches: openElsewhere },
      });
      return; // last branch to close will pass the join
    }
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: nodeKey, action: "join", decision: null, actorId: msg.actorId,
      detail: { joined: true },
    });
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    await advanceFrom(tx, msg, instance, nodeKey, "advance"); // proceed past join
    return;
  }

  // An explicit `end` node is terminal: complete the instance (and dispatch any
  // domain approval) instead of spawning a human task at it. Without this an
  // end node with an incoming edge would strand the instance on a dead task.
  if (node.nodeType === "end") {
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: nodeKey, action: "end", decision: null, actorId: msg.actorId, detail: {},
    });
    if (instance.refType && instance.refId) {
      await dispatchDomainApprove(tx, msg, instance.refType, instance.refId);
    }
    await completeInstance(tx, msg, instance, "approve");
    return;
  }

  // Gap 1 — sub-workflow / call-activity. Spawn a CHILD instance of the node's
  // call_definition_code and hold the parent here (a non-human "call task" with
  // is_call=true + child_instance_id) until the child reaches a terminal state.
  if (node.nodeType === "call") {
    await spawnCallActivity(tx, msg, instance, fromNode, node);
    return;
  }

  // 3.2 — message_catch: create a subscription + wait task, pause until message arrives.
  if (node.nodeType === "message_catch") {
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    const waitTaskId = randomUUID();
    await repo.insert(tx, {
      id: waitTaskId,
      tenantId: instance.tenantId,
      instanceId: instance.id,
      name: `Message Wait: ${node.name}`,
      status: "pending",
      roleRef: null,
      nodeKey,
      refType: instance.refType,
      refId: instance.refId,
      isCall: true, // non-human wait task
      createdBy: msg.actorId,
      updatedBy: msg.actorId,
      version: 1,
    });
    // Resolve correlation key from instance context via dot-path
    const context = normalizeContext(instance.context);
    const correlationKey = node.correlationKeyExpr
      ? String(resolveDotPath(context, node.correlationKeyExpr) ?? "")
      : "";
    // Compute timeout if the node declares timerMinutes
    const timeoutAt = node.timerMinutes ? computeDueAt(node.timerMinutes) : null;
    await insertMessageSubscription(tx as Parameters<typeof insertMessageSubscription>[0], {
      tenantId: instance.tenantId,
      instanceId: instance.id,
      taskId: waitTaskId,
      messageName: node.messageName ?? "",
      correlationKey,
      nodeKey,
      ...(timeoutAt ? { timeoutAt } : {}),
    });
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: waitTaskId,
      fromNode, toNode: nodeKey, action: "message_wait", decision: null, actorId: msg.actorId,
      detail: { messageName: node.messageName, correlationKey },
    });
    return; // pause — do not advance
  }

  // 3.3 — message_throw: publish a message to an external topic + auto-advance.
  if (node.nodeType === "message_throw") {
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    const context = normalizeContext(instance.context);
    const payload = node.messagePayloadExpr
      ? (resolveDotPath(context, node.messagePayloadExpr) as Record<string, unknown> ?? context)
      : context;
    if (node.messageTopic) {
      await enqueue(tx as Parameters<typeof enqueue>[0], {
        topic: node.messageTopic,
        eventType: node.messageTopic,
        tenantId: instance.tenantId,
        actorId: msg.actorId,
        correlationId: msg.correlationId,
        payload: typeof payload === "object" && payload !== null ? payload as Record<string, unknown> : { value: payload },
      });
    }
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: nodeKey, action: "message_throw", decision: null, actorId: msg.actorId,
      detail: { messageTopic: node.messageTopic, messageName: node.messageName },
    });
    await advanceFrom(tx, msg, instance, nodeKey, "advance");
    return;
  }

  // 3.4 — signal_catch: create a signal subscription + wait task, pause until signal arrives.
  if (node.nodeType === "signal_catch") {
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    const waitTaskId = randomUUID();
    await repo.insert(tx, {
      id: waitTaskId,
      tenantId: instance.tenantId,
      instanceId: instance.id,
      name: `Signal Wait: ${node.name}`,
      status: "pending",
      roleRef: null,
      nodeKey,
      refType: instance.refType,
      refId: instance.refId,
      isCall: true, // non-human wait task
      createdBy: msg.actorId,
      updatedBy: msg.actorId,
      version: 1,
    });
    await insertSignalSubscription(tx as Parameters<typeof insertSignalSubscription>[0], {
      tenantId: instance.tenantId,
      instanceId: instance.id,
      taskId: waitTaskId,
      signalName: node.signalName ?? "",
      nodeKey,
    });
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: waitTaskId,
      fromNode, toNode: nodeKey, action: "signal_wait", decision: null, actorId: msg.actorId,
      detail: { signalName: node.signalName },
    });
    return; // pause — do not advance
  }

  // 6.1 — decision: load table, evaluate, merge outputs into context, auto-advance.
  if (node.nodeType === "decision") {
    await instanceRepo.updateCurrentNode(tx, instance.id, nodeKey, msg.actorId);
    const tableCode = node.decisionTableCode;
    if (!tableCode) {
      await historyRepo.record(tx, {
        tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
        fromNode, toNode: nodeKey, action: "decision_error", decision: null, actorId: msg.actorId,
        detail: { reason: "no_decision_table_code" },
      });
      await completeInstance(tx, msg, instance, "reject");
      return;
    }
    const table = await decisionRepo.findByCodeTx(tx as Parameters<typeof decisionRepo.findByCodeTx>[0], instance.tenantId, tableCode);
    if (!table || table.status !== "active") {
      await historyRepo.record(tx, {
        tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
        fromNode, toNode: nodeKey, action: "decision_error", decision: null, actorId: msg.actorId,
        detail: { reason: "decision_table_not_found_or_inactive", decisionTableCode: tableCode },
      });
      await completeInstance(tx, msg, instance, "reject");
      return;
    }
    const context = normalizeContext(instance.context);
    const evalResult = evaluateDecisionTable(
      { hitPolicy: table.hitPolicy as "first" | "collect" | "unique", inputs: table.inputs as never[], outputs: table.outputs as never[], rules: table.rules as never[] },
      context,
    );
    // Merge outputs into instance context
    if (evalResult.matched && Object.keys(evalResult.outputs).length > 0) {
      await (tx as Parameters<typeof enqueue>[0]).execute(
        sql`UPDATE workflow.instances SET context = COALESCE(context, '{}'::jsonb) || ${JSON.stringify(evalResult.outputs)}::jsonb WHERE id = ${instance.id}`,
      );
      // Update the in-memory instance context for advanceFrom edge evaluation
      Object.assign(instance.context as Record<string, unknown>, evalResult.outputs);
    }
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: nodeKey, action: "decision_evaluate", decision: null, actorId: msg.actorId,
      detail: { decisionTableCode: tableCode, matched: evalResult.matched, matchedRules: evalResult.matchedRules },
    });
    await advanceFrom(tx, msg, instance, nodeKey, "advance");
    return;
  }

  // 12 — Multi-instance: if the node declares a collection, spawn N tasks.
  if (node.multiInstanceCollection) {
    await handleMultiInstance(tx, msg, instance, fromNode, node, action);
    return;
  }

  await spawnTask(tx, msg, instance, fromNode, node, action);
}

/**
 * Gap 1 — enter a call node: create a child instance of the target definition
 * (must be active + structurally valid) with a mapped context, and a parent
 * "call task" that waits for the child. The parent's currentNode becomes the
 * call node; it cannot advance until the child completes (see resumeParent).
 */
async function spawnCallActivity(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  fromNode: string,
  node: {
    nodeKey: string; name: string; roleRef: string | null;
    callDefinitionCode?: string | null; callContextMap?: Record<string, string> | null;
  },
): Promise<void> {
  await instanceRepo.updateCurrentNode(tx, instance.id, node.nodeKey, msg.actorId);

  const childDefCode = node.callDefinitionCode ?? null;
  const childDef = childDefCode ? await defRepo.findExecutableByCodeTx(tx, instance.tenantId, childDefCode) : null;

  // Parent call task: a non-human wait task held at the call node.
  const callTaskId = randomUUID();

  if (!childDef) {
    // Misconfigured / inactive child definition: record + fail the parent
    // instance rather than strand it silently.
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: node.nodeKey, action: "call_error", decision: null, actorId: msg.actorId,
      detail: { reason: "child_definition_not_active", callDefinitionCode: childDefCode },
    });
    await completeInstance(tx, msg, instance, "reject");
    return;
  }

  // SECURITY C1 — fork-bomb guard. The child would sit one level deeper than
  // the parent; reject the spawn (fail the parent, audited) if that exceeds the
  // configured max depth, OR if any ANCESTOR instance (walking parent_instance_id
  // up the chain, tenant-scoped) is already running this same target definition
  // (an A->...->A cycle). Either way: do NOT spawn an unbounded child.
  const childDepth = (instance.callDepth ?? 0) + 1;
  let cycle = false;
  if (childDepth <= MAX_CALL_DEPTH) {
    let ancestorId: string | null = instance.parentInstanceId ?? null;
    // include the immediate parent itself in the walk (instance is about to host
    // the child, so instance is the nearest ancestor of childDef).
    let cursor: InstanceRow | null = instance;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      if (cursor.definitionId === childDef.id) { cycle = true; break; }
      ancestorId = cursor.parentInstanceId ?? null;
      cursor = ancestorId
        ? await instanceRepo.findByIdTx(tx, ancestorId)
        : null;
      // tenant-scope the walk: never cross a tenant boundary.
      if (cursor && cursor.tenantId !== instance.tenantId) cursor = null;
    }
  }
  if (childDepth > MAX_CALL_DEPTH || cycle) {
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: node.nodeKey, action: "call_error", decision: null, actorId: msg.actorId,
      detail: cycle
        ? { reason: "call_cycle", callDefinitionCode: childDefCode, definitionId: childDef.id }
        : { reason: "call_depth_exceeded", callDepth: childDepth, maxCallDepth: MAX_CALL_DEPTH },
    });
    await completeInstance(tx, msg, instance, "reject");
    return;
  }

  // map parent context -> child context (NULL map => pass through unchanged).
  const parentCtx = normalizeContext(instance.context);
  let childCtx: Record<string, unknown> = parentCtx;
  if (node.callContextMap && typeof node.callContextMap === "object") {
    childCtx = {};
    for (const [parentPath, childKey] of Object.entries(node.callContextMap)) {
      childCtx[childKey] = parentPath.split(".").reduce<unknown>(
        (acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined),
        parentCtx,
      );
    }
  }

  const childId = randomUUID();
  const childStart = await defRepo.findFirstNodeTx(tx, childDef.id);

  // create the parent call task FIRST so its id can be stored on the child.
  await repo.insert(tx, {
    id: callTaskId,
    tenantId: instance.tenantId,
    instanceId: instance.id,
    name: `Call: ${node.name}`,
    status: "pending",
    roleRef: null,
    nodeKey: node.nodeKey,
    refType: instance.refType,
    refId: instance.refId,
    isCall: true,
    childInstanceId: childId,
    createdBy: msg.actorId,
    updatedBy: msg.actorId,
    version: 1,
  });

  // create the child instance, linked back to the parent + call task.
  await instanceRepo.insert(tx, {
    id: childId,
    tenantId: instance.tenantId,
    name: `${childDef.name} (child of ${instance.name})`,
    status: "active",
    definitionId: childDef.id,
    definitionVersion: childDef.version,
    refType: instance.refType ?? null,
    refId: instance.refId ?? null,
    currentNode: childStart?.nodeKey ?? null,
    context: childCtx,
    parentInstanceId: instance.id,
    parentTaskId: callTaskId,
    parentNodeKey: node.nodeKey,
    callDepth: childDepth,
    createdBy: msg.actorId,
    updatedBy: msg.actorId,
    version: 1,
  });

  // spawn the child's first task so the child can make progress.
  if (childStart) {
    const childTaskId = randomUUID();
    await repo.insert(tx, {
      id: childTaskId,
      tenantId: instance.tenantId,
      instanceId: childId,
      name: childStart.name,
      status: "pending",
      roleRef: childStart.roleRef,
      nodeKey: childStart.nodeKey,
      refType: instance.refType,
      refId: instance.refId,
      dueAt: computeDueAt(childStart.slaMinutes),
      createdBy: msg.actorId,
      updatedBy: msg.actorId,
      version: 1,
    });
    await emit(tx, msg, EVENTS.taskAssigned, {
      taskId: childTaskId, instanceId: childId, name: childStart.name, roleRef: childStart.roleRef,
    }, "assign_task", childTaskId);
  }

  await historyRepo.record(tx, {
    tenantId: instance.tenantId, instanceId: instance.id, taskId: callTaskId,
    fromNode, toNode: node.nodeKey, action: "call", decision: null, actorId: msg.actorId,
    detail: { childInstanceId: childId, callDefinitionCode: childDefCode, childVersion: childDef.version },
  });
  await emit(tx, msg, EVENTS.instanceCreated, {
    instanceId: childId, name: `${childDef.name} (child)`, parentInstanceId: instance.id,
  }, "create", childId);
}

/**
 * Gap 1 — mark an instance terminal, and if it is a CHILD of a call node, RESUME
 * the parent by auto-completing the waiting call task (carrying the child's
 * outcome). For a non-child instance this is just markCompleted. Resuming the
 * parent reuses the normal completeTask path so the parent advances along the
 * call node's outgoing edge through the same engine (edge conditions etc.).
 */
async function completeInstance(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  outcome: "approve" | "reject",
): Promise<void> {
  // F102: a rejected instance ends `rejected` (allowed since migration 0026),
  // not `completed`, so reporting never counts a rejection as a completion.
  if (outcome === "reject") {
    await instanceRepo.markStatus(tx, instance.id, "rejected", msg.actorId);
  } else {
    await instanceRepo.markCompleted(tx, instance.id, msg.actorId);
  }

  if (!instance.parentInstanceId || !instance.parentTaskId) return;

  // resume the parent: complete the waiting call task with the child outcome.
  // H1 - verify the linkage before completing/advancing the parent. The call
  // task must (a) exist in THIS child tenant (findByIdTx is tenant-scoped),
  // (b) be an actual call task (is_call), (c) point back at THIS exact child
  // (child_instance_id === instance.id), and (d) share the child tenant. A
  // mismatched / cross-tenant / non-call linkage is rejected so a child can
  // only ever resume its own linked parent call task.
  const callTask = await repo.findByIdTx(tx, instance.parentTaskId, instance.tenantId);
  if (!callTask || callTask.status !== "pending") return;
  if (callTask.isCall !== true
      || callTask.childInstanceId !== instance.id
      || callTask.tenantId !== instance.tenantId) {
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.parentInstanceId, taskId: callTask.id,
      fromNode: instance.parentNodeKey ?? null, toNode: null, action: "call_error", decision: null,
      actorId: SYSTEM_ACTOR_ID,
      detail: {
        reason: "call_task_linkage_mismatch",
        childInstanceId: instance.id,
        callTaskChildInstanceId: callTask.childInstanceId,
        isCall: callTask.isCall,
      },
    });
    return; // do not complete the call task / advance the parent
  }

  // mark the call task completed in-band (it's a system wait task; no SoD).
  await repo.markCompleted(tx, callTask.id, callTask.tenantId, SYSTEM_ACTOR_ID, outcome, true);
  await historyRepo.record(tx, {
    tenantId: instance.tenantId, instanceId: instance.parentInstanceId, taskId: callTask.id,
    fromNode: instance.parentNodeKey ?? null, toNode: null, action: "call_return", decision: outcome,
    actorId: SYSTEM_ACTOR_ID,
    detail: { childInstanceId: instance.id, outcome },
  });

  // advance the parent past the call node, in the same transaction.
  const parent = await instanceRepo.lockByIdTx(tx, instance.parentInstanceId);
  if (!parent || parent.status !== "active") return;

  if (outcome === "reject") {
    // propagate failure: reject closes the parent (mirrors a human reject).
    await completeInstance(tx, msg, parent, "reject");
    return;
  }
  if (parent.definitionId && instance.parentNodeKey) {
    await advanceFrom(tx, { ...msg, actorId: SYSTEM_ACTOR_ID }, parent, instance.parentNodeKey, "advance");
  }
}

async function spawnTask(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  fromNode: string,
  node: {
    nodeKey: string; name: string; roleRef: string | null; slaMinutes: number | null;
    escalateToRef?: string | null;
    nodeType?: string; timerMinutes?: number | null;
    assignStrategy?: string | null; assignRef?: string | null;
  },
  action: string,
): Promise<void> {
  await instanceRepo.updateCurrentNode(tx, instance.id, node.nodeKey, msg.actorId);
  const newTaskId = randomUUID();
  const dueAt = computeDueAt(node.slaMinutes);
  // P1-2 — a `timer` node spawns a pending task carrying fire_at = now +
  // timer_minutes (default 0 -> fire immediately on next tick). The timer
  // sweeper auto-completes it (deemed approval), reusing the normal advance
  // path along the timer's outgoing edge.
  const isTimer = node.nodeType === "timer";
  // Gap 4 — auto-assignment. If the node declares a strategy, resolve a specific
  // assignee (round-robin / least-loaded / hierarchy) among the role-holders.
  // null => leave unassigned (legacy role-pool; any role-holder may claim).
  const assigneeId = (!isTimer && node.assignStrategy && node.assignStrategy !== "none")
    ? await resolveAssignee(tx, instance.tenantId, node.roleRef ?? null, node.assignStrategy, node.assignRef ?? null)
    : null;
  // SECURITY C-1b — enforce a minimum dwell at task creation: a timer fires no
  // sooner than now + max(timer_minutes, 1) minutes, so fire_at can never be in
  // the past (no instant deemed-approval). validateGraph already rejects
  // timer_minutes < 1 at deploy; this is the runtime backstop.
  const fireAt = isTimer
    ? (computeDueAt(Math.max(node.timerMinutes ?? 1, 1)) ?? new Date(Date.now() + 60_000))
    : null;
  await repo.insert(tx, {
    id: newTaskId,
    tenantId: instance.tenantId,
    instanceId: instance.id,
    name: node.name,
    status: "pending",
    roleRef: node.roleRef,
    // FN-25 — copy superior designation so the sweeper can escalate without
    // re-reading the definition graph under a race.
    escalateToRef: node.escalateToRef ?? null,
    nodeKey: node.nodeKey,
    refType: instance.refType,
    refId: instance.refId,
    dueAt,
    ...(fireAt ? { fireAt } : {}),
    ...(assigneeId ? { assigneeId } : {}),
    createdBy: msg.actorId,
    updatedBy: msg.actorId,
    version: 1,
  });
  await historyRepo.record(tx, {
    tenantId: instance.tenantId, instanceId: instance.id, taskId: newTaskId,
    fromNode, toNode: node.nodeKey, action: isTimer ? "timer_wait" : action, decision: null, actorId: msg.actorId,
    detail: isTimer
      ? { timerMinutes: node.timerMinutes ?? null, fireAt: fireAt?.toISOString() ?? null }
      : (assigneeId ? { assignStrategy: node.assignStrategy, assignee: assigneeId } : {}),
  });
  await emit(tx, msg, EVENTS.taskAssigned, {
    taskId: newTaskId,
    instanceId: instance.id,
    name: node.name,
    roleRef: node.roleRef,
    refType: instance.refType,
    refId: instance.refId,
  }, "assign_task", newTaskId, {
    recipient: node.roleRef ?? instance.id,
    variables: {
      taskId: newTaskId,
      instanceId: instance.id,
      summary: `Task assigned: ${node.name}`,
      link: `/workflow/tasks/${newTaskId}`,
    },
  });
}

/**
 * return/rework: send the work back. A prior node (one with an edge into the current node)
 * gets a fresh task. When there is no prior node - the item is returned from the first
 * approval step, as with the single-step indent / PO chains - it goes back to the MAKER
 * (the instance initiator) as a "correct and resubmit" task and leaves the approver's queue
 * until resubmitted (W4). The old fallback re-opened the same approver's task.
 */
async function handleReturn(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  p: CompletePayload,
): Promise<void> {
  const fromNode = p.nodeKey ?? instance.currentNode!;
  // Prior node = a node that has an edge INTO the current node.
  const incoming = await defRepo.findEdgesToTx(tx, instance.definitionId!, fromNode);
  const priorKey = incoming[0]?.fromNode;
  // An origin key too long for `rework:<key>` (<= 64) cannot be encoded: keep the pre-W4 routing for it.
  if ((!priorKey || priorKey === fromNode) && `${REWORK_PREFIX}${fromNode}`.length <= 64) {
    await spawnReworkTask(tx, msg, instance, fromNode, p.name);
    return;
  }
  const node = await defRepo.findNodeByKeyTx(tx, instance.definitionId!, priorKey ?? fromNode);
  if (!node) return;
  // The decision itself is already recorded as action "return" above; this row is the
  // follow-on assignment, so it must not also read "return" (it showed twice in the trail).
  await spawnTask(tx, msg, instance, fromNode, node, "rework_assign");
}

async function spawnReworkTask(tx: Tx, msg: CommandEnvelope, instance: InstanceRow, fromNode: string, taskName: string | undefined): Promise<void> {
  await instanceRepo.updateCurrentNode(tx, instance.id, fromNode, msg.actorId);
  const newTaskId = randomUUID();
  await repo.insert(tx, {
    id: newTaskId,
    tenantId: instance.tenantId,
    instanceId: instance.id,
    name: `Correct and resubmit: ${taskName ?? fromNode}`.slice(0, 200),
    status: "pending",
    roleRef: null,
    nodeKey: `${REWORK_PREFIX}${fromNode}`,
    refType: instance.refType,
    refId: instance.refId,
    assigneeId: instance.createdBy,
    createdBy: msg.actorId,
    updatedBy: msg.actorId,
    version: 1,
  });
  await historyRepo.record(tx, {
    tenantId: instance.tenantId, instanceId: instance.id, taskId: newTaskId,
    fromNode, toNode: `${REWORK_PREFIX}${fromNode}`, action: "rework", decision: null, actorId: msg.actorId,
    detail: { returnedTo: instance.createdBy },
  });
  await enqueue(tx as Parameters<typeof enqueue>[0], {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: {
      service: "workflow", action: "workflow.task.rework", resourceType: instance.refType ?? "workflow_task",
      resourceId: instance.refId ?? newTaskId, outcome: "success", taskId: newTaskId, instanceId: instance.id,
      returnedTo: instance.createdBy,
    },
  });
  await emit(tx, msg, EVENTS.taskAssigned, {
    taskId: newTaskId, instanceId: instance.id, name: taskName, roleRef: null,
    refType: instance.refType, refId: instance.refId,
  }, "assign_task", newTaskId, {
    recipient: instance.createdBy,
    variables: {
      taskId: newTaskId, instanceId: instance.id,
      summary: `Returned for correction: ${taskName ?? fromNode}`,
      link: `/workflow/tasks/${newTaskId}`,
    },
  });
}

/** The maker finished correcting: close the rework task and re-open the approver task at the node. */
async function handleResubmit(tx: Tx, msg: CommandEnvelope, instance: InstanceRow, p: CompletePayload, decision: string): Promise<void> {
  const origKey = (p.nodeKey ?? "").slice(REWORK_PREFIX.length);
  const node = instance.definitionId ? await defRepo.findNodeByKeyTx(tx, instance.definitionId, origKey) : null;
  if (decision !== "approve" || !node) {
    await historyRepo.record(tx, {
      tenantId: p.tenantId, instanceId: p.instanceId, taskId: p.id, fromNode: p.nodeKey ?? null, toNode: null,
      action: "blocked", decision, actorId: msg.actorId,
      detail: { reason: node ? "rework_task_accepts_resubmit_only" : "rework_origin_node_missing" },
    });
    return;
  }
  const updated = await repo.markCompleted(tx, p.id, p.tenantId, msg.actorId, "approve", false);
  if (!updated) return;
  await historyRepo.record(tx, {
    tenantId: p.tenantId, instanceId: p.instanceId, taskId: p.id, fromNode: p.nodeKey ?? null, toNode: origKey,
    action: "resubmit", decision: "approve", actorId: msg.actorId, detail: {},
  });
  await enqueue(tx as Parameters<typeof enqueue>[0], {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: {
      service: "workflow", action: "workflow.task.resubmit", resourceType: instance.refType ?? "workflow_task",
      resourceId: instance.refId ?? p.id, outcome: "success", taskId: p.id, instanceId: p.instanceId,
    },
  });
  await spawnTask(tx, msg, instance, p.nodeKey ?? origKey, node, "resubmitted");
}

// ---------------------------------------------------------------------------
// Helpers: dot-path resolution for message/decision/MI context lookups
// ---------------------------------------------------------------------------

function resolveDotPath(ctx: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc !== null && acc !== undefined && typeof acc === "object" && Object.prototype.hasOwnProperty.call(acc, key)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, ctx);
}

// ---------------------------------------------------------------------------
// 12 — Multi-instance task handler
// ---------------------------------------------------------------------------

async function handleMultiInstance(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  fromNode: string,
  node: {
    nodeKey: string; name: string; roleRef: string | null; slaMinutes: number | null;
    nodeType?: string; timerMinutes?: number | null;
    assignStrategy?: string | null; assignRef?: string | null;
    multiInstanceCollection?: string | null;
    multiInstanceMode?: string | null;
    multiInstanceCompletion?: string | null;
  },
  action: string,
): Promise<void> {
  const context = normalizeContext(instance.context);
  const collectionPath = node.multiInstanceCollection!;
  const collection = resolveDotPath(context, collectionPath);

  // Validate: must be a non-empty array
  if (!Array.isArray(collection) || collection.length === 0) {
    log.warn({ instanceId: instance.id, nodeKey: node.nodeKey, collectionPath }, "multi-instance: collection not an array or empty — advancing past node");
    await instanceRepo.updateCurrentNode(tx, instance.id, node.nodeKey, msg.actorId);
    await advanceFrom(tx, msg, instance, node.nodeKey, "advance");
    return;
  }

  // Cap fan-out
  if (collection.length > MAX_MI_TASKS) {
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: node.nodeKey, action: "mi_error", decision: null, actorId: msg.actorId,
      detail: { reason: "collection_exceeds_cap", size: collection.length, max: MAX_MI_TASKS },
    });
    await completeInstance(tx, msg, instance, "reject");
    return;
  }

  await instanceRepo.updateCurrentNode(tx, instance.id, node.nodeKey, msg.actorId);
  const multiInstanceParentId = randomUUID();
  const mode = node.multiInstanceMode ?? "parallel";

  if (mode === "sequential") {
    // Spawn only the first task
    await spawnMiTask(tx, msg, instance, fromNode, node, action, multiInstanceParentId, 0, collection[0]);
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: node.nodeKey, action: "mi_start", decision: null, actorId: msg.actorId,
      detail: { mode: "sequential", collectionSize: collection.length, multiInstanceParentId },
    });
  } else {
    // Parallel: spawn all N tasks
    for (let i = 0; i < collection.length; i++) {
      await spawnMiTask(tx, msg, instance, fromNode, node, action, multiInstanceParentId, i, collection[i]);
    }
    await historyRepo.record(tx, {
      tenantId: instance.tenantId, instanceId: instance.id, taskId: null,
      fromNode, toNode: node.nodeKey, action: "mi_start", decision: null, actorId: msg.actorId,
      detail: { mode: "parallel", collectionSize: collection.length, multiInstanceParentId },
    });
  }
}

async function spawnMiTask(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  fromNode: string,
  node: {
    nodeKey: string; name: string; roleRef: string | null; slaMinutes: number | null;
    assignStrategy?: string | null; assignRef?: string | null;
  },
  action: string,
  multiInstanceParentId: string,
  index: number,
  element: unknown,
): Promise<void> {
  const newTaskId = randomUUID();
  const dueAt = computeDueAt(node.slaMinutes);
  const assigneeId = (node.assignStrategy && node.assignStrategy !== "none")
    ? await resolveAssignee(tx, instance.tenantId, node.roleRef ?? null, node.assignStrategy, node.assignRef ?? null)
    : null;

  await repo.insert(tx, {
    id: newTaskId,
    tenantId: instance.tenantId,
    instanceId: instance.id,
    name: `${node.name} [${index}]`,
    status: "pending",
    roleRef: node.roleRef,
    nodeKey: node.nodeKey,
    refType: instance.refType,
    refId: instance.refId,
    dueAt,
    multiInstanceIndex: index,
    multiInstanceParentId,
    ...(assigneeId ? { assigneeId } : {}),
    createdBy: msg.actorId,
    updatedBy: msg.actorId,
    version: 1,
  });
  // Inject the MI element into instance context for this task. We store it in
  // the instance context as _miElement (overwritten per task in sequential mode;
  // in parallel each task reads at spawn time through the history detail).
  await (tx as Parameters<typeof enqueue>[0]).execute(
    sql`UPDATE workflow.instances SET context = COALESCE(context, '{}'::jsonb) || ${JSON.stringify({ _miElement: element, _miIndex: index })}::jsonb WHERE id = ${instance.id}`,
  );
  await emit(tx, msg, EVENTS.taskAssigned, {
    taskId: newTaskId,
    instanceId: instance.id,
    name: `${node.name} [${index}]`,
    roleRef: node.roleRef,
    refType: instance.refType,
    refId: instance.refId,
    multiInstanceIndex: index,
    multiInstanceParentId,
  }, "assign_task", newTaskId, {
    recipient: node.roleRef ?? instance.id,
    variables: {
      taskId: newTaskId,
      instanceId: instance.id,
      summary: `Task assigned: ${node.name} [${index}]`,
      link: `/workflow/tasks/${newTaskId}`,
    },
  });
}

// ---------------------------------------------------------------------------
// 12 — Multi-instance completion handling
// ---------------------------------------------------------------------------

async function handleMiCompletion(
  tx: Tx,
  msg: CommandEnvelope,
  instance: InstanceRow,
  completedTask: CompletePayload,
): Promise<boolean> {
  // Check if this task is part of a multi-instance group
  const taskRow = await repo.findByIdTx(tx, completedTask.id, completedTask.tenantId);
  if (!taskRow?.multiInstanceParentId) return false;

  const miParentId = taskRow.multiInstanceParentId;
  const nodeKey = taskRow.nodeKey ?? instance.currentNode ?? "";
  const node = await defRepo.findNodeByKeyTx(tx, instance.definitionId!, nodeKey);
  if (!node) return false;

  const completionCondition = node.multiInstanceCompletion ?? "all";
  const mode = node.multiInstanceMode ?? "parallel";

  // Count open + completed MI tasks with same parent.
  const allSiblings = await (tx as typeof db).select().from(tasksTable)
    .where(and(
      eq(tasksTable.instanceId, instance.id),
      eq(tasksTable.multiInstanceParentId, miParentId),
    ))
    .limit(MAX_MI_TASKS + 10);

  const openCount = allSiblings.filter((t) => t.status === "pending").length;
  const completedCount = allSiblings.filter((t) => t.status === "completed").length;

  // Sequential mode: spawn next task if there are more elements
  if (mode === "sequential" && openCount === 0) {
    const context = normalizeContext(instance.context);
    const collectionPath = node.multiInstanceCollection ?? "";
    const collection = resolveDotPath(context, collectionPath);
    if (Array.isArray(collection) && completedCount < collection.length) {
      // Spawn next sequential task
      const nextIndex = completedCount;
      await spawnMiTask(tx, msg, instance, nodeKey, node, "mi_sequential", miParentId, nextIndex, collection[nextIndex]);
      return true; // handled — don't advance yet
    }
  }

  // Evaluate completion condition
  let shouldAdvance = false;
  if (completionCondition === "all") {
    shouldAdvance = openCount === 0;
  } else if (completionCondition === "first") {
    shouldAdvance = true; // any one completes → advance
    // Cancel all sibling MI tasks
    if (openCount > 0) {
      for (const t of allSiblings) {
        if (t.status === "pending" && t.id !== completedTask.id) {
          await repo.markCompleted(tx, t.id, t.tenantId, SYSTEM_ACTOR_ID, "cancelled", true);
        }
      }
    }
  } else if (completionCondition.startsWith("n_of_m:")) {
    const nRequired = parseInt(completionCondition.split(":")[1] ?? "1", 10);
    shouldAdvance = completedCount >= nRequired;
    // Cancel remaining if threshold met
    if (shouldAdvance && openCount > 0) {
      for (const t of allSiblings) {
        if (t.status === "pending" && t.id !== completedTask.id) {
          await repo.markCompleted(tx, t.id, t.tenantId, SYSTEM_ACTOR_ID, "cancelled", true);
        }
      }
    }
  }

  if (shouldAdvance) {
    await advanceFrom(tx, msg, instance, nodeKey, "advance");
  }
  return true; // This was an MI task — handled regardless of advance
}

async function dispatchDomainApprove(
  tx: unknown,
  msg: CommandEnvelope,
  refType: string,
  refId: string,
): Promise<void> {
  const t = tx as Parameters<typeof enqueue>[0];
  const map: Record<string, { topic: string; idKey: string }> = {
    leave_app: { topic: DISPATCH.leaveApprove, idKey: "id" },
    payroll_run: { topic: DISPATCH.payrollRunApprove, idKey: "id" },
    procurement_indent: { topic: DISPATCH.indentApprove, idKey: "id" },
    procurement_po: { topic: DISPATCH.poApprove, idKey: "id" },
    // B9-wf1: procurement resolves the amendment's PO from the amendment id.
    procurement_plan: { topic: DISPATCH.planApprove, idKey: "id" },
    procurement_po_amendment: { topic: DISPATCH.poAmendmentApprove, idKey: "amendmentId" },
    estab_file: { topic: DISPATCH.fileApprove, idKey: "fileId" },
    asset_disposal: { topic: DISPATCH.assetDisposeApprove, idKey: "pendingId" },
  };
  const cfg = map[refType];
  if (!cfg) return;
  await enqueue(t, {
    topic: cfg.topic,
    eventType: cfg.topic,
    tenantId: msg.tenantId,
    actorId: msg.actorId,
    correlationId: msg.correlationId,
    payload: { [cfg.idKey]: refId, tenantId: msg.tenantId, approvedBy: msg.actorId },
  });
}

/**
 * UAT T-EDGE TE-08: a human decision (HTTP path, `authz` set) that the consumer could not apply
 * because the task / instance was already decided (parallel approval) or is no longer active.
 * Recorded as an audit row and told to that checker in-app, so the 202 they got is not the last
 * word (the synchronous 409 TASK_ALREADY_DECIDED covers the non-racing case). Engine/system
 * completions carry no authz and are not notified.
 */
async function notifyLateDecision(tx: unknown, msg: CommandEnvelope, p: CompletePayload, decision: string, reason: string): Promise<void> {
  if (!p.authz) return;
  const t = tx as Parameters<typeof enqueue>[0];
  const text = reason === "already_decided"
    ? "it had already been decided by another officer"
    : reason === "authority_escalated"
      ? "the amount exceeds your approval authority and it was escalated to the officer whose limit covers it"
      : reason === "authority_amount_invalid"
        ? "the amount on the record could not be read, so your approval authority cannot be checked"
        : reason === "authority_none"
        ? "you hold no approval authority limit for this amount"
        : reason === "authority_exceeded"
        ? "the amount exceeds your approval authority and no higher office is configured to cover it"
        : `the workflow is ${reason.replace(/^instance_/, "")}`;
  await enqueue(t, {
    topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: { service: "workflow", action: "task.complete.refused", resourceType: "workflow_task", resourceId: p.id, outcome: "denied", reason: reason.toUpperCase() },
  });
  await enqueue(t, {
    topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
    tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
    payload: buildNotificationPayload({
      eventType: "workflow.task.decision_not_applied",
      recipient: msg.actorId,
      recipientId: msg.actorId,
      channel: "in_app",
      variables: {
        taskId: p.id,
        instanceId: p.instanceId,
        decision,
        status: `rejected: ${text}`,
        summary: `Your decision (${decision}) on "${p.name}" was not applied: ${text}.`,
        link: `/workflow/tasks/${p.id}`,
      },
    }),
  });
}

async function emit(tx: unknown, msg: CommandEnvelope, eventType: string, payload: Record<string, unknown>, action: string, resourceId: string, notify?: { recipient: string; variables: Record<string, string> }): Promise<void> {
  const t = tx as Parameters<typeof enqueue>[0];
  await enqueue(t, { topic: eventType, eventType, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload });
  if (notify) {
    await enqueue(t, {
      topic: NOTIFICATION_SEND, eventType: NOTIFICATION_SEND,
      tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId,
      payload: buildNotificationPayload({
        eventType,
        recipient: notify.recipient,
        variables: notify.variables,
      }),
    });
  }
  await enqueue(t, { topic: AUDIT_TOPIC, eventType: AUDIT_TOPIC, tenantId: msg.tenantId, actorId: msg.actorId, correlationId: msg.correlationId, payload: { service: "workflow", action, resourceType: "task", resourceId, outcome: "success" } });
}
