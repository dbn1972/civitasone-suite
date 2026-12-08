/** DEF-27 (approval amount + scheme window gates) and DEF-26 (real rail reference) -- pure domain rules. */
import { describe, it, expect } from "vitest";
import { schemeWindowViolation, approvedAmountViolation, type SchemeGate } from "../src/modules/scheme/domain.js";
import { isRealRailReference, allowUnverifiedRailReference } from "../src/modules/disbursement/domain.js";

const scheme = (o: Partial<SchemeGate> = {}): SchemeGate => ({
  status: "active", openAt: new Date("2026-04-01T00:00:00Z"), closeAt: new Date("2026-06-30T23:59:59Z"),
  minAmountMinor: 10_000n, maxAmountMinor: 500_000n, ...o,
});

describe("DEF-27 scheme window", () => {
  it("accepts inside the window and with open-ended bounds", () => {
    expect(schemeWindowViolation(scheme(), new Date("2026-05-15T00:00:00Z"))).toBeNull();
    expect(schemeWindowViolation(scheme({ openAt: null, closeAt: null }), new Date("2030-01-01"))).toBeNull();
  });
  it("refuses before open, after close, and when the scheme is not active", () => {
    expect(schemeWindowViolation(scheme(), new Date("2026-03-31T00:00:00Z"))?.code).toBe("SCHEME_WINDOW_NOT_OPEN");
    expect(schemeWindowViolation(scheme(), new Date("2026-07-01T00:00:00Z"))?.code).toBe("SCHEME_WINDOW_CLOSED");
    for (const status of ["closed", "suspended", "draft"]) {
      expect(schemeWindowViolation(scheme({ status }), new Date("2026-05-15"))?.code).toBe("SCHEME_NOT_OPEN");
    }
  });
});

describe("DEF-27 approved amount", () => {
  it("accepts an amount within request and scheme limits", () => {
    expect(approvedAmountViolation(300_000n, 300_000n, scheme())).toBeNull();
    expect(approvedAmountViolation(300_000n, 10_000n, scheme())).toBeNull();
  });
  it("refuses zero, above-request, below-min and above-max", () => {
    expect(approvedAmountViolation(300_000n, 0n, scheme())?.code).toBe("APPROVED_AMOUNT_INVALID");
    expect(approvedAmountViolation(300_000n, 300_001n, scheme())?.code).toBe("APPROVED_EXCEEDS_REQUESTED");
    expect(approvedAmountViolation(300_000n, 9_999n, scheme())?.code).toBe("APPROVED_BELOW_SCHEME_MIN");
    expect(approvedAmountViolation(900_000n, 500_001n, scheme())?.code).toBe("APPROVED_ABOVE_SCHEME_MAX");
  });
  it("a zero max means the scheme sets no ceiling", () => {
    expect(approvedAmountViolation(900_000n, 900_000n, scheme({ maxAmountMinor: 0n, minAmountMinor: 0n }))).toBeNull();
  });
});

describe("DEF-26 rail reference", () => {
  const d = { id: "8f5c1a52-2a4e-4a9e-9d3c-111111111111", pfmsTxnId: "PFMS-MOCK-8f5c1a52-2a4e-4a9e-9d3c-111111111111" };
  it("rejects the generated correlation keys and placeholders", () => {
    for (const bad of [d.pfmsTxnId, `DBT-${d.id}`, `cheque-${d.id}`, "PFMS-MOCK-x1y2z3", "mock12345", "undefined", "", undefined, null, "ab", "has space 123"]) {
      expect(isRealRailReference(bad, d)).toBe(false);
    }
  });
  it("accepts a bank UTR, a PFMS transaction id and a cheque number", () => {
    for (const ok of ["SBIN526123456789", "PFMS2026000123456", "CHQ/004512"]) expect(isRealRailReference(ok, d)).toBe(true);
  });
  it("the sandbox escape hatch needs the flag AND a sandbox deployment; production / unset NODE_ENV ignore it", () => {
    const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;
    expect(allowUnverifiedRailReference(env({}))).toBe(false);
    expect(allowUnverifiedRailReference(env({ NODE_ENV: "test" }))).toBe(false);
    expect(allowUnverifiedRailReference(env({ GRANT_ALLOW_UNVERIFIED_RAIL_REF: "true", NODE_ENV: "test" }))).toBe(true);
    expect(allowUnverifiedRailReference(env({ GRANT_ALLOW_UNVERIFIED_RAIL_REF: "true", NODE_ENV: "development" }))).toBe(true);
    expect(allowUnverifiedRailReference(env({ GRANT_ALLOW_UNVERIFIED_RAIL_REF: "true", NODE_ENV: "production" }))).toBe(false);
    expect(allowUnverifiedRailReference(env({ GRANT_ALLOW_UNVERIFIED_RAIL_REF: "true" }))).toBe(false);
    expect(allowUnverifiedRailReference(env({ GRANT_ALLOW_UNVERIFIED_RAIL_REF: "true", NODE_ENV: "staging", PFMS_SANDBOX: "true" }))).toBe(true);
    expect(allowUnverifiedRailReference(env({ GRANT_ALLOW_UNVERIFIED_RAIL_REF: "true", NODE_ENV: "production", PFMS_SANDBOX: "true" }))).toBe(false);
  });
});
