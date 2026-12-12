import type { FastifyInstance } from "fastify";
import { ZodError, z } from "zod";
import { listQuerySchema, acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted, sendValidated } from "@civitasone/schemas/validate";
import { zodFieldErrors } from "@civitasone/schemas/http";
import type { RequestContext } from "@civitasone/types";
import { resolveContext, requireRole, requirePermissionKey, HttpError } from "../../shared/context.js";
import { replyIfRateLimited } from "../../shared/rate-limit-error.js";
import { idParam, taskViewSchema, completeTaskBody, assignTaskBody, bulkCompleteBody, openTaskRefsBody } from "./validators.js";
import { paginatedSchema } from "@civitasone/schemas/common";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import * as repo from "./repo.js";
import * as delegationRepo from "../delegations/repo.js";
import type { DelegatedScope } from "../delegations/schema.js";

const tasksListSchema = paginatedSchema(taskViewSchema);

export const TASK_ROUTE_ROLES = [
  "workflow_user", "workflow_admin", "super_admin", "hr_admin", "manager",
  "payroll_admin", "procurement_admin", "procurement_officer",
  "estab_officer", "estab_admin", "estab_section_officer", "estab_under_secretary", "estab_deputy_secretary",
];

const ASSIGN_ROLES = ["workflow_admin", "super_admin", "tenant_admin"];

// Per-refType domain permission gate, shared by single + bulk completion so a
// bulk-complete cannot bypass the per-task approve permission.
const REF_PERMISSION: Record<string, string> = {
  leave_app: "hrms.leave.approve",
  payroll_run: "payroll.run.approve",
  procurement_indent: "procurement.indent.approve",
  procurement_po: "procurement.po.approve",
  // B9-wf1: granted to procurement_admin (scripts/seed-rbac-policy-store.ts), matching procurement APPROVE_ROLES.
  procurement_plan: "procurement.plan.approve",
  procurement_po_amendment: "procurement.po_amendment.approve",
};

async function requireTaskPermission(ctx: RequestContext, refType: string | null | undefined): Promise<void> {
  const key = refType ? REF_PERMISSION[refType] : undefined;
  if (key) await requirePermissionKey(ctx, key);
}

export async function taskRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/workflow/tasks", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TASK_ROUTE_ROLES);
    const q = listQuerySchema.extend({
      status: z.string().optional(),
      // D1 (FE↔BE high ROI) — scope the task list to one instance.
      instanceId: z.string().uuid().optional(),
      // GAP-PROCUREMENT-APPROVALS-01: server-side module scoping. Repeatable
      // (`?refType=a&refType=b`) so a module queue (procurement's four refTypes)
      // is filtered BEFORE limit/offset instead of being cut out of a tenant-wide
      // first page client-side. Narrowing only: it can never widen the role scope.
      refType: z.union([z.string().min(1).max(64), z.array(z.string().min(1).max(64)).max(20)]).optional(),
    }).parse(req.query);
    const listOpts: { status?: string; roles?: string[]; actorId?: string; instanceId?: string; refTypes?: string[]; delegated?: DelegatedScope } = { actorId: ctx.actorId };
    if (q.status !== undefined) listOpts.status = q.status;
    if (q.instanceId !== undefined) listOpts.instanceId = q.instanceId;
    if (q.refType !== undefined) listOpts.refTypes = Array.isArray(q.refType) ? q.refType : [q.refType];
    if (ctx.roles.length) listOpts.roles = ctx.roles;
    // N-X1: tasks delegated to the caller (an active delegation) are part of their pending inbox.
    const delegated = await delegationRepo.delegatedScope(ctx.tenantId, ctx.actorId);
    if (delegated.delegatorIds.length) listOpts.delegated = delegated;
    // UAT #2445 review item 2: an instance's task list only for its participants.
    if (q.instanceId !== undefined && !(await repo.canViewInstance(ctx.tenantId, q.instanceId, ctx.roles, ctx.actorId, delegated))) {
      throw new HttpError(404, "NOT_FOUND", "instance not found");
    }
    sendValidated(reply, tasksListSchema, await queries.listTasks(ctx.tenantId, q.limit, q.offset, listOpts));
  });

  // GAP-HR-LEAVE-APPROVALS-04: internal read for hrms-service. Only a
  // service-account context (x-internal + INTERNAL_SERVICE_SECRET) may call it
  // -- an end user's token is refused, so this can never be used to probe which
  // records someone else holds tasks on.
  app.post("/v1/workflow/internal/open-task-refs", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ["service_account"]);
    if (ctx.actorType !== "service_account") throw new HttpError(403, "FORBIDDEN", "internal service call only");
    const body = openTaskRefsBody.parse(req.body ?? {});
    const refIds = await queries.openTaskRefIds(ctx.tenantId, body.refType, body.refIds, body.actorId, body.roles);
    return reply.send({ refIds });
  });

  app.post("/v1/workflow/tasks/:id/complete", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TASK_ROUTE_ROLES);
    const { id } = idParam.parse(req.params);
    const body = completeTaskBody.parse(req.body ?? {});
    const task = await queries.getTask(id, ctx.tenantId);
    await requireTaskPermission(ctx, task?.refType);
    return sendAccepted(reply, acceptedResponseSchema, await commands.completeTask(ctx, id, body.decision, body.reason));
  });

  // P1-1 — claim an unassigned task (any role-holder who can see it). Synchronous.
  app.post("/v1/workflow/tasks/:id/claim", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TASK_ROUTE_ROLES);
    const { id } = idParam.parse(req.params);
    const claimed = await commands.claimTask(ctx, id);
    return sendValidated(reply, taskViewSchema, claimed);
  });

  // P1-1 — assign a task to a specific user (admin only). Synchronous.
  app.post("/v1/workflow/tasks/:id/assign", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ASSIGN_ROLES);
    const { id } = idParam.parse(req.params);
    const body = assignTaskBody.parse(req.body ?? {});
    const assigned = await commands.assignTask(ctx, id, body.assigneeId, body.reassign ?? false);
    return sendValidated(reply, taskViewSchema, assigned);
  });

  // P1-3 — bulk-complete. Per-task domain permission gate + the per-task
  // completeTask command (role-on-task + SoD + assignee + instance-active).
  app.post("/v1/workflow/tasks/bulk-complete", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TASK_ROUTE_ROLES);
    const body = bulkCompleteBody.parse(req.body ?? {});
    const results: commands.BulkResult[] = [];
    const toRun: string[] = [];
    // Pre-gate the per-task domain permission; a permission failure for one task
    // is reported per-id without aborting the batch.
    for (const id of body.taskIds) {
      try {
        const task = await queries.getTask(id, ctx.tenantId);
        await requireTaskPermission(ctx, task?.refType);
        toRun.push(id);
      } catch (err) {
        if (err instanceof HttpError) results.push({ id, ok: false, code: err.code, message: err.message });
        else results.push({ id, ok: false, code: "INTERNAL", message: "internal error" });
      }
    }
    const completed = await commands.bulkComplete(ctx, toRun, body.decision);
    // preserve input order in the response
    const byId = new Map([...results, ...completed].map((r) => [r.id, r]));
    return reply.send({ data: body.taskIds.map((id) => byId.get(id)) });
  });

  app.setErrorHandler((err, req, reply) => {
    const rateLimited = replyIfRateLimited(err, req, reply);
    if (rateLimited) return rateLimited;
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "invalid request", correlationId, retryable: false, fieldErrors: zodFieldErrors(err.issues) });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ ...(err.details ?? {}), code: err.code, message: err.message, correlationId, retryable: false });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
