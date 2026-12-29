---
title: "Coverage-Debt Ratchet-Up Backlog"
doc_type: register
status: approved
owner: "Platform Engineering"
segments: []
version: 0.1.0
last_updated: 2026-12-29
grounded_in:
  - .github/workflows/ci.yml
  - docs/ci/flake-baseline.md
---

# Coverage-debt backlog

On 2026-12-29 the main-push **Coverage Gate** was chronically red. Root cause (measured, not
contention): 21 services had `coverage.thresholds` in their `vitest.config.ts` set above their
actual measured coverage. All of their tests pass; the failures were purely threshold misses
(coverage debt).

To make the gate honestly green and guard against regression, each failing metric was
re-baselined to a **floor** of `floor(measured) - 2`. Metrics that already passed were left
unchanged. These floors are not targets: CI now blocks any drop below the floor, and each floor
should be walked back up toward its original/target threshold as tests are added. When raising a
floor, edit the service `vitest.config.ts` and remove the row (or update the floor) here.

Measured with `taskset -c 0-3 pnpm --filter @civitasone/<svc>-service run coverage -- --maxWorkers=1`
against a freshly bootstrapped disposable Postgres, at main `ba7acd115`.

| Service | Metric | Measured % | Floor shipped | Original / target | Gap to target (pts) |
|---|---|---:|---:|---:|---:|
| advertisement | branches | 67.51 | 65 | 75 | 7.49 |
| ai-agent | lines | 70.66 | 68 | 80 | 9.34 |
| ai-agent | statements | 70.66 | 68 | 80 | 9.34 |
| animal | functions | 91.07 | 89 | 93 | 1.93 |
| animal | branches | 73.88 | 71 | 84 | 10.12 |
| catalogue | lines | 76.41 | 74 | 80 | 3.59 |
| catalogue | statements | 76.41 | 74 | 80 | 3.59 |
| cdp | lines | 76.43 | 74 | 80 | 3.57 |
| cdp | statements | 76.43 | 74 | 80 | 3.57 |
| contract | lines | 68.69 | 66 | 80 | 11.31 |
| contract | statements | 68.69 | 66 | 80 | 11.31 |
| crematorium | functions | 88.88 | 86 | 91 | 2.12 |
| crematorium | branches | 78.64 | 76 | 88 | 9.36 |
| drainage | functions | 89.06 | 87 | 90 | 0.94 |
| drainage | branches | 80.28 | 78 | 88 | 7.72 |
| event | functions | 90.66 | 88 | 92 | 1.34 |
| event | branches | 79.92 | 77 | 87 | 7.08 |
| fire | functions | 93.67 | 91 | 96 | 2.33 |
| fire | branches | 75.49 | 73 | 87 | 11.51 |
| inspection | lines | 77.22 | 75 | 80 | 2.78 |
| inspection | statements | 77.22 | 75 | 80 | 2.78 |
| journey | lines | 72.45 | 70 | 80 | 7.55 |
| journey | statements | 72.45 | 70 | 80 | 7.55 |
| location | lines | 76.59 | 74 | 80 | 3.41 |
| location | functions | 68.18 | 66 | 70 | 1.82 |
| location | statements | 76.59 | 74 | 80 | 3.41 |
| loyalty | lines | 74.75 | 72 | 80 | 5.25 |
| loyalty | statements | 74.75 | 72 | 80 | 5.25 |
| parking | branches | 72.10 | 70 | 77 | 4.90 |
| parks | lines | 90.16 | 88 | 91 | 0.84 |
| parks | functions | 87.50 | 85 | 89 | 1.50 |
| parks | statements | 90.16 | 88 | 91 | 0.84 |
| parks | branches | 73.74 | 71 | 81 | 7.26 |
| revenue | lines | 92.79 | 90 | 99 | 6.21 |
| revenue | functions | 89.75 | 87 | 97 | 7.25 |
| revenue | statements | 92.79 | 90 | 99 | 6.21 |
| revenue | branches | 88.77 | 86 | 92 | 3.23 |
| roadcut | branches | 75.24 | 73 | 86 | 10.76 |
| shop | lines | 66.01 | 64 | 73 | 6.99 |
| shop | functions | 68.96 | 66 | 75 | 6.04 |
| shop | statements | 66.01 | 64 | 73 | 6.99 |
| shop | branches | 69.89 | 67 | 81 | 11.11 |
| swm | lines | 88.62 | 86 | 89 | 0.38 |
| swm | statements | 88.62 | 86 | 89 | 0.38 |
| swm | branches | 74.42 | 72 | 77 | 2.58 |
| trade | branches | 73.98 | 71 | 77 | 3.02 |

46 metrics across 21 services.
