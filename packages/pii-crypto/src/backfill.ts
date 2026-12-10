/**
 * One-shot, idempotent backfill that seals legacy PLAINTEXT PII columns in
 * place with the enc:v2 envelope (DEF-11). Driven by
 * scripts/ops/backfill-municipal-pii.mjs; lives here so it is typechecked and
 * unit-tested.
 *
 * Why not a SQL migration: the AES key is app-held (PII_ENC_KEY), SQL cannot
 * encrypt.
 *
 * Atomicity: every batch is ONE transaction (BEGIN ... COMMIT via sql.begin):
 * select the batch FOR UPDATE, rewrite each row, commit. A crash rolls the
 * batch back; re-running is a no-op for sealed rows (idempotent).
 *
 * RLS: the target tables are FORCE ROW LEVEL SECURITY, so a runner that is not
 * superuser / BYPASSRLS would silently see ZERO rows and "succeed". The runner
 * must therefore either connect as a BYPASSRLS role (preferred), or opt in to
 * `liftForceRls`, which runs `NO FORCE ... FORCE` INSIDE each batch transaction
 * (table owner only; re-asserted before COMMIT, so a failure restores FORCE).
 * Both the scan and the post-verification run under the same visibility.
 *
 * Never logs or returns PII values: counts and row ids only.
 */

/** The slice of a postgres.js client / transaction this module needs. */
export interface BackfillTx {
  unsafe(query: string, params?: unknown[]): PromiseLike<Array<Record<string, unknown>>>;
}
export interface BackfillSql extends BackfillTx {
  begin<T>(fn: (tx: BackfillTx) => Promise<T>): Promise<T>;
}

export interface BackfillCrypto {
  isEncrypted(value: string): boolean;
  sealPii(value: string): string;
  decryptPii(value: string): string;
}

export interface BackfillTarget {
  schema: string;
  table: string;
  columns: readonly string[];
}

export interface BackfillOptions {
  batchSize?: number;
  /** Run NO FORCE / FORCE ROW LEVEL SECURITY inside each batch transaction (table-owner runner). */
  liftForceRls?: boolean;
  /** Count only; write nothing. */
  dryRun?: boolean;
}

export interface BackfillResult {
  table: string;
  sealed: number;
  /** Rows still holding a plaintext value afterwards (must be 0 unless dryRun). */
  remainingPlaintext: number;
  /** Already-sealed values the configured keyring cannot open (wrong key: stop and fix the key). */
  decryptErrors: number;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`unsafe SQL identifier: ${name}`);
  return `"${name}"`;
}

/** Whether the connected role sees every row of a FORCE-RLS table without a tenant GUC. */
export async function runnerBypassesRls(sql: BackfillTx): Promise<boolean> {
  const rows = await sql.unsafe("SELECT (rolsuper OR rolbypassrls) AS ok FROM pg_roles WHERE rolname = current_user");
  return rows[0]?.ok === true;
}

