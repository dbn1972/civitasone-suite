/**
 * DEF-12 backfill: seal legacy plaintext refund_requests.applicant_name /
 * applicant_phone with the same enc:v2 envelope new writes use. Idempotent
 * (already-sealed values are skipped). Run after migration 0005 with a DB role
 * that owns the table:
 *   tsx src/scripts/backfill-applicant-pii.ts
 *
 * KEY SOURCE: this MUST run with the same key env source the live service
 * uses (the runtime reads PII_ENC_KEY from REFUND_PII_KEY via
 * ecosystem.config.js; PII_ENC_SALT / PII_ENC_KEY_ID must match too). Every
 * sealed value is round-trip verified before it is written; a mismatch aborts
 * the whole transaction.
 *
 * MAINTENANCE WINDOW: the ALTER TABLE below takes ACCESS EXCLUSIVE and the lock
 * is held for the whole loop. Run it in a maintenance window. lock_timeout is
 * 5s (as in migration 0004) so it fails fast instead of queueing behind traffic.
 *
 * FORCE RLS hides every row from the owner without a tenant GUC, so (like
 * migration 0004) it is lifted for the duration of one transaction and
 * restored before commit; the transaction is all-or-nothing.
 */
import { pathToFileURL } from "node:url";
import { pino } from "pino";
import { sqlClient } from "../shared/db.js";
import { decryptPii, encryptPii, isEncrypted, isPiiKeyConfigured } from "../shared/pii-crypto.js";

const log = pino({ name: "refund.scripts.backfill-applicant-pii" });

function seal(value: string): string {
  if (isEncrypted(value)) return value;
  const sealed = encryptPii(value);
  if (decryptPii(sealed) !== value) {
    throw new Error("PII round-trip verification failed; PII key env differs from the runtime key. Aborting.");
  }
  return sealed;
}

export async function backfillApplicantPii(): Promise<number> {
  if (!isPiiKeyConfigured()) throw new Error("PII_ENC_KEY is required to backfill applicant PII");
  let sealed = 0;
  // WARNING: keep this ONE transaction. Do NOT split it or add a mid-way COMMIT:
  // the NO FORCE / FORCE RLS restore-on-rollback guarantee depends on it.
  await sqlClient.begin(async (tx) => {
    await tx.unsafe("SET LOCAL lock_timeout = \x275s\x27");
    await tx.unsafe("ALTER TABLE refund.refund_requests NO FORCE ROW LEVEL SECURITY");
    const rows = await tx.unsafe(
      "SELECT id, applicant_name, applicant_phone FROM refund.refund_requests " +
        "WHERE applicant_name NOT LIKE \x27enc:v2:%\x27 OR applicant_phone NOT LIKE \x27enc:v2:%\x27",
    );
    for (const r of rows as unknown as Array<{ id: string; applicant_name: string; applicant_phone: string }>) {
      const name = seal(r.applicant_name);
      const phone = seal(r.applicant_phone);
      await tx.unsafe("UPDATE refund.refund_requests SET applicant_name = $1, applicant_phone = $2 WHERE id = $3", [name, phone, r.id]);
      sealed += 1;
    }
    await tx.unsafe("ALTER TABLE refund.refund_requests FORCE ROW LEVEL SECURITY");
  });
  return sealed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  backfillApplicantPii()
    .then(async (n) => { log.info({ sealed: n }, "sealed refund request(s)"); await sqlClient.end(); })
    .catch(async (e) => { log.error({ err: e }, "backfill failed"); await sqlClient.end(); process.exit(1); });
}
