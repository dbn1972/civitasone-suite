/**
 * flaky-skip-guard.mjs — fixture-based unit tests (REL-014).
 *
 * Exercises the exported pure functions directly (classification, title
 * extraction, and governance-comment parsing/evaluation) against in-memory
 * fixtures, mirroring tests/architecture/evidence-suite-dbs-guard.test.ts's
 * shape — the guard's own file-walk + baseline diff is exercised by running
 * it against the real tree in CI, not here.
 *
 * Run: pnpm exec vitest run tests/architecture/flaky-skip-guard.test.ts
 */
import { describe, it, expect } from "vitest";
import {
  classifySkipOccurrence,
  extractTitle,
  hasSecondArgument,
  parseGovernanceTag,
  evaluateGovernance,
  parseCiGatedTag,
  evaluateCiGated,
  parseJobEnvKeys,
  extractSkipIfGate,
} from "../../scripts/ci/flaky-skip-guard.mjs";

describe("flaky-skip-guard: classifySkipOccurrence()", () => {
  it("classifies describe.skipIf as env-gated", () => {
    expect(classifySkipOccurrence('describe.skipIf(!reachable)("suite", () => {')).toEqual({
      kind: "env-gated",
      label: "skipIf",
    });
  });

  it("classifies it.skip('name', fn) as hard (first arg is a string literal)", () => {
    expect(classifySkipOccurrence('  it.skip("does the thing", async () => {')).toEqual({
      kind: "hard",
      label: "it.skip",
    });
  });

  it("classifies describe.skip('name', fn) as hard", () => {
    expect(classifySkipOccurrence('describe.skip("suite", () => {')).toEqual({
      kind: "hard",
      label: "describe.skip",
    });
  });

  it("classifies test.skip(condition, 'msg') as runtime-conditional (first arg is not a string)", () => {
    expect(classifySkipOccurrence("    test.skip(stillMissing,")).toEqual({
      kind: "runtime-conditional",
      label: "test.skip",
    });
  });

  it("treats a bare 'test.skip(' with nothing after it yet as runtime-conditional (the real multi-line Playwright form)", () => {
    expect(classifySkipOccurrence("    test.skip(")).toEqual({
      kind: "runtime-conditional",
      label: "test.skip",
    });
  });

  it("REL-040 regression: classifies a multi-line it.skip(\"name\", fn) as hard when the name is on the " +
    "next line rather than the match line, given the lookahead window", () => {
    const window = ["  it.skip(", '    "some flaky test",', "    () => {", "      /* body */", "    },", "  );"];
    expect(classifySkipOccurrence(window[0], window)).toEqual({
      kind: "hard",
      label: "it.skip",
    });
  });

  it("REL-040 regression: a genuine multi-line test.skip(condition, msg) with the condition on the next " +
    "line still classifies as runtime-conditional, not hard, given the lookahead window", () => {
    const window = ["  test.skip(", "    stillMissing,", '    "reason text here"', "  );"];
    expect(classifySkipOccurrence(window[0], window)).toEqual({
      kind: "runtime-conditional",
      label: "test.skip",
    });
  });

  it("without a window argument (single-line callers), a multi-line-formatted skip still falls back to the " +
    "old same-line-only behavior — the default keeps existing single-argument call sites unaffected", () => {
    expect(classifySkipOccurrence("  it.skip(")).toEqual({
      kind: "runtime-conditional",
      label: "it.skip",
    });
  });

  it("classifies .todo( as hard regardless of prefix", () => {
    expect(classifySkipOccurrence('it.todo("not written yet")')).toEqual({ kind: "hard", label: ".todo" });
    expect(classifySkipOccurrence('describe.todo("later")')).toEqual({ kind: "hard", label: ".todo" });
  });

  it("classifies xdescribe/xit/xtest as hard", () => {
    expect(classifySkipOccurrence('xit("disabled", () => {})')).toEqual({ kind: "hard", label: "x-prefixed" });
    expect(classifySkipOccurrence('xdescribe("disabled suite", () => {')).toEqual({
      kind: "hard",
      label: "x-prefixed",
    });
  });

  it("does not flag an unrelated .skip( call, e.g. an RxJS-style operator on a plain identifier", () => {
    // `.skip(` alone with none of describe/it/test/skipIf/xdescribe/xit/xtest
    // in front of it must not match — this guard only governs test-framework
    // skips, not arbitrary library methods that happen to share the name.
    expect(classifySkipOccurrence("results.skip(5).take(3)")).toEqual(null);
  });

  it("returns null for a line with no skip-shaped call", () => {
    expect(classifySkipOccurrence('it("runs normally", () => {})')).toEqual(null);
  });
});

