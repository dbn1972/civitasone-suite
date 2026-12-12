import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, ownerScope, HttpError } from "../../shared/context.js";
import { cache } from "../../shared/infra.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import * as regRepo from "../registrations/repo.js";
import * as committeeRepo from "../committee/repo.js";
import { canSuspend, canCancel } from "./domain.js";

const VENDOR_ROLES = ["vendor_user", "vendor_admin", "super_admin"];
const ADMIN_ROLES = ["vendor_admin", "super_admin"];

const issueBody = z.object({
  registrationId: z.string().uuid(),
  zone: z.string().min(1),
  spotNumber: z.string().min(1),
  // DEF-57: both optional; omitted => starts now and expires after the configured validity.
  validFrom: z.string().datetime().optional(),
  validUntil: z.string().datetime().optional(),
}).refine((b) => !(b.validFrom && b.validUntil) || new Date(b.validUntil) > new Date(b.validFrom), {
  message: "validUntil must be after validFrom",
  path: ["validUntil"],
});

const suspendBody = z.object({ reason: z.string().min(1) });
const cancelBody = z.object({ reason: z.string().min(1) });

const listQuery = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

const idParam = z.object({ id: z.string().uuid() });

export async function licenceRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/vendor/licences", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const body = issueBody.parse(req.body);
    // Pre-accept existence/state check (previously missing — see PR
    // description): this route published issueLicence for ANY UUID-shaped
    // registrationId, with no check that the registration existed at all,
    // let alone that it had actually cleared committee review. Mirrors the
    // pattern already used by every other pre-accept check in this service
    // (e.g. lifecycle/routes.ts's licRepo.findById + status guard,
    // committee/routes.ts's regRepo.findById + status guard).
    const reg = await regRepo.findById(body.registrationId, ctx.tenantId);
    if (!reg) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found");
    if (reg.status !== "approved") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot issue licence for registration in status '${reg.status}'`);
    }
    // DEF-03: no licence without a CONFIRMED fee payment (finance.payment.confirmed).
    if (!reg.feePaid) {
      throw new HttpError(422, "FEE_NOT_CONFIRMED", "Licence fee payment has not been confirmed by finance");
    }
    // DEF-57: the Town Vending Committee decision is binding — no licence while it is
    // pending, deferred, rejected or absent.
    const committee = await committeeRepo.bindingDecision(body.registrationId, ctx.tenantId);
    if (committee !== "approved") {
      throw new HttpError(422, "COMMITTEE_DECISION_NOT_APPROVED", `Town Vending Committee decision is '${committee}'; licence cannot be issued until it is approved`);
    }
    return reply.code(202).send(
      await commands.issueLicence(ctx, body.registrationId, body.zone, body.spotNumber, body.validFrom, body.validUntil),
    );
  });

  // DEF-03: idempotent backfill of licence-fee challans for registrations
  // approved before the challan moved to the approval step.
  app.post("/v1/vendor/licences/fee-challans/backfill", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    return reply.code(202).send(await commands.backfillFeeChallans(ctx));
  });

  app.get("/v1/vendor/licences", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const q = listQuery.parse(req.query);
    // DEF-21: owner filter applied in SQL (rows AND count).
    const { rows, total } = await repo.list(ctx.tenantId, { ...q, ownerId: ownerScope(ctx) });
    return reply.send({
      data: rows,
      meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total },
    });
  });

  app.get("/v1/vendor/licences/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const { id } = idParam.parse(req.params);
    const owner = ownerScope(ctx);
    // DEF-21: non-admin reads bypass the shared cache and use an owner-scoped SQL lookup.
    const row = owner
      ? await repo.findById(id, ctx.tenantId, owner)
      : await cache.getOrLoad(cache.makeKey(ctx.tenantId, "licence", id), () => repo.findById(id, ctx.tenantId));
    if (!row) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    return reply.send({ data: row });
  });

  app.post("/v1/vendor/licences/:id/suspend", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const { id } = idParam.parse(req.params);
    const body = suspendBody.parse(req.body);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    if (!canSuspend(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot suspend licence in status '${existing.status}'`);
    }
    return reply.code(202).send(await commands.suspendLicence(ctx, id, body.reason));
  });

  app.post("/v1/vendor/licences/:id/cancel", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, ADMIN_ROLES);
    const { id } = idParam.parse(req.params);
    const body = cancelBody.parse(req.body);
    const existing = await repo.findById(id, ctx.tenantId);
    if (!existing) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    if (!canCancel(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot cancel licence in status '${existing.status}'`);
    }
    return reply.code(202).send(await commands.cancelLicence(ctx, id, body.reason));
  });

  // DEF-03: this endpoint no longer records a payment. A caller-typed
  // transaction id is not proof of payment; the fee is settled only when
  // finance emits finance.payment.confirmed (see licences/consumer.ts). Kept for
  // API compatibility: reports state, never mutates it, and ignores any body.
  app.post("/v1/vendor/licences/:id/fee-payment", async (req) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const { id } = idParam.parse(req.params);
    const existing = await repo.findById(id, ctx.tenantId, ownerScope(ctx));
    if (!existing) throw new HttpError(404, "LICENCE_NOT_FOUND", "Licence not found");
    if (existing.feePaid) throw new HttpError(409, "FEE_ALREADY_PAID", "Fee has already been paid");
    throw new HttpError(
      422,
      "PAYMENT_NOT_CONFIRMED",
      "Fee payments are recorded only on confirmation from finance; a transaction id cannot be submitted",
    );
  });
}
