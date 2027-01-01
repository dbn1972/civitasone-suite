import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import { assertPiiKeyConfigured } from "./shared/pii-crypto.js";
import { assertDscChainTrustConfigured } from "./modules/order-issuance/dsc-provider.js";
import { caseRegistryRoutes } from "./modules/case-registry/routes.js";
import { courtRegistryRoutes } from "./modules/court-registry/routes.js";
import { caseLifecycleRoutes } from "./modules/case-lifecycle/routes.js";
import { hearingRoutes } from "./modules/hearing/routes.js";
import { filingRoutes } from "./modules/filing/routes.js";
import { orderRoutes } from "./modules/order/routes.js";
import { causeListRoutes } from "./modules/cause-list/routes.js";
import { scrutinyRoutes } from "./modules/scrutiny/routes.js";
import { noticeRoutes } from "./modules/notice/routes.js";
import { complianceRoutes } from "./modules/compliance/routes.js";
import { appealRoutes } from "./modules/appeal/routes.js";
import { partyRoutes } from "./modules/party/routes.js";
import { evidenceRoutes } from "./modules/evidence/routes.js";
import { orderIssuanceRoutes } from "./modules/order-issuance/routes.js";
import { configRoutes } from "./modules/config-registry/routes.js";
import { certifiedCopyRoutes } from "./modules/certified-copy/routes.js";
import { parcelRoutes } from "./modules/case-parcel/routes.js";
import { publicLookupRoutes } from "./modules/public-lookup/routes.js";
import { courtDocumentsRoutes } from "./modules/court-documents/routes.js";
import { limitationSlaRoutes } from "./modules/limitation-sla/routes.js";
import { courtOfficerRoutes } from "./modules/court-officer/routes.js";
import { adjournmentRoutes } from "./modules/adjournment/routes.js";
import { workingCalendarRoutes } from "./modules/working-calendar/routes.js";
import { courtRoomRoutes } from "./modules/court-room/routes.js";
import { courtFeeRoutes } from "./modules/court-fee/routes.js";
import { courtMediationRoutes } from "./modules/court-mediation/routes.js";
import { caseAllocationRoutes } from "./modules/case-allocation/routes.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { registerRateLimit } from "@civitasone/rate-limit";
import { randomUUID } from "node:crypto";

/**
 * court-service Fastify application factory.
 *
 * Mirrors the established sibling-service shape (visitor / citizen / finance):
 *   1. fail-fast PII key assertion (never boot fail-open),
 *   2. structured Pino logger with a correlation-id request id,
 *   3. CORS + Keycloak auth plugin,
 *   4. per-request tenant transaction hook (sets the app.tenant_id GUC so
 *      PostgreSQL RLS enforces isolation even if an app-layer WHERE is missed),
 *   5. ops routes — /health (+/ready) DB+Redis+Queue readiness/liveness and
 *      /metrics (Prometheus) — provided by @civitasone/observability,
 *   6. module route registrations (added incrementally — see task 19.2),
 *   7. the standard error handler that maps HttpError → the standard envelope
 *      `{ error: { code, message, details?, correlationId } }` and collapses
 *      unhandled errors to a generic 500 (raw PG/Redis errors never leak).
 */
export async function buildApp(): Promise<FastifyInstance> {
  // Fail-fast if COURT_PII_KEY is absent/too short so we never boot fail-open
  // (party personal_email / personal_phone are PII-encrypted at rest).
  assertPiiKeyConfigured();

  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

  // UAT F65: fail fast in production when no DSC trust store is configured
  // (court orders would otherwise be issued on self-signed DSCs); WARN once
  // outside production. Uses the app logger (its config + redaction).
  assertDscChainTrustConfigured(undefined, app.log);

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });

  await app.register(authPlugin);

  // Plugin must be registered for the per-route rate limits (crypto/OAuth routes).
  await registerRateLimit(app, { max: 200, timeWindow: "1 minute" });

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));

  // Court-service hardening: source the RLS tenant from the AUTHENTICATED
  // token (req.ctx, populated by authPlugin's earlier onRequest hook), not the
  // client-supplied x-tenant-id header. Ensures the app.tenant_id GUC is set
  // for token-based requests so RLS enforces isolation on reads AND writes.
  app.addHook("onRequest", async (req) => {
    const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
    if (tid) tenantStorage.enterWith({ tenantId: tid });
  });

  // /health (+/ready) readiness+liveness over DB + Redis + Queue, and /metrics
  // (Prometheus: request rate, error rate, p50/p95/p99, cache/queue signals).
  registerOpsRoutes(app, { service: "court-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });

  // ─── Module route registrations ──────────────────────────────────────────
  // Added one per module as each is scaffolded, then fully wired in task 19.2
  // ("Wire app.ts with all module routes and middleware"). Keep registrations
  // in the same order as the design's module table so a missing one is obvious:
  //   case-registry, court-registry, cause-list, hearing, order, filing.
  await app.register(caseRegistryRoutes);
  await app.register(courtRegistryRoutes);
  await app.register(caseLifecycleRoutes);
  await app.register(hearingRoutes);
  await app.register(filingRoutes);
  await app.register(orderRoutes);
  await app.register(causeListRoutes);
  await app.register(scrutinyRoutes);
  await app.register(noticeRoutes);
  await app.register(complianceRoutes);
  await app.register(appealRoutes);
  await app.register(partyRoutes);
  await app.register(evidenceRoutes);
  await app.register(orderIssuanceRoutes);
  await app.register(configRoutes);
  await app.register(certifiedCopyRoutes);
  await app.register(parcelRoutes);
  await app.register(publicLookupRoutes);
  await app.register(courtDocumentsRoutes);
  await app.register(limitationSlaRoutes);
  await app.register(workingCalendarRoutes);
  await app.register(courtOfficerRoutes);
  await app.register(courtRoomRoutes);
  await app.register(adjournmentRoutes);
  await app.register(courtFeeRoutes);
  await app.register(courtMediationRoutes);
  await app.register(caseAllocationRoutes);
  // await app.register(courtRegistryRoutes);
  // await app.register(causeListRoutes);
  // await app.register(hearingRoutes);
  // await app.register(orderRoutes);
  // await app.register(filingRoutes);

  registerSchemaErrorHandler(app, HttpError);

  return app;
}
