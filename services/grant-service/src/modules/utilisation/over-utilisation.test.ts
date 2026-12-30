import { describe, it, expect } from "vitest";
import { assertUcWithinDisbursed } from "./domain.js";

/** D3: the UC submit route pre-checks this and answers 422 UTILISATION_EXCEEDS_DISBURSED before enqueuing. */
describe("assertUcWithinDisbursed", () => {
  it("rejects utilised > disbursed with UTILISATION_EXCEEDS_DISBURSED", () => {
    expect(assertUcWithinDisbursed(100_000n, 100_001n)?.code).toBe("UTILISATION_EXCEEDS_DISBURSED");
    expect(assertUcWithinDisbursed(0n, 1n)?.code).toBe("UTILISATION_EXCEEDS_DISBURSED");
  });
  it("accepts utilised <= disbursed", () => {
    expect(assertUcWithinDisbursed(100_000n, 100_000n)).toBeNull();
    expect(assertUcWithinDisbursed(100_000n, 0n)).toBeNull();
  });
});
