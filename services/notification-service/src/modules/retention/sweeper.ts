import { pino } from "pino";
import { purgeExpired } from "./purge.js";

const log = pino({ name: "notification:retention-sweeper" });

/**
 * DEF-41: run the retention purge on an interval (default hourly). Never rethrows — a failing cycle is
 * logged and retried on the next tick. Logs counts only, never row content.
 */
export function startRetentionSweeper(intervalMs = 60 * 60_000): NodeJS.Timeout {
  const run = (): void => {
    purgeExpired()
      .then((r) => {
        const total = r.deliveries + r.heldNotifications + r.inAppMessages + r.streamNotifications;
        if (total > 0) log.info(r, "retention purge cycle complete");
      })
      .catch((err) => log.warn({ err }, "retention purge cycle failed"));
  };
  const t = setInterval(run, intervalMs);
  t.unref();
  return t;
}
