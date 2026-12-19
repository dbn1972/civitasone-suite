/**
 * H1 — fleet liveness sweeper flags a service PM2 calls `online` that is not listening
 * (keyed on the TCP listener, never the PM2 status word) and stays quiet for a listening one.
 */
import { describe, it, expect, afterAll } from "vitest";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// @ts-expect-error plain .mjs module
import { sweep, targetsFromPm2, confirmFailures, buildAlertmanagerPayload, FAILURE_CODE } from "../../scripts/ops/fleet-liveness-sweep.mjs";

const SCRIPT = resolve(__dirname, "../../scripts/ops/fleet-liveness-sweep.mjs");
const servers: net.Server[] = [];

function listen(): Promise<number> {
  return new Promise((res) => {
    const s = net.createServer((c) => c.end()).listen(0, "127.0.0.1", () => res((s.address() as net.AddressInfo).port));
    servers.push(s);
  });
}
async function freeClosedPort(): Promise<number> {
  const p = await listen();
  await new Promise((r) => servers.pop()!.close(r));
  return p;
}
const app = (name: string, port: number, status = "online", pid = 1234) => ({
  name,
  pid,
  pm2_env: { PORT: port, BIND_HOST: "127.0.0.1", status },
});

afterAll(() => servers.forEach((s) => s.close()));

describe("fleet-liveness-sweep (H1)", () => {
  it("flags an online-but-not-listening service, ignores a listening one, workers and stopped apps", async () => {
    const live = await listen();
    const dead = await freeClosedPort();
    const targets = targetsFromPm2([
      app("market", live),
      app("animal", dead, "online"), // PM2 says online, nothing listening
      app("vendor", dead, "online", 0),
      { name: "animal-worker", pid: 9, pm2_env: { status: "online" } }, // no PORT -> not a target
      app("parked", dead, "stopped"), // deliberately stopped -> not a target
    ]);
    expect(targets.map((t: { name: string }) => t.name).sort()).toEqual(["animal", "market", "vendor"]);
    const failures = await sweep(targets);
    expect(failures.map((f: { name: string }) => f.name).sort()).toEqual(["animal", "vendor"]);
  });

  it("is quiet when everything listens", async () => {
    const a = await listen();
    expect(await sweep(targetsFromPm2([app("market", a)]))).toEqual([]);
  });

  it("builds a critical Alertmanager alert per failure", () => {
    const [alert] = buildAlertmanagerPayload([{ name: "animal", host: "127.0.0.1", port: 3082, pm2Status: "online", pid: 0 }]);
    expect(alert.labels).toMatchObject({ alertname: "FleetServiceNotListening", severity: "critical", service: "animal" });
    expect(alert.annotations.code).toBe(FAILURE_CODE);
  });

  it("does not target a launching (mid-deploy) service", async () => {
    const dead = await freeClosedPort();
    const targets = targetsFromPm2([app("animal", dead, "launching"), app("market", dead, "online")]);
    expect(targets.map((t: { name: string }) => t.name)).toEqual(["market"]);
  });

  it("hysteresis: fresh state suppresses a first-seen suspect, confirms a repeat; missing/stale/invalid state pages immediately", () => {
    const s = [{ name: "animal" }];
    const now = new Date("2026-01-01T00:10:00Z");
    // fresh previous sweep
    expect(confirmFailures(s, { checkedAt: "2026-01-01T00:08:00Z", suspects: [] }, now)).toEqual([]);
    expect(confirmFailures(s, { checkedAt: "2026-01-01T00:08:00Z", suspects: ["animal"] }, now)).toEqual(s);
    // fail loud: no / stale / malformed state -> confirmed at once (never silently dark)
    expect(confirmFailures(s, null, now)).toEqual(s);
    expect(confirmFailures(s, { checkedAt: "2025-12-31T23:50:00Z", suspects: [] }, now)).toEqual(s);
    expect(confirmFailures(s, { checkedAt: "garbage", suspects: [] }, now)).toEqual(s);
    expect(confirmFailures(s, { checkedAt: "2026-01-01T00:08:00Z" }, now)).toEqual(s);
  });

  it("CLI: no prior state pages at once; fresh-state blip is quiet; a persistent zombie pages on every later sweep; healthy is ok", async () => {
    const dir = mkdtempSync(join(tmpdir(), "h1-sweep-"));
    const statusFile = join(dir, "status.json");
    const live = await listen();
    const dead = await freeClosedPort();
    const link = join(dir, "sweep-link.mjs");
    symlinkSync(SCRIPT, link); // symlinked invocation must still run (monitor must never fail open)
    const run = (apps: unknown[]) => {
      const f = join(dir, "apps.json");
      writeFileSync(f, JSON.stringify(apps));
      return spawnSync(process.execPath, [link, "--apps-file", f], {
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", LIVENESS_STATUS_FILE: statusFile },
      });
    };
    const healthy = [app("market", live)];
    const bad = [app("market", live), app("animal", dead)];

    // first-ever run (no state) + a down service: fail loud immediately
    const first = run(bad);
    expect(first.status).toBe(1);
    expect(first.stderr).toContain(FAILURE_CODE);
    expect(first.stderr).toContain("H1_ALERT_NOT_SENT"); // no channel configured in test env: reported, not silent

    // recovery, then a deploy blip against FRESH state: quiet
    expect(run(healthy).status).toBe(0);
    const blip = run(bad);
    expect(blip.status).toBe(0);
    expect(JSON.parse(readFileSync(statusFile, "utf8")).suspects).toEqual(["animal"]);

    // 2nd and 3rd consecutive sweeps: confirmed and re-paged each time
    for (let i = 0; i < 2; i++) {
      const r = run(bad);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(FAILURE_CODE);
      expect(JSON.parse(readFileSync(statusFile, "utf8")).failures.map((f: { name: string }) => f.name)).toEqual(["animal"]);
    }

    expect(run(healthy).status).toBe(0);
    expect(JSON.parse(readFileSync(statusFile, "utf8")).ok).toBe(true);
  });

  it("CLI: an unresolvable entrypoint exits 2 loudly instead of silently no-oping", () => {
    // argv[1] points at a missing file but the module is loaded by absolute path via --import-less eval
    const r = spawnSync(process.execPath, ["-e", `process.argv[1]="/nonexistent/h1-entry.mjs"; import(${JSON.stringify(SCRIPT)})`], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("H1_SWEEP_FATAL");
  });
});
