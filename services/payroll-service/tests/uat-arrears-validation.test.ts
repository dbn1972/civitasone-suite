import { describe, it, expect } from "vitest";
import { createArrearBody } from "../src/modules/payroll/validators.js";

const base = { employeeId: "5b0f6c1e-2d3a-4e8b-9a47-1c2d3e4f5a6b", componentCode: "DA", fromPeriod: "2026-01", toPeriod: "2026-03", oldAmountMinor: 3_000_000, newAmountMinor: 3_300_000 };
const msg = (b: object) => { const r = createArrearBody.safeParse(b); return r.success ? "ok" : r.error.issues.map((i) => i.message).join("|"); };

describe("UAT: arrears validation", () => {
  it("accepts a valid arrear, including a recovery (negative difference)", () => {
    expect(msg(base)).toBe("ok");
    expect(msg({ ...base, oldAmountMinor: 3_300_000, newAmountMinor: 3_000_000 })).toBe("ok");
  });
  it("rejects a zero difference", () => expect(msg({ ...base, newAmountMinor: base.oldAmountMinor })).toContain("no arrear difference"));
  it("rejects a reversed range", () => expect(msg({ ...base, fromPeriod: "2026-05", toPeriod: "2026-02" })).toContain("before fromPeriod"));
  it("rejects a future period", () => expect(msg({ ...base, toPeriod: "2999-01" })).toContain("future period"));
  it("rejects malformed periods", () => {
    expect(msg({ ...base, fromPeriod: "2026-13" })).toContain("YYYY-MM");
    expect(msg({ ...base, toPeriod: "March 2026" })).toContain("YYYY-MM");
  });
});
