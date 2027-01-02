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
import { payrollRoutes } from "./modules/payroll/routes.js";
import { payProfileRoutes } from "./modules/pay-profiles/routes.js";
import { gratuityRuleRoutes } from "./modules/gratuity-rules/routes.js";
import { arrearApprovalRoutes } from "./modules/arrears-approval/routes.js";
import { bonusRuleRoutes } from "./modules/bonus-rules/routes.js";
import { daRateRoutes } from "./modules/da-rates/routes.js";
import { payComponentRoutes } from "./modules/pay-components/routes.js";
import { loansRoutes }   from "./modules/loans/routes.js";
import { advanceRoutes } from "./modules/advances/routes.js";
import { claimRoutes }   from "./modules/claims/routes.js";
import { statutoryRoutes } from "./modules/statutory/routes.js";
import { ecrRoutes } from "./modules/statutory/ecr-routes.js";
import { payslipPdfRoutes } from "./modules/payslip-pdf/routes.js";
import { payslipDownloadRoutes } from "./modules/payslip-pdf/pdf-route.js";
import { taxRoutes } from "./modules/tax/routes.js";
import { taxProofRoutes } from "./modules/tax-proofs/routes.js";
import { statutoryReturnsRoutes } from "./modules/statutory-returns/routes.js";
import { challanRoutes } from "./modules/statutory-returns/challan-routes.js";
import { loadTaxConfig } from "./modules/tax/config.js";
import { bankTransferRoutes } from "./modules/bank-transfer/routes.js";
import { sponsorConfigRoutes } from "./modules/sponsor-config/routes.js";
import { openingYtdRoutes } from "./modules/opening-ytd/routes.js";
import { nachReturnRoutes } from "./modules/nach-return/routes.js";
import { ledgerExportRoutes } from "./modules/ledger-export/routes.js";
import { disbursementTransferRoutes } from "./modules/disbursement-transfers/routes.js";
import { nachRoutes } from "./modules/nach/routes.js";
import { fnfRoutes } from "./modules/fnf/routes.js";
import { dscConfigRoutes } from "./modules/dsc-config/routes.js";
import { bankFileSigningRoutes } from "./modules/bank-file-signing/routes.js";
import { receiptPolicyRoutes } from "./modules/reimbursement-receipt-policy/routes.js";
import { deductorConfigRoutes } from "./modules/deductor-config/routes.js";
import { form16VerifyRoutes } from "./modules/form16-verify/routes.js";
import { costingRuleRoutes } from "./modules/costing-rules/routes.js";
import { projectCostingRoutes } from "./modules/project-costing/routes.js";
import { employeeLookupRoutes } from "./modules/employee-lookup/routes.js";
import { postingHistoryRoutes } from "./modules/posting-history/routes.js";
import { letterheadRoutes } from "./modules/letterhead/routes.js";
import { returnFilingRoutes } from "./modules/return-filings/routes.js";
import { registerRateLimit } from "@civitasone/rate-limit";

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    // SEC: explicit request-body cap (1 MiB) -- bounds zod collection validation (GHSA-mrhx-c7xc-m3w5); guarded by scripts/ci/fastify-bodylimit-guard.mjs
    bodyLimit: 1_048_576,
    logger: { level: process.env.LOG_LEVEL ?? "info" },
    genReqId: (req) => (req.headers["x-correlation-id"] as string) ?? randomUUID(),
  });

  await app.register(cors, { origin: process.env.CORS_ORIGIN ?? false });

  await app.register(authPlugin);

  // Must run before any route-module `app.register(...)` calls below: Fastify's
  // setErrorHandler only applies to plugins/routes registered AFTER it in the
  // same encapsulation context (root-level state is captured per-child at the
  // child's own registration time, not re-read later). Registering it after
  // ~20 awaited route modules meant every one of those routes silently kept
  // Fastify's default handler, so a bare ZodError from route-level validation
  // leaked as a raw 500 instead of this envelope's structured 400 -- confirmed
  // for POST perquisite-components/challans, and verified to generalize to every
  // other unprotected route module in this file (see PR description for detail).
  registerSchemaErrorHandler(app, HttpError, { delegateValidationErrors: true });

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
  // authPlugin's earlier onRequest hook), not just the client-supplied
  // x-tenant-id header. createTenantTxHook only enters AsyncLocalStorage when
  // x-tenant-id is present; JWT-authenticated requests without that header
  // would otherwise get no GUC and read EMPTY under FORCE RLS. Header remains
  // the fallback; the verified JWT tenant wins when present.
  app.addHook("onRequest", async (req) => {
    const tid = (req as { ctx?: { tenantId?: string } }).ctx?.tenantId;
    if (tid) tenantStorage.enterWith({ tenantId: tid });
  });

  registerOpsRoutes(app, { service: "payroll-service", checks: { db: { ping: () => dbPing(sqlClient) }, cache, queue } });


  await loadTaxConfig();

  await app.register(payrollRoutes);
  await app.register(payProfileRoutes);
  await app.register(gratuityRuleRoutes);
  await app.register(arrearApprovalRoutes);
  await app.register(bonusRuleRoutes);
  await app.register(daRateRoutes);
  await app.register(payComponentRoutes);
  await app.register(loansRoutes);
  await app.register(advanceRoutes);
  await app.register(claimRoutes);
  await app.register(statutoryRoutes);
  await app.register(ecrRoutes);
  await app.register((await import("./modules/payroll/pension-scheme-retro.js")).pensionSchemeRetroRoutes);
  await app.register(payslipPdfRoutes);
  await app.register(payslipDownloadRoutes);
  await app.register(taxRoutes);
  await app.register(taxProofRoutes);
  await app.register(statutoryReturnsRoutes);
  await app.register(challanRoutes);
  await app.register(bankTransferRoutes);
  await app.register(sponsorConfigRoutes);
  await app.register(openingYtdRoutes);
  await app.register(nachReturnRoutes);
  await app.register(ledgerExportRoutes);
  await app.register(disbursementTransferRoutes);
  await app.register(nachRoutes);
  await app.register(fnfRoutes);
  await app.register(dscConfigRoutes);
  await app.register(bankFileSigningRoutes);
  await app.register(receiptPolicyRoutes);
  await app.register(deductorConfigRoutes);
  await app.register(form16VerifyRoutes);
  await app.register(costingRuleRoutes);
  await app.register(projectCostingRoutes);
  await app.register(employeeLookupRoutes);
  await app.register(postingHistoryRoutes);
  await app.register(letterheadRoutes);
  await app.register(returnFilingRoutes);
  const { worldClassPayrollRoutes } = await import("./modules/payroll/world-class-routes.js");
  await app.register(worldClassPayrollRoutes);
  const { gapRoutes } = await import("./modules/payroll/gap-routes.js");
  await app.register(gapRoutes);
  const { fin03Routes } = await import("./modules/payroll/fin03-routes.js");
  await app.register(fin03Routes);
  const { ptVersionRoutes } = await import("./modules/payroll/pt-versions-routes.js");
  await app.register(ptVersionRoutes);
  const { statutorySeamsRoutes } = await import("./modules/payroll/statutory-seams-routes.js");
  await app.register(statutorySeamsRoutes);
  const { payGroupMembershipRoutes } = await import("./modules/payroll/pay-group-routes.js");
  await app.register(payGroupMembershipRoutes);
  await app.register((await import("./modules/form16-pdf/routes.js")).form16PdfRoutes);

  return app;
}
