import { registerGracefulShutdown, signalReady } from "@civitasone/observability";
import { buildApp } from "./app.js";
import { sqlClient } from "./shared/db.js";

const port = Number(process.env.PORT ?? 3083);
// PM2's ESM container import()s this file and its unhandledRejection listener only LOGS: a rejected
// boot (e.g. PiiKeyMissingError) would leave a live process with no listener, reported "online".
// Exit non-zero instead so PM2 sees a crash (H1).
const fatal = (err: unknown): never => {
  // eslint-disable-next-line no-console -- fatal boot handler: the app/logger may not exist; stderr is the only reliable sink
  console.error(JSON.stringify({ level: "fatal", code: "BOOT_FATAL", service: "crematorium-service", msg: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
};
const app = await buildApp().catch(fatal);
await app.listen({ port, host: process.env.BIND_HOST ?? "127.0.0.1" }).catch(fatal);
app.log.info(`crematorium-service (API) listening on :${port}`);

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
