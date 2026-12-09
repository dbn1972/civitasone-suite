/**
 * visitor-service: field-level PII encryption at rest (DPDP / Requirement 18.2).
 *
 * The implementation now lives in the shared @civitasone/pii-crypto package
 * (DEF-11 extracted it from this file). This module binds it to visitor-service
 * key material and re-exports the same API, so the wire format
 * ("enc:v2:<keyid>:" + base64(12B IV || 16B tag || ct)), the scrypt key
 * derivation and the blind-index key are byte-for-byte unchanged.
 *
 * Keyed from VISITOR_PII_KEY (+ optional VISITOR_PII_SALT, VISITOR_PII_KEY_ID,
 * VISITOR_PII_KEYRING). Fail-closed on a missing/short key. No secret literal.
 */
import { createPiiCrypto } from "@civitasone/pii-crypto";

export { PiiDecryptError, PiiKeyMissingError, maskEmail, maskPhone, normalizePhone, safeTimingEqualHex } from "@civitasone/pii-crypto";

// Fixed fallback salt (used only when VISITOR_PII_SALT is unset).
const crypto = createPiiCrypto({
  keyEnv: "VISITOR_PII_KEY",
  saltEnv: "VISITOR_PII_SALT",
  defaultSalt: "civitas-visitor-pii",
  keyIdEnv: ["VISITOR_PII_KEY_ID"],
  keyringEnv: "VISITOR_PII_KEYRING",
});

export const resetPiiKeyCache = crypto.resetPiiKeyCache;
export const assertPiiKeyConfigured = crypto.assertPiiKeyConfigured;
export const encryptPii = crypto.encryptPii;
export const isEncrypted = crypto.isEncrypted;
export const decryptPii = crypto.decryptPii;
export const blindIndex = crypto.blindIndex;
/** Drizzle custom column type: cleartext in app code, enc:v2 ciphertext in the column. */
export const encryptedText = crypto.encryptedText;
