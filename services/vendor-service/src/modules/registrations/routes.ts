import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { resolveContext, requireRole, ownerScope, HttpError } from "../../shared/context.js";
import { encryptPii, isPiiKeyConfigured, maskAadhaar, maskName, maskPhone } from "../../shared/pii-crypto.js";
import type { VendorRegistrationRow } from "./schema.js";
import { cache } from "../../shared/infra.js";
import * as repo from "./repo.js";
import * as commands from "./commands.js";
import { logPiiAccess } from "../../shared/pii-access.js";

const VENDOR_ROLES = ["vendor_user", "vendor_admin", "super_admin"];

const createBody = z.object({
  vendorName: z.string().min(1).max(256),
  // DEF-10: plaintext 12-digit Aadhaar only. A client-supplied enc: envelope is
  // rejected (400) so a caller can never plant arbitrary ciphertext.
  vendorAadhaar: z.string().regex(/^\d{12}$/, "vendorAadhaar must be a 12-digit number (enc: values are not accepted)"),
  // DPDP: explicit consent to process the Aadhaar for registration.
  aadhaarConsent: z.literal(true, { errorMap: () => ({ message: "aadhaarConsent must be true" }) }),
  vendorPhone: z.string().min(10).max(15),
  vendorPhoto: z.string().optional(),
  category: z.enum(["food", "non_food", "service"]),
  preferredZone: z.string().optional(),
  documents: z.array(z.object({
    docType: z.string(),
    fileId: z.string().uuid(),
    uploadedAt: z.string().datetime(),
  })).optional(),
});

const listQuery = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

const idParam = z.object({ id: z.string().uuid() });

const AADHAAR_CONSENT_NOTICE = "VENDOR-AADHAAR-v1";

/** DEF-10: never return the stored value (ciphertext or legacy plaintext); Aadhaar/phone masked to last 4, name to initials. */
export function toPublic(row: VendorRegistrationRow): VendorRegistrationRow {
  return { ...row, vendorName: maskName(row.vendorName), vendorPhone: maskPhone(row.vendorPhone), vendorAadhaar: maskAadhaar(row.vendorAadhaar) };
}

export async function registrationRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/vendor/registrations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const body = createBody.parse(req.body);
    // DEF-10: fail closed -- never accept an Aadhaar we cannot seal.
    if (!isPiiKeyConfigured()) {
      throw new HttpError(503, "ENCRYPTION_UNAVAILABLE", "PII encryption key is not configured; registration cannot be created");
    }
    const { aadhaarConsent, ...rest } = body;
    void aadhaarConsent; // consent is recorded via the command payload below
    return reply.code(202).send(await commands.createRegistration(ctx, {
      ...rest,
      // Sealed here so the plaintext never reaches the queue / outbox.
      vendorName: encryptPii(body.vendorName),
      vendorPhone: encryptPii(body.vendorPhone),
      vendorAadhaar: encryptPii(body.vendorAadhaar),
      consent: { purpose: "vendor_registration_aadhaar", noticeVersion: AADHAAR_CONSENT_NOTICE, grantedAt: new Date().toISOString() },
    }));
  });

  app.get("/v1/vendor/registrations", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const q = listQuery.parse(req.query);
    // DEF-21: owner filter applied in SQL (rows AND count), so no id/count leak.
    const { rows, total } = await repo.list(ctx.tenantId, { ...q, ownerId: ownerScope(ctx) });
    await logPiiAccess(ctx, "vendor_registration", rows.map((r) => r.id), "registration_list");
    return reply.send({
      data: rows.map(toPublic),
      meta: { page: q.page ?? 1, pageSize: q.pageSize ?? 20, total },
    });
  });

  app.get("/v1/vendor/registrations/:id", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const { id } = idParam.parse(req.params);
    const owner = ownerScope(ctx);
    // DEF-21: a non-admin read goes straight to an owner-scoped SQL lookup (no shared cache entry).
    const row = owner
      ? await repo.findById(id, ctx.tenantId, owner)
      : await cache.getOrLoad(cache.makeKey(ctx.tenantId, "registration", id), () => repo.findById(id, ctx.tenantId));
    if (!row) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found");
    await logPiiAccess(ctx, "vendor_registration", [row.id], "registration_read");
    return reply.send({ data: toPublic(row) });
  });

  app.post("/v1/vendor/registrations/:id/submit", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const { id } = idParam.parse(req.params);
    const existing = await repo.findById(id, ctx.tenantId, ownerScope(ctx));
    if (!existing) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found");
    if (existing.status !== "draft") {
      throw new HttpError(422, "INVALID_STATUS", `Cannot submit registration in status '${existing.status}'`);
    }
    return reply.code(202).send(await commands.submitRegistration(ctx, id));
  });

  app.post("/v1/vendor/registrations/:id/withdraw", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, VENDOR_ROLES);
    const { id } = idParam.parse(req.params);
    const existing = await repo.findById(id, ctx.tenantId, ownerScope(ctx));
    if (!existing) throw new HttpError(404, "REGISTRATION_NOT_FOUND", "Registration not found");
    if (!["draft", "submitted"].includes(existing.status)) {
      throw new HttpError(422, "INVALID_STATUS", `Cannot withdraw registration in status '${existing.status}'`);
    }
    return reply.code(202).send(await commands.withdrawRegistration(ctx, id));
  });
}
