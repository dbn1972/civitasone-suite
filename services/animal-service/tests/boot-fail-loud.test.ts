/**
 * H1 — a municipal service missing its required PII key must FAIL LOUD at boot: the
 * entrypoint dies non-zero (never a zombie with no listener), and a boot WITH a key still
 * constructs the app and listens. Runs the real entrypoint (src/index.ts) in a child process.
 */
import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const SVC_DIR = resolve(__dirname, "..");
const TSX = resolve(SVC_DIR, "node_modules/.bin/tsx");

function killGroup(pid: number | undefined): void {
  try {
    if (pid) process.kill(-pid, "SIGKILL");
  } catch {
    /* already gone */
  }
}

function boot(piiKey: string, port: string) {
  const child = spawn(TSX, ["src/index.ts"], {
    cwd: SVC_DIR,
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: port,
      BIND_HOST: "127.0.0.1",
      PII_ENC_KEY: piiKey,
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // own process group: tsx spawns node as a grandchild; kill the whole group
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  return { child, output: () => out };
}

describe("animal-service boot — PII key (H1)", () => {
  it("exits non-zero when the required PII key is missing", async () => {
    const { child, output } = boot("", String(20000 + Math.floor(Math.random() * 20000)));
    const code = await new Promise<number | null>((res) => {
      const t = setTimeout(() => {
        killGroup(child.pid);
        res(null);
      }, 45_000);
      child.on("exit", (c) => {
        clearTimeout(t);
        res(c);
      });
    });
    expect(code, output()).not.toBeNull(); // died on its own, not killed by the timeout
    expect(code).not.toBe(0);
    expect(output()).toMatch(/ENCRYPTION_UNAVAILABLE|PiiKeyMissing/);
  }, 60_000);

  it("constructs the app and listens when the key is present", async () => {
    const port = String(20000 + Math.floor(Math.random() * 20000));
    const { child, output } = boot("test-municipal-pii-key-not-for-prod-0001", port);
    const listening = await new Promise<boolean>((res) => {
      const t = setTimeout(() => res(false), 45_000);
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
  }, 60_000);
});
