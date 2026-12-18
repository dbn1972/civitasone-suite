#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// fleet-liveness-sweep.mjs — H1: catch a service PM2 calls "online" that is NOT listening.
//
// PM2's status string cannot be trusted (a crash-looping or capped process can read
// `online`, pid 0, or flap online/launching), and nothing polled the services, so a
// municipal service dead on a missing PII key looked healthy. This sweeper keys on the
// ONE thing that matters -- is something accepting TCP on the service's PORT -- never on
// the PM2 status word.
//
// Targets: every PM2 app that declares env.PORT (HTTP services; workers have none),
// except apps PM2 reports as deliberately `stopped` or mid-start (`launching`). Source:
// `pm2 jlist`, or --apps-file <json> (fixture / offline use).
//
// No paging on a normal deploy/reload: when a FRESH previous sweep exists, a not-listening service
// is only a SUSPECT the first time and is confirmed (alert + exit 1) once it was ALSO a suspect on
// the previous sweep (state kept in the status file). A reload finishes within one cron interval; a
// zombie that stays down is confirmed on the second sweep and re-reported on every sweep after.
// A crash loop is `launching` for part of each restart cycle, and launching apps are skipped, so it
// is confirmed within a few sweeps rather than exactly two.
// FAIL LOUD, never silent: if the previous state is missing, unreadable or older than
// LIVENESS_STATE_MAX_AGE_MS (default 10 min -- i.e. cron wider than that, or first-ever run), every
// current suspect is confirmed immediately. Misconfiguration over-pages; it never goes dark.
//
// Loud signal, in order:
//   1. one JSON error line per dead service with the greppable code H1_SERVICE_NOT_LISTENING
//   2. a status file (default $LIVENESS_STATUS_FILE, else ~/.civitasone/fleet-liveness.json; the
//      directory is created) the ops layer can key on: {ok, checkedAt, suspects:[...], failures:[...]}
//   3. the platform's EXISTING alert channel via the shared lib/alert-channel.mjs (the same code
//      notify-alert-channel.mjs uses): ALERTMANAGER_SLACK_WEBHOOK, else ALERTMANAGER_URL
//      (POST /api/v2/alerts, severity=critical -> existing routing tree)
//   4. exit code 1 (cron/pm2 wrapper sees a failing run). Exit 2 = usage / cannot enumerate.
//
// Run from cron every 1-2 minutes, e.g.:
//   */2 * * * * cd ~/CivitasOne/civitasone-suite && node scripts/ops/fleet-liveness-sweep.mjs
// Alertmanager de-duplicates repeats by label set; alerts carry endsAt so they auto-resolve
// once the service listens again.
// ─────────────────────────────────────────────────────────────────────────────
import net from "node:net";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { configuredChannel, postAlert } from "./lib/alert-channel.mjs";

export const FAILURE_CODE = "H1_SERVICE_NOT_LISTENING";
export const STATE_MAX_AGE_MS = Number(process.env.LIVENESS_STATE_MAX_AGE_MS) || 10 * 60_000;

