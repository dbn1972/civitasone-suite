#!/usr/bin/env node
/**
 * OWNER-RUN deploy step: seal legacy PLAINTEXT vendor PII (vendor_name,
 * vendor_phone, and any pre-DEF-10 plaintext vendor_aadhaar) in
 * vendor.vendor_registrations with the enc:v2 envelope, in place and
 * idempotently. Run AFTER migration 0007 (column widening) and after the new
 * vendor-service is deployed (it reads plaintext rows fine, so either order is
 * safe). This is deliberately a script, NOT a SQL migration: the AES key is
 * app-held, and the table is FORCE ROW LEVEL SECURITY so the service role
 * (vendor_svc) / migrator would silently see ZERO rows and "succeed".
 *
 * Requires:
 *   VENDOR_PII_KEY (or PII_ENC_KEY)  the SAME value ecosystem.config.js injects
 *                    as PII_ENC_KEY into vendor-service (>=16 chars). Optional
 *                    PII_ENC_SALT / PII_ENC_KEY_ID must match the running service.
 *   VENDOR_BACKFILL_DATABASE_URL  civitas_vendor DB. Use a superuser / BYPASSRLS
 *                    role (preferred), or the table-owner role with
 *                    --lift-force-rls (NO FORCE / FORCE inside each batch tx).
 *                    Any other role is refused (zero visible rows).
 *
 * Safety: before touching any row it seals+opens a probe value (key sanity), and
 * the shared backfill verifies afterwards that every sealed value decrypts with
 * the configured key; wrong key => decryptErrors > 0 => exit 1 (fix the key; do
 * not re-run with another one).
 *
 * Usage (repo root, after `pnpm --filter @civitasone/pii-crypto build`):
 *   node scripts/ops/backfill-vendor-pii.mjs [--dry-run] [--lift-force-rls] [--batch 500]
 * Output: one JSON line (counts only, never PII). Exit 1 on any failure.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const flag = (name) => process.argv.includes(name);

if (!process.env.PII_ENC_KEY && process.env.VENDOR_PII_KEY) process.env.PII_ENC_KEY = process.env.VENDOR_PII_KEY;
if (!process.env.PII_ENC_KEY || process.env.PII_ENC_KEY.length < 16) {
  console.error("VENDOR_PII_KEY (or PII_ENC_KEY), >=16 chars, is required to seal legacy rows");
  process.exit(1);
}
const url = process.env.VENDOR_BACKFILL_DATABASE_URL;
if (!url) {
  console.error("VENDOR_BACKFILL_DATABASE_URL is required");
  process.exit(1);
}

const lib = await import(pathToFileURL(join(ROOT, "packages/pii-crypto/dist/index.js")).href);
const { createPiiCrypto, GENERIC_PII_ENV, backfillTable, runnerBypassesRls, VENDOR_PII_TARGETS } = lib;
const crypto = createPiiCrypto(GENERIC_PII_ENV);
crypto.assertPiiKeyConfigured();
if (crypto.decryptPii(crypto.sealPii("probe-0123")) !== "probe-0123") {
  console.error("key round-trip probe failed; refusing to seal");
  process.exit(1);
}

const opts = { batchSize: Number(arg("--batch") ?? 500), liftForceRls: flag("--lift-force-rls"), dryRun: flag("--dry-run") };
const postgres = createRequire(join(ROOT, "services/vendor-service/package.json"))("postgres");
const sql = postgres(url, { max: 1, onnotice: () => {} });
let failed = false;
try {
  if (!opts.liftForceRls && !(await runnerBypassesRls(sql))) {
    console.error("connected role is neither superuser nor BYPASSRLS; FORCE RLS would hide every row. Use a BYPASSRLS role, or --lift-force-rls with the table-owner role.");
    process.exit(1);
  }
  for (const target of VENDOR_PII_TARGETS) {
    const r = await backfillTable(sql, target, crypto, opts);
    console.log(JSON.stringify({ service: "vendor", ...r, dryRun: opts.dryRun || undefined }));
    if (r.decryptErrors > 0 || (!opts.dryRun && r.remainingPlaintext > 0)) failed = true;
  }
} catch (e) {
  console.error("vendor backfill failed:", e instanceof Error ? e.message : "unknown error");
  failed = true;
} finally {
  await sql.end();
}
process.exit(failed ? 1 : 0);
