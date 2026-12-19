#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// dlq-depth-monitor.mjs — H6: a dead-letter backlog must never be silent.
//
// The pilot accumulated ~3,800 dead messages across ~2,500 DLQs with no drainer and no alarm. This
// monitor lists every DLQ on the broker (queue name ends `-dlq` / `-dlq.fifo`), reads its depth
// (visible + in-flight + delayed), and alerts for every queue at or above a threshold.
//
// Config (flag overrides env):
//   --threshold N     / DLQ_DEPTH_THRESHOLD   per-queue depth that raises a `warning` alert (default 10)
//   --critical N      / DLQ_DEPTH_CRITICAL    per-queue depth that raises a `critical` alert (default 100)
//   --prefix P                                only inspect queues whose name starts with P (tests / scoping)
//   --status-file F   / DLQ_STATUS_FILE       status JSON (default ~/.civitasone/dlq-depth.json)
//   SQS_ENDPOINT_URL | AWS_ENDPOINT_URL       broker endpoint, exactly as the platform bus resolves it
//
// Loud signal, in order (same shape as fleet-liveness-sweep.mjs):
//   1. one JSON error line per breaching queue, greppable code H6_DLQ_DEPTH_EXCEEDED
//   2. the status file: {ok, checkedAt, totalDeadLetters, breaches:[...], top:[...]}
//   3. the platform's EXISTING alert channel via lib/alert-channel.mjs: ALERTMANAGER_SLACK_WEBHOOK, else
//      ALERTMANAGER_URL (POST /api/v2/alerts; critical routes through the existing tree)
//   4. exit code 1. Exit 2 = cannot enumerate the broker -- in which case the monitor ALSO tries to
//      alert (DlqMonitorBlind): a monitor that goes dark when the broker is unreachable is the bug
//      this exists to prevent.
//
// Cron, every 5 min:
//   */5 * * * * cd ~/CivitasOne/civitasone-suite && node scripts/ops/dlq-depth-monitor.mjs
// Alertmanager de-duplicates repeats by label set; alerts carry endsAt so they auto-resolve once the DLQ
// is drained (redrive-dlq.mjs) or purged.
// ─────────────────────────────────────────────────────────────────────────────
import { mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { configuredChannel, postAlert } from "./lib/alert-channel.mjs";
import { createSqs, listQueueUrls, queueDepth, queueNameOf, isDlqName, serviceOfQueue, mapLimit } from "./lib/sqs-dlq.mjs";

export const FAILURE_CODE = "H6_DLQ_DEPTH_EXCEEDED";
export const BLIND_CODE = "H6_DLQ_MONITOR_CANNOT_ENUMERATE";
export const DEFAULT_THRESHOLD = 10;
export const DEFAULT_CRITICAL = 100;

export function parseArgs(argv, env = process.env) {
  const o = {
    threshold: Number(env.DLQ_DEPTH_THRESHOLD) || DEFAULT_THRESHOLD,
    critical: Number(env.DLQ_DEPTH_CRITICAL) || DEFAULT_CRITICAL,
    prefix: undefined,
    statusFile: env.DLQ_STATUS_FILE || join(homedir(), ".civitasone", "dlq-depth.json"),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === "--threshold") o.threshold = Number(v());
    else if (a === "--critical") o.critical = Number(v());
    else if (a === "--prefix") o.prefix = v();
    else if (a === "--status-file") o.statusFile = v();
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!Number.isInteger(o.threshold) || o.threshold < 1) throw new Error("--threshold must be an integer >= 1");
  if (!Number.isInteger(o.critical) || o.critical < o.threshold) throw new Error("--critical must be an integer >= --threshold");
  return o;
}

