import type { FastifyInstance } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { z, ZodError } from "zod";
import { acceptedResponseSchema } from "@civitasone/schemas/common";
import { tenantModulesResponseSchema } from "@civitasone/schemas/web";
import { sendValidated, sendAccepted } from "@civitasone/schemas/validate";
import { resolveContext, requireSuperAdmin, requireRole, HttpError } from "../../shared/context.js";
import { tenantIdParam, moduleParam, moduleKeyParam, toggleBody, createFlagBody, overrideFlagBody, flagKeyParam } from "./validators.js";
import * as commands from "./commands.js";
import * as queries from "./queries.js";
import { catalogueIsSource } from "../composition/single-source.js";

const flagListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

const TENANT_ADMIN = ["tenant_admin", "super_admin", "platform_admin"];

export async function configRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/tenant/modules", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TENANT_ADMIN);
    // GAP-TENANT-ADMIN-SETTINGS-01: ?detail=1 returns every module row with its
    // enabled flag (the Settings page needs disabled modules too); the default
    // stays the enabled-only {name} list the other readers rely on.
    const detail = (req.query as { detail?: string } | undefined)?.detail === "1";
    sendValidated(reply, tenantModulesResponseSchema, {
      data: detail ? await queries.listTenantModulesDetailed(ctx.tenantId) : await queries.listTenantModules(ctx.tenantId),
    });
  });

  // Tenant-admin module toggle (P0 — settings "Save changes" could not persist).
  // Scoped to the CALLER's own tenant (ctx.tenantId) — a tenant_admin can toggle
  // modules for their tenant only; cross-tenant toggling stays on the
  // super-admin-only PATCH /v1/admin/tenants/:id/modules/:module/toggle route
  // below. Enqueues the existing admin.module.toggle command (idempotent on the
  // command id) which the config consumer applies + audits via the outbox.
  app.post("/v1/admin/tenant/modules/:key/toggle", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TENANT_ADMIN);
    const { key } = moduleKeyParam.parse(req.params);
    const body = toggleBody.parse(req.body);
    // M4: with MODULE_SOURCE=catalogue the module catalogue is the only module switch; the older list is derived
    // from it, so a write here would silently diverge. Point the caller at the catalogue endpoints.
    if (catalogueIsSource()) {
      throw new HttpError(409, "MODULES_MANAGED_BY_CATALOGUE", `modules are managed by the catalogue: use POST /v1/admin/composition/modules/${key}/${body.enabled ? "enable" : "disable"}`);
    }
    // GAP-TENANT-ADMIN-SETTINGS-07: a tenant admin may only toggle a module the
    // tenant is actually provisioned with. An unknown key used to be accepted
    // (202) and later INSERTed as a brand-new module row, letting a tenant
    // admin self-grant a module outside its edition. Unknown key => 404.
    if (!(await queries.isTenantModuleConfigured(ctx.tenantId, key))) {
      throw new HttpError(404, "MODULE_NOT_PROVISIONED", "module is not provisioned for this tenant");
    }
    return sendAccepted(reply, acceptedResponseSchema, await commands.toggleModule(ctx, ctx.tenantId, key, body.enabled, body.reason));
  });

  app.get("/v1/admin/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireRole(ctx, TENANT_ADMIN);
    const config = await queries.getConfig(ctx.tenantId);
    if (!config) throw new HttpError(404, "NOT_FOUND", "tenant config not found");
    return reply.send(config);
  });

  app.get("/v1/admin/tenants/:id/config", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { id } = tenantIdParam.parse(req.params);
    const config = await queries.getConfig(id);
    if (!config) throw new HttpError(404, "NOT_FOUND", "tenant config not found");
    return reply.send(config);
  });

  app.patch("/v1/admin/tenants/:id/modules/:module/toggle", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { id, module } = moduleParam.parse(req.params);
    const body = toggleBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.toggleModule(ctx, id, module, body.enabled, body.reason));
  });

  app.post("/v1/admin/feature-flags", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const body = createFlagBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.createFeatureFlag(ctx, body.flagKey, body.enabled));
  });

  app.patch("/v1/admin/feature-flags/:key/override", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { key } = flagKeyParam.parse(req.params);
    const body = overrideFlagBody.parse(req.body);
    return sendAccepted(reply, acceptedResponseSchema, await commands.overrideFeatureFlag(ctx, key, body.tenantId, body.enabled));
  });

  app.get("/v1/admin/feature-flags", async (req, reply) => {
    const ctx = resolveContext(req);
    requireSuperAdmin(ctx);
    const { limit, offset } = flagListQuery.parse(req.query);
    const all = (await queries.listFeatureFlags()) ?? [];
    return reply.send(all.slice(offset, offset + limit));
  });

  // Internal endpoint for gateway module enforcement (service-to-service).
  // Authenticates via INTERNAL_SERVICE_SECRET header — no user JWT required.
  // Falls back to super-admin auth if internal secret not provided.
  //
  // Defense-in-depth (follow-up to gateway-service#986): a valid shared secret
  // ALONE is not a reliable "this is a genuine machine caller" signal — the
  // secret can end up attached to ordinary client-forwarded traffic (as the
  // gateway's proxyHandler briefly did). We therefore also require the
  // explicit `x-internal: "1"` flag, mirroring the pattern already used
  // correctly by policy-service (`evaluate/routes.ts`) and crm-service
  // (`contacts/routes.ts`) — a proxy would never set this flag on an ordinary
  // forwarded client request. Secret-only or flag-only requests fall through
  // to the normal role-based auth path below, they are never auto-rejected.
  app.get("/v1/admin/tenants/:id/modules-list", async (req, reply) => {
    const secret = req.headers["x-internal-secret"] as string | undefined;
    const hasInternalFlag = req.headers["x-internal"] === "1";
    const expected = process.env.INTERNAL_SERVICE_SECRET;
    // Fail-closed: an unconfigured INTERNAL_SERVICE_SECRET must NEVER be treated
    // as "trust everyone" — it just means the internal-caller path can never
    // validate (secretNotConfigured forces isValidInternal to false below), so
    // every request always falls through to normal super-admin auth below.
    // (Previously this fallback only ran when the secret WAS configured, so a
    // missing secret silently skipped authentication entirely for this route —
    // see internal-auth-flag.test.ts cases (d)/(d-admin) for the regression
    // coverage.)
    const secretNotConfigured = typeof expected !== "string" || expected.length === 0;
    const isValidInternal = !secretNotConfigured && hasInternalFlag &&
      typeof secret === "string" && secret.length === expected.length &&
      timingSafeEqual(Buffer.from(secret, "utf8"), Buffer.from(expected, "utf8"));
    if (!isValidInternal) {
      // Not a valid internal caller (secret missing/unconfigured, wrong, or the
      // x-internal flag absent) → require a normal authenticated super-admin
      // caller instead. This always runs unless isValidInternal is true.
      const ctx = resolveContext(req);
      requireSuperAdmin(ctx);
    }
    const { id } = tenantIdParam.parse(req.params);
    const modules = await queries.listTenantModules(id);
    return reply.send({ data: modules });
  });

  app.setErrorHandler((err, req, reply) => {
    const correlationId = (req.headers["x-correlation-id"] as string) ?? req.id;
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: "VALIDATION_FAILED", message: "Please correct the highlighted fields and try again.", correlationId, retryable: false,
        fieldErrors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ code: err.code, message: err.message, correlationId, retryable: false });
    }
    req.log.error({ err }, "unhandled error");
    return reply.code(500).send({ code: "INTERNAL", message: "internal error", correlationId, retryable: true });
  });
}
