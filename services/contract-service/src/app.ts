import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";
import { contractRoutes } from "./modules/contracts/routes.js";
import { rateRoutes }     from "./modules/rate/routes.js";
import { clauseRoutes }   from "./modules/clauses/routes.js";
import { versionRoutes }  from "./modules/versions/routes.js";
import { obligationRoutes } from "./modules/obligations/routes.js";
import { renewalRoutes }    from "./modules/renewals/routes.js";
import { approvalRoutes }   from "./modules/approvals/routes.js";
import { esignRoutes }      from "./modules/esign/routes.js";
import { templateRoutes }   from "./modules/templates/routes.js";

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

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));

  // Also propagate tenantId into AsyncLocalStorage from req.ctx (set by authPlugin)
  // so that scopedRead/db.transaction auto-injects the GUC for bare reads/writes.
  app.addHook("onRequest", async (req) => {
    const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
    if (tid) tenantStorage.enterWith({ tenantId: tid });
  });

  registerOpsRoutes(app, { service: "contract-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });


  // MUST be registered BEFORE any app.register(<routes>) below: Fastify child (encapsulated)
  // contexts copy the parent error handler when created, so a handler set after the routes only
  // covers the root context and ZodErrors thrown in route modules fell through to a 500.
  registerSchemaErrorHandler(app, HttpError, { delegateValidationErrors: true });

  await app.register(contractRoutes);
  await app.register(rateRoutes);
  await app.register(clauseRoutes);
  await app.register(versionRoutes);
  await app.register(obligationRoutes);
  await app.register(renewalRoutes);
  await app.register(approvalRoutes);
  await app.register(esignRoutes);
  await app.register(templateRoutes);

  return app;
}
