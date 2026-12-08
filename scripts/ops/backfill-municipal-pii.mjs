#!/usr/bin/env node
/**
 * DEF-11 deploy step: seal legacy PLAINTEXT citizen PII (name / phone / Aadhaar)
 * in the seven municipal services with the enc:v2 envelope, in place and
 * idempotently. Run it AFTER the 0004..0008 `pii_encryption_at_rest` migrations
 * and AFTER the new services are deployed (they read plaintext rows fine, so
 * the order is safe in both directions).
 *
 * Requires (legacy rows cannot be sealed without the key):
 *   MUNICIPAL_PII_KEY  the SAME value ecosystem.config.js injects as PII_ENC_KEY
 *                      into the municipal services (also accepted as PII_ENC_KEY).
 *                      >= 16 chars. Optional PII_ENC_SALT / PII_ENC_KEY_ID /
 *                      PII_ENC_KEYRING must match the running services too.
 *   <SVC>_BACKFILL_DATABASE_URL  one per service backfilled, SVC in
 *                      MARKET ANIMAL CREMATORIUM EVENT ROADCUT SHOP TRADE.
 *                      The tables are FORCE ROW LEVEL SECURITY: use a role that
 *                      is superuser / BYPASSRLS (preferred). A table-owner role
 *                      works only with --lift-force-rls (NO FORCE / FORCE inside
 *                      each batch transaction). Any other role is refused (it
 *                      would see zero rows and falsely report success).
 *
 * Usage (from the repo root, after `pnpm --filter @civitasone/pii-crypto build`):
 *   node scripts/ops/backfill-municipal-pii.mjs [--only market,animal] [--dry-run]
 *                                               [--lift-force-rls] [--batch 500]
 * Output: one JSON line per table (counts only, never PII). Exit 1 if any
 * plaintext remains, any sealed value cannot be decrypted with the configured
 * key (wrong key: fix the key, do not re-run with another), or a role is refused.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name) => process.argv.includes(name);

if (!process.env.PII_ENC_KEY && process.env.MUNICIPAL_PII_KEY) process.env.PII_ENC_KEY = process.env.MUNICIPAL_PII_KEY;
if (!process.env.PII_ENC_KEY || process.env.PII_ENC_KEY.length < 16) {
  console.error("MUNICIPAL_PII_KEY (or PII_ENC_KEY), >=16 chars, is required to seal legacy rows");
  process.exit(1);
}

const lib = await import(pathToFileURL(join(ROOT, "packages/pii-crypto/dist/index.js")).href);
const { createPiiCrypto, GENERIC_PII_ENV, backfillTable, runnerBypassesRls, MUNICIPAL_PII_TARGETS } = lib;
const crypto = createPiiCrypto(GENERIC_PII_ENV);
crypto.assertPiiKeyConfigured();

const requireFromService = createRequire(join(ROOT, "services/market-service/package.json"));
const postgres = requireFromService("postgres");

const only = arg("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
const services = Object.keys(MUNICIPAL_PII_TARGETS).filter((s) => !only || only.includes(s));
if (services.length === 0) {
  console.error(`no services selected (known: ${Object.keys(MUNICIPAL_PII_TARGETS).join(", ")})`);
  process.exit(1);
}
const opts = {
  batchSize: Number(arg("--batch") ?? 500),
  liftForceRls: flag("--lift-force-rls"),
  dryRun: flag("--dry-run"),
};

let failed = false;
for (const svc of services) {
  const envName = `${svc.toUpperCase()}_BACKFILL_DATABASE_URL`;
  const url = process.env[envName];
  if (!url) {
    console.error(`${envName} is required to backfill ${svc}`);
    failed = true;
    continue;
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    if (!opts.liftForceRls && !(await runnerBypassesRls(sql))) {
      console.error(
        `${svc}: connected role is neither superuser nor BYPASSRLS; FORCE RLS would hide every row. ` +
          "Use a BYPASSRLS role, or pass --lift-force-rls with the table-owner role.",
      );
      failed = true;
      continue;
    }
    for (const target of MUNICIPAL_PII_TARGETS[svc]) {
      const r = await backfillTable(sql, target, crypto, opts);
      console.log(JSON.stringify({ service: svc, ...r, dryRun: opts.dryRun || undefined }));
      if (r.decryptErrors > 0 || (!opts.dryRun && r.remainingPlaintext > 0)) failed = true;
    }
  } catch (e) {
    console.error(`${svc}: backfill failed:`, e instanceof Error ? e.message : "unknown error");
    failed = true;
  } finally {
    await sql.end();
  }
}
process.exit(failed ? 1 : 0);
