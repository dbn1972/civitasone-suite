/**
 * visitor-service: deterministic phone lookup (DEF-01).
 *
 * `visit_requests.visitor_phone` is random-IV ciphertext, so it cannot be matched by SQL equality.
 * `visitor_phone_lookup` stores the keyed blind index of the CANONICAL phone computed here. Every
 * write path that sets visitorPhone MUST also set visitorPhoneLookup via this function, and every
 * lookup by phone MUST go through it, so "+91 98765-43210" and "9876543210" resolve identically.
 */
import { blindIndex, normalizePhone } from "../../shared/pii-crypto.js";

/** Canonical form: digits only; a leading 91 (12 digits) or 0 (11 digits) national prefix is dropped. */
export function canonicalPhone(phone: string): string {
  const digits = normalizePhone(phone).replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

/** Blind index for a phone, or null when it has no digits (nothing meaningful to match). */
export function phoneLookup(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const canon = canonicalPhone(phone);
  return canon.length === 0 ? null : blindIndex(`phone:${canon}`);
}
