import { warnIfModuleLookupUnconfigured } from "./shared/tenant-modules.js";
import { pino } from "pino";
import { sql } from "drizzle-orm";
import { runWithTenant } from "@civitasone/db";
import { registerGracefulShutdown, signalReady } from "@civitasone/observability";
import { db, sqlClient } from "./shared/db.js";
import { scannerDb } from "./shared/scanner-db.js";
import { queue } from "./shared/infra.js";
import { startRelay } from "./shared/outbox.js";
import { startOutboxPurge } from "@civitasone/outbox";
import { registerPayrollConsumers } from "./modules/payroll/consumer.js";
import { registerPayProfileConsumers } from "./modules/pay-profiles/consumer.js";
import { registerGratuityRuleConsumers } from "./modules/gratuity-rules/consumer.js";
import { registerArrearApprovalConsumers } from "./modules/arrears-approval/consumer.js";
import { registerBonusRuleConsumers } from "./modules/bonus-rules/consumer.js";
import { registerDaRateConsumers } from "./modules/da-rates/consumer.js";
import { registerPayComponentConsumers } from "./modules/pay-components/consumer.js";
import { registerLoansConsumers }   from "./modules/loans/consumer.js";
import { registerAdvanceConsumers } from "./modules/advances/consumer.js";
import { registerClaimConsumers }   from "./modules/claims/consumer.js";
import { registerTaxConsumers }     from "./modules/tax/consumer.js";
import { registerTaxProofConsumers } from "./modules/tax-proofs/consumer.js";
import { startTaxProofPurge } from "./modules/tax-proofs/purge.js";
import { registerIntegrationConsumers } from "./modules/integration/consumer.js";
import { registerNachReturnConsumers } from "./modules/nach-return/consumer.js";
import { registerLedgerExportConsumers } from "./modules/ledger-export/consumer.js";
import { registerDisbursementTransferConsumers } from "./modules/disbursement-transfers/consumer.js";
import { registerFnfConsumers } from "./modules/fnf/consumer.js";
import { registerForm16BulkConsumers } from "./modules/form16-pdf/bulk-consumer.js";
import { registerChallanConsumers } from "./modules/statutory-returns/challan-consumer.js";
import { registerDscConfigConsumers } from "./modules/dsc-config/consumer.js";
import { registerSponsorConfigConsumers } from "./modules/sponsor-config/consumer.js";
import { registerOpeningYtdConsumers } from "./modules/opening-ytd/consumer.js";
import { registerBankFileSigningConsumers } from "./modules/bank-file-signing/consumer.js";
import { registerReceiptPolicyConsumers } from "./modules/reimbursement-receipt-policy/consumer.js";
import { registerCostingRuleConsumers } from "./modules/costing-rules/consumer.js";
import { registerProjectCostingConsumers } from "./modules/project-costing/consumer.js";
import { registerLetterheadConsumers } from "./modules/letterhead/consumer.js";
import { registerReturnFilingConsumers } from "./modules/return-filings/consumer.js";
import { registerPostingConsumers } from "./modules/posting-history/consumer.js";
import { isPostingConsumerEnabled } from "./modules/posting-history/config.js";
import { loadTaxConfig } from "./modules/tax/config.js";
import { assertPiiKeyAtBoot } from "./shared/pii-crypto.js";

const log = pino({ name: "payroll-worker" });

function assertScannerConfigured(): void {
  // Fail closed when FORCE RLS is on outbox and NODE_ENV=production: the
  // scanner DSN must be present and distinct from DATABASE_URL so relay/purge
  // cannot silently fall back to the NOBYPASSRLS service role.
  if ((process.env.NODE_ENV ?? "") !== "production") return;
  const scanner = process.env.PAYROLL_SCANNER_DATABASE_URL ?? "";
  const primary = process.env.DATABASE_URL ?? "";
  if (!scanner || scanner === primary) {
    throw new Error(
      "PAYROLL_SCANNER_DATABASE_URL must be set and distinct from DATABASE_URL in production " +
        "(BYPASSRLS scanner role required for outbox relay/purge under FORCE RLS)",
    );
  }
}

