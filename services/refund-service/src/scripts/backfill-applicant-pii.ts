/**
 * DEF-12 backfill: seal legacy plaintext refund_requests.applicant_name /
 * applicant_phone with the same enc:v2 envelope new writes use. Idempotent
 * (already-sealed values are skipped). Run after migration 0005 with
 * PII_ENC_KEY set and a DB role that owns the table:
 *   tsx src/scripts/backfill-applicant-pii.ts
 * FORCE RLS hides every row from the owner without a tenant GUC, so (like
 * migration 0004) it is lifted for the duration of one transaction and
 * restored before commit; the transaction is all-or-nothing.
 */
import { sqlClient } from "../shared/db.js";
import { encryptPii, isEncrypted, isPiiKeyConfigured } from "../shared/pii-crypto.js";

export async function backfillApplicantPii(): Promise<number> {
  if (!isPiiKeyConfigured()) throw new Error("PII_ENC_KEY is required to backfill applicant PII");
  let sealed = 0;
  await sqlClient.begin(async (tx) => {
    await tx.unsafe("ALTER TABLE refund.refund_requests NO FORCE ROW LEVEL SECURITY");
    const rows = await tx.unsafe(
      "SELECT id, applicant_name, applicant_phone FROM refund.refund_requests " +
        "WHERE applicant_name NOT LIKE \x27enc:v2:%\x27 OR applicant_phone NOT LIKE \x27enc:v2:%\x27",
    );
    for (const r of rows as unknown as Array<{ id: string; applicant_name: string; applicant_phone: string }>) {
      const name = isEncrypted(r.applicant_name) ? r.applicant_name : encryptPii(r.applicant_name);
      const phone = isEncrypted(r.applicant_phone) ? r.applicant_phone : encryptPii(r.applicant_phone);
      await tx.unsafe("UPDATE refund.refund_requests SET applicant_name = $1, applicant_phone = $2 WHERE id = $3", [name, phone, r.id]);
      sealed += 1;
    }
    await tx.unsafe("ALTER TABLE refund.refund_requests FORCE ROW LEVEL SECURITY");
  });
  return sealed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  backfillApplicantPii()
    .then(async (n) => { console.log(`sealed ${n} refund request(s)`); await sqlClient.end(); })
    .catch(async (e) => { console.error(e); await sqlClient.end(); process.exit(1); });
}
