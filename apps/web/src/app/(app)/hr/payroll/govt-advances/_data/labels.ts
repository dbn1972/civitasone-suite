/** Display wording + pill tones for advance / claim statuses and schedule rows. */
export type PillTone = "good" | "warn" | "mut" | "bad" | "info";

export const ADVANCE_STATUS_LABEL: Record<string, string> = {
  applied: "Applied",
  sanctioned: "Sanctioned",
  rejected: "Rejected",
  disbursed: "Disbursed",
  closed: "Closed",
};
export const ADVANCE_STATUS_TONE: Record<string, PillTone> = {
  applied: "warn",
  sanctioned: "info",
  rejected: "bad",
  disbursed: "good",
  closed: "mut",
};

export const CLAIM_STATUS_LABEL: Record<string, string> = {
  submitted: "Submitted",
  verified: "Verified",
  sanctioned: "Sanctioned",
  rejected: "Rejected",
  payment_recorded: "Payment recorded",
};
export const CLAIM_STATUS_TONE: Record<string, PillTone> = {
  submitted: "warn",
  verified: "info",
  sanctioned: "info",
  rejected: "bad",
  payment_recorded: "good",
};

export const SCHEDULE_KIND_LABEL: Record<string, string> = { principal: "Principal", interest: "Interest" };
export const SCHEDULE_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  deducted: "Deducted",
  partial: "Part-deducted",
  waived: "Waived",
  cleared: "Cleared",
  paid: "Paid",
};
export const SCHEDULE_STATUS_TONE: Record<string, PillTone> = {
  pending: "warn",
  deducted: "good",
  paid: "good",
  cleared: "good",
  partial: "info",
  waived: "mut",
};

/** "Sundry advance" style fallback for an unknown code: replace underscores, capitalise. */
export function humanCode(code: string): string {
  const s = code.replace(/_/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "—";
}

/** Basis points -> "8.5%" (display only; the wire value stays integer bps). */
export function bpsToPercentText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = String(Math.abs(bps % 100)).padStart(2, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""}%`;
}

/** Editable percent text for a bps value ("850" -> "8.5"). */
export function bpsToPercentInput(bps: number): string {
  return bpsToPercentText(bps).replace("%", "");
}
