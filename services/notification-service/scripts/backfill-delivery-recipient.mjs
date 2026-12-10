#!/usr/bin/env node
/**
 * notification-service: seal legacy cleartext `deliveries.recipient` + populate `recipient_hash` (VIS-06).
 *
 * Migration 0054 widens the column and adds recipient_hash but cannot encrypt (keys are app-held). This
 * script seals every still-cleartext recipient in place (AES-256-GCM envelope, identical to the running
 * service because it imports the service's own dist build) and sets the blind index used by the DPDP
 * erasure consumer. Rows already sealed are skipped; sealed rows missing a hash are re-hashed from the
 * decrypted value. Idempotent: a second run changes nothing. Never prints PII (counts only).
 *
 * DEPLOY CAVEAT — RLS: deliveries.deliveries is FORCE ROW LEVEL SECURITY. A role without BYPASSRLS (e.g.
 * notification_svc) sees ZERO rows here and the script would "succeed" having done nothing, so it REFUSES
 * to run unless the connecting role is a superuser / BYPASSRLS (use the table owner or the DBA role; the
 * notification_scanner role is read-only). It must NOT be assumed that the service-role migration runner
 * can read these rows.
 *
 * Requires: DATABASE_URL (bypass-RLS role), NOTIFICATION_PII_KEY (+ SALT/KEY_ID/KEYRING as the service).
 * Run from services/notification-service AFTER build:   node scripts/backfill-delivery-recipient.mjs [--dry-run]
 */
import postgres from "postgres";
import { encryptPii, decryptPii, isEncrypted } from "../dist/shared/pii-crypto.js";
import { recipientHashOf } from "../dist/modules/deliveries/recipient-hash.js";

const url = process.env.DATABASE_URL;
if (!url) { process.stderr.write("DATABASE_URL is required\n"); process.exit(1); }
if (!process.env.NOTIFICATION_PII_KEY || process.env.NOTIFICATION_PII_KEY.length < 16) {
  process.stderr.write("NOTIFICATION_PII_KEY (>=16 chars) is required\n"); process.exit(1);
}
const dryRun = process.argv.includes("--dry-run");
const BATCH = 500;
const sql = postgres(url, { max: 1 });

try {
  const [{ ok }] = await sql`SELECT (rolsuper OR rolbypassrls) AS ok FROM pg_roles WHERE rolname = current_user`;
  if (!ok) {
    process.stderr.write("Refusing to run: this role is subject to FORCE RLS and would see no rows. Use a superuser/BYPASSRLS role.\n");
    process.exit(2);
  }
  let sealed = 0, hashed = 0, scanned = 0, lastId = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const rows = await sql`SELECT id, recipient, recipient_hash FROM deliveries.deliveries WHERE id > ${lastId} ORDER BY id LIMIT ${BATCH}`;
    if (rows.length === 0) break;
    for (const r of rows) {
      scanned++; lastId = r.id;
      if (r.recipient == null || r.recipient === "") continue;
      const clear = isEncrypted(r.recipient) ? decryptPii(r.recipient) : r.recipient;
      if (clear === "[PURGED]") continue; // anonymised row (may itself be sealed): no hash, nothing to seal
      const needSeal = !isEncrypted(r.recipient);
      const needHash = r.recipient_hash == null;
      if (!needSeal && !needHash) continue;
      if (!dryRun) {
        await sql`UPDATE deliveries.deliveries SET
                    recipient = ${needSeal ? encryptPii(clear) : r.recipient},
                    recipient_hash = ${needHash ? recipientHashOf(clear) : r.recipient_hash}
                  WHERE id = ${r.id}`;
      }
      if (needSeal) sealed++;
      if (needHash) hashed++;
    }
  }
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM deliveries.deliveries WHERE recipient NOT LIKE 'enc:v2:%' AND recipient <> '[PURGED]'`;
  process.stdout.write(JSON.stringify({ scanned, sealed, hashed, dryRun, remainingCleartext: n }) + "\n");
  process.exitCode = dryRun || n === 0 ? 0 : 3;
} finally {
  await sql.end();
}
