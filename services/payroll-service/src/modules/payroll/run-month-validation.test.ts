import { describe, it, expect } from "vitest";
import { payrollRunMonthIssue, createRunBody } from "./validators.js";

const NOW = "2026-12-15";

describe("payrollRunMonthIssue (F3)", () => {
  it("accepts the current month and one month ahead", () => {
    expect(payrollRunMonthIssue("2026-12", NOW)).toBeNull();
    expect(payrollRunMonthIssue("2027-01", NOW)).toBeNull();
  });
  it("rejects a far-future month (the 2027-08 case)", () => {
    expect(payrollRunMonthIssue("2027-08", NOW)).toMatch(/ahead/);
  });
  it("rejects an impossible calendar month the regex let through", () => {
    expect(payrollRunMonthIssue("2027-99", NOW)).toMatch(/01-12/);
    expect(payrollRunMonthIssue("2026-00", NOW)).toMatch(/01-12/);
  });
  it("rejects an absurdly-old month", () => {
    expect(payrollRunMonthIssue("1990-01", NOW)).toMatch(/before/);
  });
  it("honours PAYROLL_RUN_MAX_FUTURE_MONTHS override", () => {
    const prev = process.env.PAYROLL_RUN_MAX_FUTURE_MONTHS;
    process.env.PAYROLL_RUN_MAX_FUTURE_MONTHS = "3";
    try {
      expect(payrollRunMonthIssue("2027-03", NOW)).toBeNull();
    } finally {
      if (prev === undefined) delete process.env.PAYROLL_RUN_MAX_FUTURE_MONTHS;
      else process.env.PAYROLL_RUN_MAX_FUTURE_MONTHS = prev;
    }
  });
});

describe("createRunBody month validation (F3)", () => {
  it("rejects a clearly future-dated run month", () => {
    const r = createRunBody.safeParse({
      runNo: "R-FUTURE",
      month: "2099-08",
      structureId: "11111111-1111-1111-1111-111111111111",
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path[0] === "month")).toBe(true);
  });
  it("accepts a current-period regular run", () => {
    const thisMonth = new Date().toISOString().slice(0, 7);
    const r = createRunBody.safeParse({
      runNo: "R-NOW",
      month: thisMonth,
      structureId: "11111111-1111-1111-1111-111111111111",
    });
    expect(r.success).toBe(true);
  });
});
