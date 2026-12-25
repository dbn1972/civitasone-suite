import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import cors from "@fastify/cors";
import { registerRateLimit } from "@civitasone/rate-limit";
import { authPlugin } from "@civitasone/auth/plugin";
import { randomUUID } from "node:crypto";
import { templateRoutes } from "./modules/templates/routes.js";
import { deliveryRoutes } from "./modules/deliveries/routes.js";
import { channelRoutes } from "./modules/channels/routes.js";
import { alertRoutes } from "./modules/alerts/routes.js";
import { bulkRoutes } from "./modules/bulk/routes.js";
import { inboxRoutes } from "./modules/inbox/routes.js";
import { streamRoutes } from "./modules/stream/routes.js";
import { schedulingRoutes } from "./modules/scheduling/routes.js";
import { digestRoutes } from "./modules/digest/routes.js";
import { webhookRoutes } from "./modules/webhook/routes.js";
import { analyticsRoutes } from "./modules/analytics/routes.js";
import { dndRoutes } from "./modules/dnd/routes.js";
import { i18nRoutes } from "./modules/i18n/routes.js";
import { segmentRoutes } from "./modules/segments/routes.js";
import { approvalRoutes } from "./modules/approval/routes.js";
import { crmTimelineRoutes } from "./modules/channels/crm-timeline-routes.js";
import { channelAnalyticsRoutes } from "./modules/channels/analytics-routes.js";
import { inboundRoutes as inboundMessageRoutes } from "./modules/inbox/inbound-routes.js";
import { convertRoutes } from "./modules/inbox/convert-routes.js";
import { correlationRoutes } from "./modules/inbox/correlation-routes.js";
import { keywordRoutes } from "./modules/inbox/keyword-routes.js";
import { handoffRoutes } from "./modules/inbox/handoff-routes.js";
import { emailDeliverabilityRoutes } from "./modules/email/routes.js";
import { experimentRoutes } from "./modules/experiments/routes.js";
import { pushRoutes } from "./modules/push/routes.js";
import { bounceRoutes } from "./modules/bounces/routes.js";
import { dltRoutes } from "./modules/dlt/routes.js";
import { quotaRoutes } from "./modules/channels/quota-routes.js";
import { conversationRoutes } from "./modules/conversations/routes.js";
import { reviewQueueRoutes } from "./modules/inbox/review-queue-routes.js";
import { attachmentRoutes } from "./modules/attachments/routes.js";
import { receiptRoutes } from "./modules/receipts/routes.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });
  // CLOS2-S6-01: auth must register BEFORE the limiter so req.ctx.tenantId is set when the
  // default per-tenant key is computed (onRequest hooks run in registration order).
  await app.register(authPlugin);

  // GAP-NOTIFICATIONS-COMPOSE-01: per-route rate-limit config is read by the plugin.
  await registerRateLimit(app, { max: 200, timeWindow: "1 minute" });

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));

  // Source the RLS tenant from the AUTHENTICATED token (req.ctx, populated by
  // authPlugin's earlier onRequest hook), not the client-supplied x-tenant-id
  // header. createTenantTxHook only enters AsyncLocalStorage when x-tenant-id is
  // present; token-based requests omit it, so without this the app.tenant_id GUC
  // stays unset and -- under fail-closed RLS -- reads return zero rows. Sourcing
  // tenantId from the verified token makes scopedRead()'s transaction set the GUC
  // so RLS enforces isolation on reads AND writes.
  app.addHook("onRequest", async (req) => {
    const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
    if (tid) tenantStorage.enterWith({ tenantId: tid });
  });

  // MUST be registered BEFORE any app.register(<routes>): Fastify encapsulated route contexts copy the
  // parent error handler at creation, so a handler set afterwards only covered the root context and
  // every ZodError / FastifyError thrown inside a route module became a 500 (UAT API sweep 2026-10-28).
  registerSchemaErrorHandler(app, HttpError, { delegateFrameworkClientErrors: true, delegateValidationErrors: true });

  registerOpsRoutes(app, { service: "notification-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });


  await app.register(templateRoutes);
  await app.register(deliveryRoutes);
  await app.register(channelRoutes);
  await app.register(alertRoutes);
  await app.register(bulkRoutes);
  await app.register(inboxRoutes);
  await app.register(streamRoutes);
  await app.register(schedulingRoutes);
  await app.register(digestRoutes);
  await app.register(webhookRoutes);
  await app.register(analyticsRoutes);
  await app.register(dndRoutes);
  await app.register(i18nRoutes);
  await app.register(segmentRoutes);
  await app.register(approvalRoutes);
  await app.register(crmTimelineRoutes);
  await app.register(channelAnalyticsRoutes);
  await app.register(inboundMessageRoutes);
  await app.register(convertRoutes);
  await app.register(correlationRoutes);
  // CR-MKT-06 keyword auto-responses + F.5 human handoff (inbox extensions)
  await app.register(keywordRoutes);
  await app.register(handoffRoutes);
  // CR-MKT-04 email deliverability (DKIM/SPF/DMARC health)
  await app.register(emailDeliverabilityRoutes);
  // CR-MKT-05 A/B experiments + engagement heatmaps
  await app.register(experimentRoutes);
  // MT-006 web push + in-app messaging
  await app.register(pushRoutes);
  // INT-12 bounce classification + suppression list
  await app.register(bounceRoutes);
  // G8: DLT (TRAI) template management
  await app.register(dltRoutes);
  // G7: Channel quota management
  await app.register(quotaRoutes);
  // G5 conversation thread model (omnichannel)
  await app.register(conversationRoutes);
  // CH-07: inbound review queue for unmatched contacts
  await app.register(reviewQueueRoutes);
  // CH-19: attachment upload/download with MIME validation + malware scan
  await app.register(attachmentRoutes);
  // DEF-77 (G-08): provider delivery-receipt ingestion.
  await app.register(receiptRoutes);

  return app;
}
