import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { randomUUID } from "node:crypto";
import { registerRateLimit } from "@civitasone/rate-limit";
import { contactRoutes } from "./modules/contacts/routes.js";
import { dealRoutes } from "./modules/deals/routes.js";
import { forecastRoutes } from "./modules/deals/forecast-route.js";
import { activityRoutes } from "./modules/activities/routes.js";
import { dashboardRoutes } from "./modules/dashboard/routes.js";
import { pipelineRoutes } from "./modules/pipelines/routes.js";
import { customFieldRoutes } from "./modules/custom-fields/routes.js";
import { customFieldValueRoutes } from "./modules/custom-fields/values-routes.js";
import { mastersRoutes } from "./modules/masters/masters-routes.js";
import { leadScoreRoutes } from "./modules/leads/score-route.js";
import { inboundLeadRoutes } from "./modules/leads/inbound-routes.js";
import { completenessRoutes } from "./modules/leads/completeness-route.js";
import { lifecycleRoutes } from "./modules/leads/lifecycle-routes.js";
import { leadFieldRuleRoutes } from "./modules/leads/field-rules-routes.js";
import { leadCaptureFormRoutes } from "./modules/leads/capture-forms-routes.js";
import { publicLeadCaptureRoutes } from "./modules/leads/public-routes.js";
import { qualificationRoutes } from "./modules/leads/qualification-routes.js";
import { leadScoreRuleRoutes } from "./modules/leads/score-rules-routes.js";
import { leadReasonCodeRoutes } from "./modules/leads/reason-codes-routes.js";
import { hierarchyRoutes } from "./modules/accounts/hierarchy-routes.js";
import { rolesRoutes } from "./modules/contacts/roles-routes.js";
import { identityRoutes } from "./modules/contacts/identity-routes.js";
import { dedupRoutes } from "./modules/contacts/dedup-routes.js";
import { mergeRoutes } from "./modules/contacts/merge-routes.js";
import { dataQualityRoutes } from "./modules/dashboard/data-quality-routes.js";
import { conversionRoutes } from "./modules/contacts/conversion-routes.js";
import { closeRoutes } from "./modules/deals/close-routes.js";
import { teamRoutes } from "./modules/teams/routes.js";
import { planRoutes } from "./modules/accounts/plans-routes.js";
import { qbrRoutes } from "./modules/accounts/qbr-routes.js";
import { tenderRoutes } from "./modules/deals/tenders-routes.js";
import { quotationRoutes } from "./modules/deals/quotations-routes.js";
import { nextActionRoutes } from "./modules/activities/next-action-routes.js";
import { captureRoutes } from "./modules/activities/capture-routes.js";
import { recurringTaskRoutes } from "./modules/activities/recurring-routes.js";
import { campaignRoiRoutes } from "./modules/dashboard/campaign-roi-routes.js";
import { analyticsRoutes } from "./modules/dashboard/analytics-routes.js";
import { section8Routes } from "./modules/dashboard/section8-routes.js";
import { controlTowerRoutes } from "./modules/dashboard/control-tower-routes.js";
import { onboardingRoutes } from "./modules/onboarding/routes.js";
import { sentimentRoutes } from "./modules/sentiment/routes.js";
import { citizenFeedbackRoutes } from "./modules/sentiment/feedback-routes.js";
import { assignmentRoutes } from "./modules/assignment/routes.js";
import { communicationRoutes } from "./modules/communications/routes.js";
import { sendRoutes } from "./modules/communications/send-routes.js";
import { previewRoutes } from "./modules/communications/preview-routes.js";
import { templatePreviewRoutes } from "./modules/communications/template-preview-routes.js";
import { campaignApprovalRoutes } from "./modules/communications/campaign-approval-routes.js";
import { cannedResponseRoutes } from "./modules/communications/canned-responses/routes.js";
import { addressRoutes } from "./modules/addresses/routes.js";
import { accountRelationshipRoutes } from "./modules/accounts/relationships-routes.js";
import { integrationRoutes } from "./modules/integrations/routes.js";
import { threeSixtyRoutes } from "./modules/contacts/three-sixty-routes.js";
import { timelineRoutes } from "./modules/contacts/timeline-routes.js";
import { taskEscalationRuleRoutes } from "./modules/activities/task-escalation-routes.js";
import { directoryRoutes } from "./modules/directory/routes.js";
import { stageLimitRoutes } from "./modules/deals/stage-limits-routes.js";
import { productRoutes } from "./modules/products/routes.js";
import { priceBookRoutes } from "./modules/price-books/routes.js";
import { quotationApprovalRoutes } from "./modules/deals/quotation-approval-routes.js";
import { documentRoutes } from "./modules/documents/routes.js";
import { documentTypeRoutes } from "./modules/documents/types-routes.js";
// Generic CRM gaps
import { commissionRoutes } from "./modules/commissions/routes.js";
import { referralRoutes } from "./modules/referrals/routes.js";
import { appointmentRoutes } from "./modules/appointments/routes.js";
import { flagRoutes } from "./modules/contacts/flags-routes.js";
import { subscriptionRoutes } from "./modules/subscriptions/routes.js";
import { volumeVsActualRoutes } from "./modules/dashboard/volume-vs-actual-routes.js";
import { sponsorRoutes } from "./modules/accounts/sponsors-routes.js";
import { grievanceRoutes } from "./modules/grievances/routes.js";
import { grievanceCategoryRoutes } from "./modules/grievances/categories-routes.js";
import { serviceRequestRoutes } from "./modules/service-requests/routes.js";
import { serviceTypeRoutes } from "./modules/service-requests/types-routes.js";
import { rtiRoutes } from "./modules/rti/rti-route.js";
// F2 — server-side audited CSV exports (contacts, service-requests, grievances,
// activities, lead-capture-forms).
import { contactExportRoutes } from "./modules/contacts/export-routes.js";
import { serviceRequestExportRoutes } from "./modules/service-requests/export-routes.js";
import { grievanceExportRoutes } from "./modules/grievances/export-routes.js";
import { activityExportRoutes } from "./modules/activities/export-routes.js";
import { leadCaptureFormExportRoutes } from "./modules/leads/export-routes.js";
import { piiRevealRoutes } from "./shared/pii-reveal-routes.js";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
    /**
     * Fastify's default is 100. That interacted badly with the PUBLIC lead-capture route
     * (LM-002): a `:formKey` longer than 100 characters did not MATCH the route at all, so
     * it fell to the not-found path and `authPlugin` — which cannot see `config.public` for
     * an unmatched route — answered 401 instead of the uniform 404 that route promises for
     * every malformed key. Raising the cap lets the route own the decision, and its own
     * anchored 64-hex `FORM_KEY_PATTERN` (and zod on every other route's params) is what
     * actually rejects an over-long value. Still bounded, so an absurd URL is cheap to
     * refuse.
     */
    maxParamLength: 512,
  });

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });

  await app.register(authPlugin);

  // H4: per-user rate limit - 300 req / 60 s, keyed per tenantId+IP.
  // Excludes /health, /ready, /metrics naturally (low call volume).
  // Public lead-capture has its own limiter in public-routes.ts.
  await registerRateLimit(app, { max: 300, timeWindow: "1 minute" });

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));

  registerOpsRoutes(app, { service: "crm-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });
  registerSchemaErrorHandler(app, HttpError, { delegateValidationErrors: true });

  await app.register(contactRoutes);
  await app.register(dealRoutes);
  await app.register(forecastRoutes);
  await app.register(activityRoutes);
  await app.register(dashboardRoutes);
  await app.register(pipelineRoutes);
  await app.register(customFieldRoutes);
  // Decision sheet C10: custom-field value store (values live in crm.custom_field_values).
  await app.register(customFieldValueRoutes);
  // Decision sheet C5 / C6: price-book segment + channel masters, business-line master.
  await app.register(mastersRoutes);
  await app.register(leadScoreRoutes);
  await app.register(inboundLeadRoutes);
  await app.register(completenessRoutes);
  await app.register(lifecycleRoutes);
  // LM-001: per-tenant mandatory/weighted lead fields, enforced on manual capture.
  await app.register(leadFieldRuleRoutes);
  // LM-002: admin CRUD over the public form registry (crm_admin / tenant_admin / super_admin).
  await app.register(leadCaptureFormRoutes);
  // LM-002: the ONE unauthenticated write in this service. Registered last among the
  // lead routes and kept in its own file so the whole anonymous surface is auditable in
  // one place — see public-routes.ts for the threat model.
  await app.register(publicLeadCaptureRoutes);
  // LQ-001/002/004: qualification frameworks, configurable scoring + history,
  // lifecycle reason-code catalog.
  await app.register(qualificationRoutes);
  await app.register(leadScoreRuleRoutes);
  await app.register(leadReasonCodeRoutes);
  await app.register(hierarchyRoutes);
  await app.register(rolesRoutes);
  await app.register(identityRoutes);
  // DQ-001/002/004: dedup config + duplicate-check, lead/account merge, DQ dashboard.
  await app.register(dedupRoutes);
  await app.register(mergeRoutes);
  await app.register(dataQualityRoutes);
  await app.register(conversionRoutes);
  await app.register(closeRoutes);
  await app.register(teamRoutes);
  // Sprint 2: key-account planning, tenders, QBRs, next actions, activity
  // capture, recurring tasks, quotations, campaign ROI.
  await app.register(planRoutes);
  await app.register(qbrRoutes);
  await app.register(tenderRoutes);
  await app.register(quotationRoutes);
  await app.register(nextActionRoutes);
  await app.register(captureRoutes);
  await app.register(recurringTaskRoutes);
  await app.register(campaignRoiRoutes);
  // Gaps 3/4/7/9: lead response, ageing, follow-up, conversion, won/lost,
  // dormant accounts, cross-sell signals.
  await app.register(analyticsRoutes);
  // Section 8 gap-close: pipeline coverage, forecast breakdown, activity metrics,
  // campaign cost/ROI, inactive users, integration health.
  await app.register(section8Routes);
  await app.register(controlTowerRoutes);
  // P1-9: customer onboarding raised on a won deal, gated on KYC verification.
  await app.register(onboardingRoutes);
  // P2-6: Voice-of-Customer reporting over scored interactions.
  await app.register(sentimentRoutes);
  // GAP-CRM-VOICE-OF-CUSTOMER-FEEDBACK-05: citizen self-reported ratings + comment.
  await app.register(citizenFeedbackRoutes);
  await app.register(assignmentRoutes);
  // ── ACM: Activity/Follow-up + Account/Contact management ──
  await app.register(communicationRoutes);
  // CO-001: send / bulk-send communications via notification-service
  await app.register(sendRoutes);
  // Gap 1: campaign cost preview
  await app.register(previewRoutes);
  // CH-04: template variable resolved preview
  await app.register(templatePreviewRoutes);
  // Gap 2: campaign approval workflow
  await app.register(campaignApprovalRoutes);
  // Gap 5: canned responses / quick-reply for agents
  await app.register(cannedResponseRoutes);
  await app.register(addressRoutes);
  await app.register(accountRelationshipRoutes);
  await app.register(integrationRoutes);
  await app.register(threeSixtyRoutes);
  // G6: Unified customer timeline aggregating CRM-local + cross-service data
  await app.register(timelineRoutes);
  await app.register(taskEscalationRuleRoutes);
  // GAP-CRM-TASK-ESCALATION-01/-02/-03: staff + role pickers any CRM role can use.
  await app.register(directoryRoutes);
  // ── OP/QP: opportunity + product/pricing/quotation surfaces ──
  await app.register(stageLimitRoutes);
  await app.register(productRoutes);
  await app.register(priceBookRoutes);
  await app.register(quotationApprovalRoutes);
  // ── DM: Document & Attachment Management (BRD §7.12) ──
  await app.register(documentRoutes);
  await app.register(documentTypeRoutes);
  // ── Generic CRM gaps ──
  await app.register(commissionRoutes);
  await app.register(referralRoutes);
  await app.register(appointmentRoutes);
  await app.register(flagRoutes);
  await app.register(subscriptionRoutes);
  await app.register(volumeVsActualRoutes);
  await app.register(sponsorRoutes);
  // ── Citizen Relationship Management — grievances + service requests ──
  await app.register(grievanceRoutes);
  // GAP-CRM-GRIEVANCES-NEW-03: admin-editable grievance-category master.
  await app.register(grievanceCategoryRoutes);
  await app.register(serviceRequestRoutes);
  // GAP-CRM-SERVICE-REQUESTS-NEW-02: admin-editable service-type master.
  await app.register(serviceTypeRoutes);
  // RTI Act 2005 — 30-day statutory response register
  await app.register(rtiRoutes);

  // F1-05: audited server-side PII reveal (grievances/rti/service_request/
  // onboarding/contact). One field per call, PII-read roles only, audited.
  await app.register(piiRevealRoutes);

  // ── F2: server-side audited CSV exports ──
  await app.register(contactExportRoutes);
  await app.register(serviceRequestExportRoutes);
  await app.register(grievanceExportRoutes);
  await app.register(activityExportRoutes);
  await app.register(leadCaptureFormExportRoutes);

  return app;
}
