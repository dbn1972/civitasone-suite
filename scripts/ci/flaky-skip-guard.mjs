#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// flaky-skip-guard.mjs — REL-014: the flaky-test policy has no enforcement.
//
// THE GAP THIS CLOSES
// --------------------
// Before this guard, a test could be hard-skipped (`it.skip`/`describe.skip`/
// `.todo`/`xdescribe`/`xit`/`xtest`) or conditionally skipped on an unset env
// var (`.skipIf(...)`) with zero tracking: no required reason, no ticket, no
// expiry, and no report anyone would actually see — the only trace was a
// single grey line buried in hundreds of pages of CI scrollback. A skip added
// to make a red build green could sit there indefinitely, silently, and
// nobody would know it was there without reading every test file by hand.
//
// WHAT THIS GUARD DOES
// ---------------------
//   (a) INVENTORY — walks the whole tree for skip-shaped calls and ratchets
//       the result against a committed baseline (scripts/ci/flaky-skip-
//       baseline.json), exactly like tenant-index-guard.mjs / schema-drift-
//       guard.mjs: fails on a NEW skip that was not added to the baseline via
//       --write-baseline (so it cannot land un-reviewed) and on a STALE
//       baseline entry (fixed/un-skipped but left listed). The baseline IS
//       the visible report — it is a normal, diffable file, not scrollback.
//       This job also writes the same report to $GITHUB_STEP_SUMMARY when
//       running in Actions, so it shows up on the PR/run page itself.
//   (b) GOVERNANCE — independent of baseline membership, every matched skip
//       must carry a `// FLAKY-SKIP: <reason> (expires: YYYY-MM-DD)` comment,
//       either trailing on the same line or alone on the line directly above.
//       `expires` is optional but a skip with an expired date is treated as
//       UNGOVERNED again — same "expiring allow-list" mechanic as
//       scripts/ci/cve-audit-gate.mjs's `expires` field: silence is not
//       permanent, by construction. A skip with neither a real reason nor an
//       expiry fails, per REL-014's brief.
//
//   (c) GATE-AWARE — a `.skipIf` whose gate is provably open in CI may carry
//       `// CI-GATED: VAR[, VAR] — why` instead of a FLAKY-SKIP expiry; the
//       guard verifies every VAR reaches the Tests job (see CI-GATED block).
//
// WHAT IS EXEMPT
// A Playwright-style *conditional* `test.skip(someRuntimeCondition, "msg")` —
// first argument is not a string literal, i.e. it is not naming a test, it is
// a runtime precondition — already carries its reason as that call's own
// second argument (Playwright surfaces it in every report), so it does not
// need a duplicate `FLAKY-SKIP` comment PROVIDED a second (message) argument
// is actually present. `test.skip(cond)` with no message argument gets no
// free pass and is governed like everything else. This is a real, permanent,
// by-design runtime guard clause (e.g. "skip if today's seeded data has no
// low-stock item to forecast against") — categorically different from a
// hidden broken/flaky test, so it is inventoried for visibility but not asked
// to carry a fabricated expiry.
//
// Usage:
//   node scripts/ci/flaky-skip-guard.mjs                 # check (CI mode)
//   node scripts/ci/flaky-skip-guard.mjs --write-baseline # regenerate baseline
// Exit: 0 clean, 1 on any violation (or if the scan found nothing at all).
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync, writeFileSync, readdirSync, existsSync, appendFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const BASELINE_FILE = join(REPO_ROOT, "scripts/ci/flaky-skip-baseline.json");

const EXCLUDE_DIRS = new Set(["node_modules", "dist", "build", ".turbo", "coverage", ".git", ".next", "out"]);
const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|jsx)$/;
// tests/architecture/ holds the CI guards' OWN fixture-based unit tests (this
// guard's included) — deterministic pure-function tests against in-memory
// strings, not application/integration suites the flaky-test policy is
// about. It is excluded by path rather than by directory NAME (unlike
// node_modules/dist/etc above) because "architecture" isn't inherently
// exclude-worthy elsewhere. Concretely: without this, THIS guard's own test
// fixtures — string literals like '"describe.skipIf(...)"' used to exercise
// classifySkipOccurrence() — get re-matched by the guard's real scan as if
// they were live skip calls, self-polluting the inventory.
const EXCLUDE_PATH_PREFIXES = ["tests/architecture/"];

// ── Pure logic (exported for tests/architecture/flaky-skip-guard.test.ts) ──

