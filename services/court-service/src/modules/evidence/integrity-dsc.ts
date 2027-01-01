/**
 * Evidence DSC (§22 "DSC"): verify a detached PKCS#7 signature over an exhibit's canonical
 * content. REUSES the order-issuance technique end to end — same `verifyDetachedPkcs7`
 * (@civitasone/render), same chain-trust policy (`resolveDscChainTrustPolicy`), same
 * "canonical content the signer token signs" approach as `canonicalOrderContent`.
 */
import { verifyDetachedPkcs7, type DetachedDscVerifyResult } from "@civitasone/render";
import { defaultDscTrustStoreProvider, dscPolicyLog, resolveDscChainTrustPolicy, type DscPolicyLogger, type DscTrustStoreProvider } from "../order-issuance/dsc-provider.js";

export interface SignableEvidence {
  id: string;
  caseId: string;
  contentHash: string | null;
  storageRef: string | null;
  currentVersionNo: number;
}

/** Bytes a signer token must sign. Binds the signature to the file digest + version, so
 *  any change to the stored content hash invalidates it (digest_mismatch). */
export function canonicalEvidenceContent(e: SignableEvidence): string {
  return [
    `court-evidence:${e.id}`,
    `case:${e.caseId}`,
    `version:${e.currentVersionNo}`,
    `sha256:${(e.contentHash ?? "").toLowerCase()}`,
    `ref:${e.storageRef ?? ""}`,
  ].join("\n");
}

export interface EvidenceDscVerification extends DetachedDscVerifyResult {
  accepted: boolean;
  trustStoreConfigured: boolean;
}

export function verifyEvidenceDsc(
  ev: SignableEvidence,
  dscSignature: string,
  opts: { provider?: DscTrustStoreProvider; now?: Date; logger?: DscPolicyLogger } = {},
): EvidenceDscVerification {
  const provider = opts.provider ?? defaultDscTrustStoreProvider;
  const policy = resolveDscChainTrustPolicy(provider);
  const base = verifyDetachedPkcs7({
    signature: dscSignature,
    content: canonicalEvidenceContent(ev),
    trustStorePem: provider.getTrustStorePem() ?? undefined,
    now: opts.now,
  });
  const accepted = base.ok && base.signatureChecked && base.signatureValid && (!policy.required || base.chainTrusted);
  if (!policy.required) {
    (opts.logger ?? dscPolicyLog()).warn(
      { evidenceId: ev.id, chainTrusted: base.chainTrusted, trustStoreConfigured: policy.trustStoreConfigured, accepted },
      "Evidence DSC chain-of-trust NOT enforced (COURT_DSC_TRUST_STORE_PEM unset, non-production)",
    );
  }
  return { ...base, accepted, trustStoreConfigured: policy.trustStoreConfigured };
}
