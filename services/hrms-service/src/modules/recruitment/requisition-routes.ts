import { randomUUID } from "node:crypto";
import { publishF3Write } from "../../shared/f3-publish.js";
/**
 * Recruitment Requisition routes (checklist "Job requisition", R-RA-0048..0062).
 *
 *   POST  /v1/hrms/requisitions                      create (draft)
 *   GET   /v1/hrms/requisitions[?status=]            list (confidential-aware)
 *   GET   /v1/hrms/requisitions/:id                  read
 *   PATCH /v1/hrms/requisitions/:id                  edit (draft/returned only)
 *   GET   /v1/hrms/requisitions/:id/approvals        approval audit history
 *   POST  /v1/hrms/requisitions/:id/submit           draft/returned -> pending_approval
 *   POST  /v1/hrms/requisitions/:id/approve          advance the approval chain
 *   POST  /v1/hrms/requisitions/:id/return           return for correction (comments)
 *   POST  /v1/hrms/requisitions/:id/hold | /reopen   hold / reopen
 *   POST  /v1/hrms/requisitions/:id/cancel | /close  cancel / close (reason)
 *   POST  /v1/hrms/requisitions/:id/clone            clone into a fresh draft
 *   POST  /v1/hrms/requisitions/:id/publish          approved -> published (job opening)
 */
import type { FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import {
  DEFAULT_GOVT_CHAIN,
  currentStageRole,
  DEPARTMENT_BOUND_APPROVER_ROLES,
  isFinalStage,
  canPublish,
  isEditable,
  cloneFields,
  type ApprovalStage,
} from "./requisition-domain.js";
import * as repo from "./requisition-repo.js";
import type { RequisitionRow } from "./requisition-schema.js";
import { resolveDeptScope, type DeptScope } from "./dept-scope.js";
import { postingWindowError } from "./validators.js";

const HR_ROLES = ["hr_admin", "hr_officer", "super_admin"];
const ADMIN_ROLES = ["hr_admin", "super_admin"];
const CREATE_ROLES = [...HR_ROLES, "hiring_manager", "manager"];
// Roles that may appear as an approval-chain stage. A chain cannot invent an
// arbitrary role, and a non-privileged creator cannot supply a custom chain at
// all — both defeat the mandatory maker-checker routing otherwise.
const KNOWN_APPROVER_ROLES = new Set([
  "hiring_manager", "hr_admin", "hr_officer", "finance_officer",
  "competent_authority", "department_head", "super_admin",
]);

// Read access (list / detail / approval history). Chain approver roles (finance_officer, competent_authority, ...)
// may call these, but WHAT they can see is still narrowed by assertCanView / listRequisitions to their own
// department, their own creations and requisitions pending at THEIR stage (UAT D1).
const VIEW_ROLES = [...CREATE_ROLES, ...KNOWN_APPROVER_ROLES];

function validateChain(chain: ApprovalStage[]): void {
  if (!Array.isArray(chain) || chain.length === 0) {
    throw new HttpError(400, "INVALID_CHAIN", "approval chain must have at least one stage");
  }
  for (const s of chain) {
    if (!KNOWN_APPROVER_ROLES.has(s.role)) {
      throw new HttpError(400, "INVALID_CHAIN_ROLE", `unknown approver role '${s.role}'`);
    }
  }
  // A multi-stage chain must involve more than one approver FUNCTION — this
  // blocks a degenerate rubber-stamp chain (e.g. [hr_admin, hr_admin]) that,
  // combined with segregation of duties, would otherwise just need two people of
  // the same function. NOTE: mandatory-stage COVERAGE for a given org type (e.g.
  // Government hiring must include Finance + Competent Authority, R-RA-0053) is an
  // org-policy concern enforced by the DEFAULT_GOVT_CHAIN and org onboarding, not
  // hard-coded here — the module also serves PSU / Section-8 / private tenants
  // whose legitimate chains differ.
  if (chain.length > 1 && new Set(chain.map((s) => s.role)).size < 2) {
    throw new HttpError(400, "INVALID_CHAIN", "a multi-stage approval chain must involve more than one approver role");
  }
}

const idParam = z.object({ id: z.string().uuid() });
const stageSchema = z.array(z.object({ stage: z.string().min(1).max(64), role: z.string().min(1).max(48) })).max(10);

function jsonSafe(v: unknown): unknown {
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = jsonSafe(val);
    return out;
  }
  return v;
}

