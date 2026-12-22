import { describe, it, expect } from "vitest";
import { issueCardSchema } from "./routes.js";

const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const base = { holderName: "Asha Verma", cardType: "employee" as const, validUntil: future(365) };

describe("issueCardSchema", () => {
  it("accepts a future validUntil", () => {
    expect(issueCardSchema.safeParse(base).success).toBe(true);
  });
  it("rejects a validUntil that is today or in the past", () => {
    expect(issueCardSchema.safeParse({ ...base, validUntil: future(0) }).success).toBe(false);
    expect(issueCardSchema.safeParse({ ...base, validUntil: "2020-01-01" }).success).toBe(false);
  });
  it("rejects validUntil not after validFrom", () => {
    expect(issueCardSchema.safeParse({ ...base, validFrom: future(400) }).success).toBe(false);
    expect(issueCardSchema.safeParse({ ...base, validFrom: future(1) }).success).toBe(true);
  });
  it("rejects trivial holder names", () => {
    expect(issueCardSchema.safeParse({ ...base, holderName: "--" }).success).toBe(false);
    expect(issueCardSchema.safeParse({ ...base, holderName: "  a " }).success).toBe(false);
  });
});
