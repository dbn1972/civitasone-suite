/**
 * H1 — fleet liveness sweeper flags a service PM2 calls `online` that is not listening
 * (keyed on the TCP listener, never the PM2 status word) and stays quiet for a listening one.
 */
import { describe, it, expect, afterAll } from "vitest";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// @ts-expect-error plain .mjs module
import { sweep, targetsFromPm2, buildAlertmanagerPayload, FAILURE_CODE } from "../../scripts/ops/fleet-liveness-sweep.mjs";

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

  it("CLI: exits 1 with the greppable code + status file on a dead service; exits 0 and ok when healthy", async () => {
    const dir = mkdtempSync(join(tmpdir(), "h1-sweep-"));
    const statusFile = join(dir, "status.json");
    const live = await listen();
    const dead = await freeClosedPort();
    const run = (apps: unknown[]) => {
      const f = join(dir, "apps.json");
      writeFileSync(f, JSON.stringify(apps));
      return spawnSync(process.execPath, [SCRIPT, "--apps-file", f], {
        encoding: "utf8",
        env: { PATH: process.env.PATH ?? "", LIVENESS_STATUS_FILE: statusFile },
      });
    };
    const bad = run([app("market", live), app("animal", dead)]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain(FAILURE_CODE);
    expect(bad.stderr).toContain("H1_ALERT_NOT_SENT"); // no channel configured in test env: reported, not silent
    const st = JSON.parse(readFileSync(statusFile, "utf8"));
    expect(st.ok).toBe(false);
    expect(st.failures.map((f: { name: string }) => f.name)).toEqual(["animal"]);

    const good = run([app("market", live)]);
    expect(good.status).toBe(0);
    expect(JSON.parse(readFileSync(statusFile, "utf8")).ok).toBe(true);
  });
});