describe("flaky-skip-guard: extractTitle()", () => {
  it("pulls the quoted title out of the same line", () => {
    expect(extractTitle(['describe.skipIf(!reachable)("cdp repo — real Postgres", () => {'])).toBe(
      "cdp repo — real Postgres",
    );
  });

  it("looks ahead across lines when the title is not on the match line (multi-line call)", () => {
    expect(
      extractTitle([
        "describe.skipIf(",
        "  !reachable,",
        ")(",
        '  "rel-032 cast-vote tenant filter — real Postgres",',
      ]),
    ).toBe("rel-032 cast-vote tenant filter — real Postgres");
  });

  it("returns null when no quoted string of at least 6 chars is found", () => {
    expect(extractTitle(["it.skip(", "  async () => {"])).toBe(null);
  });
});

describe("flaky-skip-guard: hasSecondArgument()", () => {
  it("detects a comma indicating a second (message) argument was passed", () => {
    expect(hasSecondArgument(['test.skip(stillMissing, "reason text here");'])).toBe(true);
  });

  it("returns false for a single-argument test.skip(condition) with no message", () => {
    expect(hasSecondArgument(["test.skip(stillMissing);", "// next test starts here with no message arg"])).toBe(
      false,
    );
  });
});

describe("flaky-skip-guard: parseGovernanceTag() + evaluateGovernance()", () => {
  const TODAY = "2026-09-14";

  it("parses a reason with no expiry", () => {
    const tag = parseGovernanceTag("  // FLAKY-SKIP: payroll-service route, not hrms-service");
    expect(tag.reason).toBe("payroll-service route, not hrms-service");
    expect(tag.expires).toBe(null);
    expect(evaluateGovernance(tag, TODAY)).toEqual({ status: "ok" });
  });

  it("parses a reason with a future expiry as ok", () => {
    const tag = parseGovernanceTag("// FLAKY-SKIP: requires real Postgres (expires: 2026-12-13)");
    expect(tag.expires).toBe("2026-12-13");
    expect(evaluateGovernance(tag, TODAY)).toEqual({ status: "ok" });
  });

  it("treats a past expiry as expired, even with a real reason", () => {
    const tag = parseGovernanceTag("// FLAKY-SKIP: requires real Postgres (expires: 2026-01-01)");
    expect(evaluateGovernance(tag, TODAY)).toEqual({ status: "expired", expires: "2026-01-01" });
  });

  it("returns status 'missing' when there is no tag at all", () => {
    expect(evaluateGovernance(parseGovernanceTag("const x = 1;"), TODAY)).toEqual({ status: "missing" });
    expect(evaluateGovernance(parseGovernanceTag(undefined), TODAY)).toEqual({ status: "missing" });
  });

  it("returns status 'empty' when the tag has neither a real reason nor an expiry", () => {
    const tag = parseGovernanceTag("// FLAKY-SKIP: tbd");
    expect(evaluateGovernance(tag, TODAY)).toEqual({ status: "empty" });
  });

  it("an expiry alone (very short reason text) still counts as governed", () => {
    const tag = parseGovernanceTag("// FLAKY-SKIP: (expires: 2026-12-13)");
    expect(evaluateGovernance(tag, TODAY)).toEqual({ status: "ok" });
  });

  it("matches a trailing same-line comment form too", () => {
    const tag = parseGovernanceTag(
      '  it.skip("x", fn); // FLAKY-SKIP: legacy, superseded (expires: 2026-12-13)',
    );
    expect(tag.reason).toBe("legacy, superseded");
    expect(evaluateGovernance(tag, TODAY)).toEqual({ status: "ok" });
  });
});

