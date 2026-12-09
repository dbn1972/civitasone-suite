/**
 * @civitasone/pii-crypto: the shared field-level PII encryption helper (DPDP).
 *
 * Extracted from visitor-service/src/shared/pii-crypto.ts (DEF-11). One
 * implementation of the fleet `enc:v2` envelope, parameterised by the env-var
 * names a service reads its key material from, so every service keeps its own
 * key contract while the crypto, wire format and Drizzle column type live in
 * one place.
 *
 * Ciphertext wire format (single text value):
 *   v2: "enc:v2:<keyid>:" + base64( 12B IV || 16B GCM tag || ct )
 *
 * Key derivation: scrypt(master secret, salt, 32). The blind-index HMAC key is
 * domain-separated: scrypt(master secret, salt || ":blind-index", 32).
 *
 * Fail-closed: a missing/short master secret throws PiiKeyMissingError on first
 * use (or at boot via assertPiiKeyConfigured()). No secret literal lives in
 * source; keys are injected via env. A tampered / wrong-key envelope throws
 * PiiDecryptError. Values without the `enc:v2:` prefix are LEGACY PLAINTEXT and
 * pass through decryptPii so rows written before a backfill stay readable.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { customType } from "drizzle-orm/pg-core";

export const PREFIX_V2 = "enc:v2:";
const IV_LEN = 12;
const TAG_LEN = 16;
const ALGO = "aes-256-gcm";
const KEY_LEN = 32;
const MIN_SECRET_LEN = 16;

/** Typed, non-500 error for any decrypt failure (tamper, wrong key, corruption). */
export class PiiDecryptError extends Error {
  readonly code = "PII_DECRYPT_FAILED";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PiiDecryptError";
  }
}

/** The master secret is unset or too short. Fail closed: nothing is stored in cleartext. */
export class PiiKeyMissingError extends Error {
  readonly code = "ENCRYPTION_UNAVAILABLE";
  constructor(envName: string) {
    super(`${envName} is required (>=${MIN_SECRET_LEN} chars) for at-rest PII encryption. Inject it from the secret manager.`);
    this.name = "PiiKeyMissingError";
  }
}

export interface PiiCryptoOptions {
  /** Env var holding the master secret (>=16 chars). */
  keyEnv: string;
  /** Env var holding an optional KDF salt. */
  saltEnv: string;
  /** Salt used when saltEnv is unset (acceptable only because the master secret is high-entropy). */
  defaultSalt: string;
  /** Env vars checked in order for the active key id (default "k1"). */
  keyIdEnv: readonly string[];
  /** Env var holding an optional JSON map {keyId: secret} of retired keys, for post-rotation reads. */
  keyringEnv: string;
}

/** The env contract the municipal services and the fleet's generic helpers use (ADR-0006). */
export const GENERIC_PII_ENV: PiiCryptoOptions = {
  keyEnv: "PII_ENC_KEY",
  saltEnv: "PII_ENC_SALT",
  defaultSalt: "civitas-pii",
  keyIdEnv: ["PII_ENC_KEY_ID", "PII_KEY_ID"],
  keyringEnv: "PII_ENC_KEYRING",
};

interface Keyring {
  activeKeyId: string;
  keys: Map<string, Buffer>;
  indexKey: Buffer;
}

