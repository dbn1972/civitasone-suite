import { assertPiiKeyConfigured } from "./shared/pii-crypto.js";
import { pino } from "pino";
import { startRelay } from "./shared/outbox.js";
import { db, sqlClient } from "./shared/db.js";
import { queue } from "./shared/infra.js";
import { SERVICE } from "./topics.js";
import { registerApplicationConsumers } from "./modules/applications/consumer.js";
import { registerApprovalConsumers } from "./modules/approvals/consumer.js";
import { registerLicenceConsumers } from "./modules/licences/consumer.js";
import { registerLifecycleConsumers } from "./modules/lifecycle/consumer.js";

const log = pino({ name: "trade-worker" });

// DEF-11: fail closed at boot if the PII key is missing.
try {
  assertPiiKeyConfigured();
} catch (err) {
  // PM2's ESM container only logs an unhandled boot error and keeps the process alive (H1): exit non-zero.
  // eslint-disable-next-line no-console -- fatal boot handler: the app/logger may not exist; stderr is the only reliable sink
  console.error(JSON.stringify({ level: "fatal", code: "BOOT_FATAL", service: "trade-service-worker", msg: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
}

registerApplicationConsumers(queue);
registerApprovalConsumers(queue);
registerLicenceConsumers(queue);
registerLifecycleConsumers(queue);

await queue.start();
const relay = startRelay(db, queue, 1000, SERVICE);

log.info("trade-service worker: command consumers + outbox relay running");

async function shutdown(signal: string): Promise<void> {
  log.info({ signal }, "shutting down");
  clearInterval(relay);
  await queue.stop();
  await sqlClient.end();
  log.info("shutdown complete");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