describe("flaky-skip-guard: REL-040 end-to-end governance composition (regression)", () => {
  // scanRepo() itself isn't exported (it walks the real filesystem — see the
  // file header comment), so this mirrors its per-line decision composition
  // exactly against in-memory fixtures, the same way scanRepo() combines
  // these exported pure functions, to prove the fix holds at the level that
  // actually matters: the final governance verdict, not just classification
  // in isolation.
  const TODAY = "2026-09-14";

  function classifyAndGovern(lines, todayISO = TODAY) {
    const results = [];
    for (let i = 0; i < lines.length; i++) {
      const window = lines.slice(i, Math.min(i + 4, lines.length));
      const match = classifySkipOccurrence(lines[i], window);
      if (!match) continue;
      let governance;
      if (match.kind === "runtime-conditional" && hasSecondArgument(window)) {
        governance = { status: "self-documented" };
      } else {
        const sameLineTag = parseGovernanceTag(lines[i]);
        const prevLineTag = sameLineTag ? null : parseGovernanceTag(lines[i - 1]);
        governance = evaluateGovernance(sameLineTag ?? prevLineTag, todayISO);
      }
      results.push({ line: i + 1, kind: match.kind, governance });
    }
    return results;
  }

  it("flags a multi-line-formatted it.skip(\"name\", fn) with NO FLAKY-SKIP comment as missing governance " +
    "(previously silently accepted as self-documented via the runtime-conditional misclassification)", () => {
    const source = [
      'describe("some suite", () => {',
      "  it.skip(",
      '    "some flaky test",',
      "    () => {",
      "      expect(true).toBe(true);",
      "    },",
      "  );",
      "});",
    ];
    const results = classifyAndGovern(source);
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ line: 2, kind: "hard", governance: { status: "missing" } });
  });

  it("a multi-line-formatted it.skip(\"name\", fn) WITH a FLAKY-SKIP comment on the line above is governed (ok)", () => {
    const source = [
      "  // FLAKY-SKIP: flaky against seeded data (expires: 2026-12-31)",
      "  it.skip(",
      '    "some flaky test",',
      "    () => {},",
      "  );",
    ];
    const results = classifyAndGovern(source);
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ line: 2, kind: "hard", governance: { status: "ok" } });
  });

  it("a genuine multi-line Playwright test.skip(condition, msg) is still self-documented with no comment needed", () => {
    const source = ["  test.skip(", "    stillMissing,", '    "reason text here"', "  );"];
    const results = classifyAndGovern(source);
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ line: 1, kind: "runtime-conditional", governance: { status: "self-documented" } });
  });
});

