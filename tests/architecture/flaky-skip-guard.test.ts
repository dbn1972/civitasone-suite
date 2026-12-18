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
  parseJobEnvValues,
  vitestInjectedVars,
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

describe("flaky-skip-guard: CI-GATED gate-aware governance (positive grammar, evaluated under CI env)", () => {
  const base = {
    ciJobEnv: new Set(["COURT_E2E", "PGHOST", "PGPORT", "BULK_SCAN_TEST_SUPERUSER_URL"]),
    ciJobEnvValues: new Map([
      ["COURT_E2E", "1"],
      ["PGHOST", "localhost"],
      ["PGPORT", "5435"],
      ["BULK_SCAN_TEST_SUPERUSER_URL", "postgres://x"],
    ]),
    // BULK_SCAN_TEST_SUPERUSER_URL deliberately absent: set in ci.yml but dropped by turbo strict env.
    turboPassThrough: new Set(["COURT_E2E", "PGHOST", "PGPORT", "CI"]),
    configProvides: new Set(["DATABASE_URL"]),
  };
  /** tag line + the skipIf (and any const preamble) -> verdict. */
  const verdict = (tag: string, skipLines: string[], pre: string[] = []) => {
    const lines = [...pre, tag, ...skipLines];
    const g = extractSkipIfGate(lines, pre.length + 1);
    return { g, r: evaluateCiGated(parseCiGatedTag(tag), { ...base, gate: g }) };
  };

  it("parses leading gate vars and the reason", () => {
    expect(parseCiGatedTag("// CI-GATED: PGHOST, PGPORT — probe of the CI Postgres")).toEqual({
      vars: ["PGHOST", "PGPORT"],
      reason: "probe of the CI Postgres",
      raw: "PGHOST, PGPORT — probe of the CI Postgres",
    });
    expect(parseCiGatedTag("describe.skipIf(!x)(")).toBeNull();
  });

  it("accepts negated presence provisioned in ci.yml AND turbo", () => {
    expect(verdict("// CI-GATED: PGHOST — runs in the Tests job", ['describe.skipIf(!process.env.PGHOST)("a b c", () => {});']).r).toEqual({ status: "ci-gated" });
  });

  it("accepts the COURT_E2E shape: const RUN = env === literal matching ci.yml, skipIf(!RUN)", () => {
    const { r } = verdict(
      "// CI-GATED: COURT_E2E — runs in the Tests job",
      ['describe.skipIf(!RUN)("court", () => {});'],
      ['const RUN = process.env.COURT_E2E === "1";'],
    );
    expect(r).toEqual({ status: "ci-gated" });
  });

  it("rejects the COURT shape if the literal does not match ci.yml", () => {
    const { r } = verdict(
      "// CI-GATED: COURT_E2E — runs in the Tests job",
      ['describe.skipIf(!RUN)("court", () => {});'],
      ['const RUN = process.env.COURT_E2E === "2";'],
    );
    expect(r.status).toBe("ci-gate-unsatisfied");
  });

  it("accepts a gate injected by the package vitest.config (REL-035, value unknown but present)", () => {
    expect(verdict("// CI-GATED: DATABASE_URL — vitest config provides it", ['describe.skipIf(!process.env.DATABASE_URL)("a b c", () => {});']).r).toEqual({ status: "ci-gated" });
  });

  it("REJECTS a var set in ci.yml but missing from turbo passThroughEnv (the silent-skip hole)", () => {
    const r = verdict("// CI-GATED: BULK_SCAN_TEST_SUPERUSER_URL — claimed to run", [
      'describe.skipIf(!process.env.BULK_SCAN_TEST_SUPERUSER_URL)("a b c", () => {});',
    ]).r;
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: ["BULK_SCAN_TEST_SUPERUSER_URL"] });
  });

  it("REJECTS a var provisioned nowhere, and a partially satisfied list", () => {
    expect(verdict("// CI-GATED: RABBIT_URL — needs rabbit", ['describe.skipIf(!process.env.RABBIT_URL)("a b c", () => {});']).r.status).toBe(
      "ci-gate-unsatisfied",
    );
    expect(
      verdict("// CI-GATED: COURT_E2E, RABBIT_URL — mixed satisfied and unsatisfied", [
        'describe.skipIf(!process.env.COURT_E2E || !process.env.RABBIT_URL)("a b c", () => {});',
      ]).r,
    ).toEqual({ status: "ci-gate-unsatisfied", missing: ["RABBIT_URL"] });
  });

  it("rejects an empty var list or missing reason, and a missing tag", () => {
    expect(evaluateCiGated(parseCiGatedTag("// CI-GATED: — no vars here at all"), { ...base, gate: undefined as never }).status).toBe("ci-gate-empty");
    expect(evaluateCiGated(parseCiGatedTag("// CI-GATED: COURT_E2E"), { ...base, gate: undefined as never }).status).toBe("ci-gate-no-reason");
    expect(evaluateCiGated(null, { ...base, gate: undefined as never }).status).toBe("missing");
  });

  it("SPOOF: rejects a provisioned var that the skipIf does not read (LocalStack gate tagged PGHOST/PGPORT)", () => {
    const { g, r } = verdict(
      "// CI-GATED: PGHOST, PGPORT — borrowed from the Postgres service",
      ['describe.skipIf(!localstackUp)("Payroll to GL live SQS", () => {});'],
      ["const localstackUp = await probeLocalstack(process.env.LOCALSTACK_ENDPOINT);"],
    );
    expect(g.vars.has("PGHOST")).toBe(false);
    expect(r.status).not.toBe("ci-gated");
  });

  it("SPOOF: tagged vars not read by the gate", () => {
    const { r } = verdict(
      "// CI-GATED: PGHOST, PGPORT — borrowed",
      ['describe.skipIf(!RUN)("x suite here", () => {});'],
      ['const RUN = process.env.COURT_E2E === "1";'],
    );
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: ["PGHOST", "PGPORT"], reason: "not-in-gate" });
  });

  it("rejects a runtime connectivity probe even when PGHOST/PGPORT are provisioned", () => {
    const { g, r } = verdict(
      "// CI-GATED: PGHOST, PGPORT — probe of CI postgres",
      ['describe.skipIf(!reachable)("live pg", () => {});'],
      ["const reachable = await probeReachable();"],
    );
    expect(g.probe).toBe(true);
    expect(r).toEqual({ status: "ci-gate-probe" });
  });

  it("resolves env vars through a const chain and a multi-line skipIf, ?? gate needs one tagged var", () => {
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
    expect(evaluateCiGated(parseCiGatedTag(lines[2]), { ...base, gate: g }).status).toBe("ci-gated");
  });

  it("an AND-style gate whose second var is not provisioned is indeterminate even if the first is tagged", () => {
    const { r } = verdict(
      "// CI-GATED: PGHOST — only one",
      ['it.skipIf(!ok)("both needed", () => {});'],
      ["const ok = Boolean(process.env.PGHOST && process.env.NEVER_SET_Y);"],
    );
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: [], reason: "gate-indeterminate" });
  });

  it("`||` is ALL-of: !PGHOST || !NEVER_SET_X is rejected whether tagged one or both", () => {
    const skip = ['describe.skipIf(!process.env.PGHOST || !process.env.NEVER_SET_X)("two arms", () => {});'];
    expect(verdict("// CI-GATED: PGHOST — only the satisfiable arm", skip).r).toEqual({
      status: "ci-gate-unsatisfied",
      missing: [],
      reason: "gate-indeterminate",
    });
    expect(verdict("// CI-GATED: PGHOST, NEVER_SET_X — both arms", skip).r.status).toBe("ci-gate-unsatisfied");
  });

  it("`||` with a sync-call second arm is rejected (non-env operand)", () => {
    const { g, r } = verdict("// CI-GATED: PGHOST — only the env arm", [
      'describe.skipIf(!process.env.PGHOST || !fsNever())("call arm", () => {});',
    ]);
    expect(g.impure).toBe(true);
    expect(r.status).toBe("ci-gate-unsatisfied");
    expect((r as { reason?: string }).reason).toMatch(/^non-env-operand/);
  });

  it("an unresolvable identifier operand alongside an env read is rejected", () => {
    expect(verdict("// CI-GATED: PGHOST — plus an import", ['it.skipIf(!process.env.PGHOST || importedFlag)("x y z", () => {});']).g.impure).toBe(true);
  });

  it("POLARITY: skipIf(process.env.PGHOST) (skips when set) is rejected", () => {
    const { r } = verdict("// CI-GATED: PGHOST — positive polarity", ['describe.skipIf(process.env.PGHOST)("a b c", () => {});']);
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: [], reason: "gate-skips-under-ci-env" });
  });

  it("COMPARISON: skipIf(process.env.PGHOST !== \"never\") is rejected", () => {
    const { r } = verdict("// CI-GATED: PGHOST — comparison", ['describe.skipIf(process.env.PGHOST !== "never")("a b c", () => {});']);
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: [], reason: "gate-skips-under-ci-env" });
  });

  it("COMPARISON against a value the guard cannot know (vitest-injected var) is indeterminate and rejected", () => {
    const { r } = verdict("// CI-GATED: DATABASE_URL — comparison", ['describe.skipIf(process.env.DATABASE_URL === "x")("a b c", () => {});']);
    expect(r.status).toBe("ci-gate-unsatisfied");
  });

  it("AMBIENT: the runner always sets GITHUB_ACTIONS=true — (GITHUB_ACTIONS ?? PGHOST) === \"true\" is indeterminate, rejected", () => {
    const { r } = verdict("// CI-GATED: PGHOST — ambient var in a ?? arm", [
      'describe.skipIf((process.env.GITHUB_ACTIONS ?? process.env.PGHOST) === "true")("a b c", () => {});',
    ]);
    expect(r).toEqual({ status: "ci-gate-unsatisfied", missing: [], reason: "gate-indeterminate" });
  });

  it("AMBIENT: ambient CI var in a comparison, and as a ?? first arm, is indeterminate", () => {
    expect(
      verdict("// CI-GATED: PGHOST — ambient comparison", ['describe.skipIf(process.env.CI === "true" || !process.env.PGHOST)("a b c", () => {});']).r.reason,
    ).toBe("gate-indeterminate");
    expect(
      verdict("// CI-GATED: PGHOST — ambient arm", ['describe.skipIf(!(process.env.CI ?? process.env.PGHOST))("a b c", () => {});']).r.reason,
    ).toBe("gate-indeterminate");
  });

  it("a legit !(DATABASE_URL ?? DB_URL) with DATABASE_URL known-present is accepted (no over-reject)", () => {
    const { r } = verdict("// CI-GATED: DATABASE_URL — vitest provides it", [
      'describe.skipIf(!(process.env.DATABASE_URL ?? process.env.DB_URL))("a b c", () => {});',
    ]);
    expect(r).toEqual({ status: "ci-gated" });
  });

  it("vitestInjectedVars: only a real env-block key counts; a comment/string mention does not", () => {
    const real = `export default { test: { env: { DATABASE_URL: process.env.CI === "true" ? "postgres://x" : (() => { throw new Error("no"); })(), NODE_ENV: "test" } } };`;
    expect([...vitestInjectedVars(real)]).toEqual(["DATABASE_URL"]);
    const mention = `// DATABASE_URL is set when CI === "true" (process.env.CI)\\nexport default { test: { env: { NODE_ENV: "test" } } }; const note = "DB_URL";`;
    expect([...vitestInjectedVars(mention)]).toEqual([]);
    const nonInjecting = `export default { test: { env: { OTHER: process.env.CI } } }; /* DB_URL: process.env.CI */`;
    expect([...vitestInjectedVars(nonInjecting)]).toEqual([]);
    const throwOnly = `export default { test: { env: { DB_URL: process.env.X ?? (() => { throw new Error("x"); })() } } };`;
    expect([...vitestInjectedVars(throwOnly)]).toEqual([]);
  });

  it("unsupported operators (<, ternary, optional chaining) fail the parse", () => {
    for (const expr of ["process.env.PGPORT < 1", "process.env.PGHOST ? true : false", "process.env.PGHOST?.length"]) {
      expect(verdict("// CI-GATED: PGHOST, PGPORT — odd operators", [`describe.skipIf(${expr})("a b c", () => {});`]).g.impure).toBe(true);
    }
  });

  it("const chains: 4 hops resolve; a 5-hop chain is rejected, not partially accepted", () => {
    const four = verdict(
      "// CI-GATED: COURT_E2E — four hops",
      ['describe.skipIf(!c1)("four", () => {});'],
      ['const c4 = process.env.COURT_E2E === "1";', "const c3 = c4;", "const c2 = c3;", "const c1 = c2;"],
    );
    expect(four.g.impure).toBe(false);
    expect(four.r.status).toBe("ci-gated");
    const five = verdict(
      "// CI-GATED: COURT_E2E — five hops",
      ['describe.skipIf(!c1)("five", () => {});'],
      ['const c5 = process.env.COURT_E2E === "1";', "const c4 = c5;", "const c3 = c4;", "const c2 = c3;", "const c1 = c2;"],
    );
    expect(five.g.impure).toBe(true);
    expect(five.r.status).toBe("ci-gate-unsatisfied");
  });

  it("parseJobEnvKeys / parseJobEnvValues read only the target job's env block", () => {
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
    expect(parseJobEnvValues(yml, "test").get("COURT_E2E")).toBe("1");
    expect(parseJobEnvValues(yml, "test").get("PGHOST")).toBe("localhost");
  });
});
