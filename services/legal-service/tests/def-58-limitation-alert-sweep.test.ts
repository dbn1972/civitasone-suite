/**
 * DEF-58 (UAT CON-09): the limitation alert sweep emits legal.limitation.alert once per threshold
 * (30d/15d/7d) for active rules with an approaching deadline, never for far/expired/cancelled rules,
 * and not again on a re-run. Real database; claim + enqueue share one transaction.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sqlClient } from "../src/shared/db.js";
import { sweepLimitationAlerts, alertStageFor } from "../src/modules/limitations/sweep.js";
import { EVENTS } from "../src/topics.js";

const TENANT = randomUUID();
const OTHER_TENANT = randomUUID();
const OWNER = randomUUID();
const MATTER = randomUUID();
const NOW = new Date("2026-12-12T06:00:00Z");
const inDays = (d: number): Date => new Date(NOW.getTime() + d * 86_400_000);

type Tx = typeof sqlClient;

async function seedRule(tenant: string, deadline: Date, status = "active"): Promise<string> {
  const id = randomUUID();
  await sqlClient.begin(async (s) => {
    const tx = s as unknown as Tx;
    await tx`select set_config('app.tenant_id', ${tenant}, true)`;
    await tx`INSERT INTO limitations.limitation_rules
      (id, tenant_id, matter_id, rule_type, start_date, period_days, deadline, status, created_by, updated_by)
      VALUES (${id}, ${tenant}, ${MATTER}, 'appeal', ${NOW.toISOString()}::timestamptz, 365, ${deadline.toISOString()}::timestamptz, ${status}, ${OWNER}, ${OWNER})`;
  });
  return id;
}

async function alertLabels(tenant: string, ruleId: string): Promise<string[]> {
  return sqlClient.begin(async (s) => {
    const tx = s as unknown as Tx;
    await tx`select set_config('app.tenant_id', ${tenant}, true)`;
    const rows = await tx<Array<{ l: string }>>`
      SELECT payload->>'alertLabel' AS l FROM _outbox.messages
      WHERE tenant_id = ${tenant} AND topic = ${EVENTS.limitationAlert} AND payload->>'ruleId' = ${ruleId}
      ORDER BY created_at, id`;
    return rows.map((r) => r.l);
  });
}

async function wipe(): Promise<void> {
  await sqlClient.begin(async (s) => {
    const tx = s as unknown as Tx;
    for (const t of [TENANT, OTHER_TENANT]) {
      await tx`select set_config('app.tenant_id', ${t}, true)`;
      await tx`DELETE FROM _outbox.messages WHERE tenant_id = ${t}`;
      await tx`DELETE FROM limitations.limitation_rules WHERE tenant_id = ${t}`;
    }
  });
}

beforeAll(wipe);
afterAll(async () => { await wipe(); await sqlClient.end(); });

describe("alertStageFor", () => {
  it("maps days remaining to the 30/15/7 thresholds", () => {
    expect([31, 30, 16, 15, 8, 7, 1].map(alertStageFor)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
});

describe("limitation alert sweep (DEF-58)", () => {
  it("alerts once per threshold for approaching rules, skips far/expired/cancelled, and is idempotent", async () => {
    const far = await seedRule(TENANT, inDays(90));
    const d20 = await seedRule(TENANT, inDays(20));
    const d5 = await seedRule(TENANT, inDays(5));
    const expired = await seedRule(TENANT, inDays(-2));
    const cancelled = await seedRule(TENANT, inDays(5), "cancelled");
    const otherTenant = await seedRule(OTHER_TENANT, inDays(10));

    const first = await sweepLimitationAlerts(NOW);
    expect(first.failedTenants).toBe(0);
    expect(first.emitted).toBeGreaterThanOrEqual(3);
    expect(await alertLabels(TENANT, d20)).toEqual(["30d"]);
    expect(await alertLabels(TENANT, d5)).toEqual(["7d"]); // first seen late: one alert for its current stage
    expect(await alertLabels(OTHER_TENANT, otherTenant)).toEqual(["15d"]);
    for (const id of [far, expired, cancelled]) expect(await alertLabels(TENANT, id)).toEqual([]);

    // Same pass again: nothing new.
    await sweepLimitationAlerts(NOW);
    expect(await alertLabels(TENANT, d20)).toEqual(["30d"]);

    // Six days later: d20 (14d left) crosses 15d; d5 is past its deadline, no further alert.
    await sweepLimitationAlerts(inDays(6));
    expect(await alertLabels(TENANT, d20)).toEqual(["30d", "15d"]);
    expect(await alertLabels(TENANT, d5)).toEqual(["7d"]);

    // A notification accompanies every alert (same transaction): 3 alerts in TENANT.
    const n = await sqlClient.begin(async (s) => {
      const tx = s as unknown as Tx;
      await tx`select set_config('app.tenant_id', ${TENANT}, true)`;
      const rows = await tx<Array<{ n: string }>>`SELECT count(*)::text AS n FROM _outbox.messages
        WHERE tenant_id = ${TENANT} AND topic = 'notification.send' AND payload->>'eventType' = ${EVENTS.limitationAlert}`;
      return Number(rows[0]!.n);
    });
    expect(n).toBe(3);
  });
});
