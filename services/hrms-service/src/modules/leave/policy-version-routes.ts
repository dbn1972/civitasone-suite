/**
 * Effective-dated leave policy versions (migration 0275).
 *
 *  GET  /v1/hrms/admin/leave-policy-versions[?leaveTypeCode=]  history (every version of every status + the built-in baseline)
 *  POST /v1/hrms/admin/leave-policy-versions                   maker: propose a NEW version (202, pending)
 *  POST /v1/hrms/admin/leave-policy-versions/:id/decide        checker: approve / reject (a DIFFERENT admin, 202)
 *  GET  /v1/hrms/leave/policy/resolve?leaveTypeCode=&asOf=     the version that applies on a date
 *
 * Writes answer 202 and are applied by policy-version-consumer.ts; the routes pre-check what they can so a
 * doomed request answers 4xx instead of a false 202.
 */
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { sendAccepted } from "@civitasone/schemas/validate";
import { istToday } from "@civitasone/schemas/validators";
import { resolveContext, requireRole, HttpError } from "../../shared/context.js";
import { scopedRead } from "../../shared/db.js";
import { LEAVE_POLICIES } from "./catalogue.js";
import { hrmsLeaveTypes } from "./schema.js";
import { idParam } from "./validators.js";
import { proposeVersionBody, decideVersionBody, versionListQuery, resolveQuery } from "./policy-version-validators.js";
import * as repo from "./policy-version-repo.js";
import * as cmd from "./policy-version-commands.js";

// Same set as policy-admin-routes.ts / type-admin-routes.ts: changing entitlement policy is an HR-admin call.
const ADMIN_ROLES = ["hr_admin", "super_admin", "tenant_admin", "platform_admin"];
const READ_ROLES = [...ADMIN_ROLES, "hr_officer"];

export async function leavePolicyVersionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/hrms/admin/leave-policy-versions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = versionListQuery.parse(req.query);
    const rows = await scopedRead((tx) => repo.listVersionsTx(tx, ctx.tenantId, q.leaveTypeCode));
    // The built-in initial version of each code that has no stored 'system_default' row (a tenant seeded before
    // 0275, or created since): it is what applies until a configured version takes effect, so it belongs in the history.
    const codes = q.leaveTypeCode ? [q.leaveTypeCode] : LEAVE_POLICIES.map((p) => p.code as string);
    const seeded = new Set(rows.filter((r) => r.source === "system_default").map((r) => r.leaveTypeCode));
    const baselines = codes.filter((c) => !seeded.has(c)).map((c) => ({
      ...repo.baselineFor(c), requestedBy: null, decidedBy: null, decidedAt: null, decisionNote: null, reason: "built-in statutory default",
    }));
    const data = [...baselines, ...rows].sort((a, b) => a.leaveTypeCode.localeCompare(b.leaveTypeCode) || a.effectiveFrom.localeCompare(b.effectiveFrom));
    return reply.send({ data });
  });

  app.post("/v1/hrms/admin/leave-policy-versions", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const body = proposeVersionBody.parse(req.body);
    const { known, latest } = await scopedRead(async (tx) => {
      const types = await tx.select({ code: hrmsLeaveTypes.code }).from(hrmsLeaveTypes).where(eq(hrmsLeaveTypes.tenantId, ctx.tenantId));
      const known = types.some((t) => (t.code ?? "").toUpperCase() === body.leaveTypeCode) || LEAVE_POLICIES.some((p) => p.code === body.leaveTypeCode);
      return { known, latest: await repo.latestEffectiveFromTx(tx, ctx.tenantId, body.leaveTypeCode) };
    });
    if (!known) throw new HttpError(404, "LEAVE_TYPE_NOT_FOUND", `no leave type with code ${body.leaveTypeCode}`);
    if (body.effectiveFrom <= latest) {
      throw new HttpError(409, "EFFECTIVE_DATE_NOT_LATER", `a new version must take effect after the latest existing version (${latest}); earlier dates would rewrite history`);
    }
    if (body.effectiveFrom < istToday()) {
      throw new HttpError(422, "EFFECTIVE_DATE_IN_PAST", "a policy version cannot take effect in the past; applications already decided under the older policy must not change");
    }
    return sendAccepted(reply, acceptedResponseSchema, await cmd.proposeLeavePolicyVersion(ctx, body));
  });

  app.post("/v1/hrms/admin/leave-policy-versions/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const { id } = idParam.parse(req.params);
    const body = decideVersionBody.parse(req.body);
    const row = await scopedRead((tx) => repo.findVersionRow(tx, ctx.tenantId, id));
    if (!row) throw new HttpError(404, "NOT_FOUND", "policy version not found");
    if (row.status !== "pending") throw new HttpError(409, "ALREADY_DECIDED", `this version is already ${row.status}`);
    if (row.requestedBy === ctx.actorId) throw new HttpError(403, "MAKER_CHECKER", "the admin who proposed a policy version cannot approve or reject it");
    if (body.decision === "approve" && String(row.effectiveFrom) < istToday()) {
      throw new HttpError(422, "EFFECTIVE_DATE_PASSED", "this version's effective date has passed; it can no longer be approved (propose a new version) because it would change applications already decided");
    }
    return sendAccepted(reply, acceptedResponseSchema, await cmd.decideLeavePolicyVersion(ctx, id, body.decision, body.note));
  });

  app.get("/v1/hrms/leave/policy/resolve", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, READ_ROLES);
    const q = resolveQuery.parse(req.query);
    const asOf = q.asOf ?? istToday();
    const version = await repo.resolveVersionAsOf(ctx.tenantId, q.leaveTypeCode, asOf);
    return reply.send({ leaveTypeCode: q.leaveTypeCode, asOf, version });
  });
}
