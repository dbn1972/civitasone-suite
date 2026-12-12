import {
  createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync,
  sign as edSign, verify as edVerify, timingSafeEqual, type KeyObject,
} from "node:crypto";
import { readFileSync } from "node:fs";

/**
 * AUD-2 / DEF-44: tamper-evident signing for audit export artifacts (the regulator
 * deliverable). An export gets two integrity controls:
 *
 *   1. contentSha256 — a SHA-256 digest of the exact artifact bytes.
 *   2. signature — a detached **Ed25519** (asymmetric) signature over a *canonical
 *      manifest* that binds the content digest to the export's identity (exportId,
 *      tenantId, window, format, row count, PII flag) and the signing key id.
 *
 * Asymmetric on purpose (DEF-44): the service holds only the PRIVATE key; a regulator
 * verifies with the PUBLIC key and cannot forge exports. There is NO shared-secret
 * signing and NO fallback to JWT_SECRET.
 *
 * Keys:
 *   EXPORT_SIGNING_PRIVATE_KEY       PEM (PKCS#8) Ed25519 private key, or
 *   EXPORT_SIGNING_PRIVATE_KEY_PATH  path to that PEM (e.g. a mounted KMS-/secret-manager-released file)
 *   EXPORT_SIGNING_PUBLIC_KEY        optional PEM public key for verify-only nodes
 *   EXPORT_SIGNING_KEY_ID            key id persisted with each artifact (rotation)
 * In production a configured key is mandatory (signing throws otherwise). Outside
 * production, when no key is configured, an ephemeral per-process keypair is generated
 * so dev/test work (artifacts are then verifiable only until the process restarts).
 */

export const SIGNATURE_ALG = "Ed25519";

export function signingKeyId(): string {
  return process.env.EXPORT_SIGNING_KEY_ID ?? "audit-export-default";
}

let _ephemeral: { priv: KeyObject; pub: KeyObject } | null = null;

function loadPrivateKey(): KeyObject {
  const pem =
    process.env.EXPORT_SIGNING_PRIVATE_KEY ??
    (process.env.EXPORT_SIGNING_PRIVATE_KEY_PATH ? readFileSync(process.env.EXPORT_SIGNING_PRIVATE_KEY_PATH, "utf8") : undefined);
  if (pem) {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "ed25519") throw new Error("export signing key must be an Ed25519 private key");
    return key;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("export signing requires EXPORT_SIGNING_PRIVATE_KEY (or EXPORT_SIGNING_PRIVATE_KEY_PATH) in production");
  }
  _ephemeral ??= (() => { const k = generateKeyPairSync("ed25519"); return { priv: k.privateKey, pub: k.publicKey }; })();
  return _ephemeral.priv;
}

function loadPublicKey(): KeyObject {
  if (process.env.EXPORT_SIGNING_PUBLIC_KEY) return createPublicKey(process.env.EXPORT_SIGNING_PUBLIC_KEY);
  return createPublicKey(loadPrivateKey());
}

/** SHA-256 hex digest of the exact artifact bytes. */
export function contentDigest(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export type ExportManifest = {
  exportId: string;
  tenantId: string;
  from: string;
  to: string;
  format: string;
  includesPii: boolean;
  rowCount: number;
  contentSha256: string;
  signingKeyId: string;
  alg: string;
};

/**
 * Canonical, stable serialization of the manifest. Keys are emitted in a fixed
 * order so the signed bytes are deterministic regardless of object construction
 * order — essential for the signature to be reproducible by a verifier.
 */
export function canonicalManifest(m: Omit<ExportManifest, "signingKeyId" | "alg">): string {
  const full: ExportManifest = { ...m, signingKeyId: signingKeyId(), alg: SIGNATURE_ALG };
  return JSON.stringify([
    ["alg", full.alg],
    ["contentSha256", full.contentSha256],
    ["exportId", full.exportId],
    ["format", full.format],
    ["from", full.from],
    ["includesPii", full.includesPii],
    ["rowCount", full.rowCount],
    ["signingKeyId", full.signingKeyId],
    ["tenantId", full.tenantId],
    ["to", full.to],
  ]);
}

/** Detached Ed25519 signature (hex) over the canonical manifest. */
export function signManifest(m: Omit<ExportManifest, "signingKeyId" | "alg">): string {
  return edSign(null, Buffer.from(canonicalManifest(m)), loadPrivateKey()).toString("hex");
}

/**
 * Verification that (a) the bytes still hash to contentSha256 and (b) the Ed25519
 * signature is valid over the manifest, using only the PUBLIC key. Returns a
 * structured result so callers can distinguish a content-tamper from a
 * signature-mismatch.
 */
export function verifyArtifact(
  content: string | Buffer,
  expected: { contentSha256: string; signature: string },
  m: Omit<ExportManifest, "signingKeyId" | "alg" | "contentSha256">,
): { ok: boolean; contentMatch: boolean; signatureMatch: boolean } {
  const actualDigest = contentDigest(content);
  const contentMatch = safeEqualHex(actualDigest, expected.contentSha256);
  let signatureMatch = false;
  try {
    signatureMatch = edVerify(
      null,
      Buffer.from(canonicalManifest({ ...m, contentSha256: expected.contentSha256 })),
      loadPublicKey(),
      Buffer.from(expected.signature, "hex"),
    );
  } catch {
    signatureMatch = false;
  }
  return { ok: contentMatch && signatureMatch, contentMatch, signatureMatch };
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

// ── Short-lived, requester-bound download tokens ──────────────────
//
// The download token is NOT stored. It is a stateless HMAC minted on demand when
// the requester reads export status/list, and bound to (exportId, tenantId, actorId,
// expiry). It lives EXPORT_DOWNLOAD_TTL_SECONDS (default 15 min), so a token that
// leaks via a URL/query string/log is useless for any other caller and soon useless
// for the requester too.

const DEFAULT_DOWNLOAD_TTL_SECONDS = 900;

export function downloadTtlSeconds(): number {
  const n = Number(process.env.EXPORT_DOWNLOAD_TTL_SECONDS);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DOWNLOAD_TTL_SECONDS;
}

type DownloadBinding = { exportId: string; tenantId: string; actorId: string };

// Download tokens are a short-lived stateless MAC (authorisation, not artifact signing).
function downloadSecret(): string {
  const secret = process.env.EXPORT_DOWNLOAD_TOKEN_SECRET ?? process.env.JWT_SECRET;
  if (!secret) throw new Error("export download tokens require EXPORT_DOWNLOAD_TOKEN_SECRET (or JWT_SECRET)");
  return secret;
}

function downloadMac(b: DownloadBinding, expSec: number): string {
  return createHmac("sha256", downloadSecret())
    .update(`export-download-v1|${b.exportId}|${b.tenantId}|${b.actorId}|${expSec}`)
    .digest("hex");
}

export function mintDownloadToken(
  b: DownloadBinding,
  nowMs: number = Date.now(),
): { token: string; expiresAt: Date } {
  const expSec = Math.floor(nowMs / 1000) + downloadTtlSeconds();
  return { token: `${expSec}.${downloadMac(b, expSec)}`, expiresAt: new Date(expSec * 1000) };
}

export type DownloadTokenCheck = "ok" | "invalid" | "expired";

export function verifyDownloadToken(
  token: string,
  b: DownloadBinding,
  nowMs: number = Date.now(),
): DownloadTokenCheck {
  const m = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return "invalid";
  const expSec = Number(m[1]);
  if (!safeEqualHex(downloadMac(b, expSec), m[2]!)) return "invalid";
  return expSec * 1000 < nowMs ? "expired" : "ok";
}
