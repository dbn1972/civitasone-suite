import { pino } from "pino";
import { sql } from "drizzle-orm";
import { db, sqlClient } from "./shared/db.js";
import { queue } from "./shared/infra.js";
import { startRelay } from "./shared/outbox.js";
import { startOutboxPurge } from "@civitasone/outbox";
import { runWithTenant } from "@civitasone/db";
import { registerFilesConsumers }     from "./modules/files/consumer.js";
import { registerCommitteeConsumers } from "./modules/committee/consumer.js";
import { registerAssetsConsumers }    from "./modules/assets/consumer.js";
import { registerFacilitiesConsumers } from "./modules/facilities/consumer.js";
import { registerSpacesConsumers } from "./modules/spaces/consumer.js";
import { registerLegalConsumers }     from "./modules/legal/consumer.js";
import { registerRtiIntakeConsumers } from "./modules/legal/intake-consumer.js";
import { startRtiOverdueSweep } from "./modules/legal/sweep.js";
import { registerLinkageConsumers }   from "./modules/linkage/consumer.js";
import { registerApprovalRuleConsumers } from "./modules/approval-rules/consumer.js";
import { registerDfaConsumers }       from "./modules/dfa/consumer.js";
import { registerHandoverConsumers }  from "./modules/handover/consumer.js";
import { registerMigrationConsumers } from "./modules/migration/consumer.js";
import { registerOperatorConsumers }  from "./modules/operators/consumer.js";
import { registerReferencingConsumers } from "./modules/referencing/consumer.js";
import { registerCorrespondenceConsumers } from "./modules/correspondence/consumer.js";
import { registerRecordsConsumers } from "./modules/records/consumer.js";
import { registerEsignConsumers } from "./modules/esign/consumer.js";
import { registerConsumablesConsumers } from "./modules/consumables/consumer.js";
import { registerScanLinkConsumers } from "./modules/scan-link/consumer.js";
import { registerBookingConsumers } from "./modules/booking/consumer.js";
import { registerCitizenLeaseConsumers } from "./modules/citizen-lease/consumer.js";
import { registerQuarterConsumers } from "./modules/quarters/consumer.js";
import { registerFleetConsumers } from "./modules/fleet/consumer.js";
import { registerPostRegisterConsumers } from "./modules/posts/consumer.js";

const log = pino({ name: "estab-worker" });

// Wrap queue.subscribe to set tenant context from message — consumers run
// db.transaction() and RLS policies require app.tenant_id GUC to be set.
{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q = queue as any;
  const rawSubscribe = q.subscribe.bind(q);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q.subscribe = (topic: string, handler: (msg: any) => Promise<void>, options?: unknown) =>
    // Forward `options` (onOutcome): dropping it silently disables the audited-failure hook.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rawSubscribe(topic, (msg: any) => runWithTenant(msg.tenantId, () => handler(msg)), options);
}

registerFilesConsumers(queue);
registerCommitteeConsumers(queue);
registerAssetsConsumers(queue);
registerFacilitiesConsumers(queue);
registerSpacesConsumers(queue);
registerLegalConsumers(queue);
registerRtiIntakeConsumers(queue);
registerLinkageConsumers(queue);
registerApprovalRuleConsumers(queue);
registerDfaConsumers(queue);
registerHandoverConsumers(queue);
registerMigrationConsumers(queue);
registerOperatorConsumers(queue);
registerReferencingConsumers(queue);
registerCorrespondenceConsumers(queue);
registerRecordsConsumers(queue);
registerEsignConsumers(queue);
registerConsumablesConsumers(queue);
registerScanLinkConsumers(queue);
registerBookingConsumers(queue);
registerCitizenLeaseConsumers(queue);
// GAP-ESTAB-QUARTERS-ALLOTMENTS-DETAIL-01: the allotment lifecycle commands (apply/allot/occupy/vacate/cancel)
// were published by the routes but no worker ever subscribed, so none was ever applied.
registerQuarterConsumers(queue);
// UAT FQ9 #17: fuel/trip logs, vehicle documents and driver roster were published by the fleet routes
// (202) but no worker subscribed, so every one was dropped with queue_publish_no_subscribers.
registerFleetConsumers(queue);
// Post-register (sanctioned-strength control): proposals, maker-checker decisions, filled counts, rosters.
registerPostRegisterConsumers(queue);

await queue.start();
const relay = startRelay(db, queue);
// G7: scheduled outbox purge — remove published messages older than 7 days.
const purge = startOutboxPurge(db as unknown as Parameters<typeof startOutboxPurge>[0], {
  intervalMs: 60 * 60_000,
  batchSize: 1000,
  logger: log,
});
log.info("estab-service worker: consumers + outbox relay running");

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

// DEF-59: RTI overdue sweep - emits estab.rti.overdue once per RTI past its statutory deadline.
const rtiSweep = startRtiOverdueSweep(log);

async function shutdown(signal: string): Promise<void> {
  log.info({ signal }, "shutting down");
  clearInterval(partitionMaint);
  clearInterval(rtiSweep);
  clearInterval(purge);
  clearInterval(relay);
  await queue.stop();
  await sqlClient.end();
  log.info("shutdown complete");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT",  () => void shutdown("SIGINT"));
