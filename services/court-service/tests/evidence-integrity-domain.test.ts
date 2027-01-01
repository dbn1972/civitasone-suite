/**
 * Evidence integrity — pure domain (no DB): tamper-evident custody chain, legal-hold gate,
 * confidentiality/sealing access decision, version + classification + objection transitions,
 * and evidence DSC (same verifyDetachedPkcs7 + chain-trust policy as order issuance).
 */
import { describe, it, expect } from "vitest";
import { signDetachedPkcs7, generateTestDscKeypair } from "@civitasone/render";
import {
  GENESIS_HASH, appendCustody, verifyCustodyChain, computeEntryHash, activeHoldsFor, assertNoActiveHold,
  LegalHoldError, decideAccess, assertClassificationChange, assertSealable, assertUnsealable, unsealTarget,
  assertAppendableKind, nextVersionNo, assertObjectionTransition, assertDeciderNotRaiser, assertHoldReleasable,
  assertNotDisposed, isDowngrade, canChangeClassification, type CustodyEntry,
} from "../src/modules/evidence/integrity-domain.js";
import { canonicalEvidenceContent, verifyEvidenceDsc } from "../src/modules/evidence/integrity-dsc.js";
import type { DscTrustStoreProvider } from "../src/modules/order-issuance/dsc-provider.js";

const T = "11111111-1111-4111-8111-111111111111";
const E = "22222222-2222-4222-8222-222222222222";
const A = "33333333-3333-4333-8333-333333333333";
const base = { tenantId: T, evidenceId: E, actor: A, fromHolder: null, toHolder: null, note: null };
const at = (n: number) => new Date(Date.UTC(2027, 0, 1, 0, 0, n));

function chain(n = 4): CustodyEntry[] {
  const out: CustodyEntry[] = [];
  let head: CustodyEntry | undefined;
  const actions = ["submitted", "received", "transferred", "sealed", "accessed"] as const;
  for (let i = 0; i < n; i++) {
    head = appendCustody(head, { ...base, action: actions[i % actions.length]!, toHolder: i === 2 ? "Malkhana-2" : null, occurredAt: at(i) });
    out.push(head);
  }
  return out;
}

