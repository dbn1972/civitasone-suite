import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, ownerScope, HttpError } from "../../shared/context.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import * as licRepo from "../licences/repo.js";
import * as committeeRepo from "../committee/repo.js";
import { canDecideLifecycle } from "./domain.js";

const VENDOR_ROLES = ["vendor_user", "vendor_admin", "super_admin"];
const ADMIN_ROLES = ["vendor_admin", "super_admin"];

const renewalBody = z.object({ licenceId: z.string().uuid() });
const zoneTransferBody = z.object({
  licenceId: z.string().uuid(),
  newZone: z.string().min(1),
  newSpot: z.string().min(1),
});
const cancellationBody = z.object({
  licenceId: z.string().uuid(),
  reason: z.string().min(1),
});
const surrenderBody = z.object({
  licenceId: z.string().uuid(),
  reason: z.string().min(1),
});
const decideBody = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().optional(),
  newValidUntil: z.string().datetime().optional(),
});

const idParam = z.object({ id: z.string().uuid() });
const licenceIdQuery = z.object({ licenceId: z.string().uuid() });

export async function lifecycleRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/vendor/lifecycle/renewal", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const body = renewalBody.parse(req.body);
    const lic = await licRepo.findById(body.licenceId, ctx.tenantId, ownerScope(ctx));
    if (!lic) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    if (lic.status !== "active") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot renew licence in status '${lic.status}'`);
    }
    return reply.code(202).send(await commands.requestRenewal(ctx, body.licenceId));
  });

  app.post("/v1/vendor/lifecycle/zone-transfer", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const body = zoneTransferBody.parse(req.body);
    const lic = await licRepo.findById(body.licenceId, ctx.tenantId, ownerScope(ctx));
    if (!lic) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    if (lic.status !== "active") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot transfer zone for licence in status '${lic.status}'`);
    }
    return reply.code(202).send(await commands.requestZoneTransfer(ctx, body.licenceId, body.newZone, body.newSpot));
  });

  app.post("/v1/vendor/lifecycle/cancellation", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const body = cancellationBody.parse(req.body);
    const lic = await licRepo.findById(body.licenceId, ctx.tenantId, ownerScope(ctx));
    if (!lic) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    // Pre-accept status guard (previously missing here — see PR description):
    // renewal/zone-transfer above both already reject a non-"active" licence
    // before publishing a command; cancellation and surrender below loaded
    // `lic` (so the 404 existed) but never checked its status, so a request
    // to cancel an already-cancelled/suspended/expired licence was silently
    // accepted (202) and queued a vendor_renewals row that could never
    // usefully be decided. Mirrors the sibling routes' exact pattern.
    if (lic.status !== "active") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot request cancellation for licence in status '${lic.status}'`);
    }
    return reply.code(202).send(await commands.requestCancellation(ctx, body.licenceId, body.reason));
  });

  app.post("/v1/vendor/lifecycle/surrender", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const body = surrenderBody.parse(req.body);
    const lic = await licRepo.findById(body.licenceId, ctx.tenantId, ownerScope(ctx));
    if (!lic) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    // Same pre-accept status guard as cancellation above — see that comment.
    if (lic.status !== "active") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot request surrender for licence in status '${lic.status}'`);
    }
    return reply.code(202).send(await commands.requestSurrender(ctx, body.licenceId, body.reason));
  });

  app.get("/v1/vendor/lifecycle", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const q = licenceIdQuery.parse(req.query);
    // DEF-21: the licence must be visible to the caller (owner-scoped), else 404.
    const owned = await licRepo.findById(q.licenceId, ctx.tenantId, ownerScope(ctx));
    if (!owned) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    const records = await repo.listByLicence(q.licenceId, ctx.tenantId);
    return reply.send({
      data: records,
      meta: { page: 1, pageSize: records.length, total: records.length },
    });
  });

  app.post("/v1/vendor/lifecycle/:id/decide", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const { id } = idParam.parse(req.params);
    const body = decideBody.parse(req.body);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "REQUEST_NOT_FOUND", "Lifecycle request not found");
    if (!canDecideLifecycle(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot decide request in status '${existing.status}'`);
    }
    // DEF-57: approving a renewal extends the licence, so it needs an active licence
    // and a binding (approved) Town Vending Committee decision.
    if (existing.renewalType === "renewal" && body.decision === "approved") {
      const lic = await licRepo.findById(existing.licenceId, ctx.tenantId);
      if (!lic) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
      if (lic.status !== "active") {
        throw new HttpError(422, "INVALID_STATUS", `Cannot renew licence in status '${lic.status}'`);
      }
      const committee = await committeeRepo.bindingDecision(lic.registrationId, ctx.tenantId);
      if (committee !== "approved") {
        throw new HttpError(422, "COMMITTEE_DECISION_NOT_APPROVED", `Town Vending Committee decision is '${committee}'; renewal cannot be approved until it is approved`);
      }
      if (body.newValidUntil && lic.validUntil && new Date(body.newValidUntil) <= lic.validUntil) {
        throw new HttpError(422, "INVALID_VALIDITY", "newValidUntil must be after the licence's current expiry");
      }
    }
    return reply.code(202).send(
      await commands.decideLifecycleRequest(ctx, id, body.decision, body.reason, body.newValidUntil),
    );
  });
}
