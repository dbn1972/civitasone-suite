/**
 * Display mask for a contractor's PAN (DPDP). Mirrors the web's maskPan (apps/web .../ds/Masked.tsx) and the vendor
 * masks in finance/payroll: ABCDE1234F -> ABCDE****F; anything that is not a 10-character PAN is masked in full.
 * The clear value is reachable only through the audited reveal endpoint (POST .../reveal-pan), or on the detail read
 * for the roles that are entitled to reveal it.
 */
export function maskPan(pan: string | null | undefined): string | null {
  const v = (pan ?? "").trim();
  if (!v) return null;
  if (v.length !== 10) return "*".repeat(Math.min(v.length, 10));
  return `${v.slice(0, 5)}****${v.slice(9)}`;
}

/** GSTIN (15 chars): keep the 2-digit state code and the check char -> 27************5; non-15 values are masked in full. */
export function maskGstin(gst: string | null | undefined): string | null {
  const v = (gst ?? "").trim();
  if (!v) return null;
  if (v.length !== 15) return "*".repeat(Math.min(v.length, 15));
  return `${v.slice(0, 2)}${"*".repeat(12)}${v.slice(14)}`;
}

/** Email: first character of the local part and the domain stay -> r***@abc.gov.in; malformed values are masked in full. */
export function maskEmail(email: string | null | undefined): string | null {
  const v = (email ?? "").trim();
  if (!v) return null;
  const at = v.lastIndexOf("@");
  if (at < 1) return "*".repeat(Math.min(v.length, 10));
  return `${v[0]}***${v.slice(at)}`;
}

/** Phone: only the last 2 digits remain -> ********10. */
export function maskPhone(phone: string | null | undefined): string | null {
  const v = (phone ?? "").trim();
  if (!v) return null;
  if (v.length <= 2) return "*".repeat(v.length);
  return `${"*".repeat(Math.min(v.length - 2, 8))}${v.slice(-2)}`;
}

/** Address: free text with no safe partial form, so it is masked in full (a fixed-length mask leaks no length). */
export function maskAddress(address: string | null | undefined): string | null {
  const v = (address ?? "").trim();
  return v ? "********" : null;
}

type MaskableContractor = { pan?: string | null; gst?: string | null; email?: string | null; phone?: string | null; address?: string | null };

/**
 * A contractor row with every DPDP-sensitive field (PAN, GSTIN, email, phone, address) replaced by its masked form.
 * Every other field is passed through untouched. Keys absent from the row stay absent (no null is invented).
 */
export function withMaskedPan<T extends MaskableContractor>(row: T): T {
  const out: T = { ...row, pan: maskPan(row.pan) };
  if ("gst" in row) out.gst = maskGstin(row.gst);
  if ("email" in row) out.email = maskEmail(row.email);
  if ("phone" in row) out.phone = maskPhone(row.phone);
  if ("address" in row) out.address = maskAddress(row.address);
  return out;
}
