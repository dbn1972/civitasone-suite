---
title: "CI Flake Baseline — Coverage Gate & E2E (Playwright)"
doc_type: reference
status: approved
owner: "Platform Engineering"
segments: []
version: 0.1.0
last_updated: 2026-12-29
grounded_in:
  - .github/workflows/ci.yml
  - services/trade-service/vitest.config.ts
  - apps/web/e2e/approvals.spec.ts
  - apps/web/e2e/global-setup.ts
---

# CI Flake Baseline — Coverage Gate & E2E (Playwright)

**Base commit:** `ba7acd115ad5` (main tip, 2026-12-28)
**Method:** job-level analysis of main-push CI run `52357593608` (the `ba7acd11` run) plus a CI-faithful
local coverage bake (pinned to a 4-vCPU slice against a disposable Postgres+Redis). Source facts are read from
the repository at `ba7acd11`.
**Purpose:** ground the Flaky-CI-Stabilization fixes (Lanes A/B) in measured per-service / per-spec data and
record the pre-fix state so the acceptance gate (Coverage Gate + E2E green on 5 consecutive main-push runs)
can be judged against a known starting point.

## 1. Which jobs are actually red

On the `ba7acd11` main-push run, **exactly two** of the ~20 jobs failed; every merge-gate job and every other
job passed:

| Job | Result | Gating? |
|---|---|---|
| Coverage Gate | ❌ failure | non-gating |
| E2E (Playwright) | ❌ failure | non-gating |
| Tests, Architecture Guard, Typecheck & Lint, Web Build, Live Stack Verification | ✅ | **merge-gate** |
| Integration/Contract Tests, Accessibility, Mobile, Mutation, Procurement E2E, Screen Verification, QA Readiness, Release Gate, Quality Gates L3/L10/L11, Secret Scan | ✅ | non-gating |

So "main CI is red" has been, on recent runs, entirely these two non-gating jobs.

## 2. Coverage Gate — root cause

### 2.1 Observed failure (`ba7acd11` run)
```
ERROR: Coverage for branches (73.98%) does not meet global threshold (77%)
@civitasone/trade-service#coverage: ... exited (1)
Tasks:    38 successful, 99 total
Failed:    @civitasone/trade-service#coverage
```
trade-service's own `vitest.config.ts` records measured-normal branches = **77.58%** (threshold 77). The run
measured **73.98%** — a **~3.6-point drop**, i.e. a block of branch-covered code did not execute (a whole
real-DB test file aborting/timing out), not a sub-1-point margin shave.

### 2.2 Mechanism — it is coverage-debt, not contention (measured)
Two CI-faithful bakes on `ba7acd11` (disposable Postgres+Redis, `taskset -c 0-3`, isolated worktree):

1. **Pinned** (`turbo coverage --continue --concurrency=4 -- --maxWorkers=2`): 78/99 tasks pass, **21 services
   fail coverage thresholds.**
2. **Serial re-measure** (each of the 21 run alone, `--maxWorkers=1`, zero cross- and intra-service
   contention): **all 21 still fail; 0 flip to pass.**

Removing contention yields **zero** improvement, so the failures are **deterministic real coverage
shortfalls** — each service's `vitest.config.ts` threshold is set *above* its current measured coverage.
Every failing service's **tests all pass** (e.g. contract 589/589, revenue 930/930, trade 55/55); these are
pure threshold-misses, not test failures or non-running suites. trade measured branches **73.98** in both
bakes and in real CI (faithfulness check), while running 55 tests vs the "43/43" its config comment records
for the old 77.58 baseline — i.e. production code outgrew its tests (a coverage **regression**).

