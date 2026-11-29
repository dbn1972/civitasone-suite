/**
 * Outbox RLS re-force regression lock.
 *
 * The _outbox.messages relay table must never be left with RLS FORCE-enabled:
 * it is polled cross-tenant by a NOBYPASSRLS relay role with no app.tenant_id
 * GUC, so FORCE RLS makes the relay blind and the publisher stalls silently
 * (production incident 2026-11, across multiple service DBs). This guard pins
 * the two source-level fixes that prevent recurrence:
 *   1. scripts/dev/migrate-all.mjs re-asserts "outbox RLS off" for every service
 *      AFTER its migrations (incl. the mid-chain [ABORT] path), so a replay of
 *      the early rls/partition migrations can never leave a DB blind.
 *   2. scripts/ops/partition-outbox.sql does NOT ENABLE/FORCE RLS on
 *      _outbox.messages (it used to, which re-broke every DB it ran against).
 *
 * CI: Architecture Guard job runs `vitest run tests/ops/outbox-rls-no-reforce.test.ts`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "../..");
const MIGRATE_ALL = readFileSync(join(ROOT, "scripts/dev/migrate-all.mjs"), "utf8");
const PARTITION = readFileSync(join(ROOT, "scripts/ops/partition-outbox.sql"), "utf8");

describe("outbox RLS re-force regression lock", () => {
  it("migrate-all.mjs re-asserts outbox RLS off after each service's migrations", () => {
    expect(MIGRATE_ALL).toContain("OUTBOX_RLS_OFF_SQL");
    // The DDL must disable + un-force (not just drop a policy).
    expect(MIGRATE_ALL).toMatch(/NO FORCE ROW LEVEL SECURITY/);
    expect(MIGRATE_ALL).toMatch(/DISABLE ROW LEVEL SECURITY/);
    // And it must be invoked in the loop body, not merely defined.
    expect(MIGRATE_ALL).toMatch(/input:\s*OUTBOX_RLS_OFF_SQL/);
  });

  it("partition-outbox.sql never ENABLE/FORCEs RLS on _outbox.messages", () => {
    // Collect statements that target _outbox.messages with ENABLE/FORCE RLS.
    const offenders = PARTITION.split("\n").filter((l) => {
      const s = l.trim().toUpperCase();
      return (
        s.includes("_OUTBOX.MESSAGES") &&
        (s.includes("ENABLE ROW LEVEL SECURITY") || s.includes("FORCE ROW LEVEL SECURITY")) &&
        !s.startsWith("--") &&
        !s.includes("NO FORCE") &&
        !s.includes("DISABLE")
      );
    });
    expect(offenders).toEqual([]);
    // And it must explicitly assert the off-state.
    expect(PARTITION).toMatch(/_outbox\.messages[\s\S]*?DISABLE ROW LEVEL SECURITY/);
  });

  it("invokes the sweep in the per-service loop tail: after the [ABORT] break, before the summary", () => {
    // Structural guard: a source-text check alone can't catch the sweep being
    // moved into the per-file loop, hoisted out of the outer loop, or left as a
    // dead call. Pin its position relative to known landmarks instead.
    const posBreak = MIGRATE_ALL.indexOf("break;");
    const posAbort = MIGRATE_ALL.indexOf("[ABORT]");
    const posSweep = MIGRATE_ALL.indexOf("input: OUTBOX_RLS_OFF_SQL");
    const posSummary = MIGRATE_ALL.indexOf("Migration summary");
    expect(posBreak).toBeGreaterThan(-1);
    expect(posAbort).toBeGreaterThan(-1);
    expect(posSweep).toBeGreaterThan(-1);
    expect(posSummary).toBeGreaterThan(-1);
    // After the mid-chain abort (so it runs even when a service aborts)...
    expect(posSweep).toBeGreaterThan(posBreak);
    expect(posSweep).toBeGreaterThan(posAbort);
    // ...and before the end-of-run summary (so it is still inside the svc loop,
    // not hoisted past the loop as a run-once call).
    expect(posSweep).toBeLessThan(posSummary);
  });
});