const reqBody = z.object({
  title: z.string().min(1).max(200),
  positionId: z.string().uuid().optional(),
  sourceManpowerReqId: z.string().uuid().optional(),
  reason: z.string().max(4000).optional(),
  employmentType: z.string().min(1).max(24).default("permanent"),
  recruitmentMode: z.enum(["direct", "deputation", "absorption", "promotion", "contract", "consultant"]).default("direct"),
  campaignType: z.enum(["direct", "campus", "walkin", "referral", "lateral", "apprenticeship", "mass"]).default("direct"),
  departmentId: z.string().uuid().optional(),
  designationId: z.string().uuid().optional(),
  grade: z.string().max(48).optional(),
  location: z.string().max(200).optional(),
  vacancies: z.coerce.number().int().positive().default(1),
  experienceMinYears: z.coerce.number().int().min(0).max(60).default(0),
  qualification: z.string().max(1000).optional(),
  skills: z.string().max(4000).optional(),
  reservation: z.record(z.coerce.number().int().min(0)).default({}),
  budgetMinor: z.coerce.number().int().min(0).optional(),
  confidential: z.boolean().default(false),
  agencyId: z.string().uuid().optional(),
  targetHireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  slaDays: z.coerce.number().int().min(0).max(3650).optional(),
  approvalChain: stageSchema.optional(),
});