/** depths: [{name, total, ...}] -> breaches (>= threshold) sorted deepest first, each with a severity. */
export function evaluate(depths, { threshold, critical }) {
  return depths
    .filter((d) => d.total >= threshold)
    .map((d) => ({ ...d, service: serviceOfQueue(d.name), severity: d.total >= critical ? "critical" : "warning" }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function buildAlertmanagerPayload(breaches, now = new Date(), ttlMs = 15 * 60_000) {
  return breaches.map((b) => ({
    labels: { alertname: "DlqDepthExceeded", severity: b.severity, team: "platform", queue: b.name, service: b.service },
    annotations: {
      summary: `${b.name} holds ${b.total} dead-lettered messages (visible ${b.visible}, in-flight ${b.inFlight}, delayed ${b.delayed})`,
      code: FAILURE_CODE,
      runbook: "docs/runbooks/queue.md#dead-letter-queues-h6",
    },
    startsAt: now.toISOString(),
    endsAt: new Date(now.getTime() + ttlMs).toISOString(),
  }));
}

export function buildBlindPayload(message, now = new Date(), ttlMs = 15 * 60_000) {
  return [
    {
      labels: { alertname: "DlqMonitorBlind", severity: "critical", team: "platform" },
      annotations: { summary: `DLQ depth monitor cannot read the broker: ${message}`, code: BLIND_CODE },
      startsAt: now.toISOString(),
      endsAt: new Date(now.getTime() + ttlMs).toISOString(),
    },
  ];
}

export function slackText(breaches, total) {
  const rows = breaches.slice(0, 15).map((b) => `${b.severity === "critical" ? ":red_circle:" : ":warning:"} ${b.name}: ${b.total}`);
  const more = breaches.length > 15 ? [`...and ${breaches.length - 15} more queues`] : [];
  return [`:rotating_light: *CivitasOne dead-letter backlog* (${total} dead messages, ${breaches.length} queue(s) over threshold)`, ...rows, ...more].join("\n");
}

/** Read every DLQ's depth. Returns [{name, url, visible, inFlight, delayed, total}] (all DLQs, including 0). */
export async function collectDepths({ sdk, client }, prefix, concurrency = 16) {
  const urls = (await listQueueUrls(sdk, client, prefix)).filter((u) => isDlqName(queueNameOf(u)));
  return mapLimit(urls, concurrency, async (url) => ({ name: queueNameOf(url), url, ...(await queueDepth(sdk, client, url)) }));
}

async function notify(alertmanagerPayload, slackPayload, env = process.env) {
  if (!configuredChannel(env)) return { sent: false, reason: "neither ALERTMANAGER_SLACK_WEBHOOK nor ALERTMANAGER_URL configured" };
  try {
    await postAlert({ slackPayload, alertmanagerPayload }, env);
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: `post failed: ${err.message}` };
  }
}

export function writeStatus(file, status) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(status, null, 2));
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H6_USAGE", msg: err.message }));
    process.exit(2);
  }
  let depths;
  try {
    depths = await collectDepths(createSqs(), opts.prefix);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: BLIND_CODE, msg: String(err.message) }));
    const n = await notify(buildBlindPayload(err.message), { text: `:rotating_light: *CivitasOne DLQ monitor is blind*: ${err.message}` });
    if (!n.sent) console.error(JSON.stringify({ level: "error", code: "H6_ALERT_NOT_SENT", msg: n.reason }));
    process.exit(2);
  }
  const breaches = evaluate(depths, opts);
  const totalDeadLetters = depths.reduce((s, d) => s + d.total, 0);
  const top = depths.filter((d) => d.total > 0).sort((a, b) => b.total - a.total).slice(0, 20).map(({ name, total }) => ({ name, total }));
  try {
    writeStatus(opts.statusFile, { ok: breaches.length === 0, code: breaches.length ? FAILURE_CODE : null, checkedAt: new Date().toISOString(), dlqsChecked: depths.length, totalDeadLetters, threshold: opts.threshold, critical: opts.critical, breaches: breaches.map(({ url, ...b }) => b), top });
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H6_STATUS_WRITE_FAILED", msg: String(err.message) }));
  }
  if (breaches.length === 0) {
    console.log(JSON.stringify({ level: "info", msg: "dlq-depth: all dead-letter queues under threshold", dlqsChecked: depths.length, totalDeadLetters, threshold: opts.threshold }));
    return;
  }
  for (const b of breaches) console.error(JSON.stringify({ level: "error", code: FAILURE_CODE, queue: b.name, service: b.service, depth: b.total, severity: b.severity, threshold: opts.threshold }));
  const n = await notify(buildAlertmanagerPayload(breaches), { text: slackText(breaches, totalDeadLetters) });
  if (!n.sent) console.error(JSON.stringify({ level: "error", code: "H6_ALERT_NOT_SENT", msg: n.reason }));
  process.exit(1);
}

// Compare real paths so a symlinked/relative invocation still runs; if we cannot tell, fail loud.
const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H6_MONITOR_FATAL", msg: `cannot resolve entrypoint: ${err.message}` }));
    process.exit(2);
  }
})();
if (isMain) {
  main().catch((err) => {
    console.error(JSON.stringify({ level: "error", code: "H6_MONITOR_FATAL", msg: String(err?.stack || err) }));
    process.exit(2);
  });
}
