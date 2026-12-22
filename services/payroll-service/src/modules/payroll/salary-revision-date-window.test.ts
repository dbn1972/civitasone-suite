import { describe, it, expect } from "vitest";
import { createSalaryRevisionBody } from "./validators.js";

// F4 (HR/Payroll manual review): the frozen pilot build DID ship the effective-date window
// (-5y / +1y, env-overridable). The pilot's 2099-01-01 / 1990-01-01 pending rows therefore
// pre-date the guard; this test pins that the guard is live so a regression can't re-open it.
const EMP = "22222222-2222-2222-2222-222222222222";
function body(effectiveDate: string) {
  return {
    employeeId: EMP,
    effectiveDate,
    oldBasicMinor: 5000000,
    newBasicMinor: 5500000,
    oldGrossMinor: 8000000,
    newGrossMinor: 8800000,
    revisionType: "annual_increment" as const,
    orderNo: "ORD/2026/01",
    reason: "Annual increment per sanction order.",
  };
}
const effectiveDateRejected = (date: string) => {
  const r = createSalaryRevisionBody.safeParse(body(date));
  return !r.success && r.error.issues.some((i) => i.path[0] === "effectiveDate");
};

describe("createSalaryRevisionBody effectiveDate window (F4)", () => {
  it("rejects a far-future effective date (the pilot's 2099-01-01 row)", () => {
    expect(effectiveDateRejected("2099-01-01")).toBe(true);
  });
  it("rejects an ancient effective date (the pilot's 1990-01-01 row)", () => {
    expect(effectiveDateRejected("1990-01-01")).toBe(true);
  });
  it("does not reject an effective date inside the window", () => {
    const yr = new Date().getUTCFullYear();
    expect(effectiveDateRejected(`${yr}-06-15`)).toBe(false);
  });
});