describe("custody chain", () => {
  it("genesis links to the zero hash and each entry links to its predecessor", () => {
    const c = chain();
    expect(c[0]!.prevHash).toBe(GENESIS_HASH);
    expect(c[0]!.seq).toBe(1);
    for (let i = 1; i < c.length; i++) {
      expect(c[i]!.seq).toBe(i + 1);
      expect(c[i]!.prevHash).toBe(c[i - 1]!.entryHash);
    }
    expect(c[0]!.entryHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("an intact chain verifies and reports its head hash", () => {
    const c = chain(5);
    const v = verifyCustodyChain(c);
    expect(v).toEqual({ valid: true, length: 5, headHash: c[4]!.entryHash });
    expect(verifyCustodyChain([])).toEqual({ valid: true, length: 0, headHash: GENESIS_HASH });
  });

  it("is order-independent on input (sorted by seq)", () => {
    const c = chain(4);
    expect(verifyCustodyChain([...c].reverse()).valid).toBe(true);
  });

  it("a TAMPERED entry (edited note) fails verification at that seq", () => {
    const c = chain(4);
    c[1] = { ...c[1]!, note: "edited after the fact" };
    expect(verifyCustodyChain(c)).toMatchObject({ valid: false, brokenAtSeq: 2, reason: "ENTRY_HASH_MISMATCH" });
  });

  it("a tampered entry whose hash was recomputed still breaks the NEXT link", () => {
    const c = chain(4);
    const forged = { ...c[1]!, actor: "99999999-9999-4999-8999-999999999999" };
    forged.entryHash = computeEntryHash(forged, forged.prevHash);
    c[1] = forged;
    expect(verifyCustodyChain(c)).toMatchObject({ valid: false, brokenAtSeq: 3, reason: "PREV_HASH_MISMATCH" });
  });

  it("a deleted (missing) entry is detected as a gap", () => {
    const c = chain(4);
    c.splice(1, 1);
    expect(verifyCustodyChain(c)).toMatchObject({ valid: false, brokenAtSeq: 3, reason: "SEQ_GAP" });
  });

  it("a truncated-head / forged genesis is detected", () => {
    const c = chain(3);
    c[0] = { ...c[0]!, prevHash: "f".repeat(64) };
    expect(verifyCustodyChain(c)).toMatchObject({ valid: false, brokenAtSeq: 1, reason: "PREV_HASH_MISMATCH" });
  });

  it("entry hash is deterministic and covers the timestamp", () => {
    const a = appendCustody(undefined, { ...base, action: "received", occurredAt: at(1) });
    const b = appendCustody(undefined, { ...base, action: "received", occurredAt: at(1) });
    const c = appendCustody(undefined, { ...base, action: "received", occurredAt: at(2) });
    expect(a.entryHash).toBe(b.entryHash);
    expect(a.entryHash).not.toBe(c.entryHash);
  });
});

describe("legal-hold gate (§54)", () => {
  const h = (id: string, evidenceId: string | null, status = "active") => ({ id, evidenceId, status });

  it("an active evidence-level hold blocks disposal with LegalHoldError", () => {
    expect(() => assertNoActiveHold("dispose", E, [h("h1", E)])).toThrow(LegalHoldError);
    try { assertNoActiveHold("dispose", E, [h("h1", E)]); } catch (e) {
      expect((e as LegalHoldError).code).toBe("EVIDENCE_LEGAL_HOLD");
      expect((e as LegalHoldError).holdIds).toEqual(["h1"]);
    }
  });

  it("an active case-level hold (evidenceId null) also blocks disposal and supersession", () => {
    expect(() => assertNoActiveHold("dispose", E, [h("c1", null)])).toThrow(/EVIDENCE_LEGAL_HOLD/);
    expect(() => assertNoActiveHold("supersede_original", E, [h("c1", null)])).toThrow(/EVIDENCE_LEGAL_HOLD/);
  });

  it("released holds and holds on OTHER exhibits do not block", () => {
    expect(() => assertNoActiveHold("dispose", E, [h("h1", E, "released"), h("h2", "other")])).not.toThrow();
    expect(activeHoldsFor([h("h1", E, "released"), h("h2", "other"), h("h3", E)], E).map((x) => x.id)).toEqual(["h3"]);
  });

  it("only an active hold can be released", () => {
    expect(() => assertHoldReleasable("active")).not.toThrow();
    expect(() => assertHoldReleasable("released")).toThrow(/INVALID_HOLD_TRANSITION/);
  });

  it("a disposed item is frozen", () => {
    expect(() => assertNotDisposed(null)).not.toThrow();
    expect(() => assertNotDisposed(new Date())).toThrow(/EVIDENCE_DISPOSED/);
  });
});

describe("confidentiality / sealing access decision (§40)", () => {
  const who = (roles: string[], actorId = "someone-else") => ({ roles, actorId });
  const item = (classification: string, extra: Partial<{ submittedBy: string; hasRedactedVersion: boolean }> = {}) =>
    ({ classification, submittedBy: extra.submittedBy ?? "submitter", hasRedactedVersion: extra.hasRedactedVersion ?? false });

  it("public (and legacy null) is visible to every evidence-read role — unchanged behaviour", () => {
    expect(decideAccess(who(["advocate"]), item("public"))).toEqual({ allowed: true, view: "full" });
    expect(decideAccess(who(["advocate"]), { classification: null, submittedBy: null, hasRedactedVersion: false })).toEqual({ allowed: true, view: "full" });
  });

  it("restricted: court staff and the submitting advocate only", () => {
    expect(decideAccess(who(["court_clerk"]), item("restricted")).allowed).toBe(true);
    expect(decideAccess(who(["advocate"]), item("restricted")).allowed).toBe(false);
    expect(decideAccess(who(["advocate"], "submitter"), item("restricted")).allowed).toBe(true);
  });

  it("confidential: bench/registry/admin + submitter see full; clerk sees only the redacted version", () => {
    for (const r of ["judge", "registrar", "court_admin", "super_admin"]) {
      expect(decideAccess(who([r]), item("confidential"))).toEqual({ allowed: true, view: "full" });
    }
    expect(decideAccess(who(["court_clerk"]), item("confidential")).allowed).toBe(false);
    expect(decideAccess(who(["court_clerk"]), item("confidential", { hasRedactedVersion: true }))).toEqual({ allowed: true, view: "redacted" });
    expect(decideAccess(who(["advocate"]), item("confidential", { hasRedactedVersion: true })).allowed).toBe(false);
    expect(decideAccess(who(["advocate"], "submitter"), item("confidential"))).toEqual({ allowed: true, view: "full" });
  });

  it("sealed: bench only — even the registrar, court_admin and the submitter are refused", () => {
    expect(decideAccess(who(["judge"]), item("sealed"))).toEqual({ allowed: true, view: "full" });
    expect(decideAccess(who(["super_admin"]), item("sealed")).allowed).toBe(true);
    for (const r of ["registrar", "court_admin", "court_clerk", "advocate"]) {
      expect(decideAccess(who([r]), item("sealed")).allowed).toBe(false);
    }
    expect(decideAccess(who(["advocate"], "submitter"), item("sealed")).allowed).toBe(false);
  });

  it("an unknown classification fails closed", () => {
    expect(decideAccess(who(["judge"]), item("top_secret")).allowed).toBe(false);
  });

  it("seal / unseal / classify transitions", () => {
    expect(() => assertSealable("confidential")).not.toThrow();
    expect(() => assertSealable("sealed")).toThrow();
    expect(() => assertUnsealable("sealed")).not.toThrow();
    expect(() => assertUnsealable("public")).toThrow();
    expect(() => assertClassificationChange("public", "confidential")).not.toThrow();
    expect(() => assertClassificationChange("public", "public")).toThrow();
    expect(() => assertClassificationChange("sealed", "public")).toThrow(/unsealed/);
    expect(() => assertClassificationChange("public", "sealed")).toThrow(/seal action/);
    expect(unsealTarget("confidential")).toBe("confidential");
    expect(unsealTarget(null)).toBe("restricted");
    expect(unsealTarget("sealed")).toBe("restricted");
  });
});

describe("classification downgrade authority", () => {
  it("detects downgrades (unknown fails closed)", () => {
    expect(isDowngrade("confidential", "public")).toBe(true);
    expect(isDowngrade("public", "confidential")).toBe(false);
    expect(isDowngrade("restricted", "restricted")).toBe(false);
    expect(isDowngrade("weird", "public")).toBe(true);
  });
  it("downgrade needs bench; upgrade does not", () => {
    expect(canChangeClassification(["court_admin"], "confidential", "public")).toBe(false);
    expect(canChangeClassification(["judge"], "confidential", "public")).toBe(true);
    expect(canChangeClassification(["super_admin"], "confidential", "restricted")).toBe(true);
    expect(canChangeClassification(["court_admin"], "public", "confidential")).toBe(true);
  });
});

describe("versions", () => {
  it("only amended/redacted can be appended; numbering is max+1", () => {
    expect(() => assertAppendableKind("redacted")).not.toThrow();
    expect(() => assertAppendableKind("amended")).not.toThrow();
    expect(() => assertAppendableKind("original")).toThrow(/INVALID_VERSION_KIND/);
    expect(nextVersionNo([])).toBe(1);
    expect(nextVersionNo([{ versionNo: 1 }, { versionNo: 3 }, { versionNo: 2 }])).toBe(4);
  });
});

describe("objection state machine", () => {
  it("raised -> sustained | overruled; both terminal", () => {
    expect(() => assertObjectionTransition("raised", "sustained")).not.toThrow();
    expect(() => assertObjectionTransition("raised", "overruled")).not.toThrow();
    expect(() => assertObjectionTransition("sustained", "overruled")).toThrow(/INVALID_OBJECTION_TRANSITION/);
    expect(() => assertObjectionTransition("overruled", "sustained")).toThrow(/INVALID_OBJECTION_TRANSITION/);
  });
  it("decider must differ from raiser (maker-checker)", () => {
    expect(() => assertDeciderNotRaiser("a", "b")).not.toThrow();
    expect(() => assertDeciderNotRaiser("a", "a")).toThrow(/MAKER_CHECKER_VIOLATION/);
  });
});

describe("evidence DSC (reuses verifyDetachedPkcs7 + chain-trust policy)", () => {
  const ev = { id: "e-1", caseId: "c-1", contentHash: "a".repeat(64), storageRef: "s3://ev/a.pdf", currentVersionNo: 1 };
  const signer = generateTestDscKeypair({ cn: "Registrar DSC" });
  const root = generateTestDscKeypair({ cn: "Unrelated Root CA" });
  const sig = signDetachedPkcs7({ content: canonicalEvidenceContent(ev), privateKeyPem: signer.privateKeyPem, certificatePem: signer.certificatePem });
  const unconfigured: DscTrustStoreProvider = { getTrustStorePem: () => null, isConfigured: () => false };
  const configured: DscTrustStoreProvider = { getTrustStorePem: () => root.certificatePem, isConfigured: () => true };
  const quiet = { warn: () => {} } as never;

  it("accepts a valid signature when no trust store is configured (non-production)", () => {
    const v = verifyEvidenceDsc(ev, sig, { provider: unconfigured, logger: quiet });
    expect(v.signatureValid).toBe(true);
    expect(v.accepted).toBe(true);
  });
  it("rejects a self-signed DSC when a trust store is configured", () => {
    const v = verifyEvidenceDsc(ev, sig, { provider: configured, logger: quiet });
    expect(v.signatureValid).toBe(true);
    expect(v.accepted).toBe(false);
  });
  it("rejects when the stored content hash changed after signing (binds the digest)", () => {
    const v = verifyEvidenceDsc({ ...ev, contentHash: "b".repeat(64) }, sig, { provider: unconfigured, logger: quiet });
    expect(v.accepted).toBe(false);
  });
  it("rejects when the evidence version changed after signing", () => {
    expect(verifyEvidenceDsc({ ...ev, currentVersionNo: 2 }, sig, { provider: unconfigured, logger: quiet }).accepted).toBe(false);
  });
});
