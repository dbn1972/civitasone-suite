import Fastify, { type FastifyInstance } from "fastify";
import { registerOpsRoutes, dbPing } from "@civitasone/observability";
import { createTenantTxHook, tenantStorage } from "@civitasone/db";
import { cache, queue } from "./shared/infra.js";
import { db, sqlClient } from "./shared/db.js";
import { registerSchemaErrorHandler } from "@civitasone/schemas/plugin";
import { HttpError } from "./shared/context.js";
import cors from "@fastify/cors";
import { authPlugin } from "@civitasone/auth/plugin";
import { randomUUID } from "node:crypto";
import { writeAuditLog } from "./shared/audit.js";
import { employeeRoutes }   from "./modules/employee/routes.js";
import { locationEmployeeRoutes } from "./modules/employee/location-employees.js";
import { nomineeAddressRoutes } from "./modules/employee/nominee-address-routes.js";
import { leaveRoutes }      from "./modules/leave/routes.js";
import { leaveConversionRoutes } from "./modules/leave/conversion-routes.js";
import { leaveContextRoutes } from "./modules/leave/context-routes.js";
import { attendanceRoutes } from "./modules/attendance/routes.js";
import { recruitmentRoutes, publicRecruitmentRoutes } from "./modules/recruitment/routes.js";
import { jdTemplateRoutes } from "./modules/recruitment/jd-template-routes.js";
import { recruitmentSettingsRoutes } from "./modules/recruitment/settings-routes.js";
import { piiRevealRoutes } from "./modules/recruitment/pii-reveal-routes.js";
import { careersResumeRoutes } from "./modules/recruitment/careers-resume-routes.js";
import { admitCardRoutes } from "./modules/recruitment/admit-card-routes.js";
import { candidatePublicAuthRoutes } from "./modules/recruitment/candidate-public-auth-routes.js";
import { candidatePublicPortalRoutes } from "./modules/recruitment/candidate-public-portal-routes.js";
import { trainingRoutes }   from "./modules/training/routes.js";
import { dashboardRoutes }  from "./modules/dashboard/routes.js";
import { orgChartRoutes }   from "./modules/orgchart/routes.js";
import { appraisalRoutes }  from "./modules/appraisals/routes.js";
import { feedbackRoutes } from "./modules/appraisals/feedback-routes.js";
import { internalRoutes }   from "./modules/internal/routes.js";
import { retirementAccountsRoutes } from "./modules/internal/retirement-accounts-routes.js";
import { holidayRoutes } from "./modules/holidays/routes.js";
import { leaveTypesReadRoutes } from "./modules/leave/leave-types-route.js";
import { reportRoutes } from "./modules/reports/routes.js";
import { bulkImportRoutes } from "./modules/bulk-import/routes.js";
import { selfServiceRoutes } from "./modules/self-service/routes.js";
import { policyAdminRoutes } from "./modules/leave/policy-admin-routes.js";
import { leaveTypeAdminRoutes } from "./modules/leave/type-admin-routes.js";
import { leavePolicyVersionRoutes } from "./modules/leave/policy-version-routes.js";
import { policySettingsRoutes } from "./modules/policy-settings/routes.js";
import { geoAttendanceRoutes } from "./modules/geo-attendance/routes.js";
import { faceVerificationRoutes } from "./modules/face-verification/routes.js";
import { aiFraudRoutes } from "./modules/ai-fraud/routes.js";
import { interviewRoutes } from "./modules/recruitment/interview-routes.js";
import { requisitionRoutes } from "./modules/recruitment/requisition-routes.js";
import { eligibilityRoutes } from "./modules/recruitment/eligibility-routes.js";
import { screeningRoutes } from "./modules/recruitment/screening-routes.js";
import { screeningOverrideRoutes } from "./modules/recruitment/screening-override-routes.js";
import { rejectionNoticeRoutes } from "./modules/recruitment/rejection-notice-routes.js";
import { interviewCommsRoutes } from "./modules/recruitment/interview-comms-routes.js";
import { interviewResponseRoutes } from "./modules/recruitment/interview-response-routes.js";
import { interviewRecordingRoutes } from "./modules/recruitment/interview-recording-routes.js";
import { applicationFeeRoutes } from "./modules/recruitment/application-fee-routes.js";
import { applicationPdfRoutes } from "./modules/recruitment/application-pdf-routes.js";
import { interviewCalendarRoutes } from "./modules/recruitment/interview-calendar-routes.js";
import { externalSeamRoutes } from "./modules/recruitment/external-seams-routes.js";
import { offerRoutes } from "./modules/recruitment/offer-routes.js";
import { offerExtraRoutes } from "./modules/recruitment/offer-extra-routes.js";
import { selectionListRoutes } from "./modules/recruitment/selection-routes.js";
import { reservationRoutes as recruitmentReservationRoutes } from "./modules/recruitment/reservation-routes.js";
import { coiRoutes } from "./modules/recruitment/coi-routes.js";
import { candidateReferenceRoutes } from "./modules/recruitment/reference-routes.js";
import { candidateSkillsRoutes } from "./modules/recruitment/skills-routes.js";
import { qualificationRoutes } from "./modules/recruitment/qualification-routes.js";
import { candidateRoutes } from "./modules/recruitment/candidate-routes.js";
import { candidateResumeRoutes } from "./modules/recruitment/resume-routes.js";
import { otpVerifyRoutes } from "./modules/recruitment/otp-verify-routes.js";
import { jobPublicationRoutes } from "./modules/recruitment/publication-routes.js";
import { editionPolicyRoutes } from "./modules/recruitment/edition-policy-routes.js";
import { applicationScorecardRoutes } from "./modules/recruitment/application-scorecards-routes.js";
import { assessmentBlueprintRoutes } from "./modules/recruitment/blueprint-routes.js";
import { assessmentAttemptRoutes } from "./modules/recruitment/attempt-routes.js";
import { assessmentResultRoutes } from "./modules/recruitment/result-routes.js";
import { assessmentReportRoutes } from "./modules/recruitment/report-routes.js";
import { interviewScoringRoutes } from "./modules/recruitment/interview-scoring-routes.js";
import { interviewPanelRoutes } from "./modules/recruitment/panel-routes.js";
import { leaveCancelRoutes } from "./modules/leave/cancel-route.js";
import { compOffRoutes } from "./modules/leave/comp-off-routes.js";
import { leaveYearEndRoutes } from "./modules/leave/year-end-routes.js";
import { fnfRoutes } from "./modules/employee/fnf-route.js";
import { lifecycleRoutes } from "./modules/lifecycle/routes.js";
import { applyPostingRoutes } from "./modules/workforce-core/apply-posting/routes.js";
import { isPostingLedgerEnabled } from "./modules/workforce-core/config.js";
import { holdsReadRoutes } from "./modules/workforce-core/holds/routes.js";
import { onboardingRoutes } from "./modules/lifecycle/onboarding-routes.js";
import { bgvPropertyPolicyRoutes } from "./modules/lifecycle/bgv-property-policy-routes.js";
import { serviceBookRoutes } from "./modules/service-book/routes.js";
import { pensionRoutes } from "./modules/pension/routes.js";
import { pensionCaseRoutes } from "./modules/pension/case-routes.js";
import { aparRoutes } from "./modules/apar/routes.js";
import { seniorityRoutes } from "./modules/seniority/routes.js";
import { dpcRoutes } from "./modules/seniority/dpc-routes.js";
import { gpfRoutes } from "./modules/gpf/routes.js";
import { npsRoutes } from "./modules/nps/routes.js";
import { cpfRoutes } from "./modules/cpf/routes.js";
import { deputationRoutes } from "./modules/deputation/routes.js";
import { payProfileRoutes } from "./modules/pay-profile/routes.js";
import { grievanceRoutes } from "./modules/grievance/routes.js";
import { onboardingTemplateRoutes } from "./modules/lifecycle/onboarding-template.js";
import { claimsRoutes } from "./modules/claims/routes.js";
import { schedulerRoutes } from "./modules/scheduler/routes.js";
import { disciplinaryRoutes } from "./modules/disciplinary/routes.js";
import { coiDeclarationRoutes } from "./modules/disciplinary/coi-routes.js";
import { agent1GapRoutes } from "./modules/employee/agent1-gap-routes.js";
import { holdRoutes } from "./modules/lifecycle/hold-routes.js";
import { m7ListRoutes } from "./modules/lifecycle/m7-list-routes.js";
import { iccRoutes } from "./modules/disciplinary/icc-routes.js";
import { reservationRoutes } from "./modules/reservation/routes.js";
import { rtiRoutes } from "./modules/rti/routes.js";
import { socialRoutes } from "./modules/social/routes.js";
import { pulseGoalsRoutes } from "./modules/social/pulse-routes.js";
import { performanceDevRoutes } from "./modules/gap-features/performance-dev-routes.js";
import { idCardRoutes } from "./modules/id-cards/routes.js";
import { visitingCardRoutes } from "./modules/visiting-cards/routes.js";
import { deviceTrustRoutes } from "./modules/device-trust/routes.js";
import { boardIntakeRoutes } from "./modules/board-intake/routes.js";
import { assessmentRoutes } from "./modules/assessment/routes.js";
import { trainingAdminRoutes } from "./modules/training-admin/routes.js";
import { learningRoutes } from "./modules/learning/routes.js";
import { competencyRoutes } from "./modules/competency/routes.js";
import { contractRoutes } from "./modules/contracts/routes.js";
import { integrationRoutes } from "./modules/integration/routes.js";
import { consultantInvoiceRoutes } from "./modules/consultant-invoice/routes.js";
import { contractorBillRoutes } from "./modules/contractor-bill/routes.js";
import { apprenticeStipendRoutes } from "./modules/apprentice-stipend/routes.js";
import { registerRateLimit } from "@civitasone/rate-limit";
import { INTERNAL_PROXY_TRUST } from "./modules/recruitment/careers-resume.js";
import { loadModuleProfile, type NonCoreModule } from "./shared/module-profile.js";
import { SAFE_LOG_SERIALIZERS } from "./shared/safe-error-log.js";