/** `.skipIf(` is unambiguous — always a vitest conditional-skip modifier. */
const SKIPIF_RE = /\.skipIf\(/;
/** `xdescribe(`/`xit(`/`xtest(` — always an unconditional hard skip. */
const X_PREFIXED_RE = /(^|[^A-Za-z0-9_])(xdescribe|xit|xtest)\(/;
/** `.todo(` has no conditional form in vitest or Playwright — always hard. */
const TODO_RE = /\b(describe|it|test)\.todo\(/;
/** `.skip(` — ambiguous: `it.skip("name", fn)` (hard) vs Playwright's
 *  `test.skip(condition, "msg")` (runtime-conditional). Disambiguated by
 *  whether the character right after the paren opens a string literal. */
const SKIP_RE = /\b(describe|it|test)\.skip\(/;

/**
 * Classifies (at most) one skip-shaped occurrence on a single source line.
 * `windowLines` is the same short lookahead window callers already build for
 * extractTitle() below (the match line plus a few following lines) — needed
 * here too because a hard `it.skip("name", fn)` is sometimes formatted with
 * the name on a following line rather than trailing `.skip(` on the match
 * line itself:
 *   it.skip(
 *     "some flaky test",
 *     () => {...},
 *   );
 * Without looking past the match line, `after` (below) is empty and the call
 * falls through to "runtime-conditional" — which then rides the Playwright
 * self-documented exemption for free via hasSecondArgument()'s loose comma
 * check, silently requiring zero FLAKY-SKIP justification for a genuine hard
 * skip (REL-040). Defaults to a single-line window so existing single-
 * argument call sites/tests (which only care about the match line) are
 * unaffected.
 * Returns null when the line has none.
 */
export function classifySkipOccurrence(line, windowLines = [line]) {
  if (SKIPIF_RE.test(line)) return { kind: "env-gated", label: "skipIf" };
  if (X_PREFIXED_RE.test(line)) return { kind: "hard", label: "x-prefixed" };
  if (TODO_RE.test(line)) return { kind: "hard", label: ".todo" };
  const sm = SKIP_RE.exec(line);
  if (sm) {
    // Same lookahead trick as extractTitle(): join whatever trails the
    // `.skip(` token on the match line with any following window lines, then
    // trim — so a name/condition starting on the next line is seen as
    // immediately following the call, same as on the same line. When the
    // match line itself has real (non-whitespace) content after `.skip(`,
    // trimStart() never reaches past it, so this is a no-op for the common
    // single-line case.
    const tail = [line.slice(sm.index + sm[0].length), ...windowLines.slice(1)].join("\n");
    const after = tail.trimStart();
    const isNamedTest = /^["'`]/.test(after);
    return { kind: isNamedTest ? "hard" : "runtime-conditional", label: `${sm[1]}.skip` };
  }
  return null;
}

/** Best-effort human label for a baseline key: the first quoted string (>=6
 *  chars) in the match line plus a few lines of lookahead, which in practice
 *  is always the test/describe title (vitest) or the Playwright skip reason. */
export function extractTitle(windowLines) {
  const joined = windowLines.join("\n");
  const m = /["'`]([^"'`]{6,200})["'`]/.exec(joined);
  return m ? m[1] : null;
}

/** Cheap check for "was a second (message) argument actually passed" —
 *  just a comma appearing before the statement's closing paren, scanned
 *  across a short lookahead window. Good enough to stop a bare
 *  `test.skip(cond)` (no message) from riding the conditional exemption. */
export function hasSecondArgument(windowLines) {
  return /,/.test(windowLines.join("\n").slice(0, 400));
}

const TAG_RE = /\/\/\s*FLAKY-SKIP:\s*(.*)$/;
const EXPIRES_RE = /\bexpires:\s*(\d{4}-\d{2}-\d{2})\b/i;

/** Parses a `// FLAKY-SKIP: <reason> (expires: YYYY-MM-DD)` comment. */
export function parseGovernanceTag(line) {
  if (!line) return null;
  const m = TAG_RE.exec(line);
  if (!m) return null;
  const raw = m[1].trim();
  const expiresMatch = EXPIRES_RE.exec(raw);
  const expires = expiresMatch ? expiresMatch[1] : null;
  const reason = raw
    .replace(/\(?\s*expires:\s*\d{4}-\d{2}-\d{2}\s*\)?/i, "")
    .replace(/^[-—|,\s]+|[-—|,\s]+$/g, "")
    .trim();
  return { reason, expires, raw };
}

/**
 * Evaluates a parsed governance tag against today's date (YYYY-MM-DD, so
 * this is a plain lexicographic — and therefore chronological — compare).
 *   "missing" — no FLAKY-SKIP comment at all
 *   "empty"   — comment present but carries neither a reason nor an expiry
 *   "expired" — expiry date has passed; treated as ungoverned again
 *   "ok"      — governed
 */
export function evaluateGovernance(tag, todayISO) {
  if (!tag) return { status: "missing" };
  const hasReason = tag.reason.length >= 8;
  const hasExpiry = Boolean(tag.expires);
  if (!hasReason && !hasExpiry) return { status: "empty" };
  if (hasExpiry && tag.expires < todayISO) return { status: "expired", expires: tag.expires };
  return { status: "ok" };
}

// ── CI-GATED (gate-aware) governance ───────────────────────────────────────
//
// A `.skipIf(<gate>)` whose gate is OPEN in CI is not a skip in CI at all —
// the suite RUNS. Making such a suite carry a rolling `FLAKY-SKIP (expires:)`
// comment is both misleading (it implies a hidden skip) and churny (the date
// has to be refreshed forever). Instead the call site declares the gate:
//
//     // CI-GATED: COURT_E2E — <why this gate is open in CI>
//
// and the guard VERIFIES the claim instead of trusting it. Every listed gate
// variable must be provisioned for the `test:` job in ci.yml AND reach the
// test process (turbo's strict env mode drops anything not in the `test`
// task's passThroughEnv — BULK_SCAN_TEST_SUPERUSER_URL was set in ci.yml but
// never passed through, so its suite silently never ran), OR be injected by
// the package's own vitest.config (REL-035 DATABASE_URL/DB_URL). A gate that
// fails verification is a violation: the tag cannot be used to hide a skip.
// Genuinely never-run gates (LocalStack, RabbitMQ, Meilisearch, owner DSNs...)
// can't be verified and stay on FLAKY-SKIP + expiry as before. A gate that
// resolves through an `await`ed connectivity probe (`const reachable = await
// probe(); skipIf(!reachable)`) is NOT a deterministic gate — env vars being set
// does not prove the probe succeeds — so it can never be CI-GATED. The tagged
// vars must also be the ones the skipIf itself reads (extractSkipIfGate), so a
// tag cannot borrow an unrelated provisioned var to dodge expiry governance.
const CI_GATED_RE = /\/\/\s*CI-GATED:\s*(.*)$/;

/** Parses `// CI-GATED: VAR1, VAR2 — reason`. Vars are the leading UPPER_SNAKE tokens. */
export function parseCiGatedTag(line) {
  if (!line) return null;
  const m = CI_GATED_RE.exec(line);
  if (!m) return null;
  const raw = m[1].trim();
  const vars = [];
  const rest = raw.replace(/^(?:[A-Z][A-Z0-9_]*\s*,?\s*)+/, (lead) => {
    for (const v of lead.split(/[\s,]+/).filter(Boolean)) vars.push(v);
    return "";
  });
  const reason = rest.replace(/^[-—|:,\s]+/, "").trim();
  return { vars, reason, raw };
}

/** Max const hops followed from the skipIf expression. A chain needing more is rejected. */
const MAX_CONST_HOPS = 4;

/** `process.env.X` / `process.env["X"]` names referenced in a source snippet. */
function envRefs(src) {
  const out = [];
  for (const m of src.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) out.push(m[1]);
  for (const m of src.matchAll(/process\.env\[\s*["'`]([^"'`]+)["'`]\s*\]/g)) out.push(m[1]);
  return out;
}

/** Text of the first balanced `(...)` argument list starting at `src[openIdx] === "("`. */
function balancedArgs(src, openIdx) {
  let depth = 0;
  for (let k = openIdx; k < src.length; k++) {
    if (src[k] === "(") depth++;
    else if (src[k] === ")" && --depth === 0) return src.slice(openIdx + 1, k);
  }
  return src.slice(openIdx + 1);
}

/** Initializer text of `const|let|var NAME = <init>;` in the file, or null. */
function findInitializer(fileText, name) {
  const m = new RegExp(`\\b(?:const|let|var)\\s+${name}\\b(?:\\s*:[^=]+)?\\s*=\\s*`).exec(fileText);
  if (!m) return null;
  let depth = 0;
  const from = m.index + m[0].length;
  for (let k = from; k < Math.min(fileText.length, from + 800); k++) {
    const c = fileText[k];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === ";" && depth <= 0) return fileText.slice(from, k);
  }
  return fileText.slice(from, from + 800);
}

// ── Positive grammar for a CI-GATED skipIf condition ────────────────────────
//
// Instead of blocklisting attacks, the gate expression is PARSED into a tiny
// AST and EVALUATED under the CI env. Accepted grammar (after resolving local
// consts, <= MAX_CONST_HOPS hops):
//     expr    := or
//     or      := and (("||" | "??") and)*
//     and     := eq ("&&" eq)*
//     eq      := unary (("===" | "!==" | "==" | "!=") unary)?
//     unary   := "!" unary | primary
//     primary := process.env.X | process.env["X"] | "string" | true | false
//              | undefined | null | Boolean "(" expr ")" | "(" expr ")" | CONST
// Everything else — calls other than Boolean, imports/unresolved identifiers,
// `<`/`>`, ternaries, optional chaining, deeper chains — fails the parse and the
// tag is rejected (fail closed). The guard then evaluates the expression with
// env values from ci.yml's test job (only for vars that also pass through turbo)
// and vitest-config-injected vars (present, value unknown). The suite is proven
// to RUN only if the expression is definitely falsy (skipIf == false), so
// polarity (`skipIf(process.env.X)`), comparisons that don't hold
// (`!== "never"`), unset vars and `||` arms that can't be satisfied all fail by
// construction. Any comparison against a value the guard does not know is
// indeterminate and also rejected.
// Three-valued domain: concrete JS values, PRESENT (truthy, non-nullish, value unknown —
// a vitest-config-injected var) and UNK (nothing known: ambient runner/OS vars and any var
// not proven provisioned). Evaluation is Kleene-style over this domain.
const PRESENT = Symbol("present-but-unknown-value");
const UNK = Symbol("unknown");
const TOKEN_RE =
  /\s*(process\.env\.[A-Za-z_]\w*|process\.env\[\s*(?:"[^"]*"|'[^']*')\s*\]|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|===|!==|==|!=|\?\?|&&|\|\||!|\(|\)|[A-Za-z_$][\w$]*|\S)/y;

function tokenize(src) {
  const out = [];
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < src.length) {
    const m = TOKEN_RE.exec(src);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
}

class GateReject extends Error {}

function parseGateExpr(src, fileText, state, depth) {
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const eat = (t) => {
    if (toks[pos] !== t) throw new GateReject(`expected ${t}`);
    pos++;
  };
  const or = () => {
    let l = and();
    while (peek() === "||" || peek() === "??") {
      const op = toks[pos++];
      state[op === "||" ? "logical" : "coalesce"] = true;
      l = { t: "bin", op, a: l, b: and() };
    }
    return l;
  };
  const and = () => {
    let l = eq();
    while (peek() === "&&") {
      pos++;
      state.logical = true;
      l = { t: "bin", op: "&&", a: l, b: eq() };
    }
    return l;
  };
  const eq = () => {
    const l = unary();
    if (["===", "!==", "==", "!="].includes(peek())) {
      const op = toks[pos++];
      return { t: "cmp", op, a: l, b: unary() };
    }
    return l;
  };
  const unary = () => {
    if (peek() === "!") {
      pos++;
      return { t: "not", a: unary() };
    }
    return primary();
  };
  const primary = () => {
    const tok = toks[pos++];
    if (tok === undefined) throw new GateReject("unexpected end");
    if (tok === "(") {
      const e = or();
      eat(")");
      return e;
    }
    let m = /^process\.env\.(\w+)$/.exec(tok) ?? /^process\.env\[\s*["']([^"']+)["']\s*\]$/.exec(tok);
    if (m) {
      state.vars.add(m[1]);
      return { t: "env", name: m[1] };
    }
    if (/^["']/.test(tok)) return { t: "lit", v: tok.slice(1, -1) };
    if (tok === "true") return { t: "lit", v: true };
    if (tok === "false") return { t: "lit", v: false };
    if (tok === "undefined") return { t: "lit", v: undefined };
    if (tok === "null") return { t: "lit", v: null };
    if (tok === "await") {
      state.probe = true;
      throw new GateReject("await");
    }
    if (/^[A-Za-z_$][\w$]*$/.test(tok)) {
      if (tok === "Boolean" && peek() === "(") {
        pos++;
        const e = or();
        eat(")");
        return { t: "bool", a: e };
      }
      if (peek() === "(") throw new GateReject(`call to ${tok}()`);
      if (depth >= MAX_CONST_HOPS) throw new GateReject(`const chain deeper than ${MAX_CONST_HOPS} hops at ${tok}`);
      const init = findInitializer(fileText, tok);
      if (init == null) throw new GateReject(`unresolved identifier ${tok}`);
      if (/\bawait\b/.test(init)) state.probe = true;
      return parseGateExpr(init, fileText, state, depth + 1);
    }
    throw new GateReject(`unsupported token ${tok}`);
  };
  const ast = or();
  if (pos < toks.length) throw new GateReject(`unsupported token ${toks[pos]}`);
  return ast;
}

/** Three-valued truthiness: true | false | UNK. */
const truthy = (v) => {
  if (v === UNK) return UNK;
  if (v === PRESENT) return true;
  return !(v === undefined || v === null || v === false || v === "");
};

function evalGate(n, envVal) {
  switch (n.t) {
    case "lit":
      return n.v;
    case "env":
      return envVal(n.name);
    case "not": {
      const t = truthy(evalGate(n.a, envVal));
      return t === UNK ? UNK : !t;
    }
    case "bool": {
      const t = truthy(evalGate(n.a, envVal));
      return t === UNK ? UNK : t;
    }
    case "cmp": {
      const a = evalGate(n.a, envVal);
      const b = evalGate(n.b, envVal);
      const nullish = (x) => x === undefined || x === null;
      let eqv;
      if (a === UNK || b === UNK) return UNK;
      if (a === PRESENT || b === PRESENT) {
        // a present-but-unknown value is non-nullish: only a nullish comparand is decidable
        if (a === PRESENT && b === PRESENT) return UNK;
        const other = a === PRESENT ? b : a;
        if (!nullish(other)) return UNK;
        eqv = n.op === "==" || n.op === "!=" ? false : false;
      } else {
        eqv = n.op === "===" || n.op === "!==" ? a === b : a == b; // eslint-disable-line eqeqeq
      }
      return n.op.startsWith("!") ? !eqv : eqv;
    }
    case "bin": {
      const a = evalGate(n.a, envVal);
      const b = evalGate(n.b, envVal);
      if (n.op === "??") {
        if (a === UNK) return UNK;
        return a === undefined || a === null ? b : a; // PRESENT is non-nullish
      }
      const ta = truthy(a);
      if (n.op === "||") {
        if (ta === true) return a;
        if (ta === false) return b;
        return truthy(b) === true ? PRESENT : UNK; // a unknown: a||b is truthy only if b is
      }
      // &&
      if (ta === true) return b;
      if (ta === false) return a;
      return truthy(b) === false ? false : UNK; // a unknown but b falsy => falsy either way
    }
    default:
      return UNK;
  }
}

/**
 * Parses the `.skipIf(<expr>)` at lines[i] into a gate:
 *   vars      every env var the gate reads (through local consts)
 *   probe     an `await`ed link in the chain (runtime connectivity probe)
 *   error     why the expression is outside the accepted grammar (or null)
 *   ast       the parsed expression (null on error)
 */
export function extractSkipIfGate(lines, i) {
  const fileText = lines.join("\n");
  const joined = lines.slice(i, Math.min(i + 4, lines.length)).join("\n");
  const idx = joined.indexOf(".skipIf");
  const state = { vars: new Set(), probe: false, logical: false, coalesce: false };
  let ast = null;
  let error = null;
  if (idx < 0) {
    error = "no skipIf";
  } else {
    const expr = balancedArgs(joined, joined.indexOf("(", idx)).replace(/,\s*$/, "");
    if (/\bawait\b/.test(expr)) state.probe = true;
    try {
      ast = parseGateExpr(expr, fileText, state, 0);
    } catch (e) {
      if (!(e instanceof GateReject)) throw e;
      error = e.message;
    }
  }
  return {
    vars: state.vars,
    probe: state.probe,
    error,
    ast,
    impure: error !== null,
  };
}

/**
 * Verifies a CI-GATED tag. Principle: accept ONLY if the guard can PROVE the
 * suite runs under CI env; anything unprovable is rejected (stays FLAKY-SKIP).
 * `ctx`:
 *   ciJobEnv / ciJobEnvValues  ci.yml `test:` job env keys / key -> literal value
 *   turboPassThrough           turbo.json test.passThroughEnv
 *   configProvides             vars the package vitest.config injects in its env block
 *   gate                       from extractSkipIfGate()
 * Each env var the gate reads is classified as KNOWN (in ci.yml test env AND
 * turbo passThroughEnv: the literal), PRESENT (vitest-injected: truthy, value
 * unknown) or UNK (everything else — ambient runner vars such as CI /
 * GITHUB_ACTIONS and anything unprovisioned; NEVER assumed unset). The gate is
 * evaluated three-valued and accepted only if DEFINITELY FALSE (do not skip).
 * Also required: no awaited probe, the gate parses under the grammar, every
 * tagged var is read by the gate and is provisioned.
 */
export function evaluateCiGated(tag, ctx) {
  if (!tag) return { status: "missing" };
  if (tag.vars.length === 0) return { status: "ci-gate-empty" };
  if (tag.reason.length < 8) return { status: "ci-gate-no-reason" };
  const gate = ctx.gate;
  if (!gate) return { status: "ci-gate-unsatisfied", missing: [], reason: "no-gate" };
  if (gate.probe) return { status: "ci-gate-probe" };
  if (gate.error) return { status: "ci-gate-unsatisfied", missing: [], reason: `non-env-operand: ${gate.error}` };
  const notInGate = tag.vars.filter((v) => !gate.vars.has(v));
  if (notInGate.length > 0) return { status: "ci-gate-unsatisfied", missing: notInGate, reason: "not-in-gate" };
  const provisioned = (v) => ctx.ciJobEnv.has(v) && ctx.turboPassThrough.has(v);
  const missing = tag.vars.filter((v) => !(provisioned(v) || ctx.configProvides.has(v)));
  if (missing.length > 0) return { status: "ci-gate-unsatisfied", missing };
  const envVal = (name) => {
    if (provisioned(name)) return ctx.ciJobEnvValues?.has(name) ? ctx.ciJobEnvValues.get(name) : UNK;
    if (ctx.configProvides.has(name)) return PRESENT;
    return UNK;
  };
  const skips = truthy(evalGate(gate.ast, envVal));
  if (skips !== false) {
    return {
      status: "ci-gate-unsatisfied",
      missing: [],
      reason: skips === UNK ? "gate-indeterminate" : "gate-skips-under-ci-env",
    };
  }
  return { status: "ci-gated" };
}

// ── File walking (exercised only by running the real guard, like the other
//    guards' own traversal logic — see test-ledger-poison-guard.mjs) ───────

function walk(dir, out) {
  // withFileTypes avoids a separate statSync per entry — some service seed/
  // dirs (e.g. services/location-service/seed/*) carry symlinks out to a
  // sibling checkout that is not guaranteed to exist in every worktree/CI
  // runner, and statSync on a broken link throws ENOENT. Dirent's own
  // isDirectory()/isFile() reflect the link's un-resolved type, so a broken
  // (or merely absent-here) symlink is just skipped rather than crashing the
  // whole scan.
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(dirent.name)) continue;
    const full = join(dir, dirent.name);
    if (dirent.isDirectory()) walk(full, out);
    else if (dirent.isFile() && TEST_FILE_RE.test(dirent.name)) out.push(full);
  }
}

/** Keys of the `env:` block of ci.yml job `jobName` (line-based, no YAML dep). */
export function parseJobEnvKeys(yml, jobName) {
  const lines = yml.split("\n");
  const start = lines.findIndex((l) => l === `  ${jobName}:`);
  if (start < 0) return new Set();
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const keys = new Set();
  let inEnv = false;
  for (let i = start + 1; i < end; i++) {
    const l = lines[i];
    if (/^    env:\s*$/.test(l)) {
      inEnv = true;
      continue;
    }
    if (inEnv) {
      if (/^    \S/.test(l)) {
        inEnv = false;
        continue;
      }
      const m = /^      ([A-Za-z_][A-Za-z0-9_]*):/.exec(l);
      if (m) keys.add(m[1]);
    }
  }
  return keys;
}

/** key -> literal value (quotes stripped) of the `env:` block of ci.yml job `jobName`. */
export function parseJobEnvValues(yml, jobName) {
  const lines = yml.split("\n");
  const start = lines.findIndex((l) => l === `  ${jobName}:`);
  const out = new Map();
  if (start < 0) return out;
  let inEnv = false;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(l)) break;
    if (/^    env:\s*$/.test(l)) {
      inEnv = true;
      continue;
    }
    if (inEnv) {
      if (/^    \S/.test(l)) {
        inEnv = false;
        continue;
      }
      const m = /^      ([A-Za-z_][A-Za-z0-9_]*):\s*(.*?)\s*$/.exec(l);
      if (m) {
        let v = m[2].replace(/\s+#.*$/, "");
        if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
        out.set(m[1], v.includes("${{") ? UNK : v);
      }
    }
  }
  return out;
}

const _vitestCache = new Map();

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

/** Text of every `env: { ... }` object literal in a (comment-stripped) config. */
function envBlocks(src) {
  const blocks = [];
  for (const m of src.matchAll(/\benv\s*:\s*\{/g)) {
    let depth = 0;
    const from = m.index + m[0].length - 1;
    for (let k = from; k < src.length; k++) {
      if (src[k] === "{") depth++;
      else if (src[k] === "}" && --depth === 0) {
        blocks.push(src.slice(from + 1, k));
        break;
      }
    }
  }
  return blocks;
}

/** Value text of key `name:` at the top level of an env block, or null. */
function envKeyValue(block, name) {
  const m = new RegExp(`(?:^|[\\s,{])${name}\\s*:\\s*`).exec(block);
  if (!m) return null;
  let depth = 0;
  const from = m.index + m[0].length;
  for (let k = from; k < block.length; k++) {
    const c = block[k];
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth <= 0) return block.slice(from, k);
    if (depth < 0) return block.slice(from, k);
  }
  return block.slice(from);
}

/**
 * Vars the nearest vitest.config.* injects into the test process under CI: the
 * key must appear in a real `env: { KEY: ... }` object (comments stripped — a
 * mention in a comment or elsewhere does not count) and its value must either
 * be CI-conditional (references CI / GITHUB_ACTIONS) or never throw.
 */
export function vitestInjectedVars(configSource, candidates = ["DATABASE_URL", "DB_URL"]) {
  const src = stripComments(configSource);
  const provided = new Set();
  for (const block of envBlocks(src)) {
    for (const v of candidates) {
      const val = envKeyValue(block, v);
      if (val == null) continue;
      if (/process\.env\.(?:CI|GITHUB_ACTIONS)\b/.test(val) || !/\bthrow\b/.test(val)) provided.add(v);
    }
  }
  return provided;
}

function configProvidesFor(absTestFile) {
  let dir = dirname(absTestFile);
  while (dir.startsWith(REPO_ROOT) && dir !== REPO_ROOT) {
    for (const name of ["vitest.config.ts", "vitest.config.mts", "vitest.config.js", "vitest.config.mjs"]) {
      const f = join(dir, name);
      if (existsSync(f)) {
        if (!_vitestCache.has(f)) _vitestCache.set(f, vitestInjectedVars(readFileSync(f, "utf8")));
        return _vitestCache.get(f);
      }
    }
    dir = dirname(dir);
  }
  return new Set();
}

function loadCiContext() {
  const ciYml = join(REPO_ROOT, ".github/workflows/ci.yml");
  const turbo = join(REPO_ROOT, "turbo.json");
  const ciText = existsSync(ciYml) ? readFileSync(ciYml, "utf8") : "";
  const ciJobEnv = parseJobEnvKeys(ciText, "test");
  const ciJobEnvValues = parseJobEnvValues(ciText, "test");
  let turboPassThrough = new Set();
  try {
    const t = JSON.parse(readFileSync(turbo, "utf8"));
    const task = (t.tasks ?? t.pipeline ?? {}).test ?? {};
    turboPassThrough = new Set(task.passThroughEnv ?? []);
  } catch {
    // unreadable turbo.json -> empty set -> every CI-GATED claim fails closed
  }
  return { ciJobEnv, ciJobEnvValues, turboPassThrough };
}

function scanRepo() {
  const all = [];
  walk(REPO_ROOT, all);
  const files = all
    .filter((abs) => {
      const rel = relative(REPO_ROOT, abs).split("\\").join("/");
      return !EXCLUDE_PATH_PREFIXES.some((p) => rel.startsWith(p));
    })
    .sort();

  const todayISO = new Date().toISOString().slice(0, 10);
  const ciCtx = loadCiContext();
  const entries = [];
  const violations = [];

  for (const abs of files) {
    const rel = relative(REPO_ROOT, abs).split("\\").join("/");
    const lines = readFileSync(abs, "utf8").split("\n");
    for (let i = 0; i < lines.length; i++) {
      const window = lines.slice(i, Math.min(i + 4, lines.length));
      const match = classifySkipOccurrence(lines[i], window);
      if (!match) continue;

      const title = extractTitle(window);
      const key = `${rel}::${title ?? `L${i + 1}`}`;

      let governance;
      if (match.kind === "runtime-conditional" && hasSecondArgument(window)) {
        governance = { status: "self-documented" };
      } else if (match.kind === "env-gated" && (CI_GATED_RE.test(lines[i]) || CI_GATED_RE.test(lines[i - 1] ?? ""))) {
        const ciTag = parseCiGatedTag(CI_GATED_RE.test(lines[i]) ? lines[i] : lines[i - 1]);
        governance = evaluateCiGated(ciTag, { ...ciCtx, configProvides: configProvidesFor(abs), gate: extractSkipIfGate(lines, i) });
      } else {
        const sameLineTag = parseGovernanceTag(lines[i]);
        const prevLineTag = sameLineTag ? null : parseGovernanceTag(lines[i - 1]);
        governance = evaluateGovernance(sameLineTag ?? prevLineTag, todayISO);
      }

      // A verified CI-GATED suite RUNS in CI: inventory it as its own class.
      const kind = governance.status === "ci-gated" ? "ci-gated" : match.kind;
      const entry = { key, file: rel, line: i + 1, kind, title, governance };
      entries.push(entry);

      if (["missing", "empty", "expired", "ci-gate-empty", "ci-gate-no-reason", "ci-gate-unsatisfied", "ci-gate-probe"].includes(governance.status)) {
        violations.push({ entry, reason: governance.status });
      }
    }
  }

  return { files, entries, violations, todayISO };
}

// ── Baseline ratchet ────────────────────────────────────────────────────────

function loadBaseline() {
  if (!existsSync(BASELINE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(BASELINE_FILE, "utf8"));
  } catch (e) {
    console.error(`  FAILED: baseline is not valid JSON — ${e.message}`);
    process.exit(1);
  }
}

function writeBaseline(entries) {
  const hardSkipCount = entries.filter((e) => e.kind === "hard").length;
  const envGatedCount = entries.filter((e) => e.kind === "env-gated").length;
  const runtimeConditionalCount = entries.filter((e) => e.kind === "runtime-conditional").length;
  const ciGatedCount = entries.filter((e) => e.kind === "ci-gated").length;
  const payload = {
    $comment:
      "TRACKED DEBT, not an approved state. Each entry is a test that is hard-skipped " +
      "(.skip/.todo/xdescribe/xit/xtest), env-gated (.skipIf on an unset var/unreachable " +
      "dependency), a Playwright runtime-conditional test.skip(condition, message), or ci-gated (a .skipIf whose " +
      "gate the guard VERIFIED is open in CI via a // CI-GATED: tag, so it RUNS in CI and needs no expiry). " +
      "REL-014: this file is the inventory scripts/ci/flaky-skip-guard.mjs ratchets " +
      "against — it fails on a NEW skip not listed here, and on a STALE entry (no longer " +
      "a skip in source). Every hard/env-gated entry must ALSO carry its own inline " +
      "// FLAKY-SKIP: <reason> (expires: YYYY-MM-DD) comment at the call site — this file " +
      "tracks identity and count so the total cannot silently grow, it does not replace " +
      "the inline requirement. Regenerate with --write-baseline after " +
      "adding/removing/un-skipping a test. See docs/ENTERPRISE-GAP-REPORT-2026-09-07.md REL-014.",
    generatedAt: new Date().toISOString().slice(0, 10),
    hardSkipCount,
    envGatedCount,
    runtimeConditionalCount,
    ciGatedCount,
    count: entries.length,
    entries: entries
      .map((e) => ({ key: e.key, file: e.file, kind: e.kind }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  };
  writeFileSync(BASELINE_FILE, JSON.stringify(payload, null, 2) + "\n");
  return payload;
}

// ── Report + main ───────────────────────────────────────────────────────────

function buildReport({ files, entries, violations, todayISO }, baseline, driftViolations) {
  const lines = [];
  lines.push("──────────────────────────────────────────────────────────────");
  lines.push("  Flaky-Skip Guard (REL-014)");
  lines.push("──────────────────────────────────────────────────────────────");
  lines.push(`  test files scanned      : ${files.length}`);
  lines.push(`  hard skips found        : ${entries.filter((e) => e.kind === "hard").length}`);
  lines.push(`  env-gated (skipIf) found: ${entries.filter((e) => e.kind === "env-gated").length}`);
  lines.push(`  ci-gated (RUN in CI)    : ${entries.filter((e) => e.kind === "ci-gated").length}`);
  lines.push(`  runtime-conditional found: ${entries.filter((e) => e.kind === "runtime-conditional").length}`);
  lines.push(`  total inventoried       : ${entries.length}`);
  if (baseline) {
    lines.push(`  baseline (committed)    : ${baseline.count} (generated ${baseline.generatedAt})`);
  }
  lines.push("");

  if (entries.length > 0) {
    lines.push("  Full inventory:");
    for (const e of entries) {
      const status = e.governance.status;
      const marker = status === "ok" || status === "self-documented" || status === "ci-gated" ? "OK" : status.toUpperCase();
      lines.push(`    [${marker.padEnd(9)}] ${e.kind.padEnd(20)} ${e.file}:${e.line}  ${e.title ?? ""}`);
    }
    lines.push("");
  }

  if (violations.length > 0) {
    lines.push(`  ${violations.length} skip(s) with no governing reason/expiry:`);
    for (const v of violations) {
      lines.push(`      ${v.entry.file}:${v.entry.line} — ${v.reason} (${v.entry.title ?? "untitled"})`);
    }
    lines.push("");
    lines.push("  Fix: add `// FLAKY-SKIP: <reason> (expires: YYYY-MM-DD)` on the line above");
    lines.push("  (or trailing on the same line) as the skip/skipIf/todo call.");
    lines.push("  A `// CI-GATED: VAR - why` tag is only valid when VAR is provisioned in ci.yml's test job AND");
    lines.push("  turbo test passThroughEnv (or injected by the package vitest.config); ci-gate-unsatisfied means");
    lines.push("  the suite does NOT run in CI.");
    lines.push("");
  }

  if (driftViolations.new.length > 0) {
    lines.push(`  ${driftViolations.new.length} skip(s) NEW — not yet in the committed baseline:`);
    for (const e of driftViolations.new) lines.push(`      ${e.key}`);
    lines.push("  Run: node scripts/ci/flaky-skip-guard.mjs --write-baseline, then commit the diff.");
    lines.push("");
  }
  if (driftViolations.stale.length > 0) {
    lines.push(`  ${driftViolations.stale.length} baseline entr(ies) STALE — no longer a skip in source:`);
    for (const k of driftViolations.stale) lines.push(`      ${k}`);
    lines.push("  Run: node scripts/ci/flaky-skip-guard.mjs --write-baseline, then commit the diff.");
    lines.push("");
  }

  lines.push("──────────────────────────────────────────────────────────────");
  return lines.join("\n");
}

function main() {
  const writeMode = process.argv.includes("--write-baseline");
  const scan = scanRepo();

  if (scan.files.length === 0) {
    console.error("  UNMEASURED — no test file was found at all. This is not a pass.");
    process.exit(1);
  }

  if (writeMode) {
    const written = writeBaseline(scan.entries);
    console.log(`Wrote ${BASELINE_FILE} — ${written.count} entries ` +
      `(${written.hardSkipCount} hard, ${written.envGatedCount} env-gated, ${written.ciGatedCount} ci-gated, ${written.runtimeConditionalCount} runtime-conditional).`);
    process.exit(0);
  }

  const baseline = loadBaseline();
  if (!baseline) {
    console.error(`  FAILED: baseline not found: ${BASELINE_FILE}`);
    console.error("  Run: node scripts/ci/flaky-skip-guard.mjs --write-baseline");
    process.exit(1);
  }
  const baselineKeys = new Set((baseline.entries ?? []).map((e) => e.key));
  const currentKeys = new Set(scan.entries.map((e) => e.key));

  const driftViolations = {
    new: scan.entries.filter((e) => !baselineKeys.has(e.key)),
    stale: [...baselineKeys].filter((k) => !currentKeys.has(k)),
  };

  const report = buildReport(scan, baseline, driftViolations);
  console.log(report);

  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, "\n```\n" + report + "\n```\n");
    } catch {
      // best-effort only — never fail the gate over the summary write
    }
  }

  const rc = scan.violations.length > 0 || driftViolations.new.length > 0 || driftViolations.stale.length > 0 ? 1 : 0;
  if (rc === 0) {
    console.log("  CLEAN — every skip is inventoried in the baseline and carries a governing reason/expiry.");
    console.log("──────────────────────────────────────────────────────────────");
  }
  process.exit(rc);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
