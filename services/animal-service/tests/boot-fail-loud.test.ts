/**
 * H1 — a municipal service missing its required PII key must exit non-zero at boot, even when
 * loaded the way PM2 loads an ESM entrypoint: import() inside a container whose
 * unhandledRejection listener only LOGS (never exits). Before the fix that left a live process
 * with no listener (PM2 "online"); now it dies. A boot WITH a key still listens.
 */
import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SVC_DIR = resolve(__dirname, "..");
const TSX = resolve(SVC_DIR, "node_modules/.bin/tsx");
const randPort = () => String(20000 + Math.floor(Math.random() * 20000));

// Mimics pm2/lib/ProcessContainer.js: log-only unhandledRejection listener + import() of the entrypoint.
const LAUNCHER = join(mkdtempSync(join(tmpdir(), "h1-boot-")), "pm2-like-launcher.mjs");
writeFileSync(
  LAUNCHER,
  `process.on("unhandledRejection", (e) => console.error("unhandledRejection (logged only):", e && e.message));
await import(${JSON.stringify(resolve(SVC_DIR, "src/index.ts"))});`,
);

function killGroup(pid: number | undefined): void {
  try {
    if (pid) process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

function boot(piiKey: string, port: string) {
  const child = spawn(TSX, [LAUNCHER], {
    cwd: SVC_DIR,
    env: { ...process.env, NODE_ENV: "development", PORT: port, BIND_HOST: "127.0.0.1", PII_ENC_KEY: piiKey },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // tsx spawns node as a grandchild; kill the whole group
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  return { child, output: () => out };
}

describe("animal-service boot — PII key (H1)", () => {
  it("exits non-zero when the required PII key is missing", async () => {
    const { child, output } = boot("", randPort());
    const code = await new Promise<number | null>((res) => {
      const t = setTimeout(() => {
        killGroup(child.pid);
        res(null);
      }, 30_000);
      child.on("exit", (c) => {
        clearTimeout(t);
        res(c);
      });
    });
    expect(code, `still alive (zombie)? output: ${output()}`).not.toBeNull();
    expect(code).not.toBe(0);
    expect(output()).toContain("BOOT_FATAL");
  }, 45_000);

  it("constructs the app and listens when the key is present", async () => {
    const port = randPort();
    const { child, output } = boot("test-municipal-pii-key-not-for-prod-0001", port);
    const listening = await new Promise<boolean>((res) => {
      const t = setTimeout(() => res(false), 30_000);
      const poll = setInterval(() => {
        if (output().includes(`listening on :${port}`)) {
          clearTimeout(t);
          clearInterval(poll);
          res(true);
        }
      }, 100);
      child.on("exit", () => {
        clearTimeout(t);
        clearInterval(poll);
        res(false);
      });
    });
    killGroup(child.pid);
    expect(listening, output()).toBe(true);
  }, 45_000);
});
