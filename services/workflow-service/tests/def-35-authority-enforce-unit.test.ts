import { describe, it, expect } from "vitest";
import { contextAmount, authorityTypeOf, actorScopesOf } from "../src/modules/authority/enforce.js";

describe("DEF-35 authority enforcement helpers", () => {
  it("reads integer paise from context.amountMinor; absent = none; anything malformed = invalid (never none)", () => {
    expect(contextAmount({ amountMinor: "123" })).toEqual({ kind: "amount", minor: 123n });
    expect(contextAmount({ amountMinor: 123 })).toEqual({ kind: "amount", minor: 123n });
    expect(contextAmount({ amountMinor: "999999999999999999" })).toEqual({ kind: "amount", minor: 999999999999999999n });
    expect(contextAmount({})).toEqual({ kind: "none" });
    expect(contextAmount(null)).toEqual({ kind: "none" });
    expect(contextAmount({ amountMinor: null })).toEqual({ kind: "none" });
    for (const bad of ["12.5", "100.50", "1,00,000", "-1", "abc", "", "1234567890123456789", 1.5, -3, Number.NaN, 2 ** 60, {}, true]) {
      expect(contextAmount({ amountMinor: bad as never }), String(bad)).toEqual({ kind: "invalid" });
    }
    expect(contextAmount({ amount: 500 })).toEqual({ kind: "none" }); // unit-ambiguous `amount` is not an amount field
  });
  it("authority type defaults to financial", () => {
    expect(authorityTypeOf({})).toBe("financial");
    expect(authorityTypeOf({ authorityType: "administrative" })).toBe("administrative");
    expect(authorityTypeOf({ authorityType: "bogus" })).toBe("financial");
    // a financial ref type ignores the creator-controlled context entirely
    expect(authorityTypeOf({ authorityType: "administrative" }, true)).toBe("financial");
  });
  it("actor scopes = each role + the user", () => {
    expect(actorScopesOf("u1", ["a", "b"]).scopes).toEqual([
      { scopeType: "role", scopeRef: "a" }, { scopeType: "role", scopeRef: "b" }, { scopeType: "user", scopeRef: "u1" },
    ]);
  });
});
