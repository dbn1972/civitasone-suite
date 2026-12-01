import { decryptPii, encryptPii, isEncrypted, PiiDecryptError, PiiKeyMissingError } from "../../shared/pii-crypto.js";
import { HttpError } from "../../shared/context.js";
import type { RefundRequestRow } from "./schema.js";

/** DEF-12: seal applicant name/phone before they are published/stored. */
export function sealApplicantPii<T extends { applicantName: string; applicantPhone: string }>(body: T): T {
  const seal = (v: string) => (isEncrypted(v) ? v : encryptPii(v));
  return { ...body, applicantName: seal(body.applicantName), applicantPhone: seal(body.applicantPhone) };
}

/** Decrypt applicant PII for an authorized read; legacy plaintext passes through. */
export function openApplicantPii(row: RefundRequestRow): RefundRequestRow {
  try {
    return { ...row, applicantName: decryptPii(row.applicantName), applicantPhone: decryptPii(row.applicantPhone) };
  } catch (e) {
    if (e instanceof PiiKeyMissingError || e instanceof PiiDecryptError) {
      throw new HttpError(503, "ENCRYPTION_UNAVAILABLE", "Applicant details cannot be decrypted right now");
    }
    throw e;
  }
}

/** Notification recipient label: never throws and never leaks ciphertext. */
export function applicantRecipient(stored: string): string {
  try {
    return decryptPii(stored);
  } catch {
    return "Applicant";
  }
}
