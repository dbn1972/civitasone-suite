import { registerGracefulShutdown, signalReady } from "@civitasone/observability";
import { buildApp } from "./app.js";
import { sqlClient } from "./shared/db.js";
import { assertEInvoiceMode } from "./modules/einvoice/nic-client.js";

const port = Number(process.env.PORT ?? 3023);
const app = await buildApp();
// DEF-19: refuse to start in a config that could emit a fake IRN (mock in production, live without creds).
assertEInvoiceMode(process.env, app.log);
await app.listen({ port, host: process.env.BIND_HOST ?? "127.0.0.1" });
app.log.info({ port }, "billing-service listening");

// PERF-015: tell PM2 (wait_ready in ecosystem.config.js) this process can now
// actually take traffic — not just that the process started.
signalReady();

registerGracefulShutdown({
  cleanup: async () => {
    await app.close();
    await sqlClient.end();
  },
  logger: app.log,
  server: app.server,
});