assertScannerConfigured();

// Fail closed outside development/test (same rule as ecosystem.config.js):
// DSC secrets + PII columns are sealed with PII_ENC_KEY; refuse to start
// rather than fail per-message.
assertPiiKeyAtBoot();

// Wrap queue.subscribe to set tenant context from message — consumers/handlers
// run db.transaction() without this and RLS policies would otherwise be inert
// (no app.tenant_id GUC set) for every async CQRS write.
{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = queue as any;
  const rawSubscribe = q.subscribe.bind(q);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.subscribe = (topic: string, handler: (msg: any) => Promise<void>) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rawSubscribe(topic, (msg: any) => runWithTenant(msg.tenantId, () => handler(msg)));
}

await loadTaxConfig();
warnIfModuleLookupUnconfigured(pino({ name: "payroll-tenant-modules" }));

registerPayrollConsumers(queue);
registerPayProfileConsumers(queue);
registerGratuityRuleConsumers(queue);
registerArrearApprovalConsumers(queue);
registerBonusRuleConsumers(queue);
registerDaRateConsumers(queue);
registerPayComponentConsumers(queue);
registerLoansConsumers(queue);
registerAdvanceConsumers(queue);
registerClaimConsumers(queue);
registerTaxConsumers(queue);
registerTaxProofConsumers(queue);
registerIntegrationConsumers(queue);
registerNachReturnConsumers(queue);
registerLedgerExportConsumers(queue);
registerDisbursementTransferConsumers(queue);
registerFnfConsumers(queue);
registerForm16BulkConsumers(queue);
registerChallanConsumers(queue);
registerDscConfigConsumers(queue);
registerSponsorConfigConsumers(queue);
registerOpeningYtdConsumers(queue);
registerBankFileSigningConsumers(queue);
registerReceiptPolicyConsumers(queue);
registerCostingRuleConsumers(queue);
registerProjectCostingConsumers(queue);
registerLetterheadConsumers(queue);
registerReturnFilingConsumers(queue);

// ST-M01-11: payroll posting consumer (hrms.posting.changed → dated posting/DDO
// history). OPTIONAL — subscribed only when PAYROLL_POSTING_CONSUMER_ENABLED is
// on (default off), so a deployment without the payroll consequence wired pulls
// no posting topic into a void (D-ST-13 PROPOSED; D-101 ratchet-safe). Its own
// module file, registered minimally here (payroll consumer.ts is a one-lane
// file). Per-tenant no-op for non-payroll tenants is handled inside the
// consumer (config.tenantHasPayroll).
if (isPostingConsumerEnabled()) {
  registerPostingConsumers(queue);
  log.info("payroll-service worker: posting consumer (hrms.posting.changed) subscribed");
}

await queue.start();
// Cross-tenant outbox scan must use BYPASSRLS scannerDb — FORCE RLS on
// _outbox.messages (migrations 0015/0026/0033) would otherwise hide all
// unpublished rows when app.tenant_id is unset.
const relay = startRelay(scannerDb as unknown as typeof db, queue);
// G7: scheduled outbox purge — remove published messages older than 7 days.
const purge = startOutboxPurge(scannerDb as unknown as Parameters<typeof startOutboxPurge>[0], {
  intervalMs: 60 * 60_000,
  batchSize: 1000,
  logger: log,
});
log.info("payroll-service worker: consumers + outbox relay running");

// PERF-003: tell PM2 (wait_ready in ecosystem.config.js) this worker has
// finished subscribing every consumer and starting the outbox relay — i.e.
// it can actually do the job, not just that the process started.
signalReady();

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

// GAP-PAYROLL-TAX-DECLARATION-02: daily investment-proof retention purge
// (per-tenant command; skips legal holds; audited per purge).
const taxProofPurge = startTaxProofPurge();

registerGracefulShutdown({
  cleanup: async () => {
    clearInterval(partitionMaint);
    clearInterval(taxProofPurge);
    clearInterval(purge);
    clearInterval(relay);
    await queue.stop();
    await sqlClient.end();
  },
  logger: log,
});
