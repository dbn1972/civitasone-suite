/**
 * PRJ-08 real Postgres: a successful grant release (finance.payment.made, disbursementId) now posts a balanced GL journal
 * through the real GL consumer; redelivery (same AND new message id) posts nothing more; fund tag follows fund_accounting.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { MemoryQueue } from "@civitasone/queue";
import { runWithTenant } from "@civitasone/db";
import { sqlClient } from "../src/shared/db.js";
import { scoped } from "./_tenant.js";
import { purgeLedgerRows } from "./_purge-ledger.js";
import { seedGlHeadsTx } from "../src/modules/gl/standard-heads.js";
import { registerGlConsumers } from "../src/modules/gl/consumer.js";
import { registerGrantDisbursementConsumers } from "../src/modules/grant-disbursement/consumer.js";
import { ensureGeneralFundTx } from "../src/modules/gl/funds.js";
import { financeHeads, financeBudgets } from "../src/modules/budget/schema.js";
import { currentFyIST } from "../src/shared/ist-date.js";
import { COMMANDS, EVENTS } from "../src/topics.js";

const ACTOR = randomUUID();
const OFF = randomUUID(), ON = randomUUID(), NOPROV = randomUUID();
const rowsOf = (r: unknown): Array<Record<string, any>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, any>>;
afterAll(async () => { for (const t of [OFF, ON, NOPROV]) await purgeLedgerRows(t, sql`true`); await sqlClient.end(); });

function queue(): MemoryQueue {
  const q = new MemoryQueue({ maxAttempts: 1 });
  const raw = q.subscribe.bind(q);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (q as any).subscribe = (topic: string, handler: (m: any) => Promise<void>) => raw(topic, (m: any) => runWithTenant(m.tenantId, () => handler(m)));
  registerGlConsumers(q); registerGrantDisbursementConsumers(q);
  return q;
}
async function pump(q: MemoryQueue, t: string): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const rows = rowsOf(await scoped(t, (tx) => tx.execute(sql`SELECT id, topic, actor_id, correlation_id, payload FROM _outbox.messages
      WHERE tenant_id = ${t}::uuid AND published_at IS NULL ORDER BY created_at`))).filter((r) => r.topic === COMMANDS.journalPost);
    if (rows.length === 0) return;
    for (const r of rows) {
      await scoped(t, (tx) => tx.execute(sql`UPDATE _outbox.messages SET published_at = now() WHERE id = ${r.id}::uuid`));
      await q.publish(r.topic, { messageId: r.id, type: r.topic, tenantId: t, actorId: r.actor_id, correlationId: r.correlation_id, schemaVersion: "1.0", payload: r.payload });
    }
    await q.drain();
  }
}
/** GFR: expenditure needs a budget provision for the head in the FY (mandatory default) -- the same rule every payment obeys. */
async function provide(t: string): Promise<void> {
  const [h] = await scoped(t, (tx) => tx.select({ id: financeHeads.id }).from(financeHeads).where(sql`${financeHeads.tenantId} = ${t}::uuid AND ${financeHeads.code} = '5600'`));
  expect(h, "5600 must be seeded by the onboarding seed").toBeTruthy();
  await scoped(t, (tx) => tx.insert(financeBudgets).values({ tenantId: t, headId: h!.id, fy: currentFyIST(), beMinor: 10n ** 12n, reMinor: 10n ** 12n, createdBy: ACTOR, updatedBy: ACTOR }));
}
const release = (q: MemoryQueue, t: string, payload: Record<string, unknown>, messageId = randomUUID()) =>
  q.publish(EVENTS.paymentMade, { messageId, type: EVENTS.paymentMade, tenantId: t, actorId: ACTOR, correlationId: randomUUID(), schemaVersion: "1.0", payload });
const journals = async (t: string) => rowsOf(await scoped(t, (tx) => tx.execute(sql`SELECT id FROM gl.finance_journals WHERE tenant_id = ${t}::uuid`)));
const ledger = async (t: string) => rowsOf(await scoped(t, (tx) => tx.execute(sql`
  SELECT h.code, l.debit_minor::text AS dr, l.credit_minor::text AS cr, l.fund_id::text AS fund_id FROM gl.finance_ledger l
  JOIN budget.finance_heads h ON h.id = l.head_id WHERE l.tenant_id = ${t}::uuid ORDER BY h.code`)));