Two secondary effects, now shown NOT to be the primary cause:
- **The coverage job is unpinned.** `ci.yml:1606` runs **bare** `pnpm turbo coverage` while the green `test`
  job (`ci.yml:194`) runs `--continue --concurrency=4 -- --maxWorkers=2`. Pinning is good hygiene (and under
  CI's tighter RAM would trim *variable* contention casualties on top of these 21), but it does **not** change
  the red/green outcome while the 21 real gaps exist.
- **Fail-fast masking.** Bare `turbo coverage` aborts at the first failing package ("38 of 99"), so each red
  run shows only the *first* service to trip — the "rotating service" is just scheduling order over a fixed
  set of ~21 genuinely-failing services.

### 2.3 The 21 failing services (serial, zero-contention; measured vs configured threshold)
All tests pass in every row — the only failure is the coverage threshold.

| service | stmts | branch | funcs | lines | threshold misses (measured vs required) |
|---|--:|--:|--:|--:|---|
| advertisement | 90.62 | 67.51 | 86.20 | 90.62 | branch 67.51 vs 75 |
| ai-agent | 70.66 | 93.41 | 78.67 | 70.66 | lines/stmts 70.66 vs 80 |
| animal | 96.01 | 73.88 | 91.07 | 96.01 | funcs 91.07 vs 93; branch 73.88 vs 84 |
| catalogue | 76.41 | 90.53 | 95.42 | 76.41 | lines/stmts 76.41 vs 80 |
| cdp | 76.43 | 91.42 | 79.16 | 76.43 | lines/stmts 76.43 vs 80 |
| contract | 68.69 | 81.98 | 77.51 | 68.69 | lines/stmts 68.69 vs 80 |
| crematorium | 97.03 | 78.64 | 88.88 | 97.03 | funcs 88.88 vs 91; branch 78.64 vs 88 |
| drainage | 92.99 | 80.28 | 89.06 | 92.99 | funcs 89.06 vs 90; branch 80.28 vs 88 |
| event | 94.53 | 79.92 | 90.66 | 94.53 | funcs 90.66 vs 92; branch 79.92 vs 87 |
| fire | 97.04 | 75.49 | 93.67 | 97.04 | funcs 93.67 vs 96; branch 75.49 vs 87 |
| inspection | 77.22 | 78.40 | 75.71 | 77.22 | lines/stmts 77.22 vs 80 |
| journey | 72.45 | 87.55 | 82.47 | 72.45 | lines/stmts 72.45 vs 80 |
| location | 76.59 | 83.93 | 68.18 | 76.59 | lines/stmts 76.59 vs 80; funcs 68.18 vs 70 |
| loyalty | 74.75 | 90.28 | 75.92 | 74.75 | lines/stmts 74.75 vs 80 |
| parking | 89.23 | 72.10 | 87.83 | 89.23 | branch 72.10 vs 77 |
| parks | 90.16 | 73.74 | 87.50 | 90.16 | lines/stmts 90.16 vs 91; funcs 87.50 vs 89; branch 73.74 vs 81 |
| revenue | 92.79 | 88.77 | 89.75 | 92.79 | lines/stmts 92.79 vs 99; funcs 89.75 vs 97; branch 88.77 vs 92 |
| roadcut | 96.94 | 75.24 | 95.18 | 96.94 | branch 75.24 vs 86 |
| shop | 66.01 | 69.89 | 68.96 | 66.01 | lines/stmts 66.01 vs 73; funcs 68.96 vs 75; branch 69.89 vs 81 |
| swm | 88.62 | 74.42 | 87.50 | 88.62 | lines/stmts 88.62 vs 89; branch 74.42 vs 77 |
| trade | 88.98 | 73.98 | 86.36 | 88.98 | branch 73.98 vs 77 |

Gaps range from ~1 pt (swm lines 88.62 vs 89) to ~11 pt (contract lines 68.69 vs 80; roadcut branch 75.24 vs
86; fire branch 75.49 vs 87). The 90 other packages pass their thresholds.

## 3. E2E (Playwright) — root cause

The failing spec is `apps/web/e2e/approvals.spec.ts:40` ("one inbox with tabs and counts; rows carry business
context, never ids"). This is **deterministic wall-clock drift plus a stale assertion**, not random flake:

### 3.1 Relative-time drift (line 56)
```
Expected substring: "Raised 3 days ago"
Received string:    "...Raised 4 days ago...Due in 2 days"
```
`e2e/global-setup.ts` seeds the PO instance `raisedAt = `${daysFromToday(-3)}T05:00:00.000Z`` (lines 1514 /
1537; `daysFromToday` at L11–13 = `new Date()` + n, date-sliced). The rendered "N days ago" is computed from
`Date.now()` at assert time, so a UTC-midnight straddle between seed and assertion flips 3→4.

### 3.2 Stale "Due" assertion (line 57)
Line 57 asserts `/Due \d{2} [A-Z][a-z]{2} \d{4}/` (absolute, e.g. "Due 01 Jan 2027"), but the page now renders
the **relative** form `"Due in 2 days"` (`dueAt = daysFromToday(3)`). This assertion is stale vs current
rendering and fails independently of the clock — freezing time alone would not fix it.

### 3.3 Config context (do NOT regress)
`apps/web/playwright.config.ts`: `workers:1`, `fullyParallel:false`, `retries: CI?1:0`, test `timeout:30_000`,
`webServer.timeout:120_000`, readiness via **`port` (TCP)**. The `port` check is deliberate: a documented
comment proves a `url` readiness check hangs for the full timeout because every route **307-redirects** an
unauthenticated request (incl. `/` and `/auth/login`). Any readiness change must follow redirects / probe a
rendered page — a naive `port`→`url` switch reintroduces that hang.

## 4. Fix plan (revised by the measurement — the re-measure is already done)
The owner ordering was "remove contention first, re-measure, then decide thresholds." The re-measure (§2.2)
shows contention is **not** the cause, so the sequence collapses:
- **A2 (OWNER DECISION — reached now, with data).** The 21 services need a threshold policy: re-baseline each
  to `floor(measured − small margin)` so the gate reflects reality and turns green (then guards regression);
  and/or invest in raising coverage (10+ pt gaps = large effort); and/or a shared floor. **Owner decides.**
- **A1** — pin the coverage-gate run to match the green test job (`--continue --concurrency=4 --
  --maxWorkers=2`). Good hygiene; ship **with** the A2 resolution (alone it leaves coverage red).
- **A3** — shared-DB race hardening (trade already has `fileParallelism:false`); re-evaluate only if, after
  A1+A2, CI still shows *variable* (non-deterministic) coverage casualties beyond the fixed 21.
- **B1** — approvals relative-time determinism (freeze clock / seed fixed reference) **and** fix the stale
  "Due" assertion; sweep siblings for both patterns.
- **B2** — redirect-aware rendered-readiness probe (not naive TCP→url). **B3** — `retries: 2` in CI.

## 5. Measurement method
Disposable `postgres:16-alpine` + `redis:7-alpine` (never the pilot :5435); isolated git worktree at
`ba7acd11`; `CI=true` (services derive their DSN only under CI); `taskset -c 0-3` (4-vCPU CI parity).
Pinned pass: `pnpm turbo coverage --continue --concurrency=4 -- --maxWorkers=2`. Serial pass: each failing
service `pnpm --filter <svc> run coverage -- --maxWorkers=1`, run one at a time. Measured values read from
each run's vitest "All files" total and `ERROR: Coverage for …` lines; thresholds are each service's live
`vitest.config.ts`.
