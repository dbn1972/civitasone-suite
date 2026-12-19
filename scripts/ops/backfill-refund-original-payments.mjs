#!/usr/bin/env node
/**
 * OWNER-RUN, GATED: backfill refund.original_payments from historical revenue receipts (H7).
 *
 * WHY: refund-service validates every refund against refund.original_payments (DEF-15), and
 * that table is fed ONLY by live `revenue.receipt.captured` events. Receipts captured before
 * refund-service's own per-service queue existed (the SQS fan-out is not retroactive),
 * seeded receipts that never emitted an event, or events dead-lettered while the consumer
 * was down never reach it, so every refund create answers 422 ORIGINAL_PAYMENT_NOT_FOUND.
 * This script projects those receipts directly. New events keep flowing through the consumer.
 *
 * Requires (two DSNs, no defaults, so it can never hit the shared dev DB by accident):
 *   REVENUE_BACKFILL_DATABASE_URL  civitas_revenue, read-only use. A superuser/BYPASSRLS role is
 *                                  needed for tenant discovery; otherwise pass --tenant <uuid> (repeatable).
 *   REFUND_BACKFILL_DATABASE_URL   civitas_refund. refund_svc is enough (RLS is set per tenant).
 *
 * Usage (repo root; needs `pnpm install`):
 *   node scripts/ops/backfill-refund-original-payments.mjs            # DRY RUN (default): counts only
 *   node scripts/ops/backfill-refund-original-payments.mjs --apply    # write
 *   options: --tenant <uuid> (repeatable)  --batch 500
 * Output: one JSON line of counts (no PII). Exit 1 on failure. Safe to re-run.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const args = (n) => argv.flatMap((a, i) => (a === n ? [argv[i + 1]] : []));

const srcUrl = process.env.REVENUE_BACKFILL_DATABASE_URL;
const dstUrl = process.env.REFUND_BACKFILL_DATABASE_URL;
if (!srcUrl || !dstUrl) {
  console.error("REVENUE_BACKFILL_DATABASE_URL and REFUND_BACKFILL_DATABASE_URL are both required");
  process.exit(1);
}
const dryRun = !flag("--apply");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const explicit = args("--tenant");
if (explicit.some((t) => !UUID.test(t ?? ""))) {
  console.error("--tenant must be a uuid");
  process.exit(1);
}

const lib = await import(pathToFileURL(join(ROOT, "scripts/ops/lib/refund-payments-backfill.mjs")).href);
const postgres = createRequire(join(ROOT, "services/refund-service/package.json"))("postgres");
const source = postgres(srcUrl, { max: 1, onnotice: () => {} });
const target = postgres(dstUrl, { max: 1, onnotice: () => {} });
let failed = false;
try {
  let tenantIds = explicit;
  if (tenantIds.length === 0) {
    if (!(await lib.runnerBypassesRls(source))) {
      console.error("source role is neither superuser nor BYPASSRLS: cannot discover tenants under FORCE RLS. Use such a role, or pass --tenant <uuid>.");
      process.exit(1);
    }
    tenantIds = await lib.discoverTenants(source);
  }
  const r = await lib.backfillOriginalPayments({ source, target, tenantIds, dryRun, batchSize: Number(arg("--batch") ?? 500) });
  const { perTenant, ...summary } = r;
  console.log(JSON.stringify({ service: "refund", ...summary }));
  if (dryRun) console.log("DRY RUN: nothing written. Re-run with --apply to project the `inserted` receipts.");
} catch (e) {
  console.error("refund original_payments backfill failed:", e instanceof Error ? e.message : "unknown error");
  failed = true;
} finally {
  await source.end();
  await target.end();
}
process.exit(failed ? 1 : 0);