describe("PRJ-08 grant release -> GL (real DB)", () => {
  it("fund accounting OFF: journal count +1, Dr 5600 / Cr 1100, no fund tag, idempotent on redelivery", async () => {
    await scoped(OFF, (tx) => seedGlHeadsTx(tx, OFF));
    await provide(OFF);
    const q = queue(); await q.start();
    const D = randomUUID(); const fundOnEvent = randomUUID();
    const base = { disbursementId: D, pfmsTxnId: "PFMS-1", amountMinor: "750000", mode: "NEFT", outcome: "success", fundId: fundOnEvent };
    expect(await journals(OFF)).toHaveLength(0);
    const mid = randomUUID();
    await release(q, OFF, base, mid); await q.drain(); await pump(q, OFF);
    expect(q.dlq.map((d) => String(d.error)).join(" | ")).toBe("");
    expect(await journals(OFF)).toHaveLength(1);
    const l = await ledger(OFF);
    expect(l.map((r) => [r.code, r.dr, r.cr, r.fund_id])).toEqual([["1100", "0", "750000", null], ["5600", "750000", "0", null]]);
    // same message id redelivered, and a NEW message id for the same disbursement: still one journal
    await release(q, OFF, base, mid); await release(q, OFF, base); await q.drain(); await pump(q, OFF);
    expect(await journals(OFF)).toHaveLength(1);
    expect(await ledger(OFF)).toHaveLength(2);
    await q.stop();
  });

  it("fund accounting ON: both lines tagged with the scheme fund", async () => {
    await scoped(ON, (tx) => tx.execute(sql`INSERT INTO gl.finance_settings (tenant_id, accounting_basis, updated_by, fund_accounting) VALUES (${ON}::uuid, 'accrual', ${ACTOR}::uuid, true)`));
    await scoped(ON, (tx) => seedGlHeadsTx(tx, ON));
    await provide(ON);
    await scoped(ON, (tx) => ensureGeneralFundTx(tx, ON, ACTOR));
    const fund = randomUUID();
    await scoped(ON, (tx) => tx.execute(sql`INSERT INTO gl.funds (id, tenant_id, code, name, type, fcra, created_by, updated_by)
      VALUES (${fund}::uuid, ${ON}::uuid, 'SCH1', 'Scheme 1', 'unrestricted', false, ${ACTOR}::uuid, ${ACTOR}::uuid)`));
    const q = queue(); await q.start();
    await release(q, ON, { disbursementId: randomUUID(), pfmsTxnId: "PFMS-2", amountMinor: "100000", mode: "NEFT", outcome: "success", fundId: fund });
    await q.drain(); await pump(q, ON);
    expect(q.dlq.map((d) => String(d.error)).join(" | ")).toBe("");
    const l = await ledger(ON);
    expect(l.map((r) => [r.code, r.dr, r.cr, r.fund_id])).toEqual([["1100", "0", "100000", fund], ["5600", "100000", "0", fund]]);
    await q.stop();
  });

  it("no budget provision on 5600: the GL refuses (GFR, same as any payment) -- nothing is half-posted and the refusal is visible", async () => {
    await scoped(NOPROV, (tx) => seedGlHeadsTx(tx, NOPROV));
    const q = queue(); await q.start();
    await release(q, NOPROV, { disbursementId: randomUUID(), pfmsTxnId: "PFMS-3", amountMinor: "5000", mode: "NEFT", outcome: "success" });
    await q.drain(); await pump(q, NOPROV);
    expect(q.dlq.map((d) => String(d.error)).join(" | ")).toContain("NO_BUDGET_PROVISION");
    expect(await journals(NOPROV)).toHaveLength(0);
    expect(await ledger(NOPROV)).toHaveLength(0);
    await q.stop();
  });
});
