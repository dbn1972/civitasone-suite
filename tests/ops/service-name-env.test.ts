/**
 * OBS-ATTR: every svc()/worker() process must export SERVICE_NAME, and it must
 * equal the `<name>-service` id that queue-service/src/bus.ts derives from
 * pm_exec_path when SERVICE_NAME is unset. This keeps TWO things true at once:
 *   1. the outbox relay health alarm (packages/outbox checkRelayHealth) labels
 *      drift with a real service name instead of the "service" fallback; and
 *   2. SqsQueue.perServiceQueueName(topic, this.service) keeps producing the
 *      SAME per-service queue names it does today (bus.ts reads SERVICE_NAME
 *      first) — so setting it is provably a no-op for message routing.
 * A regression that blanks SERVICE_NAME re-hides outbox stalls; one that sets
 * it to anything other than `<name>-service` silently re-points every queue.
 *
 * CI: Architecture Guard job runs: pnpm exec vitest run tests/ops/service-name-env.test.ts
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "../..");

describe("ecosystem SERVICE_NAME (outbox attribution ↔ queue identity)", () => {
  const eco = readFileSync(join(ROOT, "ecosystem.config.js"), "utf8");

  it("svc() factory sets SERVICE_NAME to `${name}-service`", () => {
    const body = eco.match(/function svc\([\s\S]*?\n}/)?.[0] ?? "";
    expect(body).toMatch(/SERVICE_NAME:\s*`\$\{name\}-service`/);
  });

  it("worker() factory sets SERVICE_NAME to `${name}-service`", () => {
    const body = eco.match(/function worker\([\s\S]*?\n}/)?.[0] ?? "";
    expect(body).toMatch(/SERVICE_NAME:\s*`\$\{name\}-service`/);
  });

  it("every app that sets SERVICE_NAME equals its cwd-derived services/<dir> id (zero queue-name change)", () => {
    // vitest sets NODE_ENV=test → ecosystem secret fail-closed is exempt (SEC-017 allow-list).
    const cfg = require(join(ROOT, "ecosystem.config.js"));
    const fromPath = (p?: string) =>
      (p ?? "").match(/[/\\]services[/\\]([^/\\]+)[/\\]/)?.[1];
    const mismatches: string[] = [];
    let checked = 0;
    for (const app of cfg.apps as Array<{ name: string; cwd?: string; env?: Record<string, string> }>) {
      const sn = app.env?.SERVICE_NAME;
      if (!sn) continue;
      checked++;
      const derived = fromPath((app.cwd ?? "") + "/");
      if (derived && derived !== sn) mismatches.push(`${app.name}: set=${sn} derived=${derived}`);
    }
    expect(checked).toBeGreaterThan(100);
    expect(mismatches, mismatches.join("; ")).toEqual([]);
  });
});