export async function requisitionRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/hrms/requisitions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CREATE_ROLES);
    const b = reqBody.parse(req.body);
    const id = randomUUID();
    // Only privileged (HR/super) admins may supply a custom approval chain — a
    // hiring manager cannot route their own requisition through a chain of their
    // own choosing. Everyone else gets the mandatory default government chain.
    const privileged = ctx.roles.some((r: string) => ADMIN_ROLES.includes(r));
    if (b.approvalChain && !privileged) throw new HttpError(403, "CHAIN_NOT_ALLOWED", "only HR admins may set a custom approval chain");
    const chain: ApprovalStage[] = b.approvalChain ?? DEFAULT_GOVT_CHAIN;
    validateChain(chain);
    await publishF3Write(ctx, "recruitment_requisition_routes__0", id, { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });
    return reply.code(201).send({ id, requisitionNo: reqNo(id), status: "draft" }) as any;
    function reqNo(x: string) { return `REQ-${x.slice(0, 8).toUpperCase()}`; }
  });

  app.get("/v1/hrms/requisitions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VIEW_ROLES);
    // UAT S8: limit / offset were silently ignored (hard cap of 200, no paging, no total).
    const q = z.object({
      status: z.string().max(20).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    const privileged = ctx.roles.some((r: string) => ADMIN_ROLES.includes(r));
    const deptScope = await resolveDeptScope(req, ctx);
    const listOpts = { ...(q.status ? { status: q.status } : {}), privileged, viewerId: ctx.actorId, deptScope, approverRoles: (ctx.roles as string[]).filter((r) => !DEPARTMENT_BOUND_APPROVER_ROLES.includes(r)) };
    const [data, total] = await Promise.all([repo.listRequisitions(ctx.tenantId, listOpts, q.limit, q.offset), repo.countRequisitions(ctx.tenantId, listOpts)]);
    return reply.send(jsonSafe({ data, total, limit: q.limit, offset: q.offset }));
  });

  app.get("/v1/hrms/requisitions/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VIEW_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    assertCanView(ctx, r, await resolveDeptScope(req, ctx), { approverAccess: true });
    return reply.send(jsonSafe(r));
  });

  app.get("/v1/hrms/requisitions/:id/approvals", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VIEW_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    assertCanView(ctx, r, await resolveDeptScope(req, ctx), { approverAccess: true });
    return reply.send(jsonSafe({ data: await repo.listApprovals(ctx.tenantId, id) }));
  });

  app.patch("/v1/hrms/requisitions/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CREATE_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    assertCanView(ctx, r, await resolveDeptScope(req, ctx)); // a confidential requisition cannot be edited (or un-hidden) by a non-privileged non-creator; department-scoped callers similarly cannot edit another department's requisition
    if (!isEditable(r.status)) throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}'; only draft/returned are editable`);
    const b = reqBody.partial().parse(req.body ?? {});
    const patch: Record<string, unknown> = { updatedBy: ctx.actorId };
    for (const k of ["title", "reason", "employmentType", "recruitmentMode", "campaignType", "grade", "location",
      "vacancies", "experienceMinYears", "qualification", "skills", "reservation", "confidential", "targetHireDate", "slaDays"] as const) {
      if ((b as Record<string, unknown>)[k] !== undefined) patch[k] = (b as Record<string, unknown>)[k];
    }
    if (b.budgetMinor != null) patch.budgetMinor = BigInt(b.budgetMinor);
    if (b.approvalChain !== undefined) {
      const privileged = ctx.roles.some((role: string) => ADMIN_ROLES.includes(role));
      if (!privileged) throw new HttpError(403, "CHAIN_NOT_ALLOWED", "only HR admins may change the approval chain");
      validateChain(b.approvalChain);
      patch.approvalChain = b.approvalChain;
    }
    await publishF3Write(ctx, "recruitment_requisition_routes__1", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });
    return reply.send({ id, status: r.status }) as any;
  });

  app.post("/v1/hrms/requisitions/:id/submit", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CREATE_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    // HIGH finding: this route had NO ownership/department check at all --
    // a department-scoped manager/hiring_manager could submit another
    // department's requisition into the approval pipeline.
    assertCanView(ctx, r, await resolveDeptScope(req, ctx));
    if (r.status !== "draft" && r.status !== "returned") throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', cannot submit`);
    const chain = r.approvalChain as ApprovalStage[];
    if (!Array.isArray(chain) || chain.length === 0) throw new HttpError(400, "NO_APPROVAL_CHAIN", "requisition has no approval chain configured");
    await publishF3Write(ctx, "recruitment_requisition_routes__2", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });
    return reply.send(jsonSafe({ id, status: "pending_approval", currentStage: 0 })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/approve", async (req, reply) => {
    const ctx = resolveContext(req);
    const { id } = idParam.parse(req.params);
    z.object({ comments: z.string().max(2000).optional() }).parse(req.body ?? {});
    const r = await mustReq(ctx.tenantId, id);
    // HIGH finding: this route (like /return below) had NO department-scoping
    // check at all — only the stage-role gate further down. A department-
    // scoped hiring_manager (DEFAULT_GOVT_CHAIN's own stage-0 role) could
    // approve ANY other department's requisition merely by holding that role
    // tenant-wide. Both checks must now pass: the caller needs the correct
    // stage role (below) AND (for non-HR/non-admin roles) to be scoped to
    // this requisition's department — mirrors how /submit and /clone above
    // already combine assertCanView with their own state/role checks.
    assertCanView(ctx, r, await resolveDeptScope(req, ctx), { approverAccess: true });
    if (r.status !== "pending_approval") throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', not pending approval`);
    const chain = r.approvalChain as ApprovalStage[];
    const role = currentStageRole(chain, r.currentStage);
    if (!role) throw new HttpError(409, "NO_STAGE", "no active approval stage");
    // Only the role configured for the current stage (or super_admin) may act.
    requireRole(ctx, [role, "super_admin"]);
    // Segregation of duties (maker-checker): the requisition's creator can never
    // approve their own requisition, and no single person may clear more than one
    // stage — so an N-stage chain requires N distinct, non-creator approvers.
    if (r.createdBy === ctx.actorId) {
      throw new HttpError(409, "SOD_VIOLATION", "the requisition creator cannot approve their own requisition");
    }
    if (await repo.actorAlreadyApproved(ctx.tenantId, id, ctx.actorId, r.submittedAt as Date | null)) {
      throw new HttpError(409, "SOD_VIOLATION", "you have already approved an earlier stage of this requisition");
    }
    const final = isFinalStage(chain, r.currentStage);
    await publishF3Write(ctx, "recruitment_requisition_routes__3", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });
    return reply.send(jsonSafe({ id, status: final ? "approved" : "pending_approval", currentStage: final ? r.currentStage : r.currentStage + 1 })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/return", async (req, reply) => {
    const ctx = resolveContext(req);
    const { id } = idParam.parse(req.params);
    z.object({ comments: z.string().min(1).max(2000) }).parse(req.body ?? {}); // mandatory (R-RA-0054)
    const r = await mustReq(ctx.tenantId, id);
    // HIGH finding: department scoping, same gap and same fix as /approve above.
    assertCanView(ctx, r, await resolveDeptScope(req, ctx), { approverAccess: true });
    if (r.status !== "pending_approval") throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', not pending approval`);
    const chain = r.approvalChain as ApprovalStage[];
    const role = currentStageRole(chain, r.currentStage);
    if (!role) throw new HttpError(409, "NO_STAGE", "no active approval stage");
    requireRole(ctx, [role, "super_admin"]);
    await publishF3Write(ctx, "recruitment_requisition_routes__4", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> });
    return reply.send(jsonSafe({ id, status: "returned" })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/hold", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    z.object({ reason: z.string().min(1).max(2000) }).parse(req.body ?? {});
    const r = await mustReq(ctx.tenantId, id);
    if (r.status !== "pending_approval" && r.status !== "approved") throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', cannot hold`);
    await publishF3Write(ctx, "recruitment_requisition_routes__5", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> })
    return reply.send(jsonSafe({ id, status: "on_hold" })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/reopen", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    if (r.status !== "on_hold") throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', not on hold`);
    // Restore to where it was: fully approved runs resume 'approved', else back to pending.
    const restored = r.approvedAt ? "approved" : "pending_approval";
    await publishF3Write(ctx, "recruitment_requisition_routes__6", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> })
    return reply.send(jsonSafe({ id, status: restored })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/cancel", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    z.object({ reason: z.string().min(1).max(2000) }).parse(req.body ?? {});
    const r = await mustReq(ctx.tenantId, id);
    if (r.status === "published" || r.status === "cancelled" || r.status === "closed") {
      throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', cannot cancel`);
    }
    await publishF3Write(ctx, "recruitment_requisition_routes__7", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> })
    return reply.send(jsonSafe({ id, status: "cancelled" })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/close", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, HR_ROLES);
    const { id } = idParam.parse(req.params);
    z.object({ reason: z.string().min(1).max(2000) }).parse(req.body ?? {});
    const r = await mustReq(ctx.tenantId, id);
    if (r.status !== "approved" && r.status !== "published" && r.status !== "on_hold") {
      throw new HttpError(409, "WRONG_STATE", `requisition is '${r.status}', cannot close`);
    }
    await publishF3Write(ctx, "recruitment_requisition_routes__8", randomUUID(), { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> })
    return reply.send(jsonSafe({ id, status: "closed" })) as any;
  });

  app.post("/v1/hrms/requisitions/:id/clone", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, CREATE_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    assertCanView(ctx, r, await resolveDeptScope(req, ctx));
    const newId = randomUUID();
    cloneFields(r as unknown as Record<string, unknown>);
    await publishF3Write(ctx, "recruitment_requisition_routes__9", newId, { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> })
    return reply.code(201).send({ id: newId, clonedFrom: id, status: "draft" }) as any;
  });

  app.post("/v1/hrms/requisitions/:id/publish", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const { id } = idParam.parse(req.params);
    const r = await mustReq(ctx.tenantId, id);
    // R-RA-0056: publication is blocked until the requisition is fully approved.
    if (!canPublish(r.status)) throw new HttpError(409, "NOT_APPROVED", `requisition is '${r.status}', not fully approved — cannot publish`);
    if (!r.departmentId) throw new HttpError(400, "MISSING_DEPARTMENT", "a department is required to publish a job opening");
    // UAT D3: optional explicit application deadline (defaults to 30 days from today in the consumer).
    const pub = z.object({ closesAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body ?? {});
    const windowErr = postingWindowError(undefined, pub.closesAt);
    if (windowErr) throw new HttpError(422, "INVALID_CLOSES_AT", windowErr.message);
    const openingId = randomUUID();
    await publishF3Write(ctx, "recruitment_requisition_routes__10", openingId, { body: (req.body as Record<string, unknown>) ?? {}, params: req.params as Record<string, unknown>, query: req.query as Record<string, unknown> })
    return reply.send(jsonSafe({ id, status: "published", publishedOpeningId: openingId })) as any;
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({
        code: "VALIDATION_FAILED", message: "invalid request", correlationId,
        fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      });
    }
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.code, message: err.message, correlationId });
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId });
  });

  async function mustReq(tenantId: string, id: string): Promise<RequisitionRow> {
    const r = await repo.findRequisition(tenantId, id);
    if (!r) throw new HttpError(404, "NOT_FOUND", "requisition not found");
    return r;
  }
  /**
   * UAT D1: is the caller the pending approver of this requisition -- i.e. does it hold the role of the
   * CURRENT stage of its approval chain while it is pending approval? Offer approvals have no department
   * scoping, so cross-department stages (finance, legal, competent authority) could never be cleared here.
   * Deliberately narrow: only the current stage's role, only while pending_approval.
   */
  function isPendingApprover(ctx: { roles: string[] }, r: RequisitionRow): boolean {
    if (r.status !== "pending_approval") return false;
    const role = currentStageRole((r.approvalChain ?? []) as ApprovalStage[], r.currentStage);
    return role !== null && !DEPARTMENT_BOUND_APPROVER_ROLES.includes(role) && ctx.roles.includes(role);
  }
  function assertCanView(ctx: { roles: string[]; actorId: string }, r: RequisitionRow, deptScope: DeptScope, opts: { approverAccess?: boolean } = {}): void {
    if (r.confidential) {
      const privileged = ctx.roles.some((role) => ADMIN_ROLES.includes(role));
      if (!privileged && r.createdBy !== ctx.actorId) {
        throw new HttpError(404, "NOT_FOUND", "requisition not found"); // hide existence of confidential reqs
      }
    }
    // HIGH finding: department scoping. A department-scoped (non-tenant-wide)
    // caller may only act on a requisition tied to their own department, or
    // one they created themselves (own creations are always visible/editable
    // regardless of department resolution). Same "hide existence" 404 the
    // confidentiality check above already uses, for consistency within this
    // file -- a requisition's existence (title, that a dept is hiring at
    // all) is exactly the kind of thing confidentiality already treats as
    // sensitive here, so department-scope denial gets the same treatment
    // rather than a 403 that would confirm the row exists.
    if (!deptScope.tenantWide && r.createdBy !== ctx.actorId && !(opts.approverAccess && isPendingApprover(ctx, r))) {
      if (!r.departmentId || r.departmentId !== deptScope.departmentId) {
        throw new HttpError(404, "NOT_FOUND", "requisition not found");
      }
    }
  }
}