/**
 * `req` log serializer without the query string: a lookup key or any other value sent as a query parameter must never
 * reach the request log (the UAN lookup is a POST body, this is defence in depth for every route).
 */
export function reqWithoutQuery(req: { method?: string; url?: string; hostname?: string; host?: string; ip?: string; socket?: { remotePort?: number | undefined } | undefined }): Record<string, unknown> {
  const url = typeof req.url === "string" ? req.url.split("?")[0] : req.url;
  return { method: req.method, url, hostname: req.hostname ?? req.host, remoteAddress: req.ip, remotePort: req.socket?.remotePort };
}

export async function buildApp(opts: { logStream?: NodeJS.WritableStream } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    // No PII from database errors in request logs (shared/safe-error-log.ts).
    logger: { level: process.env.LOG_LEVEL ?? "info", serializers: { ...SAFE_LOG_SERIALIZERS, req: reqWithoutQuery }, ...(opts.logStream ? { stream: opts.logStream } : {}) },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
    // Trust X-Forwarded-For only from internal peers (gateway / web tier), so req.ip is the real client and an
    // external caller cannot forge it. Deliberately not `true`.
    trustProxy: INTERNAL_PROXY_TRUST,
  });

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });

  await app.register(authPlugin);

  // M2: per-user rate limiting -- 300 req/min keyed by actorId, ops paths excluded.
  await registerRateLimit(app, {
    max: 300,
    timeWindow: "1 minute",
    keyGenerator: (req) => (req as any).ctx?.actorId ?? req.ip ?? "anonymous",
    skip: (req) => (req.url ?? "").startsWith("/health") || (req.url ?? "").startsWith("/ready") || (req.url ?? "").startsWith("/metrics"),
  });

  // G2: RLS enforcement — set app.tenant_id GUC per request so RLS policies
  // enforce tenant isolation even if app-layer WHERE is accidentally omitted.
  app.addHook("onRequest", createTenantTxHook(db));

  // Source the RLS tenant from the AUTHENTICATED token (req.ctx, populated by
  // authPlugin earlier onRequest hook), not the client-supplied x-tenant-id
  // header. createTenantTxHook only enters AsyncLocalStorage when x-tenant-id is
  // present; token-based requests omit it, so without this the app.tenant_id GUC
  // stays unset and -- under a NOBYPASSRLS role + FORCE ROW LEVEL SECURITY -- the
  // fail-closed policy returns zero rows on reads. Sourcing tenantId from the
  // verified token makes scopedRead transaction set the GUC so RLS enforces
  // isolation on reads AND writes. Mirrors meeting-service.
  app.addHook("onRequest", async (req) => {
    const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
    if (tid) tenantStorage.enterWith({ tenantId: tid });
  });


  // Audit log: record every successful mutation (non-GET/HEAD/OPTIONS with 2xx status).
  app.addHook('onResponse', (req, reply, done) => {
    const method = req.method;
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return done();
    const ctx = (req as { ctx?: { tenantId?: string; actorId?: string; actorType?: string; roles?: string[] } }).ctx;
    if (!ctx?.tenantId) return done();
    setImmediate(() => {
      writeAuditLog({
        tenantId: ctx.tenantId!,
        actorId: ctx.actorId ?? null,
        actorType: ctx.actorType ?? null,
        actorRoles: ctx.roles ?? [],
        method,
        path: req.url,
        statusCode: reply.statusCode,
        requestId: req.id as string,
        ipAddr: req.ip ?? null,
      }).catch(() => {});
    });
    done();
  });

  // MUST be registered BEFORE any app.register(<routes>) below: Fastify child (encapsulated)
  // contexts copy the parent error handler when they are created, so a handler set after the
  // routes only covers the root context and every ZodError / HttpError thrown inside a route
  // module without its own handler fell through to the default 500 (UAT API sweep 2026-10-28).
  registerSchemaErrorHandler(app, HttpError, { delegateFrameworkClientErrors: true, delegateValidationErrors: true });

  registerOpsRoutes(app, { service: "hrms-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });


  // ── Module profile (ST-M01-04 / D-ST-23) ────────────────────────────────
  // Register CORE (Workforce Core) routes always; register non-core routes
  // only when the HRMS_MODULES allow-list enables them. Unset => all on
  // (today's behaviour, no regression); "core" => Workforce Core only.
  const profile = loadModuleProfile();
  app.log.info(
    { hrmsModules: profile.raw ?? "(unset=all)", coreOnly: profile.coreOnly, enabledNonCore: [...profile.enabledNonCore].sort() },
    "hrms-service module profile",
  );
  const nonCore = (m: NonCoreModule) => profile.isNonCoreEnabled(m);

  // ── CORE: Workforce Core — always registered (STANDALONE-FEASIBILITY §4,
  // _work/2-workforce-core.md §7): employee basics + masters, departments /
  // designations / office hierarchy, posting-related lifecycle + service book,
  // sanctioned posts / occupancy / manpower, bulk import, cross-service
  // internal surface, dashboard / reports / holidays / scheduler.
  await app.register(employeeRoutes);
  await app.register(locationEmployeeRoutes);
  await app.register(nomineeAddressRoutes);
  await app.register(dashboardRoutes);
  await app.register(orgChartRoutes);
  await app.register(internalRoutes);
  await app.register(holidayRoutes);
  await app.register(reportRoutes);
  await app.register(bulkImportRoutes);
  await app.register(lifecycleRoutes);
  // ST-M01-09: the applyPosting HTTP affordance is mounted ONLY when the
  // Workforce Core posting ledger is enabled (M01 exit criterion 2). Flag off =
  // the route is absent and the legacy transfer behaviour is unchanged.
    if (isPostingLedgerEnabled()) {
      await app.register(applyPostingRoutes);
      // ST-M01-10: the hold-registry read API (eligibility consumption) is
      // mounted under the same flag — flag off = the route is absent.
      await app.register(holdsReadRoutes);
    }
  await app.register(onboardingRoutes);
  await app.register(onboardingTemplateRoutes);
  await app.register(bgvPropertyPolicyRoutes);
  await app.register(serviceBookRoutes);
  await app.register(seniorityRoutes);
  await app.register(dpcRoutes);
  await app.register(holdRoutes);
  await app.register(m7ListRoutes);
  await app.register(reservationRoutes);
  await app.register(schedulerRoutes);
  const { manpowerPlanningRoutes } = await import("./modules/manpower-planning/routes.js");
  await app.register(manpowerPlanningRoutes);
  await app.register((await import("./modules/service-book/pdf-routes.js")).serviceBookPdfRoutes);
  await app.register((await import("./modules/employee/masters-routes.js")).mastersRoutes);
  await app.register((await import("./modules/employee/employee-types-routes.js")).employeeTypeRoutes);
  // S8-G4: private grade bands (C2/T3/M2 ...) for tenants not on the 7th CPC pay matrix.
  await app.register((await import("./modules/grade-bands/routes.js")).gradeBandRoutes);
  await app.register((await import("./modules/employee/engagement-policy.js")).engagementPolicyRoutes);
  // GAP-ADMIN-BULK-SCAN-02: scan-link target (lookup + scanned-documents read).
  const { scanLinkRoutes } = await import("./modules/employee/scan-link-routes.js");
  await app.register(scanLinkRoutes);
  // W1 SF-05a: audited reveal of employee PAN / Aadhaar / bank / phone.
  await app.register((await import("./modules/employee/pii-reveal.js")).employeePiiRevealRoutes);

  // ── NON-CORE: gated by HRMS_MODULES ──────────────────────────────────────
  // leave
  if (nonCore("leave")) {
    await app.register(leaveRoutes);
    await app.register(leaveConversionRoutes);
    await app.register(leaveContextRoutes);
    await app.register(leaveTypesReadRoutes);
    await app.register(policyAdminRoutes);
    await app.register(leaveTypeAdminRoutes);
    await app.register(leavePolicyVersionRoutes);
    await app.register(policySettingsRoutes);
    await app.register(leaveCancelRoutes);
    // UAT T-PERIOD D-14: leave year-end dry run.
    await app.register(leaveYearEndRoutes);
    await app.register(compOffRoutes);
  }
  // attendance
  if (nonCore("attendance")) {
    await app.register(attendanceRoutes);
    await app.register(geoAttendanceRoutes);
    await app.register(faceVerificationRoutes);
  }
  // recruitment
  if (nonCore("recruitment")) {
    await app.register(recruitmentRoutes);
    await app.register(publicRecruitmentRoutes);
    await app.register(jdTemplateRoutes);
    await app.register(recruitmentSettingsRoutes);
    await app.register(piiRevealRoutes);
    await app.register(careersResumeRoutes);
    await app.register(admitCardRoutes);
    await app.register(candidatePublicAuthRoutes);
    await app.register(candidatePublicPortalRoutes);
    await app.register(interviewRoutes);
    await app.register(requisitionRoutes);
    await app.register(eligibilityRoutes);
    await app.register(screeningRoutes);
    await app.register(screeningOverrideRoutes);
    await app.register(rejectionNoticeRoutes);
    await app.register(interviewCommsRoutes);
    await app.register(interviewResponseRoutes);
    await app.register(interviewRecordingRoutes);
    await app.register(applicationFeeRoutes);
    await app.register(applicationPdfRoutes);
    await app.register(interviewCalendarRoutes);
    await app.register(externalSeamRoutes);
    await app.register(offerRoutes);
    await app.register(offerExtraRoutes);
    await app.register(selectionListRoutes);
    await app.register(recruitmentReservationRoutes);
    await app.register(coiRoutes);
    await app.register(candidateReferenceRoutes);
    await app.register(candidateSkillsRoutes);
    await app.register(qualificationRoutes);
    await app.register(candidateRoutes);
    await app.register(candidateResumeRoutes);
    await app.register(otpVerifyRoutes);
    await app.register(jobPublicationRoutes);
    await app.register(editionPolicyRoutes);
    await app.register(applicationScorecardRoutes);
    const { recruitmentAiRoutes } = await import("./modules/ai-ml/recruitment-ai.js");
    await app.register(recruitmentAiRoutes);
  }
  // appraisal
  if (nonCore("appraisal")) {
    await app.register(appraisalRoutes);
    await app.register(feedbackRoutes);
    await app.register(aparRoutes);
  }
  // payroll_facing: pension / gpf / nps / cpf / pay-matrix / pay-profile /
  // loans / claims / medical / benefits / retirement / separation (fnf).
  if (nonCore("payroll_facing")) {
    await app.register(fnfRoutes);
    await app.register(pensionRoutes);
    await app.register(pensionCaseRoutes);
    await app.register(retirementAccountsRoutes);
    await app.register(gpfRoutes);
    await app.register(npsRoutes);
    await app.register(cpfRoutes);
    await app.register(payProfileRoutes);
    await app.register(claimsRoutes);
    await app.register((await import("./modules/pay-matrix/routes.js")).payMatrixRoutes);
    await app.register((await import("./modules/employee/loans-routes.js")).loansRoutes);
    const { medicalClaimsRoutes } = await import("./modules/medical/routes.js");
    await app.register(medicalClaimsRoutes);
  }
  // training & learning
  if (nonCore("training")) {
    await app.register(trainingRoutes);
    await app.register(trainingAdminRoutes);
    await app.register(learningRoutes);
  }
  // social / engagement
  if (nonCore("social")) {
    await app.register(socialRoutes);
    await app.register(pulseGoalsRoutes);
  }
  // disciplinary / vigilance (incl. ICC + grievance)
  if (nonCore("disciplinary")) {
    await app.register(disciplinaryRoutes);
    await app.register(coiDeclarationRoutes);
    await app.register(iccRoutes);
    await app.register(grievanceRoutes);
  }
  // deputation (a non-core mover; core transfers live in lifecycle)
  if (nonCore("deputation")) {
    await app.register(deputationRoutes);
  }
  // contracts & engagements (consultant / contractor / apprentice / outsourced)
  if (nonCore("contracts")) {
    await app.register(consultantInvoiceRoutes);
    await app.register(contractorBillRoutes);
    await app.register(apprenticeStipendRoutes);
    await app.register(contractRoutes);
    const { outsourcedRoutes } = await import("./modules/outsourced/routes.js");
    await app.register(outsourcedRoutes);
  }
  // assessment
  if (nonCore("assessment")) {
    await app.register(assessmentBlueprintRoutes);
    await app.register(assessmentAttemptRoutes);
    await app.register(assessmentResultRoutes);
    await app.register(assessmentReportRoutes);
    await app.register(interviewScoringRoutes);
    await app.register(interviewPanelRoutes);
    await app.register(assessmentRoutes);
  }
  // id cards & visiting cards
  if (nonCore("id_cards")) {
    await app.register(idCardRoutes);
    await app.register(visitingCardRoutes);
  }
  // device trust
  if (nonCore("device_trust")) {
    await app.register(deviceTrustRoutes);
  }
  // ai (ml / fraud / predictions)
  if (nonCore("ai")) {
    await app.register(aiFraudRoutes);
    const { aiPredictionsRoutes } = await import("./modules/ai-predictions/routes.js");
    await app.register(aiPredictionsRoutes);
    const { faceVerificationMlRoutes } = await import("./modules/ai-ml/face-verification.js");
    await app.register(faceVerificationMlRoutes);
    const { documentOcrRoutes } = await import("./modules/ai-ml/document-ocr.js");
    await app.register(documentOcrRoutes);
    const { nluChatbotRoutes } = await import("./modules/ai-ml/nlu-chatbot.js");
    await app.register(nluChatbotRoutes);
    const { aiPluginRegistryRoutes } = await import("./modules/ai-ml/plugin-registry.js");
    await app.register(aiPluginRegistryRoutes);
  }
  // rti
  if (nonCore("rti")) {
    await app.register(rtiRoutes);
  }
  // gap features (compensation plans, performance-dev, agent1-gap)
  if (nonCore("gap_features")) {
    await app.register(agent1GapRoutes);
    const { hrmsGapRoutes } = await import("./modules/gap-features/routes.js");
    await app.register(hrmsGapRoutes);
    await app.register(performanceDevRoutes);
  }
  // workforce planning (budgeted-headcount analytics; distinct from manpower
  // sanctioned-post core)
  if (nonCore("workforce_planning")) {
    const { workforcePlanningRoutes } = await import("./modules/workforce-planning/routes.js");
    await app.register(workforcePlanningRoutes);
  }
  // board intake
  if (nonCore("board_intake")) {
    await app.register(boardIntakeRoutes);
  }
  // competency
  if (nonCore("competency")) {
    await app.register(competencyRoutes);
  }
  // self-service / ESS
  if (nonCore("self_service")) {
    await app.register(selfServiceRoutes);
  }
  // integration sync (external HRMS adapter stub); kept available whenever any
  // non-core module is on. Harmless in core-only (no routes beyond last_sync).
  if (!profile.coreOnly) {
    await app.register(integrationRoutes);
  }

  // Local audit log — records all mutating HR operations for e-Governance compliance.
  // Supplements the central audit-service outbox events with a co-located trail.
  const { createAuditHook } = await import("./shared/audit-log.js");
  app.addHook("onResponse", createAuditHook());

  return app;
}
