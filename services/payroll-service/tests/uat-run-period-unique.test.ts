import { describe, it, expect } from "vitest";
import { isRunPeriodUniqueViolation, isRunNoUniqueViolation } from "../src/modules/payroll/run-no.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("UAT: duplicate same-month regular run is a 409, not a 500", () => {
  it("recognises the legacy and scoped run-period unique indexes (also through a drizzle cause)", () => {
    for (const name of ["ux_payroll_runs_tenant_month_regular", "ux_payroll_runs_tenant_month_scope_regular"]) {
      expect(isRunPeriodUniqueViolation({ code: "23505", constraint_name: name })).toBe(true);
      expect(isRunPeriodUniqueViolation(new Error("Failed query", { cause: { code: "23505", constraint: name } }))).toBe(true);
    }
  });
  it("does not misclassify the run-number key or other errors", () => {
    expect(isRunPeriodUniqueViolation({ code: "23505", constraint_name: "payroll_runs_tenant_id_run_no_key" })).toBe(false);
    expect(isRunNoUniqueViolation({ code: "23505", constraint_name: "ux_payroll_runs_tenant_month_regular" })).toBe(false);
    expect(isRunPeriodUniqueViolation({ code: "23503", constraint_name: "ux_payroll_runs_tenant_month_regular" })).toBe(false);
    expect(isRunPeriodUniqueViolation(null)).toBe(false);
  });
  it("migration 0175 scopes uniqueness per tenant+month+DDO+pay group and frees cancelled/failed runs", () => {
    const sqlText = readFileSync(join(__dirname, "../migrations/0175_run_period_unique_cancelled_aware.sql"), "utf8");
    expect(sqlText).toContain("DROP INDEX IF EXISTS payroll.ux_payroll_runs_tenant_month_regular");
    expect(sqlText).toMatch(/status <> 'failed' AND status <> 'cancelled' AND run_type = 'regular'/);
    expect(sqlText).toContain("pay_group_id");
  });
  it("the sync pre-check and consumer fallback ignore cancelled runs", () => {
    for (const f of ["commands.ts", "consumer.ts"]) {
      const src = readFileSync(join(__dirname, "../src/modules/payroll", f), "utf8");
      expect(src).toContain("status NOT IN ('failed', 'cancelled') AND run_type = 'regular'");
    }
  });
});
