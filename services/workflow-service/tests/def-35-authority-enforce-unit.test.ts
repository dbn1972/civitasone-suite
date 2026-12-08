import { describe, it, expect } from "vitest";
import { instanceAmountMinor, authorityTypeOf, actorScopesOf } from "../src/modules/authority/enforce.js";

describe("DEF-35 authority enforcement helpers", () => {
  it("reads integer paise from context.amountMinor (string | number | bigint) and nothing else", () => {
    expect(instanceAmountMinor({ amountMinor: "123" })).toBe(123n);
    expect(instanceAmountMinor({ amountMinor: 123 })).toBe(123n);
    expect(instanceAmountMinor({ amountMinor: 7n as never })).toBe(7n);
    expect(instanceAmountMinor({ amountMinor: "9007199254740993" })).toBe(9007199254740993n); // > 2^53, no float loss
    for (const bad of ["12.5", "-1", "abc", "", 1.5, -3, Number.NaN, null, undefined, {}]) {
      expect(instanceAmountMinor({ amountMinor: bad as never })).toBeNull();
    }
    expect(instanceAmountMinor({ amount: 500 })).toBeNull(); // unit-ambiguous `amount` is NOT trusted
    expect(instanceAmountMinor(null)).toBeNull();
  });
  it("authority type defaults to financial", () => {
    expect(authorityTypeOf({})).toBe("financial");
    expect(authorityTypeOf({ authorityType: "administrative" })).toBe("administrative");
    expect(authorityTypeOf({ authorityType: "bogus" })).toBe("financial");
  });
  it("actor scopes = each role + the user", () => {
    expect(actorScopesOf("u1", ["a", "b"]).scopes).toEqual([
      { scopeType: "role", scopeRef: "a" }, { scopeType: "role", scopeRef: "b" }, { scopeType: "user", scopeRef: "u1" },
    ]);
  });
});
