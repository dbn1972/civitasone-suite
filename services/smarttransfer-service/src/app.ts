import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, tenantStorage } from "@civitasone/db";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { HttpError } from "./shared/context.js";
import { cycleRoutes, commandStatusRoutes } from "./modules/movement/routes.js";
import { requestRoutes } from "./modules/request/routes.js";
import { preferenceRoutes } from "./modules/preference/routes.js";
import { runRoutes } from "./modules/run/routes.js";
import { assignmentRoutes } from "./modules/assignment/routes.js";
import { orderRoutes } from "./modules/order/routes.js";
import { relievingRoutes } from "./modules/relieving/routes.js";
import { joiningRoutes } from "./modules/joining/routes.js";
import { appealRoutes } from "./modules/appeal/routes.js";

// Trust X-Forwarded-For only from internal peers (gateway / web tier), so req.ip is the real client and an
// external caller cannot forge it. Same value as hrms-service INTERNAL_PROXY_TRUST. Deliberately not `true`.
const INTERNAL_PROXY_TRUST = "loopback,linklocal,uniquelocal";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    trustProxy: INTERNAL_PROXY_TRUST,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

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

  app.addHook("onRequest", createTenantTxHook(db));

  // RLS tenant comes from the AUTHENTICATED token (req.ctx), not just the
  // client-supplied x-tenant-id header — a spoofed header must not let a caller
  // reach another tenant's rows. The verified JWT tenant wins when present.
  // Mirrors building-service / admin-service / hrms-service.
  app.addHook("onRequest", async (req) => {
    const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
    if (tid) tenantStorage.enterWith({ tenantId: tid });
  });

  // health + /ready (registerOpsRoutes provides both).
  registerOpsRoutes(app, {
    service: "smarttransfer-service",
    checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue },
  });
  registerSchemaErrorHandler(app, HttpError);

  await app.register(cycleRoutes);
  await app.register(requestRoutes);
  await app.register(preferenceRoutes);
  await app.register(runRoutes);
  await app.register(assignmentRoutes);
  await app.register(orderRoutes);
  await app.register(relievingRoutes);
  await app.register(joiningRoutes);
  await app.register(appealRoutes);
  await app.register(commandStatusRoutes);

  return app;
}
