import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";
import { entityRoutes } from "./modules/entities/routes.js";
import { fieldRoutes } from "./modules/fields/routes.js";
import { layoutRoutes } from "./modules/layouts/routes.js";
import { recordRoutes } from "./modules/records/routes.js";
import { validationRuleRoutes } from "./modules/rules/routes.js";
import { formulaRoutes } from "./modules/formula/routes.js";
import { compositionRoutes } from "./modules/composition/routes.js";
import { previewRoutes } from "./modules/preview/routes.js";
import { numberingRoutes } from "./modules/numbering/routes.js";
import { formRoutes } from "./modules/forms/routes.js";
import { publicFormRoutes } from "./modules/forms/public-routes.js";
import { configRoutes } from "./modules/config/routes.js";
import { assertPiiKeyConfigured } from "./shared/pii-crypto.js";

// Trust X-Forwarded-For only from internal peers (gateway / web tier), so req.ip is the real client and an
// external caller cannot forge it. Same value as hrms-service INTERNAL_PROXY_TRUST. Deliberately not `true`.
const INTERNAL_PROXY_TRUST = "loopback,linklocal,uniquelocal";

export async function buildApp(): Promise<FastifyInstance> {
  // Fail closed in production if the at-rest PII key is missing: the public lead
  // form writes encrypted name/email/phone columns and must never fall back to
  // plaintext. No-op outside production so dev and tests boot without the key.
  assertPiiKeyConfigured();
  const app = Fastify({ bodyLimit: 1_048_576, trustProxy: INTERNAL_PROXY_TRUST, /* SEC: explicit 1 MiB body cap (see fastify-bodylimit-guard) */ logger: { level: process.env.LOG_LEVEL ?? "info" }, genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID() });
  await app.register(authPlugin as any);

  // Per-user rate limiting (300 req/min keyed by actorId, ops paths excluded), same shape as
  // hrms/billing/audit-service. authPlugin is registered first so req.ctx is populated.
  await registerRateLimit(app as any, {
    max: 300,
    timeWindow: "1 minute",
    keyGenerator: (req) => (req as { ctx?: { actorId?: string } }).ctx?.actorId ?? req.ip ?? "anonymous",
    skip: (req) => (req.url ?? "").startsWith("/health") || (req.url ?? "").startsWith("/ready") || (req.url ?? "").startsWith("/metrics"),
  });
  app.addHook("onRequest", createTenantTxHook(db));
  app.addHook("onRequest", async (req) => { const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId; if (tid) tenantStorage.enterWith({ tenantId: tid }); });
  registerOpsRoutes(app, { service: "metadata-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });
  // UAT W8-C: MUST run BEFORE any app.register(<routes>) below. Fastify encapsulated route contexts copy the
  // parent error handler when they are created, so a handler set after the routes only covered the root
  // context, and a ZodError thrown in a route module without its own handler surfaced as a 500 (same root
  // cause and fix as billing/citizen/finance/revenue in #2375). delegateFrameworkClientErrors: module-local
  // handlers that map unknown errors to 500 still answer the framework 4xx (malformed/empty JSON) as 4xx.
  registerSchemaErrorHandler(app, HttpError, { delegateFrameworkClientErrors: true, delegateValidationErrors: true });
  await app.register(entityRoutes);
  await app.register(fieldRoutes);
  await app.register(layoutRoutes);
  await app.register(recordRoutes);
  await app.register(validationRuleRoutes);
  await app.register(formulaRoutes);
  await app.register(compositionRoutes);
  await app.register(previewRoutes);
  await app.register(numberingRoutes);
  // ADM-003 — tenant config import/export (entities, fields, layouts, rules, formulas, etc.)
  await app.register(configRoutes);
  // FRM-04 / FRM-05 / FRM-07 — authenticated forms-engine routes.
  await app.register(formRoutes);
  // ── LM-002 ── UNAUTHENTICATED. Every route in this plugin skips JWT
  // verification. Kept in its own file so the whole public surface of this
  // service is one import; see modules/forms/public-routes.ts for the threat
  // model (tenant resolution, rate limits, body/UTM bounds, no reflection).
  await app.register(publicFormRoutes);
  const { lookupsRoutes } = await import("./modules/lookups/routes.js");
  await app.register(lookupsRoutes);
  return app;
}
