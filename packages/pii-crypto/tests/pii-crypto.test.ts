import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GENERIC_PII_ENV,
  PiiDecryptError,
  PiiKeyMissingError,
  createPiiCrypto,
  maskEmail,
  maskPhone,
  type PiiCryptoOptions,
} from "../src/index.js";

const VISITOR_OPTS: PiiCryptoOptions = {
  keyEnv: "VISITOR_PII_KEY",
  saltEnv: "VISITOR_PII_SALT",
  defaultSalt: "civitas-visitor-pii",
  keyIdEnv: ["VISITOR_PII_KEY_ID"],
  keyringEnv: "VISITOR_PII_KEYRING",
};

const ENV_NAMES = [
  "VISITOR_PII_KEY", "VISITOR_PII_SALT", "VISITOR_PII_KEY_ID", "VISITOR_PII_KEYRING",
  "PII_ENC_KEY", "PII_ENC_SALT", "PII_ENC_KEY_ID", "PII_KEY_ID", "PII_ENC_KEYRING",
];
let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(ENV_NAMES.map((n) => [n, process.env[n]]));
  for (const n of ENV_NAMES) delete process.env[n];
});
afterEach(() => {
  for (const n of ENV_NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
});

/** Verbatim re-implementation of the ORIGINAL visitor-service algorithm (pre-extraction) as an oracle. */
function legacyVisitorSeal(secret: string, plain: string, keyId = "k1", salt = "civitas-visitor-pii"): string {
  const key = scryptSync(secret, Buffer.from(salt, "utf8"), 32);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `enc:v2:${keyId}:` + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function legacyVisitorBlind(secret: string, plain: string, salt = "civitas-visitor-pii"): string {
  const k = scryptSync(secret, Buffer.concat([Buffer.from(salt, "utf8"), Buffer.from(":blind-index")]), 32);
  return createHmac("sha256", k).update(plain.trim().toLowerCase(), "utf8").digest("hex");
}

describe("createPiiCrypto: visitor byte-for-byte compatibility", () => {
  it("decrypts envelopes produced by the original visitor algorithm", () => {
    process.env.VISITOR_PII_KEY = "visitor-master-secret-0001";
    const c = createPiiCrypto(VISITOR_OPTS);
    const sealed = legacyVisitorSeal("visitor-master-secret-0001", "Ravi Kumar +91 98765 43210");
    expect(c.decryptPii(sealed)).toBe("Ravi Kumar +91 98765 43210");
  });

  it("produces envelopes the original visitor algorithm's key can open (same wire format)", () => {
    process.env.VISITOR_PII_KEY = "visitor-master-secret-0001";
    const c = createPiiCrypto(VISITOR_OPTS);
    const sealed = c.encryptPii("123412341234");
    expect(sealed).toMatch(/^enc:v2:k1:[A-Za-z0-9+/]+=*$/);
    const raw = Buffer.from(sealed.slice("enc:v2:k1:".length), "base64");
    const key = scryptSync("visitor-master-secret-0001", Buffer.from("civitas-visitor-pii"), 32);
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    expect(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")).toBe("123412341234");
  });

  it("blind index equals the original visitor HMAC construction", () => {
    process.env.VISITOR_PII_KEY = "visitor-master-secret-0001";
    const c = createPiiCrypto(VISITOR_OPTS);
    expect(c.blindIndex("  AB-1234  ")).toBe(legacyVisitorBlind("visitor-master-secret-0001", "ab-1234"));
  });
});

describe("createPiiCrypto: municipal (generic PII_ENC_KEY) contract", () => {
  it("round-trips, is non-deterministic, and never leaves plaintext in the envelope", () => {
    process.env.PII_ENC_KEY = "municipal-master-secret-0001";
    const c = createPiiCrypto(GENERIC_PII_ENV);
    const a = c.encryptPii("123456789012");
    const b = c.encryptPii("123456789012");
    expect(a).not.toBe(b);
    expect(a).not.toContain("123456789012");
    expect(c.isEncrypted(a)).toBe(true);
    expect(c.decryptPii(a)).toBe("123456789012");
    expect(c.decryptPii(b)).toBe("123456789012");
  });

  it("passes legacy plaintext through on read, and sealPii is idempotent", () => {
    process.env.PII_ENC_KEY = "municipal-master-secret-0001";
    const c = createPiiCrypto(GENERIC_PII_ENV);
    expect(c.decryptPii("Sunita Devi")).toBe("Sunita Devi");
    const once = c.sealPii("Sunita Devi");
    expect(c.sealPii(once)).toBe(once);
    expect(c.decryptPii(once)).toBe("Sunita Devi");
  });

  it("fails closed with a typed error when the key is missing or short", () => {
    const c = createPiiCrypto(GENERIC_PII_ENV);
    expect(c.isPiiKeyConfigured()).toBe(false);
    expect(() => c.assertPiiKeyConfigured()).toThrow(PiiKeyMissingError);
    expect(() => c.encryptPii("x")).toThrow(/PII_ENC_KEY is required/);
    process.env.PII_ENC_KEY = "short";
    c.resetPiiKeyCache();
    expect(() => c.encryptPii("x")).toThrow(PiiKeyMissingError);
  });

  it("rejects tampered ciphertext and a wrong key with PiiDecryptError (no value in message)", () => {
    process.env.PII_ENC_KEY = "municipal-master-secret-0001";
    const c = createPiiCrypto(GENERIC_PII_ENV);
    const sealed = c.encryptPii("secret-value");
    const buf = Buffer.from(sealed.slice("enc:v2:k1:".length), "base64");
    buf[buf.length - 1] = (buf[buf.length - 1] ?? 0) ^ 0xff;
    const tampered = "enc:v2:k1:" + buf.toString("base64");
    expect(() => c.decryptPii(tampered)).toThrow(PiiDecryptError);

    process.env.PII_ENC_KEY = "a-completely-different-key-9999";
    c.resetPiiKeyCache();
    try {
      c.decryptPii(sealed);
      throw new Error("expected decrypt failure");
    } catch (e) {
      expect(e).toBeInstanceOf(PiiDecryptError);
      expect(String((e as Error).message)).not.toContain("secret-value");
    }
  });

  it("supports key rotation via PII_ENC_KEYRING and PII_ENC_KEY_ID / PII_KEY_ID", () => {
    process.env.PII_ENC_KEY = "old-municipal-secret-0000001";
    const c = createPiiCrypto(GENERIC_PII_ENV);
    const oldSealed = c.encryptPii("rotate-me");
    expect(oldSealed.startsWith("enc:v2:k1:")).toBe(true);

    process.env.PII_ENC_KEY = "new-municipal-secret-0000002";
    process.env.PII_KEY_ID = "k2";
    process.env.PII_ENC_KEYRING = JSON.stringify({ k1: "old-municipal-secret-0000001" });
    c.resetPiiKeyCache();
    expect(c.encryptPii("fresh").startsWith("enc:v2:k2:")).toBe(true);
    expect(c.decryptPii(oldSealed)).toBe("rotate-me");
  });

  it("blind index is deterministic, normalised, and key-dependent", () => {
    process.env.PII_ENC_KEY = "municipal-master-secret-0001";
    const c = createPiiCrypto(GENERIC_PII_ENV);
    expect(c.blindIndex(" Foo ")).toBe(c.blindIndex("foo"));
    process.env.PII_ENC_KEY = "municipal-master-secret-0002";
    c.resetPiiKeyCache();
    expect(c.blindIndex("foo")).not.toBe(legacyVisitorBlind("municipal-master-secret-0001", "foo", "civitas-pii"));
  });
});

describe("masks", () => {
  it("masks phone and email", () => {
    expect(maskPhone("+919876543210")).toBe("*********3210");
    expect(maskPhone(null)).toBeNull();
    expect(maskEmail("ravi@example.gov.in")).toBe("r***@example.gov.in");
  });
});