describe("flaky-skip-guard: CI-GATED gate-aware governance", () => {
  const base = {
    ciJobEnv: new Set(["COURT_E2E", "PGHOST", "PGPORT", "BULK_SCAN_TEST_SUPERUSER_URL"]),
    // BULK_SCAN_TEST_SUPERUSER_URL is deliberately absent: set in ci.yml but dropped by turbo strict env.
    turboPassThrough: new Set(["COURT_E2E", "PGHOST", "PGPORT", "CI"]),
    configProvides: new Set(["DATABASE_URL"]),
  };
  const gate = (probe = false, coalesce = false, ...vars: string[]) => ({ vars: new Set(vars), probe, impure: false, coalesce });
  const ctx = (...vars: string[]) => ({ ...base, gate: gate(false, false, ...vars) });

  it("parses leading gate vars and the reason", () => {
    expect(parseCiGatedTag("// CI-GATED: PGHOST, PGPORT — probe of the CI Postgres")).toEqual({
      vars: ["PGHOST", "PGPORT"],
      reason: "probe of the CI Postgres",
      raw: "PGHOST, PGPORT — probe of the CI Postgres",
    });
    expect(parseCiGatedTag("describe.skipIf(!x)(")).toBeNull();
  });

  it("accepts a gate provisioned in ci.yml AND passed through turbo", () => {
    expect(evaluateCiGated(parseCiGatedTag("// CI-GATED: COURT_E2E — runs in the Tests job"), ctx("COURT_E2E"))).toEqual({
      status: "ci-gated",
    });
  });

  it("accepts a gate injected by the package vitest.config (REL-035)", () => {
    expect(
      evaluateCiGated(parseCiGatedTag("// CI-GATED: DATABASE_URL — vitest config provides it"), ctx("DATABASE_URL")),
    ).toEqual({ status: "ci-gated" });
  });

  it("REJECTS a var set in ci.yml but missing from turbo passThroughEnv (the silent-skip hole)", () => {
    const r = evaluateCiGated(
      parseCiGatedTag("// CI-GATED: BULK_SCAN_TEST_SUPERUSER_URL — claimed to run"),
      ctx("BULK_SCAN_TEST_SUPERUSER_URL"),
    );
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: ["BULK_SCAN_TEST_SUPERUSER_URL"] });
  });

  it("REJECTS a var provisioned nowhere, and a partially satisfied list", () => {
    expect(
      evaluateCiGated(parseCiGatedTag("// CI-GATED: RABBIT_URL — needs rabbit"), ctx("RABBIT_URL")).status,
    ).toBe("ci-gate-unsatisfied");
    expect(
      evaluateCiGated(parseCiGatedTag("// CI-GATED: COURT_E2E, RABBIT_URL — mixed satisfied and unsatisfied"), ctx("COURT_E2E", "RABBIT_URL")),
    ).toEqual({ status: "ci-gate-unsatisfied", missing: ["RABBIT_URL"] });
  });

  it("rejects an empty var list or missing reason, and a missing tag", () => {
    expect(evaluateCiGated(parseCiGatedTag("// CI-GATED: — no vars here at all"), ctx()).status).toBe("ci-gate-empty");
    expect(evaluateCiGated(parseCiGatedTag("// CI-GATED: COURT_E2E"), ctx("COURT_E2E")).status).toBe("ci-gate-no-reason");
    expect(evaluateCiGated(null, ctx()).status).toBe("missing");
  });

  it("SPOOF: rejects a provisioned var that the skipIf does not read (LocalStack gate tagged PGHOST/PGPORT)", () => {
    const lines = [
      'const localstackUp = await probeLocalstack(process.env.LOCALSTACK_ENDPOINT);',
      "// CI-GATED: PGHOST, PGPORT — borrowed from the Postgres service",
      'describe.skipIf(!localstackUp)("Payroll to GL live SQS", () => {',
    ];
    const g = extractSkipIfGate(lines, 2);
    expect(g.vars.has("LOCALSTACK_ENDPOINT")).toBe(true);
    expect(g.vars.has("PGHOST")).toBe(false);
    const r = evaluateCiGated(parseCiGatedTag(lines[1]), { ...base, gate: g });
    expect(r.status).not.toBe("ci-gated");
  });

  it("SPOOF: rejects tagged vars not consumed by a deterministic gate", () => {
    const lines = [
      'const RUN = process.env.COURT_E2E === "1";',
      "// CI-GATED: PGHOST, PGPORT — borrowed",
      'describe.skipIf(!RUN)("x suite here", () => {',
    ];
    const g = extractSkipIfGate(lines, 2);
    expect([...g.vars]).toEqual(["COURT_E2E"]);
    expect(evaluateCiGated(parseCiGatedTag(lines[1]), { ...base, gate: g })).toEqual({
      status: "ci-gate-unsatisfied",
      missing: ["PGHOST", "PGPORT"],
      reason: "not-in-gate",
    });
  });

  it("rejects a runtime connectivity probe even when PGHOST/PGPORT are provisioned", () => {
    const lines = [
      "const reachable = await probeReachable();",
      "// CI-GATED: PGHOST, PGPORT — probe of CI postgres",
      'describe.skipIf(!reachable)("live pg", () => {',
    ];
    const g = extractSkipIfGate(lines, 2);
    expect(g.probe).toBe(true);
    expect(evaluateCiGated(parseCiGatedTag(lines[1]), { ...base, gate: g })).toEqual({ status: "ci-gate-probe" });
  });

  it("resolves env vars through a const chain and multi-line skipIf, and accepts a ?? gate with one tagged var", () => {
    const lines = [
      "const DB = process.env.DATABASE_URL ?? process.env.DB_URL;",
      "const RUN_DB = Boolean(DB);",
      "// CI-GATED: DATABASE_URL — vitest config provides it",
      "describe.skipIf(",
      "  !RUN_DB,",
      ')("chain", () => {',
    ];
    const g = extractSkipIfGate(lines, 3);
    expect([...g.vars].sort()).toEqual(["DATABASE_URL", "DB_URL"]);
    expect(g.coalesce).toBe(true);
    expect(evaluateCiGated(parseCiGatedTag(lines[2]), { ...base, gate: g }).status).toBe("ci-gated");
  });

  it("an AND-style gate must tag every var it reads", () => {
    const lines = [
      "const ok = Boolean(process.env.PGHOST && process.env.PGPORT);",
      "// CI-GATED: PGHOST — only one",
      'it.skipIf(!ok)("both needed", () => {});',
    ];
    const g = extractSkipIfGate(lines, 2);
    expect(evaluateCiGated(parseCiGatedTag(lines[1]), { ...base, gate: g })).toEqual({
      status: "ci-gate-unsatisfied",
      missing: ["PGPORT"],
      reason: "gate-var-untagged",
    });
  });

  it("`||` is ALL-of: skipIf(!PGHOST || !NEVER_SET_X) tagged only PGHOST is rejected", () => {
    const lines = [
      "// CI-GATED: PGHOST — only the satisfiable arm",
      'describe.skipIf(!process.env.PGHOST || !process.env.NEVER_SET_X)("two arms", () => {',
    ];
    const g = extractSkipIfGate(lines, 1);
    expect(g.coalesce).toBe(false);
    expect(evaluateCiGated(parseCiGatedTag(lines[0]), { ...base, gate: g })).toEqual({
      status: "ci-gate-unsatisfied",
      missing: ["NEVER_SET_X"],
      reason: "gate-var-untagged",
    });
    // tagging both is still rejected: NEVER_SET_X is not provisioned
    const both = [
      "// CI-GATED: PGHOST, NEVER_SET_X — both arms",
      lines[1],
    ];
    expect(evaluateCiGated(parseCiGatedTag(both[0]), { ...base, gate: extractSkipIfGate(both, 1) }).status).toBe(
      "ci-gate-unsatisfied",
    );
  });

  it("`||` with an arbitrary sync call as the second arm is rejected (non-env operand)", () => {
    const lines = [
      "// CI-GATED: PGHOST — only the env arm",
      'describe.skipIf(!process.env.PGHOST || !fsNever())("call arm", () => {',
    ];
    const g = extractSkipIfGate(lines, 1);
    expect(g.impure).toBe(true);
    expect(evaluateCiGated(parseCiGatedTag(lines[0]), { ...base, gate: g })).toEqual({
      status: "ci-gate-unsatisfied",
      missing: [],
      reason: "non-env-operand",
    });
  });

  it("an unresolvable identifier operand alongside an env read is rejected", () => {
    const lines = ["// CI-GATED: PGHOST — plus an import", 'it.skipIf(!process.env.PGHOST || importedFlag)("x y z", () => {});'];
    expect(extractSkipIfGate(lines, 1).impure).toBe(true);
  });

  it("const chains: 4 hops resolve; a 5-hop chain is rejected, not partially accepted", () => {
    const four = [
      "const c4 = process.env.COURT_E2E;",
      "const c3 = c4;",
      "const c2 = c3;",
      "const c1 = c2;",
      "// CI-GATED: COURT_E2E — four hops",
      'describe.skipIf(!c1)("four", () => {});',
    ];
    const g4 = extractSkipIfGate(four, 5);
    expect(g4.impure).toBe(false);
    expect(evaluateCiGated(parseCiGatedTag(four[4]), { ...base, gate: g4 }).status).toBe("ci-gated");
    const five = [
      "const c5 = process.env.COURT_E2E;",
      "const c4 = c5;",
      "const c3 = c4;",
      "const c2 = c3;",
      "const c1 = c2;",
      "// CI-GATED: COURT_E2E — five hops",
      'describe.skipIf(!c1)("five", () => {});',
    ];
    const g5 = extractSkipIfGate(five, 6);
    expect(g5.impure).toBe(true);
    expect(evaluateCiGated(parseCiGatedTag(five[5]), { ...base, gate: g5 }).status).toBe("ci-gate-unsatisfied");
  });

  it("parseJobEnvKeys reads only the target job's env block", () => {
    const yml = [
      "jobs:",
      "  test:",
      "    name: Tests",
      "    env:",
      "      PGHOST: localhost",
      "      COURT_E2E: '1'",
      "    steps:",
      "      - run: x",
      "        env:",
      "          NOT_JOB_LEVEL: y",
      "  other:",
      "    env:",
      "      OTHER_ONLY: z",
    ].join("\n");
    expect([...parseJobEnvKeys(yml, "test")].sort()).toEqual(["COURT_E2E", "PGHOST"]);
    expect([...parseJobEnvKeys(yml, "missing")]).toEqual([]);
  });
});