/** TCP connect probe: true iff something accepts a connection on host:port. */
export function tcpProbe(host, port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const sock = net.connect({ host, port });
    const done = (ok) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

/** Reduce a `pm2 jlist` array to probe targets (apps with a PORT, not deliberately stopped). */
export function targetsFromPm2(list) {
  const out = [];
  for (const p of list) {
    const env = p?.pm2_env ?? {};
    const port = Number(env.PORT);
    if (!Number.isInteger(port) || port <= 0) continue;
    if (env.status === "stopped" || env.status === "launching") continue; // parked, or mid-start
    out.push({ name: p.name, host: env.BIND_HOST || "127.0.0.1", port, pm2Status: env.status ?? "unknown", pid: p.pid ?? 0 });
  }
  return out;
}

/** Probe every target; returns the ones NOT listening, regardless of what PM2 says. */
export async function sweep(targets, probe = tcpProbe) {
  const results = await Promise.all(targets.map(async (t) => ({ t, up: await probe(t.host, t.port) })));
  return results.filter((r) => !r.up).map((r) => r.t);
}

/**
 * Hysteresis with fail-loud fallback: with a FRESH previous sweep, only suspects that were also suspects
 * then are confirmed; with no/stale/invalid previous state, every suspect is confirmed immediately.
 */
export function confirmFailures(suspects, previous, now = new Date(), maxAgeMs = STATE_MAX_AGE_MS) {
  const age = previous ? now.getTime() - Date.parse(previous.checkedAt) : NaN;
  const fresh = Number.isFinite(age) && age >= 0 && age <= maxAgeMs && Array.isArray(previous.suspects);
  if (!fresh) return suspects;
  const prev = new Set(previous.suspects);
  return suspects.filter((s) => prev.has(s.name));
}

export function buildAlertmanagerPayload(failures, now = new Date(), ttlMs = 5 * 60_000) {
  return failures.map((f) => ({
    labels: { alertname: "FleetServiceNotListening", severity: "critical", team: "platform", service: f.name },
    annotations: {
      summary: `${f.name} is not listening on ${f.host}:${f.port} (PM2 status: ${f.pm2Status}, pid: ${f.pid})`,
      code: FAILURE_CODE,
    },
    startsAt: now.toISOString(),
    endsAt: new Date(now.getTime() + ttlMs).toISOString(),
  }));
}

async function notify(failures, env = process.env) {
  if (!configuredChannel(env)) return { sent: false, reason: "neither ALERTMANAGER_SLACK_WEBHOOK nor ALERTMANAGER_URL configured" };
  const lines = failures.map((f) => `${FAILURE_CODE} ${f.name} not listening on :${f.port} (PM2: ${f.pm2Status}, pid ${f.pid})`);
  try {
    await postAlert(
      {
        slackPayload: { text: [":rotating_light: *CivitasOne service not listening*", ...lines].join("\n") },
        alertmanagerPayload: buildAlertmanagerPayload(failures),
      },
      env,
    );
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: `post failed: ${err.message}` };
  }
}

export function writeStatus(file, failures, checked, suspects = [], now = new Date()) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ok: failures.length === 0, code: failures.length ? FAILURE_CODE : null, checkedAt: now.toISOString(), checked, suspects: suspects.map((s) => s.name), failures }, null, 2));
}

async function main() {
  const argv = process.argv.slice(2);
  const fi = argv.indexOf("--apps-file");
  let list;
  try {
    list = JSON.parse(fi >= 0 ? readFileSync(argv[fi + 1], "utf8") : execFileSync("pm2", ["jlist"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  } catch (err) {
    console.error(JSON.stringify({ level: "error", code: "H1_SWEEP_CANNOT_ENUMERATE", msg: String(err.message) }));
    process.exit(2);
  }
  const targets = targetsFromPm2(list);
  const suspects = await sweep(targets);
  const statusFile = process.env.LIVENESS_STATUS_FILE || join(homedir(), ".civitasone", "fleet-liveness.json");
  let previous = null;
  try {
    previous = JSON.parse(readFileSync(statusFile, "utf8"));
  } catch {
    /* first run / unreadable: no hysteresis state */
  }
  let failures = confirmFailures(suspects, previous);
  try {
    writeStatus(statusFile, failures, targets.length, suspects);
  } catch (err) {
    // Hysteresis state cannot persist, so we cannot wait for a second sweep: fail loud, never open.
    failures = suspects;
    console.error(JSON.stringify({ level: "error", code: "H1_SWEEP_STATUS_WRITE_FAILED", msg: String(err.message) }));
  }
  if (failures.length === 0) {
    console.log(JSON.stringify({ level: "info", msg: "fleet-liveness: all services listening", checked: targets.length }));
    return;
  }
  for (const f of failures) console.error(JSON.stringify({ level: "error", code: FAILURE_CODE, service: f.name, port: f.port, pm2Status: f.pm2Status, pid: f.pid }));
  const n = await notify(failures);
  if (!n.sent) console.error(JSON.stringify({ level: "error", code: "H1_ALERT_NOT_SENT", msg: n.reason }));
  process.exit(1);
}

// Node resolves symlinks for import.meta.url but not argv[1]; compare real paths so a symlinked or
// relative invocation still runs (a monitor must never silently no-op).
const isMain = (() => {
  if (!process.argv[1]) return false; // imported (e.g. node -e / tests), not executed
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch (err) {
    // Cannot tell whether we are the entrypoint: a monitor must not silently no-op. Fail loud.
    console.error(JSON.stringify({ level: "error", code: "H1_SWEEP_FATAL", msg: `cannot resolve entrypoint: ${err.message}` }));
    process.exit(2);
  }
})();
if (isMain) {
  main().catch((err) => {
    console.error(JSON.stringify({ level: "error", code: "H1_SWEEP_FATAL", msg: String(err?.stack || err) }));
    process.exit(2);
  });
}
