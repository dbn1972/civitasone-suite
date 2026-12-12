import { pino } from "pino";
import { registerGracefulShutdown, signalReady } from "@civitasone/observability";
import { sql } from "drizzle-orm";
import { db, sqlClient } from "./shared/db.js";
import { scannerDb, scannerSqlClient } from "./shared/scanner-db.js";
import { scannerConfigProblem } from "./shared/deployment-env.js";
import { queue } from "./shared/infra.js";
import { startRelay } from "./shared/outbox.js";
import { startOutboxPurge } from "@civitasone/outbox";
import { registerBudgetConsumers }        from "./modules/budget/consumer.js";
import { registerEOfficeDecisionConsumers } from "./modules/budget/eoffice-consumer.js";
import { registerReappropriationEOfficeDecisionConsumers } from "./modules/budget/reappropriation-eoffice-consumer.js";
import { registerGlConsumers }            from "./modules/gl/consumer.js";
import { registerTreasuryConsumers }      from "./modules/treasury/consumer.js";
import { registerPaymentsConsumers }      from "./modules/payments/consumer.js";
import { registerPaymentEOfficeDecisionConsumers } from "./modules/payments/eoffice-consumer.js";
import { registerIntegrationConsumers }   from "./modules/integrations/consumer.js";
import { registerRevenueBillingConsumers } from "./modules/revenue-billing/consumer.js";
import { registerGrantDisbursementConsumers } from "./modules/grant-disbursement/consumer.js";
import { registerTenantOnboardConsumers } from "./modules/tenant-onboard/consumer.js";
import { registerBankReconConsumers }     from "./modules/bank-recon/consumer.js";
import { registerCashbookConsumers }      from "./modules/cashbook/consumer.js";
import { registerDashboardConsumers }     from "./modules/dashboard/consumer.js";
import { registerFinancialStatementsConsumers } from "./modules/financial-statements/consumer.js";
import { registerFixedAssetConsumers }    from "./modules/fixed-asset/consumer.js";
import { registerGstConsumers }           from "./modules/gst/consumer.js";
import { registerHoaConsumers }           from "./modules/hoa/consumer.js";
import { registerInstrumentsConsumers }   from "./modules/instruments/consumer.js";
import { registerMastersConsumers }       from "./modules/masters/consumer.js";
import { registerTreasuryRegisterConsumers } from "./modules/treasury/register-consumer.js";
import { registerUCLifecycleConsumers } from "./modules/payments/uc-consumer.js";
import { registerOfficeConsumers }        from "./modules/budget/office-consumer.js";
import { registerApprovalsConsumers }     from "./modules/approvals/consumer.js";
import { registerVendorConsumers }       from "./modules/masters/vendor-commands.js";
import { registerAuditConsumers }        from "./modules/audit/commands.js";
import { registerInstrumentWorkflowConsumers } from "./modules/instruments/commands.js";
import { registerOrgStructureConsumers }  from "./modules/org-structure/consumer.js";
import { registerPeriodCloseConsumers }   from "./modules/period-close/consumer.js";
import { registerYearEndConsumers }       from "./modules/year-end/consumer.js";
import { registerPfmsConsumers }          from "./modules/pfms/consumer.js";
import { registerPfmsReleaseConsumers, sweepStuckReleases } from "./modules/pfms/release.js";
import { registerRecurringConsumers }     from "./modules/recurring/consumer.js";
import { registerReportsConsumers }       from "./modules/reports/consumer.js";
import { registerSubledgerConsumers }     from "./modules/subledger/consumer.js";
import { registerTdsConsumers }           from "./modules/tds/consumer.js";
import { registerVoucherPrintConsumers }  from "./modules/voucher-print/consumer.js";
import { registerAnomalyConsumers }       from "./modules/anomaly/consumer.js";
import { registerGrantReconciler }        from "./modules/grants/reconciler.js";
import { registerResolutionIntakeConsumers } from "./modules/resolution-intake/consumer.js";
import { registerReconConsumers } from "./modules/recon/consumer.js";
import { registerRefundPayoutConsumers } from "./modules/revenue-gl/refund-payout-consumer.js";
import { registerRevenueReceivableConsumers } from "./modules/revenue-gl/receivable-consumer.js";
import { registerRevenueGlConsumers } from "./modules/revenue-gl/consumer.js";
import { registerSimplifiedConsumers } from "./modules/simplified/consumer.js";
import { registerScanLinkConsumers } from "./modules/scan-link/consumer.js";

const log = pino({ name: "finance-worker" });

function assertScannerConfigured(): void {
  // Fail-closed (shared/deployment-env.ts): only an explicit sandbox may skip this. The message names the variable to set.
  const problem = scannerConfigProblem();
  if (problem) throw new Error(problem);
}

assertScannerConfigured();