export function createPiiCrypto(opts: PiiCryptoOptions) {
  let cachedRing: Keyring | null = null;

  const saltBuf = (): Buffer => {
    const s = process.env[opts.saltEnv];
    return Buffer.from(s && s.length > 0 ? s : opts.defaultSalt, "utf8");
  };

  const deriveKey = (secret: string): Buffer => scryptSync(secret, saltBuf(), KEY_LEN);

  function keyring(): Keyring {
    if (cachedRing) return cachedRing;
    const secret = process.env[opts.keyEnv];
    if (!secret || secret.length < MIN_SECRET_LEN) throw new PiiKeyMissingError(opts.keyEnv);

    let activeKeyId = "k1";
    for (const name of opts.keyIdEnv) {
      const v = process.env[name];
      if (v && v.length > 0) {
        activeKeyId = v;
        break;
      }
    }

    const keys = new Map<string, Buffer>([[activeKeyId, deriveKey(secret)]]);
    const raw = process.env[opts.keyringEnv];
    if (raw && raw.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        throw new Error(`${opts.keyringEnv} is not valid JSON: ${String(e)}`);
      }
      if (parsed && typeof parsed === "object") {
        for (const [kid, kSecret] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof kSecret === "string" && kSecret.length >= MIN_SECRET_LEN && !keys.has(kid)) {
            keys.set(kid, deriveKey(kSecret));
          }
        }
      }
    }

    const indexKey = scryptSync(secret, Buffer.concat([saltBuf(), Buffer.from(":blind-index")]), KEY_LEN);
    cachedRing = { activeKeyId, keys, indexKey };
    return cachedRing;
  }

  /** Test/maintenance hook: drop the cached keyring (e.g. after an env change). */
  const resetPiiKeyCache = (): void => {
    cachedRing = null;
  };

  /** Fail-fast: eagerly build the keyring so a missing key throws at boot (fail closed). */
  const assertPiiKeyConfigured = (): void => {
    keyring();
  };

  /** True when a usable master secret is configured (never throws). */
  const isPiiKeyConfigured = (): boolean => {
    const s = process.env[opts.keyEnv];
    return !!s && s.length >= MIN_SECRET_LEN;
  };

  const isEncrypted = (value: string): boolean => value.startsWith(PREFIX_V2);

  /** Encrypt a UTF-8 string -> "enc:v2:<keyid>:<base64>" using the active key. */
  function encryptPii(plain: string): string {
    const ring = keyring();
    const k = ring.keys.get(ring.activeKeyId);
    if (!k) throw new Error("active PII key missing from keyring");
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv(ALGO, k, iv);
    const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
    return `${PREFIX_V2}${ring.activeKeyId}:${payload}`;
  }

  /**
   * Decrypt an envelope -> UTF-8 string. Legacy plaintext (no prefix) passes
   * through. Throws PiiDecryptError (fail closed) on tamper / wrong key.
   */
  function decryptPii(stored: string): string {
    if (!isEncrypted(stored)) return stored;
    const ring = keyring();
    try {
      const rest = stored.slice(PREFIX_V2.length);
      const sep = rest.indexOf(":");
      if (sep < 0) throw new PiiDecryptError("malformed enc:v2 envelope (missing key id)");
      const keyId = rest.slice(0, sep);
      const k = ring.keys.get(keyId);
      if (!k) throw new PiiDecryptError(`no PII key for key id "${keyId}" (rotation/keyring gap)`);
      const raw = Buffer.from(rest.slice(sep + 1), "base64");
      const decipher = createDecipheriv(ALGO, k, raw.subarray(0, IV_LEN));
      decipher.setAuthTag(raw.subarray(IV_LEN, IV_LEN + TAG_LEN));
      return Buffer.concat([decipher.update(raw.subarray(IV_LEN + TAG_LEN)), decipher.final()]).toString("utf8");
    } catch (e) {
      if (e instanceof PiiDecryptError) throw e;
      throw new PiiDecryptError("PII decryption failed (tampered or wrong key)", { cause: e });
    }
  }

  /** Encrypt unless the value is already an enc:v2 envelope (idempotent seal; used by backfills). */
  const sealPii = (value: string): string => (isEncrypted(value) ? value : encryptPii(value));

  /**
   * Deterministic blind index: keyed HMAC-SHA256 over the normalised (trimmed +
   * lowercased) value, for exact-match lookups / de-dup without decrypting.
   */
  function blindIndex(plain: string): string {
    const ring = keyring();
    return createHmac("sha256", ring.indexKey).update(plain.trim().toLowerCase(), "utf8").digest("hex");
  }

  /**
   * Drizzle custom column type: a `text` column whose application value is the
   * cleartext string, encrypted on write and decrypted on read. Always encrypts
   * on write (a client-supplied "enc:v2:..." string is just data and round-trips).
   */
  const encryptedText = customType<{ data: string; driverData: string }>({
    dataType() {
      return "text";
    },
    toDriver(value: string): string {
      return encryptPii(value);
    },
    fromDriver(value: string): string {
      return decryptPii(value);
    },
  });

  return {
    assertPiiKeyConfigured,
    isPiiKeyConfigured,
    resetPiiKeyCache,
    isEncrypted,
    encryptPii,
    decryptPii,
    sealPii,
    blindIndex,
    encryptedText,
  };
}

export type PiiCrypto = ReturnType<typeof createPiiCrypto>;

/** Normalise a phone number to digits + leading "+" for consistent blind indexing. */
export function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, "");
}

function maskGeneric(value: string): string {
  if (value.length <= 2) return "**";
  return `${value.slice(0, 1)}***`;
}

/** Mask a cleartext email: keep first char + domain -> r***@example.gov.in */
export function maskEmail(value: string | null): string | null {
  if (!value) return value;
  const at = value.indexOf("@");
  if (at <= 0) return maskGeneric(value);
  return `${value.slice(0, 1)}***${value.slice(at)}`;
}

/** Mask a cleartext phone number: keep last 4 digits. */
export function maskPhone(value: string | null): string | null {
  if (!value) return value;
  const digits = value.replace(/\s+/g, "");
  if (digits.length <= 4) return "****";
  return `${"*".repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export function safeTimingEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
export * from "./backfill.js";
