/**
 * H1 — the seven municipal services (+ their workers) must opt in to PM2 min_uptime so a
 * boot that dies on a missing PII key is counted as an UNSTABLE restart (and halted at
 * max_restarts) instead of being treated as stable and crash-looped forever behind an
 * "online" status. Other apps must not be touched.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const ECOSYSTEM = resolve(__dirname, "../../ecosystem.config.js");
const MUNICIPAL = ["animal", "crematorium", "event", "market", "roadcut", "shop", "trade"];

function loadApps(): Array<{ name: string; min_uptime?: number; max_restarts?: number }> {
  const out = execFileSync(
    process.execPath,
    ["-e", `console.log(JSON.stringify(require(${JSON.stringify(ECOSYSTEM)}).apps))`],
    { env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent-h1-test", NODE_ENV: "development" }, encoding: "utf8" },
  );
  return JSON.parse(out);
}

describe("municipal PM2 fail-loud boot (H1)", () => {
  const apps = loadApps();
  it.each(MUNICIPAL.flatMap((n) => [n, `${n}-worker`]))("%s has min_uptime > 1s and a restart cap", (name) => {
    const app = apps.find((a) => a.name === name);
    expect(app, `${name} missing from ecosystem`).toBeDefined();
    expect(app!.min_uptime).toBeGreaterThanOrEqual(5000);
    expect(app!.max_restarts).toBeGreaterThan(0);
  });
  it("does not change non-municipal apps", () => {
    const unexpected = apps.filter((a) => a.min_uptime !== undefined && !MUNICIPAL.some((n) => a.name === n || a.name === `${n}-worker`));
    expect(unexpected.map((a) => a.name)).toEqual([]);
  });
});
