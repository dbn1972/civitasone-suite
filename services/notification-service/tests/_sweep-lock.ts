import type { sqlClient } from "../src/shared/db.js";

/**
 * sweepDueRetries is deliberately CROSS-TENANT (it scans every tenant's due retries), so two test files that
 * each seed a due row and then sweep can claim -- or be counted by -- each other's rows when vitest runs the
 * files in parallel against the same Postgres. This transaction-scoped advisory lock serialises exactly that
 * "seed due row -> sweep -> assert" window across files. Production sweeper behaviour is unchanged.
 */
const SWEEP_TEST_LOCK_KEY = 7_040_007; // arbitrary constant shared by every sweep-window test

export async function withSweepLock<T>(sql: typeof sqlClient, fn: () => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${SWEEP_TEST_LOCK_KEY})`;
    return fn();
  }) as Promise<T>;
}
