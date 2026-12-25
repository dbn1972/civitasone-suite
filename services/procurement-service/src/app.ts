import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, getCurrentTenantId, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";
import { indentRoutes }   from "./modules/indent/routes.js";
import { vendorRoutes }   from "./modules/vendor/routes.js";
import { vendorPiiRevealRoutes } from "./modules/vendor/pii-reveal.js";
import { poRoutes }       from "./modules/po/routes.js";
import { poApprovalRoutes } from "./modules/po-approval/routes.js";
import { grnRoutes }      from "./modules/grn/routes.js";
import { auctionRoutes }  from "./modules/auction/routes.js";
import { paymentsRoutes } from "./modules/payments/routes.js";
import { approvalsRoutes } from "./modules/approvals/routes.js";
import { dashboardRoutes } from "./modules/dashboard/routes.js";
import { rfqRoutes }      from "./modules/rfq/routes.js";
import { tenderRoutes }   from "./modules/tender/routes.js";
import { threeWayMatchRoutes } from "./modules/three-way-match/routes.js";
import { vendorBlacklistRoutes } from "./modules/vendor-blacklist/routes.js";
import { securityRoutes } from "./modules/security/routes.js";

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
  // Fallback: requests authenticated purely via Bearer token (no x-tenant-id
  // header) carry the tenant in the JWT tid claim (resolved into req.ctx by
  // authPlugin). Enter it so RLS reads work for direct-to-service calls too.
  app.addHook("onRequest", async (req) => {
    if (!getCurrentTenantId()) {
      const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
      if (tid) tenantStorage.enterWith({ tenantId: tid });
    }
  });

  // MUST precede every app.register(<routes>): encapsulated child contexts copy the parent error handler at creation,
  // so a handler set after the routes never reached modules without their own (ZodError -> 500; UAT sweep 2026-10-28).
  registerSchemaErrorHandler(app, HttpError, { delegateValidationErrors: true });

  registerOpsRoutes(app, { service: "procurement-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });


  await app.register(indentRoutes);
  await app.register(vendorRoutes);
  await app.register(vendorPiiRevealRoutes);
  await app.register(poRoutes);
  await app.register(poApprovalRoutes);
  await app.register(grnRoutes);
  await app.register(auctionRoutes);
  await app.register(paymentsRoutes);
  await app.register(approvalsRoutes);
  await app.register(dashboardRoutes);
  await app.register(rfqRoutes);
  await app.register(tenderRoutes);
  await app.register(threeWayMatchRoutes);
  await app.register(vendorBlacklistRoutes);
  await app.register(securityRoutes);
  const { resolutionIntakeRoutes } = await import("./modules/resolution-intake/routes.js");
  await app.register(resolutionIntakeRoutes);
  await app.register((await import("./modules/po-print/routes.js")).poPrintRoutes);
  const { gemRoutes } = await import("./modules/gem/routes.js");
  await app.register(gemRoutes);
  const { procurementGapRoutes } = await import("./modules/gap/routes.js");
  await app.register(procurementGapRoutes);
  const { planningRoutes } = await import("./modules/planning/routes.js");
  await app.register(planningRoutes);
  const { poAmendmentRoutes } = await import("./modules/po/amendment-routes.js");
  await app.register(poAmendmentRoutes);
  const { vendorScorecardRoutes } = await import("./modules/vendor/scorecard-routes.js");
  await app.register(vendorScorecardRoutes);
  const { tenderDocsRoutes } = await import("./modules/tender/docs-routes.js");
  await app.register(tenderDocsRoutes);
  const { gemReconcileRoutes } = await import("./modules/gem/reconcile-routes.js");
  await app.register(gemReconcileRoutes);
  const { cpppRoutes } = await import("./modules/cppp/routes.js");
  await app.register(cpppRoutes);
  const { gepnicRoutes } = await import("./modules/gepnic/routes.js");
  await app.register(gepnicRoutes);

  return app;
}