export async function backfillTable(
  sql: BackfillSql,
  target: BackfillTarget,
  crypto: BackfillCrypto,
  opts: BackfillOptions = {},
): Promise<BackfillResult> {
  const batch = opts.batchSize ?? 500;
  const qualified = `${ident(target.schema)}.${ident(target.table)}`;
  const cols = target.columns.map(ident);
  const plaintextPredicate = cols.map((c) => `(${c} IS NOT NULL AND ${c} NOT LIKE 'enc:v2:%')`).join(" OR ");
  const result: BackfillResult = { table: `${target.schema}.${target.table}`, sealed: 0, remainingPlaintext: 0, decryptErrors: 0 };

  /** Run fn in one transaction, with FORCE RLS lifted inside it when opted in. */
  const inTx = <T>(fn: (tx: BackfillTx) => Promise<T>): Promise<T> =>
    sql.begin(async (tx) => {
      if (opts.liftForceRls) await tx.unsafe(`ALTER TABLE ${qualified} NO FORCE ROW LEVEL SECURITY`);
      const out = await fn(tx);
      if (opts.liftForceRls) await tx.unsafe(`ALTER TABLE ${qualified} FORCE ROW LEVEL SECURITY`);
      return out;
    });

  const count = async (tx: BackfillTx): Promise<number> => {
    const r = await tx.unsafe(`SELECT count(*)::int AS n FROM ${qualified} WHERE ${plaintextPredicate}`);
    return Number(r[0]?.n ?? 0);
  };

  if (opts.dryRun) {
    result.remainingPlaintext = await inTx(count);
    return result;
  }

  for (;;) {
    const n = await inTx(async (tx) => {
      const rows = await tx.unsafe(
        `SELECT id::text AS id, ${cols.join(", ")} FROM ${qualified} WHERE ${plaintextPredicate} ORDER BY id LIMIT ${batch} FOR UPDATE`,
      );
      for (const row of rows) {
        const sets: string[] = [];
        const params: unknown[] = [row.id];
        target.columns.forEach((c, i) => {
          const v = row[c];
          if (typeof v === "string" && !crypto.isEncrypted(v)) {
            params.push(crypto.sealPii(v));
            sets.push(`${cols[i]} = $${params.length}`);
          }
        });
        if (sets.length === 0) continue;
        await tx.unsafe(`UPDATE ${qualified} SET ${sets.join(", ")} WHERE id = $1::uuid`, params);
        result.sealed++;
      }
      return rows.length;
    });
    if (n === 0) break;
  }

  // Verify, under the same visibility as the scan: nothing plaintext left, and
  // every sealed value opens with the configured keyring.
  await inTx(async (tx) => {
    result.remainingPlaintext = await count(tx);
    let last = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const rows = await tx.unsafe(
        `SELECT id::text AS id, ${cols.join(", ")} FROM ${qualified} WHERE id > $1::uuid ORDER BY id LIMIT ${batch}`,
        [last],
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        for (const c of target.columns) {
          const v = row[c];
          if (typeof v === "string" && crypto.isEncrypted(v)) {
            try {
              crypto.decryptPii(v);
            } catch {
              result.decryptErrors++;
            }
          }
        }
      }
      last = String(rows[rows.length - 1]?.id);
    }
  });

  return result;
}

/** The municipal tables/columns sealed by DEF-11, keyed by service (DB name = civitas_<service>). */
export const MUNICIPAL_PII_TARGETS: Readonly<Record<string, readonly BackfillTarget[]>> = {
  market: [
    { schema: "market", table: "market_allotments", columns: ["allottee_name", "allottee_phone", "allottee_aadhaar"] },
    { schema: "market", table: "market_lifecycle_requests", columns: ["transferee_name", "transferee_aadhaar"] },
  ],
  animal: [{ schema: "animal", table: "animal_registrations", columns: ["owner_name", "owner_phone"] }],
  crematorium: [
    { schema: "crematorium", table: "crematorium_bookings", columns: ["applicant_name", "applicant_phone", "deceased_name"] },
    { schema: "crematorium", table: "crematorium_facilities", columns: ["contact_person", "contact_phone"] },
  ],
  event: [{ schema: "event", table: "event_applications", columns: ["organiser_name", "organiser_phone"] }],
  roadcut: [{ schema: "roadcut", table: "roadcut_applications", columns: ["applicant_name"] }],
  shop: [{ schema: "shop", table: "applications", columns: ["owner_name"] }],
  trade: [{ schema: "trade", table: "trade_applications", columns: ["owner_name"] }],
};

/**
 * vendor-service registrations (PII-at-rest fix). Kept apart from
 * MUNICIPAL_PII_TARGETS: vendor seals via explicit sealPii (not encryptedText
 * columns) and is backfilled by scripts/ops/backfill-vendor-pii.mjs. Includes
 * vendor_aadhaar so legacy pre-DEF-10 plaintext rows are sealed too.
 */
export const VENDOR_PII_TARGETS: readonly BackfillTarget[] = [
  { schema: "vendor", table: "vendor_registrations", columns: ["vendor_name", "vendor_phone", "vendor_aadhaar"] },
];
