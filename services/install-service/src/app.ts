import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";
import { stagesRoutes } from "./modules/stages/routes.js";
import { provisioningRoutes } from "./modules/provisioning/routes.js";
import { moduleRoutes } from "./modules/provisioning/module-routes.js";
import { orchestratorRoutes } from "./modules/orchestrator/routes.js";

// Trust X-Forwarded-For only from internal peers (gateway / web tier), so req.ip is the real client and an
// external caller cannot forge it. Same value as hrms-service INTERNAL_PROXY_TRUST. Deliberately not `true`.
const INTERNAL_PROXY_TRUST = "loopback,linklocal,uniquelocal";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ bodyLimit: 1_048_576, trustProxy: INTERNAL_PROXY_TRUST, /* SEC: explicit 1 MiB body cap (see fastify-bodylimit-guard) */ logger: { level: process.env.LOG_LEVEL ?? "info" }, genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID() });
  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });
  await app.register(authPlugin);

  // Per-user rate limiting (300 req/min keyed by actorId, ops paths excluded), same shape as
  // hrms/billing/audit-service. authPlugin is registered first so req.ctx is populated.
  await registerRateLimit(app, {
    max: 300,
    timeWindow: "1 minute",
    keyGenerator: (req) => (req as { ctx?: { actorId?: string } }).ctx?.actorId ?? req.ip ?? "anonymous",
    skip: (req) => (req.url ?? "").startsWith("/health") || (req.url ?? "").startsWith("/ready") || (req.url ?? "").startsWith("/metrics"),
  });
  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));
  registerOpsRoutes(app, { service: "install-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });
  // UAT W8-C: MUST run BEFORE any app.register(<routes>) below. Fastify encapsulated route contexts copy the
  // parent error handler when they are created, so a handler set after the routes only covered the root
  // context, and a ZodError thrown in a route module without its own handler surfaced as a 500 (same root
  // cause and fix as billing/citizen/finance/revenue in #2375). delegateFrameworkClientErrors: module-local
  // handlers that map unknown errors to 500 still answer the framework 4xx (malformed/empty JSON) as 4xx.
  registerSchemaErrorHandler(app, HttpError, { delegateFrameworkClientErrors: true, delegateValidationErrors: true });
  await app.register(stagesRoutes);
  await app.register(orchestratorRoutes);
  await app.register(provisioningRoutes);
  await app.register(moduleRoutes);
  return app;
}
