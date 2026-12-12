import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { contentDigest, signManifest, verifyArtifact, SIGNATURE_ALG } from "../src/modules/exports/signing.js";
import { exportFsRoot, putArtifact, getArtifact } from "../src/modules/exports/artifact-store.js";

/** DEF-44: asymmetric export signing + durable (non-/tmp) artifact storage. */
const core = {
  exportId: randomUUID(), tenantId: randomUUID(),
  from: "2026-06-01T00:00:00.000Z", to: "2026-06-02T00:00:00.000Z",
  format: "json", includesPii: false, rowCount: 3,
};

const saved = { ...process.env };
beforeEach(() => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  process.env.EXPORT_SIGNING_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  process.env.EXPORT_SIGNING_PUBLIC_KEY = publicKey.export({ type: "spki", format: "pem" }).toString();
});
afterEach(() => { process.env = { ...saved }; });

describe("DEF-44 export signing is asymmetric", () => {
  it("uses Ed25519 and verifies with the PUBLIC key only", () => {
    expect(SIGNATURE_ALG).toBe("Ed25519");
    const body = '{"rows":[1,2,3]}';
    const digest = contentDigest(body);
    const signature = signManifest({ ...core, contentSha256: digest });
    expect(signature).toMatch(/^[0-9a-f]{128}$/); // 64-byte Ed25519 sig, not a 32-byte HMAC
    delete process.env.EXPORT_SIGNING_PRIVATE_KEY; // verifier holds no private key / no shared secret
    delete process.env.JWT_SECRET;
    expect(verifyArtifact(body, { contentSha256: digest, signature }, core).ok).toBe(true);
  });

  it("a tampered export fails verification (content and manifest)", () => {
    const body = '{"rows":[1,2,3]}';
    const digest = contentDigest(body);
    const signature = signManifest({ ...core, contentSha256: digest });
    const bytes = verifyArtifact('{"rows":[1,2,4]}', { contentSha256: digest, signature }, core);
    expect(bytes.ok).toBe(false);
    expect(bytes.contentMatch).toBe(false);
    const manifest = verifyArtifact(body, { contentSha256: digest, signature }, { ...core, rowCount: 999 });
    expect(manifest.ok).toBe(false);
    expect(manifest.signatureMatch).toBe(false);
    // attacker re-hashes tampered bytes but cannot re-sign without the private key
    const forgedDigest = contentDigest('{"rows":[9]}');
    const forged = verifyArtifact('{"rows":[9]}', { contentSha256: forgedDigest, signature }, core);
    expect(forged.ok).toBe(false);
    expect(forged.signatureMatch).toBe(false);
  });

  it("a signature from a different key does not verify", () => {
    const digest = contentDigest("x");
    const signature = signManifest({ ...core, contentSha256: digest });
    const other = generateKeyPairSync("ed25519");
    process.env.EXPORT_SIGNING_PUBLIC_KEY = other.publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(verifyArtifact("x", { contentSha256: digest, signature }, core).signatureMatch).toBe(false);
  });

  it("does not fall back to JWT_SECRET: production without a key refuses to sign", () => {
    delete process.env.EXPORT_SIGNING_PRIVATE_KEY;
    delete process.env.EXPORT_SIGNING_PRIVATE_KEY_PATH;
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "some-shared-secret-value-32-chars!!";
    expect(() => signManifest({ ...core, contentSha256: contentDigest("x") })).toThrow(/EXPORT_SIGNING_PRIVATE_KEY/);
  });
});

describe("DEF-44 exports are not written under /tmp", () => {
  it("the configured test EXPORT_DIR is not a temp directory", () => {
    const root = exportFsRoot()!;
    for (const t of ["/tmp", "/var/tmp", os.tmpdir()]) expect(root.startsWith(path.resolve(t) + path.sep)).toBe(false);
  });

  it.each(["/tmp/audit-exports", "/var/tmp/x", path.join(os.tmpdir(), "audit")])("refuses temp EXPORT_DIR %s", async (dir) => {
    process.env.EXPORT_DIR = dir;
    expect(() => exportFsRoot()).toThrow(/not a temp directory/);
    await expect(putArtifact(randomUUID(), `${randomUUID()}.json`, "{}")).rejects.toThrow(/temp directory/);
  });

  it("writes and reads back under the durable EXPORT_DIR", async () => {
    const dir = await mkdtemp(path.join(process.cwd(), ".test-export-artifacts-def44-"));
    try {
      process.env.EXPORT_DIR = dir;
      const t = randomUUID(); const name = `${randomUUID()}.json`;
      await putArtifact(t, name, '{"ok":true}');
      expect((await getArtifact(t, name))?.toString()).toBe('{"ok":true}');
      expect((await readFile(path.join(dir, t, name), "utf8"))).toBe('{"ok":true}');
      expect(await getArtifact(t, `${randomUUID()}.json`)).toBeNull();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it("with no EXPORT_DIR, uses object storage (no local filesystem backend)", () => {
    delete process.env.EXPORT_DIR;
    expect(exportFsRoot()).toBeNull();
  });
});
