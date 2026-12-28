/**
 * Global test backstop for the MemoryQueue "fire-and-forget leaks into the next test" race class.
 *
 * MemoryQueue.publish() dispatches on setTimeout(0), so a handler a test triggered (and did not drain) can still be
 * running -- and commit its row -- AFTER the test returned, i.e. after the NEXT test's beforeEach wipe / seed. That is
 * exactly how legal gap-legal-advocate-master leaked a Bar number into its next test (409 instead of 202) and how any
 * "wipe by tenant in beforeEach" file can be poisoned by the test before it. Settling every live in-memory queue after
 * each test makes the boundary between tests deterministic without touching production dispatch.
 *
 * Best-effort on purpose: bounded and NEVER throws, so a deliberately hung handler in one test cannot fail (or hang)
 * the suite -- tests that care assert with drainOrFail / drainAllQueues themselves. A no-op where no MemoryQueue exists
 * (web/jsdom, SQS-driver suites). Wired through sharedTestTimeouts.setupFiles in vitest.shared.ts.
 */
import { afterEach } from "vitest";

afterEach(async () => {
  const set = (globalThis as { __civitasMemoryQueues?: Set<{ drain?: () => Promise<void> }> }).__civitasMemoryQueues;
  if (!set || set.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => { timer = setTimeout(resolve, 5_000); });
  try {
    await Promise.race([
      (async () => {
        for (let pass = 0; pass < 3; pass++) {
          await Promise.allSettled([...set].map((q) => (typeof q.drain === "function" ? q.drain() : undefined)));
        }
      })(),
      bound,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
});
