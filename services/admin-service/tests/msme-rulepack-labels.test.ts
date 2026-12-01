/**
 * Migration 0065 — small_office (MSME) must not carry Section 8 / FCRA rule-pack labels. PURE (no DB): reads migration text.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

const SQL = readFileSync(new URL("../migrations/0065_msme_rulepack_labels.sql", import.meta.url), "utf8");
const STMT = SQL.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

describe("migration 0065 MSME rule-pack labels", () => {
  it("rewrites small_office rule_packs to commercial/GST-oriented values", () => {
    const m = STMT.match(/rule_packs \|\| '(\{[^']*\})'::jsonb/);
    expect(m).not.toBeNull();
    const patch = JSON.parse(m![1]!) as Record<string, string>;
    expect(patch).toEqual({ accounting_basis: "commercial_accrual", revenue_type: "sales_service", audit_profile: "statutory_gst" });
    expect(JSON.stringify(patch)).not.toMatch(/fcra|grants_donations|12a|80g/i);
  });
  it("targets only small_office and leaves section8 alone", () => {
    expect(STMT).toMatch(/WHERE code = 'small_office'/);
    expect(STMT).not.toMatch(/section8/);
  });
});
