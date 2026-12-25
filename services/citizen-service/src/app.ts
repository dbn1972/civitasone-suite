import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, getCurrentTenantId, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import { assertPiiKeyConfigured } from "./shared/pii-crypto.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";
import { portalRoutes }      from "./modules/portal/routes.js";
import { applicationRoutes } from "./modules/application/routes.js";
import { grievanceRoutes }   from "./modules/grievance/routes.js";
import { rtiRoutes }         from "./modules/rti/routes.js";
import { helpdeskRoutes }    from "./modules/helpdesk/routes.js";
import { analyticsRoutes }   from "./modules/analytics/routes.js";
import { escalationRoutes } from "./modules/escalation/routes.js";
import { slaRulesRoutes } from "./modules/sla-rules/routes.js";
import { aiTriageRoutes } from "./modules/ai/routes.js";
import { citizenRoutingRoutes } from "./modules/routing/routes.js";
import { eligibilityRoutes } from "./modules/eligibility/routes.js";
import { feePaymentRoutes } from "./modules/fee-payment/routes.js";
import { issuanceRoutes } from "./modules/issuance/routes.js";
import { discoveryRoutes } from "./modules/discovery/routes.js";
import { catalogueRoutes } from "./modules/catalogue/routes.js";
import { engineBindingRoutes } from "./modules/engine-bindings/routes.js";
import { packsRoutes } from "./modules/packs/routes.js";
import { sandboxTestRoutes } from "./modules/sandbox-test/routes.js";
import { intakeRoutes } from "./modules/application/intake-routes.js";
import { documentsRoutes } from "./modules/documents/routes.js";
import { appealRoutes } from "./modules/appeal/routes.js";
import { applicantIdentityRoutes } from "./modules/applicant-identity/routes.js";
import { serviceRequestRoutes } from "./modules/requests/routes.js";
import { engagementRoutes } from "./modules/engagement/routes.js";
import { cpioRoutes } from "./modules/cpio/routes.js";

export async function buildApp(): Promise<FastifyInstance> {
  // P0-6: fail-fast if CITIZEN_PII_KEY is absent/too short so we never boot fail-open.
  assertPiiKeyConfigured();

  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });

  await app.register(authPlugin);

  // Plugin must be registered for the per-route rate limits (crypto/OAuth routes).
  await registerRateLimit(app, { max: 200, timeWindow: "1 minute" });

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));
  // #146 NOBYPASSRLS repair: createTenantTxHook only honours the x-tenant-id
  // header. Requests authenticated purely via a Bearer token (JWT `tid` claim,
  // resolved into req.ctx by authPlugin above) previously ran with NO tenant
  // ALS context, so wrapWithTenantGuc never set app.tenant_id — every RLS read
  // returned 0 rows and writes were rejected once citizen_svc lost BYPASSRLS.
  // Fall back to the authenticated context's tenantId (never overrides an
  // explicit x-tenant-id, which the hook above has already entered).
  app.addHook("onRequest", async (req) => {
    if (!getCurrentTenantId()) {
      const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
      if (tid) tenantStorage.enterWith({ tenantId: tid });
    }
  });

  // MUST run BEFORE any app.register(<routes>) below: Fastify encapsulated route contexts copy the
  // parent error handler when they are created, so a handler set after the routes only covered the
  // root context and every ZodError thrown inside a route module without its own handler surfaced
  // as a 500 (UAT API sweep 2026-10-29, same root cause as hrms #2361 / payroll af21c820e).
  registerSchemaErrorHandler(app, HttpError, { delegateValidationErrors: true });

  registerOpsRoutes(app, { service: "citizen-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });


  await app.register(portalRoutes);
  await app.register(applicationRoutes);
  await app.register(grievanceRoutes);
  await app.register(rtiRoutes);
  await app.register(cpioRoutes);
  await app.register(helpdeskRoutes);
  await app.register(analyticsRoutes);
  await app.register(escalationRoutes);
  await app.register(slaRulesRoutes);
  await app.register(aiTriageRoutes);
  await app.register(citizenRoutingRoutes);
  await app.register(eligibilityRoutes);
  await app.register(feePaymentRoutes);
  await app.register(issuanceRoutes);
  await app.register(discoveryRoutes);
  await app.register(catalogueRoutes);
  await app.register(engineBindingRoutes);
  await app.register(packsRoutes);
  await app.register(sandboxTestRoutes);
  await app.register(intakeRoutes);
  await app.register(applicantIdentityRoutes);
  await app.register(documentsRoutes);
  await app.register(appealRoutes);
  await app.register(serviceRequestRoutes);
  await app.register(engagementRoutes);


  return app;
}
