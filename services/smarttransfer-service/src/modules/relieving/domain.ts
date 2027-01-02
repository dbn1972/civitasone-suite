/** Relieving rules: LPC (last-pay certificate) trigger shape. No amount is computed here — payroll owns LPC money. */
export interface LpcTrigger {
  status: "triggered" | "not_requested";
  triggeredAt?: string;
}
export const lpcTrigger = (requested: boolean, at: Date): LpcTrigger =>
  requested ? { status: "triggered", triggeredAt: at.toISOString() } : { status: "not_requested" };
