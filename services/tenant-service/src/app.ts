/** Build the Fastify app (testable in-memory via supertest/inject). */
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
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
import { tenantRoutes } from "./modules/tenant/routes.js";
import { planRoutes } from "./modules/plans/routes.js";
import { planPriceRoutes } from "./modules/plans/prices-routes.js";
import { subscriptionRoutes } from "./modules/subscriptions/routes.js";
import { quotaRoutes } from "./modules/quotas/routes.js";
import { settingRoutes } from "./modules/settings/routes.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) =>
      (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });

  await app.register(authPlugin);

  // SEC (deep-verification, 2026-08-27): tenant-service had NO rate limiting at
  // all, unlike sibling services (crm/finance/hrms/payroll all register this).
  // Baseline matches hrms-service's convention; msme-onboard additionally gets
  // its own much stricter per-route override below, since it is now the one
  // route in this service reachable without authentication.
  await registerRateLimit(app, {
    max: 300,
    timeWindow: "1 minute",
    keyGenerator: (req: FastifyRequest) =>
      (req as any).ctx?.actorId ?? req.ip ?? "anonymous",
    skip: (req: FastifyRequest) =>
      (req.url ?? "").startsWith("/health") ||
      (req.url ?? "").startsWith("/ready") ||
      (req.url ?? "").startsWith("/metrics"),
  });

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));

  // MUST be registered BEFORE any app.register(<routes>): encapsulated child contexts copy the parent error handler
  // at creation, so a handler set after the routes left ZodError/HttpError as Fastify default 500 (UAT API sweep 2026-10-29).
  registerSchemaErrorHandler(app, HttpError, { delegateValidationErrors: true });

  registerOpsRoutes(app, {
    service: "tenant-service",
    checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue },
  });

  await app.register(tenantRoutes);
  await app.register(planRoutes);
  await app.register(planPriceRoutes);
  await app.register(subscriptionRoutes);
  await app.register(quotaRoutes);
  await app.register(settingRoutes);
  const { orgHierarchyRoutes } =
    await import("./modules/org-hierarchy/routes.js");
  await app.register(orgHierarchyRoutes);
  const { dataMigrationRoutes } =
    await import("./modules/data-migration/routes.js");
  await app.register(dataMigrationRoutes);
  const { stewardshipRoutes } = await import("./modules/stewardship/routes.js");
  await app.register(stewardshipRoutes);
  const { consentExchangeRoutes } =
    await import("./modules/consent-exchange/routes.js");
  await app.register(consentExchangeRoutes);
  const { codeListRoutes } = await import("./modules/code-lists/routes.js");
  await app.register(codeListRoutes);
  const { positionRoutes } = await import("./modules/positions/routes.js");
  await app.register(positionRoutes);
  const { tenantExtensionRoutes } =
    await import("./modules/tenant-extensions/routes.js");
  await app.register(tenantExtensionRoutes);

  return app;
}
