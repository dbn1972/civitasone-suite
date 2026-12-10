/**
 * VIS-06: blind index for `deliveries.recipient`.
 *
 * `recipient` is sealed at rest (random IV => no equality lookups), so the erasure path finds a
 * subject's deliveries through this keyed HMAC of the CANONICAL recipient instead. Canonicalisation
 * makes "+91 98765-43210", "919876543210" and "9876543210" index identically; emails are lowercased.
 * Opaque identifiers (user ids, role keys) get a plain trimmed-lowercase index.
 */
import { blindIndex } from "../../shared/pii-crypto.js";

/** Digits-only phone with a leading 91 (12 digits) or 0 (11 digits) national prefix dropped. */
export function canonicalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

/** Blind index of a recipient, or null when it is empty. */
export function recipientHashOf(recipient: string | null | undefined): string | null {
  const v = (recipient ?? "").trim();
  if (v.length === 0) return null;
  if (v.includes("@")) return blindIndex(`email:${v.toLowerCase()}`);
  const looksLikePhone = /^[+()\d\s-]+$/.test(v) && v.replace(/\D/g, "").length >= 7;
  if (looksLikePhone) return blindIndex(`phone:${canonicalPhone(v)}`);
  return blindIndex(`raw:${v}`);
}
