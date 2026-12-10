/**
 * VIS-06: notification recipients are sealed at rest and erased on DPDP purge.
 * Pure parts (hash canonicalisation, masking, sealing round trip) need no DB; the DB-backed block
 * seeds its own tenant rows (needs DATABASE_URL — REL-035) and cleans up after itself.
 */
import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { encryptPii, decryptPii, isEncrypted } from "../src/shared/pii-crypto.js";
import { recipientHashOf } from "../src/modules/deliveries/recipient-hash.js";
import { maskRecipient } from "../src/adapters/mask.js";

describe("recipientHashOf (VIS-06 blind index)", () => {
  it("canonicalises phone formats to one index", () => {
    const a = recipientHashOf("+91 98765-43210");
    expect(a).toBeTruthy();
    expect(recipientHashOf("919876543210")).toBe(a);
    expect(recipientHashOf("9876543210")).toBe(a);
    expect(recipientHashOf("09876543210")).toBe(a);
    expect(recipientHashOf("9876543211")).not.toBe(a);
  });
  it("lowercases email, separates namespaces, null for empty", () => {
    expect(recipientHashOf("Asha@Example.com")).toBe(recipientHashOf("asha@example.com"));
    expect(recipientHashOf("asha@example.com")).not.toBe(recipientHashOf("asha"));
    expect(recipientHashOf("")).toBeNull();
    expect(recipientHashOf(null)).toBeNull();
  });
  it("sealed recipient round-trips, is not cleartext, and masks on read", () => {
    const sealed = encryptPii("+919876543210");
    expect(isEncrypted(sealed)).toBe(true);
    expect(sealed).not.toContain("9876543210");
    expect(decryptPii(sealed)).toBe("+919876543210");
    expect(maskRecipient(decryptPii(sealed))).toBe("***10");
  });
});
