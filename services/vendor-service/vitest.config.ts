import { defineConfig } from "vitest/config";
import { sharedTestTimeouts } from "../../vitest.shared";
import { testDbHostPort } from "../../vitest.testdb";

// This service had no local vitest config, so it silently inherited the
// repo root's `include: ["tests/**/*.test.ts"]` fallback (vitest.config.mjs)
// -- which doesn't match this service's tests, co-located under
// src/modules/** the same way every other properly-configured service in
// this monorepo does (see e.g. services/hrms-service/vitest.config.ts).
// That's very likely *why* this service had zero test coverage: any test
// file placed the normal way would have been silently skipped ("No test
// files found") rather than run.
// This file intentionally omits `include` so vitest falls back to its own
// built-in default (`**/*.{test,spec}.ts`), which picks up both any
// co-located module tests AND the top-level tests/ directory added in this
// pass (mirroring animal-service/swm-service/trade-service's DB-backed
// integration suite convention) without needing a second config.
export default defineConfig({
  test: {
    ...sharedTestTimeouts,
    env: {
      JWT_ALGORITHM: "HS256",
      JWT_SECRET: "test_secret_for_civitasone_32chr",
      QUEUE_DRIVER: "memory",
      // DEF-10: test-only key for the Aadhaar enc:v2 envelope (no real secret).
      PII_ENC_KEY: "vendor-test-pii-key-not-for-prod-0123",
      CACHE_DRIVER: "memory",
      // Same convention as every other DB-backed service's vitest config
      // (e.g. services/animal-service/vitest.config.ts,
      // services/swm-service/vitest.config.ts): default to the CI
      // bootstrap's role/db for this service (see
      // infra/db/bootstrap/bootstrap_municipal_services.sql and
      // scripts/ci/bootstrap-postgres.sh's SERVICE_DBS[vendor-service]),
      // overridable via a real DATABASE_URL env var for local runs against
      // an isolated container.
      DATABASE_URL:
        process.env.DATABASE_URL ??
        (process.env.CI === "true" || process.env.GITHUB_ACTIONS === "true"
          ? `postgres://vendor_svc:vendor_dev_pw@${testDbHostPort()}/civitas_vendor`
          : (() => {
              throw new Error(
                "REL-035: DATABASE_URL is not set. This test suite no longer silently falls back to the shared, long-lived civitasone-postgres:5435 dev instance outside CI — export DATABASE_URL explicitly (point it at your own disposable Postgres) before running tests.",
              );
            })()),
    },
    coverage: {
      provider: "v8",
      // `exclude` REPLACES vitest's default list (which already skips
      // eslint/vitest/etc `*.config.*`), so the pattern here must cover the
      // JS-flavoured config too: this package's eslint.config.js (38 lines, 0%
      // covered) was counted as source and dragged lines/statements from the
      // measured 93.29 to 89.51, failing the 93 floor in CI.
      exclude: ["dist/**", "src/index.ts", "src/worker.ts", "**/*.config.{ts,js,mjs,cjs}"],
      // REL-013: thresholds set at/just below real measured coverage
      // (lines 93.29 / branches 81.4 / functions 89.69 / statements 93.29,
      // via `pnpm --filter @civitasone/vendor-service run coverage`
      // against a fully migrated, isolated Postgres, 34/34 tests passing),
      // matching the convention used by every other service's
      // vitest.config.ts (e.g. hrms-service).
      thresholds: {
        lines: 93,
        functions: 89,
        branches: 81,
        statements: 93,
      },
    },
  },
});
