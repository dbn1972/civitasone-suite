/**
 * crematorium-service: field-level PII encryption at rest (DPDP, DEF-11).
 *
 * Binds the shared @civitasone/pii-crypto helper (the visitor-service enc:v2
 * AES-256-GCM envelope) to the fleet-generic env contract (ADR-0006):
 * PII_ENC_KEY (>=16 chars, required), PII_ENC_SALT, PII_ENC_KEY_ID / PII_KEY_ID,
 * PII_ENC_KEYRING (retired keys). ecosystem.config.js populates PII_ENC_KEY from
 * MUNICIPAL_PII_KEY. Fail-closed: no key => no start / no write, never cleartext.
 *
 * Citizen name / phone / Aadhaar columns are encryptedText Drizzle columns: app
 * code sees cleartext, the column holds ciphertext. Legacy plaintext rows (before
 * scripts/ops/backfill-municipal-pii.mjs runs) pass through on read.
 */
import { createPiiCrypto, GENERIC_PII_ENV } from "@civitasone/pii-crypto";

export { PiiDecryptError, PiiKeyMissingError } from "@civitasone/pii-crypto";

const crypto = createPiiCrypto(GENERIC_PII_ENV);

export const encryptedText = crypto.encryptedText;
export const assertPiiKeyConfigured = crypto.assertPiiKeyConfigured;
export const resetPiiKeyCache = crypto.resetPiiKeyCache;
export const encryptPii = crypto.encryptPii;
export const decryptPii = crypto.decryptPii;
export const sealPii = crypto.sealPii;
export const isEncrypted = crypto.isEncrypted;
