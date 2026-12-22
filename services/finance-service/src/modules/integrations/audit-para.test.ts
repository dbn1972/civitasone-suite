import { describe, it, expect } from "vitest";
import { resolveAuditParaNo } from "./audit-para.js";

describe("resolveAuditParaNo", () => {
  it("prefers the audit-service human para number carried on the event", () => {
    expect(resolveAuditParaNo({ paraNo: "AP/2026-27/0042", paraId: "7f3a9b2c-1d4e-4a5b-8c6d-9e0f1a2b3c4d" }))
      .toBe("AP/2026-27/0042");
  });
  it("falls back to AUDIT-<paraId> for a legacy event with no para number", () => {
    const paraId = "7f3a9b2c-1d4e-4a5b-8c6d-9e0f1a2b3c4d";
    expect(resolveAuditParaNo({ paraId })).toBe(`AUDIT-${paraId}`);
    expect(resolveAuditParaNo({ paraNo: "   ", paraId })).toBe(`AUDIT-${paraId}`);
    expect(resolveAuditParaNo({ paraNo: null, paraId })).toBe(`AUDIT-${paraId}`);
  });
});
