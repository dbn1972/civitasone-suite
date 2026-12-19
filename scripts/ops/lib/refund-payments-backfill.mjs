/**
 * Core of scripts/ops/backfill-refund-original-payments.mjs (H7). Kept separate so the
 * refund-service suite can drive it against a disposable Postgres.
 *
 * Projects historical revenue receipts (collection.receipts, the rows behind every
 * `revenue.receipt.captured` event) into refund.original_payments -- exactly what
 * services/refund-service/src/modules/requests/payment-consumer.ts does for a live event:
 *   id            -> receipt_id (text; this is the event payload `receiptId`)
 *   amount_minor  -> amount_minor (must be > 0; the consumer ignores anything else)
 *   channel       -> channel (first 32 chars)
 *   assessee_id   -> assessee_id (text)
 *   created_at    -> captured_at (the original capture time, not the backfill time)
 * Reversed receipts are skipped (no live payment to refund against).
 *
 * Idempotent: INSERT .. ON CONFLICT (tenant_id, receipt_id) DO NOTHING, the same
 * first-write-wins rule as payments.upsertPayment. Both tables are FORCE RLS, so every
 * read/write runs in a transaction that sets app.tenant_id for ONE tenant at a time
 * (works for any role, including NOBYPASSRLS service roles).
 */

const POSITIVE_MINOR = /^[1-9]\d{0,17}$/;

async function scoped(sql, tenantId, fn) {
  return sql.begin(async (tx) => {
    await tx`select set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}

/** Distinct tenants that have at least one receipt. Needs a role that bypasses RLS on the source. */
export async function discoverTenants(source) {
  const rows = await source`select distinct tenant_id::text as tenant_id from collection.receipts order by 1`;
  return rows.map((r) => r.tenant_id);
}

export async function runnerBypassesRls(sql) {
  const [r] = await sql`select (rolsuper or rolbypassrls) as bypass from pg_roles where rolname = current_user`;
  return Boolean(r?.bypass);
}

/**
 * @param {{source: any, target: any, tenantIds: string[], dryRun: boolean, batchSize?: number}} o
 * @returns counts per tenant and in total (never PII). In dry-run, `inserted` means "would insert".
 */
export async function backfillOriginalPayments({ source, target, tenantIds, dryRun, batchSize = 500 }) {
  const total = { scanned: 0, invalid: 0, alreadyProjected: 0, inserted: 0 };
  const perTenant = [];
  for (const tenantId of tenantIds) {
    const t = { tenantId, scanned: 0, invalid: 0, alreadyProjected: 0, inserted: 0 };
    let after = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const batch = await scoped(source, tenantId, (tx) => tx`
        select id::text as id, amount_minor::text as amount_minor, channel, assessee_id::text as assessee_id, created_at
          from collection.receipts
         where tenant_id = ${tenantId}::uuid and id > ${after}::uuid and status <> 'reversed'
         order by id limit ${batchSize}`);
      if (batch.length === 0) break;
      after = batch[batch.length - 1].id;
      t.scanned += batch.length;
      const rows = [];
      for (const r of batch) {
        if (!r.id || !POSITIVE_MINOR.test(r.amount_minor)) { t.invalid += 1; continue; }
        rows.push({
          tenant_id: tenantId,
          receipt_id: r.id,
          amount_minor: r.amount_minor,
          channel: typeof r.channel === "string" ? r.channel.slice(0, 32) : null,
          assessee_id: r.assessee_id ?? null,
          captured_at: r.created_at,
        });
      }
      if (rows.length === 0) continue;
      if (dryRun) {
        const have = await scoped(target, tenantId, (tx) => tx`
          select receipt_id from refund.original_payments
           where tenant_id = ${tenantId}::uuid and receipt_id in ${tx(rows.map((x) => x.receipt_id))}`);
        t.alreadyProjected += have.length;
        t.inserted += rows.length - have.length;
      } else {
        const done = await scoped(target, tenantId, (tx) => tx`
          insert into refund.original_payments ${tx(rows, "tenant_id", "receipt_id", "amount_minor", "channel", "assessee_id", "captured_at")}
          on conflict (tenant_id, receipt_id) do nothing returning receipt_id`);
        t.inserted += done.length;
        t.alreadyProjected += rows.length - done.length;
      }
    }
    perTenant.push(t);
    for (const k of Object.keys(total)) total[k] += t[k];
  }
  return { dryRun, tenants: perTenant.length, ...total, perTenant };
}
