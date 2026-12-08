import { defineConfig } from "vitest/config";
import { sharedTestTimeouts } from "../../vitest.shared";
import { testDbHostPort } from "../../vitest.testdb";

// Re-review fix (PR #821 REQUEST CHANGES, HIGH finding #2 — zero test
// coverage): market-service had no local vitest config, so it silently
// inherited the repo root's `include: ["tests/**/*.test.ts"]` fallback
// (vitest.config.mjs) — which doesn't match tests co-located under
// src/modules/**, the convention every other properly-configured service in
// this monorepo uses (see e.g. services/animal-service, hrms-service). With
// that inherited config, `pnpm test` reports "No test files found, exiting
// with code 1" regardless of how many *.test.ts files exist under src/ — this
// is very likely *why* this service had zero coverage despite this being its
// first migration and adding non-trivial financial/lifecycle logic: any test
// placed the normal way would have been invisible to the test runner. This
// file intentionally omits `include` so vitest falls back to its own built-in
// default (`**/*.{test,spec}.ts`), which does pick up co-located tests, and
// mirrors the memory-driver env other services use so consumer/route tests
// don't need a real Redis/Postgres connection.
export default defineConfig({
  test: {
    ...sharedTestTimeouts,
    env: {
      JWT_ALGORITHM: "HS256",
      JWT_SECRET: "test_secret_for_civitasone_32chr",
      // DEF-11: citizen name/phone/Aadhaar columns are sealed with enc:v2; tests need a (non-secret) key.
      PII_ENC_KEY: "test-municipal-pii-key-not-for-prod-0001",
      // Added: market-service is provisioned in CI (bootstrap-postgres.sh
      // SERVICE_DBS -- role market_svc, db civitas_market, port 5435,
      // matching every other service SERVICE_DBS entry), but this config
      // never set DATABASE_URL, so a real-DB test (e.g. a nested-tx-deadlock
      // regression test) fails with createTenantDb: DATABASE_URL is required
      // (or pass poolDsn) instead of exercising the real database CI already
      // migrates for this service.
      DATABASE_URL:
        process.env.DATABASE_URL ??
        (process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true"
          ? `postgres://market_svc:market_dev_pw@${testDbHostPort()}/civitas_market`
          : (() => {
              throw new Error(
                "REL-035: DATABASE_URL is not set. This test suite no longer silently falls back to the shared, long-lived civitasone-postgres:5435 dev instance outside CI — export DATABASE_URL explicitly (point it at your own disposable Postgres) before running tests.",
              );
            })()),
      QUEUE_DRIVER: "memory",
      CACHE_DRIVER: "memory",
    },
    // REL-013: this service had no coverage block at all. Thresholds set
    // at/just below real measured coverage (lines 50.54 / branches 60.97 /
    // functions 47.76 / statements 50.54, via `pnpm --filter
    // @civitasone/market-service run coverage` against a fully migrated,
    // isolated Postgres, 24/24 tests passing), matching the convention
    // used by every other service's vitest.config.ts (e.g. hrms-service).
    // Genuinely low relative to the fleet -- this reflects this service's
    // real current coverage, not an aspirational target; it still closes
    // the actual gap (coverage silently regressing toward 0% with nothing
    // flagging it).
    coverage: {
      provider: "v8",
      thresholds: {
        lines: 50,
        functions: 47,
        branches: 60,
        statements: 50,
      },
    },
  },
});