// NOTE: consumer handlers already run under the message tenant GUC (RLS) --
// createQueue() (services/queue-service/src/bus.ts) wraps every subscribe()
// call in withTenantConsumer(), which itself runs the handler inside
// runWithTenant(msg.tenantId, ...). This file used to ALSO monkey-patch
// queue.subscribe with its own runWithTenant wrap on top of that, double-
// nesting the same AsyncLocalStorage context on every message. On its own
// that nesting was harmless (runWithTenant is a plain tenantStorage.run()
// re-entry with no side effects -- confirmed by reading its implementation),
// but it was redundant dead weight and made the consumer registration path
// harder to follow while investigating the anomaly-consumer republish loop
// fixed in this same change. createQueue()'s own wrap is the single source
// of truth now.

registerBudgetConsumers(queue);
registerEOfficeDecisionConsumers(queue);
registerReappropriationEOfficeDecisionConsumers(queue);
registerGlConsumers(queue);
registerTreasuryConsumers(queue);
registerPaymentsConsumers(queue);
registerPaymentEOfficeDecisionConsumers(queue);
registerIntegrationConsumers(queue);
registerRevenueBillingConsumers(queue);
registerRefundPayoutConsumers(queue);
registerGrantDisbursementConsumers(queue);
registerRevenueReceivableConsumers(queue);
registerTenantOnboardConsumers(queue);
registerBankReconConsumers(queue);
registerCashbookConsumers(queue);
registerDashboardConsumers(queue);
registerFinancialStatementsConsumers(queue);
registerFixedAssetConsumers(queue);
registerGstConsumers(queue);
registerHoaConsumers(queue);
registerInstrumentsConsumers(queue);
registerMastersConsumers(queue);
registerApprovalsConsumers(queue);
registerOfficeConsumers(queue);
registerUCLifecycleConsumers(queue);
registerTreasuryRegisterConsumers(queue);
registerVendorConsumers(queue);
registerAuditConsumers(queue);
registerInstrumentWorkflowConsumers(queue);
registerOrgStructureConsumers(queue);
registerPeriodCloseConsumers(queue);
registerYearEndConsumers(queue);
registerPfmsConsumers(queue);
registerPfmsReleaseConsumers(queue);
registerRecurringConsumers(queue);
registerReportsConsumers(queue);
registerSubledgerConsumers(queue);
registerTdsConsumers(queue);
registerVoucherPrintConsumers(queue);
registerAnomalyConsumers(queue);
registerGrantReconciler(queue);
registerResolutionIntakeConsumers(queue);
registerReconConsumers(queue);
registerRevenueGlConsumers(queue);
registerSimplifiedConsumers(queue);
registerScanLinkConsumers(queue);

await queue.start();
const relay = startRelay(scannerDb as unknown as typeof db, queue);
// G7: scheduled outbox purge — remove published messages older than 7 days.
const purge = startOutboxPurge(scannerDb as unknown as Parameters<typeof startOutboxPurge>[0], {
  intervalMs: 60 * 60_000,
  batchSize: 1000,
  logger: log,
});
log.info("finance-service worker: consumers + outbox relay running");

// REL-012: tell PM2 (wait_ready in ecosystem.config.js) this worker has
// finished subscribing every consumer and starting the outbox relay/purge —
// i.e. it can actually do the job, not just that the process started.
signalReady();

// H1: a PFMS release whose worker died mid-send is moved to the operator-visible send_unknown state (never auto-resent).
const releaseSweep = async (): Promise<void> => {
  try {
    const n = await sweepStuckReleases();
    if (n > 0) log.warn({ moved: n }, "PFMS release sweeper: batches moved to send_unknown");
  } catch (err) {
    log.error({ err }, "PFMS release sweeper failed");
  }
};
void releaseSweep();
setInterval(() => void releaseSweep(), 5 * 60_000).unref();

// G6.4: Partition maintenance — auto-create monthly partitions 3 months ahead.
// Runs daily. Safe to call repeatedly (idempotent, IF NOT EXISTS guards).
async function ensurePartitions(): Promise<void> {
  try {
    await db.execute(sql`SELECT _outbox.create_future_partitions()`);
    log.info("partition maintenance: future partitions ensured");
  } catch (err) {
    log.warn({ err }, "partition maintenance: failed to create future partitions");
  }
}
// Run immediately on startup, then every 24 hours.
void ensurePartitions();
const partitionMaint = setInterval(() => void ensurePartitions(), 24 * 60 * 60_000);
partitionMaint.unref();

registerGracefulShutdown({
  cleanup: async () => {
    clearInterval(partitionMaint);
    clearInterval(purge);
    clearInterval(relay);
    await queue.stop();
    await sqlClient.end();
    await scannerSqlClient.end();
  },
  logger: log,
});
